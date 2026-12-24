const test = require('node:test');
const assert = require('node:assert/strict');
const { recordingManager } = require('./helpers/main-mocks');

// Exercises src/Modules/OSC/routes.ts: the OSC address space and what each
// address does.
//
// Show files in QLab, Companion and friends hard-code these addresses, so the
// list is pinned here: renaming or dropping one silently breaks every show
// that uses it, and nobody finds out until the cue fires. They are the
// addresses ShowTrak Flow 0.1 had. The handlers are driven with a recording
// OscRouteContext, so each test sees exactly which quit an address turns into
// and what the operator is told. MatchRoute is also driven with routes of its
// own, because its parameter rules (a ":param" segment, a trailing one sent as
// an argument) must hold for every route added later.

const { ROUTES, MatchRoute } = require('../dist/Modules/OSC/routes');

/** A recording OscRouteContext. */
function fakeContext(returns = {}) {
  return recordingManager({ Quit: () => undefined, ...returns });
}

/** Match an address and run its handler, as the OSC server does. */
async function dispatch(Address, Args = [], Context = fakeContext()) {
  const Match = MatchRoute(Address, Args);
  assert.ok(Match, `no route matched ${Address}`);
  return Match.Route.Handler(Match.Params, Context);
}

const Ok = (Message) => ({ Ok: true, Message });

// --- The address list --------------------------------------------------------

// [address sent, route it must reach, params it must carry]
const ADDRESSES = [
  ['/API/Shutdown', '/API/Shutdown', {}],
  ['/API/Shutdown/Force', '/API/Shutdown/Force', {}],
];

test('every OSC address still reaches the route it always did', () => {
  for (const [Address, Path, Params] of ADDRESSES) {
    const Match = MatchRoute(Address);
    assert.ok(Match, `${Address} no longer matches any route`);
    assert.equal(Match.Route.Path, Path, `${Address} reached the wrong route`);
    assert.deepEqual(Match.Params, Params, `${Address} carried the wrong parameters`);
  }
});

test('the route paths are exactly the ones show files use, as written', () => {
  assert.deepEqual(
    ROUTES.map((R) => R.Path),
    ADDRESSES.map((A) => A[1])
  );
});

test('route paths are unique and every route has a title for the OSC Reference', () => {
  const Paths = ROUTES.map((R) => R.Path);
  assert.equal(new Set(Paths).size, Paths.length, 'a path is declared twice');
  for (const Route of ROUTES) {
    assert.match(Route.Path, /^\/[A-Za-z]/, `${Route.Path} is not an absolute address`);
    assert.equal(typeof Route.Title, 'string');
    assert.ok(Route.Title.length > 0, `${Route.Path} has no title`);
    assert.equal(typeof Route.Handler, 'function');
  }
});

test('the old ShowTrak/ addresses are gone: Flow has no timers to drive', () => {
  for (const Address of ['/ShowTrak/Shutdown', '/ShowTrak/Timer/4/Start', '/ShowTrak/All/Start']) {
    assert.equal(MatchRoute(Address), null, `${Address} still matches`);
  }
});

// --- MatchRoute --------------------------------------------------------------

/** Routes of our own, to test the matching rules apart from Flow's list. */
const NOOP = async () => Ok('noop');
const CUSTOM = [
  { Path: '/Test/Ping', Title: 'Ping', Handler: NOOP },
  { Path: '/Test/Item/:ID/Go', Title: 'Go', Handler: NOOP },
  { Path: '/Test/Name/:Name', Title: 'Name', Handler: NOOP },
];

test('a literal address matches with no parameters', () => {
  const Match = MatchRoute('/API/Shutdown');
  assert.equal(Match.Route, ROUTES[0]);
  assert.deepEqual(Match.Params, {});
});

test('a :param segment captures whatever was sent there, as a string', () => {
  const Match = MatchRoute('/Test/Item/12/Go', [], CUSTOM);
  assert.equal(Match.Route.Path, '/Test/Item/:ID/Go');
  assert.deepEqual(Match.Params, { ID: '12' });
});

test('the trailing parameter can be sent as the first OSC argument instead', () => {
  // The only way to send a value with a space or slash in it.
  const Match = MatchRoute('/Test/Name', ['Walk In / Doors'], CUSTOM);
  assert.equal(Match.Route.Path, '/Test/Name/:Name');
  assert.deepEqual(Match.Params, { Name: 'Walk In / Doors' });
  assert.deepEqual(MatchRoute('/Test/Name', [42], CUSTOM).Params, { Name: '42' });
});

