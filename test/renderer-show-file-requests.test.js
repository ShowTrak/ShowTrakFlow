const test = require('node:test');
const assert = require('node:assert/strict');
const { installModuleMocks, matchesModule } = require('./helpers/main-mocks');

// Covers OpenRequestedShow and RenderShowFile in src/UI/js/app/show-file.ts.
//
// OpenRequestedShow: a show file opened from the operating system (double-clicked
// in Finder or Explorer). What is at stake: it replaces the running show, so
// unsaved changes are offered a save first, a file arriving while a show is open
// asks before replacing it, and nothing is opened when the operator cancels.
//
// RenderShowFile: the title bar follows the open file, and a different show
// (another Generation) closes everything still pointing at the old one. Scenes,
// groups and flows count their IDs from 1 in every file, so an editor left open
// would save over the wrong item in the new show.
//
// Loaded from dist-test/ (the renderer, compiled to CommonJS), with
// the jQuery-driven modules it imports stubbed out.

const Log = { Confirms: [], Calls: [], Notes: [], Closed: [], Discarded: [] };
const Answers = { Confirm: [] };
const restore = installModuleMocks([
  {
    match: matchesModule('/lib/toasts'),
    value: {
      ConfirmationDialog: async (Message, Options) => {
        Log.Confirms.push({ Message, Options });
        return Answers.Confirm.shift();
      },
      CancelConfirmation: () => Log.Discarded.push('CancelConfirmation'),
      Notify: async (Message, Type) => Log.Notes.push([Type, Message]),
    },
  },
  {
    match: matchesModule('/lib/modal'),
    value: {
      closeModal: (ID) => Log.Closed.push(ID),
      openModal: () => {},
      closeAllModals: () => Log.Discarded.push('closeAllModals'),
    },
  },
  // The editors and panels a show change closes: replaced by recorders.
  ...[
    ['/alert-rules', 'DiscardAlertRuleEditor'],
    ['/chat-panel', 'CloseChatRoom'],
    ['/flows-panel', 'CloseFlow'],
    ['/group-editor', 'DiscardGroupEditor'],
    ['/icon-picker', 'DiscardIconPicker'],
    ['/item-editor', 'DiscardItemEditor'],
    ['/scene-editor', 'DiscardSceneEditor'],
    ['/scenes', 'ForgetSeenNotes'],
  ].map(([Suffix, Name]) => ({
    match: matchesModule(Suffix),
    value: { [Name]: () => Log.Discarded.push(Name) },
  })),
]);
test.after(() => {
  restore();
  delete global.$;
  delete global.document;
  delete global.window;
});

const ShowFileUI = require('../dist-test/UI/js/app/show-file.js');
const State = require('../dist-test/UI/js/app/state.js');

const Nodes = { Name: null, Title: null };
let Request = null;
let LegacyData = false;
global.document = { title: '' };
global.$ = (Selector) => {
  assert.equal(Selector, '#APPLICATION_NAVBAR_FILE');
  const Wrapped = {
    text: (Value) => ((Nodes.Name = Value), Wrapped),
    attr: (Name, Value) => ((Nodes[Name] = Value), Wrapped),
    toggleClass: (Name, On) => ((Nodes[Name] = On), Wrapped),
  };
  return Wrapped;
};
global.window = {
  API: {
    TakeShowFileRequest: async () => (Log.Calls.push('Take'), [null, Request]),
    OpenRequestedShow: async () => (
      Log.Calls.push('Open'),
      [null, { Status: 'Opened', FilePath: Request.FilePath }]
    ),
    SaveShow: async () => (Log.Calls.push('Save'), [null, 'Saved']),
    SaveShowAs: async () => (Log.Calls.push('SaveAs'), [null, 'Saved']),
    HasUnsavedShowData: async () => LegacyData,
  },
};

function Reset({
  FilePath = '/shows/Main.showtrakflow',
  Unsaved = false,
  Source = 'Running',
} = {}) {
  State.setShowFile({ FilePath, Unsaved, Generation: State.ShowFile.Generation });
  Request = { FilePath: '/shows/Other.showtrakflow', Source };
  LegacyData = false;
  Answers.Confirm = [];
  for (const List of Object.values(Log)) List.length = 0;
}

test('nothing waiting does nothing', async () => {
  Reset();
  Request = null;
  assert.equal(await ShowFileUI.OpenRequestedShow(), 'None');
  assert.deepEqual(Log.Calls, ['Take']);
});

test('a file that launched the app opens without asking', async () => {
  Reset({ Source: 'Launch' });
  assert.equal(await ShowFileUI.OpenRequestedShow(), 'Opened');
  assert.deepEqual(Log.Calls, ['Take', 'Open']);
  assert.equal(Log.Confirms.length, 0);
  assert.ok(Log.Closed.includes('SHOWTRAK_MODAL_NO_SHOW'));
});

test('while a show is running it asks first, and Cancel opens nothing', async () => {
  Reset();
  Answers.Confirm = [false];
  assert.equal(await ShowFileUI.OpenRequestedShow(), 'Cancelled');
  assert.match(Log.Confirms[0].Message, /Open Other\? This closes Main/);
  assert.deepEqual(Log.Calls, ['Take']);

  Reset();
  Answers.Confirm = [true];
  assert.equal(await ShowFileUI.OpenRequestedShow(), 'Opened');
  assert.deepEqual(Log.Calls, ['Take', 'Open']);
});

