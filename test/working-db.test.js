// src/Modules/DB/index.ts: the working database and the show-file operations
// on it (as ShowTrak Server's DB layer). The show is edited in one working file;
// a save is a compacted snapshot of it, an open swaps another file in, a new
// show empties it. Every one of those can lose a show if it goes wrong, so they
// run here against real files in a temp folder. 0.1's show files (.ShowTrak,
// tagged with the same application id as ShowTrak Server's) must still open.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { QuietLogs, TempDir, RawExec, RawAll, WithinMs } = require('./helpers/data-helpers');
const { CreateLegacyDb, LEGACY_APPLICATION_ID } = require('./helpers/legacy-db');
QuietLogs();

const {
  CreateWorkingDatabase,
  ValidateShowFile,
  ReadShowFileInfo,
  FLOW_APPLICATION_ID,
} = require('../dist/Modules/DB');
const { LATEST_SCHEMA_VERSION } = require('../dist/Modules/DB/schema');

// The application ids the other ShowTrak apps stamp on their show files.
const SERVER_APPLICATION_ID = 0x53484f54;
const TIMERS_APPLICATION_ID = 0x5354544d;

function Setup(t) {
  const Temp = TempDir('st-flow-working-');
  const WorkingPath = path.join(Temp.Dir, 'Storage', 'DB.sqlite');
  const Db = CreateWorkingDatabase(() => WorkingPath);
  t.after(async () => {
    await WithinMs(Db.Close(), 2000);
    Temp.cleanup();
  });
  return { Db, Dir: Temp.Dir, WorkingPath, Show: (Name) => path.join(Temp.Dir, Name) };
}

async function FlowNames(Db) {
  const [Err, Rows] = await Db.All('SELECT Label FROM Flows ORDER BY FlowID');
  assert.equal(Err, null);
  return Rows.map((R) => R.Label);
}

async function AddFlow(Db, Label) {
  const [Err] = await Db.Run(
    'INSERT INTO Flows (Label, SortOrder, Timestamp, UpdatedAt) VALUES (?, 0, 1, 1)',
    [Label]
  );
  assert.equal(Err, null);
}

// --- Unsaved changes ------------------------------------------------------------------

test('a write marks the show unsaved; reads, PRAGMAs and opting out do not', async (t) => {
  const { Db } = Setup(t);
  const Seen = [];
  Db.OnUnsavedChange((Value) => Seen.push(Value));
  await Db.All('SELECT * FROM Flows');
  await Db.Run('PRAGMA user_version');
  await Db.Run("INSERT INTO ShowFileInfo (Key, Value) VALUES ('X', '1')", [], { MarkDirty: false });
  assert.equal(Db.HasUnsavedChanges(), false);
  await AddFlow(Db, 'A');
  assert.equal(Db.HasUnsavedChanges(), true);
  await AddFlow(Db, 'B');
  assert.deepEqual(Seen, [true], 'listeners hear the flip, not every write');
});

test('a failed write does not mark the show unsaved', async (t) => {
  const { Db } = Setup(t);
  const [Err] = await Db.Run('INSERT INTO NoSuchTable VALUES (1)');
  assert.ok(Err);
  assert.equal(Db.HasUnsavedChanges(), false);
});

test('MarkUnsaved (changes carried over from last session) marks it unsaved', async (t) => {
  const { Db } = Setup(t);
  Db.MarkUnsaved();
  assert.equal(Db.HasUnsavedChanges(), true);
});

// --- Snapshot (save) ---------------------------------------------------------------------

test('SnapshotTo writes a complete, compacted copy and leaves no temp file', async (t) => {
  const { Db, Show, Dir } = Setup(t);
  await AddFlow(Db, 'Walk In');
  const Target = Show('Main.showtrakflow');
  assert.deepEqual(await Db.SnapshotTo(Target), [null, Target]);
  assert.deepEqual(
    (await RawAll(Target, 'SELECT Label FROM Flows')).map((R) => R.Label),
    ['Walk In']
  );
  const [Id] = await RawAll(Target, 'PRAGMA application_id');
  assert.equal(Id.application_id, FLOW_APPLICATION_ID);
  assert.deepEqual(
    fs.readdirSync(Dir).filter((F) => F.includes('snapshot')),
    []
  );
});

