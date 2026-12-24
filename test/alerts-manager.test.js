const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { installModuleMocks, matchesModule } = require('./helpers/main-mocks');
const { createLoggerStub } = require('./helpers/net-logger');
const { TempDatabase } = require('./helpers/temp-db');
const { flush } = require('./helpers/net-util');

// Exercises src/Modules/AlertsManager: the show's alert rules (create, change,
// delete, announced to the window as the full list) and running them when
// something a rule listens for happens.
//
// The trigger catalogue is empty for now, so no rule can be made with the app's
// own list; every test that needs a trigger passes its own through the
// factory's `Triggers` option. The database is the real one (a temporary file
// opened by the real DB module, so the schema is the app's); the actions are
// fakes that record what they were asked to do, because what each action does
// is in alert-actions.test.js. The broadcast bus is a real EventEmitter.

const logger = createLoggerStub();
const restore = installModuleMocks([{ match: matchesModule('/Logger'), value: logger.module }]);
test.after(() => restore());

const { CreateAlertsManager, DescribeContext } = require('../dist/Modules/AlertsManager');
const { TRIGGER_CATALOG } = require('../dist/Modules/AlertsManager/triggers');
const { CreateShowLock } = require('../dist/Modules/ShowLock');

const TRIGGERS = [
  { ID: 'late', Name: 'Someone is late', Description: 'A call was missed' },
  { ID: 'hold', Name: 'The show is held', Description: 'A hold was called' },
];

/** Actions that know three types, run only what the test lets them, and record every call. */
function fakeActions({ Results = {} } = {}) {
  const Executed = [];
  return {
    Executed,
    GetAll: () => [{ ID: 'ok', Name: 'Fine' }],
    Has: (ID) => ['ok', 'bad', 'strict'].includes(ID),
    ValidateSettings(ID, Settings) {
      if (ID === 'strict' && !(Settings && Settings.Needed)) throw new Error('Needed is required');
      return Settings;
    },
    async Execute(Action, Context) {
      Executed.push({ Action, Context });
      const Outcome = Results[Action.Type];
      if (typeof Outcome === 'function') return Outcome(Action, Context);
      return Outcome ?? { Success: true };
    },
  };
}

/** A manager over a fresh database, with a bus that records its announcements. */
async function setup(t, { Triggers = TRIGGERS, Actions = fakeActions(), Lock } = {}) {
  const Temp = TempDatabase();
  t.after(() => Temp.cleanup());
  const Bus = new EventEmitter();
  Bus.events = [];
  for (const Name of ['AlertRulesUpdated', 'AlertTriggered', 'AlertActionsEnabledUpdated']) {
    Bus.on(Name, (...Args) => Bus.events.push([Name, ...Args]));
  }
  const Manager = CreateAlertsManager({
    Db: Temp.Db,
    Broadcast: Bus,
    Lock: Lock ?? CreateShowLock(),
    Actions,
    ...(Triggers ? { Triggers } : {}),
  });
  return { Manager, Db: Temp.Db, Bus, Actions };
}

const rule = (More = {}) => ({
  Title: 'Late call',
  TriggerTypes: ['late'],
  Actions: [{ Type: 'ok', Title: '', Settings: {} }],
  ...More,
});

async function history(Db) {
  const [Err, Rows] = await Db.All('SELECT * FROM AlertHistory ORDER BY HistoryID');
  assert.equal(Err, null);
  return Rows;
}

// --- The catalogue ------------------------------------------------------------

test('the app ships with no triggers yet, so no rule can be made from its own list', async (t) => {
  assert.deepEqual(TRIGGER_CATALOG, []);
  const { Manager } = await setup(t, { Triggers: null });
  assert.deepEqual(Manager.GetTriggers(), []);
  assert.deepEqual(await Manager.Create(rule()), ['Unknown trigger: late', null]);
  assert.deepEqual(await Manager.GetAll(), []);
});

