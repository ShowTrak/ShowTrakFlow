const test = require('node:test');
const assert = require('node:assert/strict');

// Exercises src/main/registrars/show-payloads.ts: what the renderer may send
// about the show (the IDs, and the fields of a group, flow, scene, flag, remote
// user, show colour, chat room, and alert rule).
//
// This is the only check between the page and the show's data. A payload
// arrives as `unknown`, so each rule must refuse what is wrong (with a message
// the operator can read, thrown as a ValidationError the registrar turns into
// `[message, null]`), clean what is right (trimmed text, upper-case colours, a
// whole number of seconds), and drop every field it does not know, so nothing
// the page adds reaches a manager. A patch carries only the fields to change,
// so only those present are checked, and a missing one stays missing.
// main-registrars.test.js drives the same functions through their channels.

const P = require('../dist/main/registrars/show-payloads');
const { ValidationError } = require('../dist/main/registrars/validate');
const { DEFAULT_FLAG_COLOUR } = require('../dist/common/show');

/** Assert `Fn` throws a ValidationError with exactly `Message`. */
function refuses(Fn, Message) {
  assert.throws(Fn, (Err) => {
    assert.ok(Err instanceof ValidationError, `${Err} is not a ValidationError`);
    assert.equal(Err.message, Message);
    return true;
  });
}

const NOT_OBJECTS = [undefined, null, 'x', 5, true, [], [{}]];

// --- IDs ----------------------------------------------------------------------

test('ItemID takes a positive whole number, as a number, and names what it was asked for', () => {
  assert.equal(P.ItemID(1, 'Flow ID'), 1);
  assert.equal(P.ItemID(2 ** 31, 'Flow ID'), 2 ** 31);
  for (const Bad of [
    0,
    -1,
    1.5,
    NaN,
    Infinity,
    '1',
    ' 1',
    '',
    null,
    undefined,
    [1],
    {},
    true,
    10n,
  ]) {
    refuses(() => P.ItemID(Bad, 'Scene ID'), 'Scene ID must be a positive integer');
  }
});

test('ItemIDs takes a list of IDs, up to 10,000, and says which entry is wrong', () => {
  assert.deepEqual(P.ItemIDs([], 'Flow IDs'), []);
  assert.deepEqual(
    P.ItemIDs([3, 1, 3], 'Flow IDs'),
    [3, 1, 3],
    'a repeat is the manager’s to refuse'
  );
  for (const Bad of [undefined, null, '1,2', 5, {}, { length: 2 }]) {
    refuses(() => P.ItemIDs(Bad, 'Flow IDs'), 'Flow IDs must be a list');
  }
  refuses(() => P.ItemIDs([1, 0], 'Flow IDs'), 'Flow IDs entry must be a positive integer');
  refuses(() => P.ItemIDs([1, '2'], 'Flow IDs'), 'Flow IDs entry must be a positive integer');
  assert.equal(P.ItemIDs(new Array(10_000).fill(1), 'IDs').length, 10_000);
  refuses(() => P.ItemIDs(new Array(10_001).fill(1), 'IDs'), 'IDs is too long');
});

// --- A patch in general -------------------------------------------------------

test('every patch must be an object, and an array is not one', () => {
  const Patches = [
    [P.FlowPatch, 'Flow'],
    [P.GroupPatch, 'Group'],
    [P.ScenePatch, 'Scene'],
    [P.FlagPatch, 'Flag'],
    [P.RemoteUserPatch, 'Remote user'],
    [P.ShowColourPatch, 'Show colour'],
    [P.ChatRoomPatch, 'Chat room'],
    [P.AlertRulePatch, 'Alert rule'],
  ];
  for (const [Fn, Name] of Patches) {
    for (const Bad of NOT_OBJECTS) refuses(() => Fn(Bad), `${Name} must be an object`);
    assert.deepEqual(Fn({}), {}, `${Name}: an empty patch is an empty patch`);
    assert.deepEqual(Fn({ Unknown: 1 }), {}, `${Name}: unknown fields`);
  }
});

