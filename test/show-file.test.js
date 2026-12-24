// src/Modules/ShowFile/index.ts: show files (.showtrakflow), as ShowTrak
// Server's BackupManager does them. Each test has its own working database,
// state file and Backups folder in a temp directory, and a fixed app version,
// so the upgrade rules (a file an older version saved is never overwritten
// unseen) can be driven from both sides.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  QuietLogs,
  TempDir,
  RecordingBus,
  RawAll,
  RawExec,
  WithinMs,
} = require('./helpers/data-helpers');
QuietLogs();

const { CreateWorkingDatabase } = require('../dist/Modules/DB');
const { CreateLegacyDb } = require('./helpers/legacy-db');
const {
  CreateShowFileManager,
  ShowFileDisplayName,
  WithShowFileExtension,
  SHOW_FILE_EXTENSION,
} = require('../dist/Modules/ShowFile');

const VERSION = '0.3.0';
// The version an older save was made by (and what a newer major would be).
const OLDER = '0.2.0';

// Every database a test opened is closed before any of its folders is removed:
// a test that relaunches over the same folder has two open, and Windows will
// not delete a file SQLite still holds (EPERM).
const Workspaces = new WeakMap();

function Workspace(t) {
  let Entry = Workspaces.get(t);
  if (!Entry) {
    Entry = { Dbs: [], Temps: [] };
    Workspaces.set(t, Entry);
    t.after(async () => {
      for (const Db of Entry.Dbs) await WithinMs(Db.Close(), 2000);
      for (const Temp of Entry.Temps) Temp.cleanup();
    });
  }
  return Entry;
}

function Setup(t, { Version = VERSION, Dir: ExistingDir } = {}) {
  const Entry = Workspace(t);
  const Temp = ExistingDir ? null : TempDir('st-flow-show-');
  if (Temp) Entry.Temps.push(Temp);
  const Dir = ExistingDir ?? Temp.Dir;
  const Paths = {
    Working: path.join(Dir, 'Storage', 'DB.sqlite'),
    State: path.join(Dir, 'Storage', 'state.json'),
    Backups: path.join(Dir, 'Backups'),
  };
  const Db = CreateWorkingDatabase(() => Paths.Working);
  Entry.Dbs.push(Db);
  const Bus = RecordingBus();
  const Manager = CreateShowFileManager({
    Db,
    Broadcast: Bus,
    Version,
    StateFilePath: () => Paths.State,
    BackupsDirectory: () => Paths.Backups,
  });
  return { Manager, Db, Bus, Dir, Paths, Show: (Name) => path.join(Dir, Name) };
}

async function AddFlow(Db, Label) {
  const [Err] = await Db.Run(
    'INSERT INTO Flows (Label, SortOrder, Timestamp, UpdatedAt) VALUES (?, 0, 1, 1)',
    [Label]
  );
  assert.equal(Err, null);
}

async function NamesIn(FilePath) {
  return (await RawAll(FilePath, 'SELECT Label FROM Flows ORDER BY FlowID')).map((R) => R.Label);
}

async function NamesOpen(Db) {
  const [Err, Rows] = await Db.All('SELECT Label FROM Flows ORDER BY FlowID');
  assert.equal(Err, null);
  return Rows.map((R) => R.Label);
}

async function SavedWith(FilePath) {
  const Rows = await RawAll(
    FilePath,
    "SELECT Value FROM ShowFileInfo WHERE Key = 'SavedWithVersion'"
  );
  return Rows[0]?.Value ?? null;
}

/** A show file saved by another version of the app (in its own temp folder). */
async function FileFromVersion(t, Version, Names, Target) {
  const Other = Setup(t, { Version });
  for (const Name of Names) await AddFlow(Other.Db, Name);
  const [Err] = await Other.Manager.Save(Target);
  assert.equal(Err, null);
  await Other.Db.Close();
  return Target;
}

function State(Paths) {
  return JSON.parse(fs.readFileSync(Paths.State, 'utf8'));
}

// --- Names ----------------------------------------------------------------------------