test('SnapshotTo replaces an existing file and creates missing folders', async (t) => {
  const { Db, Show } = Setup(t);
  const Target = Show(path.join('Shows', 'Deep', 'Main.showtrakflow'));
  await AddFlow(Db, 'First');
  await Db.SnapshotTo(Target);
  await AddFlow(Db, 'Second');
  await Db.SnapshotTo(Target);
  assert.deepEqual(
    (await RawAll(Target, 'SELECT Label FROM Flows ORDER BY FlowID')).map((R) => R.Label),
    ['First', 'Second']
  );
});

test('MarkClean after a snapshot: clean, unless a write landed after it', async (t) => {
  const { Db, Show } = Setup(t);
  await AddFlow(Db, 'A');
  await Db.SnapshotTo(Show('a.showtrakflow'));
  Db.MarkClean();
  assert.equal(Db.HasUnsavedChanges(), false);

  await AddFlow(Db, 'B');
  await Db.SnapshotTo(Show('b.showtrakflow'));
  await AddFlow(Db, 'C'); // after the snapshot: not in the file
  Db.MarkClean();
  assert.equal(Db.HasUnsavedChanges(), true);
});

// --- Validation ---------------------------------------------------------------------------

test('ValidateShowFile accepts a Flow file and refuses anything else', async (t) => {
  const { Db, Show } = Setup(t);
  const Good = Show('good.showtrakflow');
  await Db.SnapshotTo(Good);
  assert.deepEqual(await ValidateShowFile(Good), [null, true]);

  const Missing = await ValidateShowFile(Show('missing.showtrakflow'));
  assert.match(Missing[0].message, /does not exist/);

  const Text = Show('notes.showtrakflow');
  fs.writeFileSync(Text, 'not a database at all');
  assert.match((await ValidateShowFile(Text))[0].message, /not a ShowTrak Flow show file/);

  const Other = Show('other.sqlite');
  await RawExec(Other, ['CREATE TABLE Something (A)']);
  assert.match((await ValidateShowFile(Other))[0].message, /not a ShowTrak Flow show file/);

  const Empty = Show('empty.showtrakflow');
  fs.writeFileSync(Empty, '');
  assert.ok((await ValidateShowFile(Empty))[0], 'an empty file is not a show');
});

test('a show file is never changed by checking it', async (t) => {
  const { Db, Show } = Setup(t);
  await AddFlow(Db, 'Monday');
  const Target = Show('check.showtrakflow');
  await Db.SnapshotTo(Target);
  const Before = fs.readFileSync(Target);
  await ValidateShowFile(Target);
  await ReadShowFileInfo(Target);
  assert.ok(fs.readFileSync(Target).equals(Before));
  assert.deepEqual(
    fs.readdirSync(path.dirname(Target)).filter((F) => /-wal|-shm|-journal/.test(F)),
    [],
    'no journal is left beside it'
  );
});

test('a ShowTrak Server show file is refused, saying what it is', async (t) => {
  const { Show } = Setup(t);
  const Server = Show('Main.ShowTrak');
  await RawExec(Server, [
    `PRAGMA application_id = ${SERVER_APPLICATION_ID}`,
    'CREATE TABLE Clients (UUID TEXT)',
    'CREATE TABLE Groups (GroupID INTEGER)',
    'CREATE TABLE Settings (Key TEXT)',
  ]);
  const [Err] = await ValidateShowFile(Server);
  assert.match(Err.message, /ShowTrak Server show file/);
  assert.match(Err.message, /Open it in ShowTrak Server/);
});

test('a ShowTrak Timers show file is refused, saying what it is', async (t) => {
  const { Show } = Setup(t);
  const Timers = Show('Main.showtraktimers');
  await RawExec(Timers, [
    `PRAGMA application_id = ${TIMERS_APPLICATION_ID}`,
    'CREATE TABLE Timers (ID)',
    'CREATE TABLE Settings (Key)',
  ]);
  const [Err] = await ValidateShowFile(Timers);
  assert.match(Err.message, /ShowTrak Timers show file/);
});

test('a file with no application id is accepted when it has the tables only Flow has', async (t) => {
  const { Show } = Setup(t);
  const Untagged = Show('untagged.ShowTrak');
  await RawExec(Untagged, [
    'CREATE TABLE Flows (FlowID INTEGER PRIMARY KEY)',
    'CREATE TABLE Scenes (SceneID INTEGER PRIMARY KEY)',
    'CREATE TABLE Settings (Key TEXT PRIMARY KEY, Value BLOB)',
  ]);
  assert.deepEqual(await ValidateShowFile(Untagged), [null, true]);
  const Partial = Show('partial.ShowTrak');
  await RawExec(Partial, [
    'CREATE TABLE Flows (FlowID INTEGER PRIMARY KEY)',
    'CREATE TABLE Settings (Key TEXT PRIMARY KEY, Value BLOB)',
  ]);
  assert.match((await ValidateShowFile(Partial))[0].message, /not a ShowTrak Flow show file/);
});

