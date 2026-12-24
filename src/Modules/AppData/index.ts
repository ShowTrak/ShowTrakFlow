// Application data folders (logs, the working database, show file backups).
//
// Same layout as ShowTrak Server: %APPDATA% on Windows, Application Support on
// macOS, XDG_DATA_HOME (or ~/.local/share) on Linux, each with a ShowTrakFlow
// folder. HOME is read before os.homedir() so the test suite can point the whole
// tree at a sandbox (scripts/run-isolated-tests.js).
import path from 'path';
import fs from 'fs';
import os from 'os';
import { spawn } from 'child_process';

const FOLDER_NAME = 'ShowTrakFlow';
const SUB_FOLDERS = ['Logs', 'Storage', 'Backups'];

function HomeDirectory(): string {
  return process.env.HOME || os.homedir();
}

function BasePath(): string {
  if (process.platform === 'win32') {
    return process.env.APPDATA || path.join(HomeDirectory(), 'AppData', 'Roaming');
  }
  if (process.platform === 'darwin') {
    return path.join(HomeDirectory(), 'Library', 'Application Support');
  }
  return process.env.XDG_DATA_HOME || path.join(HomeDirectory(), '.local', 'share');
}

const AppDataPath = path.join(BasePath(), FOLDER_NAME);

export const Manager = {
  Initialized: false,

  Initialize(): void {
    if (Manager.Initialized) return;
    for (const Folder of SUB_FOLDERS) {
      fs.mkdirSync(path.join(AppDataPath, Folder), { recursive: true });
    }
    Manager.Initialized = true;
  },

  GetRootDirectory(): string {
    return AppDataPath;
  },

  GetLogsDirectory(): string {
    return path.join(AppDataPath, 'Logs');
  },

  GetStorageDirectory(): string {
    return path.join(AppDataPath, 'Storage');
  },

  // Copies of show files taken before an upgrade overwrites them (ShowFile).
  GetBackupsDirectory(): string {
    return path.join(AppDataPath, 'Backups');
  },

  // Which show file is open, kept outside the swappable working database so it
  // is still known after a relaunch (as ShowTrak Server's state file). Beside
  // the folders, where 0.1 kept it.
  GetStateFilePath(): string {
    return path.join(AppDataPath, 'state.json');
  },

  // Open a folder in the platform's file manager.
  OpenFolder(FolderPath: string): boolean {
    if (!fs.existsSync(FolderPath)) return false;
    try {
      const Command =
        process.platform === 'darwin'
          ? 'open'
          : process.platform === 'win32'
            ? 'explorer'
            : 'xdg-open';
      const Child = spawn(Command, [FolderPath], { detached: true, stdio: 'ignore' });
      Child.on('error', () => {});
      Child.unref();
      return true;
    } catch {
      return false;
    }
  },
};