test('show file names and the extension', () => {
  assert.equal(SHOW_FILE_EXTENSION, 'showtrakflow');
  assert.equal(ShowFileDisplayName('/a/b/Main Stage.showtrakflow'), 'Main Stage');
  assert.equal(ShowFileDisplayName('C:\\Shows\\Main.SHOWTRAKFLOW'), 'Main');
  assert.equal(ShowFileDisplayName('/a/b/Old Show.ShowTrak'), 'Old Show', 'a 0.1 file');
  assert.equal(ShowFileDisplayName(null), '');
  assert.equal(WithShowFileExtension('/x/Main'), '/x/Main.showtrakflow');
  assert.equal(WithShowFileExtension('/x/Main.showtrakflow'), '/x/Main.showtrakflow');
});

// --- Save ------------------------------------------------------------------------------

test('Save writes the show, stamps this version, and remembers the file', async (t) => {
  const { Manager, Db, Bus, Paths, Show } = Setup(t);
  await AddFlow(Db, 'Walk In');
  const Target = Show('Main.showtrakflow');
  assert.deepEqual(await Manager.Save(Target), [null, 'Saved']);
  assert.deepEqual(await NamesIn(Target), ['Walk In']);
  assert.equal(await SavedWith(Target), VERSION);
  assert.equal(Manager.GetCurrentFilePath(), Target);
  assert.equal(Manager.HasUnsavedChanges(), false);
  assert.deepEqual(State(Paths), { CurrentFilePath: Target, Unsaved: false });
  assert.deepEqual(Bus.Of('ShowFileChanged'), [[Target]]);
  assert.deepEqual(Bus.Of('ShowFileSaved'), [[Target]]);
});

test('stamping the version is not itself an unsaved change', async (t) => {
  const { Manager, Show } = Setup(t);
  await Manager.Save(Show('a.showtrakflow'));
  assert.equal(Manager.HasUnsavedChanges(), false);
});

test('the unsaved flag is remembered, so a relaunch still knows', async (t) => {
  const First = Setup(t);
  await First.Manager.Save(First.Show('a.showtrakflow'));
  await AddFlow(First.Db, 'Not saved');
  assert.equal(State(First.Paths).Unsaved, true);
  await First.Db.Close();
  // The app closes without saving (autosave off) or is killed, and starts again.
  const Again = Setup(t, { Dir: First.Dir });
  assert.equal(Again.Manager.HasUnsavedChanges(), true);
  assert.equal(Again.Manager.GetCurrentFilePath(), First.Show('a.showtrakflow'));
});

test('Save As over another older show file backs that file up first', async (t) => {
  const { Manager, Db, Paths, Show } = Setup(t);
  const Old = await FileFromVersion(t, OLDER, ['Old'], Show('Old.showtrakflow'));
  await AddFlow(Db, 'New');
  assert.equal((await Manager.Save(Old))[0], null);
  assert.deepEqual(await NamesIn(Old), ['New']);
  const Backups = fs.readdirSync(Paths.Backups);
  assert.equal(Backups.length, 1);
  assert.match(Backups[0], /^Old \(v0\.2\.0\) \d{4}-\d\d-\d\d \d\d-\d\d-\d\d\.showtrakflow$/);
  assert.deepEqual(await NamesIn(path.join(Paths.Backups, Backups[0])), ['Old']);
});

test('saving over a file from this version (or a newer one) needs no backup', async (t) => {
  const { Manager, Paths, Show } = Setup(t);
  const Newer = await FileFromVersion(t, '0.9.0', ['X'], Show('Newer.showtrakflow'));
  assert.equal((await Manager.Save(Newer))[0], null);
  assert.equal(fs.existsSync(Paths.Backups), false);
});

// --- Open -----------------------------------------------------------------------------

test('RequestOpen opens a file this version saved straight away', async (t) => {
  const { Manager, Db, Bus, Show } = Setup(t);
  const File = await FileFromVersion(t, VERSION, ['Act One', 'Act Two'], Show('Show.showtrakflow'));
  await AddFlow(Db, 'Replaced');
  await Manager.Save(Show('Current.showtrakflow'));
  Bus.Clear();
  const [Err, Outcome] = await Manager.RequestOpen(File);
  assert.equal(Err, null);
  assert.deepEqual(Outcome, { Status: 'Opened', FilePath: File });
  assert.deepEqual(await NamesOpen(Db), ['Act One', 'Act Two']);
  assert.equal(Manager.GetCurrentFilePath(), File);
  assert.equal(Manager.HasUnsavedChanges(), false);
  assert.equal(Bus.Of('ReinitializeSystem').length, 1, 'every manager reloads the new show');
});