// What 0.1 wrote when it saved a show: its working database, compacted, in a
// .ShowTrak file, tagged with ShowTrak Server's application id ("SHOT"). Flow
// 0.1 had no id of its own, so this is the only mark a real 0.1 show file has.
test('a show file as ShowTrak Flow 0.1 saved it (tagged SHOT) can be validated', async (t) => {
  const { Show } = Setup(t);
  const File = Show('Main.ShowTrak');
  await CreateLegacyDb(File, {
    Statements: [
      "INSERT INTO Flows (Label, SortOrder, Timestamp, UpdatedAt) VALUES ('Monday', 0, 1, 1)",
    ],
  });
  assert.equal(
    (await RawAll(File, 'PRAGMA application_id'))[0].application_id,
    LEGACY_APPLICATION_ID
  );
  assert.equal(LEGACY_APPLICATION_ID, SERVER_APPLICATION_ID, 'the same number Server uses');
  assert.deepEqual(await ValidateShowFile(File), [null, true]);
});

test('a show file as 0.1 saved it can have its versions read', async (t) => {
  const { Show } = Setup(t);
  const File = Show('Main.ShowTrak');
  await CreateLegacyDb(File);
  assert.deepEqual(await ReadShowFileInfo(File), [
    null,
    { CreatedWithVersion: null, SavedWithVersion: null, SchemaVersion: 0 },
  ]);
});

test('a show file as 0.1 saved it is opened, upgraded, and the original left untouched', async (t) => {
  const { Db, Show } = Setup(t);
  await AddFlow(Db, 'Current');
  const File = Show('Main.ShowTrak');
  await CreateLegacyDb(File, {
    Patched: false,
    Statements: [
      "INSERT INTO Flows (Label, SortOrder, Timestamp, UpdatedAt) VALUES ('From 0.1', 0, 1, 1)",
      "INSERT INTO Scenes (Label, SortOrder, Timestamp, UpdatedAt) VALUES ('Stage', 0, 1, 1)",
    ],
  });
  const Before = fs.readFileSync(File);
  const [Err] = await Db.ReplaceWithFile(File);
  assert.equal(Err, null, 'a 0.1 show must open in the new version');
  assert.deepEqual(await FlowNames(Db), ['From 0.1']);
  assert.equal(await Db.SchemaVersion(), LATEST_SCHEMA_VERSION);
  const [, Scene] = await Db.Get('SELECT HasChatRoom, MaxGroups FROM Scenes');
  assert.deepEqual(Scene, { HasChatRoom: 0, MaxGroups: null }, 'migrated on the way in');
  assert.equal(
    (await RawAll(Db.FilePath, 'PRAGMA application_id'))[0].application_id,
    FLOW_APPLICATION_ID
  );
  assert.ok(fs.readFileSync(File).equals(Before), 'the opened file is not modified');
});

test('ReadShowFileInfo reads the stamped versions without changing the file', async (t) => {
  const { Db, Show } = Setup(t);
  await Db.Run(
    "INSERT INTO ShowFileInfo (Key, Value) VALUES ('SavedWithVersion', '0.2.0'), ('CreatedWithVersion', '0.2.0-beta.3')"
  );
  const Target = Show('v.showtrakflow');
  await Db.SnapshotTo(Target);
  const Before = fs.readFileSync(Target);
  assert.deepEqual(await ReadShowFileInfo(Target), [
    null,
    {
      CreatedWithVersion: '0.2.0-beta.3',
      SavedWithVersion: '0.2.0',
      SchemaVersion: LATEST_SCHEMA_VERSION,
    },
  ]);
  assert.ok(fs.readFileSync(Target).equals(Before));
});

test('ReadShowFileInfo refuses a file that is not a show', async (t) => {
  const { Show } = Setup(t);
  const Text = Show('notes.showtrakflow');
  fs.writeFileSync(Text, 'plain text');
  const [Err, Info] = await ReadShowFileInfo(Text);
  assert.match(Err.message, /not a ShowTrak Flow show file/);
  assert.equal(Info, null);
});

