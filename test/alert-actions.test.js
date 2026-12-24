const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { installModuleMocks, matchesModule } = require('./helpers/main-mocks');
const { createLoggerStub } = require('./helpers/net-logger');
const { LOOPBACK, freeTcpPort, freeUdpPort, waitFor, sleep } = require('./helpers/net-util');

// Exercises src/Modules/AlertActions: what a fired alert rule actually does.
// The five actions (an alert in the tray, a sound, an OSC message, an HTTP/S
// request and a Discord webhook), the settings each one accepts, and the
// manager that runs them.
//
// The two actions that call out over the network are the risky ones: they take
// addresses typed into a rule, so a bad address, a host that never answers or
// one that answers with an error must come back as a failed result with a
// reason and never as an exception, and never hold the alert back for longer
// than the timeout. They are run against a local HTTP server on 127.0.0.1
// (port 0); nothing here reaches the internet and no real webhook is used. The
// actions do not refuse private or loopback addresses (a rule that calls a
// lighting console on the show network is the point), so the tests say what
// they do accept rather than what they would block.

const logger = createLoggerStub();
const restore = installModuleMocks([{ match: matchesModule('/Logger'), value: logger.module }]);
test.after(() => restore());

const { Manager } = require('../dist/Modules/AlertActions');
const { Manager: Broadcast } = require('../dist/Modules/Broadcast');
const {
  NormalizeTimeout,
  TIMEOUT_SETTING_FIELD,
} = require('../dist/Modules/AlertActions/_request-timeout');
const { Server: OscServer } = require('node-osc');

const IDS = ['showtrak-alert', 'play-sound', 'osc-trigger', 'http-api', 'discord-webhook'];

/** A local HTTP server that records requests and answers with `Handler`. */
async function startServer(t, Handler) {
  const Requests = [];
  const Open = new Set();
  const Server = http.createServer((Req, Res) => {
    const Chunks = [];
    Req.on('data', (C) => Chunks.push(C));
    Req.on('end', () => {
      const Text = Buffer.concat(Chunks).toString('utf8');
      const Seen = { method: Req.method, url: Req.url, headers: Req.headers, text: Text };
      Requests.push(Seen);
      Handler(Req, Res, Seen);
    });
  });
  Server.on('connection', (Socket) => {
    Open.add(Socket);
    Socket.on('close', () => Open.delete(Socket));
  });
  await new Promise((resolve) => Server.listen(0, LOOPBACK, resolve));
  t.after(() => {
    for (const Socket of Open) Socket.destroy();
    return new Promise((resolve) => Server.close(resolve));
  });
  return { Port: Server.address().port, Requests };
}

const reply =
  (Status, Body = '') =>
  (_Req, Res) => {
    Res.statusCode = Status;
    Res.end(Body);
  };

/** Settings for the HTTP/S action aimed at a local server. */
const httpSettings = (Port, More = {}) => ({
  Protocol: 'http',
  TargetIP: LOOPBACK,
  Port,
  Route: '/alert',
  Timeout: 2000,
  ...More,
});

const CONTEXT = {
  TriggerType: 'example-trigger',
  EntityType: 'thing',
  EntityName: 'Stage Left',
  Severity: 'warning',
  Description: 'Stage Left is late',
};

// --- The manager --------------------------------------------------------------

test('the manager lists the five actions, with what the rule editor needs', () => {
  const All = Manager.GetAll();
  assert.deepEqual(
    All.map((A) => A.ID),
    IDS
  );
  for (const Action of All) {
    assert.deepEqual(Object.keys(Action).sort(), ['Description', 'ID', 'Name', 'Settings']);
    assert.ok(Action.Name.length > 0 && Action.Description.length > 0, Action.ID);
    assert.ok(Array.isArray(Action.Settings), Action.ID);
    for (const Field of Action.Settings) {
      assert.ok(Field.Key && Field.Label && Field.Type, `${Action.ID} has an unlabelled field`);
    }
  }
});

