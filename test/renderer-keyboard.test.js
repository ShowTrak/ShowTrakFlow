const test = require('node:test');
const assert = require('node:assert/strict');

// Covers the keyboard shortcuts: what each key press asks for (ResolveShortcut
// in src/UI/js/app/lib/shortcuts.ts), the list shown in the Keyboard Shortcuts
// modal, and the places the two have to agree with something else:
//   - the hints printed in the page's menus and button titles (index.html),
//   - the macOS app menu's accelerators (src/main/app-menu.ts). On macOS the
//     renderer leaves the menu's own items to the native menu; one it leaves
//     that the menu does not have would do nothing, and one both handle would
//     fire twice.
//
// lib/shortcuts.ts is pure, so it is loaded from dist-test/ (the renderer
// compiled to CommonJS) and called
// directly; keyboard.ts (which wires it to the page) is read as source.
const {
  ResolveShortcut,
  SHORTCUTS,
  SHORTCUT_KEYS,
} = require('../dist-test/UI/js/app/lib/shortcuts.js');
const { readText, startTags } = require('./helpers/ui-source');

const KEYBOARD_SOURCE = readText('src', 'UI', 'js', 'app', 'keyboard.ts');

function press(Key, { Ctrl = false, Meta = false, Alt = false, Shift = false, Code } = {}) {
  return { key: Key, code: Code, ctrlKey: Ctrl, metaKey: Meta, altKey: Alt, shiftKey: Shift };
}

/** "Ctrl/Cmd+Shift+S" -> { Key: 's', Shift: true }; null for anything else. */
function parseShortcut(Keys) {
  const M = /^Ctrl\/Cmd\+(Shift\+)?(.+)$/.exec(Keys);
  return M && M[2].length === 1 ? { Key: M[2].toLowerCase(), Shift: Boolean(M[1]) } : null;
}

const pressFor = (Parsed, Extra = {}) =>
  press(Parsed.Key, { Ctrl: true, Shift: Parsed.Shift, ...Extra });

/** keyboard.ts's MAC_MENU_COMMANDS: the commands the native macOS menu owns. */
const MAC_MENU_COMMANDS = new Set(
  [
    .../MAC_MENU_COMMANDS[^=]*=\s*new Set<ShortcutCommand>\(\[([\s\S]*?)\]\)/
      .exec(KEYBOARD_SOURCE)[1]
      .matchAll(/'([A-Z_]+)'/g),
  ].map((M) => M[1])
);

// --- The list ------------------------------------------------------------------

test('every listed shortcut has its keys and what it does', () => {
  assert.ok(SHORTCUTS.length > 10);
  for (const Shortcut of SHORTCUTS) {
    assert.ok(Shortcut.Keys.trim().length > 0, JSON.stringify(Shortcut));
    assert.ok(Shortcut.Action.trim().length > 0, JSON.stringify(Shortcut));
  }
});

test('no two listed shortcuts share keys or describe the same action', () => {
  const Keys = SHORTCUTS.map((S) => S.Keys);
  const Actions = SHORTCUTS.map((S) => S.Action);
  assert.equal(new Set(Keys).size, Keys.length);
  assert.equal(new Set(Actions).size, Actions.length);
});

test('every Ctrl/Cmd shortcut listed does something, and no two do the same', () => {
  const Commands = [];
  for (const Shortcut of SHORTCUTS) {
    const Parsed = parseShortcut(Shortcut.Keys);
    if (!Parsed) continue; // zoom (main process) and Escape
    const Command = ResolveShortcut(pressFor(Parsed));
    assert.ok(Command, `"${Shortcut.Keys}" (${Shortcut.Action}) is not bound`);
    Commands.push(Command);
  }
  assert.equal(Commands.length, 11);
  assert.equal(new Set(Commands).size, Commands.length);
});

test('every label in SHORTCUT_KEYS is listed in the modal', () => {
  const Listed = new Set(SHORTCUTS.map((S) => S.Keys));
  for (const [Name, Keys] of Object.entries(SHORTCUT_KEYS)) {
    assert.ok(Listed.has(Keys), `${Name}: ${Keys}`);
  }
});

// --- ResolveShortcut -----------------------------------------------------------------

test('the alert keys are T, Y and U with Ctrl or Cmd', () => {
  for (const Modifier of [{ Ctrl: true }, { Meta: true }]) {
    assert.equal(ResolveShortcut(press('t', Modifier)), 'ALERT_ACTIONS');
    assert.equal(ResolveShortcut(press('y', Modifier)), 'ALERTS_TRAY');
    assert.equal(ResolveShortcut(press('u', Modifier)), 'DISMISS_ALERTS');
  }
});

