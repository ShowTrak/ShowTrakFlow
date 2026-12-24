const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { installModuleMocks, matchesModule } = require('./helpers/main-mocks');
const { createLoggerStub } = require('./helpers/net-logger');
const { LOOPBACK, freeTcpPort, waitFor, sleep } = require('./helpers/net-util');

// src/Modules/WebUI/index.ts: the passcode, as ShowTrak Server's Web UI has it
// (WEBUI_PASSWORD_PROTECTION_ENABLED + WEBUI_PASSWORD). Against a real Express
// + Socket.IO server and socket.io-client: what a browser is told on
// connecting, that nothing but the greeting reaches a socket before it has
// signed in, the login itself, the brute-force lockout, and what happens to
// connected browsers when the passcode or protection changes. A 4-digit
// passcode is only 10,000 guesses, so the lockouts matter.

const logger = createLoggerStub();
const restore = installModuleMocks([{ match: matchesModule('/Logger'), value: logger.module }]);
test.after(() => restore());

const {
  CreateWebUI,
  PasscodeMatches,
  ClientAddress,
  LOGIN_MAX_FAILURES,
  LOGIN_LOCKOUT_MS,
  LOGIN_GLOBAL_MAX_FAILURES,
  LOGIN_GLOBAL_LOCKOUT_MS,
} = require('../dist/Modules/WebUI');
const { ValidatePasscode } = require('../dist/Modules/SettingsManager/validators');
const { io } = require('socket.io-client');

const StaticRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'st-flow-webui-auth-'));
fs.mkdirSync(path.join(StaticRoot, 'WebUI'), { recursive: true });
fs.writeFileSync(path.join(StaticRoot, 'WebUI', 'index.html'), '<!doctype html>');
test.after(() => fs.rmSync(StaticRoot, { recursive: true, force: true }));

async function start(
  t,
  { Protection = true, Passcode = '1234', Clock, SessionKeyFile = null } = {}
) {
  const Port = await freeTcpPort();
  const Values = {
    WEBUI_ENABLED: true,
    WEBUI_PORT: Port,
    WEBUI_BIND: LOOPBACK,
    WEBUI_PASSWORD_PROTECTION_ENABLED: Protection,
    WEBUI_PASSWORD: Passcode,
  };
  const Bus = new EventEmitter();
  Bus.counts = [];
  Bus.on('WebUI:ClientCount', (Count) => Bus.counts.push(Count));
  const WebUI = CreateWebUI({
    Settings: { GetValue: async (Key) => (Key in Values ? Values[Key] : null) },
    Broadcast: Bus,
    StaticRoot,
    SessionKeyFile,
    ...(Clock ? { Now: Clock } : {}),
  });
  t.after(() => WebUI.Stop());
  await WebUI.Start();
  return { WebUI, Port, Values, Bus };
}

function connect(t, Port) {
  const Socket = io(`http://${LOOPBACK}:${Port}`, {
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  });
  const Client = { Socket, hellos: [], counts: [], other: [] };
  Socket.on('hello', (Hello) => Client.hellos.push(Hello));
  Socket.onAny((Event) => {
    if (Event !== 'hello' && Event !== 'clients:count') Client.other.push(Event);
  });
  Socket.on('clients:count', (Count) => Client.counts.push(Count));
  t.after(() => Socket.close());
  return Client;
}

const login = (Client, Password) =>
  new Promise((resolve) => Client.Socket.emit('auth:login', { password: Password }, resolve));
const loginWithToken = (Client, Token) =>
  new Promise((resolve) => Client.Socket.emit('auth:login', { token: Token }, resolve));

// A sign-in that worked: ok, and the token the browser keeps instead of the passcode.
function assertSignedIn(Reply) {
  assert.equal(Reply.ok, true, JSON.stringify(Reply));
  assert.match(Reply.token, /^[0-9a-f]{48}$/);
  assert.equal(Object.keys(Reply).length, 2);
}

test('an open Web UI greets a browser as signed in and counts it', async (t) => {
  const { Port } = await start(t, { Protection: false });
  const Client = connect(t, Port);
  await waitFor(() => Client.hellos.length && Client.counts.length, { Label: 'greeting' });
  assert.equal(Client.hellos[0].PasswordProtection, false);
  assert.equal(Client.hellos[0].Authed, true);
  assert.deepEqual(Client.counts.at(-1), { count: 1 });
});

