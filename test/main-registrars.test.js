const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { installMainStubs } = require('./helpers/net-main-stubs');

// Exercises src/main/rpc.ts, src/main/registrars/*.ts and
// src/main/registrars/validate.ts: everything the renderer can ask the main
// process to do (flows, the queue, scenes, show settings, chat, alerts, show
// files, settings and system). What each field of a patch accepts is in
// show-payloads.test.js.
//
// Every argument arriving over IPC is untrusted `unknown`. The contract tested
// here is that a bad argument (an ID that is not a positive whole number, a
// patch that is not an object, a malformed setting key or value) comes back as
// `[message, null]` and never throws into the renderer, and never reaches a
// manager; and that a good one reaches the manager normalised (only the fields
// a patch is allowed to carry). The registrars do not check the application
// mode: SHOW and EDIT are the renderer's to enforce, so nothing here is
// refused for being in SHOW mode.
//
// The managers are recording stubs (test/helpers/net-main-stubs.js); rpc,
// validate, show-payloads, mode, the show lock and the registrars are the real
// compiled modules.

const stubs = installMainStubs();
test.after(() => stubs.restore());

// The show-file manager and the show-file pickers, which installMainStubs does
// not cover: recording stubs, so no database or native dialog is reached.
// `showState` steers them per test.
const { installModuleMocks, matchesModule, recordingManager } = require('./helpers/main-mocks');
const showState = {
  currentFile: null,
  // What the Save / Open pickers return (null: cancelled).
  savePick: null,
  openPick: null,
  saveTitles: [],
  openTitles: [],
};
const showFile = recordingManager({
  GetCurrentFilePath: () => showState.currentFile,
  Save: async () => [null, 'Saved'],
  SaveCurrent: async () => [null, showState.currentFile],
  RequestOpen: async (Path) => [null, { Status: 'Opened', FilePath: Path }],
  New: async () => [null, 'New show created'],
  CheckCurrentFile: async () => [null, null],
  AcceptUpgrade: async () => [null, { FilePath: '/a', BackupPath: '/b' }],
  DeclineUpgrade: async () => [null, 'Upgrade declined'],
  HasUnsavedWorkingData: async () => true,
  EnsureCurrentFileExists: async () => [null, { Missing: false }],
});
const restoreShowMocks = installModuleMocks([
  {
    match: matchesModule('/Modules/ShowFile'),
    value: {
      Manager: showFile,
      ShowFileDisplayName: (P) =>
        String(P)
          .split('/')
          .pop()
          .replace(/\.showtrakflow$/i, ''),
    },
  },
  {
    match: matchesModule('../show-dialogs'),
    value: {
      PickShowFileToSave: async (Title, Suggested) => {
        showState.saveTitles.push([Title, Suggested]);
        return showState.savePick;
      },
      PickShowFileToOpen: async (Title) => {
        showState.openTitles.push(Title);
        return showState.openPick;
      },
    },
  },
]);
test.after(() => restoreShowMocks());

const { RegisterAllHandlers } = require('../dist/main/registrars');
const { GetHandler, RegisteredChannels } = require('../dist/main/rpc');
const Validate = require('../dist/main/registrars/validate');
const { ModeManager } = require('../dist/main/mode');
const Constants = require('../dist/Modules/Config/constants');
const Package = require('../package.json');

const deps = { delivered: 0, shutdowns: [] };
RegisterAllHandlers({
  DeliverInitialState: async () => {
    deps.delivered++;
  },
  RequestShutdown: (Confirmed) => deps.shutdowns.push(Confirmed),
});

const {
  flows,
  queue,
  scenes,
  flags,
  remoteUsers,
  showColours,
  chatRooms,
  alerts,
  settings,
  appData,
  appUpdater,
  bus,
  state,
} = stubs;
const MANAGERS = [
  flows,
  queue,
  scenes,
  flags,
  remoteUsers,
  showColours,
  chatRooms,
  alerts,
  settings,
  appData,
  showFile,
];

/** Invoke a registered handler the way ipcMain would (event first). */
function invoke(Channel, ...Args) {
  const Handler = GetHandler(Channel);
  assert.equal(typeof Handler, 'function', `${Channel} is not registered`);
  return Handler({ sender: {} }, ...Args);
}

function describe(Args) {
  return Args.map((A) => (A === undefined ? 'undefined' : JSON.stringify(A))).join(', ');
}

const callCount = () => MANAGERS.reduce((N, M) => N + M.__calls.length, 0);

/** Assert a handler call resolves to an error tuple and touched no manager. */
async function rejects(Channel, Args, Message) {
  const Before = callCount();
  const Result = await invoke(Channel, ...Args);
  assert.deepEqual(Result, [Message, null], `${Channel}(${describe(Args)})`);
  assert.equal(callCount(), Before, `${Channel}(${describe(Args)}) reached a manager`);
}

const lastCall = (Manager, Method) => Manager.__callsTo(Method).at(-1);

// What is not a row ID: ID fields take a positive whole number, as a number.
const BAD_IDS = [
  undefined,
  null,
  0,
  -1,
  1.5,
  NaN,
  Infinity,
  '1',
  ' 1 ',
  '',
  'x',
  [],
  [1],
  {},
  true,
];

test.beforeEach(() => {
  for (const M of MANAGERS) M.__calls.length = 0;
  Object.assign(showState, {
    currentFile: null,
    savePick: null,
    openPick: null,
    saveTitles: [],
    openTitles: [],
  });
  stubs.opened.length = 0;
  stubs.dialogs.length = 0;
  ModeManager.Set('SHOW');
});

// --- Flows --------------------------------------------------------------------

test('Flows:List returns the flow manager’s list', async () => {
  assert.deepEqual(await invoke('Flows:List'), [{ FlowID: 1, Label: 'Act One' }]);
});

test('Flow:Create passes only the checked fields of the patch to the manager', async () => {
  const [Err, Flow] = await invoke('Flow:Create', { Label: '  Act Two ', Admin: true, FlowID: 99 });
  assert.equal(Err, null);
  assert.deepEqual(lastCall(flows, 'Create').args, [{ Label: 'Act Two' }]);
  assert.deepEqual(Flow, { Args: [{ Label: 'Act Two' }] });
});

