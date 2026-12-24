const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { installModuleMocks, matchesModule } = require('./helpers/main-mocks');
const { createLoggerStub } = require('./helpers/net-logger');
const { LOOPBACK, freeTcpPort, holdTcpPort, waitFor, sleep } = require('./helpers/net-util');
const { loadServiceWorker } = require('./helpers/service-worker-harness');

// Exercises src/Modules/WebUI/index.ts: the Web UI served to browsers on the
// show network.
//
// For now it is the way in and nothing more: the page, the styling it borrows
// from the desktop UI, and a socket that greets a browser and accepts a
// sign-in. No show data goes to a browser on purpose, so the tests below pin
// that down as firmly as the routes and headers. The server is a real Express
// + Socket.IO stack on a real port, so it is tested as one: real HTTP requests
// for the routes and headers, and a real socket.io-client for the greeting,
// the browser count and the refusal of everything else. Only what the static
// routes serve is faked, from a throwaway StaticRoot, so the test proves the
// desktop UI folder is not exposed. The passcode itself is in
// web-ui-auth.test.js.

const logger = createLoggerStub();
const restore = installModuleMocks([{ match: matchesModule('/Logger'), value: logger.module }]);
test.after(() => restore());

const { CreateWebUI, WEBUI_CSP, AUTHED_ROOM } = require('../dist/Modules/WebUI');
const { DEFAULT_WEBUI_PORT } = require('../dist/Modules/Config/constants');
const { io } = require('socket.io-client');
const Package = require('../package.json');

// --- The server ---------------------------------------------------------------

// A StaticRoot standing in for dist/: the page, the styling it borrows, and
// desktop files that must NOT be reachable.
const StaticRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'showtrak-flow-webui-'));
const FILES = {
  'UI/css/main.css': 'body { color: red; }',
  'UI/img/x.png': '\x89PNG fake',
  'UI/vendors/lib.css': '.vendor {}',
  'UI/index.html': '<html>desktop renderer</html>',
  'UI/js/app.js': 'window.secret = 1;',
  'WebUI/index.html': '<!doctype html><title>web ui page</title>',
};
for (const [Relative, Content] of Object.entries(FILES)) {
  const Full = path.join(StaticRoot, ...Relative.split('/'));
  fs.mkdirSync(path.dirname(Full), { recursive: true });
  fs.writeFileSync(Full, Content);
}
test.after(() => fs.rmSync(StaticRoot, { recursive: true, force: true }));

function fakeSettings(Values) {
  return { GetValue: async (Key) => (Key in Values ? Values[Key] : null) };
}

/** An EventEmitter bus recording the client-count and Notify broadcasts. */
function recordingBus() {
  const Bus = new EventEmitter();
  Bus.counts = [];
  Bus.notes = [];
  Bus.on('WebUI:ClientCount', (Count) => Bus.counts.push(Count));
  Bus.on('Notify', (...Args) => Bus.notes.push(Args));
  return Bus;
}

async function startWebUI(t, { Port, Enabled = true, Bind = LOOPBACK, Bus = recordingBus() } = {}) {
  const UsePort = Port ?? (await freeTcpPort());
  const SettingValues = { WEBUI_ENABLED: Enabled, WEBUI_PORT: UsePort, WEBUI_BIND: Bind };
  const WebUI = CreateWebUI({
    Settings: fakeSettings(SettingValues),
    Broadcast: Bus,
    StaticRoot,
    SessionKeyFile: null,
  });
  t.after(() => WebUI.Stop());
  const Started = await WebUI.Start();
  return { WebUI, Port: UsePort, Bus, Started, SettingValues };
}

const url = (Port, Path) => `http://${LOOPBACK}:${Port}${Path}`;

/** A socket.io-client connection that records everything it is sent. */
function connect(t, Port) {
  const Socket = io(url(Port, ''), {
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  });
  const Client = { Socket, hellos: [], counts: [], other: [], disconnected: false };
  Socket.on('hello', (Hello) => Client.hellos.push(Hello));
  Socket.on('clients:count', (Payload) => Client.counts.push(Payload));
  Socket.onAny((Event) => {
    if (Event !== 'hello' && Event !== 'clients:count') Client.other.push(Event);
  });
  Socket.on('disconnect', () => (Client.disconnected = true));
  t.after(() => Socket.close());
  return Client;
}

test('GET /healthz answers ok in plain text', async (t) => {
  const { Port } = await startWebUI(t);
  const Res = await fetch(url(Port, '/healthz'));
  assert.equal(Res.status, 200);
  assert.match(Res.headers.get('content-type'), /^text\/plain/);
  assert.equal(await Res.text(), 'ok');
});

