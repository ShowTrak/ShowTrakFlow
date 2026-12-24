// Global keyboard shortcuts (Cmd on macOS, Ctrl elsewhere). What each key does
// is in lib/shortcuts.ts (ResolveShortcut), with the list the Keyboard
// Shortcuts modal shows. On macOS the native menu (main/app-menu.ts) carries
// the accelerators for the menu's own items, so those are left to it and
// handled once.
import { DismissAllAlerts, IsTrayOpen, ToggleAlertActions, ToggleAlertsTray } from './alerts-tray';
import { ResolveShortcut, SHORTCUTS, type ShortcutCommand } from './lib/shortcuts';
import { openModal, PromptOpen } from './lib/modal';
import { RunMenuAction } from './menu';
import { CloseAllModals } from './modals';
import { ShowPanel } from './side-panels';
import { Config, ConfirmDialogActive } from './state';
import { Safe } from './utils';

export async function ShowShortcutsModal(): Promise<void> {
  await CloseAllModals();
  $('#KEYBOARD_SHORTCUTS_LIST').html(
    SHORTCUTS.map(
      (
        S
      ) => `<div class="d-flex justify-content-between align-items-center gap-2 bg-ghost rounded p-2">
        <span>${Safe(S.Action)}</span><code class="bg-ghost-light rounded px-2">${Safe(S.Keys)}</code>
      </div>`
    ).join('')
  );
  openModal('SHOWTRAK_MODAL_SHORTCUTS');
}

// Commands that are items of the macOS app menu, with the same accelerator.
export const MAC_MENU_COMMANDS: ReadonlySet<ShortcutCommand> = new Set<ShortcutCommand>([
  'SHOW_MODE',
  'EDIT_MODE',
  'NEW_SHOW',
  'OPEN_SHOW',
  'SAVE_SHOW',
  'SAVE_SHOW_AS',
  'PREFERENCES',
  'SHORTCUTS',
]);

// Commands that only make sense with no dialog open.
const PAGE_ONLY: ReadonlySet<ShortcutCommand> = new Set<ShortcutCommand>(['CLOSE_PANEL']);

// What each command runs. The ones that open a modal, or a file, are the
// bottom-bar menu's own actions.
const COMMANDS: Record<ShortcutCommand, () => unknown> = {
  CLOSE_PANEL: () => (IsTrayOpen() ? ToggleAlertsTray(false) : ShowPanel(null)),
  ALERTS_TRAY: () => ToggleAlertsTray(),
  DISMISS_ALERTS: () => DismissAllAlerts(),
  ALERT_ACTIONS: () => ToggleAlertActions(),
  SHOW_MODE: () => document.getElementById('MODE_BTN_SHOW')?.click(),
  EDIT_MODE: () => document.getElementById('MODE_BTN_EDIT')?.click(),
  NEW_SHOW: () => RunMenuAction('SHOWTRAK_MENU_NEW_SHOW'),
  OPEN_SHOW: () => RunMenuAction('SHOWTRAK_MENU_OPEN_SHOW'),
  SAVE_SHOW: () => RunMenuAction('SHOWTRAK_MENU_SAVE_SHOW'),
  SAVE_SHOW_AS: () => RunMenuAction('SHOWTRAK_MENU_SAVE_SHOW_AS'),
  PREFERENCES: () => RunMenuAction('SHOWTRAK_MENU_PREFERENCES'),
  SHORTCUTS: () => RunMenuAction('SHOWTRAK_MENU_SHORTCUTS'),
};

function IsEditable(Target: EventTarget | null): boolean {
  return (
    Target instanceof HTMLElement &&
    (Target.isContentEditable ||
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(Target.tagName) ||
      !!Target.closest('[contenteditable=""], [contenteditable="true"]'))
  );
}

export function InitKeyboard(): void {
  document.addEventListener('keydown', (Event) => {
    if (ConfirmDialogActive || Event.repeat || PromptOpen()) return;
    if (IsEditable(Event.target)) return;
    const Command = ResolveShortcut(Event);
    if (!Command) return;
    // An open menu closes on Escape by itself.
    if (document.querySelector('.dropdown-menu.show')) return;
    if (document.querySelector('.modal.show') && PAGE_ONLY.has(Command)) return;
    // macOS: the native menu owns its items' accelerators.
    if (Config?.Platform === 'darwin' && MAC_MENU_COMMANDS.has(Command)) return;
    Event.preventDefault();
    COMMANDS[Command]();
  });
}