test('Flow:Create rejects a patch that is not an object, or a blank or overlong name', async () => {
  for (const Patch of [undefined, null, 'x', 5, [], [{ Label: 'x' }]]) {
    await rejects('Flow:Create', [Patch], 'Flow must be an object');
  }
  await rejects('Flow:Create', [{ Label: '   ' }], 'Flow name is required');
  await rejects('Flow:Create', [{ Label: 5 }], 'Flow name must be text');
  await rejects(
    'Flow:Create',
    [{ Label: 'x'.repeat(201) }],
    'Flow name must be at most 200 characters'
  );
});

test('Flow:Update, Flow:Delete and FlowGroups:List check the ID before the patch', async () => {
  for (const ID of BAD_IDS) {
    await rejects('Flow:Update', [ID, { Label: 'x' }], 'Flow ID must be a positive integer');
    await rejects('Flow:Delete', [ID], 'Flow ID must be a positive integer');
    await rejects('FlowGroups:List', [ID], 'Flow ID must be a positive integer');
  }
  await rejects('Flow:Update', [3, 'x'], 'Flow must be an object');
  assert.deepEqual((await invoke('Flow:Update', 3, { Label: 'B' }))[0], null);
  assert.deepEqual(lastCall(flows, 'Update').args, [3, { Label: 'B' }]);
  await invoke('Flow:Delete', 3);
  assert.deepEqual(lastCall(flows, 'Delete').args, [3]);
  await invoke('FlowGroups:List', 3);
  assert.deepEqual(lastCall(flows, 'GetGroups').args, [3]);
});

test('Flow:Update with an empty patch is passed on empty: only present fields are changed', async () => {
  await invoke('Flow:Update', 3, {});
  assert.deepEqual(lastCall(flows, 'Update').args, [3, {}]);
});

test('Flows:Reorder takes a list of valid flow IDs only', async () => {
  await rejects('Flows:Reorder', ['1,2'], 'Flow IDs must be a list');
  await rejects('Flows:Reorder', [[1, '2']], 'Flow IDs entry must be a positive integer');
  await rejects('Flows:Reorder', [[1, 0]], 'Flow IDs entry must be a positive integer');
  await rejects('Flows:Reorder', [new Array(10_001).fill(1)], 'Flow IDs is too long');
  assert.deepEqual(await invoke('Flows:Reorder', [3, 1, 2]), [null, true]);
  assert.deepEqual(lastCall(flows, 'Reorder').args, [[3, 1, 2]]);
  assert.deepEqual(await invoke('Flows:Reorder', []), [null, true]);
});

test('the groups of a flow are created, changed, deleted and reordered by their IDs', async () => {
  for (const ID of BAD_IDS) {
    await rejects('FlowGroup:Create', [ID, {}], 'Flow ID must be a positive integer');
    await rejects('FlowGroup:Update', [ID, {}], 'Group row ID must be a positive integer');
    await rejects('FlowGroup:Delete', [ID], 'Group row ID must be a positive integer');
    await rejects('FlowGroups:Reorder', [ID, []], 'Flow ID must be a positive integer');
  }
  await rejects('FlowGroup:Create', [1, 'x'], 'Group must be an object');
  await rejects('FlowGroup:Create', [1, { Label: '' }], 'Group label is required');
  await rejects('FlowGroup:Create', [1, { Time: '25:00' }], 'Group time must be in HH:MM format');
  await rejects('FlowGroups:Reorder', [1, [0]], 'Group row IDs entry must be a positive integer');

  await invoke('FlowGroup:Create', 2, {
    GroupID: 'a-1',
    Label: ' Doors ',
    Time: '19:30',
    Bogus: 1,
  });
  assert.deepEqual(lastCall(flows, 'CreateGroup').args, [
    2,
    { GroupID: 'a-1', Label: 'Doors', Time: '19:30' },
  ]);
  await invoke('FlowGroup:Update', 7, { Colour: 'abcdef' });
  assert.deepEqual(lastCall(flows, 'UpdateGroup').args, [7, { Colour: '#ABCDEF' }]);
  await invoke('FlowGroup:Delete', 7);
  assert.deepEqual(lastCall(flows, 'DeleteGroup').args, [7]);
  await invoke('FlowGroups:Reorder', 2, [9, 8]);
  assert.deepEqual(lastCall(flows, 'ReorderGroups').args, [2, [9, 8]]);
});

test('a manager’s own refusal comes back untouched', async (t) => {
  t.after(stubs.answer(flows, 'Delete', async () => ['Flow not found', null]));
  assert.deepEqual(await invoke('Flow:Delete', 4), ['Flow not found', null]);
});

test('a manager that throws comes back as an error tuple, not an exception', async (t) => {
  t.after(
    stubs.answer(flows, 'Create', async () => {
      throw new Error('database is locked');
    })
  );
  assert.deepEqual(await invoke('Flow:Create', { Label: 'x' }), ['database is locked', null]);
});

// --- The queue ----------------------------------------------------------------

test('Queue:List returns the queue', async () => {
  assert.deepEqual(await invoke('Queue:List'), []);
});

test('Queue:LoadFlow and the queue’s ID channels check the ID first', async () => {
  for (const ID of BAD_IDS) {
    await rejects('Queue:LoadFlow', [ID], 'Flow ID must be a positive integer');
    await rejects('Queue:Update', [ID, {}], 'Queue instance ID must be a positive integer');
    await rejects(
      'Queue:Move',
      [ID, { Location: 'DONE' }],
      'Queue instance ID must be a positive integer'
    );
    await rejects('Queue:Delete', [ID], 'Queue instance ID must be a positive integer');
  }
  await invoke('Queue:LoadFlow', 5);
  assert.deepEqual(lastCall(queue, 'LoadFlow').args, [5]);
  await invoke('Queue:Delete', 6);
  assert.deepEqual(lastCall(queue, 'Delete').args, [6]);
});