test('GET /api/info names the app and its version', async (t) => {
  const { Port } = await startWebUI(t);
  const Res = await fetch(url(Port, '/api/info'));
  assert.equal(Res.status, 200);
  assert.deepEqual(await Res.json(), { Name: 'ShowTrak Flow', Version: Package.version });
});

test('GET / serves the Web UI page', async (t) => {
  const { Port } = await startWebUI(t);
  const Res = await fetch(url(Port, '/'));
  assert.equal(Res.status, 200);
  assert.match(Res.headers.get('content-type'), /^text\/html/);
  assert.equal(await Res.text(), FILES['WebUI/index.html']);
});

test('the styling the page borrows from the desktop UI is served under /ui', async (t) => {
  const { Port } = await startWebUI(t);
  const Css = await fetch(url(Port, '/ui/css/main.css'));
  assert.equal(Css.status, 200);
  assert.match(Css.headers.get('content-type'), /^text\/css/);
  assert.equal(await Css.text(), FILES['UI/css/main.css']);

  const Img = await fetch(url(Port, '/ui/img/x.png'));
  assert.equal(Img.status, 200);
  assert.match(Img.headers.get('content-type'), /^image\/png/);
  await Img.arrayBuffer();

  const Vendor = await fetch(url(Port, '/ui/vendors/lib.css'));
  assert.equal(Vendor.status, 200);
  await Vendor.text();
});

test('the rest of the desktop UI is not exposed', async (t) => {
  const { Port } = await startWebUI(t);
  for (const Path of ['/ui/index.html', '/ui/js/app.js', '/ui/', '/ui/css/../index.html']) {
    const Res = await fetch(url(Port, Path));
    assert.equal(Res.status, 404, `${Path} was served`);
    await Res.text();
  }
});

test('every response carries the hardening headers and no X-Powered-By', async (t) => {
  const { Port } = await startWebUI(t);
  for (const Path of ['/', '/healthz', '/api/info', '/ui/css/main.css', '/missing']) {
    const Res = await fetch(url(Port, Path));
    await Res.text();
    assert.equal(Res.headers.get('x-content-type-options'), 'nosniff', Path);
    assert.equal(Res.headers.get('x-frame-options'), 'SAMEORIGIN', Path);
    assert.equal(Res.headers.get('referrer-policy'), 'no-referrer', Path);
    assert.equal(Res.headers.get('x-powered-by'), null, Path);
  }
});

test('every response carries the Web UI Content-Security-Policy', async (t) => {
  const { Port } = await startWebUI(t);
  for (const Path of ['/', '/healthz', '/api/info', '/ui/css/main.css', '/ui/img/x.png']) {
    const Res = await fetch(url(Port, Path));
    await Res.arrayBuffer();
    assert.equal(Res.headers.get('content-security-policy'), WEBUI_CSP, Path);
  }
  // Express's 404 page swaps in its own, stricter policy; still never none.
  const Missing = await fetch(url(Port, '/ui/index.html'));
  await Missing.text();
  assert.equal(Missing.status, 404);
  assert.equal(Missing.headers.get('content-security-policy'), "default-src 'none'");
});

test('the policy allows only this host: its own scripts, styles and socket', () => {
  const Directives = Object.fromEntries(
    WEBUI_CSP.split(';').map((Part) => {
      const [Name, ...Sources] = Part.trim().split(/\s+/);
      return [Name, Sources];
    })
  );
  assert.deepEqual(Directives['default-src'], ["'self'"]);
  // No inline or remote script: the page's own files only.
  assert.deepEqual(Directives['script-src'], ["'self'"]);
  // Socket.IO connects back to this host over HTTP polling or a WebSocket.
  assert.deepEqual(Directives['connect-src'], ["'self'", 'ws:', 'wss:']);
  assert.deepEqual(Directives['object-src'], ["'none'"]);
  assert.deepEqual(Directives['base-uri'], ["'self'"]);
  // Matches X-Frame-Options SAMEORIGIN.
  assert.deepEqual(Directives['frame-ancestors'], ["'self'"]);
  for (const [Name, Sources] of Object.entries(Directives)) {
    for (const Source of Sources) {
      assert.doesNotMatch(Source, /^https?:|^\*$/, `${Name} allows a remote source: ${Source}`);
    }
  }
});

