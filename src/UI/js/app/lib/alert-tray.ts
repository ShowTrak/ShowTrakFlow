// The entries of the alerts tray and how they are drawn (alerts-tray.ts puts
// them on the page). Kept apart from the page, for the tests.
import { Safe } from '@showtrak/protocol/ui/html';

export interface TrayAlert {
  ID: string;
  Severity: string;
  Title: string;
  Message: string;
  Time: number;
}

// Nothing in the tray is worth keeping past 12 hours, as in ShowTrak Server: on
// a computer left running it would otherwise grow for weeks.
export const TRAY_RETENTION_MS = 12 * 60 * 60 * 1000;

export function DropExpired(Alerts: readonly TrayAlert[], Now: number): TrayAlert[] {
  return Alerts.filter((Alert) => Now - Alert.Time < TRAY_RETENTION_MS);
}

/** "12s ago", "5m ago", "3h ago". */
export function TimeAgo(Then: number, Now: number): string {
  const Seconds = Math.max(0, Math.floor((Now - Then) / 1000));
  if (Seconds < 60) return `${Seconds}s ago`;
  const Minutes = Math.floor(Seconds / 60);
  if (Minutes < 60) return `${Minutes}m ago`;
  return `${Math.floor(Minutes / 60)}h ago`;
}

/** `Icon` is the markup of a severity's icon (the toasts' iconForType). */
export function TrayHtml(
  Alerts: readonly TrayAlert[],
  Now: number,
  Icon: (Severity: string) => string
): string {
  if (!Alerts.length) return '<div class="text-muted p-2 text-center">No alerts</div>';
  return Alerts.map(
    (
      Alert
    ) => `<div class="alert-item" data-id="${Safe(Alert.ID)}" data-severity="${Safe(Alert.Severity.toLowerCase())}">
      <div class="alert-icon">${Icon(Alert.Severity)}</div>
      <div class="alert-content">
        <div><strong>${Safe(Alert.Title)}</strong></div>
        ${Alert.Message ? `<div class="alert-meta">${Safe(Alert.Message)}</div>` : ''}
      </div>
      <div class="alert-dismiss">
        <small class="alert-meta">${TimeAgo(Alert.Time, Now)}</small>
        <button type="button" class="btn-dismiss" title="Dismiss" aria-label="Dismiss">✕</button>
      </div>
    </div>`
  ).join('');
}