test('a file from a newer major version is refused, and the open show is left as it was', async (t) => {
  // Flow has not had a major version yet; the rule is what keeps one's files
  // from being edited, and saved over, by an older app that would drop what it
  // does not know.
  const { Manager, Db, Show } = Setup(t, { Version: '1.0.0' });
  const File = await FileFromVersion(t, '3.0.0', ['From the future'], Show('Newer.showtrakflow'));
  const Before = fs.readFileSync(File);
  await AddFlow(Db, 'Still here');
  const Current = Show('Current.showtrakflow');
  await Manager.Save(Current);
  const [Err, Outcome] = await Manager.RequestOpen(File);
  assert.equal(Outcome, null);
  assert.match(Err, /saved by a newer version of ShowTrak Flow \(v3\.0\.0\)\. Update/);
  assert.equal(Manager.GetCurrentFilePath(), Current);
  assert.deepEqual(await NamesOpen(Db), ['Still here']);
  assert.ok(fs.readFileSync(File).equals(Before), 'the newer file is never written');
});

test('a file with a newer schema is refused, even from the same major version', async (t) => {
  const { Manager, Show } = Setup(t);
  const File = await FileFromVersion(t, '0.9.0', ['Newer schema'], Show('Schema.showtrakflow'));
  await RawExec(File, ['PRAGMA user_version = 999']);
  const [Err] = await Manager.RequestOpen(File);
  assert.match(Err, /saved by a newer version/);
});

test('an older file is held for the operator, untouched, until they answer', async (t) => {
  const { Manager, Db, Bus, Show } = Setup(t);
  const File = await FileFromVersion(t, OLDER, ['Older'], Show('Older.showtrakflow'));
  const Before = fs.readFileSync(File);
  await AddFlow(Db, 'Still here');
  await Manager.Save(Show('Current.showtrakflow'));
  const [Err, Outcome] = await Manager.RequestOpen(File);
  assert.equal(Err, null);
  assert.deepEqual(Outcome, {
    Status: 'UpgradeRequired',
    Upgrade: {
      FilePath: File,
      FileName: 'Older.showtrakflow',
      FileVersion: OLDER,
      CurrentVersion: VERSION,
    },
  });
  assert.ok(fs.readFileSync(File).equals(Before));
  assert.equal(Bus.Of('ReinitializeSystem').length, 0);
  assert.deepEqual(await NamesOpen(Db), ['Still here']);
  // Nothing may save over it while the question is open.
  assert.deepEqual(await Manager.Save(File), ['Confirm the show file upgrade before saving', null]);
});

test('accepting the upgrade backs the file up, opens it and saves it as this version', async (t) => {
  const { Manager, Db, Paths, Show } = Setup(t);
  const File = await FileFromVersion(t, OLDER, ['Older'], Show('Older.showtrakflow'));
  await Manager.RequestOpen(File);
  const [Err, Result] = await Manager.AcceptUpgrade();
  assert.equal(Err, null);
  assert.equal(Result.FilePath, File);
  assert.deepEqual(await NamesIn(Result.BackupPath), ['Older']);
  assert.equal(path.dirname(Result.BackupPath), Paths.Backups);
  assert.equal(await SavedWith(File), VERSION);
  assert.equal(Manager.GetCurrentFilePath(), File);
  assert.equal(Manager.GetPendingUpgrade(), null);
  assert.deepEqual(await NamesOpen(Db), ['Older']);
});

