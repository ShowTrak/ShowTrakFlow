const test = require('node:test');
const assert = require('node:assert/strict');

// Covers src/UI/js/app/lib/osc-format.ts and src/UI/js/app/osc-reference.ts:
// how the OSC Reference modal draws an address (each ":param" as a highlighted
// [param]) and what it says about where the listener is bound. Both return
// markup that is injected with jQuery's .html(), so each is an HTML sink: every
// segment, title and address must go through Safe().
//
// The route table (src/Modules/OSC/routes.ts, loaded from the per-file
// main-process build in dist/) is run through the formatter too, so a new route
// that would render wrongly is caught here.
//
// Loaded from dist-test/ (the renderer, compiled to CommonJS).
const { installModuleMocks, matchesModule } = require('./helpers/main-mocks');
const { FormatRoutePath } = require('../dist-test/UI/js/app/lib/osc-format.js');
const { ROUTES } = require('../dist/Modules/OSC/routes.js');

// --- FormatRoutePath --------------------------------------------------------

test('each segment gets its own slash, and a :param is shown as a highlighted [param]', () => {
  assert.equal(
    FormatRoutePath('/API/Scene/:SceneID/Start'),
    '<span>/</span><span>API</span>' +
      '<span>/</span><span>Scene</span>' +
      '<span>/</span><span class="text-info">[SceneID]</span>' +
      '<span>/</span><span>Start</span>'
  );
});

test('HTML in a segment or a parameter name is escaped', () => {
  const Out = FormatRoutePath(`/a<b>&"c'/:x<script>"`);
  assert.doesNotMatch(Out, /<b>|<script>/);
  assert.match(Out, /<span>a&lt;b&gt;&amp;&quot;c&#39;<\/span>/);
  assert.match(Out, /<span class="text-info">\[x&lt;script&gt;&quot;\]<\/span>/);
});

test('an empty or root path renders as a lone slash', () => {
  for (const Path of ['', '/', '//', undefined, null]) {
    assert.equal(FormatRoutePath(Path), '<span>/</span>', String(Path));
  }
});

test('repeated and trailing slashes do not produce empty segments', () => {
  assert.equal(FormatRoutePath('//API///Shutdown/'), FormatRoutePath('/API/Shutdown'));
});

test('only a leading colon marks a parameter', () => {
  assert.equal(FormatRoutePath('/a:b'), '<span>/</span><span>a:b</span>');
});

// --- The real route table -----------------------------------------------------

test('every real OSC route renders back to its own address', () => {
  assert.ok(ROUTES.length > 0);
  for (const Route of ROUTES) {
    const Text = FormatRoutePath(Route.Path).replace(/<[^>]+>/g, '');
    assert.equal(Text, Route.Path.replace(/:([^/]+)/g, '[$1]'), Route.Path);
  }
});

// --- OpenOscReference ------------------------------------------------------------

const Log = { Opened: [], Html: null, Closed: 0 };
const restore = installModuleMocks([
  {
    match: matchesModule('/lib/modal'),
    value: { openModal: (ID) => Log.Opened.push(ID), closeModal: () => {} },
  },
  { match: matchesModule('/modals'), value: { CloseAllModals: async () => void Log.Closed++ } },
]);
global.$ = () => ({ html: (Html) => (Log.Html = Html) });
let Routes = [];
global.window = { API: { GetOscRoutes: async () => Routes } };
test.after(() => {
  restore();
  delete global.$;
  delete global.window;
});

const Reference = require('../dist-test/UI/js/app/osc-reference.js');
const State = require('../dist-test/UI/js/app/state.js');

async function Open(Osc) {
  State.setServices(Osc === undefined ? null : { OSC: Osc });
  Log.Opened.length = 0;
  Log.Html = null;
  Log.Closed = 0;
  await Reference.OpenOscReference();
  return Log.Html;
}

test('the reference lists every route, after closing whatever else is open', async () => {
  Routes = ROUTES.map(({ Path, Title }) => ({ Path, Title }));
  const Html = await Open({ Enabled: true, Running: true, Host: '0.0.0.0', Port: 53000 });
  assert.equal(Log.Closed, 1);
  assert.deepEqual(Log.Opened, ['OSC_ROUTE_LIST_MODAL']);
  assert.equal((Html.match(/osc-action-card/g) || []).length, Routes.length);
  assert.match(Html, /Listening for OSC over UDP on 0\.0\.0\.0:53000\./);
  assert.ok(Html.includes(FormatRoutePath('/API/Shutdown/Force')));
});

test('it says why nothing is listening', async () => {
  Routes = [];
  assert.match(await Open({ Enabled: false, Running: false }), /turned off \(Preferences, OSC\)/);
  assert.match(
    await Open({ Enabled: true, Running: false, Host: 'x', Port: 1 }),
    /not running; check the port in Preferences/
  );
  // Before the first status push there is nothing to say it is on.
  assert.match(await Open(undefined), /turned off/);
});

test('a route title, host or port with markup in it is escaped', async () => {
  Routes = [{ Path: '/a/:b', Title: '<img src=x onerror=alert(1)>' }];
  const Html = await Open({
    Enabled: true,
    Running: true,
    Host: '"onmouseover="x',
    Port: '<b>',
  });
  assert.doesNotMatch(Html, /<img|<b>|"onmouseover/);
  assert.match(Html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(Html, /&quot;onmouseover=&quot;x:&lt;b&gt;/);
});
