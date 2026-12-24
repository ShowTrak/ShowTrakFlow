// The OSC Reference modal: every OSC address, laid out like ShowTrak Server's
// OSC/API Reference, with where the listener is bound.
import { FormatRoutePath } from './lib/osc-format';
import { openModal } from './lib/modal';
import { CloseAllModals } from './modals';
import { Services } from './state';
import { Safe } from './utils';

export async function OpenOscReference(): Promise<void> {
  await CloseAllModals();
  const Routes = await window.API.GetOscRoutes();
  const Osc = Services?.OSC;
  const Where = !Osc?.Enabled
    ? 'The OSC server is turned off (Preferences, OSC).'
    : Osc.Running
      ? `Listening for OSC over UDP on ${Safe(Osc.Host)}:${Safe(Osc.Port)}.`
      : 'The OSC server is not running; check the port in Preferences.';
  $('#OSC_ROUTE_LIST').html(
    `<div class="p-2 rounded bg-ghost-light text-muted small">${Where}</div>${Routes.map(
      (Route) => `<div class="d-grid gap-2 p-2 rounded bg-ghost osc-action-card">
        <div class="fw-semibold osc-action-title">${Safe(Route.Title)}</div>
        <code class="osc-route-path">${FormatRoutePath(Route.Path)}</code>
      </div>`
    ).join('')}`
  );
  openModal('OSC_ROUTE_LIST_MODAL');
}
