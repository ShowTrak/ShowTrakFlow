const test = require('node:test');
const assert = require('node:assert/strict');

// Markup/code consistency for the two pages the app serves, read as text (no
// DOM): src/UI/index.html (the desktop window) against the renderer sources in
// src/UI/js/app, and src/WebUI/index.html against web-ui-main.ts.
//
// jQuery fails silently: `$('#TYPO').on('click', ...)` binds nothing and
// throws nothing, so an id renamed on one side and not the other is a dead
// button that no other test notices. The same goes for a modal whose titlebar
// placeholder is never filled, a stylesheet variable that is never defined, an
// inline script the Content-Security-Policy quietly refuses to run, a control
// a screen reader cannot name, or a class that is styled but never put on
// anything (or put on something but never styled, which is how a typo in a
// class name looks).
const path = require('node:path');
const {
  readText,
  exists,
  parseAttributes,
  startTags,
  stripHtmlComments,
  htmlIds,
  listFiles,
} = require('./helpers/ui-source');
const { BUNDLES } = require('../scripts/build-renderer.js');
const { DefaultSettings, Groups } = require('../dist/Modules/SettingsManager/DefaultSettings.js');

const APP_DIR = path.join('src', 'UI', 'js', 'app');
const DESKTOP_HTML = readText('src', 'UI', 'index.html');
const WEB_UI_HTML = readText('src', 'WebUI', 'index.html');
const DESKTOP_IDS = new Set(htmlIds(DESKTOP_HTML));
const WEB_UI_IDS = new Set(htmlIds(WEB_UI_HTML));

/**
 * The desktop renderer's sources: every module but the Web UI entry, and the
 * renderer kit it bundles from shared/ (the toasts, dialogs and Software Update
 * modal build and look up their ids there).
 */
const DESKTOP_SOURCES = new Map(
  [
    ...listFiles(APP_DIR, /\.ts$/),
    ...listFiles(path.join(APP_DIR, 'lib'), /\.ts$/),
    ...listFiles(path.join('shared', 'src', 'ui'), /(?<!\.d)\.ts$/),
  ]
    .filter((File) => path.basename(File) !== 'web-ui-main.ts')
    .map((File) => [File, readText(File)])
);
const WEB_UI_SOURCE = readText(APP_DIR, 'web-ui-main.ts');
const FLOW_CSS = readText('src', 'UI', 'css', 'parts', '10-flow.css');

/**
 * Source text without its comments and its import paths (a name in a comment,
 * or in './side-panels', is not a use of it).
 */
