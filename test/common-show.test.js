const test = require('node:test');
const assert = require('node:assert/strict');

// Covers src/common/show.ts: what the main process and the renderer both
// rely on for a show. The scene timer maths (ComputeSceneTimer) and how a
// length of time reads (FormatDuration) and is typed (ParseDuration) are used
// by both sides, so a disagreement would put one time on the operator's screen
// and another in the Web UI or the OSC replies. The defaults are what a new
// item and a new show start with.
//
// Pure functions, loaded from dist-test/ (the renderer's CommonJS build).
const {
  ComputeSceneTimer,
  FormatDuration,
  ParseDuration,
  DEFAULT_SCENE_COLOUR,
  DEFAULT_SCENE_ICON,
  DEFAULT_FLAG_COLOUR,
  DEFAULT_FLAG_ICON,
  DEFAULT_REMOTE_USER_COLOUR,
  DEFAULT_REMOTE_USER_ICON,
  DEFAULT_CHAT_ROOM_COLOUR,
  DEFAULT_CHAT_ROOM_ICON,
  DEFAULT_SHOW_COLOURS,
} = require('../dist-test/common/show.js');

// --- ComputeSceneTimer ----------------------------------------------------------

test('a scene with no length has no timer', () => {
  for (const Duration of [null, 0, -5, NaN]) {
    assert.equal(ComputeSceneTimer(Duration, null), null, String(Duration));
    assert.equal(ComputeSceneTimer(Duration, 5000), null, String(Duration));
  }
});

test('a scene that has not been started shows its full length and an empty bar', () => {
  assert.deepEqual(ComputeSceneTimer(90, null), {
    Running: false,
    RemainingSeconds: 90,
    Progress: 0,
  });
});

test('a running scene counts down, and its bar fills in step', () => {
  assert.deepEqual(ComputeSceneTimer(100, 25000), {
    Running: true,
    RemainingSeconds: 75,
    Progress: 25,
  });
  assert.deepEqual(ComputeSceneTimer(60, 30000), {
    Running: true,
    RemainingSeconds: 30,
    Progress: 50,
  });
});

test('the readout rounds up, so it reads 0:00 only once the time is up', () => {
  assert.equal(ComputeSceneTimer(10, 1).RemainingSeconds, 10);
  assert.equal(ComputeSceneTimer(10, 100).RemainingSeconds, 10);
  assert.equal(ComputeSceneTimer(10, 9001).RemainingSeconds, 1);
  assert.equal(ComputeSceneTimer(10, 9999).RemainingSeconds, 1);
  const Up = ComputeSceneTimer(10, 10000);
  assert.deepEqual(Up, { Running: false, RemainingSeconds: 0, Progress: 100 });
});

test('a scene past its length stays at zero and a full bar, and is no longer running', () => {
  assert.deepEqual(ComputeSceneTimer(10, 250000), {
    Running: false,
    RemainingSeconds: 0,
    Progress: 100,
  });
});

test('a clock that went backwards counts as just started', () => {
  assert.deepEqual(ComputeSceneTimer(10, -4000), {
    Running: true,
    RemainingSeconds: 10,
    Progress: 0,
  });
});

test('a fraction of a second leaves the bar fractional', () => {
  const Timer = ComputeSceneTimer(1000, 1500);
  assert.equal(Timer.Progress, 0.15);
  assert.equal(Timer.RemainingSeconds, 999);
});

// --- FormatDuration ---------------------------------------------------------------

test('a length reads as m:ss, with hours from an hour up', () => {
  assert.equal(FormatDuration(0), '0:00');
  assert.equal(FormatDuration(5), '0:05');
  assert.equal(FormatDuration(59), '0:59');
  assert.equal(FormatDuration(60), '1:00');
  assert.equal(FormatDuration(90), '1:30');
  assert.equal(FormatDuration(3599), '59:59');
  assert.equal(FormatDuration(3600), '1:00:00');
  assert.equal(FormatDuration(3723), '1:02:03');
  assert.equal(FormatDuration(36000), '10:00:00');
});

