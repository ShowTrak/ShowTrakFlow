// Drag to reorder, for the panel lists and the scenes (ShowTrak Server's
// manager lists do the same). The item being dragged is marked `dragging` and
// moves through its list as it is dragged; the new order is handed over once,
// when it is dropped. A drag cancelled with Escape, or dropped somewhere else,
// changes nothing.

export interface ReorderOptions {
  /** The items, by selector. They are only draggable while they have draggable="true". */
  Item: string;
  /** Drags only start from here, when given (the item holds other draggable things). */
  Handle?: string;
  /** The new order, once dropped. Resolves false when it could not be saved. */
  OnReorder: (IDs: number[]) => Promise<boolean>;
  /** Draw the list again from what is saved: the drag was cancelled, or failed. */
  Redraw: () => void;
}

/** The item the dragged one goes before, from the pointer's Y; null to go last. */
export function ItemAfterPointer(Items: readonly Element[], Y: number): Element | null {
  for (const Item of Items) {
    const Box = Item.getBoundingClientRect();
    if (Y < Box.top + Box.height / 2) return Item;
  }
  return null;
}

const ItemID = (Item: Element): number => Number(Item.getAttribute('data-id'));

/** Let the items of `Container` be reordered. Wire once: the items can be redrawn after. */
export function WireDragReorder(Container: HTMLElement, Options: ReorderOptions): void {
  const Items = () => Array.from(Container.querySelectorAll<HTMLElement>(Options.Item));
  let Dragging: HTMLElement | null = null;
  let PressedOn: Element | null = null;
  let OrderBefore = '';
  let Dropped = false;

  // dragstart names the item, not what was pressed, so the press is kept.
  Container.addEventListener('mousedown', (Event) => {
    PressedOn = Event.target as Element;
  });

  Container.addEventListener('dragstart', (Event) => {
    const Item = Event.target instanceof HTMLElement ? Event.target : null;
    if (!Item?.matches(Options.Item)) return;
    if (Options.Handle && !PressedOn?.closest(Options.Handle)) {
      Event.preventDefault();
      return;
    }
    Dragging = Item;
    Dropped = false;
    OrderBefore = Items().map(ItemID).join(',');
    Item.classList.add('dragging');
    if (Event.dataTransfer) {
      Event.dataTransfer.effectAllowed = 'move';
      Event.dataTransfer.setData('text/plain', String(ItemID(Item)));
    }
  });

  Container.addEventListener('dragover', (Event) => {
    if (!Dragging) return;
    Event.preventDefault();
    const Before = ItemAfterPointer(
      Items().filter((Item) => Item !== Dragging),
      Event.clientY
    );
    // Moved only when it has to be: moving it on every event restarts its layout.
    if (Before === Dragging.nextElementSibling) return;
    Container.insertBefore(Dragging, Before);
  });

  Container.addEventListener('drop', (Event) => {
    if (!Dragging) return;
    Event.preventDefault();
    Dropped = true;
  });

  Container.addEventListener('dragend', () => {
    if (!Dragging) return;
    Dragging.classList.remove('dragging');
    Dragging = null;
    const IDs = Items().map(ItemID);
    if (!Dropped || IDs.join(',') === OrderBefore) {
      Options.Redraw();
      return;
    }
    void Options.OnReorder(IDs).then((Saved) => {
      if (!Saved) Options.Redraw();
    });
  });
}
