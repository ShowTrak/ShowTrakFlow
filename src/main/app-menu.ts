// Application menu (macOS only), as in ShowTrak Server.
//
// On macOS a native menu bar is installed whose items dispatch renderer actions
// (via `sendAppMenuAction`, matched by action ID in the renderer's menu.ts) or
// set the mode directly. It also provides the standard Edit menu, without which
// copy and paste do not work in text fields on macOS. On every other platform
// the application menu is cleared.
//
// The View menu is built here rather than from the 'viewMenu' role, which
// would bind Cmd+R and Cmd+Shift+R to reloading the page.
import type { MenuItemConstructorOptions } from 'electron';

const { Menu } = require('electron/main') as typeof import('electron/main');

export interface AppMenuDeps {
  // Forward a menu item's action ID to the renderer (AppMenuAction channel).
  sendAppMenuAction(ActionID: string): void;
  setMode(Mode: string): void;
}

export function buildMacAppMenuTemplate(Deps: AppMenuDeps): MenuItemConstructorOptions[] {
  const { sendAppMenuAction, setMode } = Deps;
  const Action = (ID: string) => () => sendAppMenuAction(ID);
  const FileSubmenu: MenuItemConstructorOptions[] = [
    { label: 'New Show', accelerator: 'CmdOrCtrl+N', click: Action('SHOWTRAK_MENU_NEW_SHOW') },
    { label: 'Open...', accelerator: 'CmdOrCtrl+O', click: Action('SHOWTRAK_MENU_OPEN_SHOW') },
    { label: 'Save', accelerator: 'CmdOrCtrl+S', click: Action('SHOWTRAK_MENU_SAVE_SHOW') },
    {
      label: 'Save As...',
      accelerator: 'CmdOrCtrl+Shift+S',
      click: Action('SHOWTRAK_MENU_SAVE_SHOW_AS'),
    },
    { type: 'separator' },
    { label: 'Open Logs Folder', click: Action('SHOWTRAK_MENU_LOGS_FOLDER') },
    { label: 'Open Backups Folder', click: Action('SHOWTRAK_MENU_BACKUPS_FOLDER') },
  ];
  const FlowSubmenu: MenuItemConstructorOptions[] = [
    { label: 'Show Mode', accelerator: 'CmdOrCtrl+1', click: () => setMode('SHOW') },
    { label: 'Edit Mode', accelerator: 'CmdOrCtrl+2', click: () => setMode('EDIT') },
    { type: 'separator' },
    { label: 'Queue', click: Action('MENU_PANEL_QUEUE') },
    { label: 'Flows', click: Action('MENU_PANEL_FLOWS') },
    { label: 'Chat', click: Action('MENU_PANEL_CHAT') },
    { label: 'Show Settings', click: Action('MENU_PANEL_SHOW_SETTINGS') },
    { type: 'separator' },
    { label: 'Alert Rules', click: Action('SHOWTRAK_MENU_ALERT_RULES') },
    { label: 'Web UI', click: Action('SHOWTRAK_MENU_WEB_UI') },
    { label: 'OSC Reference', click: Action('SHOWTRAK_MENU_OSC_REFERENCE') },
    { type: 'separator' },
    {
      label: 'Keyboard Shortcuts',
      accelerator: 'CmdOrCtrl+K',
      click: Action('SHOWTRAK_MENU_SHORTCUTS'),
    },
    { label: 'Check for Updates', click: Action('SHOWTRAK_MENU_CHECK_UPDATES') },
    { label: 'About', click: Action('SHOWTRAK_MENU_ABOUT') },
    { type: 'separator' },
    {
      label: 'ShowTrak Flow Preferences',
      accelerator: 'CmdOrCtrl+,',
      click: Action('SHOWTRAK_MENU_PREFERENCES'),
    },
    { label: 'Close ShowTrak Flow', click: Action('SHOWTRAK_MENU_SHUTDOWN') },
  ];

  const ViewSubmenu: MenuItemConstructorOptions[] = [
    { role: 'resetZoom' },
    { role: 'zoomIn' },
    { role: 'zoomOut' },
    { type: 'separator' },
    { role: 'togglefullscreen' },
  ];

  return [
    { role: 'appMenu' },
    { label: 'File', submenu: FileSubmenu },
    { label: 'Flow', submenu: FlowSubmenu },
    { role: 'editMenu' },
    { label: 'View', submenu: ViewSubmenu },
    { role: 'windowMenu' },
  ];
}

export function configureApplicationMenu(Deps: AppMenuDeps): void {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
    return;
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate(buildMacAppMenuTemplate(Deps)));
}
