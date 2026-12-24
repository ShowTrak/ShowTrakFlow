// src/Modules/AppData/index.ts: where the logs, the working database, the
// show file backups and the open-show state file live on each platform, in the
// same folder 0.1 used so an upgrade finds its data. The paths are computed when the module loads, so
// each test loads a fresh copy with process.platform overridden and HOME (and
// APPDATA / XDG_DATA_HOME) pointed at a temp folder, restoring both afterwards.
// That lets every platform's branch run on every CI runner.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { TempDir } = require('./helpers/data-helpers');
const { loadWithMocks } = require('../test-support/load-with-mocks');

const APPDATA_PATH = path.join(__dirname, '..', 'dist', 'Modules', 'AppData', 'index.js');
const ENV_KEYS = ['HOME', 'APPDATA', 'XDG_DATA_HOME'];

// Run Fn with process.platform and the given env in place, then restore them.
// Fn must be synchronous (everything in AppData is).
function WithPlatform(Platform, Env, Fn) {
  const Descriptor = Object.getOwnPropertyDescriptor(process, 'platform');
  const Saved = Object.fromEntries(ENV_KEYS.map((Key) => [Key, process.env[Key]]));
  Object.defineProperty(process, 'platform', { ...Descriptor, value: Platform });
  for (const Key of ENV_KEYS) {
    if (Env[Key] === undefined) delete process.env[Key];
    else process.env[Key] = Env[Key];
  }
  try {
    return Fn();
  } finally {
    Object.defineProperty(process, 'platform', Descriptor);
    for (const Key of ENV_KEYS) {
      if (Saved[Key] === undefined) delete process.env[Key];
      else process.env[Key] = Saved[Key];
    }
  }
}

// A fresh AppData module, optionally with child_process stubbed.
function Load(Mocks = {}) {
  return loadWithMocks(APPDATA_PATH, Mocks).Manager;
}

function Home(t) {
  const Temp = TempDir('st-flow-home-');
  t.after(() => Temp.cleanup());
  return Temp.Dir;
}

const MacRoot = (HomeDir) => path.join(HomeDir, 'Library', 'Application Support', 'ShowTrakFlow');

// --- Paths per platform ------------------------------------------------------

test('macOS keeps app data in ~/Library/Application Support/ShowTrakFlow', (t) => {
  const HomeDir = Home(t);
  WithPlatform('darwin', { HOME: HomeDir }, () => {
    const AppData = Load();
    assert.equal(AppData.GetRootDirectory(), MacRoot(HomeDir));
    assert.equal(AppData.GetLogsDirectory(), path.join(MacRoot(HomeDir), 'Logs'));
    assert.equal(AppData.GetStorageDirectory(), path.join(MacRoot(HomeDir), 'Storage'));
    assert.equal(AppData.GetBackupsDirectory(), path.join(MacRoot(HomeDir), 'Backups'));
    assert.equal(AppData.GetStateFilePath(), path.join(MacRoot(HomeDir), 'state.json'));
  });
});

test('Windows uses %APPDATA%, or AppData/Roaming under HOME when it is unset', (t) => {
  const HomeDir = Home(t);
  const Roaming = path.join(HomeDir, 'Custom', 'Roaming');
  WithPlatform('win32', { HOME: HomeDir, APPDATA: Roaming }, () => {
    assert.equal(Load().GetRootDirectory(), path.join(Roaming, 'ShowTrakFlow'));
  });
  WithPlatform('win32', { HOME: HomeDir }, () => {
    assert.equal(
      Load().GetRootDirectory(),
      path.join(HomeDir, 'AppData', 'Roaming', 'ShowTrakFlow')
    );
  });
});

test('Linux uses $XDG_DATA_HOME, or ~/.local/share when it is unset', (t) => {
  const HomeDir = Home(t);
  const Xdg = path.join(HomeDir, 'xdg-data');
  WithPlatform('linux', { HOME: HomeDir, XDG_DATA_HOME: Xdg }, () => {
    assert.equal(Load().GetRootDirectory(), path.join(Xdg, 'ShowTrakFlow'));
  });
  WithPlatform('linux', { HOME: HomeDir }, () => {
    assert.equal(Load().GetRootDirectory(), path.join(HomeDir, '.local', 'share', 'ShowTrakFlow'));
  });
});

test('without HOME the operating system home folder is used', () => {
  WithPlatform('darwin', {}, () => {
    assert.equal(
      Load().GetRootDirectory(),
      path.join(os.homedir(), 'Library', 'Application Support', 'ShowTrakFlow')
    );
  });
});

test('loading the module creates nothing on disk', (t) => {
  const HomeDir = Home(t);
  WithPlatform('linux', { HOME: HomeDir }, () => Load());
  assert.deepEqual(fs.readdirSync(HomeDir), []);
});

// --- Initialize --------------------------------------------------------------

test('Initialize creates the Logs, Storage and Backups folders, once', (t) => {
  const HomeDir = Home(t);
  WithPlatform('linux', { HOME: HomeDir }, () => {
    const AppData = Load();
    assert.equal(AppData.Initialized, false);
    AppData.Initialize();
    assert.equal(AppData.Initialized, true);
    for (const Folder of ['Logs', 'Storage', 'Backups']) {
      assert.ok(fs.statSync(path.join(AppData.GetRootDirectory(), Folder)).isDirectory(), Folder);
    }
    // A second call does nothing, even if a folder has gone.
    fs.rmSync(AppData.GetBackupsDirectory(), { recursive: true });
    AppData.Initialize();
    assert.equal(fs.existsSync(AppData.GetBackupsDirectory()), false);
  });
});

