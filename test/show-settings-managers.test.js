// The managers behind Show Settings: flag definitions (FlagManager), remote
// users (RemoteUsersManager) and the show's colour palette (ShowColoursManager).
// Each is an ordered list in the show with its own validation messages and its
// own announcement on the broadcast bus. Run over a real temp database. What the
// renderer may send is checked before it gets here (main/registrars); these
// check what each manager does with it and what it refuses itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { QuietLogs, OpenShow, TempDir, WithinMs } = require('./helpers/data-helpers');
QuietLogs();

const Show = require('../dist/common/show');
const { CreateWorkingDatabase } = require('../dist/Modules/DB');
const { CreateShowColoursManager } = require('../dist/Modules/ShowColoursManager');

const Labels = (List) => List.map((Item) => Item.Label);

// --- Flags -------------------------------------------------------------------

test('a new show has no flags', async (t) => {
  assert.deepEqual(await OpenShow(t).Flags.GetAll(), []);
});

test('Create makes a flag with the default icon and colour, at the end, and announces the list', async (t) => {
  const { Flags, Bus } = OpenShow(t);
  const [Err, Flag] = await Flags.Create({ Label: 'Fog' });
  assert.equal(Err, null);
  assert.deepEqual(
    [Flag.Label, Flag.Icon, Flag.Colour, Flag.SortOrder],
    ['Fog', Show.DEFAULT_FLAG_ICON, Show.DEFAULT_FLAG_COLOUR, 0]
  );
  const [, Strobe] = await Flags.Create({ Label: 'Strobe', Icon: 'lightning', Colour: '#FDD835' });
  assert.deepEqual([Strobe.Icon, Strobe.Colour, Strobe.SortOrder], ['lightning', '#FDD835', 1]);
  const Announced = Bus.Of('FlagsUpdated');
  assert.equal(Announced.length, 2);
  assert.deepEqual(Labels(Announced[1][0]), ['Fog', 'Strobe']);
});

test('Create needs a flag label, and announces nothing when it refuses', async (t) => {
  const { Flags, Bus } = OpenShow(t);
  assert.deepEqual(await Flags.Create({}), ['A flag label is required', null]);
  assert.deepEqual(await Flags.Create({ Label: '' }), ['A flag label is required', null]);
  assert.deepEqual(Bus.Emitted, []);
});

test('Update changes only what the patch holds; one that is not there is "Flag not found"', async (t) => {
  const { Flags, Bus } = OpenShow(t);
  const [, Flag] = await Flags.Create({ Label: 'Fog', Icon: 'cloud', Colour: '#999999' });
  Bus.Clear();
  const [Err, Changed] = await Flags.Update(Flag.FlagID, { Label: 'Smoke' });
  assert.equal(Err, null);
  assert.deepEqual([Changed.Label, Changed.Icon, Changed.Colour], ['Smoke', 'cloud', '#999999']);
  assert.equal(Bus.Of('FlagsUpdated').length, 1);
  Bus.Clear();
  assert.deepEqual(await Flags.Update(404, { Label: 'x' }), ['Flag not found', null]);
  assert.deepEqual(Bus.Emitted, []);
});

test('Delete and Reorder keep the flags in order, and say when there is nothing to delete', async (t) => {
  const { Flags, Bus } = OpenShow(t);
  const [, A] = await Flags.Create({ Label: 'A' });
  const [, B] = await Flags.Create({ Label: 'B' });
  const [, C] = await Flags.Create({ Label: 'C' });
  assert.deepEqual(await Flags.Delete(B.FlagID), [null, true]);
  assert.deepEqual(Labels(await Flags.GetAll()), ['A', 'C']);
  await Flags.Create({ Label: 'D' });
  assert.deepEqual(Labels(await Flags.GetAll()), ['A', 'C', 'D']);
  Bus.Clear();
  assert.deepEqual(await Flags.Reorder([C.FlagID, A.FlagID]), [null, true]);
  assert.deepEqual(Labels(await Flags.GetAll()), ['C', 'A', 'D']);
  assert.deepEqual(Labels(Bus.Of('FlagsUpdated')[0][0]), ['C', 'A', 'D']);
  Bus.Clear();
  assert.deepEqual(await Flags.Delete(B.FlagID), ['Flag not found', null]);
  assert.deepEqual(Bus.Emitted, []);
});