test('Has and Get know the same five IDs, and nothing else', () => {
  for (const ID of IDS) {
    assert.equal(Manager.Has(ID), true, ID);
    assert.equal(Manager.Get(ID).ID, ID);
  }
  for (const ID of ['', 'nope', 'constructor', '__proto__', undefined, null]) {
    assert.equal(Manager.Has(ID), false, String(ID));
    assert.equal(Manager.Get(ID), null, String(ID));
  }
});

test('settings of an unknown action normalise to nothing and fail validation', () => {
  assert.deepEqual(Manager.NormalizeSettings('nope', { A: 1 }), {});
  assert.throws(() => Manager.ValidateSettings('nope', {}), /Unknown alert action: nope/);
});

test('an unknown action, or none, is a failed result and not an exception', async () => {
  assert.deepEqual(await Manager.Execute({ Type: 'nope' }, CONTEXT), {
    Success: false,
    Error: 'Unknown alert action: nope',
  });
  for (const Action of [null, undefined, {}, { Type: '' }]) {
    const Result = await Manager.Execute(Action, CONTEXT);
    assert.equal(Result.Success, false);
    assert.match(Result.Error, /^Unknown alert action: /);
  }
});

test('settings that fail validation come back as the reason, before anything is sent', async (t) => {
  const { Port, Requests } = await startServer(t, reply(200));
  const Result = await Manager.Execute(
    { Type: 'discord-webhook', Settings: { WebhookURL: '' } },
    CONTEXT
  );
  assert.deepEqual(Result, { Success: false, Error: 'Webhook URL is required' });
  assert.equal(Requests.length, 0);
  assert.ok(Port > 0);
});

// --- The request timeout ------------------------------------------------------

test('the timeout setting is a number of milliseconds from 250 to 60000, 5000 by default', () => {
  assert.deepEqual(
    [TIMEOUT_SETTING_FIELD.Default, TIMEOUT_SETTING_FIELD.Min, TIMEOUT_SETTING_FIELD.Max],
    [5000, 250, 60000]
  );
  assert.equal(NormalizeTimeout(1000), 1000);
  assert.equal(NormalizeTimeout('1500.4'), 1500);
  assert.equal(NormalizeTimeout(0), 250);
  assert.equal(NormalizeTimeout(-5), 250);
  assert.equal(NormalizeTimeout(10 ** 9), 60000);
  for (const Bad of [undefined, 'soon', NaN, {}]) assert.equal(NormalizeTimeout(Bad), 5000);
  // Number(null) and Number('') are 0, which is a number: it is raised to the least.
  assert.equal(NormalizeTimeout(null), 250);
});

// --- HTTP/S API ---------------------------------------------------------------

test('the HTTP/S action sends the alert as JSON to the address in the rule', async (t) => {
  const { Port, Requests } = await startServer(t, reply(200, '{"ok":true}'));
  const Result = await Manager.Execute(
    { Type: 'http-api', Settings: httpSettings(Port, { Route: 'hooks/alert?x=1' }) },
    CONTEXT
  );
  assert.deepEqual(Result, { Success: true, StatusCode: 200 });
  assert.equal(Requests.length, 1);
  const [Seen] = Requests;
  assert.equal(Seen.method, 'POST');
  assert.equal(Seen.url, '/hooks/alert?x=1', 'a route without a leading slash gains one');
  assert.equal(Seen.headers['content-type'], 'application/json');
  const Body = JSON.parse(Seen.text);
  assert.equal(Body.Event, 'ShowTrakAlert');
  assert.equal(Body.TriggerType, 'example-trigger');
  assert.equal(Body.EntityName, 'Stage Left');
  assert.equal(Body.Severity, 'warning');
  assert.equal(typeof Body.Timestamp, 'number');
  assert.deepEqual(Body.Context, CONTEXT);
});

test('the HTTP/S action uses the method in the rule, upper-cased, and says info without a severity', async (t) => {
  const { Port, Requests } = await startServer(t, reply(204));
  const { Severity: _Dropped, ...NoSeverity } = CONTEXT;
  const Result = await Manager.Execute(
    { Type: 'http-api', Settings: httpSettings(Port, { Method: 'put' }) },
    NoSeverity
  );
  assert.deepEqual(Result, { Success: true, StatusCode: 204 });
  assert.equal(Requests[0].method, 'PUT');
  assert.equal(JSON.parse(Requests[0].text).Severity, 'info');
});

