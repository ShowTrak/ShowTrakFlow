// src/Modules/DB/index.ts + schema.ts: opening the database, bringing a 0.1
// file forward in place, and the [Err, Result] query contract. The new code
// opens the very file 0.1 wrote (Storage/DB.sqlite), which had no version
// number, so a migration that loses a row or a setting loses an operator's
// show. The 0.1 files here come from test/helpers/legacy-db.js, which builds
// them with the raw sqlite3 driver BEFORE CreateDatabase sees them, exactly as
// an upgrade meets them; they are inspected the same way afterwards.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const { QuietLogs, TempDir, RawExec, RawAll, WithinMs } = require('./helpers/data-helpers');
const { CreateLegacyDb, DRAFT, ORIGINAL } = require('./helpers/legacy-db');
QuietLogs();

const { CreateDatabase, FLOW_APPLICATION_ID } = require('../dist/Modules/DB');
const { BaseTables, Migrations, LATEST_SCHEMA_VERSION } = require('../dist/Modules/DB/schema');
const { loadWithMocks } = require('../test-support/load-with-mocks');

const COLUMNS = {
  Settings: ['Key', 'Value'],
  Flows: ['FlowID', 'Label', 'SortOrder', 'Timestamp', 'UpdatedAt'],
  FlowGroups: [
    'RowID',
    'FlowID',
    'GroupID',
    'Label',
    'Time',
    'Colour',
    'Notes',
    'Flags',
    'SortOrder',
    'Timestamp',
    'UpdatedAt',
  ],
  Scenes: [
    'SceneID',
    'Label',
    'Duration',
    'Milestones',
    'TimerStartedAt',
    'HasChatRoom',
    'MaxGroups',
    'Colour',
    'Icon',
    'SortOrder',
    'Timestamp',
    'UpdatedAt',
  ],
  FlagDefinitions: ['FlagID', 'Label', 'Icon', 'Colour', 'SortOrder', 'Timestamp', 'UpdatedAt'],
  RemoteUsers: [
    'RemoteUserID',
    'Username',
    'Pin',
    'IsAdmin',
    'Colour',
    'Icon',
    'SortOrder',
    'Timestamp',
    'UpdatedAt',
  ],
  ShowFileInfo: ['Key', 'Value'],
};

// Databases each test opened, closed before its workspace is removed. t.after
// hooks run in the order they were registered, and the workspace is made before
// any database in it, so closing in a hook of its own would come too late:
// Windows refuses to delete a file SQLite still has open (EPERM).
const OpenDatabases = new WeakMap();

function Workspace(t) {
  const Temp = TempDir('st-flow-dbmig-');
  OpenDatabases.set(t, []);
  t.after(async () => {
    for (const Db of OpenDatabases.get(t) ?? []) await WithinMs(Db.Close(), 2000);
    Temp.cleanup();
  });
  return Temp.Dir;
}

// Open with the code under test and close it again when the test ends.
function Open(t, FilePath) {
  const Db = CreateDatabase(FilePath);
  const List = OpenDatabases.get(t);
  if (List) List.push(Db);
  else t.after(() => WithinMs(Db.Close(), 2000));
  return Db;
}

async function Columns(FilePath, Table) {
  return (await RawAll(FilePath, `PRAGMA table_info('${Table}')`)).map((C) => C.name);
}

// The columns of a migrated table: the same set as a new one, though patched-in
// columns come last rather than where a new table has them.
async function ColumnSet(FilePath, Table) {
  return (await Columns(FilePath, Table)).sort();
}

async function UserVersion(FilePath) {
  return (await RawAll(FilePath, 'PRAGMA user_version'))[0].user_version;
}

async function ApplicationId(FilePath) {
  return (await RawAll(FilePath, 'PRAGMA application_id'))[0].application_id;
}

const Now = () => Date.now();

// --- Schema declaration ------------------------------------------------------

test('migrations are numbered 1..n in order and the latest is the schema version', () => {
  assert.ok(Migrations.length > 0);
  Migrations.forEach((Migration, Index) => {
    assert.equal(Migration.Version, Index + 1, Migration.Name);
    assert.equal(typeof Migration.Up, 'function');
    assert.ok(Migration.Name.length > 0);
  });
  assert.equal(LATEST_SCHEMA_VERSION, Migrations.at(-1).Version);
  assert.deepEqual(
    BaseTables.map((T) => T.Name),
    [
      'Settings',
      'AlertRules',
      'AlertHistory',
      'Flows',
      'FlowGroups',
      'Scenes',
      'CustomChatRooms',
      'ChatMessages',
      'FlagDefinitions',
      'RemoteUsers',
      'ShowColours',
      'QueueGroups',
    ]
  );
});

// --- A fresh database --------------------------------------------------------

