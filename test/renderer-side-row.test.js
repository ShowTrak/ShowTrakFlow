const test = require('node:test');
const assert = require('node:assert/strict');
const { injectedMarkup, startTags } = require('./helpers/ui-source');

// Covers src/UI/js/app/lib/side-row.ts: the row every side panel's list is made
// of (queue, flows, a flow's groups, flags, remote users, show colours, chat
// rooms), its icon badge, colour dot and empty line. Labels, icons and colours
// come from the show file. The row's Lead, Meta and Actions are markup the
// caller has already escaped and must be passed through untouched, while the
// label and everything else the row prints itself is escaped here.
//
// Pure functions, loaded from dist-test/.
const {
  ColourDotHtml,
  EmptyListHtml,
  IconBadgeHtml,
  SideRowHtml,
} = require('../dist-test/UI/js/app/lib/side-row.js');

const HOSTILE = '<img src=x onerror=alert(1)>';
const QUOTES = '"onmouseover="x';

// --- SideRowHtml ---------------------------------------------------------------------

test('a plain row is a card with its ID, its label and nothing to drag or open', () => {
  const Html = SideRowHtml({ ID: 7, Label: 'Walk In' });
  assert.match(Html, /^<div class="side-row p-2 rounded bg-ghost" data-id="7" draggable="false">/);
  assert.match(
    Html,
    /<div class="side-row-open"><span class="side-row-label text-truncate" title="Walk In">Walk In<\/span><\/div>/
  );
  assert.doesNotMatch(Html, /script-manager-grip|<button|chevron/);
});

test('a draggable row has a grip; one that opens is a button with a chevron', () => {
  const Html = SideRowHtml({ ID: 1, Label: 'A', Draggable: true, Opens: true });
  assert.match(Html, /draggable="true"/);
  assert.match(Html, /<span class="script-manager-grip" title="Drag to reorder">/);
  // The button is not itself draggable, so a drag starts from the row, not the label.
  assert.match(Html, /<button type="button" class="side-row-open" draggable="false">/);
  assert.match(Html, /bi-chevron-right script-manager-chevron/);
  assert.equal(startTags(Html).filter((Tag) => Tag.Name === 'button').length, 1);
});

test('the lead, meta and actions go where they belong, unescaped', () => {
  const Html = SideRowHtml({
    ID: 2,
    Label: 'Group',
    Lead: '<i class="lead"></i>',
    Meta: '<b class="meta"></b>',
    Actions: '<button type="button" class="act"></button>',
    Opens: true,
  });
  const Lead = Html.indexOf('class="lead"');
  const Label = Html.indexOf('side-row-label');
  const Meta = Html.indexOf('class="meta"');
  const Act = Html.indexOf('class="act"');
  assert.ok(Lead > 0 && Lead < Label && Label < Meta, 'lead, label, meta inside the open area');
  // The actions are beside the open button, not inside it: a button cannot hold a button.
  assert.ok(Act > Html.indexOf('</button>'), 'actions follow the open button');
});

test('a hostile label is escaped in the text and in the title', () => {
  for (const Label of [HOSTILE, QUOTES]) {
    const Html = SideRowHtml({ ID: 1, Label, Opens: true, Draggable: true });
    assert.deepEqual(injectedMarkup(Html), [], Label);
  }
  const Html = SideRowHtml({ ID: 1, Label: HOSTILE });
  assert.match(
    Html,
    /title="&lt;img src=x onerror=alert\(1\)&gt;">&lt;img src=x onerror=alert\(1\)&gt;<\/span>/
  );
});

// --- IconBadgeHtml and ColourDotHtml ---------------------------------------------------

test('an icon badge shows its icon on a tint of its colour', () => {
  assert.equal(
    IconBadgeHtml('flag', '#F4C453'),
    '<span class="script-manager-item-icon" style="--script-accent:#F4C453"><i class="bi bi-flag" aria-hidden="true"></i></span>'
  );
});

test('an icon or colour that is not what it should be cannot leave its attribute', () => {
  for (const Bad of [HOSTILE, QUOTES]) {
    assert.deepEqual(injectedMarkup(IconBadgeHtml(Bad, Bad)), [], Bad);
    assert.deepEqual(injectedMarkup(ColourDotHtml(Bad)), [], Bad);
  }
  assert.match(IconBadgeHtml(QUOTES, '#000000'), /bi-&quot;onmouseover=&quot;x"/);
});

test('a colour dot is its colour, or plain when it has none', () => {
  assert.equal(
    ColourDotHtml('#E53935'),
    '<span class="flow-colour-dot" style="background:#E53935"></span>'
  );
  assert.equal(ColourDotHtml(null), '<span class="flow-colour-dot"></span>');
  assert.equal(ColourDotHtml(''), '<span class="flow-colour-dot"></span>');
});

// --- EmptyListHtml ------------------------------------------------------------------------

test('an empty list says what it is missing, escaped', () => {
  assert.equal(
    EmptyListHtml('No flags'),
    '<div class="p-2 rounded bg-ghost text-muted text-center">No flags</div>'
  );
  assert.deepEqual(injectedMarkup(EmptyListHtml(HOSTILE)), []);
});
