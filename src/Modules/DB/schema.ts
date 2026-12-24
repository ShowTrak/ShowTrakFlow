// Database schema and migrations.
//
// The base tables are the ones 0.1 created, so a 0.1 show opens unchanged and
// is brought forward by the migrations below. Each migration runs once, in
// order, and records its number in SQLite's `user_version`; a 0.1 database
// starts at 0. Column additions are guarded (AddColumnIfMissing) because 0.1
// patched columns in on boot without recording a version, so a 0.1 file may or
// may not already have them.

export interface MigrationContext {
  Run(Sql: string, Params?: unknown[]): Promise<void>;
  All<T>(Sql: string, Params?: unknown[]): Promise<T[]>;
  AddColumnIfMissing(Table: string, Column: string, Definition: string): Promise<void>;
  HasColumn(Table: string, Column: string): Promise<boolean>;
}

export interface Migration {
  Version: number;
  Name: string;
  Up(Context: MigrationContext): Promise<void>;
}

const SCENES_SQL = `CREATE TABLE IF NOT EXISTS Scenes (
  SceneID INTEGER PRIMARY KEY AUTOINCREMENT,
  Label TEXT NOT NULL,
  Duration INTEGER,
  Milestones TEXT NOT NULL DEFAULT '[]',
  TimerStartedAt BIGINT(11),
  HasChatRoom INTEGER NOT NULL DEFAULT 0,
  MaxGroups INTEGER,
  Colour TEXT,
  Icon TEXT,
  SortOrder INTEGER NOT NULL DEFAULT 0,
  Timestamp BIGINT(11) NOT NULL,
  UpdatedAt BIGINT(11) NOT NULL
)`;

const FLOW_GROUPS_SQL = `CREATE TABLE IF NOT EXISTS FlowGroups (
  RowID INTEGER PRIMARY KEY AUTOINCREMENT,
  FlowID INTEGER NOT NULL,
  GroupID TEXT NOT NULL,
  Label TEXT NOT NULL,
  Time TEXT,
  Colour TEXT,
  Notes TEXT NOT NULL DEFAULT '[]',
  Flags TEXT NOT NULL DEFAULT '[]',
  SortOrder INTEGER NOT NULL DEFAULT 0,
  Timestamp BIGINT(11) NOT NULL,
  UpdatedAt BIGINT(11) NOT NULL
)`;