test('declining an older file being opened leaves it, and the open show, alone', async (t) => {
  const { Manager, Db, Bus, Show } = Setup(t);
  const File = await FileFromVersion(t, OLDER, ['Older'], Show('Older.showtrakflow'));
  const Before = fs.readFileSync(File);
  const Current = Show('Current.showtrakflow');
  await AddFlow(Db, 'Working');
  await Manager.Save(Current);
  await AddFlow(Db, 'Unsaved');
  await Manager.RequestOpen(File);
  Bus.Clear();
  assert.deepEqual(await Manager.DeclineUpgrade(), [null, { Cleared: false }]);
  assert.ok(fs.readFileSync(File).equals(Before));
  assert.equal(Manager.GetCurrentFilePath(), Current);
  assert.deepEqual(await NamesOpen(Db), ['Working', 'Unsaved']);
  assert.equal(Manager.HasUnsavedChanges(), true);
  assert.equal(Bus.Of('ReinitializeSystem').length, 0);
});

test('declining the upgrade of the show left open clears it, keeping unsaved changes in Backups', async (t) => {
  const First = Setup(t, { Version: OLDER });
  const File = First.Show('Main.showtrakflow');
  await AddFlow(First.Db, 'Saved');
  await First.Manager.Save(File);
  await AddFlow(First.Db, 'Never saved');
  await First.Db.Close();
  const Before = fs.readFileSync(File);
  const Again = Setup(t, { Dir: First.Dir });
  await Again.Manager.CheckCurrentFile();
  assert.deepEqual(await Again.Manager.DeclineUpgrade(), [null, { Cleared: true }]);
  assert.ok(fs.readFileSync(File).equals(Before));
  assert.equal(Again.Manager.GetCurrentFilePath(), null);
  assert.equal(await Again.Db.HasData(), false);
  const [Kept] = fs.readdirSync(Again.Paths.Backups);
  assert.match(Kept, /^Main \(unsaved changes\) /);
  assert.deepEqual(await NamesIn(path.join(Again.Paths.Backups, Kept)), ['Saved', 'Never saved']);
});

test('answering with no upgrade waiting is an error', async (t) => {
  const { Manager } = Setup(t);
  assert.match((await Manager.AcceptUpgrade())[0], /No show file upgrade/);
  assert.match((await Manager.DeclineUpgrade())[0], /No show file upgrade/);
});

test('a file saved before versions were stamped counts as older', async (t) => {
  const { Manager, Show } = Setup(t);
  const Unstamped = Show('unstamped.showtrakflow');
  const Raw = Setup(t);
  await AddFlow(Raw.Db, 'Unstamped');
  await Raw.Db.SnapshotTo(Unstamped);
  await Raw.Db.Close();
  const [, Outcome] = await Manager.RequestOpen(Unstamped);
  assert.equal(Outcome.Status, 'UpgradeRequired');
  assert.equal(Outcome.Upgrade.FileVersion, null);
});

// A real 0.1 show file: its database as 0.1 saved it, tagged with the
// application id Server also uses, with no ShowFileInfo and no schema version.
async function ShowFileFrom01(FilePath, Labels) {
  await CreateLegacyDb(FilePath, {
    Patched: false,
    Statements: Labels.map((Label) => [
      'INSERT INTO Flows (Label, SortOrder, Timestamp, UpdatedAt) VALUES (?, 0, 1, 1)',
      [Label],
    ]),
  });
  return FilePath;
}

test('a show file from 0.1 is held for the operator like any older file, untouched', async (t) => {
  const { Manager, Show } = Setup(t);
  const File = await ShowFileFrom01(Show('Main.ShowTrak'), ['Monday']);
  const Before = fs.readFileSync(File);
  const [Err, Outcome] = await Manager.RequestOpen(File);
  assert.equal(Err, null, 'a 0.1 show must be openable');
  assert.deepEqual(Outcome, {
    Status: 'UpgradeRequired',
    Upgrade: {
      FilePath: File,
      FileName: 'Main.ShowTrak',
      FileVersion: null,
      CurrentVersion: VERSION,
    },
  });
  assert.ok(fs.readFileSync(File).equals(Before));
});

