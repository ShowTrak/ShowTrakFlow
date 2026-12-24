// A row of a side panel's list: a card with a grip to drag it by, whatever
// identifies it, and a chevron when opening it does something. Laid out like
// the rows of ShowTrak Server's managers.
import { Safe } from '@showtrak/protocol/ui/html';

export interface SideRow {
  ID: number;
  Label: string;
  /** Markup before the label: an icon, a colour, a time. Escaped by the caller. */
  Lead?: string;
  /** Markup after the label. Escaped by the caller. */
  Meta?: string;
  /** Buttons at the end of the row. Escaped by the caller. */
  Actions?: string;
  /** Shows the grip and lets the row be dragged. */
  Draggable?: boolean;
  /** Clicking the row opens it. */
  Opens?: boolean;
}

export function SideRowHtml(Row: SideRow): string {
  const Inner = `${Row.Lead ?? ''}<span class="side-row-label text-truncate" title="${Safe(Row.Label)}">${Safe(Row.Label)}</span>${Row.Meta ?? ''}`;
  return `<div class="side-row p-2 rounded bg-ghost" data-id="${Row.ID}" draggable="${Row.Draggable ? 'true' : 'false'}">
    ${
      Row.Draggable
        ? '<span class="script-manager-grip" title="Drag to reorder"><i class="bi bi-grip-vertical" aria-hidden="true"></i></span>'
        : ''
    }
    ${
      Row.Opens
        ? `<button type="button" class="side-row-open" draggable="false">${Inner}</button>`
        : `<div class="side-row-open">${Inner}</div>`
    }
    ${Row.Actions ?? ''}
    ${Row.Opens ? '<i class="bi bi-chevron-right script-manager-chevron" aria-hidden="true"></i>' : ''}
  </div>`;
}

/** An item's icon on a tint of its colour. */
export function IconBadgeHtml(Icon: string, Colour: string): string {
  return `<span class="script-manager-item-icon" style="--script-accent:${Safe(Colour)}"><i class="bi bi-${Safe(Icon)}" aria-hidden="true"></i></span>`;
}

/** A dot of an item's colour. */
export function ColourDotHtml(Colour: string | null): string {
  return `<span class="flow-colour-dot"${Colour ? ` style="background:${Safe(Colour)}"` : ''}></span>`;
}

/** What a list says when it has nothing in it. */
export function EmptyListHtml(Text: string): string {
  return `<div class="p-2 rounded bg-ghost text-muted text-center">${Safe(Text)}</div>`;
}