test('an error reply from the server is a failure that names the status', async (t) => {
  for (const Status of [400, 404, 500, 503]) {
    const { Port } = await startServer(t, reply(Status, 'nope'));
    const Result = await Manager.Execute(
      { Type: 'http-api', Settings: httpSettings(Port) },
      CONTEXT
    );
    assert.deepEqual(Result, { Success: false, Error: `HTTP ${Status}` }, String(Status));
  }
});

test('a redirect is a failure and is not followed', async (t) => {
  const Target = await startServer(t, reply(200));
  const { Port } = await startServer(t, (_Req, Res) => {
    Res.statusCode = 302;
    Res.setHeader('Location', `http://${LOOPBACK}:${Target.Port}/elsewhere`);
    Res.end();
  });
  const Result = await Manager.Execute({ Type: 'http-api', Settings: httpSettings(Port) }, CONTEXT);
  assert.deepEqual(Result, { Success: false, Error: 'HTTP 302' });
  assert.equal(Target.Requests.length, 0, 'the redirect was followed');
});

test('a server that never answers is cut off at the timeout, with the reason', async (t) => {
  const { Port } = await startServer(t, () => {});
  const Started = Date.now();
  const Result = await Manager.Execute(
    { Type: 'http-api', Settings: httpSettings(Port, { Timeout: 300 }) },
    CONTEXT
  );
  const Took = Date.now() - Started;
  assert.deepEqual(Result, { Success: false, Error: 'Request timed out after 300ms' });
  assert.ok(Took >= 250 && Took < 2500, `took ${Took} ms`);
});

test('a timeout below the least allowed is raised to 250 ms, not read as no timeout', async (t) => {
  const { Port } = await startServer(t, () => {});
  const Result = await Manager.Execute(
    { Type: 'http-api', Settings: httpSettings(Port, { Timeout: 1 }) },
    CONTEXT
  );
  assert.deepEqual(Result, { Success: false, Error: 'Request timed out after 250ms' });
});

test('a server that is not there is a failure with the system’s reason', async () => {
  const Port = await freeTcpPort();
  const Result = await Manager.Execute({ Type: 'http-api', Settings: httpSettings(Port) }, CONTEXT);
  assert.equal(Result.Success, false);
  assert.match(Result.Error, /ECONNREFUSED/);
});

test('a host name that does not exist is a failure with the system’s reason', async () => {
  // .invalid is reserved and never resolves, so no packet leaves the machine.
  const Result = await Manager.Execute(
    { Type: 'http-api', Settings: httpSettings(80, { TargetIP: 'no-such-host.invalid' }) },
    CONTEXT
  );
  assert.equal(Result.Success, false);
  assert.match(Result.Error, /ENOTFOUND|EAI_AGAIN/);
});

test('a connection dropped mid-reply is a failure, not a hang', async (t) => {
  const { Port } = await startServer(t, (Req) => Req.socket.destroy());
  const Result = await Manager.Execute({ Type: 'http-api', Settings: httpSettings(Port) }, CONTEXT);
  assert.equal(Result.Success, false);
  assert.match(Result.Error, /socket hang up|ECONNRESET/);
});

test('the HTTP/S settings are tidied: protocol, port, route and method', () => {
  const Normalize = (Input) => Manager.NormalizeSettings('http-api', Input);
  assert.deepEqual(Normalize({}), {
    Protocol: 'http',
    TargetIP: '127.0.0.1',
    Port: 8080,
    Route: '/api/alerts',
    Method: 'POST',
    Timeout: 5000,
  });
  const Odd = Normalize({
    Protocol: 'FTP',
    TargetIP: '  10.0.0.9 ',
    Port: '99999',
    Route: ' x ',
    Method: ' get ',
    Timeout: 'x',
  });
  assert.equal(Odd.Protocol, 'http', 'only http and https are used');
  assert.equal(Odd.TargetIP, '10.0.0.9');
  assert.equal(Odd.Port, 65535);
  assert.equal(Odd.Route, '/x');
  assert.equal(Odd.Method, 'GET');
  assert.equal(Normalize({ Protocol: ' HTTPS ' }).Protocol, 'https');
  assert.equal(Normalize({ Port: 0 }).Port, 1);
  assert.equal(Normalize({ Port: 'x' }).Port, 8080);
});

