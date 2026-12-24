const test = require('node:test');
const assert = require('node:assert/strict');
const { injectedMarkup, startTags } = require('./helpers/ui-source');

// Covers src/UI/js/app/lib/alert-summary.ts: what an alert rule says in words
// (the line under each rule in the Alert Rules list) and the settings fields
// an action is edited with. The summary is built from the trigger and action
// catalogues of this version, so a rule saved by a version with more of them
// must read sensibly (an unknown trigger is left out, an unknown action is
// "run <its name>") rather than throw. The fields are built from a catalogue's
// labels, defaults and options and from the saved settings, which come from a
// show file, so everything printed into an attribute is escaped.
//
// Pure functions, loaded from dist-test/.
const {
  ActionFieldsHtml,
  DescribeRule,
  JoinWords,
  KnownTriggers,
} = require('../dist-test/UI/js/app/lib/alert-summary.js');

const HOSTILE = '<img src=x onerror=alert(1)>';
const QUOTES = '"onmouseover="x';

const TRIGGERS = [
  { ID: 'scene-finished', Name: 'Scene Finished', Summary: 'finishes', Category: 'Scenes' },
  { ID: 'group-loaded', Name: 'Group Loaded', Summary: 'is loaded', Category: 'Groups' },
  { ID: 'group-flagged', Name: 'Group Flagged', Summary: 'is flagged', Category: 'Groups' },
];
const ACTION_TYPES = [
  { ID: 'play-sound', Name: 'Play Sound', Description: '', Settings: [] },
  { ID: 'custom-thing', Name: 'Custom Thing', Description: '', Settings: [] },
];
const Rule = (TriggerTypes, ...ActionTypeIDs) => ({
  TriggerTypes,
  Actions: ActionTypeIDs.map((Type) => ({ Type, Settings: {} })),
});

// --- JoinWords ----------------------------------------------------------------------

test('words are joined the way a person would say them', () => {
  assert.equal(JoinWords([]), '');
  assert.equal(JoinWords(['a']), 'a');
  assert.equal(JoinWords(['a', 'b']), 'a and b');
  assert.equal(JoinWords(['a', 'b', 'c']), 'a, b and c');
  assert.equal(JoinWords(['a', 'b', 'c'], 'or'), 'a, b or c');
  assert.equal(JoinWords(['a', 'b'], 'or'), 'a or b');
});

// --- KnownTriggers ------------------------------------------------------------------

test('only the triggers this version has are kept, once each, in the order given', () => {
  assert.deepEqual(
    KnownTriggers(['group-loaded', 'from-the-future', 'scene-finished', 'group-loaded'], TRIGGERS),
    ['group-loaded', 'scene-finished']
  );
  assert.deepEqual(KnownTriggers([], TRIGGERS), []);
  assert.deepEqual(KnownTriggers(['scene-finished'], []), []);
});

// --- DescribeRule -------------------------------------------------------------------

test('a rule reads "triggers: what it does."', () => {
  assert.equal(
    DescribeRule(Rule(['scene-finished'], 'play-sound'), TRIGGERS, ACTION_TYPES),
    'Scene Finished: play an alert sound.'
  );
});

test('several triggers read as "or" and several actions as "and"', () => {
  assert.equal(
    DescribeRule(
      Rule(['scene-finished', 'group-loaded', 'group-flagged'], 'play-sound', 'osc-trigger'),
      TRIGGERS,
      ACTION_TYPES
    ),
    'Scene Finished, Group Loaded or Group Flagged: play an alert sound and send an OSC message.'
  );
});

test('actions of one type are counted, in the plural', () => {
  assert.equal(
    DescribeRule(
      Rule(['scene-finished'], 'osc-trigger', 'osc-trigger', 'osc-trigger'),
      TRIGGERS,
      []
    ),
    'Scene Finished: send 3 OSC messages.'
  );
  assert.equal(
    DescribeRule(
      Rule(
        ['scene-finished'],
        'discord-webhook',
        'slack-webhook',
        'teams-webhook',
        'telegram-bot',
        'http-api',
        'showtrak-alert'
      ),
      TRIGGERS,
      []
    ),
    'Scene Finished: send a message on Discord, send a message on Slack, send a message on Teams, send a message on Telegram, send an HTTP request and create a ShowTrak alert.'
  );
});

