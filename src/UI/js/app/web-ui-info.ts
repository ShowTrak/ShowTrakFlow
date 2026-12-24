// The Web UI modal: whether it is on, the addresses to open it at, and a QR
// code for a phone (the QR generator is ShowTrak Server's).
import { QrToSvg } from '@showtrak/protocol/ui/qr-svg';
import { openModal } from './lib/modal';
import { CloseAllModals } from './modals';
import { Services, setServices } from './state';
import { HandleNonFatalError, Safe } from './utils';
import type { ServicesStatusView } from '@showtrak/protocol/flow';

function Render(): void {
  const Web = Services?.WebUI;
  const $Info = $('#WEB_UI_INFO').empty();
  if (!Web || !Web.Enabled) {
    $Info.append(
      '<div class="bg-ghost p-2 rounded text-muted">The Web UI is turned off. Turn it on in Preferences, Web UI.</div>'
    );
    return;
  }
  if (!Web.Running) {
    $Info.append(
      '<div class="bg-ghost p-2 rounded text-muted">The Web UI is not running. Check its port and bind address in Preferences.</div>'
    );
    return;
  }
  const URLs = Web.URLs.length ? Web.URLs : [`http://localhost:${Web.Port}`];
  $Info.append(`<div class="bg-ghost p-2 rounded text-sm text-muted">
    For any browser on the network. It only signs in for now: it does not show the scenes or the
    queue yet. ${Web.Clients} browser${Web.Clients === 1 ? '' : 's'} signed in.
  </div>`);
  try {
    $Info.append(
      `<div class="web-ui-qr d-flex justify-content-center">${QrToSvg(URLs[0]!, { border: 2, size: 200 })}</div>`
    );
  } catch (Err) {
    HandleNonFatalError('WebUI:QR', Err);
  }
  for (const URL of URLs) {
    $Info.append(`<div class="bg-ghost p-2 rounded d-flex justify-content-between align-items-center gap-2">
      <code class="SHOWTRAK_NET_ADDRESS">${Safe(URL)}</code>
    </div>`);
  }
}

export async function OpenWebUIInfo(): Promise<void> {
  await CloseAllModals();
  try {
    setServices(await window.API.GetServicesStatus());
  } catch (Err) {
    HandleNonFatalError('WebUI:Status', Err);
  }
  Render();
  openModal('SHOWTRAK_MODAL_WEB_UI');
}

export function ApplyServices(Status: ServicesStatusView): void {
  setServices(Status);
  if ($('#SHOWTRAK_MODAL_WEB_UI').hasClass('show')) Render();
}

export function InitServices(): void {
  window.API.OnServicesStatus((Status) => ApplyServices(Status));
}