// --- Swapping (open, new) -----------------------------------------------------------------

test('ReplaceWithFile swaps another show in and brings it up to date', async (t) => {
  const { Db, Show } = Setup(t);
  await AddFlow(Db, 'Current');
  const Other = Show('other.showtrakflow');
  await RawExec(Other, [
    'CREATE TABLE Flows (FlowID INTEGER PRIMARY KEY AUTOINCREMENT, Label TEXT NOT NULL, SortOrder INTEGER NOT NULL DEFAULT 0, Timestamp BIGINT(11) NOT NULL, UpdatedAt BIGINT(11) NOT NULL)',
    'CREATE TABLE Scenes (SceneID INTEGER PRIMARY KEY AUTOINCREMENT, Label TEXT NOT NULL)',
    'CREATE TABLE Settings (Key TEXT PRIMARY KEY, Value BLOB)',
    "INSERT INTO Flows (Label, Timestamp, UpdatedAt) VALUES ('Opened', 1, 1)",
  ]);
  const [Err] = await Db.ReplaceWithFile(Other);
  assert.equal(Err, null);
  assert.deepEqual(await FlowNames(Db), ['Opened']);
  assert.equal(Db.HasUnsavedChanges(), false);
  assert.equal(await Db.SchemaVersion(), LATEST_SCHEMA_VERSION);
});

test('a file that fails validation leaves the working show exactly as it was', async (t) => {
  const { Db, Show } = Setup(t);
  await AddFlow(Db, 'Keep Me');
  const Bad = Show('bad.showtrakflow');
  fs.writeFileSync(Bad, 'garbage');
  const [Err] = await Db.ReplaceWithFile(Bad);
  assert.ok(Err);
  assert.deepEqual(await FlowNames(Db), ['Keep Me']);
  assert.equal(Db.HasUnsavedChanges(), true);
});

test('a Server show file offered to Open leaves the working show exactly as it was', async (t) => {
  const { Db, Show } = Setup(t);
  await AddFlow(Db, 'Keep Me');
  const Server = Show('Server.ShowTrak');
  await RawExec(Server, [
    `PRAGMA application_id = ${SERVER_APPLICATION_ID}`,
    'CREATE TABLE Clients (UUID TEXT)',
    'CREATE TABLE Settings (Key TEXT)',
  ]);
  const [Err] = await Db.ReplaceWithFile(Server);
  assert.match(Err.message, /ShowTrak Server show file/);
  assert.deepEqual(await FlowNames(Db), ['Keep Me']);
});

test('a missing file leaves the working show exactly as it was', async (t) => {
  const { Db, Show } = Setup(t);
  await AddFlow(Db, 'Keep Me');
  const [Err] = await Db.ReplaceWithFile(Show('nothing.showtrakflow'));
  assert.match(Err.message, /does not exist/);
  assert.deepEqual(await FlowNames(Db), ['Keep Me']);
});

test('a file whose upgrade fails is put back as it was, and the show that was open is restored', async (t) => {
  const { Db, Show, WorkingPath } = Setup(t);
  await AddFlow(Db, 'Keep Me');
  // Looks like a Flow file but its QueueGroups table cannot be migrated.
  const Broken = Show('broken.ShowTrak');
  await CreateLegacyDb(Broken, {
    ApplicationId: FLOW_APPLICATION_ID,
    Tables: {
      QueueGroups: 'CREATE TABLE QueueGroups (InstanceID INTEGER PRIMARY KEY, GroupID TEXT)',
    },
  });
  const [Err] = await Db.ReplaceWithFile(Broken);
  assert.match(Err.message, /Location/);
  assert.deepEqual(await FlowNames(Db), ['Keep Me'], 'the previous show is back');
  assert.deepEqual(
    fs.readdirSync(path.dirname(WorkingPath)).filter((F) => F.includes('.bak')),
    [],
    'no swap file is left behind'
  );
});

test('ResetToEmpty starts an empty show with the full schema', async (t) => {
  const { Db } = Setup(t);
  await AddFlow(Db, 'Gone');
  assert.deepEqual(await Db.ResetToEmpty(), [null, Db.FilePath]);
  assert.deepEqual(await FlowNames(Db), []);
  assert.equal(await Db.HasData(), false);
  assert.equal(Db.HasUnsavedChanges(), false);
  for (const Table of ['FlowGroups', 'Scenes', 'QueueGroups', 'ShowFileInfo']) {
    const [Err, Rows] = await Db.All(`SELECT * FROM ${Table}`);
    assert.equal(Err, null, Table);
    assert.deepEqual(Rows, [], Table);
  }
});