test('the HTTP/S action refuses an address it cannot use, before sending', async (t) => {
  const { Requests } = await startServer(t, reply(200));
  assert.deepEqual(
    await Manager.Execute(
      { Type: 'http-api', Settings: httpSettings(80, { TargetIP: 'bad host name' }) },
      CONTEXT
    ),
    { Success: false, Error: 'Invalid URL' }
  );
  assert.equal(Requests.length, 0);
});

test('a blank target address means loopback, whether it is empty or only spaces', async (t) => {
  // The action's own "Target IP / Hostname is required" check cannot be
  // reached: the manager normalises the settings once and the action does so
  // again, and the second pass turns the trimmed-to-empty address into the default.
  const { Port, Requests } = await startServer(t, reply(200));
  for (const TargetIP of ['', '   ', undefined]) {
    const Settings = httpSettings(Port, { TargetIP });
    assert.equal(
      Manager.ValidateSettings('http-api', Settings).TargetIP,
      TargetIP ? '' : '127.0.0.1'
    );
    const Result = await Manager.Execute({ Type: 'http-api', Settings }, CONTEXT);
    assert.equal(Result.Success, true, JSON.stringify(TargetIP));
  }
  assert.equal(Requests.length, 3);
});

test('an https address with nothing listening is a failure, not a crash', async () => {
  const Port = await freeTcpPort();
  const Result = await Manager.Execute(
    { Type: 'http-api', Settings: httpSettings(Port, { Protocol: 'https' }) },
    CONTEXT
  );
  assert.equal(Result.Success, false);
  assert.match(Result.Error, /ECONNREFUSED/);
});

// --- Discord webhook ----------------------------------------------------------