test('an action type this version lacks is "run" and its name, or its ID when it has none', () => {
  assert.equal(
    DescribeRule(Rule(['scene-finished'], 'custom-thing'), TRIGGERS, ACTION_TYPES),
    'Scene Finished: run Custom Thing.'
  );
  assert.equal(
    DescribeRule(Rule(['scene-finished'], 'custom-thing', 'custom-thing'), TRIGGERS, ACTION_TYPES),
    'Scene Finished: run 2 Custom Thing actions.'
  );
  assert.equal(
    DescribeRule(Rule(['scene-finished'], 'mystery'), TRIGGERS, ACTION_TYPES),
    'Scene Finished: run mystery.'
  );
});

test('a rule with no trigger it knows, or no actions, still reads as a sentence', () => {
  assert.equal(
    DescribeRule(Rule([], 'play-sound'), TRIGGERS, []),
    'No trigger: play an alert sound.'
  );
  assert.equal(
    DescribeRule(Rule(['from-the-future'], 'play-sound'), TRIGGERS, []),
    'No trigger: play an alert sound.'
  );
  assert.equal(DescribeRule(Rule(['scene-finished']), TRIGGERS, []), 'Scene Finished: no actions.');
  assert.equal(DescribeRule(Rule([]), [], []), 'No trigger: no actions.');
});

test('an action type named like something on Object.prototype is still an unknown type', () => {
  assert.equal(
    DescribeRule(Rule(['scene-finished'], 'constructor'), TRIGGERS, []),
    'Scene Finished: run constructor.'
  );
});

// --- ActionFieldsHtml ----------------------------------------------------------------

const Type = (...Settings) => ({ ID: 't', Name: 'T', Description: '', Settings });

test('an action type this version lacks, or one with no settings, says so', () => {
  assert.match(ActionFieldsHtml(undefined, {}), /Unknown action type\./);
  assert.match(ActionFieldsHtml(Type(), {}), /This action has no settings\./);
});

test('a text field is filled from the saved value, or the default when nothing is saved', () => {
  const Field = { Key: 'Path', Label: 'OSC Path', Type: 'string', Default: '/go' };
  const Saved = ActionFieldsHtml(Type(Field), { Path: '/cue/1' });
  assert.match(
    Saved,
    /<input type="text" class="form-control" id="ALERT_ACTION_FIELD_0" data-key="Path" data-type="string" value="\/cue\/1"/
  );
  assert.match(Saved, /<label for="ALERT_ACTION_FIELD_0">OSC Path<\/label>/);
  assert.match(ActionFieldsHtml(Type(Field), {}), /value="\/go"/);
  // Saved nothing is not "unset": the empty text stays empty.
  assert.match(ActionFieldsHtml(Type(Field), { Path: '' }), /value=""/);
});

test('a missing value and no default print as an empty field, never "undefined" or "null"', () => {
  const Html = ActionFieldsHtml(
    Type(
      { Key: 'A', Label: 'A', Type: 'string' },
      { Key: 'B', Label: 'B', Type: 'string', Default: null }
    ),
    {
      B: null,
    }
  );
  assert.doesNotMatch(Html, /undefined|null/);
});

test('a setting named like something on Object.prototype uses its default', () => {
  const Html = ActionFieldsHtml(
    Type({ Key: 'toString', Label: 'X', Type: 'string', Default: 'safe' }),
    {}
  );
  assert.match(Html, /value="safe"/);
});

test('a number field has its limits, only when they are numbers', () => {
  const Html = ActionFieldsHtml(
    Type({ Key: 'Port', Label: 'Port', Type: 'number', Default: 53000, Min: 1, Max: 65535 }),
    {}
  );
  assert.match(Html, /type="number"[^>]*data-type="number" value="53000" min="1" max="65535"/);
  const Unlimited = ActionFieldsHtml(
    Type({ Key: 'N', Label: 'N', Type: 'number', Min: '1', Max: null }),
    { N: 0 }
  );
  assert.match(Unlimited, /value="0"/);
  assert.doesNotMatch(Unlimited, /min=|max=/);
});

test('a text field has no limits even if its catalogue gives some', () => {
  assert.doesNotMatch(
    ActionFieldsHtml(Type({ Key: 'A', Label: 'A', Type: 'string', Min: 1, Max: 5 }), {}),
    /min=|max=/
  );
});