test('a group keeps its own copy of a flag, so changing or deleting the definition leaves it alone', async (t) => {
  const { Flags, Flows, Queue } = OpenShow(t);
  const [, Flag] = await Flags.Create({ Label: 'Fog', Icon: 'cloud', Colour: '#999999' });
  const [, Flow] = await Flows.Create({ Label: 'Monday' });
  const Copy = { Label: Flag.Label, Icon: Flag.Icon, Colour: Flag.Colour };
  await Flows.CreateGroup(Flow.FlowID, { Label: 'Act', Flags: [Copy] });
  await Queue.LoadFlow(Flow.FlowID);
  await Flags.Update(Flag.FlagID, { Label: 'Smoke', Colour: '#000000' });
  await Flags.Delete(Flag.FlagID);
  assert.deepEqual((await Flows.GetGroups(Flow.FlowID))[1][0].Flags, [Copy]);
  assert.deepEqual((await Queue.GetAll())[0].Flags, [Copy]);
});

test('a flag stored without a colour or icon (as 0.1 could) reads with the defaults', async (t) => {
  const { Flags, Db } = OpenShow(t);
  await Db.Run(
    "INSERT INTO FlagDefinitions (Label, Icon, Colour, SortOrder, Timestamp, UpdatedAt) VALUES ('Old', '', NULL, 0, 1, 1)"
  );
  const [Flag] = await Flags.GetAll();
  assert.deepEqual([Flag.Icon, Flag.Colour], [Show.DEFAULT_FLAG_ICON, Show.DEFAULT_FLAG_COLOUR]);
});

test('Reload reads the newly opened show and announces its flags', async (t) => {
  const { Flags, Db, Bus } = OpenShow(t);
  await Flags.Create({ Label: 'Old show flag' });
  await Db.Run("UPDATE FlagDefinitions SET Label = 'New show flag'");
  Bus.Clear();
  await Flags.Reload();
  assert.deepEqual(Labels(await Flags.GetAll()), ['New show flag']);
  assert.deepEqual(Labels(Bus.Of('FlagsUpdated')[0][0]), ['New show flag']);
});

// --- Remote users ------------------------------------------------------------

test('a new show has no remote users', async (t) => {
  assert.deepEqual(await OpenShow(t).RemoteUsers.GetAll(), []);
});

test('Create makes a user with the default icon and colour, not an admin, and announces the list', async (t) => {
  const { RemoteUsers, Bus } = OpenShow(t);
  const [Err, User] = await RemoteUsers.Create({ Username: 'dsm', Pin: '1234' });
  assert.equal(Err, null);
  assert.deepEqual(
    [User.Username, User.Pin, User.IsAdmin, User.Icon, User.Colour, User.SortOrder],
    ['dsm', '1234', false, Show.DEFAULT_REMOTE_USER_ICON, Show.DEFAULT_REMOTE_USER_COLOUR, 0]
  );
  const [, Admin] = await RemoteUsers.Create({
    Username: 'sm',
    Pin: '0000',
    IsAdmin: true,
    Icon: 'star',
    Colour: '#E53935',
  });
  assert.deepEqual(
    [Admin.IsAdmin, Admin.Icon, Admin.Colour, Admin.SortOrder],
    [true, 'star', '#E53935', 1]
  );
  const Announced = Bus.Of('RemoteUsersUpdated');
  assert.equal(Announced.length, 2);
  assert.deepEqual(
    Announced[1][0].map((U) => U.Username),
    ['dsm', 'sm']
  );
});

test('Create needs a username and a PIN, and announces nothing when it refuses', async (t) => {
  const { RemoteUsers, Bus } = OpenShow(t);
  assert.deepEqual(await RemoteUsers.Create({ Pin: '1234' }), ['A username is required', null]);
  assert.deepEqual(await RemoteUsers.Create({ Username: '', Pin: '1234' }), [
    'A username is required',
    null,
  ]);
  assert.deepEqual(await RemoteUsers.Create({ Username: 'dsm' }), [
    'A 4-digit PIN is required',
    null,
  ]);
  assert.deepEqual(await RemoteUsers.Create({ Username: 'dsm', Pin: '' }), [
    'A 4-digit PIN is required',
    null,
  ]);
  assert.deepEqual(Bus.Emitted, []);
});

