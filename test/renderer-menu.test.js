const test = require('node:test');
const assert = require('node:assert/strict');
const { installModuleMocks, matchesModule } = require('./helpers/main-mocks');
const { readText, startTags, htmlIds } = require('./helpers/ui-source');

// Covers src/UI/js/app/menu.ts: what each menu ID does (the bottom bar's menus
// and the macOS app menu send the same IDs), that nothing runs while a
// show-file prompt waits for its answer, that a failing action is reported and
// not thrown, that closing the app asks first when shutdown protection is on
// (and only in SHOW mode), and that the "+" button and the side rail are
// wired to panels and the scene editor.
//
// Loaded from dist-test/ (the renderer, compiled to CommonJS), with the
// modules menu.ts hands work to replaced by recorders, so nothing needs a DOM.

const Log = { Calls: [], Notes: [], Confirms: [], Prompt: false, Throw: null };
const Answers = { Confirm: [] };
const Record =
  (Name) =>
  (...Args) => {
    Log.Calls.push([Name, ...Args]);
    if (Log.Throw === Name) throw new Error('boom');
  };

const restore = installModuleMocks([
  {
    match: matchesModule('/alert-rules'),
    value: { OpenAlertRules: Record('OpenAlertRules') },
  },
  {
    match: matchesModule('/keyboard'),
    value: { ShowShortcutsModal: Record('ShowShortcutsModal') },
  },
  {
    match: matchesModule('/lib/modal'),
    value: {
      openModal: Record('openModal'),
      closeModal: () => {},
      PromptOpen: () => Log.Prompt,
    },
  },
  {
    match: matchesModule('/lib/toasts'),
    value: {
      ConfirmationDialog: async (Message, Options) => {
        Log.Confirms.push({ Message, Options });
        return Answers.Confirm.shift();
      },
      Notify: async (Message, Type) => Log.Notes.push([Type, Message]),
    },
  },
  {
    match: matchesModule('/modals'),
    value: {
      CloseAllModals: async () => Log.Calls.push(['CloseAllModals']),
      OpenAboutModal: Record('OpenAboutModal'),
    },
  },
  {
    match: matchesModule('/osc-reference'),
    value: { OpenOscReference: Record('OpenOscReference') },
  },
  {
    match: matchesModule('/scene-editor'),
    value: { OpenSceneEditor: Record('OpenSceneEditor') },
  },
  {
    match: matchesModule('/show-file'),
    value: {
      NewShow: Record('NewShow'),
      OpenShow: Record('OpenShow'),
      SaveShow: Record('SaveShow'),
      SaveShowAs: Record('SaveShowAs'),
    },
  },
  {
    match: matchesModule('/side-panels'),
    value: { TogglePanel: Record('TogglePanel') },
  },
  {
    match: matchesModule('/web-ui-info'),
    value: { OpenWebUIInfo: Record('OpenWebUIInfo') },
  },
  {
    match: matchesModule('/wire-app-updates'),
    value: { OpenAppUpdateModal: Record('OpenAppUpdateModal') },
  },
]);

const Handlers = new Map();
global.$ = (Selector) => ({
  on: (_Event, Handler) => Handlers.set(Selector, Handler),
});
global.window = {
  API: {
    SetMode: async (Mode) => Log.Calls.push(['SetMode', Mode]),
    Shutdown: async (Force) => Log.Calls.push(['Shutdown', Force]),
    OpenBackupsFolder: () => Log.Calls.push(['OpenBackupsFolder']),
    OpenLogsFolder: () => Log.Calls.push(['OpenLogsFolder']),
    OnAppMenuAction: (Callback) => (Handlers.set('appMenu', Callback), () => {}),
    OnShutdownRequested: (Callback) => (Handlers.set('shutdown', Callback), () => {}),
  },
};

const Menu = require('../dist-test/UI/js/app/menu.js');
const State = require('../dist-test/UI/js/app/state.js');

test.after(() => {
  restore();
  delete global.$;
  delete global.window;
});

function Reset({ Mode = 'SHOW', Protect = true } = {}) {
  State.setMode(Mode);
  State.setSettings([{ Key: 'SYSTEM_CONFIRM_SHUTDOWN_ON_ALT_F4', Value: Protect }]);
  Answers.Confirm = [];
  Log.Prompt = false;
  Log.Throw = null;
  Log.Calls.length = 0;
  Log.Notes.length = 0;
  Log.Confirms.length = 0;
}

// --- RunMenuAction ----------------------------------------------------------------