test('a fresh database gets every table and column and reaches the latest version', async (t) => {
  const FilePath = path.join(Workspace(t), 'Nested', 'Storage', 'DB.sqlite');
  const Db = Open(t, FilePath);
  await Db.Ready();
  assert.ok(fs.existsSync(FilePath), 'the folder and file are created');
  assert.equal(Db.FilePath, FilePath);
  assert.equal(await Db.SchemaVersion(), LATEST_SCHEMA_VERSION);
  for (const [Table, Columns_] of Object.entries(COLUMNS)) {
    assert.deepEqual(await Columns(FilePath, Table), Columns_, Table);
  }
  const Tables = (await RawAll(FilePath, "SELECT name FROM sqlite_master WHERE type = 'table'"))
    .map((R) => R.name)
    .filter((Name) => !Name.startsWith('sqlite_'));
  assert.deepEqual(
    Tables.sort(),
    [...BaseTables.map((T) => T.Name), 'ShowFileInfo'].sort(),
    'no table beyond the base set and the show file facts'
  );
  assert.deepEqual(await RawAll(FilePath, 'SELECT * FROM Settings'), []);
  const Indexes = (
    await RawAll(FilePath, "SELECT name FROM sqlite_master WHERE type = 'index'")
  ).map((R) => R.name);
  assert.ok(Indexes.includes('idx_flow_groups_flow'));
  assert.ok(Indexes.includes('idx_chat_messages_room'));
  // Tagged as a Flow database, so a show file can be told from anything else.
  assert.equal(await ApplicationId(FilePath), FLOW_APPLICATION_ID);
  assert.equal(FLOW_APPLICATION_ID, 0x5354464c);
});

test('reopening a database is idempotent and does not run a migration again', async (t) => {
  const FilePath = path.join(Workspace(t), 'DB.sqlite');
  const First = CreateDatabase(FilePath);
  await First.Ready();
  const [FlowErr] = await First.Run(
    'INSERT INTO Flows (Label, SortOrder, Timestamp, UpdatedAt) VALUES (?, 0, ?, ?)',
    ['Kept', Now(), Now()]
  );
  assert.equal(FlowErr, null);
  await First.Run("INSERT INTO Settings (Key, Value) VALUES ('OSC_PORT', 4444)");
  await First.Close();

  // Things the second migration would remove or move, written AFTER it ran: if
  // it ran again on reopening, these would be gone.
  await RawExec(FilePath, [
    "INSERT INTO Settings (Key, Value) VALUES ('SYSTEM_ALLOW_WOL', 1)",
    `INSERT INTO QueueGroups (GroupID, Label, Location, SceneID, SortOrder, Timestamp, UpdatedAt)
     VALUES ('Q1', 'Orphan', 'SCENE', 99, 0, ${Now()}, ${Now()})`,
    `INSERT INTO ShowColours (Label, Colour, SortOrder, Timestamp, UpdatedAt)
     VALUES ('Emerald', '#00ff00', 0, ${Now()}, ${Now()})`,
  ]);

  for (let Round = 0; Round < 2; Round++) {
    const Again = CreateDatabase(FilePath);
    await Again.Ready();
    assert.equal(await Again.SchemaVersion(), LATEST_SCHEMA_VERSION);
    await Again.Close();
  }
  assert.deepEqual(
    (await RawAll(FilePath, 'SELECT Label FROM Flows')).map((R) => R.Label),
    ['Kept']
  );
  assert.deepEqual(await RawAll(FilePath, 'SELECT Key, Value FROM Settings ORDER BY Key'), [
    { Key: 'OSC_PORT', Value: 4444 },
    { Key: 'SYSTEM_ALLOW_WOL', Value: 1 },
  ]);
  assert.deepEqual(await RawAll(FilePath, 'SELECT Location, SceneID FROM QueueGroups'), [
    { Location: 'SCENE', SceneID: 99 },
  ]);
  assert.equal((await RawAll(FilePath, 'SELECT 1 FROM ShowColours')).length, 1);
});

// --- 0.1 databases -----------------------------------------------------------

test('a 0.1 database has no version number, and opening it brings it to the latest', async (t) => {
  const FilePath = path.join(Workspace(t), 'DB.sqlite');
  await CreateLegacyDb(FilePath);
  assert.equal(await UserVersion(FilePath), 0);
  assert.equal(await ApplicationId(FilePath), 0x53484f54, '0.1 tagged its files SHOT');
  const Db = Open(t, FilePath);
  await Db.Ready();
  assert.equal(await Db.SchemaVersion(), LATEST_SCHEMA_VERSION);
  assert.equal(await ApplicationId(FilePath), FLOW_APPLICATION_ID, 'now tagged as Flow');
  for (const [Table, Columns_] of Object.entries(COLUMNS)) {
    assert.deepEqual(await ColumnSet(FilePath, Table), [...Columns_].sort(), Table);
  }
});