test('Update changes the fields in the patch, and toggles the admin flag both ways', async (t) => {
  const { RemoteUsers, Bus } = OpenShow(t);
  const [, User] = await RemoteUsers.Create({ Username: 'dsm', Pin: '1234' });
  Bus.Clear();
  const [, Admin] = await RemoteUsers.Update(User.RemoteUserID, { IsAdmin: true, Pin: '9999' });
  assert.deepEqual([Admin.IsAdmin, Admin.Pin, Admin.Username], [true, '9999', 'dsm']);
  const [, Back] = await RemoteUsers.Update(User.RemoteUserID, { IsAdmin: false });
  assert.equal(Back.IsAdmin, false);
  const [, Untouched] = await RemoteUsers.Update(User.RemoteUserID, { Username: 'dsm2' });
  assert.deepEqual([Untouched.IsAdmin, Untouched.Pin], [false, '9999'], 'what is not sent is kept');
  assert.equal(Bus.Of('RemoteUsersUpdated').length, 3);
  Bus.Clear();
  assert.deepEqual(await RemoteUsers.Update(404, { Username: 'x' }), [
    'Remote user not found',
    null,
  ]);
  assert.deepEqual(Bus.Emitted, []);
});

test('Delete removes a user, keeps the order of the rest, and a new one goes last', async (t) => {
  const { RemoteUsers, Bus } = OpenShow(t);
  await RemoteUsers.Create({ Username: 'a', Pin: '1111' });
  const [, B] = await RemoteUsers.Create({ Username: 'b', Pin: '2222' });
  await RemoteUsers.Create({ Username: 'c', Pin: '3333' });
  Bus.Clear();
  assert.deepEqual(await RemoteUsers.Delete(B.RemoteUserID), [null, true]);
  await RemoteUsers.Create({ Username: 'd', Pin: '4444' });
  assert.deepEqual(
    (await RemoteUsers.GetAll()).map((U) => U.Username),
    ['a', 'c', 'd']
  );
  assert.equal(Bus.Of('RemoteUsersUpdated').length, 2);
  assert.deepEqual(await RemoteUsers.Delete(B.RemoteUserID), ['Remote user not found', null]);
});

test('a user stored without an icon or colour (as 0.1 could) reads with the defaults', async (t) => {
  const { RemoteUsers, Db } = OpenShow(t);
  await Db.Run(
    "INSERT INTO RemoteUsers (Username, Pin, IsAdmin, SortOrder, Timestamp, UpdatedAt) VALUES ('old', '1234', 1, 0, 1, 1)"
  );
  const [User] = await RemoteUsers.GetAll();
  assert.deepEqual(
    [User.IsAdmin, User.Icon, User.Colour],
    [true, Show.DEFAULT_REMOTE_USER_ICON, Show.DEFAULT_REMOTE_USER_COLOUR]
  );
});

test('a PIN never reaches the log file', async (t) => {
  const Logger = require('../dist/Modules/Logger');
  const { Manager: AppData } = require('../dist/Modules/AppData');
  const { RemoteUsers } = OpenShow(t);
  const [, User] = await RemoteUsers.Create({ Username: 'dsm', Pin: '7391' });
  await RemoteUsers.Update(User.RemoteUserID, { Pin: '8420' });
  await RemoteUsers.Update(404, { Pin: '5566' });
  await RemoteUsers.Delete(User.RemoteUserID);
  await Logger.flushLogWrites();
  const Dir = AppData.GetLogsDirectory();
  const Text = fs.existsSync(Dir)
    ? fs
        .readdirSync(Dir)
        .map((Name) => fs.readFileSync(path.join(Dir, Name), 'utf8'))
        .join('\n')
    : '';
  for (const Pin of ['7391', '8420', '5566']) assert.doesNotMatch(Text, new RegExp(Pin));
});

test('Reload reads the newly opened show and announces its users', async (t) => {
  const { RemoteUsers, Db, Bus } = OpenShow(t);
  await RemoteUsers.Create({ Username: 'old', Pin: '1111' });
  await Db.Run("UPDATE RemoteUsers SET Username = 'new'");
  Bus.Clear();
  await RemoteUsers.Reload();
  assert.deepEqual(
    (await RemoteUsers.GetAll()).map((U) => U.Username),
    ['new']
  );
  assert.equal(Bus.Of('RemoteUsersUpdated').length, 1);
});

// --- Show colours ------------------------------------------------------------

test('a new show has the default palette, in order', async (t) => {
  const { Colours } = OpenShow(t);
  const All = await Colours.GetAll();
  assert.deepEqual(
    All.map((C) => [C.Label, C.Colour]),
    Show.DEFAULT_SHOW_COLOURS.map((C) => [C.Label, C.Colour])
  );
  assert.deepEqual(
    All.map((C) => C.SortOrder),
    [0, 1, 2, 3, 4, 5, 6]
  );
});