test('GetTriggers and GetActionTypes list what the factory was given, as copies', async (t) => {
  const { Manager } = await setup(t);
  assert.deepEqual(Manager.GetTriggers(), TRIGGERS);
  Manager.GetTriggers().pop();
  assert.equal(Manager.GetTriggers().length, 2);
  assert.deepEqual(Manager.GetActionTypes(), [{ ID: 'ok', Name: 'Fine' }]);
});

// --- Creating -----------------------------------------------------------------

test('a rule is saved, given an ID, announced with the whole list, and returned', async (t) => {
  const { Manager, Bus } = await setup(t);
  const Before = Date.now();
  const [Err, Created] = await Manager.Create(
    rule({
      TriggerConfig: { After: 5 },
      Actions: [{ Type: 'ok', Title: 'Tell FOH', Settings: { A: 1 } }],
    })
  );
  assert.equal(Err, null);
  assert.equal(Created.RuleID, 1);
  assert.equal(Created.Title, 'Late call');
  assert.deepEqual(Created.Scope, { Workspace: true, Groups: [], Clients: [] });
  assert.deepEqual(Created.TriggerTypes, ['late']);
  assert.deepEqual(Created.TriggerConfig, { After: 5 });
  assert.deepEqual(Created.Actions, [{ Type: 'ok', Title: 'Tell FOH', Settings: { A: 1 } }]);
  assert.equal(Created.Enabled, true);
  assert.ok(Created.Timestamp >= Before && Created.UpdatedAt >= Created.Timestamp);
  assert.deepEqual(Bus.events, [['AlertRulesUpdated', [Created]]]);
});

test('rules are listed newest first, and what was saved is what is read back', async (t) => {
  const { Manager } = await setup(t);
  await Manager.Create(rule({ Title: 'First' }));
  await Manager.Create(rule({ Title: 'Second', Enabled: false }));
  const All = await Manager.GetAll();
  assert.deepEqual(
    All.map((R) => [R.Title, R.Enabled]),
    [
      ['Second', false],
      ['First', true],
    ]
  );
  // A copy: the manager's own list is not changed from outside.
  All.length = 0;
  assert.equal((await Manager.GetAll()).length, 2);
});

test('a rule needs a title, a trigger the catalogue has, and actions that are known and valid', async (t) => {
  const { Manager, Bus } = await setup(t);
  assert.deepEqual(await Manager.Create(rule({ Title: '' })), ['A title is required', null]);
  assert.deepEqual(await Manager.Create(rule({ Title: undefined })), ['A title is required', null]);
  assert.deepEqual(await Manager.Create(rule({ TriggerTypes: [] })), [
    'Choose at least one trigger',
    null,
  ]);
  assert.deepEqual(await Manager.Create({ Title: 'No triggers' }), [
    'Choose at least one trigger',
    null,
  ]);
  assert.deepEqual(await Manager.Create(rule({ TriggerTypes: ['late', 'nope'] })), [
    'Unknown trigger: nope',
    null,
  ]);
  assert.deepEqual(
    await Manager.Create(rule({ Actions: [{ Type: 'teleport', Title: '', Settings: {} }] })),
    ['Unknown alert action: teleport', null]
  );
  assert.deepEqual(
    await Manager.Create(rule({ Actions: [{ Type: 'strict', Title: '', Settings: {} }] })),
    ['Needed is required', null]
  );
  assert.deepEqual(await Manager.GetAll(), []);
  assert.deepEqual(Bus.events, [], 'a refused rule was announced');
});

test('a rule may have no actions yet, and may listen for several triggers', async (t) => {
  const { Manager } = await setup(t);
  const [Err, Created] = await Manager.Create(
    rule({ TriggerTypes: ['late', 'hold'], Actions: [] })
  );
  assert.equal(Err, null);
  assert.deepEqual(Created.TriggerTypes, ['late', 'hold']);
  assert.deepEqual(Created.Actions, []);
});

// --- Changing and deleting ----------------------------------------------------