test('show files and the modes use ShowTrak Server keys', () => {
  assert.equal(ResolveShortcut(press('n', { Ctrl: true })), 'NEW_SHOW');
  assert.equal(ResolveShortcut(press('o', { Ctrl: true })), 'OPEN_SHOW');
  assert.equal(ResolveShortcut(press('s', { Meta: true })), 'SAVE_SHOW');
  assert.equal(ResolveShortcut(press('S', { Meta: true, Shift: true })), 'SAVE_SHOW_AS');
  assert.equal(ResolveShortcut(press('1', { Ctrl: true })), 'SHOW_MODE');
  assert.equal(ResolveShortcut(press('2', { Ctrl: true })), 'EDIT_MODE');
  assert.equal(ResolveShortcut(press(',', { Meta: true })), 'PREFERENCES');
  assert.equal(ResolveShortcut(press('k', { Ctrl: true })), 'SHORTCUTS');
});

test('a capital letter is the same key (Caps Lock, or Shift held)', () => {
  assert.equal(ResolveShortcut(press('Y', { Ctrl: true })), 'ALERTS_TRAY');
  assert.equal(ResolveShortcut(press('N', { Meta: true })), 'NEW_SHOW');
});

test('Shift only counts where a shortcut has a Shift form', () => {
  // Shift+S is Save As; every other shortcut is exactly Ctrl/Cmd+key.
  assert.equal(ResolveShortcut(press('s', { Ctrl: true, Shift: true })), 'SAVE_SHOW_AS');
  for (const Key of ['t', 'y', 'u', 'n', 'o', 'k', ',']) {
    assert.equal(ResolveShortcut(press(Key, { Ctrl: true, Shift: true })), null, Key);
  }
});

test('Escape closes the alerts or the open panel, on its own', () => {
  assert.equal(ResolveShortcut(press('Escape')), 'CLOSE_PANEL');
  assert.equal(ResolveShortcut(press('Escape', { Shift: true })), 'CLOSE_PANEL');
});

test('keys whose character moves with the layout are matched by the physical key', () => {
  // Shift+1 types "!", and on other layouts the digit row types something else.
  assert.equal(ResolveShortcut(press('!', { Ctrl: true, Code: 'Digit1' })), 'SHOW_MODE');
  assert.equal(ResolveShortcut(press('@', { Meta: true, Code: 'Digit2' })), 'EDIT_MODE');
  assert.equal(ResolveShortcut(press('<', { Ctrl: true, Code: 'Comma' })), 'PREFERENCES');
});

test('a key without Ctrl or Cmd is just typing', () => {
  for (const Key of ['1', 'n', 'k', ',', 'y', 't', 'u', 'Enter', '.', 'a']) {
    assert.equal(ResolveShortcut(press(Key)), null, Key);
    assert.equal(ResolveShortcut(press(Key, { Shift: true })), null, Key);
  }
});

test('Alt cancels a shortcut (AltGr types characters on many layouts)', () => {
  assert.equal(ResolveShortcut(press('n', { Ctrl: true, Alt: true })), null);
  assert.equal(ResolveShortcut(press('y', { Meta: true, Alt: true, Shift: true })), null);
  assert.equal(ResolveShortcut(press('Escape', { Alt: true })), null);
});

test('an unbound key resolves to nothing', () => {
  for (const Key of ['z', 'F5', '0', '=', 'x', 'Enter', 'p', 'r']) {
    assert.equal(ResolveShortcut(press(Key, { Ctrl: true })), null, Key);
  }
});

// --- Agreement with the page and the macOS app menu ------------------------------------

/** What a printed hint does, from the hint text. */
function commandForHint(Hint) {
  const Parsed = parseShortcut(Hint.trim());
  assert.ok(Parsed, `unrecognised hint "${Hint}"`);
  return ResolveShortcut(pressFor(Parsed));
}