test('the webhook address must be a real http or https URL', () => {
  const Validate = (WebhookURL) => Manager.ValidateSettings('discord-webhook', { WebhookURL });
  assert.throws(() => Validate(''), /Webhook URL is required/);
  assert.throws(() => Validate('   '), /Webhook URL is required/);
  assert.throws(() => Validate('not a url'), /must be a valid URL/);
  assert.throws(() => Validate('discord.com/api/webhooks/1/x'), /must be a valid URL/);
  for (const Scheme of ['ftp://example.com/x', 'file:///etc/passwd', 'javascript:alert(1)']) {
    assert.throws(() => Validate(Scheme), /must start with https:\/\/ or http:\/\//, Scheme);
  }
  assert.deepEqual(Validate(' https://example.com/api/webhooks/1/x '), {
    WebhookURL: 'https://example.com/api/webhooks/1/x',
    Timeout: 5000,
  });
});

test('an alert is posted to the webhook as one Discord embed', async (t) => {
  const { Port, Requests } = await startServer(t, reply(204));
  const Result = await Manager.Execute(
    {
      Type: 'discord-webhook',
      Settings: { WebhookURL: `http://${LOOPBACK}:${Port}/api/webhooks/1/token`, Timeout: 2000 },
    },
    CONTEXT
  );
  assert.deepEqual(Result, { Success: true, StatusCode: 204 });
  assert.equal(Requests[0].method, 'POST');
  assert.equal(Requests[0].url, '/api/webhooks/1/token');
  const Body = JSON.parse(Requests[0].text);
  assert.equal(Body.username, 'ShowTrak Alerts');
  assert.equal(Body.embeds.length, 1);
  const [Embed] = Body.embeds;
  assert.equal(Embed.title, 'Stage Left is late');
  assert.equal(Embed.color, 16098851, 'a warning is amber');
  assert.deepEqual(Embed.fields, [{ name: 'Entity', value: 'Stage Left', inline: true }]);
  assert.equal(Embed.footer.text, 'ShowTrak Alerts · example-trigger');
  assert.ok(!Number.isNaN(Date.parse(Embed.timestamp)));
});

test('the embed falls back to a title naming the trigger, and has no entity field without one', async (t) => {
  const { Port, Requests } = await startServer(t, reply(200));
  const Settings = { WebhookURL: `http://${LOOPBACK}:${Port}/hook` };
  await Manager.Execute({ Type: 'discord-webhook', Settings }, { TriggerType: 'late' });
  await Manager.Execute({ Type: 'discord-webhook', Settings }, {});
  const [A, B] = Requests.map((R) => JSON.parse(R.text).embeds[0]);
  assert.equal(A.title, 'ShowTrak Alert: late');
  assert.deepEqual(A.fields, []);
  assert.equal(B.title, 'ShowTrak Alert: Unknown');
  assert.equal(B.footer.text, 'ShowTrak Alerts · Unknown');
});

test('the embed colour follows the severity', async (t) => {
  const { Port, Requests } = await startServer(t, reply(200));
  const Settings = { WebhookURL: `http://${LOOPBACK}:${Port}/hook` };
  const Expected = {
    critical: 15158332,
    error: 15158332,
    ERROR: 15158332,
    warning: 16098851,
    success: 3066993,
    info: 3066993,
    other: 3447003,
    '': 3447003,
  };
  for (const Severity of Object.keys(Expected)) {
    await Manager.Execute({ Type: 'discord-webhook', Settings }, { Severity });
  }
  assert.deepEqual(
    Requests.map((R) => JSON.parse(R.text).embeds[0].color),
    Object.values(Expected)
  );
});

test('a webhook that refuses the post is a failure that names the status', async (t) => {
  for (const Status of [400, 401, 404, 429, 500]) {
    const { Port } = await startServer(t, reply(Status, '{"message":"no"}'));
    const Result = await Manager.Execute(
      { Type: 'discord-webhook', Settings: { WebhookURL: `http://${LOOPBACK}:${Port}/hook` } },
      CONTEXT
    );
    assert.deepEqual(Result, { Success: false, Error: `HTTP ${Status}` }, String(Status));
  }
});

test('a webhook that never answers is cut off at the timeout', async (t) => {
  const { Port } = await startServer(t, () => {});
  const Result = await Manager.Execute(
    {
      Type: 'discord-webhook',
      Settings: { WebhookURL: `http://${LOOPBACK}:${Port}/hook`, Timeout: 300 },
    },
    CONTEXT
  );
  assert.deepEqual(Result, { Success: false, Error: 'Request timed out after 300ms' });
});

test('a webhook that is not there is a failure, and the address is never put in the log', async () => {
  const Port = await freeTcpPort();
  logger.clear();
  const Url = `http://${LOOPBACK}:${Port}/api/webhooks/123/secret-token`;
  const Result = await Manager.Execute(
    { Type: 'discord-webhook', Settings: { WebhookURL: Url } },
    CONTEXT
  );
  assert.equal(Result.Success, false);
  assert.match(Result.Error, /ECONNREFUSED/);
  assert.doesNotMatch(logger.lines().join('\n'), /secret-token/);
});

test('a webhook address with a private or loopback host is allowed: the rule says where to post', async (t) => {
  // Nothing in the action filters hosts; this pins that so a change is deliberate.
  const { Port, Requests } = await startServer(t, reply(204));
  const Result = await Manager.Execute(
    { Type: 'discord-webhook', Settings: { WebhookURL: `http://localhost:${Port}/hook` } },
    CONTEXT
  );
  assert.equal(Result.Success, true);
  assert.equal(Requests.length, 1);
});

// --- Limit on outbound calls --------------------------------------------------

test('no more than 16 outbound calls are in flight at once; the rest wait their turn', async (t) => {
  const Held = [];
  const { Port, Requests } = await startServer(t, (_Req, Res) => Held.push(Res));
  const Settings = httpSettings(Port, { Timeout: 10_000 });
  const Runs = Array.from({ length: 20 }, (_, N) =>
    Manager.Execute({ Type: 'http-api', Settings }, { ...CONTEXT, N })
  );
  await waitFor(() => Requests.length >= 16, { Label: 'sixteen calls' });
  await sleep(200);
  assert.equal(Requests.length, 16, 'more than 16 calls were open at once');

  // Each answered call lets exactly one waiting call in.
  Held.shift().end('ok');
  await waitFor(() => Requests.length === 17, { Label: 'the seventeenth call' });
  while (Held.length) Held.shift().end('ok');
  await waitFor(() => Requests.length === 20, { Label: 'all calls' });
  while (Held.length) Held.shift().end('ok');
  const Results = await Promise.all(Runs);
  assert.ok(
    Results.every((R) => R.Success),
    'a waiting call was lost'
  );
});

test('a call that fails gives its place to the next one', async () => {
  const Port = await freeTcpPort();
  const Results = await Promise.all(
    Array.from({ length: 40 }, () =>
      Manager.Execute({ Type: 'http-api', Settings: httpSettings(Port) }, CONTEXT)
    )
  );
  assert.equal(Results.length, 40);
  assert.ok(Results.every((R) => R.Success === false && /ECONNREFUSED/.test(R.Error)));
});

test('local actions never wait for an outbound slot', async (t) => {
  const Held = [];
  const { Port, Requests } = await startServer(t, (_Req, Res) => Held.push(Res));
  const Settings = httpSettings(Port, { Timeout: 10_000 });
  const Runs = Array.from({ length: 18 }, () =>
    Manager.Execute({ Type: 'http-api', Settings }, CONTEXT)
  );
  await waitFor(() => Requests.length >= 16, { Label: 'sixteen calls' });
  const Result = await Manager.Execute({ Type: 'showtrak-alert', Settings: {} }, CONTEXT);
  assert.equal(Result.Success, true);
  while (Held.length < 18 && Requests.length < 18) await sleep(5);
  while (Held.length) Held.shift().end('ok');
  await waitFor(() => Requests.length === 18, { Label: 'all calls' });
  while (Held.length) Held.shift().end('ok');
  await Promise.all(Runs);
});

// --- OSC trigger --------------------------------------------------------------

/** Listen for OSC on 127.0.0.1 and collect what arrives. */
async function oscListener(t) {
  const Port = await freeUdpPort();
  const Received = [];
  const Server = await new Promise((resolve) => {
    const S = new OscServer(Port, LOOPBACK, () => resolve(S));
  });
  Server.on('message', (Message) => Received.push(Message));
  t.after(() => new Promise((resolve) => Server.close(resolve)));
  return { Port, Received };
}

test('the OSC action sends the path from the rule to the address and port', async (t) => {
  const { Port, Received } = await oscListener(t);
  const Result = await Manager.Execute(
    { Type: 'osc-trigger', Settings: { TargetIP: LOOPBACK, Port, Message: '/Lights/Cue/1' } },
    CONTEXT
  );
  assert.deepEqual(Result, { Success: true });
  await waitFor(() => Received.length === 1, { Label: 'the OSC message' });
  assert.deepEqual(Received[0], ['/Lights/Cue/1']);
});

test('the OSC path can carry the trigger, the entity and the severity', async (t) => {
  const { Port, Received } = await oscListener(t);
  await Manager.Execute(
    {
      Type: 'osc-trigger',
      Settings: {
        TargetIP: LOOPBACK,
        Port,
        Message: '/Alert/{{triggerType}}/{{entityName}}/{{severity}}/{{constructor}}/{{missing}}',
      },
    },
    CONTEXT
  );
  await waitFor(() => Received.length === 1, { Label: 'the OSC message' });
  assert.deepEqual(Received[0], ['/Alert/example-trigger/Stage Left/warning//']);
});

test('the OSC settings are tidied, and a path must start with a slash', () => {
  const Normalize = (Input) => Manager.NormalizeSettings('osc-trigger', Input);
  assert.deepEqual(Normalize({}), { TargetIP: '127.0.0.1', Port: 3333, Message: '/API/Alert' });
  assert.deepEqual(Normalize({ TargetIP: ' 10.0.0.2 ', Port: '70000', Message: '  ' }), {
    TargetIP: '10.0.0.2',
    Port: 65535,
    Message: '/API/Alert',
  });
  assert.equal(Normalize({ Port: 'x' }).Port, 3333);
  assert.throws(
    () => Manager.ValidateSettings('osc-trigger', { Message: 'Lights/Cue' }),
    /OSC Message Path must start with "\/"/
  );
});

test('an OSC action with a path that is not a path fails before sending', async () => {
  const Result = await Manager.Execute(
    { Type: 'osc-trigger', Settings: { Message: 'no-slash' } },
    CONTEXT
  );
  assert.deepEqual(Result, { Success: false, Error: 'OSC Message Path must start with "/"' });
});

// --- Play sound and the alerts tray -------------------------------------------

/** Collect what an action announces on the broadcast bus while `Fn` runs. */
async function announced(Event, Fn) {
  const Seen = [];
  const On = (...Args) => Seen.push(Args);
  Broadcast.on(Event, On);
  try {
    await Fn();
  } finally {
    Broadcast.off(Event, On);
  }
  return Seen;
}

test('the sound action asks for one of the three built-in sounds, and Notification otherwise', async () => {
  for (const [Given, Expected] of [
    ['Alert', 'Alert'],
    ['Warning', 'Warning'],
    ['Notification', 'Notification'],
    ['alert', 'Notification'],
    ['../../etc/passwd', 'Notification'],
    [undefined, 'Notification'],
    [5, 'Notification'],
  ]) {
    const Seen = await announced('PlaySound', async () => {
      assert.deepEqual(
        await Manager.Execute({ Type: 'play-sound', Settings: { Sound: Given } }, CONTEXT),
        { Success: true }
      );
    });
    assert.deepEqual(Seen, [[Expected]], String(Given));
  }
});

test('the sound action lists its three sounds as a select with a preview', () => {
  const Field = Manager.GetAll().find((A) => A.ID === 'play-sound').Settings[0];
  assert.equal(Field.Type, 'select');
  assert.deepEqual(
    Field.Options.map((O) => O.Value),
    ['Notification', 'Alert', 'Warning']
  );
  assert.equal(Field.Preview, 'sound');
});

test('the tray action shows the context’s description, under a custom title when there is one', async () => {
  const Plain = await announced('CreateShowTrakAlert', () =>
    Manager.Execute({ Type: 'showtrak-alert', Settings: {} }, CONTEXT)
  );
  assert.deepEqual(Plain, [
    [
      {
        Title: 'Stage Left is late',
        Message: '',
        Severity: 'warning',
        TriggerType: 'example-trigger',
        UUID: null,
      },
    ],
  ]);
  const Titled = await announced('CreateShowTrakAlert', () =>
    Manager.Execute({ Type: 'showtrak-alert', Settings: { Title: '  Hold the show  ' } }, CONTEXT)
  );
  assert.equal(Titled[0][0].Title, 'Hold the show');
  assert.equal(Titled[0][0].Message, 'Stage Left is late');
});

test('the tray action has a title and severity of its own when the context says nothing', async () => {
  const Seen = await announced('CreateShowTrakAlert', () =>
    Manager.Execute({ Type: 'showtrak-alert', Settings: {} }, {})
  );
  assert.deepEqual(Seen[0][0], {
    Title: 'ShowTrak Alert',
    Message: '',
    Severity: 'info',
    TriggerType: null,
    UUID: null,
  });
});

test('a custom tray title is cut to 120 characters', () => {
  const { Title } = Manager.NormalizeSettings('showtrak-alert', { Title: 'x'.repeat(500) });
  assert.equal(Title.length, 120);
  assert.deepEqual(Manager.NormalizeSettings('showtrak-alert', null), { Title: '' });
});