test('accepting the upgrade of a 0.1 show file backs it up, opens it and saves it as a new show file', async (t) => {
  const { Manager, Db, Paths, Show } = Setup(t);
  const File = await ShowFileFrom01(Show('Main.ShowTrak'), ['Monday', 'Tuesday']);
  const Before = fs.readFileSync(File);
  await Manager.RequestOpen(File);
  const [Err, Result] = await Manager.AcceptUpgrade();
  assert.equal(Err, null);
  assert.match(path.basename(Result.BackupPath), /^Main \(v0\.1\) .+\.showtrakflow$/);
  assert.equal(path.dirname(Result.BackupPath), Paths.Backups);
  assert.ok(fs.readFileSync(Result.BackupPath).equals(Before), 'the backup is the file as it was');
  assert.deepEqual(await NamesOpen(Db), ['Monday', 'Tuesday']);
  assert.equal(await SavedWith(File), VERSION);
  assert.equal(Manager.GetCurrentFilePath(), File);
});

test('a ShowTrak Server show file is refused when opened, and the open show is left as it was', async (t) => {
  const { Manager, Db, Show } = Setup(t);
  await AddFlow(Db, 'Mine');
  const Current = Show('Current.showtrakflow');
  await Manager.Save(Current);
  const Server = Show('Server.ShowTrak');
  await RawExec(Server, [
    'PRAGMA application_id = 0x53484f54',
    'CREATE TABLE Clients (UUID TEXT)',
    'CREATE TABLE Settings (Key TEXT)',
  ]);
  const [Err, Outcome] = await Manager.RequestOpen(Server);
  assert.match(Err, /ShowTrak Server show file/);
  assert.equal(Outcome, null);
  assert.equal(Manager.GetCurrentFilePath(), Current);
  assert.deepEqual(await NamesOpen(Db), ['Mine']);
});

test('a file that is not a show file is refused with a reason', async (t) => {
  const { Manager, Show } = Setup(t);
  const Bad = Show('notes.showtrakflow');
  fs.writeFileSync(Bad, 'hello');
  assert.deepEqual(await Manager.RequestOpen(Bad), [
    'The selected file is not a ShowTrak Flow show file',
    null,
  ]);
  assert.deepEqual(await Manager.RequestOpen(Show('missing.showtrakflow')), [
    'The show file does not exist',
    null,
  ]);
});

// --- New ---------------------------------------------------------------------------------

test('New empties the show and saves it straight away to its file', async (t) => {
  const { Manager, Db, Bus, Show } = Setup(t);
  await AddFlow(Db, 'Old show');
  await Manager.Save(Show('Old.showtrakflow'));
  Bus.Clear();
  const Target = Show('New Show.showtrakflow');
  assert.deepEqual(await Manager.New(Target), [null, 'New show created']);
  assert.deepEqual(await NamesIn(Target), []);
  assert.equal(Manager.GetCurrentFilePath(), Target);
  const Info = await RawAll(Target, 'SELECT Key, Value FROM ShowFileInfo ORDER BY Key');
  assert.deepEqual(Info, [
    { Key: 'CreatedWithVersion', Value: VERSION },
    { Key: 'SavedWithVersion', Value: VERSION },
  ]);
  assert.equal(Bus.Of('ReinitializeSystem').length, 1);
});

// --- Boot checks ----------------------------------------------------------------------------

test('CheckCurrentFile asks about the file left open, once, after an update', async (t) => {
  const First = Setup(t, { Version: OLDER });
  const File = First.Show('Main.showtrakflow');
  await AddFlow(First.Db, 'A');
  await First.Manager.Save(File);
  await First.Db.Close();
  // The app updates to VERSION and starts again on the same file.
  const Again = Setup(t, { Dir: First.Dir });
  const [Err, Upgrade] = await Again.Manager.CheckCurrentFile();
  assert.equal(Err, null);
  assert.equal(Upgrade.FileVersion, OLDER);
  // Accepted: backed up; the working show (with any unsaved changes) is kept and
  // the file is upgraded on its next save.
  const [AcceptErr] = await Again.Manager.AcceptUpgrade();
  assert.equal(AcceptErr, null);
  assert.equal(await SavedWith(File), OLDER, 'not rewritten yet');
  assert.equal((await Again.Manager.Save(File))[0], null);
  assert.equal(await SavedWith(File), VERSION);
  assert.deepEqual(await Again.Manager.CheckCurrentFile(), [null, null]);
});

