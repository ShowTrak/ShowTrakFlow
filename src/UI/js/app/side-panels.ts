// The rail down the left edge and the panel beside it: the queue, the flows,
// the chat and the show settings, one at a time. The open panel's button closes
// it again; the scenes stay where they are, beside it.
export type SidePanel = 'queue' | 'flows' | 'chat' | 'show-settings';

let Current: SidePanel | null = null;
const Listeners = new Set<(Panel: SidePanel | null) => void>();

/** Told which panel is open, or null, each time that changes. */
export function OnPanelChange(Listener: (Panel: SidePanel | null) => void): void {
  Listeners.add(Listener);
}

export const OpenPanel = (): SidePanel | null => Current;

export function ShowPanel(Panel: SidePanel | null): void {
  if (Panel === Current) return;
  Current = Panel;
  document.body.classList.toggle('app-side-open', !!Panel);
  for (const Button of Array.from(document.querySelectorAll('.app-side-icon-btn'))) {
    const Active = Button.getAttribute('data-side-panel') === Panel;
    Button.classList.toggle('is-active', Active);
    Button.setAttribute('aria-expanded', String(Active));
  }
  for (const Section of Array.from(document.querySelectorAll<HTMLElement>('.app-side-panel'))) {
    Section.hidden = Section.getAttribute('data-side-panel') !== Panel;
  }
  // Closed, it is out of the tab order as well as out of sight.
  document.getElementById('APP_SIDE_MENU')?.toggleAttribute('inert', !Panel);
  for (const Listener of Listeners) Listener(Panel);
}

export function TogglePanel(Panel: SidePanel): void {
  ShowPanel(Panel === Current ? null : Panel);
}

export function InitSidePanels(): void {
  $('#APP_SIDEBAR_RAIL').on('click', '.app-side-icon-btn', function (this: HTMLElement) {
    TogglePanel(this.getAttribute('data-side-panel') as SidePanel);
  });
}