test('the defaults are put in once, however many ask at the same time', async (t) => {
  const { Colours, Bus } = OpenShow(t);
  await Promise.all([
    Colours.GetAll(),
    Colours.GetAll(),
    Colours.Create({ Label: 'Mine', Colour: '#123456' }),
  ]);
  const All = await Colours.GetAll();
  assert.equal(All.length, Show.DEFAULT_SHOW_COLOURS.length + 1);
  assert.equal(Bus.Of('ShowColoursUpdated').length, 1, 'filling in the defaults is not announced');
});

test('putting in the default palette does not make the show unsaved', async (t) => {
  const Temp = TempDir('st-flow-colours-');
  const Working = CreateWorkingDatabase(() => path.join(Temp.Dir, 'Storage', 'DB.sqlite'));
  t.after(async () => {
    await WithinMs(Working.Close(), 2000);
    Temp.cleanup();
  });
  const Colours = OpenShowColours(Working);
  assert.equal((await Colours.GetAll()).length, 7);
  assert.equal(Working.HasUnsavedChanges(), false, 'every show has a palette');
  await Colours.Create({ Label: 'Mine', Colour: '#123456' });
  assert.equal(Working.HasUnsavedChanges(), true, 'a change anyone made does');
});

function OpenShowColours(Db) {
  return CreateShowColoursManager({ Db, Broadcast: { emit() {} } });
}

test('a palette that is already there is kept, and not topped up with the defaults', async (t) => {
  const { Colours, Db } = OpenShow(t);
  await Db.Run(
    "INSERT INTO ShowColours (Label, Colour, SortOrder, Timestamp, UpdatedAt) VALUES ('House Blue', '#0000FF', 0, 1, 1)"
  );
  assert.deepEqual(Labels(await Colours.GetAll()), ['House Blue']);
});

test('Create adds a colour at the end, needs a label and a colour, and announces', async (t) => {
  const { Colours, Bus } = OpenShow(t);
  await Colours.GetAll();
  Bus.Clear();
  assert.deepEqual(await Colours.Create({ Colour: '#123456' }), [
    'A colour label is required',
    null,
  ]);
  assert.deepEqual(await Colours.Create({ Label: 'Mine' }), ['A colour is required', null]);
  assert.deepEqual(await Colours.Create({ Label: '', Colour: '#123456' }), [
    'A colour label is required',
    null,
  ]);
  assert.deepEqual(Bus.Emitted, []);
  const [Err, Colour] = await Colours.Create({ Label: 'Mine', Colour: '#123456' });
  assert.equal(Err, null);
  assert.deepEqual([Colour.Label, Colour.Colour, Colour.SortOrder], ['Mine', '#123456', 7]);
  assert.deepEqual(Labels(Bus.Of('ShowColoursUpdated')[0][0]).at(-1), 'Mine');
});

test('Update changes a colour; one that is not there is "Show colour not found"', async (t) => {
  const { Colours, Bus } = OpenShow(t);
  const [First] = await Colours.GetAll();
  Bus.Clear();
  const [Err, Changed] = await Colours.Update(First.ShowColourID, { Label: 'Signal red' });
  assert.equal(Err, null);
  assert.deepEqual([Changed.Label, Changed.Colour], ['Signal red', First.Colour]);
  assert.equal(Bus.Of('ShowColoursUpdated').length, 1);
  assert.deepEqual(await Colours.Update(404, { Label: 'x' }), ['Show colour not found', null]);
});

test('changing the palette does not recolour anything that already uses a colour', async (t) => {
  const { Colours, Flows, Scenes } = OpenShow(t);
  const [Red] = await Colours.GetAll();
  const [, Flow] = await Flows.Create({ Label: 'Monday' });
  await Flows.CreateGroup(Flow.FlowID, { Label: 'Act', Colour: Red.Colour });
  const [, Scene] = await Scenes.Create({ Label: 'Stage', Colour: Red.Colour });
  await Colours.Update(Red.ShowColourID, { Colour: '#000000' });
  await Colours.Delete(Red.ShowColourID);
  assert.equal((await Flows.GetGroups(Flow.FlowID))[1][0].Colour, Red.Colour);
  assert.equal((await Scenes.Get(Scene.SceneID)).Colour, Red.Colour);
});

test('Delete removes a colour and keeps the order, but never the last one', async (t) => {
  const { Colours, Bus } = OpenShow(t);
  const All = await Colours.GetAll();
  Bus.Clear();
  for (const Colour of All.slice(0, -1)) {
    assert.deepEqual(await Colours.Delete(Colour.ShowColourID), [null, true]);
  }
  const Last = All.at(-1);
  assert.deepEqual(Labels(await Colours.GetAll()), [Last.Label]);
  assert.equal(Bus.Of('ShowColoursUpdated').length, All.length - 1);
  Bus.Clear();
  assert.deepEqual(await Colours.Delete(Last.ShowColourID), [
    'At least one show colour is required',
    null,
  ]);
  assert.deepEqual(Labels(await Colours.GetAll()), [Last.Label]);
  assert.deepEqual(Bus.Emitted, []);
});

