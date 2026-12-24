// The bottom-bar menus (and the macOS app menu, which sends the same IDs).
import { OpenAlertRules } from './alert-rules';
import { ShowShortcutsModal } from './keyboard';
import { openModal, PromptOpen } from './lib/modal';
import { ConfirmationDialog, Notify } from './lib/toasts';
import { CloseAllModals, OpenAboutModal } from './modals';
import { OpenOscReference } from './osc-reference';
import { OpenSceneEditor } from './scene-editor';
import { NewShow, OpenShow, SaveShow, SaveShowAs } from './show-file';
import { TogglePanel } from './side-panels';
import { Mode, SettingValue } from './state';
import { HandleNonFatalError } from './utils';
import { OpenWebUIInfo } from './web-ui-info';
import { OpenAppUpdateModal } from './wire-app-updates';

async function OpenPreferences(): Promise<void> {
  await CloseAllModals();
  openModal('SHOWTRAK_MODAL_SETTINGS');
}

// Close, asking first when shutdown protection is on and the app is in SHOW
// mode (the same rule the main process applies to the window's close button).
export async function RequestShutdown(): Promise<void> {
  const Protected = SettingValue('SYSTEM_CONFIRM_SHUTDOWN_ON_ALT_F4') !== false && Mode === 'SHOW';
  if (Protected) {
    const Confirmed = await ConfirmationDialog('Close ShowTrak Flow?', {
      ConfirmLabel: 'Close ShowTrak Flow',
    });
    if (!Confirmed) return;
  }
  await window.API.Shutdown(true);
}

// The empty page's button: scenes are made in Edit mode, so it goes there first.
async function CreateFirstScene(): Promise<void> {
  if (Mode !== 'EDIT') await window.API.SetMode('EDIT');
  OpenSceneEditor();
}

const ACTIONS: Record<string, () => unknown> = {
  MENU_NEW_SCENE: () => OpenSceneEditor(),
  MENU_PANEL_QUEUE: () => TogglePanel('queue'),
  MENU_PANEL_FLOWS: () => TogglePanel('flows'),
  MENU_PANEL_CHAT: () => TogglePanel('chat'),
  MENU_PANEL_SHOW_SETTINGS: () => TogglePanel('show-settings'),
  SHOWTRAK_MENU_NEW_SHOW: () => NewShow(),
  SHOWTRAK_MENU_OPEN_SHOW: () => OpenShow(),
  SHOWTRAK_MENU_SAVE_SHOW: () => SaveShow(),
  SHOWTRAK_MENU_SAVE_SHOW_AS: () => SaveShowAs(),
  SHOWTRAK_MENU_BACKUPS_FOLDER: () => window.API.OpenBackupsFolder(),
  SHOWTRAK_MENU_ALERT_RULES: () => OpenAlertRules(),
  SHOWTRAK_MENU_WEB_UI: () => OpenWebUIInfo(),
  SHOWTRAK_MENU_OSC_REFERENCE: () => OpenOscReference(),
  SHOWTRAK_MENU_LOGS_FOLDER: () => window.API.OpenLogsFolder(),
  SHOWTRAK_MENU_SHORTCUTS: () => ShowShortcutsModal(),
  SHOWTRAK_MENU_CHECK_UPDATES: () => OpenAppUpdateModal(),
  SHOWTRAK_MENU_ABOUT: () => OpenAboutModal(),
  SHOWTRAK_MENU_PREFERENCES: () => OpenPreferences(),
  SHOWTRAK_MENU_SHUTDOWN: () => RequestShutdown(),
  EMPTY_CREATE_BUTTON: () => CreateFirstScene(),
  EMPTY_SETTINGS_BUTTON: () => OpenPreferences(),
};

export async function RunMenuAction(ID: string): Promise<void> {
  // A show-file prompt is waiting for its answer (the macOS menu bar is still
  // live behind it): opening another show now could lose the one it is asking
  // about.
  if (PromptOpen()) return;
  const Action = Object.hasOwn(ACTIONS, ID) ? ACTIONS[ID] : undefined;
  if (!Action) return;
  try {
    await Action();
  } catch (Err) {
    HandleNonFatalError(`Menu:${ID}`, Err);
    void Notify('That action failed.', 'error');
  }
}

export function InitMenu(): void {
  for (const ID of Object.keys(ACTIONS)) {
    $('#' + ID).on('click', () => void RunMenuAction(ID));
  }
  window.API.OnAppMenuAction((ID) => void RunMenuAction(ID));
  window.API.OnShutdownRequested(() => void RequestShutdown());
}