test('Initialize keeps whatever is already in the app data folder', (t) => {
  const HomeDir = Home(t);
  WithPlatform('darwin', { HOME: HomeDir }, () => {
    const Db = path.join(MacRoot(HomeDir), 'Storage', 'DB.sqlite');
    fs.mkdirSync(path.dirname(Db), { recursive: true });
    fs.writeFileSync(Db, 'existing');
    Load().Initialize();
    assert.equal(fs.readFileSync(Db, 'utf8'), 'existing');
  });
});

// --- 0.1's folder ------------------------------------------------------------

test('0.1 kept its data in the same folders, so its Storage, Logs and state file are found as they are', (t) => {
  for (const Platform of ['darwin', 'win32', 'linux']) {
    const HomeDir = Home(t);
    const Env = {
      HOME: HomeDir,
      APPDATA: path.join(HomeDir, 'Roaming'),
      XDG_DATA_HOME: path.join(HomeDir, 'xdg'),
    };
    WithPlatform(Platform, Env, () => {
      const AppData = Load();
      const Root = AppData.GetRootDirectory();
      const Db = path.join(Root, 'Storage', 'DB.sqlite');
      fs.mkdirSync(path.dirname(Db), { recursive: true });
      fs.mkdirSync(path.join(Root, 'Logs'), { recursive: true });
      fs.writeFileSync(Db, '0.1 database');
      fs.writeFileSync(path.join(Root, 'state.json'), '{"CurrentFilePath":null}');
      fs.writeFileSync(path.join(Root, 'Logs', 'ShowTrakFlow-2026-11-01.log'), '0.1 log');
      AppData.Initialize();
      assert.equal(path.join(AppData.GetStorageDirectory(), 'DB.sqlite'), Db, Platform);
      assert.equal(fs.readFileSync(Db, 'utf8'), '0.1 database', Platform);
      assert.equal(fs.readFileSync(AppData.GetStateFilePath(), 'utf8'), '{"CurrentFilePath":null}');
      assert.deepEqual(fs.readdirSync(AppData.GetLogsDirectory()), ['ShowTrakFlow-2026-11-01.log']);
      assert.ok(fs.existsSync(AppData.GetBackupsDirectory()), 'the new Backups folder is added');
    });
  }
});

test('nothing is ever moved out of ~/Library/Preferences/ShowTrakFlow', (t) => {
  const HomeDir = Home(t);
  const Folder = path.join(HomeDir, 'Library', 'Preferences', 'ShowTrakFlow');
  fs.mkdirSync(Folder, { recursive: true });
  fs.writeFileSync(path.join(Folder, 'marker'), 'stays');
  WithPlatform('darwin', { HOME: HomeDir }, () => Load().Initialize());
  assert.equal(fs.readFileSync(path.join(Folder, 'marker'), 'utf8'), 'stays');
});

// --- OpenFolder --------------------------------------------------------------

function SpawnStub({ Throw = false } = {}) {
  const Calls = [];
  const Child = {
    Handlers: {},
    Unrefed: false,
    on(Event, Handler) {
      this.Handlers[Event] = Handler;
      return this;
    },
    unref() {
      this.Unrefed = true;
    },
  };
  return {
    Calls,
    Child,
    Module: {
      spawn(...Args) {
        Calls.push(Args);
        if (Throw) throw new Error('spawn failed');
        return Child;
      },
    },
  };
}

test('OpenFolder opens a folder with the platform file manager, detached', (t) => {
  const HomeDir = Home(t);
  for (const [Platform, Command] of [
    ['darwin', 'open'],
    ['win32', 'explorer'],
    ['linux', 'xdg-open'],
  ]) {
    const Stub = SpawnStub();
    WithPlatform(Platform, { HOME: HomeDir }, () => {
      const AppData = Load({ child_process: Stub.Module });
      assert.equal(AppData.OpenFolder(HomeDir), true, Platform);
    });
    assert.deepEqual(Stub.Calls, [[Command, [HomeDir], { detached: true, stdio: 'ignore' }]]);
    assert.equal(Stub.Child.Unrefed, true, `${Platform} does not hold the app open`);
    assert.equal(typeof Stub.Child.Handlers.error, 'function', `${Platform} handles spawn errors`);
    // A late spawn error (no file manager installed) is swallowed.
    assert.doesNotThrow(() => Stub.Child.Handlers.error(new Error('ENOENT')));
  }
});

test('OpenFolder refuses a folder that does not exist without spawning anything', (t) => {
  const Stub = SpawnStub();
  const HomeDir = Home(t);
  WithPlatform('linux', { HOME: HomeDir }, () => {
    const AppData = Load({ child_process: Stub.Module });
    assert.equal(AppData.OpenFolder(path.join(HomeDir, 'missing')), false);
  });
  assert.deepEqual(Stub.Calls, []);
});

test('OpenFolder reports false when the file manager cannot be started', (t) => {
  const Stub = SpawnStub({ Throw: true });
  const HomeDir = Home(t);
  WithPlatform('linux', { HOME: HomeDir }, () => {
    const AppData = Load({ child_process: Stub.Module });
    assert.equal(AppData.OpenFolder(HomeDir), false);
  });
});