test('Update changes only what the patch has, and announces the list', async (t) => {
  const { Manager, Bus } = await setup(t);
  const [, Created] = await Manager.Create(rule({ TriggerConfig: { After: 5 } }));
  Bus.events.length = 0;
  const [Err, Updated] = await Manager.Update(Created.RuleID, { Enabled: false });
  assert.equal(Err, null);
  assert.equal(Updated.Enabled, false);
  assert.equal(Updated.Title, 'Late call');
  assert.deepEqual(Updated.TriggerTypes, ['late']);
  assert.deepEqual(Updated.TriggerConfig, { After: 5 });
  assert.deepEqual(Updated.Actions, Created.Actions);
  assert.equal(Updated.Timestamp, Created.Timestamp, 'the created time is kept');
  assert.deepEqual(Bus.events, [['AlertRulesUpdated', [Updated]]]);

  const [, Retitled] = await Manager.Update(Created.RuleID, {
    Title: 'Very late',
    TriggerTypes: ['hold'],
    Actions: [],
  });
  assert.deepEqual(
    [Retitled.Title, Retitled.TriggerTypes, Retitled.Actions],
    ['Very late', ['hold'], []]
  );
  assert.deepEqual(await Manager.GetAll(), [Retitled]);
});

test('Update refuses a rule that is not there, and a patch that would break the rule', async (t) => {
  const { Manager, Bus } = await setup(t);
  assert.deepEqual(await Manager.Update(9, { Enabled: true }), ['Alert rule not found', null]);
  const [, Created] = await Manager.Create(rule());
  Bus.events.length = 0;
  assert.deepEqual(await Manager.Update(Created.RuleID, { TriggerTypes: [] }), [
    'Choose at least one trigger',
    null,
  ]);
  assert.deepEqual(await Manager.Update(Created.RuleID, { TriggerTypes: ['nope'] }), [
    'Unknown trigger: nope',
    null,
  ]);
  assert.deepEqual(
    await Manager.Update(Created.RuleID, { Actions: [{ Type: 'teleport', Settings: {} }] }),
    ['Unknown alert action: teleport', null]
  );
  assert.deepEqual(await Manager.GetAll(), [Created], 'a refused change was kept');
  assert.deepEqual(Bus.events, []);
});

test('Delete removes the rule and announces the list; a missing one is refused', async (t) => {
  const { Manager, Bus } = await setup(t);
  const [, A] = await Manager.Create(rule({ Title: 'A' }));
  const [, B] = await Manager.Create(rule({ Title: 'B' }));
  Bus.events.length = 0;
  assert.deepEqual(await Manager.Delete(A.RuleID), [null, true]);
  assert.deepEqual(await Manager.GetAll(), [B]);
  assert.deepEqual(Bus.events, [['AlertRulesUpdated', [B]]]);
  assert.deepEqual(await Manager.Delete(A.RuleID), ['Alert rule not found', null]);
  assert.deepEqual(await Manager.Delete('x'), ['Alert rule not found', null]);
});

test('Create, Update and Delete take the show lock; reading and evaluating do not', async (t) => {
  const Taken = [];
  const Lock = {
    Exclusive: (Fn) => (Taken.push('lock'), Fn()),
    IsHeld: () => false,
  };
  const { Manager } = await setup(t, { Lock });
  const [, Created] = await Manager.Create(rule());
  await Manager.Update(Created.RuleID, { Enabled: false });
  await Manager.Delete(Created.RuleID);
  assert.equal(Taken.length, 3);
  Taken.length = 0;
  await Manager.GetAll();
  await Manager.Evaluate({ TriggerType: 'late' });
  Manager.SetActionsEnabled(false);
  assert.deepEqual(Taken, []);
});

// --- Reading rules that were saved by another version -------------------------

async function insertRaw(Db, Fields) {
  const Row = {
    Title: 'Raw',
    Scope: '{}',
    TriggerType: 'late',
    TriggerConfig: '{}',
    Actions: '[]',
    Enabled: 1,
    Timestamp: 1,
    UpdatedAt: 1,
    ...Fields,
  };
  const [Err] = await Db.Run(
    'INSERT INTO AlertRules (Title, Scope, TriggerType, TriggerConfig, Actions, Enabled, Timestamp, UpdatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [
      Row.Title,
      Row.Scope,
      Row.TriggerType,
      Row.TriggerConfig,
      Row.Actions,
      Row.Enabled,
      Row.Timestamp,
      Row.UpdatedAt,
    ]
  );
  assert.equal(Err, null);
}