test('only the first argument is used, and a parameter in the path wins over it', () => {
  assert.deepEqual(MatchRoute('/Test/Name', ['A', 'B'], CUSTOM).Params, { Name: 'A' });
  assert.deepEqual(MatchRoute('/Test/Name/Path', ['Arg'], CUSTOM).Params, { Name: 'Path' });
});

test('a trailing parameter missing from both the path and the arguments does not match', () => {
  assert.equal(MatchRoute('/Test/Name', [], CUSTOM), null);
  assert.equal(MatchRoute('/Test/Name', undefined, CUSTOM), null);
});

test('only a trailing parameter can come from an argument', () => {
  // The ID sits mid-path, so no argument can stand in for it.
  assert.equal(MatchRoute('/Test/Item', ['12'], CUSTOM), null);
  assert.equal(MatchRoute('/Test/Item/Go', ['12'], CUSTOM), null);
});

test('an address with the wrong number of segments does not match', () => {
  assert.equal(MatchRoute('/API'), null);
  assert.equal(MatchRoute('/API/Shutdown/Force/Now'), null);
  assert.equal(MatchRoute('/Test/Ping/Extra', [], CUSTOM), null);
  assert.equal(MatchRoute('/Test', [], CUSTOM), null);
});

test('an unknown address does not match', () => {
  assert.equal(MatchRoute('/API/Reboot'), null);
  assert.equal(MatchRoute('/Other/Shutdown'), null);
});

test('addresses are case-sensitive, as in 0.1', () => {
  assert.equal(MatchRoute('/api/shutdown'), null);
  assert.equal(MatchRoute('/API/shutdown'), null);
  assert.equal(MatchRoute('/API/Shutdown/force'), null);
});

test('an empty or missing address matches nothing and never throws', () => {
  for (const Address of ['', '/', undefined, null]) {
    assert.equal(MatchRoute(Address), null, JSON.stringify(Address));
  }
});

test('repeated and trailing slashes are ignored', () => {
  assert.equal(MatchRoute('//API//Shutdown/').Route.Path, '/API/Shutdown');
  assert.equal(MatchRoute('API/Shutdown/Force').Route.Path, '/API/Shutdown/Force');
});

test('MatchRoute searches the route list it is given, first match first', () => {
  const First = { Path: '/Dup/:Name', Title: 'First', Handler: NOOP };
  const Second = { Path: '/Dup/Literal', Title: 'Second', Handler: NOOP };
  assert.equal(MatchRoute('/Dup/Literal', [], [First, Second]).Route, First);
  assert.equal(MatchRoute('/Dup/Literal', [], [Second, First]).Route, Second);
  assert.equal(MatchRoute('/API/Shutdown', [], []), null);
  assert.equal(MatchRoute('/Test/Ping', [], CUSTOM).Route, CUSTOM[0]);
});

// --- /API/Shutdown -----------------------------------------------------------

test('Shutdown asks the app to quit, unconfirmed, and reports it', async () => {
  // Unconfirmed: with Stop Accidental Shutdowns on, whoever is at the machine is
  // asked first.
  const Context = fakeContext();
  assert.deepEqual(await dispatch('/API/Shutdown', [], Context), Ok('Shutdown requested'));
  assert.deepEqual(
    Context.__callsTo('Quit').map((C) => C.args),
    [[false]]
  );
});

test('Shutdown/Force asks the app to quit without asking, and reports it', async () => {
  const Context = fakeContext();
  assert.deepEqual(await dispatch('/API/Shutdown/Force', [], Context), Ok('Shutting down'));
  assert.deepEqual(
    Context.__callsTo('Quit').map((C) => C.args),
    [[true]]
  );
});

test('arguments sent to a route without parameters are ignored', async () => {
  const Context = fakeContext();
  assert.deepEqual(await dispatch('/API/Shutdown', ['now', 1], Context), Ok('Shutdown requested'));
  assert.deepEqual(Context.__callsTo('Quit').length, 1);
});

test('the two shutdown routes are told apart by their addresses, not by an argument', async () => {
  // A sender that adds an argument cannot turn a polite request into a forced one.
  const Context = fakeContext();
  await dispatch('/API/Shutdown', [true], Context);
  assert.deepEqual(Context.__callsTo('Quit')[0].args, [false]);
});
