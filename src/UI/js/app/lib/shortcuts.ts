// The keyboard shortcuts: what each key does (ResolveShortcut, used by
// keyboard.ts) and the list shown in the Keyboard Shortcuts modal, kept
// together so the two are reviewed as one. As close to ShowTrak Server's as the
// apps allow: Ctrl/Cmd+1/2 for the modes, N/O/S/Shift+S for show files, T, Y
// and U for alerts.

export interface Shortcut {
  Keys: string;
  Action: string;
}

// Labels, as the menus and the modal show them.
export const SHORTCUT_KEYS = {
  NewShow: 'Ctrl/Cmd+N',
  OpenShow: 'Ctrl/Cmd+O',
  SaveShow: 'Ctrl/Cmd+S',
  SaveShowAs: 'Ctrl/Cmd+Shift+S',
  AlertActions: 'Ctrl/Cmd+T',
  AlertsTray: 'Ctrl/Cmd+Y',
  DismissAlerts: 'Ctrl/Cmd+U',
  ShowMode: 'Ctrl/Cmd+1',
  EditMode: 'Ctrl/Cmd+2',
  Preferences: 'Ctrl/Cmd+,',
  Shortcuts: 'Ctrl/Cmd+K',
} as const;

export const SHORTCUTS: readonly Shortcut[] = [
  { Keys: SHORTCUT_KEYS.AlertsTray, Action: 'Open or close the alerts' },
  { Keys: SHORTCUT_KEYS.DismissAlerts, Action: 'Dismiss all alerts' },
  { Keys: SHORTCUT_KEYS.AlertActions, Action: 'Turn alert actions on or off' },
  { Keys: SHORTCUT_KEYS.NewShow, Action: 'New show file' },
  { Keys: SHORTCUT_KEYS.OpenShow, Action: 'Open a show file' },
  { Keys: SHORTCUT_KEYS.SaveShow, Action: 'Save the show file' },
  { Keys: SHORTCUT_KEYS.SaveShowAs, Action: 'Save the show file as' },
  { Keys: SHORTCUT_KEYS.ShowMode, Action: 'Show mode' },
  { Keys: SHORTCUT_KEYS.EditMode, Action: 'Edit mode' },
  { Keys: SHORTCUT_KEYS.Preferences, Action: 'Preferences' },
  { Keys: SHORTCUT_KEYS.Shortcuts, Action: 'Keyboard shortcuts' },
  { Keys: 'Escape', Action: 'Close the alerts, or the open panel' },
  { Keys: 'Ctrl/Cmd+Plus / Minus / 0', Action: 'Zoom in / out / reset' },
];

/** What a key press asks for; keyboard.ts carries it out. */
export type ShortcutCommand =
  | 'CLOSE_PANEL'
  | 'ALERT_ACTIONS'
  | 'ALERTS_TRAY'
  | 'DISMISS_ALERTS'
  | 'NEW_SHOW'
  | 'OPEN_SHOW'
  | 'SAVE_SHOW'
  | 'SAVE_SHOW_AS'
  | 'SHOW_MODE'
  | 'EDIT_MODE'
  | 'PREFERENCES'
  | 'SHORTCUTS';

export interface KeyLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

// Ctrl/Cmd + key (lower case, or the code for keys whose `key` moves with the
// layout or Shift).
const MODIFIED: ReadonlyArray<{ Key: string; Shift: boolean; Command: ShortcutCommand }> = [
  { Key: 't', Shift: false, Command: 'ALERT_ACTIONS' },
  { Key: 'y', Shift: false, Command: 'ALERTS_TRAY' },
  { Key: 'u', Shift: false, Command: 'DISMISS_ALERTS' },
  { Key: 'n', Shift: false, Command: 'NEW_SHOW' },
  { Key: 'o', Shift: false, Command: 'OPEN_SHOW' },
  { Key: 's', Shift: false, Command: 'SAVE_SHOW' },
  { Key: 's', Shift: true, Command: 'SAVE_SHOW_AS' },
  { Key: '1', Shift: false, Command: 'SHOW_MODE' },
  { Key: '2', Shift: false, Command: 'EDIT_MODE' },
  { Key: ',', Shift: false, Command: 'PREFERENCES' },
  { Key: 'k', Shift: false, Command: 'SHORTCUTS' },
];

// The physical key for the ones whose `key` changes with Shift or the layout.
const CODE_KEYS: Readonly<Record<string, string>> = {
  Comma: ',',
  Digit1: '1',
  Digit2: '2',
};

export function ResolveShortcut(Event: KeyLike): ShortcutCommand | null {
  if (Event.altKey) return null;
  if (!Event.ctrlKey && !Event.metaKey) return Event.key === 'Escape' ? 'CLOSE_PANEL' : null;
  const Key = (Event.code && CODE_KEYS[Event.code]) || Event.key.toLowerCase();
  const Match = MODIFIED.find((B) => B.Key === Key && B.Shift === Event.shiftKey);
  return Match ? Match.Command : null;
}
