// Test helper: a real ShowTrak Flow 0.1 database, built with the raw sqlite3
// driver (never the app's DB module), exactly as 0.1 left it on disk.
//
// 0.1 was plain JavaScript and kept no version number: its tables were taken
// from src/Modules/DB/schema.js at the 0.1 release, it patched later columns in
// on every start, and it tagged the file with SQLite's application_id "SHOT"
// (0x53484f54, the same number ShowTrak Server uses). A 0.1 working database is
// therefore a file with user_version 0, which is how the new code finds it.
const { RawExec } = require('./data-helpers');

// The application_id 0.1 stamped on every database and show file it wrote.
const LEGACY_APPLICATION_ID = 0x53484f54;

// The tables as 0.1's first release created them. The columns it later patched
// in (see PATCHED_COLUMNS) are missing here: a database from before the patch.
const ORIGINAL = {
  Settings: 'CREATE TABLE IF NOT EXISTS `Settings` (Key TEXT PRIMARY KEY, Value BLOB)',
  AlertRules: `CREATE TABLE IF NOT EXISTS AlertRules (
    RuleID INTEGER PRIMARY KEY AUTOINCREMENT, Title TEXT NOT NULL, Scope TEXT NOT NULL,
    TriggerType TEXT NOT NULL, TriggerConfig TEXT, Actions TEXT NOT NULL,
    Enabled INTEGER NOT NULL DEFAULT 1, Timestamp BIGINT(11) NOT NULL, UpdatedAt BIGINT(11) NOT NULL)`,
  AlertHistory: `CREATE TABLE IF NOT EXISTS AlertHistory (
    HistoryID INTEGER PRIMARY KEY AUTOINCREMENT, RuleID INTEGER NOT NULL,
    TriggerType TEXT NOT NULL, TriggerSource TEXT NOT NULL, Context TEXT, Result TEXT,
    Timestamp BIGINT(11) NOT NULL)`,
  Flows: `CREATE TABLE IF NOT EXISTS Flows (
    FlowID INTEGER PRIMARY KEY AUTOINCREMENT, Label TEXT NOT NULL,
    SortOrder INTEGER NOT NULL DEFAULT 0, Timestamp BIGINT(11) NOT NULL, UpdatedAt BIGINT(11) NOT NULL)`,
  FlowGroups: `CREATE TABLE IF NOT EXISTS FlowGroups (
    RowID INTEGER PRIMARY KEY AUTOINCREMENT, FlowID INTEGER NOT NULL, GroupID TEXT NOT NULL,
    Label TEXT NOT NULL, Time TEXT, Colour TEXT, Notes TEXT NOT NULL DEFAULT '[]',
    Flags TEXT NOT NULL DEFAULT '[]', SortOrder INTEGER NOT NULL DEFAULT 0,
    Timestamp BIGINT(11) NOT NULL, UpdatedAt BIGINT(11) NOT NULL)`,
  Scenes: `CREATE TABLE IF NOT EXISTS Scenes (
    SceneID INTEGER PRIMARY KEY AUTOINCREMENT, Label TEXT NOT NULL, Duration INTEGER,
    Milestones TEXT NOT NULL DEFAULT '[]', SortOrder INTEGER NOT NULL DEFAULT 0,
    Timestamp BIGINT(11) NOT NULL, UpdatedAt BIGINT(11) NOT NULL)`,
  CustomChatRooms: `CREATE TABLE IF NOT EXISTS CustomChatRooms (
    CustomChatRoomID INTEGER PRIMARY KEY AUTOINCREMENT, Label TEXT NOT NULL, Colour TEXT NOT NULL,
    Icon TEXT NOT NULL, SortOrder INTEGER NOT NULL DEFAULT 0, Timestamp BIGINT(11) NOT NULL,
    UpdatedAt BIGINT(11) NOT NULL)`,
  ChatMessages: `CREATE TABLE IF NOT EXISTS ChatMessages (
    MessageID INTEGER PRIMARY KEY AUTOINCREMENT, RoomType TEXT NOT NULL, RoomID INTEGER NOT NULL,
    AuthorLabel TEXT NOT NULL, AuthorIcon TEXT NOT NULL, AuthorColour TEXT NOT NULL,
    Message TEXT NOT NULL, Timestamp BIGINT(11) NOT NULL)`,
  FlagDefinitions: `CREATE TABLE IF NOT EXISTS FlagDefinitions (
    FlagID INTEGER PRIMARY KEY AUTOINCREMENT, Label TEXT NOT NULL, Icon TEXT NOT NULL,
    SortOrder INTEGER NOT NULL DEFAULT 0, Timestamp BIGINT(11) NOT NULL, UpdatedAt BIGINT(11) NOT NULL)`,
  RemoteUsers: `CREATE TABLE IF NOT EXISTS RemoteUsers (
    RemoteUserID INTEGER PRIMARY KEY AUTOINCREMENT, Username TEXT NOT NULL, Pin TEXT NOT NULL,
    IsAdmin INTEGER NOT NULL DEFAULT 0, SortOrder INTEGER NOT NULL DEFAULT 0,
    Timestamp BIGINT(11) NOT NULL, UpdatedAt BIGINT(11) NOT NULL)`,
  ShowColours: `CREATE TABLE IF NOT EXISTS ShowColours (
    ShowColourID INTEGER PRIMARY KEY AUTOINCREMENT, Label TEXT NOT NULL, Colour TEXT NOT NULL,
    SortOrder INTEGER NOT NULL DEFAULT 0, Timestamp BIGINT(11) NOT NULL, UpdatedAt BIGINT(11) NOT NULL)`,
  QueueGroups: `CREATE TABLE IF NOT EXISTS QueueGroups (
    InstanceID INTEGER PRIMARY KEY AUTOINCREMENT, GroupID TEXT NOT NULL, Label TEXT NOT NULL,
    Time TEXT, Colour TEXT, Notes TEXT NOT NULL DEFAULT '[]', Flags TEXT NOT NULL DEFAULT '[]',
    Location TEXT NOT NULL DEFAULT 'QUEUE', SceneID INTEGER, SortOrder INTEGER NOT NULL DEFAULT 0,
    SourceFlowID INTEGER, Timestamp BIGINT(11) NOT NULL, UpdatedAt BIGINT(11) NOT NULL)`,
};