// The real page, as built into dist/WebUI.
const DIST = path.join(__dirname, '..', 'dist');
const REAL_PAGE = fs.readFileSync(path.join(DIST, 'WebUI', 'index.html'), 'utf8');

test('the real Web UI page runs under the policy: no inline script or handlers', () => {
  const Scripts = [...REAL_PAGE.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.ok(Scripts.length > 0, 'the page has no scripts at all');
  for (const [, Attributes, Body] of Scripts) {
    assert.match(Attributes, /\bsrc=/, 'an inline <script> would be blocked by the policy');
    assert.equal(Body.trim(), '', 'an inline <script> body would be blocked by the policy');
  }
  assert.doesNotMatch(REAL_PAGE, /\son[a-z]+\s*=/i, 'an inline event handler would be blocked');
  for (const [, Url] of REAL_PAGE.matchAll(/\b(?:src|href)="([^"]+)"/g)) {
    assert.match(Url, /^\/(?!\/)/, `${Url} is not a same-origin path`);
  }
});

async function startRealWebUI(t) {
  // No StaticRoot: the Web UI serves dist/, as the app does.
  const Port = await freeTcpPort();
  const WebUI = CreateWebUI({
    Settings: fakeSettings({ WEBUI_ENABLED: true, WEBUI_PORT: Port, WEBUI_BIND: LOOPBACK }),
    Broadcast: recordingBus(),
    SessionKeyFile: null,
  });
  t.after(() => WebUI.Stop());
  assert.deepEqual(await WebUI.Start(), [null, true]);
  return Port;
}

test('every asset the real page and its offline cache load is served', async (t) => {
  // This catches the /ui allowlist (css, vendors, img) dropping something the
  // page needs.
  const Port = await startRealWebUI(t);

  // What the built service worker pre-caches when it installs.
  const Worker = loadServiceWorker();
  await Worker.install();
  const Cached = Worker.Caches.AddAllCalls.flatMap((Call) => Call.Urls);
  assert.ok(Cached.length >= 5, 'the service worker pre-caches next to nothing');
  const Paths = new Set([
    ...[...REAL_PAGE.matchAll(/\b(?:src|href)="([^"]+)"/g)].map((M) => M[1]),
    ...Cached,
    '/service-worker.js',
  ]);
  assert.ok(Paths.has('/socket.io/socket.io.js'), 'the page no longer loads the socket client');
  for (const Asset of Paths) {
    const Res = await fetch(url(Port, Asset));
    await Res.arrayBuffer();
    assert.equal(Res.status, 200, `${Asset} is not served`);
  }
});

test('the service worker is served as the version-stamped bundle, as JavaScript', async (t) => {
  // Browsers refuse to register a worker served under any other MIME type.
  const Port = await startRealWebUI(t);
  const Res = await fetch(url(Port, '/service-worker.js'));
  const Body = await Res.text();
  assert.equal(Res.status, 200);
  assert.match(Res.headers.get('content-type'), /^(application|text)\/javascript\b/);
  assert.equal(Body, fs.readFileSync(path.join(DIST, 'WebUI', 'service-worker.js'), 'utf8'));
  assert.ok(Body.includes(`showtrak-flow-static-${Package.version}`), 'no versioned cache');
});

test('Address reports the bound host and port, and a copy of it', async (t) => {
  const { WebUI, Port } = await startWebUI(t);
  assert.equal(WebUI.IsRunning(), true);
  const Address = WebUI.Address();
  assert.deepEqual(Address, { Host: LOOPBACK, Port });
  Address.Port = 1;
  assert.deepEqual(WebUI.Address(), { Host: LOOPBACK, Port });
});

test('the default port is 4400', () => {
  assert.equal(DEFAULT_WEBUI_PORT, 4400);
});

test('a port setting of 0 falls back to the default port', async (t) => {
  // Only the message of a failed start is read: hold 4400 ourselves, so the
  // start fails on it instead of taking it.
  const Holder = await holdTcpPort(DEFAULT_WEBUI_PORT).catch(() => null);
  if (!Holder) return t.skip('port 4400 is in use on this machine');
  t.after(() => Holder.close());
  const { Started } = await startWebUI(t, { Port: 0 });
  assert.match(String(Started[0]), /4400/);
});

test('a browser is greeted with the app name and version and, with no passcode, is signed in', async (t) => {
  const { Port } = await startWebUI(t);
  const Client = connect(t, Port);
  await waitFor(() => Client.hellos.length && Client.counts.length, { Label: 'the greeting' });
  assert.deepEqual(Client.hellos[0], {
    Name: 'ShowTrak Flow',
    Version: Package.version,
    PasswordProtection: false,
    Authed: true,
  });
  assert.deepEqual(Client.counts.at(-1), { count: 1 });
});