test('a length is rounded to the second, and never negative', () => {
  assert.equal(FormatDuration(59.6), '1:00');
  assert.equal(FormatDuration(0.4), '0:00');
  assert.equal(FormatDuration(3599.5), '1:00:00');
  assert.equal(FormatDuration(-12), '0:00');
});

test('no length, or one that is not a number, reads as nothing', () => {
  for (const Value of [null, undefined, NaN, Infinity, -Infinity]) {
    assert.equal(FormatDuration(Value), '', String(Value));
  }
});

// --- ParseDuration ----------------------------------------------------------------

test('empty means no length, not an error', () => {
  for (const Value of ['', ' ', '\t\n'])
    assert.equal(ParseDuration(Value), null, JSON.stringify(Value));
});

test('plain digits are seconds', () => {
  assert.equal(ParseDuration('0'), 0);
  assert.equal(ParseDuration('90'), 90);
  assert.equal(ParseDuration('007'), 7);
  assert.equal(ParseDuration('9999999'), 9999999);
});

test('m:ss and h:mm:ss are read as typed', () => {
  assert.equal(ParseDuration('1:30'), 90);
  assert.equal(ParseDuration('0:00'), 0);
  assert.equal(ParseDuration('12:05'), 725);
  assert.equal(ParseDuration('100:00'), 6000);
  assert.equal(ParseDuration('1:00:00'), 3600);
  assert.equal(ParseDuration('1:02:03'), 3723);
  assert.equal(ParseDuration('0:59:59'), 3599);
});

test('spaces around it are ignored', () => {
  assert.equal(ParseDuration('  1:30 '), 90);
  assert.equal(ParseDuration(' 45 '), 45);
});

test('seconds and, after an hour, minutes go no higher than 59', () => {
  assert.equal(ParseDuration('1:60'), undefined);
  assert.equal(ParseDuration('1:99'), undefined);
  assert.equal(ParseDuration('1:60:00'), undefined);
  assert.equal(ParseDuration('1:00:60'), undefined);
});

test('anything that is not a time is refused', () => {
  for (const Value of [
    'abc',
    '-5',
    '+5',
    '1.5',
    '1,5',
    '1:',
    ':30',
    '1::30',
    '1:2:3:4',
    '1:30s',
    '12345678',
    '1 30',
    '１２',
  ]) {
    assert.equal(ParseDuration(Value), undefined, JSON.stringify(Value));
  }
});

test('what FormatDuration prints, ParseDuration reads back', () => {
  for (const Seconds of [0, 1, 59, 60, 61, 599, 3599, 3600, 3661, 7325, 86399]) {
    assert.equal(ParseDuration(FormatDuration(Seconds)), Seconds, String(Seconds));
  }
});

// --- Defaults -----------------------------------------------------------------------

test('every default colour is a #RRGGBB, and every default icon is a Bootstrap Icons name', () => {
  for (const Colour of [
    DEFAULT_SCENE_COLOUR,
    DEFAULT_FLAG_COLOUR,
    DEFAULT_REMOTE_USER_COLOUR,
    DEFAULT_CHAT_ROOM_COLOUR,
  ]) {
    assert.match(Colour, /^#[0-9A-F]{6}$/);
  }
  for (const Icon of [
    DEFAULT_SCENE_ICON,
    DEFAULT_FLAG_ICON,
    DEFAULT_REMOTE_USER_ICON,
    DEFAULT_CHAT_ROOM_ICON,
  ]) {
    assert.match(Icon, /^[a-z0-9-]+$/);
  }
});

test('a new show starts with seven named, distinct colours in rainbow order', () => {
  assert.deepEqual(
    DEFAULT_SHOW_COLOURS.map((C) => C.Label),
    ['Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Indigo', 'Violet']
  );
  for (const { Colour } of DEFAULT_SHOW_COLOURS) assert.match(Colour, /^#[0-9A-F]{6}$/);
  assert.equal(
    new Set(DEFAULT_SHOW_COLOURS.map((C) => C.Colour)).size,
    DEFAULT_SHOW_COLOURS.length
  );
});

test('a new scene starts in a colour the new show offers', () => {
  assert.ok(DEFAULT_SHOW_COLOURS.some((C) => C.Colour === DEFAULT_SCENE_COLOUR));
});