export const BaseTables: Array<{ Name: string; SQL: string }> = [
  {
    Name: 'Settings',
    SQL: `CREATE TABLE IF NOT EXISTS Settings (
      Key TEXT PRIMARY KEY,
      Value BLOB
    )`,
  },
  {
    Name: 'AlertRules',
    SQL: `CREATE TABLE IF NOT EXISTS AlertRules (
      RuleID INTEGER PRIMARY KEY AUTOINCREMENT,
      Title TEXT NOT NULL,
      Scope TEXT NOT NULL,
      TriggerType TEXT NOT NULL,
      TriggerConfig TEXT,
      Actions TEXT NOT NULL,
      Enabled INTEGER NOT NULL DEFAULT 1,
      Timestamp BIGINT(11) NOT NULL,
      UpdatedAt BIGINT(11) NOT NULL
    )`,
  },
  {
    Name: 'AlertHistory',
    SQL: `CREATE TABLE IF NOT EXISTS AlertHistory (
      HistoryID INTEGER PRIMARY KEY AUTOINCREMENT,
      RuleID INTEGER NOT NULL,
      TriggerType TEXT NOT NULL,
      TriggerSource TEXT NOT NULL,
      Context TEXT,
      Result TEXT,
      Timestamp BIGINT(11) NOT NULL
    )`,
  },
  // A flow is an ordered, reusable list of groups (e.g. "Monday").
  {
    Name: 'Flows',
    SQL: `CREATE TABLE IF NOT EXISTS Flows (
      FlowID INTEGER PRIMARY KEY AUTOINCREMENT,
      Label TEXT NOT NULL,
      SortOrder INTEGER NOT NULL DEFAULT 0,
      Timestamp BIGINT(11) NOT NULL,
      UpdatedAt BIGINT(11) NOT NULL
    )`,
  },
  // GroupID is the group's own, customisable ID, unique within its flow. Notes
  // and Flags are JSON arrays.
  { Name: 'FlowGroups', SQL: FLOW_GROUPS_SQL },
  // Milestones is a JSON array.
  { Name: 'Scenes', SQL: SCENES_SQL },
  {
    Name: 'CustomChatRooms',
    SQL: `CREATE TABLE IF NOT EXISTS CustomChatRooms (
      CustomChatRoomID INTEGER PRIMARY KEY AUTOINCREMENT,
      Label TEXT NOT NULL,
      Colour TEXT NOT NULL,
      Icon TEXT NOT NULL,
      SortOrder INTEGER NOT NULL DEFAULT 0,
      Timestamp BIGINT(11) NOT NULL,
      UpdatedAt BIGINT(11) NOT NULL
    )`,
  },
  // RoomType is CUSTOM (RoomID is a CustomChatRoomID) or SCENE (a SceneID).
  {
    Name: 'ChatMessages',
    SQL: `CREATE TABLE IF NOT EXISTS ChatMessages (
      MessageID INTEGER PRIMARY KEY AUTOINCREMENT,
      RoomType TEXT NOT NULL,
      RoomID INTEGER NOT NULL,
      AuthorLabel TEXT NOT NULL,
      AuthorIcon TEXT NOT NULL,
      AuthorColour TEXT NOT NULL,
      Message TEXT NOT NULL,
      Timestamp BIGINT(11) NOT NULL
    )`,
  },
  {
    Name: 'FlagDefinitions',
    SQL: `CREATE TABLE IF NOT EXISTS FlagDefinitions (
      FlagID INTEGER PRIMARY KEY AUTOINCREMENT,
      Label TEXT NOT NULL,
      Icon TEXT NOT NULL,
      Colour TEXT,
      SortOrder INTEGER NOT NULL DEFAULT 0,
      Timestamp BIGINT(11) NOT NULL,
      UpdatedAt BIGINT(11) NOT NULL
    )`,
  },
  {
    Name: 'RemoteUsers',
    SQL: `CREATE TABLE IF NOT EXISTS RemoteUsers (
      RemoteUserID INTEGER PRIMARY KEY AUTOINCREMENT,
      Username TEXT NOT NULL,
      Pin TEXT NOT NULL,
      IsAdmin INTEGER NOT NULL DEFAULT 0,
      Colour TEXT,
      Icon TEXT,
      SortOrder INTEGER NOT NULL DEFAULT 0,
      Timestamp BIGINT(11) NOT NULL,
      UpdatedAt BIGINT(11) NOT NULL
    )`,
  },
  {
    Name: 'ShowColours',
    SQL: `CREATE TABLE IF NOT EXISTS ShowColours (
      ShowColourID INTEGER PRIMARY KEY AUTOINCREMENT,
      Label TEXT NOT NULL,
      Colour TEXT NOT NULL,
      SortOrder INTEGER NOT NULL DEFAULT 0,
      Timestamp BIGINT(11) NOT NULL,
      UpdatedAt BIGINT(11) NOT NULL
    )`,
  },
  // The running show: editable copies of groups, never written back to the flow
  // they came from. Location (QUEUE, SCENE or DONE) is kept here so the running
  // show survives a restart or a crash.
  {
    Name: 'QueueGroups',
    SQL: `CREATE TABLE IF NOT EXISTS QueueGroups (
      InstanceID INTEGER PRIMARY KEY AUTOINCREMENT,
      GroupID TEXT NOT NULL,
      Label TEXT NOT NULL,
      Time TEXT,
      Colour TEXT,
      Notes TEXT NOT NULL DEFAULT '[]',
      Flags TEXT NOT NULL DEFAULT '[]',
      Location TEXT NOT NULL DEFAULT 'QUEUE',
      SceneID INTEGER,
      SortOrder INTEGER NOT NULL DEFAULT 0,
      SourceFlowID INTEGER,
      Timestamp BIGINT(11) NOT NULL,
      UpdatedAt BIGINT(11) NOT NULL
    )`,
  },
];