test('protection without a passcode set leaves the Web UI open', async (t) => {
  // As in Server: protection applies once there is a passcode to check.
  const { Port } = await start(t, { Protection: true, Passcode: '' });
  const Client = connect(t, Port);
  await waitFor(() => Client.counts.length, { Label: 'signed in' });
  assert.equal(Client.hellos[0].PasswordProtection, false);
});

test('with a passcode, a browser gets only the greeting until it logs in', async (t) => {
  const { Port, WebUI, Bus } = await start(t);
  const Client = connect(t, Port);
  await waitFor(() => Client.hellos.length, { Label: 'greeting' });
  assert.deepEqual(Client.hellos[0], {
    Name: 'ShowTrak Flow',
    Version: require('../package.json').version,
    PasswordProtection: true,
    Authed: false,
  });
  // Counts go only to signed-in browsers.
  Bus.emit('Notify', 'something', 'info');
  await sleep(150);
  assert.deepEqual(Client.counts, []);
  assert.deepEqual(Client.other, []);
  assert.equal(WebUI.ClientCount(), 0, 'a browser at the passcode screen is not a viewer');
});

test('a wrong passcode is refused; the right one signs the browser in', async (t) => {
  const { Port, WebUI } = await start(t);
  const Client = connect(t, Port);
  await waitFor(() => Client.hellos.length, { Label: 'greeting' });
  assert.deepEqual(await login(Client, '0000'), { error: 'invalid_password' });
  assert.deepEqual(await login(Client, ''), { error: 'invalid_password' });
  assert.deepEqual(Client.counts, []);
  assertSignedIn(await login(Client, '1234'));
  await waitFor(() => Client.counts.length, { Label: 'count after login' });
  assert.equal(WebUI.ClientCount(), 1);
  assert.deepEqual(Client.counts.at(-1), { count: 1 });
});

test('a malformed login payload is refused, not thrown on', async (t) => {
  const { Port } = await start(t);
  const Client = connect(t, Port);
  await waitFor(() => Client.hellos.length, { Label: 'greeting' });
  for (const Payload of [null, 'not an object', { password: ['1234'] }, { password: 1234 }, {}]) {
    const Reply = await new Promise((resolve) =>
      Client.Socket.emit('auth:login', Payload, resolve)
    );
    assert.deepEqual(Reply, { error: 'invalid_password' }, JSON.stringify(Payload));
  }
});

test('too many wrong passcodes lock that address out for a while', async (t) => {
  let Now = 1_000_000;
  const { Port } = await start(t, { Clock: () => Now });
  const Client = connect(t, Port);
  await waitFor(() => Client.hellos.length, { Label: 'greeting' });
  for (let I = 0; I < LOGIN_MAX_FAILURES; I++) await login(Client, '9999');
  const Locked = await login(Client, '1234');
  assert.equal(Locked.error, 'rate_limited', 'even the right passcode waits out the lockout');
  assert.equal(Locked.retryAfterMs, LOGIN_LOCKOUT_MS);
  Now += LOGIN_LOCKOUT_MS + 1;
  assertSignedIn(await login(Client, '1234'));
});

test('changing the passcode signs every browser out and greets it again', async (t) => {
  const { Port, WebUI, Values, Bus } = await start(t);
  const Client = connect(t, Port);
  await waitFor(() => Client.hellos.length, { Label: 'greeting' });
  await login(Client, '1234');
  await waitFor(() => WebUI.ClientCount() === 1, { Label: 'signed in' });

  Values.WEBUI_PASSWORD = '5678';
  Bus.emit('WebUI:AuthChanged');
  await waitFor(() => Client.hellos.length === 2, { Label: 'second greeting' });
  assert.equal(Client.hellos[1].Authed, false);
  assert.equal(WebUI.ClientCount(), 0);
  const Before = Client.counts.length;
  await sleep(150);
  assert.equal(Client.counts.length, Before, 'no counts once signed out');
  assert.deepEqual(await login(Client, '1234'), { error: 'invalid_password' });
  assertSignedIn(await login(Client, '5678'));
});