test('a 0.1 show keeps every row of every table through the migration', async (t) => {
  const FilePath = path.join(Workspace(t), 'DB.sqlite');
  const Stamp = `${Now()}, ${Now()}`;
  await CreateLegacyDb(FilePath, {
    Statements: [
      `INSERT INTO Flows (Label, SortOrder, Timestamp, UpdatedAt) VALUES ('Monday', 0, ${Stamp})`,
      `INSERT INTO Flows (Label, SortOrder, Timestamp, UpdatedAt) VALUES ('Tuesday', 1, ${Stamp})`,
      `INSERT INTO FlowGroups (FlowID, GroupID, Label, Time, Colour, Notes, Flags, SortOrder, Timestamp, UpdatedAt)
       VALUES (1, 'A1', 'Act One', '19:30', '#E53935', '[{"Text":"hold"}]', '[{"Label":"Fog"}]', 0, ${Stamp})`,
      `INSERT INTO Scenes (Label, Duration, Milestones, MaxGroups, HasChatRoom, Colour, Icon, SortOrder, Timestamp, UpdatedAt)
       VALUES ('Stage', 600, '[{"At":300}]', 2, 1, '#43A047', 'star', 0, ${Stamp})`,
      `INSERT INTO QueueGroups (GroupID, Label, Location, SceneID, SortOrder, SourceFlowID, Timestamp, UpdatedAt)
       VALUES ('A1', 'Act One', 'SCENE', 1, 0, 1, ${Stamp})`,
      `INSERT INTO CustomChatRooms (Label, Colour, Icon, SortOrder, Timestamp, UpdatedAt)
       VALUES ('Crew', '#fff', 'chat', 0, ${Stamp})`,
      `INSERT INTO ChatMessages (RoomType, RoomID, AuthorLabel, AuthorIcon, AuthorColour, Message, Timestamp)
       VALUES ('SCENE', 1, 'Control', 'gear-fill', '#E53935', 'Standby', ${Now()})`,
      `INSERT INTO FlagDefinitions (Label, Icon, Colour, SortOrder, Timestamp, UpdatedAt)
       VALUES ('Fog', 'cloud', '#aaa', 0, ${Stamp})`,
      `INSERT INTO RemoteUsers (Username, Pin, IsAdmin, Colour, Icon, SortOrder, Timestamp, UpdatedAt)
       VALUES ('dsm', '1234', 1, '#111', 'person', 0, ${Stamp})`,
      `INSERT INTO ShowColours (Label, Colour, SortOrder, Timestamp, UpdatedAt)
       VALUES ('House Blue', '#0000ff', 0, ${Stamp})`,
      "INSERT INTO Settings (Key, Value) VALUES ('OSC_PORT', '4444')",
      `INSERT INTO AlertRules (Title, Scope, TriggerType, Actions, Enabled, Timestamp, UpdatedAt)
       VALUES ('Rule', 'SHOW', 'X', '[]', 1, ${Stamp})`,
    ],
  });
  const Before = {};
  const Tables = [
    'Flows',
    'FlowGroups',
    'Scenes',
    'QueueGroups',
    'CustomChatRooms',
    'ChatMessages',
    'FlagDefinitions',
    'RemoteUsers',
    'ShowColours',
    'Settings',
    'AlertRules',
  ];
  for (const Table of Tables) Before[Table] = await RawAll(FilePath, `SELECT * FROM ${Table}`);

  const Db = Open(t, FilePath);
  await Db.Ready();
  for (const Table of Tables) {
    assert.deepEqual(
      await RawAll(FilePath, `SELECT * FROM ${Table}`),
      Before[Table],
      `${Table} is unchanged`
    );
  }
});

test('a 0.1 database from before its column patches gets every patched column, with defaults', async (t) => {
  const FilePath = path.join(Workspace(t), 'DB.sqlite');
  await CreateLegacyDb(FilePath, {
    Patched: false,
    Statements: [
      `INSERT INTO Scenes (Label, Duration, SortOrder, Timestamp, UpdatedAt) VALUES ('Old', 60, 0, ${Now()}, ${Now()})`,
      `INSERT INTO FlagDefinitions (Label, Icon, SortOrder, Timestamp, UpdatedAt) VALUES ('Fog', 'cloud', 0, ${Now()}, ${Now()})`,
      `INSERT INTO RemoteUsers (Username, Pin, SortOrder, Timestamp, UpdatedAt) VALUES ('sm', '0000', 0, ${Now()}, ${Now()})`,
    ],
  });
  assert.ok(!(await Columns(FilePath, 'Scenes')).includes('HasChatRoom'), 'really unpatched');

  const Db = Open(t, FilePath);
  await Db.Ready();
  for (const Table of ['Scenes', 'FlagDefinitions', 'RemoteUsers']) {
    assert.deepEqual(await ColumnSet(FilePath, Table), [...COLUMNS[Table]].sort(), Table);
  }
  const [, Scene] = await Db.Get('SELECT * FROM Scenes');
  assert.equal(Scene.Label, 'Old');
  assert.equal(Scene.Duration, 60);
  assert.equal(Scene.HasChatRoom, 0);
  assert.equal(Scene.MaxGroups, null);
  assert.equal(Scene.TimerStartedAt, null);
  assert.equal(Scene.Colour, null);
  assert.equal(Scene.Icon, null);
  const [, Flag] = await Db.Get('SELECT * FROM FlagDefinitions');
  assert.equal(Flag.Colour, null);
  const [, User] = await Db.Get('SELECT * FROM RemoteUsers');
  assert.equal(User.Colour, null);
  assert.equal(User.Icon, null);
});

test('a partly patched 0.1 file (some columns already there) migrates without errors', async (t) => {
  const FilePath = path.join(Workspace(t), 'DB.sqlite');
  await CreateLegacyDb(FilePath, {
    Patched: false,
    Statements: [
      'ALTER TABLE Scenes ADD COLUMN MaxGroups INTEGER',
      'ALTER TABLE RemoteUsers ADD COLUMN Icon TEXT',
      `INSERT INTO Scenes (Label, MaxGroups, SortOrder, Timestamp, UpdatedAt) VALUES ('Half', 3, 0, ${Now()}, ${Now()})`,
    ],
  });
  const Db = Open(t, FilePath);
  await Db.Ready();
  assert.equal(await Db.SchemaVersion(), LATEST_SCHEMA_VERSION);
  const [, Row] = await Db.Get('SELECT MaxGroups FROM Scenes');
  assert.equal(Row.MaxGroups, 3);
  assert.deepEqual(await ColumnSet(FilePath, 'Scenes'), [...COLUMNS.Scenes].sort());
});

