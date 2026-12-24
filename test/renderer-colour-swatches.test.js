const test = require('node:test');
const assert = require('node:assert/strict');
const { injectedMarkup, startTags } = require('./helpers/ui-source');

// Covers src/UI/js/app/lib/colour-swatches.ts: the colour pickers of the
// editors. The palette is the show's own (Show Settings, Show Colours), so an
// item's colour can be one the palette no longer has, or one a damaged show
// file made up; opening an editor must never change a colour by itself, and a
// colour or label must never get out of the attribute it is printed in. The
// swatches are wired to a container once and redrawn many times, so the click
// handling is tested on small fake elements.
//
// Loaded from dist-test/ (the renderer, compiled to CommonJS).
const {
  ColourChoices,
  ColourOptionsHtml,
  NewItemColour,
  SelectedColour,
  SwatchesHtml,
  WireSwatches,
} = require('../dist-test/UI/js/app/lib/colour-swatches.js');

const PALETTE = [
  { Label: 'Red', Colour: '#E53935' },
  { Label: 'Green', Colour: '#43A047' },
  { Label: 'Blue', Colour: '#1E88E5' },
];

const HOSTILE = '<img src=x onerror=alert(1)>';
const QUOTES = '"onmouseover="x';

const Swatches = (Html) =>
  startTags(Html).filter((Tag) => (Tag.Attrs.class || '').includes('script-manager-swatch'));

// --- ColourChoices ---------------------------------------------------------------------

test('the palette is offered as it is when the current colour is in it, in any case or spacing', () => {
  assert.deepEqual(ColourChoices(PALETTE, '#43A047'), PALETTE);
  assert.deepEqual(ColourChoices(PALETTE, ' #43a047 '), PALETTE);
  assert.deepEqual(ColourChoices(PALETTE, null), PALETTE);
  assert.deepEqual(ColourChoices(PALETTE, ''), PALETTE);
});

test('a colour the palette no longer has is offered first, so opening an editor does not change it', () => {
  assert.deepEqual(ColourChoices(PALETTE, '#abcdef'), [
    { Label: 'Current (#ABCDEF)', Colour: '#ABCDEF' },
    ...PALETTE,
  ]);
});

test('the palette given is not changed', () => {
  const Copy = structuredClone(PALETTE);
  ColourChoices(PALETTE, '#000000');
  assert.deepEqual(PALETTE, Copy);
});

// --- NewItemColour ------------------------------------------------------------------------

test('a new item takes its usual colour if the palette has it', () => {
  assert.equal(NewItemColour(PALETTE, '#1E88E5'), '#1E88E5');
  assert.equal(NewItemColour(PALETTE, '#1e88e5'), '#1e88e5');
});

test('a new item takes the first colour of the palette when its usual one has gone', () => {
  assert.equal(NewItemColour(PALETTE, '#000000'), '#E53935');
});

test('with an empty palette a new item keeps its usual colour', () => {
  assert.equal(NewItemColour([], '#000000'), '#000000');
});

// --- SwatchesHtml -------------------------------------------------------------------------

test('there is a swatch for each colour, named by its label, with the chosen one marked', () => {
  const Found = Swatches(SwatchesHtml(PALETTE, '#43a047'));
  assert.equal(Found.length, 3);
  assert.deepEqual(
    Found.map((Tag) => Tag.Attrs.title),
    ['Red', 'Green', 'Blue']
  );
  assert.deepEqual(
    Found.map((Tag) => Tag.Attrs['aria-label']),
    ['Red', 'Green', 'Blue']
  );
  assert.deepEqual(
    Found.map((Tag) => Tag.Attrs['aria-pressed']),
    ['false', 'true', 'false']
  );
  assert.deepEqual(
    Found.map((Tag) => Tag.Attrs.class),
    ['script-manager-swatch', 'script-manager-swatch selected', 'script-manager-swatch']
  );
  assert.deepEqual(
    Found.map((Tag) => Tag.Attrs['data-colour']),
    ['#E53935', '#43A047', '#1E88E5']
  );
  assert.equal(Found[1].Attrs.style, 'background:#43A047');
  assert.ok(Found.every((Tag) => Tag.Name === 'button' && Tag.Attrs.type === 'button'));
});

test('no colour chosen marks nothing', () => {
  assert.equal(
    Swatches(SwatchesHtml(PALETTE, null)).filter((Tag) => Tag.Attrs['aria-pressed'] === 'true')
      .length,
    0
  );
});

test('two palette entries with one colour mark only the first', () => {
  const Palette = [...PALETTE, { Label: 'Also green', Colour: '#43a047' }];
  const Marked = Swatches(SwatchesHtml(Palette, '#43A047')).filter(
    (Tag) => Tag.Attrs['aria-pressed'] === 'true'
  );
  assert.deepEqual(
    Marked.map((Tag) => Tag.Attrs.title),
    ['Green']
  );
});

test('a colour outside the palette is shown, first, and marked', () => {
  const Found = Swatches(SwatchesHtml(PALETTE, '#abcdef'));
  assert.equal(Found.length, 4);
  assert.equal(Found[0].Attrs.title, 'Current (#ABCDEF)');
  assert.equal(Found[0].Attrs['aria-pressed'], 'true');
});