test('turning protection off lets every connected browser straight in', async (t) => {
  const { Port, WebUI, Values, Bus } = await start(t);
  const Client = connect(t, Port);
  await waitFor(() => Client.hellos.length, { Label: 'greeting' });
  Values.WEBUI_PASSWORD_PROTECTION_ENABLED = false;
  Bus.emit('WebUI:AuthChanged');
  await waitFor(() => Client.hellos.at(-1)?.Authed === true, { Label: 'signed in' });
  assert.equal(Client.hellos.at(-1).Authed, true);
  assert.equal(WebUI.ClientCount(), 1);
});

test('the Web UI stops listening for passcode changes once stopped', async (t) => {
  const { WebUI, Bus } = await start(t);
  assert.equal(Bus.listenerCount('WebUI:AuthChanged'), 1);
  await WebUI.Stop();
  assert.equal(Bus.listenerCount('WebUI:AuthChanged'), 0);
  assert.doesNotThrow(() => Bus.emit('WebUI:AuthChanged'));
});

test('PasscodeMatches compares exactly, whatever the lengths', () => {
  assert.equal(PasscodeMatches('1234', '1234'), true);
  assert.equal(PasscodeMatches('1235', '1234'), false);
  assert.equal(PasscodeMatches('12345', '1234'), false);
  assert.equal(PasscodeMatches('', '1234'), false);
});

test('a passcode setting is four digits, or empty for none', () => {
  assert.equal(ValidatePasscode('1234'), null);
  assert.equal(ValidatePasscode('0000'), null);
  assert.equal(ValidatePasscode(''), null);
  assert.equal(ValidatePasscode('  '), null);
  for (const Bad of ['123', '12345', 'abcd', '12 4', '-123']) {
    assert.match(ValidatePasscode(Bad), /exactly 4 digits/, Bad);
  }
});

// --- Sign-in tokens --------------------------------------------------------------

test('a browser signs in again with its token after reconnecting, and never needs the passcode', async (t) => {
  const { Port, WebUI } = await start(t);
  const First = connect(t, Port);
  await waitFor(() => First.hellos.length, { Label: 'greeting' });
  const { token } = await login(First, '1234');
  First.Socket.close();

  const Again = connect(t, Port);
  await waitFor(() => Again.hellos.length, { Label: 'second greeting' });
  assertSignedIn(await loginWithToken(Again, token));
  await waitFor(() => Again.counts.length, { Label: 'count' });
  assert.equal(WebUI.ClientCount(), 1);
});

test('a wrong token is refused without counting as a passcode guess', async (t) => {
  const { Port } = await start(t, { Clock: () => 5_000_000 });
  const Client = connect(t, Port);
  await waitFor(() => Client.hellos.length, { Label: 'greeting' });
  for (let I = 0; I < LOGIN_MAX_FAILURES + 2; I++) {
    assert.deepEqual(await loginWithToken(Client, 'f'.repeat(48)), { error: 'invalid_password' });
  }
  // Not locked out: the passcode still works.
  assertSignedIn(await login(Client, '1234'));
});

test('changing the passcode makes every earlier token worthless, even if the old passcode comes back', async (t) => {
  const { Port, Values, Bus } = await start(t);
  const Client = connect(t, Port);
  await waitFor(() => Client.hellos.length, { Label: 'greeting' });
  const { token: Old } = await login(Client, '1234');
  Values.WEBUI_PASSWORD = '5678';
  Bus.emit('WebUI:AuthChanged');
  Values.WEBUI_PASSWORD = '1234';
  Bus.emit('WebUI:AuthChanged');
  await waitFor(() => Client.hellos.length === 3, { Label: 'greeted again' });
  assert.deepEqual(await loginWithToken(Client, Old), { error: 'invalid_password' });
});