export const Migrations: Migration[] = [
  {
    Version: 1,
    Name: '0.1 columns and replaced tables',
    async Up(Db) {
      // The first drafts of 0.1 had a flow canvas whose tables shared these two
      // names. Each is known by a column only the old table had, and nothing in
      // them means anything to the show as it is now.
      for (const [Table, OldColumn, SQL] of [
        ['Scenes', 'PositionX', SCENES_SQL],
        ['FlowGroups', 'CurrentNodeID', FLOW_GROUPS_SQL],
      ] as const) {
        if (!(await Db.HasColumn(Table, OldColumn))) continue;
        await Db.Run(`DROP TABLE ${Table}`);
        await Db.Run(SQL);
      }
      await Db.AddColumnIfMissing('FlagDefinitions', 'Colour', 'TEXT');
      await Db.AddColumnIfMissing('RemoteUsers', 'Colour', 'TEXT');
      await Db.AddColumnIfMissing('RemoteUsers', 'Icon', 'TEXT');
      await Db.AddColumnIfMissing('Scenes', 'HasChatRoom', 'INTEGER NOT NULL DEFAULT 0');
      await Db.AddColumnIfMissing('Scenes', 'MaxGroups', 'INTEGER');
      await Db.AddColumnIfMissing('Scenes', 'TimerStartedAt', 'BIGINT(11)');
      await Db.AddColumnIfMissing('Scenes', 'Colour', 'TEXT');
      await Db.AddColumnIfMissing('Scenes', 'Icon', 'TEXT');
    },
  },
  {
    Version: 2,
    Name: 'Show files',
    async Up(Db) {
      // Facts about the show file itself (the versions that created and last
      // saved it), as in ShowTrak Server. Never part of what makes a show unsaved.
      await Db.Run(`CREATE TABLE IF NOT EXISTS ShowFileInfo (
        Key TEXT PRIMARY KEY,
        Value TEXT
      )`);
      await Db.Run('CREATE INDEX IF NOT EXISTS idx_flow_groups_flow ON FlowGroups (FlowID)');
      await Db.Run(
        'CREATE INDEX IF NOT EXISTS idx_chat_messages_room ON ChatMessages (RoomType, RoomID)'
      );
      // 0.1 deleted a scene without moving its groups, which left them in a
      // scene that no longer existed: in the show, but nowhere on screen.
      await Db.Run(
        `UPDATE QueueGroups SET Location = 'QUEUE', SceneID = NULL
         WHERE Location = 'SCENE' AND (SceneID IS NULL OR SceneID NOT IN (SELECT SceneID FROM Scenes))`
      );
      // The palette's first names for its defaults, which 0.1 replaced on every
      // start. A palette left empty gets today's defaults (ShowColoursManager).
      await Db.Run(
        `DELETE FROM ShowColours WHERE Label IN ('Primary Blue', 'Sun Amber', 'Emerald', 'Crimson')`
      );
      // Preferences 0.1 had that did nothing in Flow, or that are no longer a
      // choice (the display is always kept awake).
      await Db.Run(
        `DELETE FROM Settings WHERE Key IN ('SYSTEM_ALLOW_WOL', 'SYSTEM_ALLOW_SCRIPT_EDITS',
          'WEBUI_ALLOW_REMOTE_SCRIPT_EXECUTION', 'SYSTEM_WORKSPACE_DEFAULT_EDITOR',
          'SYSTEM_PREVENT_DISPLAY_SLEEP')`
      );
    },
  },
];

export const LATEST_SCHEMA_VERSION = Migrations[Migrations.length - 1]!.Version;