test('a "None" swatch comes first when allowed, and is marked when there is no colour', () => {
  const Found = Swatches(SwatchesHtml(PALETTE, null, true));
  assert.equal(Found.length, 4);
  assert.equal(Found[0].Attrs.title, 'None');
  assert.equal(Found[0].Attrs['data-colour'], '');
  assert.equal(Found[0].Attrs.style, undefined);
  assert.equal(Found[0].Attrs.class, 'script-manager-swatch group-colour-none selected');
  assert.equal(Found[0].Attrs['aria-pressed'], 'true');
  // With a colour chosen, None is not.
  assert.equal(Swatches(SwatchesHtml(PALETTE, '#E53935', true))[0].Attrs['aria-pressed'], 'false');
  // Not allowed: not there.
  assert.equal(Swatches(SwatchesHtml(PALETTE, null)).length, 3);
});

test('a palette entry with no label is named by its colour', () => {
  const Found = Swatches(SwatchesHtml([{ Label: '', Colour: '#e53935' }], null));
  assert.equal(Found[0].Attrs.title, '#E53935');
});

test('a label or colour with markup in it, from a damaged show file, is escaped', () => {
  for (const Bad of [HOSTILE, QUOTES]) {
    const Palette = [{ Label: Bad, Colour: Bad }];
    for (const Html of [
      SwatchesHtml(Palette, Bad, true),
      SwatchesHtml(Palette, null),
      SwatchesHtml(PALETTE, Bad),
      ColourOptionsHtml(Palette, Bad),
      ColourOptionsHtml(PALETTE, Bad),
    ]) {
      assert.deepEqual(injectedMarkup(Html), [], Bad);
      assert.doesNotMatch(Html, /<img|"onmouseover/);
    }
  }
  assert.match(
    SwatchesHtml([{ Label: 'a"b', Colour: '#111111' }], null),
    /title="a&quot;b" aria-label="a&quot;b"/
  );
});

// --- ColourOptionsHtml ----------------------------------------------------------------------

test('the drop-down lists each colour with its label and selects the current one', () => {
  assert.equal(
    ColourOptionsHtml(PALETTE, '#43a047'),
    '<option value="#E53935">Red</option><option value="#43A047" selected>Green</option><option value="#1E88E5">Blue</option>'
  );
});

test('the drop-down keeps a colour the palette no longer has', () => {
  assert.match(
    ColourOptionsHtml(PALETTE, '#abcdef'),
    /^<option value="#ABCDEF" selected>Current \(#ABCDEF\)<\/option>/
  );
});

test('a drop-down option with no label shows its colour', () => {
  assert.equal(
    ColourOptionsHtml([{ Label: '', Colour: '#e53935' }], ''),
    '<option value="#E53935">#E53935</option>'
  );
});

// --- SelectedColour and WireSwatches --------------------------------------------------------

/** Just enough of an element for the swatch code: classes, attributes, children, click. */
function FakeSwatch(Colour) {
  const Classes = new Set(['script-manager-swatch']);
  const Attrs = new Map([['data-colour', Colour]]);
  return {
    classList: {
      toggle: (Name, On) => (On ? Classes.add(Name) : Classes.delete(Name)),
      contains: (Name) => Classes.has(Name),
    },
    getAttribute: (Name) => (Attrs.has(Name) ? Attrs.get(Name) : null),
    setAttribute: (Name, Value) => Attrs.set(Name, Value),
    closest: function (Selector) {
      return Selector === '.script-manager-swatch' ? this : null;
    },
  };
}

function FakeContainer(Colours, Selected) {
  const Items = Colours.map(FakeSwatch);
  if (Selected !== undefined) Items[Selected].classList.toggle('selected', true);
  let Listener = null;
  return {
    Items,
    querySelector: (Selector) =>
      Selector === '.script-manager-swatch.selected'
        ? (Items.find((Item) => Item.classList.contains('selected')) ?? null)
        : null,
    querySelectorAll: () => Items,
    addEventListener: (_Type, Fn) => (Listener = Fn),
    click: (Target) => Listener({ target: Target }),
  };
}

test('the chosen colour is the selected swatch, or null for "None" or no choice', () => {
  assert.equal(SelectedColour(null), null);
  assert.equal(SelectedColour(FakeContainer(['#111111', '#222222'])), null);
  assert.equal(SelectedColour(FakeContainer(['#111111', '#222222'], 1)), '#222222');
  // The None swatch has an empty colour: that is "no colour", not a colour.
  assert.equal(SelectedColour(FakeContainer(['', '#222222'], 0)), null);
});

test('clicking a swatch selects it alone and tells the editor the colour', () => {
  const Container = FakeContainer(['#111111', '#222222', '#333333'], 0);
  const Told = [];
  WireSwatches(Container, (Colour) => Told.push(Colour));
  Container.click(Container.Items[2]);
  assert.deepEqual(
    Container.Items.map((Item) => Item.classList.contains('selected')),
    [false, false, true]
  );
  assert.deepEqual(
    Container.Items.map((Item) => Item.getAttribute('aria-pressed')),
    ['false', 'false', 'true']
  );
  assert.deepEqual(Told, ['#333333']);
});

test('clicking "None" tells the editor there is no colour', () => {
  const Container = FakeContainer(['', '#222222'], 1);
  const Told = [];
  WireSwatches(Container, (Colour) => Told.push(Colour));
  Container.click(Container.Items[0]);
  assert.deepEqual(Told, [null]);
});

test('a click that is not on a swatch changes nothing', () => {
  const Container = FakeContainer(['#111111', '#222222'], 0);
  const Told = [];
  WireSwatches(Container, (Colour) => Told.push(Colour));
  Container.click({ closest: () => null });
  assert.deepEqual(Told, []);
  assert.equal(SelectedColour(Container), '#111111');
});

test('swatches can be wired without a listener', () => {
  const Container = FakeContainer(['#111111', '#222222'], 0);
  WireSwatches(Container);
  Container.click(Container.Items[1]);
  assert.equal(SelectedColour(Container), '#222222');
});