test('an early 0.1 draft whose Scenes table had a PositionX column has it replaced, empty', async (t) => {
  const FilePath = path.join(Workspace(t), 'DB.sqlite');
  await CreateLegacyDb(FilePath, {
    Tables: { Scenes: DRAFT.Scenes },
    Statements: [
      `INSERT INTO Scenes (Label, PositionX, PositionY, Timestamp, UpdatedAt) VALUES ('Canvas node', 10, 20, ${Now()}, ${Now()})`,
      `INSERT INTO Flows (Label, SortOrder, Timestamp, UpdatedAt) VALUES ('Kept', 0, ${Now()}, ${Now()})`,
    ],
  });
  const Db = Open(t, FilePath);
  await Db.Ready();
  assert.equal(await Db.SchemaVersion(), LATEST_SCHEMA_VERSION);
  assert.deepEqual(await ColumnSet(FilePath, 'Scenes'), [...COLUMNS.Scenes].sort());
  assert.deepEqual(
    await RawAll(FilePath, 'SELECT * FROM Scenes'),
    [],
    'nothing of the canvas is kept'
  );
  assert.equal(
    (await RawAll(FilePath, 'SELECT * FROM Flows')).length,
    1,
    'other tables are not touched'
  );
  // And the replacement works as a table of the show.
  const [Err] = await Db.Run('INSERT INTO Scenes (Label, Timestamp, UpdatedAt) VALUES (?, ?, ?)', [
    'Real',
    Now(),
    Now(),
  ]);
  assert.equal(Err, null);
});

test('an early 0.1 draft whose FlowGroups table had a CurrentNodeID column has it replaced, empty', async (t) => {
  const FilePath = path.join(Workspace(t), 'DB.sqlite');
  await CreateLegacyDb(FilePath, {
    Tables: { FlowGroups: DRAFT.FlowGroups },
    Statements: [
      `INSERT INTO FlowGroups (FlowID, GroupID, CurrentNodeID, Timestamp, UpdatedAt) VALUES (1, 'G1', 5, ${Now()}, ${Now()})`,
      `INSERT INTO Scenes (Label, SortOrder, Timestamp, UpdatedAt) VALUES ('Kept', 0, ${Now()}, ${Now()})`,
    ],
  });
  const Db = Open(t, FilePath);
  await Db.Ready();
  assert.deepEqual(await ColumnSet(FilePath, 'FlowGroups'), [...COLUMNS.FlowGroups].sort());
  assert.deepEqual(await RawAll(FilePath, 'SELECT * FROM FlowGroups'), []);
  assert.equal((await RawAll(FilePath, 'SELECT * FROM Scenes')).length, 1);
  assert.ok(
    (await RawAll(FilePath, "SELECT name FROM sqlite_master WHERE name = 'idx_flow_groups_flow'"))
      .length === 1,
    'the index on the new FlowGroups is made'
  );
});

test('tables of the current shape are never mistaken for the old drafts', async (t) => {
  const FilePath = path.join(Workspace(t), 'DB.sqlite');
  await CreateLegacyDb(FilePath, {
    Statements: [
      `INSERT INTO Scenes (Label, Duration, SortOrder, Timestamp, UpdatedAt) VALUES ('Stage', 60, 0, ${Now()}, ${Now()})`,
      `INSERT INTO FlowGroups (FlowID, GroupID, Label, SortOrder, Timestamp, UpdatedAt) VALUES (1, 'A', 'Act', 0, ${Now()}, ${Now()})`,
    ],
  });
  const Db = Open(t, FilePath);
  await Db.Ready();
  assert.equal((await RawAll(FilePath, 'SELECT * FROM Scenes')).length, 1);
  assert.equal((await RawAll(FilePath, 'SELECT * FROM FlowGroups')).length, 1);
});

test('groups 0.1 left in a scene that no longer exists go back to the queue', async (t) => {
  const FilePath = path.join(Workspace(t), 'DB.sqlite');
  const Group = (Id, Location, SceneID, Order) =>
    `INSERT INTO QueueGroups (GroupID, Label, Location, SceneID, SortOrder, Timestamp, UpdatedAt)
     VALUES ('${Id}', '${Id}', '${Location}', ${SceneID}, ${Order}, ${Now()}, ${Now()})`;
  await CreateLegacyDb(FilePath, {
    Statements: [
      `INSERT INTO Scenes (Label, SortOrder, Timestamp, UpdatedAt) VALUES ('Alive', 0, ${Now()}, ${Now()})`,
      Group('InScene', 'SCENE', 1, 0),
      Group('Gone', 'SCENE', 7, 1),
      Group('NoScene', 'SCENE', 'NULL', 2),
      Group('Waiting', 'QUEUE', 'NULL', 3),
      Group('Finished', 'DONE', 7, 4),
    ],
  });
  const Db = Open(t, FilePath);
  await Db.Ready();
  const [, Rows] = await Db.All(
    'SELECT GroupID, Location, SceneID FROM QueueGroups ORDER BY SortOrder'
  );
  assert.deepEqual(Rows, [
    { GroupID: 'InScene', Location: 'SCENE', SceneID: 1 },
    { GroupID: 'Gone', Location: 'QUEUE', SceneID: null },
    { GroupID: 'NoScene', Location: 'QUEUE', SceneID: null },
    { GroupID: 'Waiting', Location: 'QUEUE', SceneID: null },
    { GroupID: 'Finished', Location: 'DONE', SceneID: 7 },
  ]);
});

