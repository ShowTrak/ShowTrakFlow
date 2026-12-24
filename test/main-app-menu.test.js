const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { installModuleMocks, matchesModule } = require('./helpers/main-mocks');

// Exercises src/main/app-menu.ts: the macOS menu bar.
//
// Menu items reach the renderer as an action ID, which the renderer resolves
// against its ACTIONS map (src/UI/js/app/menu.ts) or clicks the element with
// that ID (src/UI/index.html). Neither side fails loudly when an ID matches
// nothing: the menu item just does nothing. So every ID the menu sends is
// checked against both renderer files here, read as text. The standard Edit
// menu is pinned too: without it, copy and paste do not work in text fields
// on macOS (0.1 shipped without it).

const built = [];
const applied = [];
const restore = installModuleMocks([
  {
    match: matchesModule('electron/main'),
    value: {
      Menu: {
        buildFromTemplate: (Template) => {
          built.push(Template);
          return { template: Template };
        },
        setApplicationMenu: (Menu) => applied.push(Menu),
      },
    },
  },
]);
test.after(() => restore());

const { buildMacAppMenuTemplate, configureApplicationMenu } = require('../dist/main/app-menu');

const ROOT = path.join(__dirname, '..');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'src', 'UI', 'index.html'), 'utf8');
const MENU_TS = fs.readFileSync(path.join(ROOT, 'src', 'UI', 'js', 'app', 'menu.ts'), 'utf8');