test('queries issued during a swap wait for it, then see the new show', async (t) => {
  const { Db, Show } = Setup(t);
  await AddFlow(Db, 'Old');
  const Other = Show('other.showtrakflow');
  await Db.SnapshotTo(Other);
  await Db.Run("UPDATE Flows SET Label = 'Changed'");
  const Swap = Db.ReplaceWithFile(Other);
  const During = FlowNames(Db);
  await Swap;
  assert.deepEqual(await During, ['Old']);
});

test('a batch counts as a change to the show only when it writes to it', async (t) => {
  const { Db } = Setup(t);
  await Db.Batch([['SELECT 1']]);
  assert.equal(Db.HasUnsavedChanges(), false);
  await Db.Batch([['PRAGMA user_version']]);
  assert.equal(Db.HasUnsavedChanges(), false);
  const [FailErr] = await Db.Batch([
    ["INSERT INTO Settings (Key, Value) VALUES ('A', 1)"],
    ['NONSENSE'],
  ]);
  assert.ok(FailErr);
  assert.equal(Db.HasUnsavedChanges(), false, 'a batch that was undone changed nothing');
  await Db.Batch([["INSERT INTO Settings (Key, Value) VALUES ('A', 1)"]], { MarkDirty: false });
  assert.equal(Db.HasUnsavedChanges(), false, 'bookkeeping can opt out');
  await Db.Batch([["INSERT INTO Settings (Key, Value) VALUES ('B', 1)"]]);
  assert.equal(Db.HasUnsavedChanges(), true);
});

test('HasData sees flows, the running show, scenes, flags, remote users, chat rooms, alerts or settings', async (t) => {
  const { Db } = Setup(t);
  assert.equal(await Db.HasData(), false);
  const Stamp = '1, 1';
  const Inserts = [
    `INSERT INTO Flows (Label, Timestamp, UpdatedAt) VALUES ('F', ${Stamp})`,
    `INSERT INTO QueueGroups (GroupID, Label, Timestamp, UpdatedAt) VALUES ('Q1', 'Q', ${Stamp})`,
    `INSERT INTO Scenes (Label, Timestamp, UpdatedAt) VALUES ('S', ${Stamp})`,
    `INSERT INTO FlagDefinitions (Label, Icon, Timestamp, UpdatedAt) VALUES ('F', 'flag', ${Stamp})`,
    `INSERT INTO RemoteUsers (Username, Pin, Timestamp, UpdatedAt) VALUES ('u', '1234', ${Stamp})`,
    `INSERT INTO CustomChatRooms (Label, Colour, Icon, Timestamp, UpdatedAt) VALUES ('R', '#fff', 'chat', ${Stamp})`,
    `INSERT INTO AlertRules (Title, Scope, TriggerType, Actions, Timestamp, UpdatedAt) VALUES ('A', 'S', 'T', '[]', ${Stamp})`,
    "INSERT INTO Settings (Key, Value) VALUES ('A', 1)",
  ];
  for (const Sql of Inserts) {
    await Db.ResetToEmpty();
    assert.equal(await Db.HasData(), false);
    const [Err] = await Db.Run(Sql);
    assert.equal(Err, null, Sql);
    assert.equal(await Db.HasData(), true, Sql);
  }
});

test('HasData does not count the default palette, or the settings it is told to ignore', async (t) => {
  const { Db } = Setup(t);
  await Db.Run(
    "INSERT INTO ShowColours (Label, Colour, Timestamp, UpdatedAt) VALUES ('Red', '#f00', 1, 1)"
  );
  assert.equal(await Db.HasData(), false, 'every show has a palette');
  await Db.Run("INSERT INTO Settings (Key, Value) VALUES ('SYSTEM_AUTO_UPDATE_ENABLED', 1)");
  assert.equal(await Db.HasData(), true);
  assert.equal(await Db.HasData(['SYSTEM_AUTO_UPDATE_ENABLED']), false);
  await Db.Run("INSERT INTO Settings (Key, Value) VALUES ('OSC_PORT', 1)");
  assert.equal(await Db.HasData(['SYSTEM_AUTO_UPDATE_ENABLED']), true);
});