test('each menu ID hands over to the panel, editor or modal it names', async () => {
  const Expected = {
    MENU_NEW_SCENE: [['OpenSceneEditor']],
    MENU_PANEL_QUEUE: [['TogglePanel', 'queue']],
    MENU_PANEL_FLOWS: [['TogglePanel', 'flows']],
    MENU_PANEL_CHAT: [['TogglePanel', 'chat']],
    MENU_PANEL_SHOW_SETTINGS: [['TogglePanel', 'show-settings']],
    SHOWTRAK_MENU_NEW_SHOW: [['NewShow']],
    SHOWTRAK_MENU_OPEN_SHOW: [['OpenShow']],
    SHOWTRAK_MENU_SAVE_SHOW: [['SaveShow']],
    SHOWTRAK_MENU_SAVE_SHOW_AS: [['SaveShowAs']],
    SHOWTRAK_MENU_BACKUPS_FOLDER: [['OpenBackupsFolder']],
    SHOWTRAK_MENU_LOGS_FOLDER: [['OpenLogsFolder']],
    SHOWTRAK_MENU_ALERT_RULES: [['OpenAlertRules']],
    SHOWTRAK_MENU_WEB_UI: [['OpenWebUIInfo']],
    SHOWTRAK_MENU_OSC_REFERENCE: [['OpenOscReference']],
    SHOWTRAK_MENU_SHORTCUTS: [['ShowShortcutsModal']],
    SHOWTRAK_MENU_CHECK_UPDATES: [['OpenAppUpdateModal']],
    SHOWTRAK_MENU_ABOUT: [['OpenAboutModal']],
    // Preferences close whatever is open first, then open their own modal.
    SHOWTRAK_MENU_PREFERENCES: [['CloseAllModals'], ['openModal', 'SHOWTRAK_MODAL_SETTINGS']],
    EMPTY_SETTINGS_BUTTON: [['CloseAllModals'], ['openModal', 'SHOWTRAK_MODAL_SETTINGS']],
  };
  for (const [ID, Calls] of Object.entries(Expected)) {
    Reset();
    await Menu.RunMenuAction(ID);
    assert.deepEqual(Log.Calls, Calls, ID);
    assert.deepEqual(Log.Notes, [], ID);
  }
});

test('the empty page button goes to EDIT mode first, since scenes are made there', async () => {
  Reset({ Mode: 'SHOW' });
  await Menu.RunMenuAction('EMPTY_CREATE_BUTTON');
  assert.deepEqual(Log.Calls, [['SetMode', 'EDIT'], ['OpenSceneEditor']]);

  Reset({ Mode: 'EDIT' });
  await Menu.RunMenuAction('EMPTY_CREATE_BUTTON');
  assert.deepEqual(Log.Calls, [['OpenSceneEditor']]);
});

test('an ID the menu does not know does nothing, and does not throw', async () => {
  Reset();
  for (const ID of ['', 'NOT_A_MENU_ITEM', 'toString', '__proto__']) {
    await Menu.RunMenuAction(ID);
  }
  assert.deepEqual(Log.Calls, []);
  assert.deepEqual(Log.Notes, []);
});

test('nothing runs while a show-file prompt waits for its answer', async () => {
  // The macOS menu bar stays live behind the prompt: Open Show now could lose
  // the show it is asking about.
  Reset();
  Log.Prompt = true;
  for (const ID of ['SHOWTRAK_MENU_OPEN_SHOW', 'SHOWTRAK_MENU_NEW_SHOW', 'MENU_NEW_SCENE']) {
    await Menu.RunMenuAction(ID);
  }
  assert.deepEqual(Log.Calls, []);
});

test('an action that fails is reported to the operator, not thrown', async () => {
  Reset();
  Log.Throw = 'OpenShow';
  await assert.doesNotReject(Menu.RunMenuAction('SHOWTRAK_MENU_OPEN_SHOW'));
  assert.deepEqual(Log.Notes, [['error', 'That action failed.']]);
});

// --- Closing the app --------------------------------------------------------------------

test('closing in SHOW mode asks first, and Cancel keeps the app open', async () => {
  Reset({ Mode: 'SHOW', Protect: true });
  Answers.Confirm = [false];
  await Menu.RequestShutdown();
  assert.equal(Log.Confirms.length, 1);
  assert.match(Log.Confirms[0].Message, /^Close ShowTrak Flow\?$/);
  assert.equal(Log.Confirms[0].Options.ConfirmLabel, 'Close ShowTrak Flow');
  assert.deepEqual(Log.Calls, []);

  Answers.Confirm = [true];
  await Menu.RequestShutdown();
  assert.deepEqual(Log.Calls, [['Shutdown', true]]);
});