test('the palette names 0.1 gave its defaults are removed; a palette of your own is kept', async (t) => {
  const FilePath = path.join(Workspace(t), 'DB.sqlite');
  const Colour = (Label, Order) =>
    `INSERT INTO ShowColours (Label, Colour, SortOrder, Timestamp, UpdatedAt) VALUES ('${Label}', '#123456', ${Order}, ${Now()}, ${Now()})`;
  await CreateLegacyDb(FilePath, {
    Statements: [
      Colour('Primary Blue', 0),
      Colour('Sun Amber', 1),
      Colour('Emerald', 2),
      Colour('Crimson', 3),
      Colour('House Blue', 4),
    ],
  });
  const Db = Open(t, FilePath);
  await Db.Ready();
  const [, Rows] = await Db.All('SELECT Label FROM ShowColours');
  assert.deepEqual(Rows, [{ Label: 'House Blue' }]);
});

test('a 0.1 palette that was only the old defaults ends up empty, for the new defaults to fill', async (t) => {
  const FilePath = path.join(Workspace(t), 'DB.sqlite');
  await CreateLegacyDb(FilePath, {
    Statements: [
      `INSERT INTO ShowColours (Label, Colour, SortOrder, Timestamp, UpdatedAt) VALUES ('Crimson', '#dc143c', 0, ${Now()}, ${Now()})`,
    ],
  });
  const Db = Open(t, FilePath);
  await Db.Ready();
  assert.deepEqual(await Db.All('SELECT * FROM ShowColours'), [null, []]);
  const { CreateShowColoursManager } = require('../dist/Modules/ShowColoursManager');
  const Colours = CreateShowColoursManager({ Db, Broadcast: new EventEmitter() });
  assert.deepEqual(
    (await Colours.GetAll()).map((C) => C.Label),
    ['Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Indigo', 'Violet']
  );
});

test('the preferences 0.1 had that do nothing in Flow are dropped; every other setting is kept', async (t) => {
  const FilePath = path.join(Workspace(t), 'DB.sqlite');
  const Dropped = [
    'SYSTEM_ALLOW_WOL',
    'SYSTEM_ALLOW_SCRIPT_EDITS',
    'WEBUI_ALLOW_REMOTE_SCRIPT_EXECUTION',
    'SYSTEM_WORKSPACE_DEFAULT_EDITOR',
    'SYSTEM_PREVENT_DISPLAY_SLEEP',
  ];
  await CreateLegacyDb(FilePath, {
    Statements: [
      ...Dropped.map((Key) => [`INSERT INTO Settings (Key, Value) VALUES (?, ?)`, [Key, 1]]),
      ['INSERT INTO Settings (Key, Value) VALUES (?, ?)', ['OSC_PORT', '4444']],
      ['INSERT INTO Settings (Key, Value) VALUES (?, ?)', ['SYSTEM_AUTO_UPDATE_ENABLED', 0]],
      ['INSERT INTO Settings (Key, Value) VALUES (?, ?)', ['WEBUI_PASSWORD', '1234']],
    ],
  });
  const Db = Open(t, FilePath);
  await Db.Ready();
  const [, Rows] = await Db.All('SELECT Key, Value FROM Settings ORDER BY Key');
  assert.deepEqual(Rows, [
    { Key: 'OSC_PORT', Value: '4444' },
    { Key: 'SYSTEM_AUTO_UPDATE_ENABLED', Value: 0 },
    { Key: 'WEBUI_PASSWORD', Value: '1234' },
  ]);
});

test('a migrated 0.1 database works with the managers', async (t) => {
  const FilePath = path.join(Workspace(t), 'DB.sqlite');
  await CreateLegacyDb(FilePath, {
    Patched: false,
    Statements: [
      `INSERT INTO Scenes (Label, Duration, SortOrder, Timestamp, UpdatedAt) VALUES ('Stage', 60, 0, ${Now()}, ${Now()})`,
      `INSERT INTO FlowGroups (FlowID, GroupID, Label, SortOrder, Timestamp, UpdatedAt) VALUES (1, 'A', 'Act', 0, ${Now()}, ${Now()})`,
      `INSERT INTO Flows (Label, SortOrder, Timestamp, UpdatedAt) VALUES ('Monday', 0, ${Now()}, ${Now()})`,
      "INSERT INTO Settings (Key, Value) VALUES ('OSC_PORT', '4444')",
    ],
  });
  const Db = Open(t, FilePath);
  const Bus = new EventEmitter();
  const { CreateSceneManager } = require('../dist/Modules/SceneManager');
  const { CreateFlowManager } = require('../dist/Modules/FlowManager');
  const { CreateQueueManager } = require('../dist/Modules/QueueManager');
  const { CreateSettingsManager } = require('../dist/Modules/SettingsManager');
  const Scenes = CreateSceneManager({ Db, Broadcast: Bus });
  const Flows = CreateFlowManager({ Db, Broadcast: Bus });
  const Queue = CreateQueueManager({ Db, Broadcast: Bus, Flows, Scenes });

  const [Scene] = await Scenes.GetAll();
  assert.equal(Scene.Label, 'Stage');
  assert.equal(
    Scene.Colour,
    '#1E88E5',
    'a scene made before colours existed reads with the default'
  );
  assert.equal(Scene.HasChatRoom, false);
  assert.equal(Scene.MaxGroups, null);
  assert.equal((await Flows.GetAll())[0].Label, 'Monday');
  assert.equal((await Queue.LoadFlow(1))[0], null);
  assert.deepEqual(
    (await Queue.GetAll()).map((G) => G.GroupID),
    ['A']
  );
  const Settings = CreateSettingsManager(Db, undefined, undefined, new EventEmitter());
  assert.equal(await Settings.GetValue('OSC_PORT'), 4444);
});