test('a rule saved with one bare trigger ID (as 0.1 did) reads as a list of one', async (t) => {
  const { Manager, Db } = await setup(t);
  await insertRaw(Db, { TriggerType: 'late' });
  const [Rule] = await Manager.GetAll();
  assert.deepEqual(Rule.TriggerTypes, ['late']);
  assert.deepEqual(
    Rule.Scope,
    { Workspace: true, Groups: [], Clients: [] },
    'Flow rules cover the show'
  );
});

test('a list of trigger IDs is read once each, and an empty one as none', async (t) => {
  const { Manager, Db } = await setup(t);
  await insertRaw(Db, { Title: 'Dupes', TriggerType: '[" late ","late","hold",""]' });
  await insertRaw(Db, { Title: 'Empty', TriggerType: '' });
  await insertRaw(Db, { Title: 'Blank list', TriggerType: '[]' });
  const Rules = Object.fromEntries((await Manager.GetAll()).map((R) => [R.Title, R.TriggerTypes]));
  assert.deepEqual(Rules, { Dupes: ['late', 'hold'], Empty: [], 'Blank list': [] });
});

test('damaged JSON in a rule reads as nothing, not as an error, and other rules still load', async (t) => {
  const { Manager, Db } = await setup(t);
  await insertRaw(Db, { Title: 'Broken', TriggerConfig: '{not json', Actions: 'also not json' });
  await insertRaw(Db, { Title: 'Array config', TriggerConfig: '[1,2]' });
  await insertRaw(Db, {
    Title: '',
    Actions: '[null, 5, {"Type":"ok"}, {"Type":"ok","Settings":7}]',
  });
  const Rules = Object.fromEntries((await Manager.GetAll()).map((R) => [R.Title, R]));
  assert.deepEqual(Rules.Broken.TriggerConfig, {});
  assert.deepEqual(Rules.Broken.Actions, []);
  assert.deepEqual(Rules['Array config'].TriggerConfig, {});
  assert.equal(Rules.Alert.Title, 'Alert', 'an empty title reads as "Alert"');
  assert.deepEqual(Rules.Alert.Actions, [
    { Type: 'ok', Settings: {} },
    { Type: 'ok', Settings: {} },
  ]);
});

// --- Running rules ------------------------------------------------------------

test('a trigger runs every enabled rule that listens for it, and no other', async (t) => {
  const { Manager, Actions } = await setup(t);
  await Manager.Create(rule({ Title: 'Late', TriggerTypes: ['late'] }));
  await Manager.Create(rule({ Title: 'Either', TriggerTypes: ['hold', 'late'] }));
  await Manager.Create(rule({ Title: 'Hold only', TriggerTypes: ['hold'] }));
  await Manager.Create(rule({ Title: 'Off', TriggerTypes: ['late'], Enabled: false }));
  await Manager.Create(rule({ Title: 'No actions', TriggerTypes: ['late'], Actions: [] }));
  await Manager.Evaluate({ TriggerType: 'late', Description: 'Stage Left is late' });
  assert.equal(Actions.Executed.length, 2);
  assert.ok(Actions.Executed.every((E) => E.Context.TriggerType === 'late'));
});

test('an action is given the context with a description, and each action its own copy', async (t) => {
  const { Manager, Actions } = await setup(t);
  await Manager.Create(
    rule({
      Actions: [
        { Type: 'ok', Title: '', Settings: { N: 1 } },
        { Type: 'ok', Title: '', Settings: { N: 2 } },
      ],
    })
  );
  const Context = { TriggerType: 'late', EntityName: 'Stage Left' };
  await Manager.Evaluate(Context);
  assert.deepEqual(
    Actions.Executed.map((E) => E.Action.Settings.N),
    [1, 2]
  );
  const [A, B] = Actions.Executed.map((E) => E.Context);
  assert.equal(A.Description, 'Stage Left triggered late');
  assert.notEqual(A, B, 'the actions share one context object');
  assert.equal(Context.Description, undefined, 'the caller’s context was changed');
});