test('Queue:Add and Queue:Update pass a checked group patch', async () => {
  await rejects('Queue:Add', ['x'], 'Group must be an object');
  await rejects('Queue:Add', [{ Notes: [{ Message: ' ' }] }], 'Note message is required');
  await invoke('Queue:Add', { Label: ' Walk in ', Colour: null, Extra: 1 });
  assert.deepEqual(lastCall(queue, 'Add').args, [{ Label: 'Walk in', Colour: null }]);
  await invoke('Queue:Update', 4, { Time: null });
  assert.deepEqual(lastCall(queue, 'Update').args, [4, { Time: null }]);
});

test('Queue:Move accepts only QUEUE, SCENE or DONE, and a scene for SCENE', async () => {
  for (const Move of [
    undefined,
    null,
    'DONE',
    {},
    { Location: 'done' },
    { Location: 'ELSEWHERE' },
  ]) {
    await rejects(
      'Queue:Move',
      [1, Move],
      Move && typeof Move === 'object'
        ? 'Location must be QUEUE, SCENE or DONE'
        : 'Move must be an object'
    );
  }
  await rejects('Queue:Move', [1, { Location: 'SCENE' }], 'Scene ID must be a positive integer');
  await rejects(
    'Queue:Move',
    [1, { Location: 'SCENE', SceneID: 0 }],
    'Scene ID must be a positive integer'
  );
  await rejects(
    'Queue:Move',
    [1, { Location: 'DONE', Index: -1 }],
    'Position must be a whole number'
  );
  await rejects(
    'Queue:Move',
    [1, { Location: 'DONE', Index: 1.5 }],
    'Position must be a whole number'
  );

  await invoke('Queue:Move', 1, { Location: 'SCENE', SceneID: 2, Index: '0', Junk: 1 });
  assert.deepEqual(lastCall(queue, 'Move').args, [1, { Location: 'SCENE', SceneID: 2, Index: 0 }]);
  await invoke('Queue:Move', 1, { Location: 'QUEUE' });
  assert.deepEqual(lastCall(queue, 'Move').args, [1, { Location: 'QUEUE' }]);
  // A scene named for a location that has none is dropped.
  await invoke('Queue:Move', 1, { Location: 'DONE', SceneID: 9, Index: 3 });
  assert.deepEqual(lastCall(queue, 'Move').args, [1, { Location: 'DONE', Index: 3 }]);
});

test('Queue:Reorder takes a list of IDs; Queue:LoadNext and Queue:Reset take nothing', async () => {
  await rejects('Queue:Reorder', [undefined], 'Queue instance IDs must be a list');
  await rejects(
    'Queue:Reorder',
    [[1, null]],
    'Queue instance IDs entry must be a positive integer'
  );
  assert.deepEqual(await invoke('Queue:Reorder', [2, 1]), [null, true]);
  assert.deepEqual(lastCall(queue, 'Reorder').args, [[2, 1]]);
  await invoke('Queue:LoadNext', 'ignored');
  assert.deepEqual(lastCall(queue, 'LoadNext').args, []);
  await invoke('Queue:Reset', 'ignored');
  assert.deepEqual(lastCall(queue, 'Reset').args, []);
});

// --- Scenes -------------------------------------------------------------------

test('Scenes:List returns the scene manager’s list', async () => {
  assert.deepEqual(await invoke('Scenes:List'), [{ SceneID: 1, Label: 'Stage' }]);
});

test('Scene:Create and Scene:Update pass a checked scene patch', async () => {
  await rejects('Scene:Create', [null], 'Scene must be an object');
  await rejects('Scene:Create', [{ Colour: 'red' }], 'Scene colour must be a 6-digit hex colour');
  await rejects(
    'Scene:Create',
    [{ Duration: -5 }],
    'Scene duration must be a non-negative number of seconds'
  );
  await rejects('Scene:Create', [{ MaxGroups: 0 }], 'Scene max groups must be a positive integer');
  await rejects('Scene:Update', [0, { Label: 'x' }], 'Scene ID must be a positive integer');
  await invoke('Scene:Create', {
    Label: 'Stage',
    Duration: '90.4',
    MaxGroups: '2',
    Colour: '123456',
  });
  assert.deepEqual(lastCall(scenes, 'Create').args, [
    { Label: 'Stage', Duration: 90, MaxGroups: 2, Colour: '#123456' },
  ]);
  await invoke('Scene:Update', 3, { Duration: '', HasChatRoom: 1 });
  assert.deepEqual(lastCall(scenes, 'Update').args, [3, { Duration: null, HasChatRoom: true }]);
});

test('Scene:Duplicate, Scene:StartTimer and Scenes:Reorder check their IDs', async () => {
  for (const ID of BAD_IDS) {
    await rejects('Scene:Duplicate', [ID], 'Scene ID must be a positive integer');
    await rejects('Scene:StartTimer', [ID], 'Scene ID must be a positive integer');
    await rejects('Scene:Delete', [ID], 'Scene ID must be a positive integer');
  }
  await rejects('Scenes:Reorder', [[1, 'a']], 'Scene IDs entry must be a positive integer');
  await invoke('Scene:Duplicate', 2);
  assert.deepEqual(lastCall(scenes, 'Duplicate').args, [2]);
  await invoke('Scene:StartTimer', 2);
  assert.deepEqual(lastCall(scenes, 'StartTimer').args, [2]);
  await invoke('Scenes:Reorder', [2, 1]);
  assert.deepEqual(lastCall(scenes, 'Reorder').args, [[2, 1]]);
});

test('Scene:Delete first returns the scene’s groups to the queue, then deletes it', async () => {
  const Order = [];
  const A = stubs.answer(
    queue,
    'ReturnFromScene',
    async () => (Order.push('return'), [null, true])
  );
  const B = stubs.answer(scenes, 'Delete', async () => (Order.push('delete'), [null, true]));
  try {
    assert.deepEqual(await invoke('Scene:Delete', 5), [null, true]);
  } finally {
    A();
    B();
  }
  assert.deepEqual(Order, ['return', 'delete']);
  assert.deepEqual(lastCall(queue, 'ReturnFromScene').args, [5]);
  assert.deepEqual(lastCall(scenes, 'Delete').args, [5]);
});