// --- Files that are not 0.1's ---------------------------------------------------

test('a database from a newer version is opened without re-running any migration', async (t) => {
  const FilePath = path.join(Workspace(t), 'DB.sqlite');
  await CreateLegacyDb(FilePath, {
    Statements: [
      "INSERT INTO Settings (Key, Value) VALUES ('SYSTEM_ALLOW_WOL', 1)",
      `PRAGMA user_version = ${LATEST_SCHEMA_VERSION + 5}`,
    ],
  });
  const Db = Open(t, FilePath);
  await Db.Ready();
  assert.equal(await Db.SchemaVersion(), LATEST_SCHEMA_VERSION + 5);
  const [, Rows] = await Db.All('SELECT Key FROM Settings');
  assert.deepEqual(Rows, [{ Key: 'SYSTEM_ALLOW_WOL' }]);
});

test('a migration that fails is rolled back, leaving the version at the last one that succeeded', async (t) => {
  const FilePath = path.join(Workspace(t), 'DB.sqlite');
  // A QueueGroups table with no Location column: the second migration cannot
  // move the groups of a deleted scene.
  await CreateLegacyDb(FilePath, {
    Tables: {
      QueueGroups:
        'CREATE TABLE QueueGroups (InstanceID INTEGER PRIMARY KEY AUTOINCREMENT, GroupID TEXT, SceneID INTEGER)',
    },
    Statements: ["INSERT INTO Settings (Key, Value) VALUES ('SYSTEM_ALLOW_WOL', 1)"],
  });
  const Db = Open(t, FilePath);
  await assert.rejects(Db.Ready(), /Location/);
  const [Err, Result] = await Db.All('SELECT * FROM Flows');
  assert.ok(Err instanceof Error, 'queries report the failure');
  assert.equal(Result, null);
  await WithinMs(Db.Close(), 2000);
  assert.equal(await UserVersion(FilePath), 1, 'the first migration stuck, the second did not');
  assert.deepEqual(
    await RawAll(
      FilePath,
      "SELECT name FROM sqlite_master WHERE name IN ('ShowFileInfo', 'idx_flow_groups_flow')"
    ),
    [],
    'nothing of the second migration half-applied'
  );
  assert.deepEqual(await RawAll(FilePath, 'SELECT Key FROM Settings'), [
    { Key: 'SYSTEM_ALLOW_WOL' },
  ]);
});

// --- Query contract ----------------------------------------------------------

test('queries return [null, Result] tuples', async (t) => {
  const Db = Open(t, path.join(Workspace(t), 'DB.sqlite'));
  const [RunErr, Res] = await Db.Run('INSERT INTO Settings (Key, Value) VALUES (?, ?)', ['A', 1]);
  assert.equal(RunErr, null);
  assert.deepEqual(Res, { lastID: 1, changes: 1 });
  assert.deepEqual(await Db.Get('SELECT Value FROM Settings WHERE Key = ?', ['A']), [
    null,
    { Value: 1 },
  ]);
  assert.deepEqual(await Db.Get('SELECT Value FROM Settings WHERE Key = ?', ['missing']), [
    null,
    null,
  ]);
  assert.deepEqual(await Db.All('SELECT * FROM Flows'), [null, []]);
  const [, Updated] = await Db.Run('UPDATE Settings SET Value = 2');
  assert.equal(Updated.changes, 1);
});

test('queries issued before the schema is ready wait for it', async (t) => {
  const FilePath = path.join(Workspace(t), 'DB.sqlite');
  await CreateLegacyDb(FilePath, {
    Patched: false,
    Statements: [
      `INSERT INTO Scenes (Label, SortOrder, Timestamp, UpdatedAt) VALUES ('Early', 0, ${Now()}, ${Now()})`,
    ],
  });
  const Db = Open(t, FilePath);
  // No await on Ready(): the first query must still see the migrated table.
  const [Err, Row] = await Db.Get('SELECT Label, HasChatRoom, MaxGroups FROM Scenes');
  assert.equal(Err, null);
  assert.deepEqual(Row, { Label: 'Early', HasChatRoom: 0, MaxGroups: null });
});