test('a signed-in browser is sent nothing about the show, only the greeting and the count', async (t) => {
  const { Port, Bus } = await startWebUI(t);
  const Client = connect(t, Port);
  await waitFor(() => Client.counts.length, { Label: 'the greeting' });
  // Whatever the app announces on its own bus never reaches a browser yet.
  for (const Event of ['ScenesUpdated', 'QueueUpdated', 'FlowsUpdated', 'ShowLoaded', 'Notify']) {
    Bus.emit(Event, [{ ID: 1, Name: 'Secret' }]);
  }
  await sleep(150);
  assert.deepEqual(Client.other, []);
});

test('the browser count follows browsers connecting and leaving', async (t) => {
  const { WebUI, Port, Bus } = await startWebUI(t);
  assert.deepEqual(Bus.counts, [0], 'Start announces an empty Web UI');
  const First = connect(t, Port);
  await waitFor(() => First.counts.length > 0, { Label: 'the first browser' });
  const Second = connect(t, Port);
  await waitFor(() => Second.counts.length > 0, { Label: 'the second browser' });

  assert.deepEqual(Second.counts.at(-1), { count: 2 });
  await waitFor(() => First.counts.some((C) => C.count === 2), { Label: 'the count of 2' });
  assert.equal(WebUI.ClientCount(), 2);

  Second.Socket.close();
  await waitFor(() => First.counts.at(-1).count === 1, { Label: 'the count after leaving' });
  await waitFor(() => Bus.counts.at(-1) === 1, { Label: 'the ClientCount broadcast' });
  assert.deepEqual(Bus.counts, [0, 1, 2, 1]);
  assert.equal(WebUI.ClientCount(), 1);
});

test('only the sign-in is heard: any other event from a browser is ignored', async (t) => {
  const { Port, Bus } = await startWebUI(t);
  const Client = connect(t, Port);
  await waitFor(() => Client.counts.length, { Label: 'the greeting' });
  const Heard = [];
  for (const Event of Bus.eventNames()) Bus.on(Event, (...Args) => Heard.push([Event, ...Args]));
  const Before = Heard.length;
  for (const Event of ['Scene:Go', 'Queue:Add', 'Settings:Set', 'Shutdown', 'auth:logout']) {
    Client.Socket.emit(Event, 1, 'Start');
  }
  await sleep(100);
  assert.equal(Heard.length, Before, 'a browser event reached the app');
  assert.equal(Client.disconnected, false);
  assert.deepEqual(Client.other, []);
});

test('a message bigger than the sign-in needs drops the connection before it is read', async (t) => {
  const { Port } = await startWebUI(t);
  const Client = connect(t, Port);
  await waitFor(() => Client.hellos.length, { Label: 'the greeting' });
  Client.Socket.emit('auth:login', { password: 'x'.repeat(10_000) });
  await waitFor(() => Client.disconnected, { Label: 'the connection to be dropped' });
});

test('the signed-in room is called authed', () => {
  assert.equal(AUTHED_ROOM, 'authed');
});

test('a disabled Web UI listens on nothing', async (t) => {
  const { WebUI, Port, Bus, Started } = await startWebUI(t, { Enabled: false });
  assert.deepEqual(Started, [null, false]);
  assert.equal(WebUI.IsRunning(), false);
  assert.equal(WebUI.Address(), null);
  assert.equal(WebUI.ClientCount(), 0);
  assert.equal(Bus.listenerCount('WebUI:AuthChanged'), 0);
  assert.ok(logger.lines('log').includes('Web UI disabled in settings'));
  // Nothing holds the port.
  const Holder = await holdTcpPort(Port);
  await Holder.close();
});

test('a port already in use is reported and leaves the Web UI stopped', async (t) => {
  const Holder = await holdTcpPort();
  t.after(() => Holder.close());
  // Three retries follow a busy port (half a second, one, two) before giving up.
  const { WebUI, Bus, Started } = await startWebUI(t, { Port: Holder.port });

  const Message = `Web UI port ${Holder.port} is already in use.`;
  assert.deepEqual(Started, [Message, null]);
  assert.deepEqual(Bus.notes, [[Message, 'error']]);
  assert.equal(WebUI.IsRunning(), false);
  assert.equal(WebUI.Address(), null);
  assert.equal(Bus.listenerCount('WebUI:AuthChanged'), 0, 'a failed start still listens');
  assert.ok(logger.lines('error').some((L) => L.startsWith(Message)));

  // Once the port is free again, a retry starts normally.
  await Holder.close();
  assert.deepEqual(await WebUI.Start(), [null, true]);
  assert.equal(WebUI.IsRunning(), true);
});