test('the token survives a restart when it is kept in a file', async (t) => {
  const Dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-flow-webui-key-'));
  t.after(() => fs.rmSync(Dir, { recursive: true, force: true }));
  const KeyFile = path.join(Dir, 'Storage', 'web-Web UI-session.json');
  const First = await start(t, { SessionKeyFile: () => KeyFile });
  const A = connect(t, First.Port);
  await waitFor(() => A.hellos.length, { Label: 'greeting' });
  const { token } = await login(A, '1234');
  A.Socket.close();
  await First.WebUI.Stop();
  assert.equal(JSON.parse(fs.readFileSync(KeyFile, 'utf8')).Key, token);

  const Second = await start(t, { SessionKeyFile: () => KeyFile });
  const B = connect(t, Second.Port);
  await waitFor(() => B.hellos.length, { Label: 'greeting after restart' });
  assertSignedIn(await loginWithToken(B, token));
});

test('signing in again when already signed in is answered, but not greeted or counted again', async (t) => {
  const { Port, Bus } = await start(t);
  const Client = connect(t, Port);
  await waitFor(() => Client.hellos.length, { Label: 'greeting' });
  await login(Client, '1234');
  await waitFor(() => Client.counts.length, { Label: 'count' });
  const Updates = Client.counts.length;
  const Counts = Bus.counts.length;
  for (let I = 0; I < 20; I++) assertSignedIn(await login(Client, '1234'));
  await sleep(100);
  assert.equal(Client.counts.length, Updates, 'no repeated counts');
  assert.equal(Bus.counts.length, Counts, 'no viewer-count churn');
});

test('too many wrong passcodes across every address pause passcode sign-ins and tell the operator', async (t) => {
  let Now = 9_000_000;
  const { Port, Bus } = await start(t, { Clock: () => Now });
  const Notices = [];
  Bus.on('Notify', (Message) => Notices.push(Message));
  const Client = connect(t, Port);
  await waitFor(() => Client.hellos.length, { Label: 'greeting' });
  // Spread over the per-address window, so only the global limit can trip.
  for (let I = 0; I < LOGIN_GLOBAL_MAX_FAILURES; I++) {
    await login(Client, '9999');
    Now += 7_000;
  }
  const Paused = await login(Client, '1234');
  assert.equal(Paused.error, 'rate_limited');
  assert.ok(Paused.retryAfterMs > 0 && Paused.retryAfterMs <= LOGIN_GLOBAL_LOCKOUT_MS);
  assert.equal(Notices.length, 1);
  assert.match(Notices[0], /many wrong passcodes/);
  Now += LOGIN_GLOBAL_LOCKOUT_MS + 1;
  assertSignedIn(await login(Client, '1234'));
});

test('ClientAddress treats an IPv4-mapped address as the IPv4 one', () => {
  assert.equal(ClientAddress('::ffff:192.168.1.20'), '192.168.1.20');
  assert.equal(ClientAddress('192.168.1.20'), '192.168.1.20');
  assert.equal(ClientAddress('fe80::1'), 'fe80::1');
  assert.equal(ClientAddress(undefined), 'unknown');
});

test('with no passcode a login is answered ok with no token to keep', async (t) => {
  const { Port } = await start(t, { Protection: false });
  const Client = connect(t, Port);
  await waitFor(() => Client.hellos.length, { Label: 'greeting' });
  assert.deepEqual(await login(Client, 'anything'), { ok: true });
});

test('a login sent without a reply callback is handled, and still signs the browser in', async (t) => {
  const { Port, WebUI } = await start(t);
  const Client = connect(t, Port);
  await waitFor(() => Client.hellos.length, { Label: 'greeting' });
  Client.Socket.emit('auth:login', { password: '1234' });
  await waitFor(() => WebUI.ClientCount() === 1, { Label: 'signed in' });
  assert.deepEqual(Client.other, []);
});

test('the passcode is trimmed, so a browser that sends spaces round it still gets in', async (t) => {
  const { Port } = await start(t);
  const Client = connect(t, Port);
  await waitFor(() => Client.hellos.length, { Label: 'greeting' });
  assertSignedIn(await login(Client, ' 1234 '));
});

test('a wrong passcode is logged without the passcode in the line', async (t) => {
  logger.clear();
  const { Port } = await start(t);
  const Client = connect(t, Port);
  await waitFor(() => Client.hellos.length, { Label: 'greeting' });
  await login(Client, '4321');
  const Lines = logger.lines('warn').filter((L) => /incorrect passcode/.test(L));
  assert.equal(Lines.length, 1);
  assert.doesNotMatch(Lines[0], /4321|1234/);
});