test('a switch is checked when its value is on', () => {
  const Field = { Key: 'Loud', Label: 'Loud', Type: 'boolean', Default: false };
  assert.match(
    ActionFieldsHtml(Type(Field), { Loud: true }),
    /type="checkbox"[^>]*data-type="boolean" checked/
  );
  assert.doesNotMatch(ActionFieldsHtml(Type(Field), {}), / checked/);
  assert.match(ActionFieldsHtml(Type({ ...Field, Default: true }), {}), / checked/);
  assert.match(
    ActionFieldsHtml(Type(Field), { Loud: true }),
    /<label class="form-check-label mb-0 ms-2" for="ALERT_ACTION_FIELD_0">Loud<\/label>/
  );
});

test('a drop-down lists its options, from plain values or value and label, with the saved one chosen', () => {
  const Plain = ActionFieldsHtml(
    Type({ Key: 'Sound', Label: 'Sound', Type: 'select', Options: ['Notification', 'Alert'] }),
    { Sound: 'Alert' }
  );
  assert.match(
    Plain,
    /<option value="Notification">Notification<\/option><option value="Alert" selected>Alert<\/option>/
  );
  const Labelled = ActionFieldsHtml(
    Type({
      Key: 'Level',
      Label: 'Level',
      Type: 'select',
      Options: [{ Value: 'warn', Label: 'Warning' }, { Value: 'err' }],
      Default: 'warn',
    }),
    {}
  );
  assert.match(
    Labelled,
    /<option value="warn" selected>Warning<\/option><option value="err">err<\/option>/
  );
  // A number saved against text options still finds its option.
  assert.match(
    ActionFieldsHtml(Type({ Key: 'N', Label: 'N', Type: 'select', Options: [1, 2] }), { N: 2 }),
    /<option value="2" selected>2<\/option>/
  );
});

test('a drop-down with no options is still a drop-down', () => {
  assert.match(
    ActionFieldsHtml(Type({ Key: 'S', Label: 'S', Type: 'select' }), {}),
    /<select [^>]*data-type="select"><\/select>/
  );
});

test('a sound drop-down gets a preview button; other drop-downs do not', () => {
  const Sound = ActionFieldsHtml(
    Type({ Key: 'S', Label: 'S', Type: 'select', Options: ['a'], Preview: 'sound' }),
    {}
  );
  assert.match(
    Sound,
    /<button type="button" class="btn bg-ghost text-white" data-sound-preview title="Preview sound">/
  );
  assert.doesNotMatch(
    ActionFieldsHtml(Type({ Key: 'S', Label: 'S', Type: 'select', Options: ['a'] }), {}),
    /data-sound-preview/
  );
});

test('a hidden field is carried along without being shown', () => {
  const Html = ActionFieldsHtml(
    Type({ Key: 'Secret', Label: 'Secret', Type: 'string', Hidden: true, Default: 'kept' }),
    {}
  );
  assert.match(
    Html,
    /^<input type="hidden" id="ALERT_ACTION_FIELD_0" data-key="Secret" data-type="string" value="kept" \/>$/
  );
});

test('each field has its own ID, in order', () => {
  const Html = ActionFieldsHtml(
    Type(
      { Key: 'A', Label: 'A', Type: 'string' },
      { Key: 'B', Label: 'B', Type: 'boolean' },
      { Key: 'C', Label: 'C', Type: 'select' }
    ),
    {}
  );
  const Ids = startTags(Html)
    .map((Tag) => Tag.Attrs.id)
    .filter(Boolean);
  assert.deepEqual(Ids, ['ALERT_ACTION_FIELD_0', 'ALERT_ACTION_FIELD_1', 'ALERT_ACTION_FIELD_2']);
});

test('a label with no text falls back to its key', () => {
  assert.match(
    ActionFieldsHtml(Type({ Key: 'Host', Label: '', Type: 'string' }), {}),
    /<label for="ALERT_ACTION_FIELD_0">Host<\/label>/
  );
});

test('a label, key, option or saved value with markup in it is escaped in every kind of field', () => {
  for (const Bad of [HOSTILE, QUOTES]) {
    const Fields = ['string', 'number', 'boolean', 'select'].map((Kind, Index) => ({
      Key: Bad + Index,
      Label: Bad,
      Type: Kind,
      Default: Bad,
      Options: [Bad, { Value: Bad, Label: Bad }],
      Preview: 'sound',
    }));
    const Hidden = { Key: Bad, Label: Bad, Type: Bad, Hidden: true };
    const Saved = Object.fromEntries(Fields.map((F) => [F.Key, Bad]));
    const Html = ActionFieldsHtml(Type(...Fields, Hidden), Saved);
    assert.deepEqual(injectedMarkup(Html), [], Bad);
    assert.doesNotMatch(Html, /<img|"onmouseover/);
  }
});