test('closing in EDIT mode, or with the protection off, does not ask', async () => {
  Reset({ Mode: 'EDIT', Protect: true });
  await Menu.RequestShutdown();
  assert.deepEqual(Log.Calls, [['Shutdown', true]]);
  assert.equal(Log.Confirms.length, 0);

  Reset({ Mode: 'SHOW', Protect: false });
  await Menu.RequestShutdown();
  assert.deepEqual(Log.Calls, [['Shutdown', true]]);
  assert.equal(Log.Confirms.length, 0);
});

test('the protection is on when the setting has not been pushed yet', async () => {
  Reset({ Mode: 'SHOW' });
  State.setSettings([]);
  Answers.Confirm = [false];
  await Menu.RequestShutdown();
  assert.equal(Log.Confirms.length, 1);
  assert.deepEqual(Log.Calls, []);
});

// --- InitMenu --------------------------------------------------------------------------

test('InitMenu wires every menu ID to its element, the app menu and the close request', async () => {
  Reset();
  Handlers.clear();
  Menu.InitMenu();
  assert.ok(Handlers.has('#MENU_NEW_SCENE'));
  assert.ok(Handlers.has('#SHOWTRAK_MENU_PREFERENCES'));
  assert.ok(Handlers.has('#EMPTY_CREATE_BUTTON'));

  // A click on a button runs its action.
  Handlers.get('#MENU_PANEL_CHAT')();
  assert.deepEqual(Log.Calls, [['TogglePanel', 'chat']]);

  // The macOS menu sends the same IDs.
  Log.Calls.length = 0;
  Handlers.get('appMenu')('SHOWTRAK_MENU_SAVE_SHOW');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(Log.Calls, [['SaveShow']]);

  // A close request from the main process asks like the menu item does.
  Log.Calls.length = 0;
  Answers.Confirm = [true];
  Handlers.get('shutdown')();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(Log.Confirms.length, 1);
  assert.deepEqual(Log.Calls, [['Shutdown', true]]);
});

// --- The markup around it -----------------------------------------------------------------

test('every ID the menu binds is a real element, and every panel ID names a panel button', () => {
  const Html = readText('src', 'UI', 'index.html');
  const Ids = new Set(htmlIds(Html));
  const Source = readText('src', 'UI', 'js', 'app', 'menu.ts');
  const Block = /const ACTIONS\b[^\n]*=\s*\{\n([\s\S]*?)\n\};/.exec(Source);
  const Bound = [...Block[1].matchAll(/^\s*([A-Z_]+):/gm)].map((M) => M[1]);
  // The macOS menu reaches the panel IDs (Queue, Flows, ...) with no button of the same ID.
  const AppMenuOnly = new Set(Bound.filter((ID) => ID.startsWith('MENU_PANEL_')));
  assert.deepEqual(
    Bound.filter((ID) => !Ids.has(ID) && !AppMenuOnly.has(ID)),
    []
  );
  const Panels = startTags(Html)
    .filter((Tag) => Tag.Attrs.class === 'app-side-icon-btn')
    .map((Tag) => Tag.Attrs['data-side-panel'])
    .sort();
  assert.deepEqual(Panels, ['chat', 'flows', 'queue', 'show-settings']);
  for (const Panel of Panels) {
    assert.match(Source, new RegExp(`TogglePanel\\('${Panel}'\\)`), Panel);
  }
});

test('the controls that change what a show is made of only show in EDIT mode', () => {
  const Css = readText('src', 'UI', 'css', 'parts', '10-flow.css');
  assert.match(Css, /\n\.edit-only \{\s*display: none !important;/);
  assert.match(Css, /body\.mode-edit \.edit-only \{\s*display: inline-flex !important;/);
  const Html = readText('src', 'UI', 'index.html');
  const EditOnly = new Set(
    startTags(Html)
      .filter((Tag) => (Tag.Attrs.class || '').split(/\s+/).includes('edit-only'))
      .map((Tag) => Tag.Attrs.id)
  );
  // The + button for a scene, and every "New" that adds to the show's setup.
  for (const ID of [
    'MENU_NEW_SCENE',
    'QUEUE_ADD',
    'FLOW_NEW',
    'FLOW_EDIT',
    'FLOW_GROUP_NEW',
    'FLAG_NEW',
    'REMOTE_USER_NEW',
    'SHOW_COLOUR_NEW',
    'SHOW_COLOUR_RESET',
    'CUSTOM_ROOM_NEW',
  ]) {
    assert.ok(EditOnly.has(ID), `#${ID} should be edit-only`);
  }
  // Running the show is never hidden.
  for (const ID of ['QUEUE_LOAD_NEXT', 'QUEUE_LOAD_FLOW', 'QUEUE_RESET', 'CHAT_INPUT']) {
    assert.ok(!EditOnly.has(ID), `#${ID} must stay available in SHOW mode`);
  }
});