test('a rule that fires is announced and recorded with what each action did', async (t) => {
  const Actions = fakeActions({
    Results: { bad: { Success: false, Error: 'HTTP 500' } },
  });
  const { Manager, Bus, Db } = await setup(t, { Actions });
  const [, Created] = await Manager.Create(
    rule({
      Title: 'Two actions',
      Actions: [
        { Type: 'ok', Title: '', Settings: {} },
        { Type: 'bad', Title: '', Settings: {} },
      ],
    })
  );
  Bus.events.length = 0;
  const Before = Date.now();
  await Manager.Evaluate({ TriggerType: 'late', EntityType: 'thing', Description: 'Late!' });

  assert.equal(Bus.events.length, 1);
  const [Name, Event] = Bus.events[0];
  assert.equal(Name, 'AlertTriggered');
  assert.equal(Event.RuleID, Created.RuleID);
  assert.equal(Event.RuleTitle, 'Two actions');
  assert.equal(Event.TriggerType, 'late');
  assert.equal(Event.Context.Description, 'Late!');
  assert.deepEqual(Event.Results, [
    { Type: 'ok', Success: true, Error: null },
    { Type: 'bad', Success: false, Error: 'HTTP 500' },
  ]);
  assert.ok(Event.Timestamp >= Before);

  const [Row] = await history(Db);
  assert.equal(Row.RuleID, Created.RuleID);
  assert.equal(Row.TriggerType, 'late');
  assert.equal(Row.TriggerSource, 'thing');
  assert.deepEqual(JSON.parse(Row.Result), { Actions: Event.Results });
  assert.equal(JSON.parse(Row.Context).TriggerType, 'late');
});

test('history says "unknown" for a source the trigger did not name', async (t) => {
  const { Manager, Db } = await setup(t);
  await Manager.Create(rule());
  await Manager.Evaluate({ TriggerType: 'late' });
  const [Row] = await history(Db);
  assert.equal(Row.TriggerSource, 'unknown');
});

test('a trigger nobody listens for runs nothing and records nothing', async (t) => {
  const { Manager, Bus, Db, Actions } = await setup(t);
  await Manager.Create(rule());
  Bus.events.length = 0;
  await Manager.Evaluate({ TriggerType: 'hold' });
  await Manager.Evaluate({ TriggerType: '' });
  await Manager.Evaluate({});
  await Manager.Evaluate({ TriggerType: undefined });
  assert.equal(Actions.Executed.length, 0);
  assert.deepEqual(Bus.events, []);
  assert.deepEqual(await history(Db), []);
});

test('rules do not wait on one another: a slow action never holds back another rule', async (t) => {
  let Release;
  const Slow = new Promise((resolve) => (Release = resolve));
  const Actions = fakeActions({ Results: { strict: () => Slow } });
  const { Manager, Bus } = await setup(t, { Actions });
  await Manager.Create(
    rule({ Title: 'Slow', Actions: [{ Type: 'strict', Title: '', Settings: { Needed: 1 } }] })
  );
  await Manager.Create(rule({ Title: 'Quick' }));
  Bus.events.length = 0;
  const Running = Manager.Evaluate({ TriggerType: 'late' });
  await flush(20);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(
    Bus.events.map((E) => E[1].RuleTitle),
    ['Quick']
  );
  Release({ Success: true });
  await Running;
  assert.deepEqual(Bus.events.map((E) => E[1].RuleTitle).sort(), ['Quick', 'Slow']);
});

