const test = require('node:test');
const assert = require('node:assert/strict');

// Covers src/UI/js/app/lib/drag-reorder.ts: drag to reorder, used by every
// panel list and by the scenes. What matters to an operator: the row follows
// the pointer, the new order is saved once and only when the row is dropped,
// and a drag that is cancelled (Escape), dropped somewhere else or put back
// where it was changes nothing and draws the list again from what is saved. A
// drag may only start from a handle where the row holds other draggable things.
//
// ItemAfterPointer is pure. WireDragReorder is run on small fake elements (a
// container and its rows, with the few DOM calls it makes), so it needs no
// browser. Loaded from dist-test/ (the renderer, compiled to CommonJS).
globalThis.HTMLElement = class HTMLElement {};
test.after(() => delete globalThis.HTMLElement);

const { ItemAfterPointer, WireDragReorder } = require('../dist-test/UI/js/app/lib/drag-reorder.js');

// --- ItemAfterPointer ----------------------------------------------------------------

const Box = (Top, Height = 40) => ({ getBoundingClientRect: () => ({ top: Top, height: Height }) });

test('the dragged row goes before the first row whose middle is below the pointer', () => {
  const Rows = [Box(0), Box(50), Box(100)]; // middles at 20, 70, 120
  assert.equal(ItemAfterPointer(Rows, -10), Rows[0]);
  assert.equal(ItemAfterPointer(Rows, 19), Rows[0]);
  assert.equal(ItemAfterPointer(Rows, 21), Rows[1]);
  assert.equal(ItemAfterPointer(Rows, 69), Rows[1]);
  assert.equal(ItemAfterPointer(Rows, 119), Rows[2]);
});

test('on the middle of a row it goes after it, and below every row it goes last', () => {
  const Rows = [Box(0), Box(50)];
  assert.equal(ItemAfterPointer(Rows, 20), Rows[1]);
  assert.equal(ItemAfterPointer(Rows, 70), null);
  assert.equal(ItemAfterPointer(Rows, 5000), null);
  assert.equal(ItemAfterPointer([], 10), null);
});

test('rows of different heights are judged by their own middle', () => {
  const Rows = [Box(0, 100), Box(110, 10)]; // middles at 50, 115
  assert.equal(ItemAfterPointer(Rows, 49), Rows[0]);
  assert.equal(ItemAfterPointer(Rows, 60), Rows[1]);
});

// --- WireDragReorder -------------------------------------------------------------------

class FakeRow extends HTMLElement {
  constructor(ID, List, { Top = 0, Handle = false } = {}) {
    super();
    this.ID = ID;
    this.List = List;
    this.Top = Top;
    this.Classes = new Set(['row']);
    this.HasHandle = Handle;
    this.classList = {
      add: (Name) => this.Classes.add(Name),
      remove: (Name) => this.Classes.delete(Name),
    };
  }
  getAttribute(Name) {
    return Name === 'data-id' ? String(this.ID) : null;
  }
  matches(Selector) {
    return Selector === '.row';
  }
  closest(Selector) {
    return Selector === '.handle' && this.HasHandle ? this : Selector === '.row' ? this : null;
  }
  getBoundingClientRect() {
    const Index = this.List.Rows.indexOf(this);
    return { top: Index * 50, height: 40 };
  }
  get nextElementSibling() {
    return this.List.Rows[this.List.Rows.indexOf(this) + 1] ?? null;
  }
}

/** A list of rows with ids Ids, wired for dragging. */
function Setup(Ids, Wire = {}) {
  const List = {
    Rows: [],
    Listeners: new Map(),
    Moves: 0,
    querySelectorAll(Selector) {
      return Selector === '.row' ? [...this.Rows] : [];
    },
    addEventListener(Type, Fn) {
      this.Listeners.set(Type, Fn);
    },
    insertBefore(Row, Before) {
      this.Moves++;
      this.Rows.splice(this.Rows.indexOf(Row), 1);
      const At = Before ? this.Rows.indexOf(Before) : this.Rows.length;
      this.Rows.splice(At, 0, Row);
    },
    Order: () => List.Rows.map((Row) => Row.ID),
  };
  List.Rows = Ids.map((ID) => new FakeRow(ID, List, { Handle: Wire.HandleOn === ID }));
  const Saved = [];
  const Calls = { Redraw: 0, Prevented: 0 };
  const Options = {
    Item: '.row',
    Handle: Wire.Handle,
    OnReorder: async (NewIDs) => (Saved.push(NewIDs), Wire.SaveResult ?? true),
    Redraw: () => Calls.Redraw++,
  };
  WireDragReorder(List, Options);
  const Fire = (Type, Event = {}) => {
    const Full = {
      preventDefault: () => Calls.Prevented++,
      dataTransfer: {
        effectAllowed: '',
        Data: null,
        setData(_Type, Value) {
          this.Data = Value;
        },
      },
      ...Event,
    };
    List.Listeners.get(Type)(Full);
    return Full;
  };
  return { List, Saved, Calls, Fire, Row: (ID) => List.Rows.find((Row) => Row.ID === ID) };
}

const Settled = () => new Promise((resolve) => setImmediate(resolve));

