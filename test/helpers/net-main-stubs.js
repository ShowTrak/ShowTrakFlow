// Test helper: stub out Electron and every manager the IPC registrars reach,
// so src/main/registrars/*.ts can be loaded and driven in a plain Node process.
//
// Electron, the managers (flows, the queue, scenes, flags, remote users, show
// colours, chat, alerts, settings, OSC), app-data, the window accessors and the
// logger are replaced; rpc.ts, validate.ts, show-payloads.ts, mode.ts, the
// ShowLock and the registrars themselves are the real compiled modules under
// test. The broadcast bus is a real EventEmitter so emitted events can be
// observed.
//
// `realAppUpdater: true` keeps src/main/app-updater.ts real (with Electron's
// updaters stubbed), for tests that need it to register its own channels.
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const {
  installModuleMocks,
  matchesModule,
  recordingManager: plainManager,
} = require('./main-mocks');
const { createLoggerStub } = require('./net-logger');

// Each manager's canned answers are kept, so a test can change one for a while
// with `answer(Manager, 'Method', Fn)`; the returned function puts it back.
const ANSWERS = new WeakMap();
function recordingManager(returns) {
  const Manager = plainManager(returns);
  ANSWERS.set(Manager, returns);
  return Manager;
}
function answer(Manager, Method, Fn) {
  const Returns = ANSWERS.get(Manager);
  assert.ok(Returns, 'not a manager made by installMainStubs');
  const Before = Returns[Method];
  Returns[Method] = Fn;
  return () => {
    Returns[Method] = Before;
  };
}

function installMainStubs({ realAppUpdater = false } = {}) {
  const state = {
    isPackaged: false,
    appPath: process.cwd(),
    hasWindow: true,
    dialogResult: { canceled: true, filePaths: [] },
    servicesStatus: { OSC: { Running: true }, WebUI: { Running: false } },
    routes: [{ Path: '/API/Shutdown', Title: 'Close' }],
  };
  const ipcHandled = [];
  const opened = [];
  const dialogs = [];
  const bus = new EventEmitter();
  const logger = createLoggerStub();
  const window = { id: 'main-window', isDestroyed: () => false, webContents: { send() {} } };

  // Every manager answers a write with [null, the row] and a read with a list;
  // a test changes one by assigning to `answers` before the call.
  const Written = async (...Args) => [null, { Args }];
  const Done = async () => [null, true];
  const flows = recordingManager({
    GetAll: async () => [{ FlowID: 1, Label: 'Act One' }],
    Create: Written,
    Update: Written,
    Delete: Done,
    Reorder: Done,
    GetGroups: async () => [null, []],
    CreateGroup: Written,
    UpdateGroup: Written,
    DeleteGroup: Done,
    ReorderGroups: Done,
  });
  const queue = recordingManager({
    GetAll: async () => [],
    LoadFlow: Written,
    LoadNext: Done,
    Add: Written,
    Update: Written,
    Move: Written,
    Delete: Done,
    Reorder: Done,
    Reset: Done,
    ReturnFromScene: Done,
  });
  const scenes = recordingManager({
    GetAll: async () => [{ SceneID: 1, Label: 'Stage' }],
    Create: Written,
    Update: Written,
    Duplicate: Written,
    Delete: Done,
    Reorder: Done,
    StartTimer: Done,
  });
  const flags = recordingManager({
    GetAll: async () => [],
    Create: Written,
    Update: Written,
    Delete: Done,
    Reorder: Done,
  });
  const remoteUsers = recordingManager({
    GetAll: async () => [],
    Create: Written,
    Update: Written,
    Delete: Done,
  });
  const showColours = recordingManager({
    GetAll: async () => [],
    Create: Written,
    Update: Written,
    Delete: Done,
    Reset: Done,
  });
  const chatRooms = recordingManager({
    GetAll: async () => [],
    Create: Written,
    Update: Written,
    Delete: Done,
    GetMessages: async () => [null, []],
    Send: Written,
  });
  const alerts = recordingManager({
    GetTriggers: () => [],
    GetActionTypes: () => [{ ID: 'http-api', Name: 'HTTP API' }],
    GetAll: async () => [],
    Create: Written,
    Update: Written,
    Delete: Done,
    GetActionsEnabled: () => true,
    SetActionsEnabled: (Enabled) => Enabled,
  });
  const settings = recordingManager({
    GetAll: async () => [{ Key: 'OSC_PORT', Value: 3333 }],
    Set: async (Key, Value) =>
      Key === 'NOT_A_SETTING' ? ['Invalid Setting Key', null] : [null, { Key, Value }],
    GetValue: async () => null,
    GetGroups: async () => [],
  });
  const appData = recordingManager({
    GetLogsDirectory: () => '/logs',
    OpenFolder: () => true,
  });
  const appUpdater = recordingManager({ Register: () => undefined });
  const squirrel = new EventEmitter();

  const app = {
    get isPackaged() {
      return state.isPackaged;
    },
    getAppPath: () => state.appPath,
  };

  const mocks = [
    {
      match: matchesModule('electron/main'),
      value: {
        ipcMain: { handle: (Channel) => ipcHandled.push(Channel) },
        app,
      },
    },
    {
      // The shared updater (@showtrak/protocol/electron-main) reads `app` here.
      match: (r) => r === 'electron',
      value: {
        app,
        autoUpdater: squirrel,
        shell: { openExternal: async (Url) => opened.push(Url) },
        dialog: {
          showOpenDialog: async (...Args) => {
            dialogs.push(Args);
            return state.dialogResult;
          },
        },
      },
    },
    { match: matchesModule('/Modules/Logger'), value: logger.module },
    { match: matchesModule('/Modules/Broadcast'), value: { Manager: bus } },
    { match: matchesModule('/Modules/FlowManager'), value: { Manager: flows } },
    { match: matchesModule('/Modules/QueueManager'), value: { Manager: queue } },
    { match: matchesModule('/Modules/SceneManager'), value: { Manager: scenes } },
    { match: matchesModule('/Modules/FlagManager'), value: { Manager: flags } },
    { match: matchesModule('/Modules/RemoteUsersManager'), value: { Manager: remoteUsers } },
    { match: matchesModule('/Modules/ShowColoursManager'), value: { Manager: showColours } },
    { match: matchesModule('/Modules/ChatRoomsManager'), value: { Manager: chatRooms } },
    { match: matchesModule('/Modules/AlertsManager'), value: { Manager: alerts } },
    { match: matchesModule('/Modules/SettingsManager'), value: { Manager: settings } },
    { match: matchesModule('/Modules/AppData'), value: { Manager: appData } },
    {
      match: matchesModule('/Modules/OSC'),
      value: { Manager: { GetRoutes: () => state.routes } },
    },
    {
      match: matchesModule('../services'),
      value: { GetServicesStatus: async () => state.servicesStatus },
    },
    {
      match: matchesModule('../app-window'),
      value: {
        getMainWindow: () => (state.hasWindow ? window : null),
        hasMainWindow: () => state.hasWindow,
      },
    },
  ];
  if (!realAppUpdater) {
    mocks.push({ match: matchesModule('../app-updater'), value: { Manager: appUpdater } });
  }
  const restore = installModuleMocks(mocks);

  return {
    answer,
    state,
    ipcHandled,
    opened,
    dialogs,
    bus,
    logger,
    window,
    flows,
    queue,
    scenes,
    flags,
    remoteUsers,
    showColours,
    chatRooms,
    alerts,
    settings,
    appData,
    appUpdater,
    restore,
  };
}

module.exports = { installMainStubs };