test('invalid SQL comes back as an error in the tuple instead of throwing', async (t) => {
  const Db = Open(t, path.join(Workspace(t), 'DB.sqlite'));
  for (const [Method, Sql] of [
    ['Run', 'SELEKT nonsense'],
    ['Get', 'SELECT * FROM NoSuchTable'],
    ['All', 'SELECT NoSuchColumn FROM Flows'],
  ]) {
    const Result = await Db[Method](Sql);
    assert.ok(Result[0] instanceof Error, `${Method} ${Sql}`);
    assert.equal(Result[1], null, `${Method} ${Sql}`);
  }
  const [DupErr] = await Db.Run("INSERT INTO Settings (Key, Value) VALUES ('K', 1)").then(() =>
    Db.Run("INSERT INTO Settings (Key, Value) VALUES ('K', 2)")
  );
  assert.match(DupErr.message, /UNIQUE/);
  // The connection is still usable afterwards.
  assert.deepEqual(await Db.Get("SELECT Value FROM Settings WHERE Key = 'K'"), [
    null,
    { Value: 1 },
  ]);
});

// --- Batches ---------------------------------------------------------------------

test('a batch runs every statement in order and answers one result for each', async (t) => {
  const Db = Open(t, path.join(Workspace(t), 'DB.sqlite'));
  const [Err, Results] = await Db.Batch([
    ['INSERT INTO Settings (Key, Value) VALUES (?, ?)', ['A', 1]],
    ['INSERT INTO Settings (Key, Value) VALUES (?, ?)', ['B', 2]],
    ['UPDATE Settings SET Value = Value + 10'],
  ]);
  assert.equal(Err, null);
  assert.deepEqual(Results, [
    { lastID: 1, changes: 1 },
    { lastID: 2, changes: 1 },
    { lastID: 2, changes: 2 },
  ]);
  assert.deepEqual(await Db.All('SELECT Key, Value FROM Settings ORDER BY Key'), [
    null,
    [
      { Key: 'A', Value: 11 },
      { Key: 'B', Value: 12 },
    ],
  ]);
  assert.deepEqual(await Db.Batch([]), [null, []]);
});

test('a batch is all or nothing: one failing statement undoes the ones before it', async (t) => {
  const Db = Open(t, path.join(Workspace(t), 'DB.sqlite'));
  await Db.Run("INSERT INTO Settings (Key, Value) VALUES ('Existing', 1)");
  const [Err, Results] = await Db.Batch([
    ["INSERT INTO Settings (Key, Value) VALUES ('New', 1)"],
    ["UPDATE Settings SET Value = 99 WHERE Key = 'Existing'"],
    ["INSERT INTO Settings (Key, Value) VALUES ('Existing', 2)"],
  ]);
  assert.match(Err.message, /UNIQUE/);
  assert.equal(Results, null);
  assert.deepEqual(await Db.All('SELECT Key, Value FROM Settings'), [
    null,
    [{ Key: 'Existing', Value: 1 }],
  ]);
  // And the connection carries on, outside any transaction.
  assert.equal((await Db.Run("INSERT INTO Settings (Key, Value) VALUES ('After', 1)"))[0], null);
});

test('a write asked for while a batch is open waits its turn and is not undone with the batch', async (t) => {
  const Db = Open(t, path.join(Workspace(t), 'DB.sqlite'));
  await Db.Ready();
  const Failing = Db.Batch([
    ["INSERT INTO Settings (Key, Value) VALUES ('InBatch', 1)"],
    ['SELEKT nonsense'],
  ]);
  const Single = Db.Run("INSERT INTO Settings (Key, Value) VALUES ('Alone', 1)");
  const [[BatchErr], [SingleErr]] = await Promise.all([Failing, Single]);
  assert.ok(BatchErr instanceof Error);
  assert.equal(SingleErr, null);
  assert.deepEqual(await Db.All('SELECT Key FROM Settings'), [null, [{ Key: 'Alone' }]]);
});

// --- Files that cannot be opened ---------------------------------------------

test('a path that cannot be opened rejects Ready and fails every query promptly', async (t) => {
  const Dir = Workspace(t);
  // A directory where the file should be.
  const FilePath = path.join(Dir, 'IsAFolder');
  fs.mkdirSync(FilePath);
  const Db = CreateDatabase(FilePath);
  await assert.rejects(WithinMs(Db.Ready(), 5000, 'hung'), (Err) => Err.code === 'SQLITE_CANTOPEN');
  for (const Method of ['Get', 'All', 'Run']) {
    const Result = await WithinMs(Db[Method]('SELECT 1'), 5000, 'hung');
    assert.notEqual(Result, 'hung', `${Method} returned`);
    assert.ok(Result[0] instanceof Error, Method);
    assert.equal(Result[1], null, Method);
  }
  const Batch = await WithinMs(Db.Batch([['SELECT 1']]), 5000, 'hung');
  assert.ok(Batch[0] instanceof Error, 'a batch fails the same way');
  await assert.rejects(WithinMs(Db.SchemaVersion(), 5000, 'hung'));
});

test('closing a database that failed to open does not hang', async (t) => {
  const FilePath = path.join(Workspace(t), 'IsAFolder');
  fs.mkdirSync(FilePath);
  const Db = CreateDatabase(FilePath);
  await Db.Ready().catch(() => {});
  // A close is a few milliseconds; half a second is a hang.
  const Closed = await WithinMs(
    Db.Close().then(() => 'closed'),
    500,
    'hung'
  );
  assert.equal(Closed, 'closed');
});

