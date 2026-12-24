const test = require('node:test');
const assert = require('node:assert/strict');
const { injectedMarkup, startTags } = require('./helpers/ui-source');

// Covers src/UI/js/app/lib/alert-tray.ts: the entries of the alerts tray and
// how they are drawn. The tray keeps an alert for 12 hours at most (a computer
// left running for weeks must not grow without limit), says how long ago each
// came in, and draws the title and message of an alert, which a rule's action
// can build from names in the show, so everything printed is escaped.
//
// Pure functions, loaded from dist-test/.
const {
  DropExpired,
  TRAY_RETENTION_MS,
  TimeAgo,
  TrayHtml,
} = require('../dist-test/UI/js/app/lib/alert-tray.js');

const Alert = (Extra = {}) => ({
  ID: 'alert-1',
  Severity: 'info',
  Title: 'Scene Finished',
  Message: 'Walk In is over',
  Time: 1_000_000,
  ...Extra,
});
const Icon = (Severity) => `<i class="icon-${Severity}"></i>`;

const HOSTILE = '<img src=x onerror=alert(1)>';
const QUOTES = '"onmouseover="x';

// --- DropExpired ----------------------------------------------------------------------

test('alerts are kept for 12 hours', () => {
  assert.equal(TRAY_RETENTION_MS, 12 * 60 * 60 * 1000);
});

test('an alert is dropped once it is 12 hours old, and not before', () => {
  const Now = 100 * 3_600_000;
  const Fresh = Alert({ ID: 'fresh', Time: Now - 1000 });
  const Almost = Alert({ ID: 'almost', Time: Now - TRAY_RETENTION_MS + 1 });
  const Exactly = Alert({ ID: 'exactly', Time: Now - TRAY_RETENTION_MS });
  const Old = Alert({ ID: 'old', Time: Now - TRAY_RETENTION_MS - 1 });
  assert.deepEqual(
    DropExpired([Fresh, Almost, Exactly, Old], Now).map((A) => A.ID),
    ['fresh', 'almost']
  );
});

test('dropping expired alerts keeps their order and leaves the list it was given alone', () => {
  const List = [
    Alert({ ID: 'a', Time: 500 }),
    Alert({ ID: 'b', Time: 400 }),
    Alert({ ID: 'c', Time: 300 }),
  ];
  assert.deepEqual(
    DropExpired(List, 600).map((A) => A.ID),
    ['a', 'b', 'c']
  );
  assert.equal(List.length, 3);
  assert.deepEqual(DropExpired([], 600), []);
});

// --- TimeAgo --------------------------------------------------------------------------

test('how long ago reads in seconds, minutes, then hours', () => {
  assert.equal(TimeAgo(1000, 1000), '0s ago');
  assert.equal(TimeAgo(0, 12_000), '12s ago');
  assert.equal(TimeAgo(0, 59_999), '59s ago');
  assert.equal(TimeAgo(0, 60_000), '1m ago');
  assert.equal(TimeAgo(0, 5 * 60_000 + 59_000), '5m ago');
  assert.equal(TimeAgo(0, 59 * 60_000 + 59_999), '59m ago');
  assert.equal(TimeAgo(0, 3_600_000), '1h ago');
  assert.equal(TimeAgo(0, 11 * 3_600_000 + 1_800_000), '11h ago');
});

test('an alert from the future (the clock was set back) reads as just now, not negative', () => {
  assert.equal(TimeAgo(5000, 1000), '0s ago');
});

// --- TrayHtml -------------------------------------------------------------------------

test('an empty tray says there are no alerts', () => {
  assert.match(TrayHtml([], 0, Icon), /No alerts/);
  assert.doesNotMatch(TrayHtml([], 0, Icon), /alert-item/);
});

test('each alert shows its icon, title, message and age, and can be dismissed', () => {
  const Html = TrayHtml([Alert({ Severity: 'WARNING' })], 1_065_000, Icon);
  const Item = startTags(Html).find((Tag) => Tag.Attrs.class === 'alert-item');
  assert.equal(Item.Attrs['data-id'], 'alert-1');
  // The severity is matched case-insensitively by the stylesheet, as a lower-case name.
  assert.equal(Item.Attrs['data-severity'], 'warning');
  assert.match(Html, /<div class="alert-icon"><i class="icon-WARNING"><\/i><\/div>/);
  assert.match(Html, /<strong>Scene Finished<\/strong>/);
  assert.match(Html, /<div class="alert-meta">Walk In is over<\/div>/);
  assert.match(Html, /<small class="alert-meta">1m ago<\/small>/);
  assert.match(
    Html,
    /<button type="button" class="btn-dismiss" title="Dismiss" aria-label="Dismiss">/
  );
});

test('an alert with no message has no message line', () => {
  const Html = TrayHtml([Alert({ Message: '' })], 1_000_000, Icon);
  assert.doesNotMatch(Html, /<div class="alert-meta">/);
});

test('alerts are listed in the order given', () => {
  const Html = TrayHtml(
    [Alert({ ID: 'b', Title: 'Second' }), Alert({ ID: 'a', Title: 'First' })],
    1_000_000,
    Icon
  );
  assert.ok(Html.indexOf('Second') < Html.indexOf('First'));
  assert.equal((Html.match(/class="alert-item"/g) || []).length, 2);
});

test('an alert with markup in its ID, severity, title or message is escaped', () => {
  for (const Bad of [HOSTILE, QUOTES]) {
    const Html = TrayHtml(
      [Alert({ ID: Bad, Severity: Bad, Title: Bad, Message: Bad })],
      1_000_000,
      () => ''
    );
    assert.deepEqual(injectedMarkup(Html), [], Bad);
  }
  const Html = TrayHtml([Alert({ Title: '<b>x</b>', Message: 'a & b' })], 1_000_000, Icon);
  assert.match(Html, /<strong>&lt;b&gt;x&lt;\/b&gt;<\/strong>/);
  assert.match(Html, /a &amp; b/);
});