test('a field that is present as undefined is treated as absent', () => {
  assert.deepEqual(P.FlowPatch({ Label: undefined }), {});
});

// --- Flows --------------------------------------------------------------------

test('a flow name is trimmed text of 1 to 200 characters', () => {
  assert.deepEqual(P.FlowPatch({ Label: '  Act One ' }), { Label: 'Act One' });
  assert.deepEqual(P.FlowPatch({ Label: 'x'.repeat(200) }), { Label: 'x'.repeat(200) });
  refuses(
    () => P.FlowPatch({ Label: 'x'.repeat(201) }),
    'Flow name must be at most 200 characters'
  );
  for (const Blank of ['', '   ', '\n\t']) {
    refuses(() => P.FlowPatch({ Label: Blank }), 'Flow name is required');
  }
  for (const NotText of [null, 5, true, [], {}]) {
    refuses(() => P.FlowPatch({ Label: NotText }), 'Flow name must be text');
  }
});

// --- Groups -------------------------------------------------------------------

test('a group ID is letters, numbers, dashes and underscores, or left to be chosen', () => {
  assert.deepEqual(P.GroupPatch({ GroupID: ' A-1_b ' }), { GroupID: 'A-1_b' });
  for (const Empty of [null, '']) {
    assert.deepEqual(
      P.GroupPatch({ GroupID: Empty }),
      {},
      `${JSON.stringify(Empty)} gets the next free ID`
    );
  }
  for (const Bad of ['a b', 'a/b', '../x', 'é', 'a.b']) {
    refuses(
      () => P.GroupPatch({ GroupID: Bad }),
      'Group ID can only have letters, numbers, dashes and underscores'
    );
  }
  refuses(
    () => P.GroupPatch({ GroupID: 'x'.repeat(65) }),
    'Group ID must be at most 64 characters'
  );
  refuses(() => P.GroupPatch({ GroupID: 5 }), 'Group ID must be text');
  assert.equal('GroupID' in P.GroupPatch({ GroupID: null, Label: 'x' }), false);
});

test('a group label is trimmed text of up to 200 characters', () => {
  assert.deepEqual(P.GroupPatch({ Label: ' Doors ' }), { Label: 'Doors' });
  refuses(() => P.GroupPatch({ Label: ' ' }), 'Group label is required');
  refuses(
    () => P.GroupPatch({ Label: 'x'.repeat(201) }),
    'Group label must be at most 200 characters'
  );
});

test('a group time is HH:MM on a 24-hour clock, or none', () => {
  for (const Good of ['00:00', '09:05', '19:30', '23:59']) {
    assert.deepEqual(P.GroupPatch({ Time: Good }), { Time: Good });
  }
  assert.deepEqual(P.GroupPatch({ Time: ' 19:30 ' }), { Time: '19:30' });
  for (const None of [null, '']) assert.deepEqual(P.GroupPatch({ Time: None }), { Time: null });
  for (const Bad of [
    '24:00',
    '7:30',
    '19:60',
    '19:3',
    '1930',
    '19.30',
    '19:30:00',
    'noon',
    1930,
    {},
  ]) {
    refuses(() => P.GroupPatch({ Time: Bad }), 'Group time must be in HH:MM format');
  }
});

test('a colour is six hex digits, with or without #, and is stored as #UPPER', () => {
  assert.deepEqual(P.GroupPatch({ Colour: 'ff8800' }), { Colour: '#FF8800' });
  assert.deepEqual(P.GroupPatch({ Colour: '#aBcDeF' }), { Colour: '#ABCDEF' });
  assert.deepEqual(P.GroupPatch({ Colour: ' #123456 ' }), { Colour: '#123456' });
  for (const None of [null, '']) assert.deepEqual(P.GroupPatch({ Colour: None }), { Colour: null });
  for (const Bad of ['#fff', 'fffffff', 'gggggg', '##112233', 'red', 'rgb(1,2,3)', 123456, {}]) {
    refuses(() => P.GroupPatch({ Colour: Bad }), 'Group colour must be a 6-digit hex colour');
  }
  // A scene's, a flag's and the rest take the same rule under their own names.
  refuses(() => P.ScenePatch({ Colour: '' }), 'Scene colour must be a 6-digit hex colour');
  refuses(() => P.FlagPatch({ Colour: null }), 'Flag colour must be a 6-digit hex colour');
});