test('Scene:Delete stops, and keeps the scene, when its groups cannot be returned', async (t) => {
  t.after(stubs.answer(queue, 'ReturnFromScene', async () => ['The queue is busy', null]));
  assert.deepEqual(await invoke('Scene:Delete', 5), ['The queue is busy', null]);
  assert.equal(scenes.__callsTo('Delete').length, 0);
});

test('Scene:Delete runs as one change to the show: another waits for it', async (t) => {
  const { Manager: ShowLock } = require('../dist/Modules/ShowLock');
  let Release;
  const Gate = new Promise((resolve) => (Release = resolve));
  t.after(
    stubs.answer(queue, 'ReturnFromScene', async () => {
      await Gate;
      return [null, true];
    })
  );
  const Deleting = invoke('Scene:Delete', 5);
  const Order = [];
  const Other = ShowLock.Exclusive(async () => Order.push('other'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(Order, [], 'another change ran while the scene was being deleted');
  Release();
  await Deleting;
  await Other;
  assert.equal(scenes.__callsTo('Delete').length, 1);
  assert.deepEqual(Order, ['other']);
});

// --- Show settings: flags, remote users and show colours ----------------------

test('the show settings lists come from their managers', async () => {
  assert.deepEqual(await invoke('Flags:List'), []);
  assert.deepEqual(await invoke('RemoteUsers:List'), []);
  assert.deepEqual(await invoke('ShowColours:List'), []);
});

test('Flag:Create, Flag:Update and Flag:Delete check the ID and the patch', async () => {
  await rejects(
    'Flag:Create',
    [{ Icon: 'bi bi-x' }],
    'Flag icon must be a Bootstrap icon name (letters, numbers and dashes)'
  );
  await rejects('Flag:Create', [{ Colour: '#12' }], 'Flag colour must be a 6-digit hex colour');
  await rejects(
    'Flag:Create',
    [{ Label: 'x'.repeat(81) }],
    'Flag label must be at most 80 characters'
  );
  for (const ID of BAD_IDS) {
    await rejects('Flag:Update', [ID, {}], 'Flag ID must be a positive integer');
    await rejects('Flag:Delete', [ID], 'Flag ID must be a positive integer');
  }
  await invoke('Flag:Create', { Label: 'Late', Icon: 'clock', Colour: 'ff0000' });
  assert.deepEqual(lastCall(flags, 'Create').args, [
    { Label: 'Late', Icon: 'clock', Colour: '#FF0000' },
  ]);
  await invoke('Flag:Update', 2, { Label: 'Later' });
  assert.deepEqual(lastCall(flags, 'Update').args, [2, { Label: 'Later' }]);
  await invoke('Flag:Delete', 2);
  assert.deepEqual(lastCall(flags, 'Delete').args, [2]);
  await rejects('Flags:Reorder', [[1, -1]], 'Flag IDs entry must be a positive integer');
  await invoke('Flags:Reorder', [3, 2]);
  assert.deepEqual(lastCall(flags, 'Reorder').args, [[3, 2]]);
});

test('remote users need a four-digit PIN, and the patch is checked field by field', async () => {
  for (const Pin of ['123', '12345', 'abcd', 1234, null, '12 4']) {
    await rejects(
      'RemoteUser:Create',
      [{ Username: 'Stage', Pin }],
      'PIN must be exactly 4 digits'
    );
  }
  await rejects('RemoteUser:Create', [{ Username: '' }], 'Username is required');
  await rejects('RemoteUser:Update', [0, {}], 'Remote user ID must be a positive integer');
  await rejects('RemoteUser:Delete', ['1'], 'Remote user ID must be a positive integer');
  await invoke('RemoteUser:Create', {
    Username: ' Sound ',
    Pin: ' 0042 ',
    IsAdmin: 1,
    Role: 'root',
  });
  assert.deepEqual(lastCall(remoteUsers, 'Create').args, [
    { Username: 'Sound', Pin: '0042', IsAdmin: true },
  ]);
  await invoke('RemoteUser:Update', 3, { IsAdmin: 0 });
  assert.deepEqual(lastCall(remoteUsers, 'Update').args, [3, { IsAdmin: false }]);
  await invoke('RemoteUser:Delete', 3);
  assert.deepEqual(lastCall(remoteUsers, 'Delete').args, [3]);
});

test('show colours are checked, and ShowColours:Reset takes nothing', async () => {
  await rejects(
    'ShowColour:Create',
    [{ Colour: 'blue' }],
    'Show colour must be a 6-digit hex colour'
  );
  await rejects('ShowColour:Update', [null, {}], 'Show colour ID must be a positive integer');
  await rejects('ShowColour:Delete', [0], 'Show colour ID must be a positive integer');
  await invoke('ShowColour:Create', { Label: 'Warm', Colour: 'ffaa00' });
  assert.deepEqual(lastCall(showColours, 'Create').args, [{ Label: 'Warm', Colour: '#FFAA00' }]);
  await invoke('ShowColour:Update', 1, { Label: 'Cool' });
  assert.deepEqual(lastCall(showColours, 'Update').args, [1, { Label: 'Cool' }]);
  await invoke('ShowColour:Delete', 1);
  assert.deepEqual(lastCall(showColours, 'Delete').args, [1]);
  await invoke('ShowColours:Reset', 'ignored');
  assert.deepEqual(lastCall(showColours, 'Reset').args, []);
});

// --- Chat ---------------------------------------------------------------------

test('ChatRooms:List returns the rooms', async () => {
  assert.deepEqual(await invoke('ChatRooms:List'), []);
});

test('ChatRoom:Create, Update and Delete check the ID and the patch', async () => {
  await rejects(
    'ChatRoom:Create',
    [{ Label: 'x'.repeat(121) }],
    'Chat room label must be at most 120 characters'
  );
  await rejects(
    'ChatRoom:Create',
    [{ Icon: '../x' }],
    'Chat room icon must be a Bootstrap icon name (letters, numbers and dashes)'
  );
  await rejects('ChatRoom:Update', ['1', {}], 'Chat room ID must be a positive integer');
  await rejects('ChatRoom:Delete', [-1], 'Chat room ID must be a positive integer');
  await invoke('ChatRoom:Create', { Label: 'Crew', Colour: '00ff00', Icon: 'chat-dots' });
  assert.deepEqual(lastCall(chatRooms, 'Create').args, [
    { Label: 'Crew', Colour: '#00FF00', Icon: 'chat-dots' },
  ]);
  await invoke('ChatRoom:Update', 2, { Label: 'FOH' });
  assert.deepEqual(lastCall(chatRooms, 'Update').args, [2, { Label: 'FOH' }]);
  await invoke('ChatRoom:Delete', 2);
  assert.deepEqual(lastCall(chatRooms, 'Delete').args, [2]);
});

test('Chat:GetMessages and Chat:Send accept only a CUSTOM or SCENE room', async () => {
  for (const Type of [undefined, null, 'custom', 'DIRECT', '', 1, {}]) {
    await rejects('Chat:GetMessages', [Type, 1], 'Chat room type must be CUSTOM or SCENE');
    await rejects('Chat:Send', [Type, 1, 'hello'], 'Chat room type must be CUSTOM or SCENE');
  }
  await rejects('Chat:GetMessages', ['CUSTOM', 0], 'Chat room ID must be a positive integer');
  await rejects('Chat:Send', ['SCENE', '1', 'hello'], 'Chat room ID must be a positive integer');
  await invoke('Chat:GetMessages', 'SCENE', 3);
  assert.deepEqual(lastCall(chatRooms, 'GetMessages').args, ['SCENE', 3]);
});

test('Chat:Send trims the message, and refuses a blank, non-text or overlong one', async () => {
  for (const Message of ['', '   ']) {
    await rejects('Chat:Send', ['CUSTOM', 1, Message], 'Chat message is required');
  }
  for (const Message of [undefined, null, 5, {}, ['hi']]) {
    await rejects('Chat:Send', ['CUSTOM', 1, Message], 'Chat message must be text');
  }
  await rejects(
    'Chat:Send',
    ['CUSTOM', 1, 'x'.repeat(4001)],
    'Chat message must be at most 4000 characters'
  );
  await invoke('Chat:Send', 'CUSTOM', 1, '  Standby  ');
  assert.deepEqual(lastCall(chatRooms, 'Send').args, ['CUSTOM', 1, 'Standby']);
  await invoke('Chat:Send', 'SCENE', 2, 'x'.repeat(4000));
  assert.equal(lastCall(chatRooms, 'Send').args[2].length, 4000);
});

// --- Alerts -------------------------------------------------------------------

test('the alerts lists come from the alerts manager', async () => {
  assert.deepEqual(await invoke('Alerts:GetTriggers'), []);
  assert.deepEqual(await invoke('Alerts:GetActionTypes'), [{ ID: 'http-api', Name: 'HTTP API' }]);
  assert.deepEqual(await invoke('Alerts:List'), []);
});

test('Alert:Create and Alert:Update check the rule but leave what exists to the manager', async () => {
  await rejects('Alert:Create', [null], 'Alert rule must be an object');
  await rejects('Alert:Create', [{ Title: 'x' }], 'Title must be at least 2 characters');
  await rejects('Alert:Create', [{ TriggerTypes: 'a' }], 'Triggers must be a list');
  await rejects('Alert:Create', [{ TriggerTypes: [5] }], 'Trigger must be text');
  await rejects('Alert:Create', [{ TriggerConfig: [] }], 'Trigger settings must be an object');
  await rejects('Alert:Create', [{ Actions: [null] }], 'Alert action must be an object');
  await rejects('Alert:Create', [{ Actions: [{ Title: 'x' }] }], 'Action type must be text');
  await rejects('Alert:Update', [0, {}], 'Alert rule ID must be a positive integer');

  await invoke('Alert:Create', {
    Title: ' Doors open ',
    TriggerTypes: ['a', 'a', 'b'],
    TriggerConfig: null,
    Actions: [
      { Type: 'http-api', Settings: { Route: '/x' } },
      { Type: 'play-sound', Title: ' Beep ' },
    ],
    Enabled: 0,
    Scope: { Workspace: false },
  });
  assert.deepEqual(lastCall(alerts, 'Create').args, [
    {
      Title: 'Doors open',
      TriggerTypes: ['a', 'b'],
      TriggerConfig: {},
      Actions: [
        { Type: 'http-api', Title: '', Settings: { Route: '/x' } },
        { Type: 'play-sound', Title: 'Beep', Settings: {} },
      ],
      Enabled: false,
    },
  ]);
  await invoke('Alert:Update', 4, { Enabled: true });
  assert.deepEqual(lastCall(alerts, 'Update').args, [4, { Enabled: true }]);
});

test('Alert:Delete checks the ID', async () => {
  for (const ID of BAD_IDS)
    await rejects('Alert:Delete', [ID], 'Alert rule ID must be a positive integer');
  await invoke('Alert:Delete', 4);
  assert.deepEqual(lastCall(alerts, 'Delete').args, [4]);
});

test('Alerts:SetActionsEnabled turns the actions on only for a literal true', async () => {
  assert.equal(await invoke('Alerts:GetActionsEnabled'), true);
  for (const Value of [true, false, 'true', 1, undefined, null]) {
    await invoke('Alerts:SetActionsEnabled', Value);
    assert.equal(lastCall(alerts, 'SetActionsEnabled').args[0], Value === true, describe([Value]));
  }
});

// --- Settings and mode ------------------------------------------------------

test('Settings:Get returns every setting', async () => {
  assert.deepEqual(await invoke('Settings:Get'), [{ Key: 'OSC_PORT', Value: 3333 }]);
});

test('Settings:Set rejects a malformed key before reading the value', async () => {
  for (const Key of [
    undefined,
    null,
    '',
    'osc_port',
    'OSC-PORT',
    'OSC PORT',
    5,
    'A'.repeat(65),
    {},
  ]) {
    await rejects('Settings:Set', [Key, 1], 'Invalid Setting Key');
  }
});

test('Settings:Set accepts only a boolean, number or short string value', async () => {
  for (const Value of [undefined, null, {}, [], [1], () => 1]) {
    await rejects('Settings:Set', ['OSC_PORT', Value], 'Invalid setting value');
  }
  await rejects('Settings:Set', ['OSC_BIND', 'x'.repeat(1001)], 'Value too long');

  for (const Value of [true, 9000, '127.0.0.1', '', 'x'.repeat(1000)]) {
    assert.deepEqual(await invoke('Settings:Set', 'OSC_PORT', Value), [
      null,
      { Key: 'OSC_PORT', Value },
    ]);
    assert.deepEqual(lastCall(settings, 'Set').args, ['OSC_PORT', Value]);
  }
});

test('Settings:Set passes the settings manager’s own refusal through', async () => {
  // A key that passes the shape check but is unknown is the manager's call.
  assert.deepEqual(await invoke('Settings:Set', 'NOT_A_SETTING', 1), ['Invalid Setting Key', null]);
  assert.deepEqual(lastCall(settings, 'Set').args, ['NOT_A_SETTING', 1]);
});

test('Mode:Get and Mode:Set read and normalise the application mode', async () => {
  const Updates = [];
  const OnMode = (Mode) => Updates.push(Mode);
  bus.on('ModeUpdated', OnMode);
  try {
    assert.equal(await invoke('Mode:Get'), 'SHOW');
    assert.equal(await invoke('Mode:Set', 'edit'), 'EDIT');
    assert.equal(await invoke('Mode:Get'), 'EDIT');
    assert.equal(await invoke('Mode:Set', 'EDIT'), 'EDIT');
    for (const Junk of ['nonsense', null, undefined, 5, {}]) {
      ModeManager.Set('EDIT');
      assert.equal(await invoke('Mode:Set', Junk), 'SHOW', describe([Junk]));
    }
    // ModeUpdated fires on a change only.
    assert.deepEqual(Updates.slice(0, 2), ['EDIT', 'SHOW']);
  } finally {
    bus.off('ModeUpdated', OnMode);
  }
});

// --- Services and updates -----------------------------------------------------

test('Services:GetStatus and OSC:GetRoutes report the network services', async () => {
  assert.deepEqual(await invoke('Services:GetStatus'), state.servicesStatus);
  assert.deepEqual(await invoke('OSC:GetRoutes'), state.routes);
});

test('the updates registrar hands the app updater the RPC registrar and window', () => {
  const Calls = appUpdater.__callsTo('Register');
  assert.equal(Calls.length, 1);
  const [Rpc, Options] = Calls[0].args;
  assert.equal(typeof Rpc.handle, 'function');
  assert.equal(typeof Options.getMainWindow, 'function');
  assert.equal(Options.getMainWindow(), stubs.window);
});

// --- System -------------------------------------------------------------------

test('Config:Get reports the app name, version, platform and packaging', async () => {
  assert.deepEqual(await invoke('Config:Get'), {
    Application: { Name: 'ShowTrak Flow', Version: Package.version },
    Platform: process.platform,
    IsPackaged: false,
  });
  state.isPackaged = true;
  try {
    assert.equal((await invoke('Config:Get')).IsPackaged, true);
  } finally {
    state.isPackaged = false;
  }
});

test('Loaded delivers the initial state to the renderer', async () => {
  const Before = deps.delivered;
  await invoke('Loaded');
  assert.equal(deps.delivered, Before + 1);
});

test('App:OpenLogsFolder opens the logs folder', async () => {
  await invoke('App:OpenLogsFolder', '/somewhere/else');
  assert.deepEqual(lastCall(appData, 'OpenFolder').args, ['/logs']);
});

test('App:OpenExternal opens the three known links and no URL it is sent', async () => {
  await invoke('App:OpenExternal', 'discord');
  await invoke('App:OpenExternal', 'website');
  await invoke('App:OpenExternal', 'github');
  for (const Junk of [
    'https://evil.example',
    'file:///etc/passwd',
    'Discord',
    '',
    null,
    undefined,
  ]) {
    await invoke('App:OpenExternal', Junk);
  }
  assert.deepEqual(stubs.opened, [
    Constants.DISCORD_INVITE_URL,
    Constants.WEBSITE_URL,
    Constants.GITHUB_URL,
  ]);
});

test('App:OpenExternal ignores names inherited from Object.prototype', async () => {
  // "constructor", "__proto__", "toString" would look up Object.prototype
  // members, which are truthy, and hand shell.openExternal a function or an
  // object without an own-property check.
  for (const Name of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    await invoke('App:OpenExternal', Name);
  }
  assert.deepEqual(stubs.opened, []);
});

test('App:GetDependencies lists runtime dependencies, sorted, without internals', async (t) => {
  const Root = fs.mkdtempSync(path.join(os.tmpdir(), 'timers-app-'));
  t.after(() => fs.rmSync(Root, { recursive: true, force: true }));
  fs.writeFileSync(
    path.join(Root, 'package.json'),
    JSON.stringify({
      dependencies: {
        sqlite3: '^6.0.1',
        'electron-squirrel-startup': '^1.0.1',
        express: '^5.3.0',
        '@showtrak/protocol': 'file:./shared',
      },
      devDependencies: { electron: '^45.0.0' },
    })
  );
  state.appPath = Root;
  try {
    assert.deepEqual(await invoke('App:GetDependencies'), [
      null,
      {
        dependencies: [
          { name: 'express', version: '^5.3.0' },
          { name: 'sqlite3', version: '^6.0.1' },
        ],
      },
    ]);
  } finally {
    state.appPath = process.cwd();
  }
});

test('App:GetDependencies and App:GetLicense also look one folder up', async (t) => {
  // A packaged app's path is the asar; package.json and LICENSE sit beside it.
  const Root = fs.mkdtempSync(path.join(os.tmpdir(), 'timers-app-'));
  t.after(() => fs.rmSync(Root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(Root, 'app.asar'));
  fs.writeFileSync(path.join(Root, 'package.json'), JSON.stringify({}));
  fs.writeFileSync(path.join(Root, 'LICENSE'), 'AGPL-3.0');
  state.appPath = path.join(Root, 'app.asar');
  try {
    assert.deepEqual(await invoke('App:GetDependencies'), [null, { dependencies: [] }]);
    assert.deepEqual(await invoke('App:GetLicense'), [null, { license: 'AGPL-3.0' }]);
  } finally {
    state.appPath = process.cwd();
  }
});

test('App:GetDependencies and App:GetLicense report a missing or broken file', async (t) => {
  const Root = fs.mkdtempSync(path.join(os.tmpdir(), 'timers-app-'));
  t.after(() => fs.rmSync(Root, { recursive: true, force: true }));
  const Empty = path.join(Root, 'a', 'b');
  fs.mkdirSync(Empty, { recursive: true });
  state.appPath = Empty;
  try {
    assert.deepEqual(await invoke('App:GetDependencies'), ['Failed to locate package.json', null]);
    assert.deepEqual(await invoke('App:GetLicense'), ['Failed to locate the LICENSE file', null]);

    fs.writeFileSync(path.join(Empty, 'package.json'), '{ not json');
    const [Err, Data] = await invoke('App:GetDependencies');
    assert.equal(typeof Err, 'string');
    assert.equal(Data, null);
  } finally {
    state.appPath = process.cwd();
  }
});

test('App:GetLicense reads this repository’s licence', async () => {
  const [Err, Data] = await invoke('App:GetLicense');
  assert.equal(Err, null);
  assert.equal(Data.license, fs.readFileSync(path.join(process.cwd(), 'LICENSE'), 'utf8'));
});

test('Shutdown counts as confirmed only for a literal true', async () => {
  deps.shutdowns.length = 0;
  for (const Confirmed of [true, false, 'true', 1, undefined, null, {}]) {
    await invoke('Shutdown', Confirmed);
  }
  assert.deepEqual(deps.shutdowns, [true, false, false, false, false, false, false]);
});

// --- Show files ---------------------------------------------------------------
// Results are [Error, Value] tuples; a cancelled picker is 'Cancelled By User'.

test('Show:Save saves to the open file without asking where', async () => {
  showState.currentFile = '/shows/Main.showtrakflow';
  assert.deepEqual(await invoke('Show:Save'), [null, 'Saved']);
  // To whichever file is open when the save runs (it queues behind an Open).
  assert.equal(showFile.__callsTo('SaveCurrent').length, 1);
  assert.equal(showFile.__callsTo('Save').length, 0);
  assert.deepEqual(showState.saveTitles, []);
});

test('Show:Save with no file open asks where, and a cancelled picker saves nothing', async () => {
  assert.deepEqual(await invoke('Show:Save'), ['Cancelled By User', null]);
  assert.equal(showFile.__callsTo('Save').length, 0);
  showState.savePick = '/shows/New.showtrakflow';
  assert.deepEqual(await invoke('Show:Save'), [null, 'Saved']);
  assert.deepEqual(lastCall(showFile, 'Save').args, ['/shows/New.showtrakflow']);
});

test('Show:SaveAs always asks, suggesting the open file’s name', async () => {
  showState.currentFile = '/shows/Main Stage.showtrakflow';
  assert.deepEqual(await invoke('Show:SaveAs'), ['Cancelled By User', null]);
  assert.deepEqual(showState.saveTitles, [['Save Show File As', 'Main Stage']]);
  assert.equal(showFile.__callsTo('Save').length, 0);
  showState.savePick = '/shows/Copy.showtrakflow';
  assert.deepEqual(await invoke('Show:SaveAs'), [null, 'Saved']);
  assert.deepEqual(lastCall(showFile, 'Save').args, ['/shows/Copy.showtrakflow']);
});

test('Show:Open asks for a file and hands it to RequestOpen (which may ask to upgrade)', async () => {
  assert.deepEqual(await invoke('Show:Open'), ['Cancelled By User', null]);
  assert.equal(showFile.__callsTo('RequestOpen').length, 0);
  showState.openPick = '/shows/Old.showtrakflow';
  assert.deepEqual(await invoke('Show:Open'), [
    null,
    { Status: 'Opened', FilePath: '/shows/Old.showtrakflow' },
  ]);
  assert.deepEqual(lastCall(showFile, 'RequestOpen').args, ['/shows/Old.showtrakflow']);
});

test('Show:New asks where the new show goes before anything is cleared', async () => {
  assert.deepEqual(await invoke('Show:New'), ['Cancelled By User', null]);
  assert.equal(showFile.__callsTo('New').length, 0, 'a cancelled New cleared the show');
  showState.savePick = '/shows/Fresh.showtrakflow';
  assert.deepEqual(await invoke('Show:New'), [null, 'New show created']);
  assert.deepEqual(lastCall(showFile, 'New').args, ['/shows/Fresh.showtrakflow']);
});

test('Show:ResolveUpgrade accepts only on a literal true', async () => {
  assert.deepEqual(await invoke('Show:ResolveUpgrade', true), [
    null,
    { FilePath: '/a', BackupPath: '/b' },
  ]);
  for (const NotYes of [false, 'true', 1, undefined, null, {}]) {
    assert.deepEqual(await invoke('Show:ResolveUpgrade', NotYes), [null, 'Upgrade declined']);
  }
  assert.equal(showFile.__callsTo('AcceptUpgrade').length, 1);
  assert.equal(showFile.__callsTo('DeclineUpgrade').length, 6);
});

test('the show-file checks pass the manager’s answers through', async () => {
  showState.currentFile = '/shows/Main.showtrakflow';
  assert.equal(await invoke('Show:GetCurrentFile'), '/shows/Main.showtrakflow');
  assert.deepEqual(await invoke('Show:CheckUpgrade'), [null, null]);
  assert.equal(await invoke('Show:HasUnsavedData'), true);
  assert.deepEqual(await invoke('Show:EnsureFileExists'), [null, { Missing: false }]);
});

// A show file opened from the operating system: main holds it, the renderer
// takes it and asks the operator, then has it opened. Only the taken file can
// be opened, and only once.
test('Show:TakeOpenRequest and Show:OpenRequested open only the file the system asked for', async () => {
  const FA = require('../dist/main/file-associations');
  FA.ResetShowFileRequestsForTests();
  assert.deepEqual(await invoke('Show:TakeOpenRequest'), [null, null]);
  assert.deepEqual(await invoke('Show:OpenRequested'), ['No show file is waiting to open', null]);

  FA.RequestShowFileOpen('/shows/Other.showtrakflow');
  assert.deepEqual(await invoke('Show:TakeOpenRequest'), [
    null,
    { FilePath: '/shows/Other.showtrakflow', Source: 'Running' },
  ]);
  assert.deepEqual(await invoke('Show:OpenRequested'), [
    null,
    { Status: 'Opened', FilePath: '/shows/Other.showtrakflow' },
  ]);
  assert.deepEqual(lastCall(showFile, 'RequestOpen').args, ['/shows/Other.showtrakflow']);
  assert.deepEqual(await invoke('Show:OpenRequested'), ['No show file is waiting to open', null]);
});

test('Show:TakeOpenRequest leaves the file that is already open alone', async () => {
  const FA = require('../dist/main/file-associations');
  FA.ResetShowFileRequestsForTests();
  showState.currentFile = '/shows/Main.showtrakflow';
  FA.RequestShowFileOpen('/shows/Main.showtrakflow');
  assert.deepEqual(await invoke('Show:TakeOpenRequest'), [null, null]);
  const Before = showFile.__callsTo('RequestOpen').length;
  assert.deepEqual(await invoke('Show:OpenRequested'), ['No show file is waiting to open', null]);
  assert.equal(showFile.__callsTo('RequestOpen').length, Before);
});

test('App:OpenBackupsFolder opens the backups folder', async () => {
  await invoke('App:OpenBackupsFolder');
  assert.equal(appData.__callsTo('GetBackupsDirectory').length, 1);
  assert.equal(appData.__callsTo('OpenFolder').length, 1);
});

// --- Never throw ------------------------------------------------------------------

test('no guarded handler throws, whatever it is sent', async () => {
  const Guarded = [
    'Flow:Create',
    'Flow:Update',
    'Flow:Delete',
    'Flows:Reorder',
    'FlowGroups:List',
    'FlowGroup:Create',
    'FlowGroup:Update',
    'FlowGroup:Delete',
    'FlowGroups:Reorder',
    'Queue:LoadFlow',
    'Queue:Add',
    'Queue:Update',
    'Queue:Move',
    'Queue:Delete',
    'Queue:Reorder',
    'Scene:Create',
    'Scene:Update',
    'Scene:Duplicate',
    'Scene:Delete',
    'Scenes:Reorder',
    'Scene:StartTimer',
    'Flag:Create',
    'Flag:Update',
    'Flag:Delete',
    'Flags:Reorder',
    'RemoteUser:Create',
    'RemoteUser:Update',
    'RemoteUser:Delete',
    'ShowColour:Create',
    'ShowColour:Update',
    'ShowColour:Delete',
    'ChatRoom:Create',
    'ChatRoom:Update',
    'ChatRoom:Delete',
    'Chat:GetMessages',
    'Alert:Create',
    'Alert:Update',
    'Alert:Delete',
    'Settings:Set',
    'Show:ResolveUpgrade',
  ];
  const Junk = [
    undefined,
    null,
    NaN,
    -1,
    0,
    1.5,
    '',
    'x',
    [],
    {},
    true,
    { length: 5 },
    [[]],
    [{}],
    { Label: {} },
    { toString: 1 },
  ];
  for (const Channel of Guarded) {
    for (const A of Junk) {
      for (const B of Junk) {
        const Result = await invoke(Channel, A, B);
        assert.ok(Array.isArray(Result) && Result.length === 2, `${Channel} returned ${Result}`);
        if (Result[0] !== null) {
          assert.equal(typeof Result[0], 'string', `${Channel}(${describe([A, B])})`);
          assert.equal(Result[1], null, `${Channel}(${describe([A, B])}) returned data`);
        }
      }
    }
  }
});

test('every registered channel was also handed to ipcMain', () => {
  assert.deepEqual([...stubs.ipcHandled].sort(), RegisteredChannels().sort());
});

// --- validate.ts directly -----------------------------------------------------------

test('SettingKey accepts upper-case keys of up to 64 characters', () => {
  assert.equal(Validate.SettingKey('OSC_PORT'), 'OSC_PORT');
  assert.equal(Validate.SettingKey('A'.repeat(64)), 'A'.repeat(64));
  assert.equal(Validate.SettingKey('NOTIFY_2'), 'NOTIFY_2');
  for (const Bad of ['', 'osc_port', 'A'.repeat(65), 'OSC.PORT', 'OSC_PORT\n', 1, null]) {
    assert.throws(() => Validate.SettingKey(Bad), { message: 'Invalid Setting Key' });
  }
});

test('SettingValue accepts primitives and limits strings to 1000 characters', () => {
  assert.equal(Validate.SettingValue(false), false);
  assert.equal(Validate.SettingValue(0), 0);
  assert.equal(Validate.SettingValue('x'.repeat(1000)), 'x'.repeat(1000));
  assert.throws(() => Validate.SettingValue('x'.repeat(1001)), { message: 'Value too long' });
  for (const Bad of [null, undefined, {}, [], Symbol('s'), 10n]) {
    assert.throws(() => Validate.SettingValue(Bad), { message: 'Invalid setting value' });
  }
});

test('Guard turns any throw into an error tuple and passes results through', async () => {
  assert.deepEqual(await Validate.Guard(() => [null, 5]), [null, 5]);
  assert.deepEqual(await Validate.Guard(async () => ['nope', null]), ['nope', null]);
  assert.deepEqual(
    await Validate.Guard(() => {
      throw new Validate.ValidationError('Invalid flow ID');
    }),
    ['Invalid flow ID', null]
  );
  assert.deepEqual(
    await Validate.Guard(() => {
      throw 'a string';
    }),
    ['a string', null]
  );
  assert.deepEqual(
    await Validate.Guard(async () => {
      throw new Error('database is locked');
    }),
    ['database is locked', null]
  );
  assert.ok(new Validate.ValidationError('x') instanceof Error);
});