test('unsaved changes are offered a save first, even at launch', async () => {
  for (const [Answer, Expected, Calls] of [
    [true, 'Opened', ['Take', 'Save', 'Open']],
    ['alt', 'Opened', ['Take', 'Open']],
    [false, 'Cancelled', ['Take']],
  ]) {
    Reset({ Unsaved: true, Source: 'Launch' });
    Answers.Confirm = [Answer];
    assert.equal(await ShowFileUI.OpenRequestedShow(), Expected, String(Answer));
    assert.deepEqual(Log.Calls, Calls, String(Answer));
    assert.equal(Log.Confirms.length, 1, 'asked once, not again to replace');
    assert.match(Log.Confirms[0].Message, /unsaved changes/);
  }
});

test('a show from before show files is offered a Save As first', async () => {
  Reset({ FilePath: null, Source: 'Launch' });
  LegacyData = true;
  Answers.Confirm = [true];
  assert.equal(await ShowFileUI.OpenRequestedShow(), 'Opened');
  assert.deepEqual(Log.Calls, ['Take', 'SaveAs', 'Open']);
});

test('requests are handled one after another', async () => {
  Reset();
  Answers.Confirm = [true, true];
  const [A, B] = await Promise.all([
    ShowFileUI.OpenRequestedShow(),
    ShowFileUI.OpenRequestedShow(),
  ]);
  assert.deepEqual([A, B], ['Opened', 'Opened']);
  assert.deepEqual(Log.Calls, ['Take', 'Open', 'Take', 'Open']);
});

// --- RenderShowFile -----------------------------------------------------------------

const SHOW_CHANGE_CLEARS = [
  'CancelConfirmation',
  'DiscardIconPicker',
  'DiscardGroupEditor',
  'DiscardSceneEditor',
  'DiscardItemEditor',
  'DiscardAlertRuleEditor',
  'CloseFlow',
  'CloseChatRoom',
  'ForgetSeenNotes',
  'closeAllModals',
];

test('the title bar and window title follow the open file', () => {
  Reset();
  ShowFileUI.RenderShowFile({
    FilePath: '/shows/Main.showtrakflow',
    Unsaved: false,
    Generation: 0,
  });
  assert.equal(Nodes.Name, 'Main');
  assert.equal(Nodes.title, '/shows/Main.showtrakflow');
  assert.equal(Nodes['is-unsaved'], false);
  assert.equal(document.title, 'Main - ShowTrak Flow');
  assert.equal(State.ShowFile.FilePath, '/shows/Main.showtrakflow');
});

test('unsaved changes are marked in both titles', () => {
  Reset();
  ShowFileUI.RenderShowFile({
    FilePath: 'C:\\Shows\\Evening.ShowTrakFlow',
    Unsaved: true,
    Generation: 0,
  });
  assert.equal(Nodes.Name, 'Evening');
  assert.equal(Nodes['is-unsaved'], true);
  assert.equal(document.title, 'Evening (unsaved) - ShowTrak Flow');
});

test("with no show open the titles are the app's own, and nothing is marked unsaved", () => {
  Reset();
  ShowFileUI.RenderShowFile({ FilePath: null, Unsaved: true, Generation: 0 });
  assert.equal(Nodes.Name, '');
  assert.equal(Nodes.title, '');
  assert.equal(Nodes['is-unsaved'], false);
  assert.equal(document.title, 'ShowTrak Flow');
});

test('the same show pushed again closes nothing', () => {
  Reset();
  State.setShowFile({ FilePath: '/shows/Main.showtrakflow', Unsaved: false, Generation: 4 });
  ShowFileUI.RenderShowFile({ FilePath: '/shows/Main.showtrakflow', Unsaved: true, Generation: 4 });
  assert.deepEqual(Log.Discarded, []);
});

test('a different show closes every editor, panel and question that was about the old one', () => {
  Reset();
  State.setShowFile({ FilePath: '/shows/Main.showtrakflow', Unsaved: false, Generation: 4 });
  State.SettingDebounceTimers.set(
    'OSC_PORT',
    setTimeout(() => assert.fail('a save for the old show ran'), 20)
  );
  ShowFileUI.RenderShowFile({
    FilePath: '/shows/Other.showtrakflow',
    Unsaved: false,
    Generation: 5,
  });
  assert.deepEqual([...Log.Discarded].sort(), [...SHOW_CHANGE_CLEARS].sort());
  assert.equal(
    Log.Discarded.at(-1),
    'closeAllModals',
    'modals close last, after the editors are let go'
  );
  // A setting saved after a pause is dropped, not run against the new show.
  assert.equal(State.SettingDebounceTimers.size, 0);
  assert.equal(State.ShowFile.Generation, 5);
});

test('the same file opened again as a new show still counts as a different show', () => {
  Reset();
  State.setShowFile({ FilePath: '/shows/Main.showtrakflow', Unsaved: false, Generation: 1 });
  ShowFileUI.RenderShowFile({
    FilePath: '/shows/Main.showtrakflow',
    Unsaved: false,
    Generation: 2,
  });
  assert.ok(Log.Discarded.includes('DiscardSceneEditor'));
});