test('group notes are trimmed messages, with a time and author filled in when missing', () => {
  const Before = Date.now();
  const [Note] = P.GroupPatch({ Notes: [{ Message: ' Cue 4 is early ', Extra: 1 }] }).Notes;
  assert.deepEqual(Object.keys(Note).sort(), ['AuthorID', 'Message', 'Timestamp']);
  assert.equal(Note.Message, 'Cue 4 is early');
  assert.equal(Note.AuthorID, 0);
  assert.ok(Note.Timestamp >= Before && Note.Timestamp <= Date.now());
  assert.deepEqual(
    P.GroupPatch({ Notes: [{ Message: 'x', Timestamp: '1700', AuthorID: '3' }] }).Notes,
    [{ Message: 'x', Timestamp: 1700, AuthorID: 3 }]
  );
  const Odd = P.GroupPatch({ Notes: [{ Message: 'x', Timestamp: 'later', AuthorID: NaN }] })
    .Notes[0];
  assert.equal(Odd.AuthorID, 0);
  assert.ok(Number.isFinite(Odd.Timestamp));
  assert.deepEqual(P.GroupPatch({ Notes: null }), { Notes: [] }, 'null clears the notes');
  assert.deepEqual(P.GroupPatch({ Notes: [] }), { Notes: [] });
  refuses(() => P.GroupPatch({ Notes: 'x' }), 'Notes must be a list');
  refuses(() => P.GroupPatch({ Notes: ['x'] }), 'Each note must be an object');
  refuses(() => P.GroupPatch({ Notes: [{ Message: '' }] }), 'Note message is required');
  refuses(() => P.GroupPatch({ Notes: [{}] }), 'Note message must be text');
  refuses(
    () => P.GroupPatch({ Notes: [{ Message: 'x'.repeat(2001) }] }),
    'Note message must be at most 2000 characters'
  );
  refuses(
    () => P.GroupPatch({ Notes: new Array(10_001).fill({ Message: 'x' }) }),
    'Notes is too long'
  );
});

test('group flags carry a label and icon, a default colour, and the definition they came from', () => {
  const [Flag] = P.GroupPatch({
    Flags: [
      {
        DefinitionID: 4,
        Label: ' Late ',
        Icon: 'clock-fill',
        Colour: 'ff0000',
        Comment: ' by five ',
        Timestamp: 5,
        AuthorID: 2,
        Extra: 'x',
      },
    ],
  }).Flags;
  assert.deepEqual(Flag, {
    DefinitionID: 4,
    Label: 'Late',
    Icon: 'clock-fill',
    Colour: '#FF0000',
    Comment: 'by five',
    Timestamp: 5,
    AuthorID: 2,
  });
  const [Bare] = P.GroupPatch({ Flags: [{ Label: 'Hold', Icon: 'pause' }] }).Flags;
  assert.equal('DefinitionID' in Bare, false);
  assert.equal(Bare.Colour, DEFAULT_FLAG_COLOUR);
  assert.equal(Bare.Comment, null);
  assert.equal(
    P.GroupPatch({ Flags: [{ Label: 'x', Icon: 'a', Comment: '' }] }).Flags[0].Comment,
    null
  );
  assert.deepEqual(P.GroupPatch({ Flags: null }), { Flags: [] });
  refuses(() => P.GroupPatch({ Flags: {} }), 'Flags must be a list');
  refuses(() => P.GroupPatch({ Flags: [null] }), 'Each flag must be an object');
  refuses(() => P.GroupPatch({ Flags: [{ Icon: 'a' }] }), 'Flag label must be text');
  refuses(() => P.GroupPatch({ Flags: [{ Label: 'x' }] }), 'Flag icon must be text');
  refuses(
    () => P.GroupPatch({ Flags: [{ Label: 'x', Icon: 'a', DefinitionID: 0 }] }),
    'Flag definition ID must be a positive integer'
  );
  refuses(
    () => P.GroupPatch({ Flags: [{ Label: 'x', Icon: 'a', Colour: 'nope' }] }),
    'Flag colour must be a 6-digit hex colour'
  );
  refuses(
    () => P.GroupPatch({ Flags: [{ Label: 'x'.repeat(81), Icon: 'a' }] }),
    'Flag label must be at most 80 characters'
  );
  refuses(
    () => P.GroupPatch({ Flags: [{ Label: 'x', Icon: 'a', Comment: 'c'.repeat(2001) }] }),
    'Flag comment must be at most 2000 characters'
  );
});