// What 0.1 added on every start to a table made without them (its Migrations list).
const PATCHED_COLUMNS = [
  'ALTER TABLE FlagDefinitions ADD COLUMN Colour TEXT',
  'ALTER TABLE RemoteUsers ADD COLUMN Colour TEXT',
  'ALTER TABLE RemoteUsers ADD COLUMN Icon TEXT',
  'ALTER TABLE Scenes ADD COLUMN HasChatRoom INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE Scenes ADD COLUMN MaxGroups INTEGER',
  'ALTER TABLE Scenes ADD COLUMN TimerStartedAt BIGINT(11)',
  'ALTER TABLE Scenes ADD COLUMN Colour TEXT',
  'ALTER TABLE Scenes ADD COLUMN Icon TEXT',
];

// A draft of 0.1 had a flow canvas whose tables shared two of these names.
const DRAFT = {
  Scenes: `CREATE TABLE Scenes (
    SceneID INTEGER PRIMARY KEY AUTOINCREMENT, Label TEXT NOT NULL, PositionX REAL, PositionY REAL,
    Timestamp BIGINT(11) NOT NULL, UpdatedAt BIGINT(11) NOT NULL)`,
  FlowGroups: `CREATE TABLE FlowGroups (
    RowID INTEGER PRIMARY KEY AUTOINCREMENT, FlowID INTEGER NOT NULL, GroupID TEXT NOT NULL,
    CurrentNodeID INTEGER, Timestamp BIGINT(11) NOT NULL, UpdatedAt BIGINT(11) NOT NULL)`,
};

/**
 * Write a 0.1 database to FilePath. Options:
 *   Patched (default true): apply 0.1's column patches, as it did on every start.
 *   Tables: replace a table's CREATE statement (a DRAFT table, say), by name.
 *   ApplicationId: the header id (default 0.1's "SHOT"); null leaves it unset.
 *   Statements: SQL (or [Sql, Params]) run afterwards to put rows in.
 */
async function CreateLegacyDb(
  FilePath,
  { Patched = true, Tables = {}, ApplicationId = LEGACY_APPLICATION_ID, Statements = [] } = {}
) {
  const Create = Object.keys(ORIGINAL).map((Name) => Tables[Name] ?? ORIGINAL[Name]);
  const Id = ApplicationId === null ? [] : [`PRAGMA application_id = ${ApplicationId}`];
  const Patches = Patched ? PATCHED_COLUMNS.filter((Sql) => !Tables[Sql.split(' ')[2]]) : [];
  await RawExec(FilePath, [...Create, ...Patches, ...Id, ...Statements]);
}

module.exports = { CreateLegacyDb, LEGACY_APPLICATION_ID, ORIGINAL, PATCHED_COLUMNS, DRAFT };