test('CheckCurrentFile has nothing to ask about a file this version saved', async (t) => {
  const { Manager, Show } = Setup(t);
  await Manager.Save(Show('a.showtrakflow'));
  assert.deepEqual(await Manager.CheckCurrentFile(), [null, null]);
});

test('a show file that has gone missing clears the working show and forgets it', async (t) => {
  const First = Setup(t);
  const File = First.Show('Main.showtrakflow');
  await AddFlow(First.Db, 'A');
  await First.Manager.Save(File);
  await First.Db.Close();
  fs.unlinkSync(File);
  const Again = Setup(t, { Dir: First.Dir });
  assert.deepEqual(await Again.Manager.EnsureCurrentFileExists(), [
    null,
    { Missing: true, FilePath: File },
  ]);
  assert.equal(Again.Manager.GetCurrentFilePath(), null);
  assert.equal(await Again.Db.HasData(), false);
  assert.deepEqual(await Again.Manager.EnsureCurrentFileExists(), [null, { Missing: false }]);
});

test('a show from before show files is unsaved working data until saved', async (t) => {
  const { Manager, Db, Show } = Setup(t);
  assert.equal(await Manager.HasUnsavedWorkingData(), false, 'nothing there');
  await AddFlow(Db, 'From 0.1');
  assert.equal(await Manager.HasUnsavedWorkingData(), true);
  await Manager.Save(Show('Kept.showtrakflow'));
  assert.equal(await Manager.HasUnsavedWorkingData(), false);
});

test('machine settings an older version kept in the database are not show data', async (t) => {
  const { Manager, Db } = Setup(t);
  await Db.Run("INSERT INTO Settings (Key, Value) VALUES ('SYSTEM_UPDATE_CHANNEL', 'Beta')");
  assert.equal(await Manager.HasUnsavedWorkingData(), false);
  await Db.Run("INSERT INTO Settings (Key, Value) VALUES ('OSC_PORT', 9000)");
  assert.equal(
    await Manager.HasUnsavedWorkingData(),
    false,
    'network settings are machine settings'
  );
  await Db.Run("INSERT INTO Settings (Key, Value) VALUES ('NOTIFY_OSC_DEBUG', 1)");
  assert.equal(await Manager.HasUnsavedWorkingData(), true, 'a show setting is');
});

// --- Review fixes: nothing is lost to a race, a prompt or a missing file --------------

test('a show never saved to a file cannot be replaced by Open or New', async (t) => {
  const { Manager, Db, Show } = Setup(t);
  const File = await FileFromVersion(t, VERSION, ['Other'], Show('Other.showtrakflow'));
  await AddFlow(Db, 'From 0.1');
  const Expected = 'Save the current show to a show file first (Save Show File As).';
  assert.deepEqual(await Manager.RequestOpen(File), [Expected, null]);
  assert.deepEqual(await Manager.New(Show('New.showtrakflow')), [Expected, null]);
  assert.deepEqual(await NamesOpen(Db), ['From 0.1']);
});

test('an autosave queued behind an Open saves the show that is open when it runs', async (t) => {
  const { Manager, Db, Show } = Setup(t);
  const A = Show('A.showtrakflow');
  await AddFlow(Db, 'A1');
  await Manager.Save(A);
  await AddFlow(Db, 'A2 (unsaved)');
  const B = await FileFromVersion(t, VERSION, ['B1'], Show('B.showtrakflow'));
  // Both start together: the Open first, then the autosave.
  const Opening = Manager.RequestOpen(B);
  const Saving = Manager.SaveCurrent({ OnlyIfUnsaved: true });
  await Opening;
  assert.deepEqual(await Saving, [null, null], 'B has no changes: nothing to save');
  assert.deepEqual(await NamesIn(A), ['A1'], "A is never overwritten with B's flows");
  assert.equal(Manager.GetCurrentFilePath(), B);
});