test('every shortcut hint printed in the page fires what the control it sits on does', () => {
  const Html = readText('src', 'UI', 'index.html');
  // Each control with a hint, and the command its hint must resolve to.
  const Expected = {
    SHOWTRAK_MENU_NEW_SHOW: 'NEW_SHOW',
    SHOWTRAK_MENU_OPEN_SHOW: 'OPEN_SHOW',
    SHOWTRAK_MENU_SAVE_SHOW: 'SAVE_SHOW',
    SHOWTRAK_MENU_SAVE_SHOW_AS: 'SAVE_SHOW_AS',
    SHOWTRAK_MENU_SHORTCUTS: 'SHORTCUTS',
    SHOWTRAK_MENU_PREFERENCES: 'PREFERENCES',
    ALERTS_BUTTON: 'ALERTS_TRAY',
    ALERTS_DISMISS_ALL: 'DISMISS_ALERTS',
  };
  const Seen = new Set();
  for (const M of Html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
    const Id = /\sid="([^"]+)"/.exec(M[1])?.[1];
    const Hint = /class="menu-shortcut">([^<]+)</.exec(M[2])?.[1];
    if (!Id || !Hint) continue;
    assert.equal(commandForHint(Hint), Expected[Id], `#${Id}: ${Hint}`);
    Seen.add(Id);
  }
  // A hint can also sit in a title (the button's own, or its text).
  for (const M of Html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
    const Id = /\sid="([^"]+)"/.exec(M[1])?.[1];
    const Hint = /\((Ctrl\/Cmd\+[^)]+)\)/.exec(M[1] + M[2])?.[1];
    if (!Id || !Hint) continue;
    assert.equal(commandForHint(Hint), Expected[Id], `#${Id}: ${Hint}`);
    Seen.add(Id);
  }
  for (const Tag of startTags(Html)) {
    const Hint = /\((Ctrl\/Cmd\+[^)]+)\)/.exec(Tag.Attrs.title || '')?.[1];
    if (!Hint) continue;
    assert.equal(commandForHint(Hint), Expected[Tag.Attrs.id], `#${Tag.Attrs.id}: ${Hint}`);
    Seen.add(Tag.Attrs.id);
  }
  assert.deepEqual([...Seen].sort(), Object.keys(Expected).sort());
});

test('every command keyboard.ts runs is one the shortcuts can resolve to', () => {
  const Block = /const COMMANDS: Record<ShortcutCommand[^\n]*\{\n([\s\S]*?)\n\};/.exec(
    KEYBOARD_SOURCE
  );
  assert.ok(Block, 'COMMANDS not found in keyboard.ts');
  const Handled = [...Block[1].matchAll(/^\s*([A-Z_]+):/gm)].map((M) => M[1]);
  const Resolved = new Set();
  for (const Key of 'tyunosk,12'.split('')) {
    for (const Shift of [false, true]) {
      const Command = ResolveShortcut(press(Key, { Ctrl: true, Shift }));
      if (Command) Resolved.add(Command);
    }
  }
  Resolved.add(ResolveShortcut(press('Escape')));
  assert.deepEqual(Handled.sort(), [...Resolved].sort());
});

test('on macOS the menu owns exactly the shortcuts it has accelerators for', () => {
  const AppMenu = readText('src', 'main', 'app-menu.ts');
  const Accelerators = new Set(
    [...AppMenu.matchAll(/accelerator:\s*'([^']+)'/g)].map((M) => M[1].toLowerCase())
  );
  const Owned = new Set();
  for (const Accelerator of Accelerators) {
    const M = /^cmdorctrl\+(shift\+)?(.+)$/.exec(Accelerator);
    assert.ok(M, `unexpected accelerator ${Accelerator}`);
    const Command = ResolveShortcut(press(M[2], { Meta: true, Shift: Boolean(M[1]) }));
    assert.ok(Command, `${Accelerator} is not a renderer shortcut`);
    Owned.add(Command);
  }
  // A command the renderer leaves to a menu item that is not there would do
  // nothing; one both handle would fire twice.
  assert.deepEqual([...Owned].sort(), [...MAC_MENU_COMMANDS].sort());
});

test('nothing in the macOS menu takes the alert keys from the renderer', () => {
  // The View menu is built by hand: the viewMenu role binds Cmd+R (reload) and
  // Cmd+Shift+I (developer tools), which a stage operator must never hit.
  const AppMenu = readText('src', 'main', 'app-menu.ts');
  assert.doesNotMatch(AppMenu, /role:\s*'viewMenu'/);
  assert.doesNotMatch(AppMenu, /role:\s*'(reload|forceReload|toggleDevTools)'/);
  for (const Command of ['ALERT_ACTIONS', 'ALERTS_TRAY', 'DISMISS_ALERTS', 'CLOSE_PANEL']) {
    assert.equal(MAC_MENU_COMMANDS.has(Command), false, Command);
  }
});
