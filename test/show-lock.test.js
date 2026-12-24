// src/Modules/ShowLock: the one lock over everything that writes to the open
// show, and what it prevents. The managers take it for every write, and the
// show file operations for every open, new and save, so an edit can never land
// in a show other than the one it was made to, and two edits to one timer can
// never lose one.
const test = require('node:test');
const assert = require('node:assert/strict');

const { QuietLogs, RecordingBus } = require('./helpers/data-helpers');
QuietLogs();

const { CreateShowLock, LockMethods } = require('../dist/Modules/ShowLock');
const { CreateFlowManager } = require('../dist/Modules/FlowManager');
const { CreateSceneManager } = require('../dist/Modules/SceneManager');
const { CreateQueueManager } = require('../dist/Modules/QueueManager');
const { CreateFlagManager } = require('../dist/Modules/FlagManager');
const { CreateRemoteUsersManager } = require('../dist/Modules/RemoteUsersManager');
const { CreateShowColoursManager } = require('../dist/Modules/ShowColoursManager');
const { CreateChatRoomsManager } = require('../dist/Modules/ChatRoomsManager');
const { CreateSettingsManager } = require('../dist/Modules/SettingsManager');
const { TempDatabase } = require('./helpers/temp-db');

function Deferred() {
  let resolve;
  const promise = new Promise((res) => (resolve = res));
  return { promise, resolve };
}

const Tick = () => new Promise((resolve) => setImmediate(resolve));

test('sections run one at a time, in the order they were queued', async () => {
  const Lock = CreateShowLock();
  const Order = [];
  const Gate = Deferred();
  const A = Lock.Exclusive(async () => {
    Order.push('a start');
    await Gate.promise;
    Order.push('a end');
    return 'a';
  });
  const B = Lock.Exclusive(async () => {
    Order.push('b');
    return 'b';
  });
  await Tick();
  assert.deepEqual(Order, ['a start']);
  Gate.resolve();
  assert.deepEqual(await Promise.all([A, B]), ['a', 'b']);
  assert.deepEqual(Order, ['a start', 'a end', 'b']);
});

test('a section that fails does not stop the next one', async () => {
  const Lock = CreateShowLock();
  await assert.rejects(
    Lock.Exclusive(async () => {
      throw new Error('boom');
    }),
    /boom/
  );
  assert.equal(await Lock.Exclusive(async () => 'next'), 'next');
});

test('a section that calls another section runs it straight away (re-entrant)', async () => {
  const Lock = CreateShowLock();
  const Result = await Lock.Exclusive(async () => {
    assert.equal(Lock.IsHeld(), true);
    return Lock.Exclusive(async () => 'inner');
  });
  assert.equal(Result, 'inner');
  assert.equal(Lock.IsHeld(), false);
});

test('a timer set up inside a section, firing after it ended, queues like anyone else', async () => {
  const Lock = CreateShowLock();
  const Fired = Deferred();
  await Lock.Exclusive(async () => {
    setTimeout(() => Fired.resolve(Lock.IsHeld()), 5);
  });
  assert.equal(await Fired.promise, false);
});

test('LockMethods wraps the named methods and refuses anything that is not one', async () => {
  const Lock = CreateShowLock();
  const Target = {
    Value: 1,
    async Read() {
      return Lock.IsHeld();
    },
    async Write() {
      return Lock.IsHeld();
    },
  };
  LockMethods(Target, ['Write'], Lock);
  assert.equal(await Target.Read(), false);
  assert.equal(await Target.Write(), true);
  assert.throws(() => LockMethods(Target, ['Value'], Lock), /not a method/);
});

// --- What the lock prevents ------------------------------------------------------------

function Open(t) {
  const Temp = TempDatabase();
  t.after(() => Temp.cleanup());
  return Temp;
}

// Holds the lock until Release() is called, as a show open would.
function Hold(Lock) {
  const Held = Deferred();
  const Holding = Lock.Exclusive(() => Held.promise);
  return { Release: Held.resolve, Holding };
}

test('two edits to one group sent back to back both stick', async (t) => {
  const Temp = Open(t);
  const Lock = CreateShowLock();
  const Flows = CreateFlowManager({ Db: Temp.Db, Broadcast: RecordingBus(), Lock });
  const [, Flow] = await Flows.Create({ Label: 'Monday' });
  const [, Group] = await Flows.CreateGroup(Flow.FlowID, { Label: 'Act One' });
  await Promise.all([
    Flows.UpdateGroup(Group.RowID, { Label: 'Act Two' }),
    Flows.UpdateGroup(Group.RowID, { Time: '19:30' }),
  ]);
  const [, Groups] = await Flows.GetGroups(Flow.FlowID);
  assert.equal(Groups[0].Label, 'Act Two');
  assert.equal(Groups[0].Time, '19:30');
});

