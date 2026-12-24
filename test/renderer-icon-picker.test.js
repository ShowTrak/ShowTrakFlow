const test = require('node:test');
const assert = require('node:assert/strict');

// Covers the two pure functions of src/UI/js/app/icon-picker.ts: how an icon
// name is read (NormalizeIconName: from what an editor holds, a pasted class
// list or a typed name) and which icons a search lists (MatchIcons). The name
// is printed into a class and an attribute in every swatch, tile and row, so
// anything that is not letters, digits and dashes must come out as "no icon"
// rather than be passed on. The picker itself drives a Bootstrap modal and is
// not covered here; it only touches the page inside functions, so the module
// loads in plain Node.
//
// Loaded from dist-test/ (the renderer, compiled to CommonJS).
const { MatchIcons, NormalizeIconName } = require('../dist-test/UI/js/app/icon-picker.js');

// --- NormalizeIconName ------------------------------------------------------------------

test('a name is read the same with or without the bi prefix, in any case', () => {
  for (const Value of ['terminal', 'bi-terminal', 'bi terminal', 'bi bi-terminal']) {
    assert.equal(NormalizeIconName(Value), 'terminal', Value);
  }
  assert.equal(NormalizeIconName('  Bi-Terminal  '), 'terminal');
  assert.equal(NormalizeIconName('CHAT-LEFT-TEXT-FILL'), 'chat-left-text-fill');
  assert.equal(NormalizeIconName('1-circle'), '1-circle');
});

test('only a prefix is removed, not the same letters inside a name', () => {
  assert.equal(NormalizeIconName('bi-bicycle'), 'bicycle');
  assert.equal(NormalizeIconName('bicycle'), 'bicycle');
  assert.equal(NormalizeIconName('bi-bi-x'), 'bi-x');
});

test('anything that is not an icon name is no icon at all', () => {
  for (const Value of [
    '',
    '   ',
    'bi-',
    'bi bi-star star',
    '<img src=x onerror=alert(1)>',
    '"onmouseover="x',
    'a b',
    'a_b',
    'a.b',
    'star"',
    "star'",
    '../star',
  ]) {
    assert.equal(NormalizeIconName(Value), '', JSON.stringify(Value));
  }
});

test('a value that is not text is no icon', () => {
  for (const Value of [null, undefined, 0, 12, {}, [], ['star'], true]) {
    assert.equal(NormalizeIconName(Value), '', String(Value));
  }
});

// --- MatchIcons ------------------------------------------------------------------------------

const NAMES = [
  'arrow-left',
  'arrow-right',
  'bicycle',
  'chat-left-text-fill',
  'star',
  'star-fill',
  'stars',
];

test('a search lists the icons whose name contains it, in the order of the font', () => {
  assert.deepEqual(MatchIcons(NAMES, 'star'), ['star', 'star-fill', 'stars']);
  assert.deepEqual(MatchIcons(NAMES, 'left'), ['arrow-left', 'chat-left-text-fill']);
  assert.deepEqual(MatchIcons(NAMES, 'ycl'), ['bicycle']);
});

test('case, spaces and a bi prefix do not matter', () => {
  assert.deepEqual(MatchIcons(NAMES, ' STAR '), ['star', 'star-fill', 'stars']);
  assert.deepEqual(MatchIcons(NAMES, 'bi-arrow'), ['arrow-left', 'arrow-right']);
  assert.deepEqual(MatchIcons(NAMES, 'bi bicycle'), ['bicycle']);
});

test('an empty search lists everything', () => {
  assert.deepEqual(MatchIcons(NAMES, ''), NAMES);
  assert.deepEqual(MatchIcons(NAMES, '   '), NAMES);
});

test('a search with nothing in it lists nothing', () => {
  assert.deepEqual(MatchIcons(NAMES, 'zzz'), []);
  assert.deepEqual(MatchIcons([], 'star'), []);
  // Text that is not a name is searched for as typed, and finds nothing.
  assert.deepEqual(MatchIcons(NAMES, '<star>'), []);
});

test('at most 400 icons are listed, so typing is not held up by the whole font', () => {
  const Many = Array.from({ length: 2000 }, (_, Index) => `icon-${Index}`);
  const Found = MatchIcons(Many, 'icon');
  assert.equal(Found.length, 400);
  assert.deepEqual(Found.slice(0, 2), ['icon-0', 'icon-1']);
  assert.equal(MatchIcons(Many, 'icon-19').length, 111);
});

test('searching does not change the list it is given', () => {
  const Copy = [...NAMES];
  MatchIcons(NAMES, 'star');
  assert.deepEqual(NAMES, Copy);
});