test('deleting a colour that is not there is "Show colour not found"', async (t) => {
  const { Colours } = OpenShow(t);
  assert.deepEqual(await Colours.Delete(404), ['Show colour not found', null]);
});

test('Reset puts the default palette back in place of whatever is there, and announces', async (t) => {
  const { Colours, Bus } = OpenShow(t);
  const All = await Colours.GetAll();
  for (const C of All.slice(0, 5)) await Colours.Delete(C.ShowColourID);
  await Colours.Create({ Label: 'Mine', Colour: '#123456' });
  Bus.Clear();
  assert.deepEqual(await Colours.Reset(), [null, true]);
  assert.deepEqual(
    (await Colours.GetAll()).map((C) => [C.Label, C.Colour]),
    Show.DEFAULT_SHOW_COLOURS.map((C) => [C.Label, C.Colour])
  );
  assert.equal(Bus.Of('ShowColoursUpdated').length, 1);
});

test('Reset is all or nothing: if the defaults cannot be written the palette is kept', async (t) => {
  const { Colours, Db, Bus } = OpenShow(t);
  await Colours.GetAll();
  // A table that no longer takes the defaults' Colour.
  await Db.Run('DROP TABLE ShowColours');
  await Db.Run(
    'CREATE TABLE ShowColours (ShowColourID INTEGER PRIMARY KEY AUTOINCREMENT, Label TEXT NOT NULL, SortOrder INTEGER NOT NULL DEFAULT 0, Timestamp BIGINT(11) NOT NULL, UpdatedAt BIGINT(11) NOT NULL)'
  );
  Bus.Clear();
  assert.deepEqual(await Colours.Reset(), ['Failed to reset the show colours', null]);
  assert.deepEqual(Bus.Emitted, []);
});

test('Reload reads the newly opened show, and fills in the defaults when it has no palette', async (t) => {
  const { Colours, Db, Bus } = OpenShow(t);
  await Colours.GetAll();
  await Db.Run('DELETE FROM ShowColours');
  Bus.Clear();
  await Colours.Reload();
  assert.equal((await Colours.GetAll()).length, Show.DEFAULT_SHOW_COLOURS.length);
  assert.equal(Bus.Of('ShowColoursUpdated').length, 1);
  await Db.Run('DELETE FROM ShowColours');
  await Db.Run(
    "INSERT INTO ShowColours (Label, Colour, SortOrder, Timestamp, UpdatedAt) VALUES ('Other show', '#ABCDEF', 0, 1, 1)"
  );
  await Colours.Reload();
  assert.deepEqual(Labels(await Colours.GetAll()), ['Other show']);
});

test('the palette names 0.1 gave its defaults are replaced by the new defaults, not kept beside them', async (t) => {
  const { CreateLegacyDb } = require('./helpers/legacy-db');
  const { CreateDatabase } = require('../dist/Modules/DB');
  const Temp = TempDir('st-flow-colours01-');
  const FilePath = path.join(Temp.Dir, 'DB.sqlite');
  const Stamp = '1, 1';
  await CreateLegacyDb(FilePath, {
    Statements: ['Primary Blue', 'Sun Amber', 'Emerald', 'Crimson'].map(
      (Label, Index) =>
        `INSERT INTO ShowColours (Label, Colour, SortOrder, Timestamp, UpdatedAt) VALUES ('${Label}', '#123456', ${Index}, ${Stamp})`
    ),
  });
  const Db = CreateDatabase(FilePath);
  t.after(async () => {
    await WithinMs(Db.Close(), 2000);
    Temp.cleanup();
  });
  const Colours = OpenShowColours(Db);
  assert.deepEqual(
    Labels(await Colours.GetAll()),
    Show.DEFAULT_SHOW_COLOURS.map((C) => C.Label)
  );
});

test('a manager built over the same database reads the palette the first one saved', async (t) => {
  const { Colours, Db, Bus, Lock } = OpenShow(t);
  await Colours.Create({ Label: 'Mine', Colour: '#123456' });
  const Again = CreateShowColoursManager({ Db, Broadcast: Bus, Lock });
  assert.equal(Labels(await Again.GetAll()).at(-1), 'Mine');
});