// --- Icons --------------------------------------------------------------------

test('an icon is a Bootstrap icon name: letters, numbers and dashes, up to 64', () => {
  assert.deepEqual(P.FlagPatch({ Icon: ' bell-fill ' }), { Icon: 'bell-fill' });
  assert.deepEqual(P.FlagPatch({ Icon: '1-circle' }), { Icon: '1-circle' });
  for (const Bad of ['bi bi-bell', 'bell_fill', '../x', '<img>', 'bell"', 'bell\nfill', 'é']) {
    refuses(
      () => P.FlagPatch({ Icon: Bad }),
      'Flag icon must be a Bootstrap icon name (letters, numbers and dashes)'
    );
  }
  refuses(() => P.FlagPatch({ Icon: 'x'.repeat(65) }), 'Flag icon must be at most 64 characters');
  refuses(() => P.FlagPatch({ Icon: '' }), 'Flag icon is required');
});

// --- Queue moves --------------------------------------------------------------

test('a queue move names QUEUE, SCENE or DONE, with a scene for SCENE and an optional place', () => {
  assert.deepEqual(P.QueueMove({ Location: 'QUEUE' }), { Location: 'QUEUE' });
  assert.deepEqual(P.QueueMove({ Location: 'DONE', Index: 0 }), { Location: 'DONE', Index: 0 });
  assert.deepEqual(P.QueueMove({ Location: 'SCENE', SceneID: 3, Index: '2' }), {
    Location: 'SCENE',
    SceneID: 3,
    Index: 2,
  });
  for (const None of [null, '', undefined]) {
    assert.deepEqual(P.QueueMove({ Location: 'QUEUE', Index: None }), { Location: 'QUEUE' });
  }
  assert.equal('SceneID' in P.QueueMove({ Location: 'QUEUE', SceneID: 3 }), false);
  for (const Bad of ['queue', 'Queue', 'ELSEWHERE', '', null, 1, undefined]) {
    refuses(() => P.QueueMove({ Location: Bad }), 'Location must be QUEUE, SCENE or DONE');
  }
  for (const Bad of NOT_OBJECTS) refuses(() => P.QueueMove(Bad), 'Move must be an object');
  for (const Bad of [undefined, null, 0, -1, '3', 1.5]) {
    refuses(
      () => P.QueueMove({ Location: 'SCENE', SceneID: Bad }),
      'Scene ID must be a positive integer'
    );
  }
  for (const Bad of [-1, 1.5, 'x', NaN, {}]) {
    refuses(() => P.QueueMove({ Location: 'DONE', Index: Bad }), 'Position must be a whole number');
  }
});

// --- Scenes -------------------------------------------------------------------