test('saves that overlap run one after the other and both succeed', async (t) => {
  const { Manager, Db, Show } = Setup(t);
  await AddFlow(Db, 'A');
  const Target = Show('Main.showtrakflow');
  await Manager.Save(Target);
  await AddFlow(Db, 'B');
  const Results = await Promise.all([
    Manager.SaveCurrent(),
    Manager.SaveCurrent(),
    Manager.Save(Target),
  ]);
  assert.deepEqual(
    Results.map(([Err]) => Err),
    [null, null, null]
  );
  assert.deepEqual(await NamesIn(Target), ['A', 'B']);
});

test('SaveCurrent does nothing with no file open, or with an upgrade waiting', async (t) => {
  const { Manager, Show } = Setup(t);
  assert.deepEqual(await Manager.SaveCurrent(), [null, null]);
  const Old = await FileFromVersion(t, OLDER, ['Old'], Show('Old.showtrakflow'));
  await Manager.Save(Show('Current.showtrakflow'));
  await Manager.RequestOpen(Old);
  assert.deepEqual(await Manager.SaveCurrent(), [null, null]);
});

test('Open runs the show loader before it returns, inside the lock', async (t) => {
  const { Manager, Db, Show } = Setup(t);
  await Manager.Save(Show('Current.showtrakflow'));
  const B = await FileFromVersion(t, VERSION, ['B1'], Show('B.showtrakflow'));
  const Seen = [];
  Manager.SetShowLoader(async () => {
    Seen.push(await NamesOpen(Db));
  });
  await Manager.RequestOpen(B);
  assert.deepEqual(Seen, [['B1']]);
});

test('a show file gone missing with unsaved changes keeps them in Backups first', async (t) => {
  const First = Setup(t);
  const File = First.Show('Main.showtrakflow');
  await AddFlow(First.Db, 'Saved');
  await First.Manager.Save(File);
  await AddFlow(First.Db, 'Unsaved');
  await First.Db.Close();
  fs.unlinkSync(File);
  const Back = Setup(t, { Dir: First.Dir });
  const [Err, Result] = await Back.Manager.EnsureCurrentFileExists();
  assert.equal(Err, null);
  assert.equal(Result.Missing, true);
  const [Kept] = fs.readdirSync(Back.Paths.Backups);
  assert.match(Kept, /^Main \(unsaved changes\) /);
  assert.deepEqual(await NamesIn(path.join(Back.Paths.Backups, Kept)), ['Saved', 'Unsaved']);
  assert.ok(
    Back.Bus.Of('Notify').some(([Message]) => /Backups folder/.test(Message)),
    'the operator is told where'
  );
});

test('a new show starts with no settings of its own (network settings belong to the machine)', async (t) => {
  const { Manager, Db, Show } = Setup(t);
  await Db.Run(
    "INSERT INTO Settings (Key, Value) VALUES ('OSC_PORT', 9000), ('WEBUI_PASSWORD_PROTECTION_ENABLED', 1), ('WEBUI_PASSWORD', '1234'), ('NOTIFY_OSC_DEBUG', 1)"
  );
  await Manager.Save(Show('Old.showtrakflow'));
  const Target = Show('New.showtrakflow');
  await Manager.New(Target);
  assert.deepEqual(await RawAll(Target, 'SELECT Key, Value FROM Settings ORDER BY Key'), []);
});

test('a new show in a folder that cannot be written to leaves the open show as it was', async (t) => {
  const { Manager, Db, Show } = Setup(t);
  await AddFlow(Db, 'Kept');
  const Old = Show('Old.showtrakflow');
  await Manager.Save(Old);
  // A file where the folder should be: nothing can be created inside it.
  const Blocked = Show('Blocked');
  fs.writeFileSync(Blocked, '');
  const [Err] = await Manager.New(path.join(Blocked, 'New.showtrakflow'));
  assert.match(Err, /cannot be saved there/);
  assert.equal(Manager.GetCurrentFilePath(), Old);
  assert.deepEqual(await NamesOpen(Db), ['Kept']);
});

test('state.json is written whole, through a temp file', async (t) => {
  const { Manager, Paths, Show } = Setup(t);
  await Manager.Save(Show('a.showtrakflow'));
  assert.equal(fs.existsSync(`${Paths.State}.tmp`), false);
  assert.deepEqual(State(Paths).CurrentFilePath, Show('a.showtrakflow'));
});