function stripCodeComments(Text) {
  return Text.replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1')
    .replace(/\bfrom\s+'[^']*'/g, 'from')
    .replace(/\bimport\('[^']*'\)/g, 'import()');
}

function source(Name) {
  return readText(APP_DIR, Name);
}

/**
 * Ids a source looks up by literal: '#ID' selectors (anywhere in a string,
 * including '#A, #B' lists and '#ID .child') and getElementById('ID'). An id
 * followed by `${` is a dynamic prefix ('#SETTING_${Key}').
 */
function referencedIds(Text) {
  const Source = stripCodeComments(Text);
  const Static = new Set();
  const Prefixes = new Set();
  for (const M of Source.matchAll(/#([A-Z][A-Z0-9_]*)(\$\{)?/g)) {
    if (/^[0-9A-F]{3,8}$/.test(M[1])) continue; // a hex colour, not an id
    (M[2] ? Prefixes : Static).add(M[1]);
  }
  for (const M of Source.matchAll(/getElementById\(\s*['"`]([A-Z][A-Z0-9_]*)(\$\{)?/g)) {
    (M[2] ? Prefixes : Static).add(M[1]);
  }
  return { Static, Prefixes };
}

/**
 * Ids a source creates itself: id="..." in the markup it builds, `el.id = ...`,
 * and the modal header's titleId option.
 */
function createdIds(Source) {
  const Static = new Set();
  const Prefixes = new Set();
  for (const M of Source.matchAll(/(?:^|\s)id="([A-Z][A-Z0-9_]*)(\$\{)?/gm)) {
    (M[2] ? Prefixes : Static).add(M[1]);
  }
  for (const M of Source.matchAll(/\.id\s*=\s*['"`]([A-Z][A-Z0-9_]*)(\$\{)?/g)) {
    (M[2] ? Prefixes : Static).add(M[1]);
  }
  for (const M of Source.matchAll(/titleId:\s*'([A-Z][A-Z0-9_]*)'/g)) Static.add(M[1]);
  // alert-rules.ts passes its titles' ids to its own Build(): ..._TITLE and ..._Label.
  for (const M of Source.matchAll(/'([A-Z][A-Z0-9_]*(?:_TITLE|_Label))'/g)) Static.add(M[1]);
  return { Static, Prefixes };
}

function union(Sources, Extract) {
  const Static = new Set();
  const Prefixes = new Set();
  for (const Text of Sources) {
    const Found = Extract(Text);
    for (const Id of Found.Static) Static.add(Id);
    for (const Prefix of Found.Prefixes) Prefixes.add(Prefix);
  }
  return { Static, Prefixes };
}

const CREATED = union(DESKTOP_SOURCES.values(), createdIds);

/** The modal elements in index.html, each with the stripped-HTML span it covers. */
function modals() {
  const Html = stripHtmlComments(DESKTOP_HTML);
  const Tags = startTags(DESKTOP_HTML);
  const Starts = Tags.filter((Tag) => (Tag.Attrs.class || '').split(/\s+/).includes('modal'));
  return Starts.map((Tag, I) => {
    const End = I + 1 < Starts.length ? Starts[I + 1].Index : Html.indexOf('<script');
    const Inner = Html.slice(Tag.Index, End);
    return { Tag, Ids: new Set(htmlIds(Inner)) };
  });
}

/**
 * Placeholder id -> modal id, for every modal titlebar the code builds, and the
 * title ids (aria-labelledby targets) it makes itself, by modal.
 */
function headerBuilders() {
  const Builders = new Map();
  // modals.ts: Build('SHORTCUTS_HEADER', 'Keyboard Shortcuts', 'SHOWTRAK_MODAL_SHORTCUTS');
  for (const M of source('modals.ts').matchAll(
    /Build\(\s*'([A-Z_]+)',\s*'[^']*',\s*'([A-Z_]+)'\s*\)/g
  )) {
    Builders.set(M[1], M[2]);
  }
  // The editors: CreateEditor('SHOWTRAK_MODAL_SCENE_EDITOR', 'SCENE_EDITOR') builds SCENE_EDITOR_HEADER.
  for (const Text of DESKTOP_SOURCES.values()) {
    for (const M of Text.matchAll(/CreateEditor\(\s*'([A-Z_]+)',\s*'([A-Z_]+)'\s*\)/g)) {
      Builders.set(`${M[2]}_HEADER`, M[1]);
    }
  }
  return Builders;
}

/**
 * Modal id -> the title ids its own module gives the header it builds
 * (`titleId`), for the modals whose aria-labelledby names one: the alert rules
 * and the icon picker.
 */
function selfTitledModals() {
  const Titled = new Map();
  for (const Text of DESKTOP_SOURCES.values()) {
    const ModalId = /const MODAL = '([A-Z_]+)'/.exec(Text)?.[1];
    if (!ModalId) continue;
    for (const M of Text.matchAll(/'([A-Z_]+_(?:Label|TITLE))'/g)) {
      Titled.set(M[1], ModalId);
    }
  }
  return Titled;
}

// --- The extractors themselves ------------------------------------------------

test('the id extractors find the references and creations they should', () => {
  const Used = union(DESKTOP_SOURCES.values(), referencedIds);
  assert.ok(Used.Static.size > 50, `only ${Used.Static.size} ids found`);
  for (const Id of ['SCENE_LIST', 'SETTINGS', 'SCENE_EDITOR_LABEL', 'SHOWTRAK_MODAL_SETTINGS']) {
    assert.ok(Used.Static.has(Id), Id);
  }
  for (const Id of [
    'ALERTS_TOAST_HOST',
    'SHOWTRAK_CONFIRM_TOAST',
    'CONFIRM_TOAST_CANCEL',
    'CONFIRM_TOAST_CONFIRM',
    'ALERT_RULE_EDITOR_TITLE',
  ]) {
    assert.ok(CREATED.Static.has(Id), `created ${Id}`);
  }
  assert.ok(CREATED.Prefixes.has('SETTING_'), 'SETTING_');
});

// --- Desktop page: ids ------------------------------------------------------------

test('index.html never repeats an id', () => {
  const All = htmlIds(DESKTOP_HTML);
  const Repeated = All.filter((Id, I) => All.indexOf(Id) !== I);
  assert.deepEqual(Repeated, []);
});

// ShowTrak Server's right-click menu, which the shared confirmation dialog looks
// for so that Escape closes the menu first. Flow has no such menu: the lookup
// finds nothing, which is what it should do.
const SERVER_ONLY_IDS = new Set(['SHOWTRAK_CONTEXT_MENU']);

test('every id the desktop code looks up by literal exists in index.html or is created by the code', () => {
  const Missing = [];
  for (const [File, Text] of DESKTOP_SOURCES) {
    for (const Id of referencedIds(Text).Static) {
      if (!DESKTOP_IDS.has(Id) && !CREATED.Static.has(Id) && !SERVER_ONLY_IDS.has(Id))
        Missing.push(`${path.basename(File)}: #${Id}`);
    }
  }
  assert.deepEqual(Missing, []);
});

test('every dynamic id the desktop code looks up is one it creates', () => {
  const Missing = [];
  for (const [File, Text] of DESKTOP_SOURCES) {
    for (const Prefix of referencedIds(Text).Prefixes) {
      if (!CREATED.Prefixes.has(Prefix)) Missing.push(`${path.basename(File)}: #${Prefix}\${...}`);
    }
  }
  assert.deepEqual(Missing, []);
});

test('ids the code creates never collide with ids already in index.html', () => {
  assert.deepEqual(
    [...CREATED.Static].filter((Id) => DESKTOP_IDS.has(Id)),
    []
  );
});

test('every id index.html points at from its own attributes exists', () => {
  const Missing = [];
  for (const Tag of startTags(DESKTOP_HTML)) {
    for (const Attr of ['for', 'aria-labelledby', 'aria-describedby', 'aria-controls']) {
      const Value = Tag.Attrs[Attr];
      if (Value === undefined) continue;
      for (const Id of Value.split(/\s+/).filter(Boolean)) {
        // A title the modal's own header gives it is made by the code, not in the page.
        if (!DESKTOP_IDS.has(Id) && !CREATED.Static.has(Id)) Missing.push(`${Attr}="${Id}"`);
      }
    }
  }
  assert.deepEqual(Missing, []);
});

test('every element id the code passes to a helper exists in index.html', () => {
  const Wanted = new Set();
  for (const Text of DESKTOP_SOURCES.values()) {
    for (const M of Text.matchAll(/(?:openModal|closeModal|onceHidden)\('([A-Z_]+)'/g))
      Wanted.add(M[1]);
    for (const M of Text.matchAll(/const MODAL_ID = '([A-Z_]+)'/g)) Wanted.add(M[1]);
  }
  // mode.ts: Wire('MODE_BTN_SHOW', 'SHOW')
  for (const M of source('mode.ts').matchAll(/Wire\('([A-Z_]+)'/g)) Wanted.add(M[1]);
  assert.ok(Wanted.size >= 8, `only ${Wanted.size} found`);
  assert.deepEqual(
    [...Wanted].filter((Id) => !DESKTOP_IDS.has(Id)),
    []
  );
});

// --- Desktop page: modals -----------------------------------------------------------

test('every modal the code opens or closes is a Bootstrap modal in index.html', () => {
  const ModalIds = new Set(modals().map((M) => M.Tag.Attrs.id));
  for (const Text of DESKTOP_SOURCES.values()) {
    for (const M of Text.matchAll(/(?:openModal|closeModal)\('([A-Z_]+)'\)/g)) {
      assert.ok(ModalIds.has(M[1]), `#${M[1]} is not a .modal`);
    }
    const ModalId = /const MODAL_ID = '([A-Z_]+)'/.exec(Text)?.[1];
    if (ModalId) assert.ok(ModalIds.has(ModalId), `#${ModalId} is not a .modal`);
  }
});

/** A modal that cannot be dismissed (static backdrop, Escape off): an answer is required. */
function IsPrompt(Tag) {
  return Tag.Attrs['data-bs-backdrop'] === 'static' && Tag.Attrs['data-bs-keyboard'] === 'false';
}

test('the only modals that cannot be dismissed are the show-file prompts', () => {
  assert.deepEqual(
    modals()
      .filter((M) => IsPrompt(M.Tag))
      .map((M) => M.Tag.Attrs.id)
      .sort(),
    ['SHOWTRAK_MODAL_MIGRATE', 'SHOWTRAK_MODAL_NO_SHOW', 'SHOWTRAK_MODAL_UPGRADE_SHOW']
  );
});

test('every modal is labelled by a titlebar, inside it, that the code fills for that modal', () => {
  const Builders = headerBuilders();
  const SelfTitled = selfTitledModals();
  const Found = modals();
  assert.ok(Found.length >= 12, `only ${Found.length} modals found`);
  for (const { Tag, Ids } of Found) {
    const ModalId = Tag.Attrs.id;
    assert.ok(ModalId, 'a modal without an id cannot be opened');
    assert.equal(
      Tag.Attrs.tabindex,
      '-1',
      `#${ModalId} needs tabindex="-1" for Escape to close it`
    );
    assert.equal(Tag.Attrs['aria-hidden'], 'true', `#${ModalId} starts hidden`);
    const Label = Tag.Attrs['aria-labelledby'];
    assert.ok(Label, `#${ModalId} has no aria-labelledby titlebar`);
    if (IsPrompt(Tag)) {
      // The show-file prompts (no show open, upgrade, save an old show) are a
      // question that must be answered: no close button and no titlebar, only
      // their own heading, which is in the markup.
      assert.ok(Ids.has(Label), `#${Label} is not inside #${ModalId}`);
    } else if (Builders.has(Label)) {
      assert.ok(Ids.has(Label), `#${Label} is not inside #${ModalId}`);
      assert.equal(Builders.get(Label), ModalId, `nothing builds #${Label} for #${ModalId}`);
    } else {
      // A header the module builds itself gives its title an id, and the modal points at that.
      assert.equal(SelfTitled.get(Label), ModalId, `nothing titles #${ModalId} as #${Label}`);
    }
  }
  // ...and every titlebar the code builds has its placeholder, inside the modal it names.
  const InModal = new Map(Found.map(({ Tag, Ids }) => [Tag.Attrs.id, Ids]));
  for (const [Placeholder, ModalId] of Builders) {
    assert.ok(InModal.has(ModalId), `${Placeholder}: #${ModalId} is not a modal`);
    assert.ok(InModal.get(ModalId).has(Placeholder), `#${Placeholder} is not inside #${ModalId}`);
  }
  assert.ok(Builders.size >= 9, `only ${Builders.size} titlebars found`);
});

// --- Desktop page: menus and shortcuts ------------------------------------------------

/** The keys of menu.ts's ACTIONS table. */
function menuActions() {
  const Block = /const ACTIONS\b[^\n]*=\s*\{\n([\s\S]*?)\n\};/.exec(source('menu.ts'));
  assert.ok(Block, 'ACTIONS not found in menu.ts');
  return [...Block[1].matchAll(/^\s*([A-Z_]+):\s*\(\)\s*=>/gm)].map((M) => M[1]);
}

/** The action IDs the macOS app menu sends to the renderer. */
function appMenuActions() {
  return [...readText('src', 'main', 'app-menu.ts').matchAll(/Action\('([A-Z_]+)'\)/g)].map(
    (M) => M[1]
  );
}

test('every menu action the keyboard runs is one menu.ts has', () => {
  const Targets = [...source('keyboard.ts').matchAll(/RunMenuAction\('([A-Z_]+)'\)/g)].map(
    (M) => M[1]
  );
  assert.ok(Targets.length >= 5, `only ${Targets.length} found`);
  const Actions = new Set(menuActions());
  assert.deepEqual(
    Targets.filter((Id) => !Actions.has(Id)),
    []
  );
});

test('every element keyboard.ts clicks exists in index.html', () => {
  const Ids = [...source('keyboard.ts').matchAll(/getElementById\('([A-Z_]+)'\)/g)].map(
    (M) => M[1]
  );
  assert.ok(Ids.length >= 2);
  assert.deepEqual(
    Ids.filter((Id) => !DESKTOP_IDS.has(Id)),
    []
  );
});

test('every menu action is a button in index.html, or is reached from the macOS menu', () => {
  // The panel entries (Queue, Flows, Chat, Show Settings) are in the macOS menu
  // bar; in the page they are the buttons of the side rail.
  const Actions = menuActions();
  assert.ok(Actions.length >= 15, `only ${Actions.length} actions found`);
  const FromAppMenu = new Set(appMenuActions());
  assert.deepEqual(
    Actions.filter((Id) => !DESKTOP_IDS.has(Id) && !FromAppMenu.has(Id)),
    []
  );
});

test('every macOS app menu item reaches a menu action or a button in the page', () => {
  // menu.ts RunMenuAction(): an ACTIONS key runs its action; anything else is ignored.
  const Actions = new Set(menuActions());
  const Sent = appMenuActions();
  assert.ok(Sent.length >= 10, `only ${Sent.length} app menu actions found`);
  assert.deepEqual(
    Sent.filter((Id) => !Actions.has(Id)),
    []
  );
});

test('every button in the bottom bar menus is wired to an action, and none is wired twice', () => {
  const Actions = new Set(menuActions());
  const Menus = ['SETTINGS_MENU', 'FILE_MENU'].map((Id) => {
    const Menu = new RegExp(`<ul[^>]*id="${Id}"[^>]*>([\\s\\S]*?)</ul>`).exec(DESKTOP_HTML);
    assert.ok(Menu, `#${Id} not found`);
    return [...Menu[1].matchAll(/<button\b[^>]*\sid="([^"]+)"/g)].map((M) => M[1]);
  });
  const Buttons = Menus.flat();
  assert.ok(Buttons.length >= 10, `only ${Buttons.length} menu buttons found`);
  assert.deepEqual(
    Buttons.filter((Id) => !Actions.has(Id)),
    []
  );
  assert.equal(new Set(Buttons).size, Buttons.length);
});

// --- Desktop page: the side panels and the editors ---------------------------------------

test('the side rail, the panels and the SidePanel type name the same four panels', () => {
  const Rail = startTags(DESKTOP_HTML)
    .filter((Tag) => (Tag.Attrs.class || '').split(/\s+/).includes('app-side-icon-btn'))
    .map((Tag) => Tag.Attrs['data-side-panel']);
  const Panels = startTags(DESKTOP_HTML)
    .filter((Tag) => (Tag.Attrs.class || '').split(/\s+/).includes('app-side-panel'))
    .map((Tag) => Tag.Attrs['data-side-panel']);
  const Type = /export type SidePanel =([^;]+);/.exec(source('side-panels.ts'));
  assert.ok(Type, 'the SidePanel type was not found');
  const Named = [...Type[1].matchAll(/'([a-z-]+)'/g)].map((M) => M[1]);
  assert.deepEqual([...Rail].sort(), ['chat', 'flows', 'queue', 'show-settings']);
  assert.deepEqual([...Panels].sort(), [...Rail].sort());
  assert.deepEqual([...Named].sort(), [...Rail].sort());
  // Each opens from the macOS menu too.
  const Opened = [...source('menu.ts').matchAll(/TogglePanel\('([a-z-]+)'\)/g)].map((M) => M[1]);
  assert.deepEqual([...Opened].sort(), [...Rail].sort());
});

test('every editor has the save, cancel, delete and titlebar its modal needs, inside the modal', () => {
  const Found = new Map(modals().map((M) => [M.Tag.Attrs.id, M.Ids]));
  const Editors = [];
  for (const Text of DESKTOP_SOURCES.values()) {
    for (const M of Text.matchAll(/CreateEditor\(\s*'([A-Z_]+)',\s*'([A-Z_]+)'\s*\)/g)) {
      Editors.push({ Modal: M[1], Prefix: M[2] });
    }
  }
  assert.equal(Editors.length, 3, 'the group, scene and item editors');
  for (const { Modal, Prefix } of Editors) {
    assert.ok(Found.has(Modal), `#${Modal} is not a modal`);
    for (const Part of ['HEADER', 'SAVE', 'CANCEL', 'DELETE']) {
      assert.ok(
        Found.get(Modal).has(`${Prefix}_${Part}`),
        `#${Prefix}_${Part} is not in #${Modal}`
      );
    }
  }
});

// --- Desktop page: settings referenced from the renderer ------------------------------

test('every setting the renderer reads by key exists in the settings catalogue', () => {
  const Keys = new Set(DefaultSettings.map((S) => S.Key));
  const Read = new Set();
  for (const Text of DESKTOP_SOURCES.values()) {
    for (const M of Text.matchAll(/(?:SettingValue|CurrentValue)\('([A-Z0-9_]+)'\)/g))
      Read.add(M[1]);
    for (const M of Text.matchAll(/S\.Key === '([A-Z0-9_]+)'/g)) Read.add(M[1]);
  }
  assert.ok(Read.has('ALERT_SOUND_VOLUME'));
  assert.deepEqual(
    [...Read].filter((Key) => !Keys.has(Key)),
    []
  );
});

test('every "Preferences, <section>" pointer in the renderer names a real settings tab', () => {
  const Titles = new Set(Groups.map((G) => G.Title));
  let Checked = 0;
  for (const [File, Text] of DESKTOP_SOURCES) {
    for (const M of Text.matchAll(/Preferences, ([A-Z][A-Za-z ]*?)[).]/g)) {
      assert.ok(Titles.has(M[1]), `${path.basename(File)} points at "${M[1]}"`);
      Checked += 1;
    }
  }
  assert.ok(Checked >= 3, `only ${Checked} pointers found`);
});

// --- Desktop page: Content-Security-Policy and scripts ---------------------------------

function cspOf(Html) {
  const Meta = startTags(Html).find(
    (Tag) =>
      Tag.Name === 'meta' &&
      (Tag.Attrs['http-equiv'] || '').toLowerCase() === 'content-security-policy'
  );
  if (!Meta) return null;
  const Directives = new Map();
  for (const Part of Meta.Attrs.content.split(';')) {
    const [Name, ...Sources] = Part.trim().split(/\s+/);
    if (Name) Directives.set(Name, Sources);
  }
  return Directives;
}

test('index.html locks scripts to the app itself with a Content-Security-Policy', () => {
  const Csp = cspOf(DESKTOP_HTML);
  assert.ok(Csp, 'no Content-Security-Policy meta tag');
  assert.deepEqual(Csp.get('script-src'), ["'self'"]);
  assert.deepEqual(Csp.get('default-src'), ["'self'"]);
  assert.deepEqual(Csp.get('object-src'), ["'none'"]);
  assert.ok(Csp.has('base-uri'), 'base-uri should be pinned');
});

test('the built-in alert sounds are files the page can load, and all of them ship', () => {
  // Played from files beside the page (media-src 'self'), not built into data: URLs.
  assert.deepEqual(cspOf(DESKTOP_HTML).get('media-src'), ["'self'"]);
  const Block = /const SOURCES\b[^=]*=\s*\{([\s\S]*?)\n\};/.exec(source('sounds.ts'));
  assert.ok(Block, 'SOURCES not found in sounds.ts');
  const Files = [...Block[1].matchAll(/:\s*'([^']+)'/g)].map((M) => M[1]);
  assert.ok(Files.length >= 3, `only ${Files.length} sounds found`);
  for (const File of Files)
    assert.ok(exists('src', 'UI', ...File.split('/')), `missing src/UI/${File}`);
});

/** <script> elements: their attributes and whatever sits between the tags. */
function scripts(Html) {
  return [...stripHtmlComments(Html).matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].map(
    (M) => ({
      Src: /\ssrc="([^"]*)"/.exec(M[1])?.[1],
      Body: M[2],
    })
  );
}

for (const [Name, Html] of [
  ['index.html', DESKTOP_HTML],
  ['the Web UI page', WEB_UI_HTML],
]) {
  test(`${Name} has no inline script bodies, only src= scripts`, () => {
    const Found = scripts(Html);
    assert.ok(Found.length > 0);
    for (const Script of Found) {
      assert.ok(Script.Src, 'a <script> without src= is inline script');
      assert.equal(Script.Body.trim(), '', `${Script.Src} also has an inline body`);
    }
  });

  test(`${Name} has no inline event handlers or javascript: URLs`, () => {
    for (const Tag of startTags(Html)) {
      for (const [Attr, Value] of Object.entries(Tag.Attrs)) {
        assert.doesNotMatch(Attr, /^on/, `<${Tag.Name} ${Attr}=...> is blocked by the CSP`);
        assert.doesNotMatch(Value, /^\s*javascript:/i, `<${Tag.Name} ${Attr}="${Value}">`);
      }
    }
  });
}

test('every script and stylesheet index.html loads is shipped or built', () => {
  const Desktop = BUNDLES.find((B) => path.basename(B.outfile) === 'bundle.js');
  assert.ok(Desktop, 'no desktop bundle in scripts/build-renderer.js');
  const BuiltRel = path
    .relative(path.join(__dirname, '..', 'dist', 'UI'), Desktop.outfile)
    .split(path.sep)
    .join('/');
  const Refs = [
    ...scripts(DESKTOP_HTML).map((S) => S.Src),
    ...startTags(DESKTOP_HTML)
      .filter((Tag) => Tag.Name === 'link' || Tag.Name === 'img')
      .map((Tag) => Tag.Attrs.href ?? Tag.Attrs.src),
  ];
  assert.ok(Refs.length >= 6);
  for (const Ref of Refs) {
    assert.match(Ref, /^\.\//, `${Ref} should be a local relative path`);
    const Rel = Ref.slice(2);
    if (Rel === BuiltRel) continue; // written by build-renderer into dist/UI
    assert.ok(exists('src', 'UI', ...Rel.split('/')), `missing src/UI/${Rel}`);
  }
  assert.ok(Refs.includes(`./${BuiltRel}`), 'index.html does not load the desktop bundle');
});

// --- Web UI page -----------------------------------------------------------------

test('every id the Web UI script looks up exists in its page', () => {
  const Used = referencedIds(WEB_UI_SOURCE);
  assert.ok(Used.Static.size >= 3);
  assert.deepEqual(
    [...Used.Static].filter((Id) => !WEB_UI_IDS.has(Id)),
    []
  );
  const Created = createdIds(WEB_UI_SOURCE);
  assert.deepEqual(
    [...Used.Prefixes].filter((Prefix) => !Created.Prefixes.has(Prefix)),
    []
  );
});

/** The /ui/<folder> mounts the Web UI server exposes (Modules/WebUI). */
function servedUiFolders() {
  const M = /for \(const Folder of \[([^\]]+)\]\)/.exec(
    readText('src', 'Modules', 'WebUI', 'index.ts')
  );
  assert.ok(M, 'the /ui folder list was not found in Modules/WebUI');
  return new Set([...M[1].matchAll(/'([^']+)'/g)].map((F) => F[1]));
}

/** Check one absolute URL the Web UI (page or service worker) fetches. */
function assertWebUIAsset(Url, Served, WebUIBundle) {
  if (Url === '/' || Url === '/index.html') return;
  if (Url === '/socket.io/socket.io.js') return; // served by Socket.IO itself
  if (Url === `/${WebUIBundle}`) return; // written by build-renderer
  const UiPath = /^\/ui\/([^/]+)\/(.+)$/.exec(Url);
  if (UiPath) {
    assert.ok(Served.has(UiPath[1]), `${Url}: /ui/${UiPath[1]} is not served`);
    assert.ok(
      exists('src', 'UI', UiPath[1], ...UiPath[2].split('/')),
      `${Url} is missing from src/UI`
    );
    return;
  }
  assert.ok(exists('src', 'WebUI', ...Url.slice(1).split('/')), `${Url} is missing from src/WebUI`);
}

test('everything the Web UI page loads is served by the Web UI host', () => {
  const Served = servedUiFolders();
  const Bundle = path.basename(BUNDLES.find((B) => /WebUI/.test(B.outfile)).outfile);
  const Refs = [
    ...scripts(WEB_UI_HTML).map((S) => S.Src),
    ...startTags(WEB_UI_HTML)
      .filter((Tag) => Tag.Name === 'link' || Tag.Name === 'img')
      .map((Tag) => Tag.Attrs.href ?? Tag.Attrs.src),
  ];
  assert.ok(Refs.includes(`/${Bundle}`), 'the Web UI page does not load its bundle');
  for (const Ref of Refs) {
    assert.match(Ref, /^\//, `${Ref} should be a same-origin absolute path`);
    assertWebUIAsset(Ref, Served, Bundle);
  }
});

test("everything the Web UI's service worker pre-caches is served by the host", () => {
  const Served = servedUiFolders();
  const Bundle = path.basename(BUNDLES.find((B) => /WebUI/.test(B.outfile)).outfile);
  const Block = /const STATIC_ASSETS = \[([\s\S]*?)\];/.exec(
    readText('src', 'WebUI', 'service-worker.ts')
  );
  assert.ok(Block, 'STATIC_ASSETS not found');
  const Assets = [...Block[1].matchAll(/'([^']+)'/g)].map((M) => M[1]);
  assert.ok(Assets.length >= 5);
  // cache.addAll rejects as a whole on one 404, leaving no offline shell at all.
  for (const Asset of Assets) assertWebUIAsset(Asset, Served, Bundle);
});

// --- Accessibility basics -----------------------------------------------------------------

/** The text a markup fragment shows: tags removed, entities and spaces collapsed. */
const visibleText = (Html) =>
  Html.replace(/<[^>]*>/g, '')
    .replace(/&[a-z]+;|&#\d+;/g, 'x')
    .trim();

/** Buttons of a page: attributes, text and whether a <label for> names them. */
function buttonsOf(Html) {
  const Clean = stripHtmlComments(Html);
  const LabelledFor = new Set(
    [...Clean.matchAll(/<label\b[^>]*\sfor="([^"]+)"/g)].map((M) => M[1])
  );
  return [...Clean.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].map((M) => {
    const Attrs = parseAttributes(M[1]);
    return {
      Attrs,
      Text: visibleText(M[2]),
      Label: LabelledFor.has(Attrs.id),
      Name: Attrs.id ?? M[1].trim().slice(0, 60),
    };
  });
}

test('every button has a name: its text, an aria-label or a label, and an icon-only one is not left to a tooltip', () => {
  assert.deepEqual(
    buttonsOf(DESKTOP_HTML)
      .filter((B) => !B.Text && !B.Label && !B.Attrs['aria-label'] && !B.Attrs['aria-labelledby'])
      .map((B) => B.Name),
    []
  );
});

test('every field has a label: for= pointing at it, a wrapping label, an aria-label or aria-labelledby', () => {
  const Html = stripHtmlComments(DESKTOP_HTML);
  const LabelledFor = new Set([...Html.matchAll(/<label\b[^>]*\sfor="([^"]+)"/g)].map((M) => M[1]));
  const Wrapped = [...Html.matchAll(/<label\b[^>]*>([\s\S]*?)<\/label>/g)].map((M) => M[1]);
  const Unlabelled = [];
  let Checked = 0;
  for (const Tag of startTags(Html)) {
    if (!['input', 'select', 'textarea'].includes(Tag.Name)) continue;
    if (['hidden', 'button', 'submit'].includes(Tag.Attrs.type)) continue;
    Checked += 1;
    const IsWrapped = Wrapped.some((Inner) => Inner.includes(`id="${Tag.Attrs.id}"`));
    if (
      !Tag.Attrs['aria-label'] &&
      !Tag.Attrs['aria-labelledby'] &&
      !(Tag.Attrs.id && LabelledFor.has(Tag.Attrs.id)) &&
      !IsWrapped
    ) {
      Unlabelled.push(Tag.Attrs.id ?? Tag.Name);
    }
  }
  assert.ok(Checked >= 15, `only ${Checked} fields found`);
  assert.deepEqual(Unlabelled, []);
});

test('every label points at a field that exists', () => {
  const Targets = [
    ...stripHtmlComments(DESKTOP_HTML).matchAll(/<label\b[^>]*\sfor="([^"]+)"/g),
  ].map((M) => M[1]);
  assert.ok(Targets.length >= 10, `only ${Targets.length} labels found`);
  const Fields = new Set(
    startTags(DESKTOP_HTML)
      .filter((Tag) => ['input', 'select', 'textarea', 'button'].includes(Tag.Name))
      .map((Tag) => Tag.Attrs.id)
  );
  assert.deepEqual(
    Targets.filter((Id) => !Fields.has(Id)),
    []
  );
});

test('every picture has alt text, and a picture that is only decoration has empty alt', () => {
  for (const [Name, Html] of [
    ['index.html', DESKTOP_HTML],
    ['the Web UI page', WEB_UI_HTML],
  ]) {
    for (const Tag of startTags(Html).filter((T) => T.Name === 'img')) {
      assert.ok('alt' in Tag.Attrs, `${Name}: <img src="${Tag.Attrs.src}"> has no alt`);
    }
  }
});

test('every icon is hidden from screen readers, or is a labelled image', () => {
  const Bad = [];
  for (const Tag of startTags(DESKTOP_HTML)) {
    if (Tag.Name !== 'i' || !/\bbi\b/.test(Tag.Attrs.class || '')) continue;
    const Hidden = Tag.Attrs['aria-hidden'] === 'true';
    const Named = Tag.Attrs.role === 'img' && Tag.Attrs['aria-label'];
    if (!Hidden && !Named) Bad.push(Tag.Attrs.class);
  }
  assert.deepEqual(Bad, []);
});

test('the icons the scripts print are hidden from screen readers too', () => {
  const Bad = [];
  for (const [File, Text] of DESKTOP_SOURCES) {
    // The renderer kit's own toasts and dialogs are ShowTrak Server's, shared with its apps.
    if (File.startsWith('shared')) continue;
    for (const M of Text.matchAll(/<i\b[^>]*class="bi\b[^"]*"[^>]*>/g)) {
      if (!/aria-hidden="true"|role="img"/.test(M[0])) Bad.push(`${path.basename(File)}: ${M[0]}`);
    }
  }
  assert.deepEqual(Bad, []);
});

test('the toggles say whether they are on, and what they open', () => {
  const Toggles = startTags(DESKTOP_HTML).filter(
    (Tag) => Tag.Attrs['aria-expanded'] !== undefined || Tag.Attrs['aria-pressed'] !== undefined
  );
  assert.ok(Toggles.length >= 8, `only ${Toggles.length} toggles found`);
  for (const Tag of Toggles) {
    assert.ok(
      Tag.Attrs['aria-label'] || Tag.Attrs.title,
      `#${Tag.Attrs.id ?? Tag.Name} has no name`
    );
  }
  // A control that opens something points at it.
  for (const Tag of startTags(DESKTOP_HTML)) {
    if (Tag.Attrs['data-side-panel'] && Tag.Name === 'button') {
      assert.equal(Tag.Attrs['aria-controls'], 'APP_SIDE_MENU');
      assert.equal(Tag.Attrs['aria-expanded'], 'false');
    }
  }
});

test('the live regions the page announces through are marked as such', () => {
  for (const Id of ['BOTTOM_BAR_STATUS', 'CHAT_MESSAGES', 'ALERTS_TRAY']) {
    const Tag = startTags(DESKTOP_HTML).find((T) => T.Attrs.id === Id);
    assert.ok(Tag, `#${Id}`);
    assert.equal(Tag.Attrs['aria-live'], 'polite', `#${Id}`);
  }
  for (const Id of ['CONNECTION_STATUS']) {
    const Tag = startTags(WEB_UI_HTML).find((T) => T.Attrs.id === Id);
    assert.equal(Tag.Attrs['aria-live'], 'polite', `#${Id}`);
    assert.equal(Tag.Attrs.role, 'status');
  }
});

test('the Web UI page names its passcode keys', () => {
  const Keys = startTags(WEB_UI_HTML).filter((Tag) =>
    (Tag.Attrs.class || '').split(/\s+/).includes('web-pin-key')
  );
  assert.equal(Keys.length, 12);
  const Html = stripHtmlComments(WEB_UI_HTML);
  for (const M of Html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
    const Attrs = parseAttributes(M[1]);
    assert.ok(visibleText(M[2]) || Attrs['aria-label'], M[1]);
  }
});

test('each page declares its language and a title', () => {
  for (const Html of [DESKTOP_HTML, WEB_UI_HTML]) {
    assert.match(Html, /<html lang="en">/);
    assert.match(Html, /<title>ShowTrak Flow<\/title>/);
  }
});

// --- Stylesheets ------------------------------------------------------------------------

const CSS_PARTS = listFiles(path.join('src', 'UI', 'css', 'parts'), /\.css$/);
const FLOW_CSS_PATH = path.join('src', 'UI', 'css', 'parts', '10-flow.css');

const stripCssComments = (Css) => Css.replace(/\/\*[\s\S]*?\*\//g, '');

function definedProperties() {
  const Defined = new Set();
  for (const File of CSS_PARTS) {
    for (const M of readText(File).matchAll(/(--[A-Za-z0-9_-]+)\s*:/g)) Defined.add(M[1]);
  }
  // Set on the element by a script, in its style attribute (--script-accent, --group-colour).
  for (const Text of DESKTOP_SOURCES.values()) {
    for (const M of Text.matchAll(/style="[^"]*?(--[A-Za-z0-9_-]+)\s*:/g)) Defined.add(M[1]);
  }
  return Defined;
}

function usedProperties(File) {
  return new Set([...readText(File).matchAll(/var\(\s*(--[A-Za-z0-9_-]+)/g)].map((M) => M[1]));
}

test("every custom property Flow's own stylesheet uses is defined", () => {
  const Defined = definedProperties();
  const Used = usedProperties(FLOW_CSS_PATH);
  assert.ok(Used.size > 10, `only ${Used.size} var() uses found`);
  assert.deepEqual(
    [...Used].filter((Name) => !Defined.has(Name)),
    []
  );
});

test('every custom property used by any stylesheet part is defined', () => {
  // The parts before 10-flow.css are extracted from ShowTrak Server by
  // scripts/sync-server-css.js; a sync that drops a token shows up here.
  const Defined = definedProperties();
  const Missing = [];
  for (const File of CSS_PARTS) {
    for (const Name of usedProperties(File)) {
      if (!Defined.has(Name)) Missing.push(`${path.basename(File)}: ${Name}`);
    }
  }
  assert.deepEqual(Missing, []);
});

test('the stylesheet parts are the ones the build joins, in order', () => {
  const Names = CSS_PARTS.map((File) => path.basename(File));
  assert.equal(Names.at(-1), '10-flow.css', "Flow's own part comes last, so it wins");
  assert.deepEqual(Names, [...Names].sort());
});

// --- Flow's own classes: styled if used, used if styled ----------------------------------------

// The classes Flow adds to Server's: flow-*, side-* and app-side-*.
const OWN_CLASS = /(?<![\w-])((?:flow|side|app-side)-[a-z0-9]+(?:-[a-z0-9]+)*)(?![\w-])/g;

/** Own class names in the page's and the scripts' class="..." attributes and strings. */
function appliedClasses() {
  const Applied = new Set();
  const Texts = [
    stripHtmlComments(DESKTOP_HTML),
    stripHtmlComments(WEB_UI_HTML),
    ...[...DESKTOP_SOURCES.values(), WEB_UI_SOURCE].map(stripCodeComments),
  ];
  for (const Text of Texts) {
    // Not the ones with a dot in front: those are selectors.
    for (const M of Text.matchAll(OWN_CLASS)) {
      if (Text[M.index - 1] !== '.') Applied.add(M[1]);
    }
  }
  return Applied;
}

/** Own class names a script looks for: '.flow-scene-groups'. */
function selectedClasses() {
  const Selected = new Set();
  for (const Text of [...DESKTOP_SOURCES.values(), WEB_UI_SOURCE].map(stripCodeComments)) {
    for (const M of Text.matchAll(OWN_CLASS)) {
      if (Text[M.index - 1] === '.') Selected.add(M[1]);
    }
  }
  return Selected;
}

/** Own class names with a rule in a stylesheet part. */
function styledClasses(Css) {
  return new Set([...stripCssComments(Css).matchAll(OWN_CLASS)].map((M) => M[1]));
}

test('the class finders find the classes they should', () => {
  const Applied = appliedClasses();
  for (const Name of [
    'flow-scene',
    'side-row',
    'app-side-panel',
    'flow-chat-author',
    'flow-empty-card',
  ]) {
    assert.ok(Applied.has(Name), Name);
  }
  assert.ok(selectedClasses().has('flow-scene-groups'));
  assert.ok(styledClasses(FLOW_CSS).has('app-side-icon-btn'));
  assert.ok(Applied.size >= 40, `only ${Applied.size} classes found`);
});

test('every flow-*, side-* and app-side-* class the page or a script uses has a rule, or is a hook a script looks up', () => {
  const Styled = new Set();
  for (const File of CSS_PARTS) for (const Name of styledClasses(readText(File))) Styled.add(Name);
  const Selected = selectedClasses();
  assert.deepEqual(
    [...appliedClasses()].filter((Name) => !Styled.has(Name) && !Selected.has(Name)).sort(),
    []
  );
});

test('every flow-*, side-* and app-side-* class a script looks up is put on something', () => {
  const Applied = appliedClasses();
  assert.deepEqual([...selectedClasses()].filter((Name) => !Applied.has(Name)).sort(), []);
});

test("every flow-*, side-* and app-side-* class in Flow's stylesheet is used by the page or a script", () => {
  const Used = new Set([...appliedClasses(), ...selectedClasses()]);
  const Styled = styledClasses(FLOW_CSS);
  assert.ok(Styled.size >= 40, `only ${Styled.size} classes found`);
  assert.deepEqual([...Styled].filter((Name) => !Used.has(Name)).sort(), []);
});

test("every id Flow's stylesheet styles is on the page or made by a script", () => {
  const Known = new Set([...DESKTOP_IDS, ...WEB_UI_IDS, ...CREATED.Static]);
  const Ids = [...stripCssComments(FLOW_CSS).matchAll(/#([A-Z][A-Z0-9_]+)\b/g)]
    .map((M) => M[1])
    .filter((Id) => !/^[0-9A-F]{3,8}$/.test(Id));
  assert.ok(Ids.length >= 3, `only ${Ids.length} ids found`);
  assert.deepEqual(
    [...new Set(Ids)].filter((Id) => !Known.has(Id)),
    []
  );
});