const ELEMENT_IDS = new Set([...INDEX_HTML.matchAll(/\bid="([^"]+)"/g)].map((M) => M[1]));
const ACTION_KEYS = (() => {
  const Block = /const ACTIONS\b[\s\S]*?= \{\n([\s\S]*?)\n\};/.exec(MENU_TS);
  assert.ok(Block, 'the ACTIONS map was not found in src/UI/js/app/menu.ts');
  return new Set([...Block[1].matchAll(/^\s*([A-Z0-9_]+)\s*:/gm)].map((M) => M[1]));
})();

/** Build the template with recording deps. */
function template() {
  const sent = [];
  const modes = [];
  const Template = buildMacAppMenuTemplate({
    sendAppMenuAction: (ID) => sent.push(ID),
    setMode: (Mode) => modes.push(Mode),
  });
  const Flow = Template.find((Item) => Item.label === 'Flow').submenu;
  const File = Template.find((Item) => Item.label === 'File').submenu;
  const View = Template.find((Item) => Item.label === 'View').submenu;
  return { Template, Flow, File, View, sent, modes };
}

/** Click every item that sends an action (not the mode items or roles). */
function clickAll(Items) {
  for (const Item of Items) {
    if (Item.type === 'separator' || Item.role || /Mode$/.test(Item.label)) continue;
    Item.click();
  }
}

/** Run `fn` with process.platform forced to `platform`, then restore it. */
function withPlatform(platform, fn) {
  const original = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  try {
    return fn();
  } finally {
    Object.defineProperty(process, 'platform', original);
  }
}

const MENU_BAR = ['appMenu', 'File', 'Flow', 'editMenu', 'View', 'windowMenu'];

test('the menu bar is the app menu, File, Flow, Edit, View and Window', () => {
  const { Template } = template();
  assert.deepEqual(
    Template.map((Item) => Item.role || Item.label),
    MENU_BAR
  );
});

test('the File menu is the show file and its folders, as in ShowTrak Server', () => {
  const { File } = template();
  assert.deepEqual(
    File.map((Item) =>
      Item.type === 'separator' ? '---' : `${Item.label} ${Item.accelerator ?? ''}`.trim()
    ),
    [
      'New Show CmdOrCtrl+N',
      'Open... CmdOrCtrl+O',
      'Save CmdOrCtrl+S',
      'Save As... CmdOrCtrl+Shift+S',
      '---',
      'Open Logs Folder',
      'Open Backups Folder',
    ]
  );
});

test('the View menu has zoom and full screen, but no reload (the role would bind Cmd+R to reloading the page)', () => {
  const { View } = template();
  assert.deepEqual(
    View.map((Item) => Item.role || Item.type),
    ['resetZoom', 'zoomIn', 'zoomOut', 'separator', 'togglefullscreen']
  );
});

test('the Flow menu lists its items in order', () => {
  const { Flow } = template();
  assert.deepEqual(
    Flow.map((Item) => (Item.type === 'separator' ? '---' : Item.label)),
    [
      'Show Mode',
      'Edit Mode',
      '---',
      'Queue',
      'Flows',
      'Chat',
      'Show Settings',
      '---',
      'Alert Rules',
      'Web UI',
      'OSC Reference',
      '---',
      'Keyboard Shortcuts',
      'Check for Updates',
      'About',
      '---',
      'ShowTrak Flow Preferences',
      'Close ShowTrak Flow',
    ]
  );
});

test('separators never lead, trail or double up', () => {
  const { Flow } = template();
  assert.notEqual(Flow[0].type, 'separator');
  assert.notEqual(Flow.at(-1).type, 'separator');
  for (let I = 1; I < Flow.length; I++) {
    assert.ok(
      !(Flow[I].type === 'separator' && Flow[I - 1].type === 'separator'),
      `two separators at ${I}`
    );
  }
});

test('the keyboard accelerators are the documented ones', () => {
  const { Flow } = template();
  const Accelerators = Object.fromEntries(
    Flow.filter((Item) => Item.accelerator).map((Item) => [Item.label, Item.accelerator])
  );
  assert.deepEqual(Accelerators, {
    'Show Mode': 'CmdOrCtrl+1',
    'Edit Mode': 'CmdOrCtrl+2',
    'Keyboard Shortcuts': 'CmdOrCtrl+K',
    'ShowTrak Flow Preferences': 'CmdOrCtrl+,',
  });
});

test('no accelerator is used twice or clashes with the standard Edit menu', () => {
  const { Flow, File } = template();
  const Used = [...File, ...Flow]
    .filter((Item) => Item.accelerator)
    .map((Item) => Item.accelerator);
  assert.equal(new Set(Used).size, Used.length);
  // editMenu owns these; a duplicate would break copy/paste in text fields.
  for (const Reserved of ['C', 'V', 'X', 'Z', 'A', 'Q', 'W', 'H', 'M']) {
    assert.equal(Used.includes(`CmdOrCtrl+${Reserved}`), false, `CmdOrCtrl+${Reserved} is taken`);
  }
});

test('the mode items set the mode directly', () => {
  const { Flow, modes, sent } = template();
  Flow.find((Item) => Item.label === 'Show Mode').click();
  Flow.find((Item) => Item.label === 'Edit Mode').click();
  assert.deepEqual(modes, ['SHOW', 'EDIT']);
  assert.deepEqual(sent, []);
});

test('every other item sends its action ID to the renderer', () => {
  const { File, Flow, sent, modes } = template();
  clickAll(File);
  clickAll(Flow);
  assert.deepEqual(sent, [
    'SHOWTRAK_MENU_NEW_SHOW',
    'SHOWTRAK_MENU_OPEN_SHOW',
    'SHOWTRAK_MENU_SAVE_SHOW',
    'SHOWTRAK_MENU_SAVE_SHOW_AS',
    'SHOWTRAK_MENU_LOGS_FOLDER',
    'SHOWTRAK_MENU_BACKUPS_FOLDER',
    'MENU_PANEL_QUEUE',
    'MENU_PANEL_FLOWS',
    'MENU_PANEL_CHAT',
    'MENU_PANEL_SHOW_SETTINGS',
    'SHOWTRAK_MENU_ALERT_RULES',
    'SHOWTRAK_MENU_WEB_UI',
    'SHOWTRAK_MENU_OSC_REFERENCE',
    'SHOWTRAK_MENU_SHORTCUTS',
    'SHOWTRAK_MENU_CHECK_UPDATES',
    'SHOWTRAK_MENU_ABOUT',
    'SHOWTRAK_MENU_PREFERENCES',
    'SHOWTRAK_MENU_SHUTDOWN',
  ]);
  assert.deepEqual(modes, []);
});

test('every action ID the menu sends is handled by the renderer', () => {
  assert.ok(ACTION_KEYS.size > 0, 'no ACTIONS keys were parsed');
  const { File, Flow, sent } = template();
  clickAll(File);
  clickAll(Flow);
  for (const ID of sent) {
    assert.ok(
      ACTION_KEYS.has(ID) || ELEMENT_IDS.has(ID),
      `${ID} is neither an ACTIONS key in menu.ts nor an element id in index.html`
    );
  }
});

test('every renderer action is reachable from the menu bar or from the button with its id', () => {
  const { File, Flow, sent } = template();
  clickAll(File);
  clickAll(Flow);
  for (const Key of ACTION_KEYS) {
    assert.ok(
      sent.includes(Key) || ELEMENT_IDS.has(Key),
      `the renderer handles ${Key} but no menu item or button sends it`
    );
  }
});

test('every item has a label, and either a role, a submenu or a click handler', () => {
  const { File, Flow } = template();
  for (const Item of [...File, ...Flow]) {
    if (Item.type === 'separator') continue;
    assert.equal(typeof Item.label, 'string');
    assert.equal(typeof Item.click, 'function', `${Item.label} does nothing`);
  }
});

test('on macOS the template is installed as the application menu', () => {
  built.length = 0;
  applied.length = 0;
  const Deps = { sendAppMenuAction() {}, setMode() {} };
  withPlatform('darwin', () => configureApplicationMenu(Deps));
  assert.equal(built.length, 1);
  assert.deepEqual(
    built[0].map((Item) => Item.role || Item.label),
    MENU_BAR
  );
  assert.deepEqual(applied, [{ template: built[0] }]);
});

test('everywhere else the application menu is removed', () => {
  for (const Platform of ['win32', 'linux']) {
    built.length = 0;
    applied.length = 0;
    withPlatform(Platform, () =>
      configureApplicationMenu({ sendAppMenuAction() {}, setMode() {} })
    );
    assert.equal(built.length, 0, Platform);
    assert.deepEqual(applied, [null], Platform);
  }
});