test('a scene has a label, a length in seconds, milestones, a chat switch, a cap and a look', () => {
  assert.deepEqual(
    P.ScenePatch({
      Label: ' Stage ',
      Duration: '90.6',
      MaxGroups: '3',
      HasChatRoom: 1,
      Colour: '00ff00',
      Icon: 'mic',
      Other: 1,
    }),
    {
      Label: 'Stage',
      Duration: 91,
      MaxGroups: 3,
      HasChatRoom: true,
      Colour: '#00FF00',
      Icon: 'mic',
    }
  );
  assert.deepEqual(P.ScenePatch({ HasChatRoom: 0 }), { HasChatRoom: false });
  assert.deepEqual(
    P.ScenePatch({ HasChatRoom: 'false' }),
    { HasChatRoom: true },
    'any non-empty string is on'
  );
});

test('a scene length is a number of seconds from 0 up, or none', () => {
  for (const None of [null, '', undefined]) {
    assert.deepEqual(
      P.ScenePatch({ Duration: None }),
      None === undefined ? {} : { Duration: null }
    );
  }
  assert.deepEqual(P.ScenePatch({ Duration: 0 }), { Duration: 0 });
  assert.deepEqual(P.ScenePatch({ Duration: '1.4' }), { Duration: 1 });
  for (const Bad of [-1, -0.6, 'long', NaN, Infinity, {}]) {
    refuses(
      () => P.ScenePatch({ Duration: Bad }),
      'Scene duration must be a non-negative number of seconds'
    );
  }
});

test('a scene cap is a positive whole number of groups, or none', () => {
  assert.deepEqual(P.ScenePatch({ MaxGroups: null }), { MaxGroups: null });
  assert.deepEqual(P.ScenePatch({ MaxGroups: '' }), { MaxGroups: null });
  assert.deepEqual(P.ScenePatch({ MaxGroups: 1 }), { MaxGroups: 1 });
  for (const Bad of [0, -1, 1.5, 'x', NaN]) {
    refuses(() => P.ScenePatch({ MaxGroups: Bad }), 'Scene max groups must be a positive integer');
  }
});

test('scene milestones have a label, a time in whole seconds and a colour', () => {
  assert.deepEqual(
    P.ScenePatch({
      Milestones: [
        { Label: ' Halfway ', Offset: '30.4', Colour: 'ff0000', Extra: 1 },
        { Offset: 0, Colour: '#00ff00' },
        { Label: null, Offset: 5, Colour: '000000' },
      ],
    }).Milestones,
    [
      { Label: 'Halfway', Offset: 30, Colour: '#FF0000' },
      { Label: '', Offset: 0, Colour: '#00FF00' },
      { Label: '', Offset: 5, Colour: '#000000' },
    ]
  );
  assert.deepEqual(P.ScenePatch({ Milestones: null }), { Milestones: [] });
  assert.deepEqual(P.ScenePatch({ Milestones: [] }), { Milestones: [] });
  refuses(() => P.ScenePatch({ Milestones: {} }), 'Milestones must be a list');
  refuses(() => P.ScenePatch({ Milestones: [1] }), 'Each milestone must be an object');
  for (const Bad of [undefined, null, '', -1, 'soon', NaN]) {
    refuses(
      () => P.ScenePatch({ Milestones: [{ Offset: Bad, Colour: 'ff0000' }] }),
      'Milestone time must be a non-negative number of seconds'
    );
  }
  refuses(
    () => P.ScenePatch({ Milestones: [{ Offset: 1, Colour: 'x' }] }),
    'Milestone colour must be a 6-digit hex colour'
  );
  refuses(
    () => P.ScenePatch({ Milestones: [{ Offset: 1, Colour: 'ff0000', Label: 'x'.repeat(121) }] }),
    'Milestone label must be at most 120 characters'
  );
});

// --- Show settings ------------------------------------------------------------

test('a flag has a label up to 80 characters, an icon and a colour', () => {
  assert.deepEqual(P.FlagPatch({ Label: ' Late ', Icon: 'clock', Colour: 'abcdef', X: 1 }), {
    Label: 'Late',
    Icon: 'clock',
    Colour: '#ABCDEF',
  });
  refuses(() => P.FlagPatch({ Label: 'x'.repeat(81) }), 'Flag label must be at most 80 characters');
  refuses(() => P.FlagPatch({ Label: '' }), 'Flag label is required');
});