test('a file that is not a database rejects Ready, fails queries and still closes', async (t) => {
  const FilePath = path.join(Workspace(t), 'DB.sqlite');
  fs.writeFileSync(FilePath, 'This is a text file, not SQLite. '.repeat(64));
  const Db = CreateDatabase(FilePath);
  await assert.rejects(Db.Ready(), (Err) => Err.code === 'SQLITE_NOTADB');
  const [Err, Rows] = await Db.All('SELECT * FROM Flows');
  assert.equal(Err.code, 'SQLITE_NOTADB');
  assert.equal(Rows, null);
  assert.equal(
    await WithinMs(
      Db.Close().then(() => 'closed'),
      2000,
      'hung'
    ),
    'closed'
  );
  // The file is left as it was, not replaced.
  assert.match(fs.readFileSync(FilePath, 'utf8'), /^This is a text file/);
});

test('a path whose folder cannot be created reports the failure through Ready rather than throwing', async (t) => {
  const Dir = Workspace(t);
  const Blocker = path.join(Dir, 'Storage');
  fs.writeFileSync(Blocker, 'a file where the Storage folder should be');
  let Db;
  assert.doesNotThrow(() => {
    Db = CreateDatabase(path.join(Blocker, 'DB.sqlite'));
  });
  await assert.rejects(Db.Ready());
  const [Err, Result] = await Db.Get('SELECT 1');
  assert.ok(Err instanceof Error);
  assert.equal(Result, null);
});

// --- The app database --------------------------------------------------------

test('the app database is opened lazily, in the app data Storage folder', async (t) => {
  const Storage = path.join(Workspace(t), 'Storage');
  const { Manager } = loadWithMocks(
    path.join(__dirname, '..', 'dist', 'Modules', 'DB', 'index.js'),
    {
      '../AppData': {
        Manager: {
          GetStorageDirectory: () => Storage,
          GetBackupsDirectory: () => path.join(Storage, '..', 'Backups'),
        },
      },
    }
  );
  // Loading the module (as the test suite and every manager do) opens nothing.
  assert.equal(fs.existsSync(Storage), false);
  // Closing a database that was never opened is a no-op.
  await Manager.Close();
  assert.equal(fs.existsSync(Storage), false);

  assert.equal(Manager.FilePath, path.join(Storage, 'DB.sqlite'));
  await Manager.Ready();
  assert.ok(fs.existsSync(path.join(Storage, 'DB.sqlite')));
  assert.equal(await Manager.SchemaVersion(), LATEST_SCHEMA_VERSION);
  assert.deepEqual(await Manager.Run("INSERT INTO Settings (Key, Value) VALUES ('X', 1)"), [
    null,
    { lastID: 1, changes: 1 },
  ]);
  assert.deepEqual(await Manager.Get("SELECT Value FROM Settings WHERE Key = 'X'"), [
    null,
    { Value: 1 },
  ]);
  assert.deepEqual(await Manager.All('SELECT Key FROM Settings'), [null, [{ Key: 'X' }]]);
  await Manager.Close();
});

// --- The 0.1 database is backed up before it is upgraded -------------------------

test('a 0.1 working database is copied to Backups, untouched, before it is migrated', async (t) => {
  const { BackupLegacyDatabase, CreateWorkingDatabase } = require('../dist/Modules/DB');
  const Dir = Workspace(t);
  const FilePath = path.join(Dir, 'Storage', 'DB.sqlite');
  fs.mkdirSync(path.dirname(FilePath), { recursive: true });
  await CreateLegacyDb(FilePath, {
    Statements: [
      `INSERT INTO Flows (Label, SortOrder, Timestamp, UpdatedAt) VALUES ('Monday', 0, ${Now()}, ${Now()})`,
    ],
  });
  const Before = fs.readFileSync(FilePath);
  const Backups = path.join(Dir, 'Backups');
  const Working = CreateWorkingDatabase(() => FilePath, { BackupsDirectory: () => Backups });
  // Closed with the workspace's databases, before its folder is removed
  // (Windows will not remove a folder holding an open file).
  OpenDatabases.get(t).push(Working);
  await Working.Ready();
  const Files = fs.readdirSync(Backups);
  assert.equal(Files.length, 1);
  assert.match(Files[0], /^ShowTrak Flow 0\.1 data .+\.showtrakflow$/);
  assert.ok(fs.readFileSync(path.join(Backups, Files[0])).equals(Before), 'copied as it was');
  assert.equal(await Working.SchemaVersion(), LATEST_SCHEMA_VERSION, 'then migrated');
  // Already migrated: nothing more is backed up.
  assert.equal(BackupLegacyDatabase(FilePath, Backups), null);
  assert.equal(fs.readdirSync(Backups).length, 1);
});

test('nothing is backed up for a new install or a missing file', (t) => {
  const { BackupLegacyDatabase } = require('../dist/Modules/DB');
  const Dir = Workspace(t);
  const Backups = path.join(Dir, 'Backups');
  assert.equal(BackupLegacyDatabase(path.join(Dir, 'missing.sqlite'), Backups), null);
  const NotSqlite = path.join(Dir, 'empty.sqlite');
  fs.writeFileSync(NotSqlite, '');
  assert.equal(BackupLegacyDatabase(NotSqlite, Backups), null);
  assert.equal(fs.existsSync(Backups), false);
});

test('the 0.1 table definitions in the test helper match what 0.1 shipped', () => {
  // The helper stands in for 0.1's files, so it must keep covering every table.
  assert.deepEqual(Object.keys(ORIGINAL).sort(), BaseTables.map((T) => T.Name).sort());
});
