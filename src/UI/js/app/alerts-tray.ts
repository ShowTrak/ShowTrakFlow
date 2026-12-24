// The alerts tray (ShowTrak Server's): the alerts the ShowTrak Alert action has
// made, newest first, until they are dismissed. Each is a toast as it arrives;
// dismissing the toast dismisses the alert and the other way round. Also the
// ALERTS switch in the bottom bar, which turns every rule's actions on or off.
import { DropExpired, TrayHtml, type TrayAlert } from './lib/alert-tray';
import { iconForType, RemoveAlertToastById, showAlertStyleToast } from './lib/toasts';
import { AlertActionsEnabled, setAlertActionsEnabled } from './state';
import { HandleNonFatalError } from './utils';
import type { ShowTrakAlert } from '@showtrak/protocol';

let Alerts: TrayAlert[] = [];
let NextID = 1;

const Tray = () => document.getElementById('ALERTS_TRAY');
export const IsTrayOpen = (): boolean => Tray()?.hidden === false;

function Render(): void {
  const Count = Alerts.length;
  $('#ALERTS_BUTTON')
    .toggleClass('has-alerts', Count > 0)
    .find('.alerts-count')
    .text(String(Count))
    .toggleClass('d-none', Count === 0);
  if (IsTrayOpen()) $('#ALERTS_LIST').html(TrayHtml(Alerts, Date.now(), iconForType));
}

function AddAlert(Alert: ShowTrakAlert): void {
  const Entry: TrayAlert = {
    ID: `alert-${NextID++}`,
    Severity: Alert.Severity || 'info',
    Title: Alert.Title || 'Alert',
    Message: Alert.Message || '',
    Time: Date.now(),
  };
  Alerts = [Entry, ...DropExpired(Alerts, Entry.Time)];
  Render();
  showAlertStyleToast({
    id: Entry.ID,
    title: Entry.Title,
    message: Entry.Message,
    type: Entry.Severity,
    duration: 6000,
    linkAlert: true,
    onDismiss: () => DismissAlert(Entry.ID),
  });
}

function DismissAlert(ID: string): void {
  Alerts = Alerts.filter((Alert) => Alert.ID !== ID);
  Render();
  RemoveAlertToastById(ID);
}

export function DismissAllAlerts(): void {
  const Dismissed = Alerts;
  Alerts = [];
  Render();
  for (const Alert of Dismissed) RemoveAlertToastById(Alert.ID);
}

/** Open or close the tray; clicking anywhere else closes it. */
export function ToggleAlertsTray(Open: boolean = !IsTrayOpen()): void {
  const Element = Tray();
  if (!Element) return;
  Element.hidden = !Open;
  $('#ALERTS_BUTTON').attr('aria-expanded', String(Open));
  $(document).off('mousedown.alerts');
  if (!Open) return;
  Alerts = DropExpired(Alerts, Date.now());
  Render();
  $(document).on('mousedown.alerts', (Event) => {
    if (!$(Event.target).closest('#ALERTS_TRAY, #ALERTS_BUTTON').length) ToggleAlertsTray(false);
  });
}

// --- The ALERTS switch -------------------------------------------------------

export function RenderAlertActionsToggle(Enabled: boolean): void {
  setAlertActionsEnabled(Enabled);
  $('#ALERT_ACTIONS_TOGGLE_BTN')
    .toggleClass('alerts-enabled', Enabled)
    .toggleClass('alerts-disabled', !Enabled)
    .attr('aria-pressed', String(Enabled))
    .attr('title', Enabled ? 'Disable Alert Actions' : 'Enable Alert Actions');
}

export async function ToggleAlertActions(): Promise<void> {
  try {
    RenderAlertActionsToggle(await window.API.SetAlertActionsEnabled(!AlertActionsEnabled));
  } catch (Err) {
    HandleNonFatalError('Alerts:SetActionsEnabled', Err);
  }
}

export function InitAlertsTray(): void {
  $('#ALERTS_BUTTON').on('click', () => ToggleAlertsTray());
  $('#ALERTS_DISMISS_ALL').on('click', () => DismissAllAlerts());
  $('#ALERTS_LIST').on('click', '.btn-dismiss', function () {
    DismissAlert($(this).closest('.alert-item').attr('data-id') ?? '');
  });
  $('#ALERT_ACTIONS_TOGGLE_BTN').on('click', function () {
    void ToggleAlertActions();
    this.blur();
  });
  window.API.OnShowAlert((Alert) => AddAlert(Alert));
  window.API.OnAlertActionsEnabled((Enabled) => RenderAlertActionsToggle(Enabled));
  RenderAlertActionsToggle(AlertActionsEnabled);
}