test('a busy port is retried, and the Web UI starts when it is freed in time', async (t) => {
  // An update restart: the old copy of the app still holds the port for a moment.
  const Holder = await holdTcpPort();
  const { WebUI, Port } = await (async () => {
    setTimeout(() => Holder.close(), 200);
    return startWebUI(t, { Port: Holder.port });
  })();
  assert.equal(WebUI.IsRunning(), true);
  assert.equal(Port, Holder.port);
  assert.ok(logger.lines('warn').some((L) => /is busy; trying again/.test(L)));
});

test('a bind address the machine does not have is reported, not thrown', async (t) => {
  const { WebUI, Bus, Started } = await startWebUI(t, { Bind: '192.0.2.77' });
  assert.equal(Started[1], null);
  assert.match(Started[0], /bind address 192\.0\.2\.77 is not available/);
  assert.equal(Bus.notes.length, 1);
  assert.equal(Bus.notes[0][1], 'error');
  assert.equal(WebUI.IsRunning(), false);
});

test('Stop drops every browser, announces zero, and frees the port', async (t) => {
  const { WebUI, Port, Bus } = await startWebUI(t);
  const Client = connect(t, Port);
  await waitFor(() => Client.counts.length > 0, { Label: 'the browser to connect' });

  assert.deepEqual(await WebUI.Stop(), [null, true]);
  await waitFor(() => Client.disconnected, { Label: 'the browser to be dropped' });
  assert.equal(Bus.counts.at(-1), 0);
  assert.equal(WebUI.IsRunning(), false);
  assert.equal(WebUI.Address(), null);
  assert.equal(WebUI.ClientCount(), 0);
  assert.equal(Bus.listenerCount('WebUI:AuthChanged'), 0);

  // Safe twice, and the second Stop announces nothing new.
  const Announced = Bus.counts.length;
  assert.deepEqual(await WebUI.Stop(), [null, true]);
  assert.equal(Bus.counts.length, Announced);

  const Holder = await holdTcpPort(Port);
  await Holder.close();
});

test('Start while running restarts without stacking a second passcode listener', async (t) => {
  const { WebUI, Port, Bus } = await startWebUI(t);
  assert.deepEqual(await WebUI.Start(), [null, true]);
  assert.equal(Bus.listenerCount('WebUI:AuthChanged'), 1);
  const Res = await fetch(url(Port, '/healthz'));
  assert.equal(await Res.text(), 'ok');
});

test('a restart picks up a changed port', async (t) => {
  const { WebUI, Port, SettingValues } = await startWebUI(t);
  const Next = await freeTcpPort();
  SettingValues.WEBUI_PORT = Next;
  assert.deepEqual(await WebUI.Start(), [null, true]);
  assert.equal(WebUI.Address().Port, Next);
  const Old = await holdTcpPort(Port);
  await Old.close();
  const Res = await fetch(url(Next, '/healthz'));
  assert.equal(await Res.text(), 'ok');
});

test('Stop does not wait for a client that never finishes its request', async (t) => {
  const { WebUI, Port } = await startWebUI(t);
  const net = require('node:net');
  const Slow = net.connect(Port, LOOPBACK);
  t.after(() => Slow.destroy());
  await new Promise((resolve) => Slow.once('connect', resolve));
  // Headers started but never finished.
  Slow.write('GET /healthz HTTP/1.1\r\nHost: x\r\nX-Slow: ');
  await sleep(50);
  const Stopped = await Promise.race([WebUI.Stop(), sleep(3000).then(() => 'hung')]);
  assert.deepEqual(Stopped, [null, true]);
});

test('Start and Stop called together run one after the other, ending as the last asked', async (t) => {
  const { WebUI } = await startWebUI(t);
  const Results = await Promise.all([WebUI.Start(), WebUI.Stop(), WebUI.Start(), WebUI.Stop()]);
  assert.deepEqual(Results, [
    [null, true],
    [null, true],
    [null, true],
    [null, true],
  ]);
  assert.equal(WebUI.IsRunning(), false);

  const Again = await Promise.all([WebUI.Stop(), WebUI.Start()]);
  assert.deepEqual(Again, [
    [null, true],
    [null, true],
  ]);
  assert.equal(WebUI.IsRunning(), true);
});