test('a failed action is recorded and announced, and does not stop the rule', async (t) => {
  const Actions = fakeActions({ Results: { bad: { Success: false } } });
  const { Manager, Bus } = await setup(t, { Actions });
  await Manager.Create(rule({ Actions: [{ Type: 'bad', Title: '', Settings: {} }] }));
  Bus.events.length = 0;
  await Manager.Evaluate({ TriggerType: 'late' });
  assert.deepEqual(Bus.events[0][1].Results, [{ Type: 'bad', Success: false, Error: null }]);
});

// --- The actions switch -------------------------------------------------------

test('with alert actions switched off, a trigger runs nothing', async (t) => {
  const { Manager, Bus, Actions } = await setup(t);
  await Manager.Create(rule());
  assert.equal(Manager.GetActionsEnabled(), true);
  assert.equal(Manager.SetActionsEnabled(false), false);
  assert.equal(Manager.GetActionsEnabled(), false);
  Bus.events.length = 0;
  await Manager.Evaluate({ TriggerType: 'late' });
  assert.equal(Actions.Executed.length, 0);
  assert.deepEqual(
    Bus.events.filter((E) => E[0] === 'AlertTriggered'),
    []
  );
  Manager.SetActionsEnabled(true);
  await Manager.Evaluate({ TriggerType: 'late' });
  assert.equal(Actions.Executed.length, 1);
});

test('the switch is announced only when it changes, and is not kept in the show', async (t) => {
  const { Manager, Bus } = await setup(t);
  Manager.SetActionsEnabled(true);
  assert.deepEqual(Bus.events, []);
  Manager.SetActionsEnabled(false);
  Manager.SetActionsEnabled(false);
  Manager.SetActionsEnabled(true);
  assert.deepEqual(Bus.events, [
    ['AlertActionsEnabledUpdated', false],
    ['AlertActionsEnabledUpdated', true],
  ]);
  Manager.SetActionsEnabled(false);
  // A manager over the same database, as after a restart: enabled again.
  const { Manager: Next } = await setup(t);
  assert.equal(Next.GetActionsEnabled(), true);
});

// --- Reload -------------------------------------------------------------------

test('Reload reads the rules again, as after another show is opened, and announces them', async (t) => {
  const { Manager, Db, Bus } = await setup(t);
  await Manager.Create(rule({ Title: 'Before' }));
  const [Err] = await Db.Run('DELETE FROM AlertRules');
  assert.equal(Err, null);
  assert.equal((await Manager.GetAll()).length, 1, 'the manager reads the database once');
  await insertRaw(Db, { Title: 'From the new show' });
  Bus.events.length = 0;
  await Manager.Reload();
  assert.deepEqual(
    (await Manager.GetAll()).map((R) => R.Title),
    ['From the new show']
  );
  assert.equal(Bus.events.length, 1);
  assert.equal(Bus.events[0][0], 'AlertRulesUpdated');
  assert.deepEqual(
    Bus.events[0][1].map((R) => R.Title),
    ['From the new show']
  );
});

test('Init loads the rules before the first request for them', async (t) => {
  const { Manager, Db } = await setup(t);
  await insertRaw(Db, { Title: 'Waiting' });
  await Manager.Init();
  // Removed underneath: the loaded copy is what is served.
  await Db.Run('DELETE FROM AlertRules');
  assert.deepEqual(
    (await Manager.GetAll()).map((R) => R.Title),
    ['Waiting']
  );
});

// --- DescribeContext ----------------------------------------------------------

test('an alert is described by what the trigger said, then by the entity, then plainly', () => {
  assert.equal(DescribeContext({ Description: '  Doors are late  ' }), 'Doors are late');
  assert.equal(
    DescribeContext({ Description: '   ', EntityName: 'Doors', TriggerType: 'late' }),
    'Doors triggered late'
  );
  assert.equal(DescribeContext({ EntityName: 'Doors' }), 'Doors triggered an alert');
  assert.equal(
    DescribeContext({ Description: 5, EntityName: 'Doors', TriggerType: 'late' }),
    'Doors triggered late'
  );
  assert.equal(DescribeContext({}), 'Alert triggered');
  assert.equal(DescribeContext({ TriggerType: 'late' }), 'Alert triggered');
});