test('a row dragged to the end and dropped there is saved in its new order, once', async () => {
  const { List, Saved, Calls, Fire, Row } = Setup([1, 2, 3]);
  const Start = Fire('dragstart', { target: Row(1) });
  assert.ok(Row(1).Classes.has('dragging'));
  assert.equal(Start.dataTransfer.effectAllowed, 'move');
  assert.equal(Start.dataTransfer.Data, '1');
  Fire('dragover', { clientY: 900 });
  assert.deepEqual(List.Order(), [2, 3, 1]);
  Fire('drop');
  Fire('dragend');
  await Settled();
  assert.deepEqual(Saved, [[2, 3, 1]]);
  assert.equal(Calls.Redraw, 0);
  assert.ok(!Row(1).Classes.has('dragging'));
});

test('a row follows the pointer up and down as it is dragged', async () => {
  const { List, Saved, Fire, Row } = Setup([1, 2, 3, 4]);
  Fire('dragstart', { target: Row(3) });
  Fire('dragover', { clientY: 5 });
  assert.deepEqual(List.Order(), [3, 1, 2, 4]);
  Fire('dragover', { clientY: 80 });
  assert.deepEqual(List.Order(), [1, 3, 2, 4]);
  Fire('drop');
  Fire('dragend');
  await Settled();
  assert.deepEqual(Saved, [[1, 3, 2, 4]]);
});

test('the row is moved only when it has to be', () => {
  const { List, Fire, Row } = Setup([1, 2, 3]);
  Fire('dragstart', { target: Row(2) });
  // Over its own place: the first row's middle is above, the third's is below.
  Fire('dragover', { clientY: 60 });
  Fire('dragover', { clientY: 61 });
  assert.equal(List.Moves, 0);
  Fire('dragover', { clientY: 900 });
  Fire('dragover', { clientY: 901 });
  assert.equal(List.Moves, 1);
});

test('a drag put back where it started is not saved, and the list is drawn again', async () => {
  const { Saved, Calls, Fire, Row } = Setup([1, 2, 3]);
  Fire('dragstart', { target: Row(2) });
  Fire('dragover', { clientY: 900 });
  Fire('dragover', { clientY: 60 });
  Fire('drop');
  Fire('dragend');
  await Settled();
  assert.deepEqual(Saved, []);
  assert.equal(Calls.Redraw, 1);
});

test('a drag that was not dropped (Escape, or let go outside) changes nothing and is undone', async () => {
  const { Saved, Calls, Fire, Row } = Setup([1, 2, 3]);
  Fire('dragstart', { target: Row(1) });
  Fire('dragover', { clientY: 900 });
  Fire('dragend');
  await Settled();
  assert.deepEqual(Saved, []);
  assert.equal(Calls.Redraw, 1);
  assert.ok(!Row(1).Classes.has('dragging'));
});

test('a save that fails draws the list again from what is saved', async () => {
  const { Saved, Calls, Fire, Row } = Setup([1, 2], { SaveResult: false });
  Fire('dragstart', { target: Row(1) });
  Fire('dragover', { clientY: 900 });
  Fire('drop');
  Fire('dragend');
  await Settled();
  assert.deepEqual(Saved, [[2, 1]]);
  assert.equal(Calls.Redraw, 1);
});

test('a drag only starts on a row, and nothing happens with no drag going on', () => {
  const { List, Calls, Fire, Row } = Setup([1, 2]);
  Fire('dragstart', { target: { matches: () => false } });
  Fire('dragstart', { target: {} });
  assert.ok(!Row(1).Classes.has('dragging'));
  // Not dragging: dragover is not claimed, so the page's own drops still work.
  Fire('dragover', { clientY: 900 });
  Fire('drop');
  Fire('dragend');
  assert.equal(Calls.Prevented, 0);
  assert.equal(Calls.Redraw, 0);
  assert.equal(List.Moves, 0);
});

test('a drag is claimed while it goes on, so the drop is allowed', () => {
  const { Calls, Fire, Row } = Setup([1, 2]);
  Fire('dragstart', { target: Row(1) });
  Fire('dragover', { clientY: 10 });
  assert.equal(Calls.Prevented, 1);
  Fire('drop');
  assert.equal(Calls.Prevented, 2);
});

test('with a handle, a drag that was pressed anywhere else is refused', async () => {
  const { Saved, Calls, Fire, Row } = Setup([1, 2], { Handle: '.handle', HandleOn: 1 });
  Fire('mousedown', { target: Row(2) });
  const Refused = Fire('dragstart', { target: Row(2) });
  assert.equal(Calls.Prevented, 1);
  assert.ok(!Row(2).Classes.has('dragging'));
  assert.equal(Refused.dataTransfer.Data, null);

  Fire('mousedown', { target: Row(1) });
  Fire('dragstart', { target: Row(1) });
  assert.ok(Row(1).Classes.has('dragging'));
  Fire('dragover', { clientY: 900 });
  Fire('drop');
  Fire('dragend');
  await Settled();
  assert.deepEqual(Saved, [[2, 1]]);
});

test('a second drag starts fresh after the first', async () => {
  const { Saved, Fire, Row } = Setup([1, 2, 3]);
  Fire('dragstart', { target: Row(1) });
  Fire('dragover', { clientY: 900 });
  Fire('drop');
  Fire('dragend');
  await Settled();
  Fire('dragstart', { target: Row(1) });
  // Dropped nowhere: the earlier drop must not count for this one.
  Fire('dragend');
  await Settled();
  assert.deepEqual(Saved, [[2, 3, 1]]);
});