test('a remote user has a name, a four-digit PIN, an admin switch and a look', () => {
  assert.deepEqual(
    P.RemoteUserPatch({
      Username: ' Sound ',
      Pin: ' 0042 ',
      IsAdmin: 'yes',
      Colour: 'ff00ff',
      Icon: 'person',
      Password: 'x',
    }),
    { Username: 'Sound', Pin: '0042', IsAdmin: true, Colour: '#FF00FF', Icon: 'person' }
  );
  assert.deepEqual(P.RemoteUserPatch({ IsAdmin: 0 }), { IsAdmin: false });
  for (const Bad of ['123', '12345', 'abcd', '12 3', '-123', '1e3', 1234, null, [], {}]) {
    refuses(() => P.RemoteUserPatch({ Pin: Bad }), 'PIN must be exactly 4 digits');
  }
  refuses(() => P.RemoteUserPatch({ Username: ' ' }), 'Username is required');
  refuses(
    () => P.RemoteUserPatch({ Username: 'x'.repeat(81) }),
    'Username must be at most 80 characters'
  );
});

test('a show colour has a label up to 80 characters and a colour', () => {
  assert.deepEqual(P.ShowColourPatch({ Label: ' Warm ', Colour: 'ffaa00', X: 1 }), {
    Label: 'Warm',
    Colour: '#FFAA00',
  });
  refuses(() => P.ShowColourPatch({ Label: '' }), 'Show colour label is required');
  refuses(
    () => P.ShowColourPatch({ Colour: '#12345' }),
    'Show colour must be a 6-digit hex colour'
  );
});

// --- Chat ---------------------------------------------------------------------

test('a chat room has a label up to 120 characters, a colour and an icon', () => {
  assert.deepEqual(P.ChatRoomPatch({ Label: ' Crew ', Colour: '112233', Icon: 'chat', X: 1 }), {
    Label: 'Crew',
    Colour: '#112233',
    Icon: 'chat',
  });
  refuses(
    () => P.ChatRoomPatch({ Label: 'x'.repeat(121) }),
    'Chat room label must be at most 120 characters'
  );
  refuses(
    () => P.ChatRoomPatch({ Icon: 'a b' }),
    'Chat room icon must be a Bootstrap icon name (letters, numbers and dashes)'
  );
});

test('a chat room type is CUSTOM or SCENE, exactly', () => {
  assert.equal(P.RoomType('CUSTOM'), 'CUSTOM');
  assert.equal(P.RoomType('SCENE'), 'SCENE');
  for (const Bad of ['custom', 'Scene', ' SCENE', 'DIRECT', '', null, undefined, 1, {}]) {
    refuses(() => P.RoomType(Bad), 'Chat room type must be CUSTOM or SCENE');
  }
});

test('a chat message is trimmed text of 1 to 4000 characters', () => {
  assert.equal(P.ChatMessage('  hello  '), 'hello');
  assert.equal(P.ChatMessage('x'.repeat(4000)).length, 4000);
  refuses(() => P.ChatMessage('x'.repeat(4001)), 'Chat message must be at most 4000 characters');
  refuses(() => P.ChatMessage('  '), 'Chat message is required');
  for (const Bad of [null, undefined, 5, [], {}]) {
    refuses(() => P.ChatMessage(Bad), 'Chat message must be text');
  }
});

// --- Alert rules --------------------------------------------------------------

test('an alert rule title is 2 to 120 characters', () => {
  assert.deepEqual(P.AlertRulePatch({ Title: ' Late call ' }), { Title: 'Late call' });
  refuses(() => P.AlertRulePatch({ Title: 'x' }), 'Title must be at least 2 characters');
  refuses(() => P.AlertRulePatch({ Title: ' x ' }), 'Title must be at least 2 characters');
  refuses(
    () => P.AlertRulePatch({ Title: 'x'.repeat(121) }),
    'Title must be at most 120 characters'
  );
  refuses(() => P.AlertRulePatch({ Title: '' }), 'Title is required');
});