test('an edit waits for a show open to finish, then applies to the show that is open', async (t) => {
  const Temp = Open(t);
  const Lock = CreateShowLock();
  const Flows = CreateFlowManager({ Db: Temp.Db, Broadcast: RecordingBus(), Lock });
  const [, Created] = await Flows.Create({ Label: 'Show A' });
  const Opened = Deferred();
  // Stands in for ShowFile.Open: swaps the show, reloads the managers.
  const Opening = Lock.Exclusive(async () => {
    await Opened.promise;
    await Temp.Db.Run("UPDATE Flows SET Label = 'Show B' WHERE FlowID = ?", [Created.FlowID]);
    await Flows.Reload();
  });
  const Edit = Flows.CreateGroup(Created.FlowID, { Label: 'Act One' });
  await Tick();
  Opened.resolve();
  await Opening;
  const [Err, Group] = await Edit;
  assert.equal(Err, null);
  assert.equal(Group.FlowID, Created.FlowID, 'the group went into the show that is now open');
  assert.equal((await Flows.GetAll())[0].Label, 'Show B', "show B's name was not overwritten");
});

test('every manager that writes to the show takes the same lock', async (t) => {
  const Temp = Open(t);
  const Lock = CreateShowLock();
  const Bus = RecordingBus();
  const Scenes = CreateSceneManager({ Db: Temp.Db, Broadcast: Bus, Lock });
  const Flows = CreateFlowManager({ Db: Temp.Db, Broadcast: Bus, Lock });
  const Writes = {
    Flows: () => Flows.Create({ Label: 'F' }),
    Scenes: () => Scenes.Create({ Label: 'S' }),
    Queue: () =>
      CreateQueueManager({ Db: Temp.Db, Broadcast: Bus, Lock, Flows, Scenes }).Add({ Label: 'Q' }),
    Flags: () => CreateFlagManager({ Db: Temp.Db, Broadcast: Bus, Lock }).Create({ Label: 'F' }),
    'Remote users': () =>
      CreateRemoteUsersManager({ Db: Temp.Db, Broadcast: Bus, Lock }).Create({
        Username: 'u',
        Pin: '1234',
      }),
    'Show colours': () =>
      CreateShowColoursManager({ Db: Temp.Db, Broadcast: Bus, Lock }).Create({
        Label: 'C',
        Colour: '#fff',
      }),
    'Chat rooms': () =>
      CreateChatRoomsManager({ Db: Temp.Db, Broadcast: Bus, Lock, Scenes }).Create({ Label: 'R' }),
    Settings: () =>
      CreateSettingsManager(Temp.Db, undefined, undefined, Bus, undefined, Lock).Set(
        'NOTIFY_OSC_DEBUG',
        true
      ),
  };
  for (const [Name, Write] of Object.entries(Writes)) {
    const { Release, Holding } = Hold(Lock);
    let Done = false;
    const Pending = Write().then((Result) => {
      Done = true;
      return Result;
    });
    await Tick();
    await Tick();
    assert.equal(Done, false, `${Name}: the write waited for the lock`);
    Release();
    await Holding;
    const [Err] = await Pending;
    assert.equal(Err, null, Name);
  }
});

test('reads do not take the lock', async (t) => {
  const Temp = Open(t);
  const Lock = CreateShowLock();
  const Flows = CreateFlowManager({ Db: Temp.Db, Broadcast: RecordingBus(), Lock });
  const { Release, Holding } = Hold(Lock);
  assert.deepEqual(await Flows.GetAll(), []);
  Release();
  await Holding;
});

test('a write that calls another (a scene delete returning its groups) does not wait for itself', async (t) => {
  const Temp = Open(t);
  const Lock = CreateShowLock();
  const Bus = RecordingBus();
  const Scenes = CreateSceneManager({ Db: Temp.Db, Broadcast: Bus, Lock });
  const [, Scene] = await Scenes.Create({ Label: 'Stage' });
  // Duplicate calls Create, both locked: this would hang if re-entry waited.
  const Result = await Promise.race([
    Scenes.Duplicate(Scene.SceneID),
    new Promise((resolve) => setTimeout(() => resolve('hung'), 2000)),
  ]);
  assert.notEqual(Result, 'hung');
  assert.equal(Result[0], null);
});

test('a failing write does not leave the lock held', async (t) => {
  const Temp = Open(t);
  const Lock = CreateShowLock();
  const Flows = CreateFlowManager({ Db: Temp.Db, Broadcast: RecordingBus(), Lock });
  assert.equal((await Flows.Update(404, { Label: 'x' }))[0], 'Flow not found');
  assert.equal(Lock.IsHeld(), false);
  assert.equal((await Flows.Create({ Label: 'After' }))[0], null);
});