test('alert rule triggers are a list of text, with repeats dropped, in the order given', () => {
  assert.deepEqual(P.AlertRulePatch({ TriggerTypes: ['b', ' a ', 'b', 'a'] }), {
    TriggerTypes: ['b', 'a'],
  });
  assert.deepEqual(P.AlertRulePatch({ TriggerTypes: [] }), { TriggerTypes: [] });
  refuses(() => P.AlertRulePatch({ TriggerTypes: 'late' }), 'Triggers must be a list');
  refuses(() => P.AlertRulePatch({ TriggerTypes: [5] }), 'Trigger must be text');
  refuses(() => P.AlertRulePatch({ TriggerTypes: [' '] }), 'Trigger is required');
  refuses(
    () => P.AlertRulePatch({ TriggerTypes: ['x'.repeat(65)] }),
    'Trigger must be at most 64 characters'
  );
});

test('alert rule trigger settings are an object, and null clears them', () => {
  assert.deepEqual(P.AlertRulePatch({ TriggerConfig: { After: 5 } }), {
    TriggerConfig: { After: 5 },
  });
  assert.deepEqual(P.AlertRulePatch({ TriggerConfig: null }), { TriggerConfig: {} });
  for (const Bad of ['x', 5, [], [{}], true]) {
    refuses(() => P.AlertRulePatch({ TriggerConfig: Bad }), 'Trigger settings must be an object');
  }
});

test('alert rule actions have a type, an optional title and an object of settings', () => {
  assert.deepEqual(
    P.AlertRulePatch({
      Actions: [
        { Type: ' http-api ', Title: ' Tell FOH ', Settings: { A: 1 }, Extra: 1 },
        { Type: 'play-sound' },
        { Type: 'osc-trigger', Title: null, Settings: null },
      ],
    }).Actions,
    [
      { Type: 'http-api', Title: 'Tell FOH', Settings: { A: 1 } },
      { Type: 'play-sound', Title: '', Settings: {} },
      { Type: 'osc-trigger', Title: '', Settings: {} },
    ]
  );
  assert.deepEqual(P.AlertRulePatch({ Actions: [] }), { Actions: [] });
  refuses(() => P.AlertRulePatch({ Actions: {} }), 'Actions must be a list');
  refuses(() => P.AlertRulePatch({ Actions: ['x'] }), 'Alert action must be an object');
  refuses(() => P.AlertRulePatch({ Actions: [{}] }), 'Action type must be text');
  refuses(() => P.AlertRulePatch({ Actions: [{ Type: '' }] }), 'Action type is required');
  refuses(
    () => P.AlertRulePatch({ Actions: [{ Type: 'x', Title: 'y'.repeat(81) }] }),
    'Action title must be at most 80 characters'
  );
  refuses(
    () => P.AlertRulePatch({ Actions: [{ Type: 'x', Settings: [] }] }),
    'Action settings must be an object'
  );
  refuses(
    () => P.AlertRulePatch({ Actions: [{ Type: 'x', Settings: 'on' }] }),
    'Action settings must be an object'
  );
});

test('the alert rule is not told which triggers or actions exist: that is the manager’s to say', () => {
  assert.deepEqual(
    P.AlertRulePatch({ TriggerTypes: ['no-such-trigger'], Actions: [{ Type: 'no-such-action' }] }),
    {
      TriggerTypes: ['no-such-trigger'],
      Actions: [{ Type: 'no-such-action', Title: '', Settings: {} }],
    }
  );
  assert.deepEqual(P.AlertRulePatch({ Enabled: 0 }), { Enabled: false });
  assert.deepEqual(P.AlertRulePatch({ Enabled: 'x' }), { Enabled: true });
});
