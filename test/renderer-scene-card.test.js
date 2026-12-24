const test = require('node:test');
const assert = require('node:assert/strict');
const { injectedMarkup, startTags } = require('./helpers/ui-source');

// Covers src/UI/js/app/lib/scene-card.ts: a scene's card (markup and the timer
// maths behind its bar). The timers are counted on the renderer's own clock from
// when a push arrived, so what the card shows depends on SceneElapsedMs,
// SceneProgress and NextScenePaint agreeing; the paint loop sleeps exactly as
// long as NextScenePaint says, so a wrong delay is either a bar that stutters
// or a computer that wakes up for nothing. A scene's label, colour, icon and
// milestones come from the show file and are printed into text, title,
// aria-label and style attributes, so each must be escaped.
//
// Pure functions, loaded from dist-test/.
const {
  NextScenePaint,
  SceneCardHtml,
  SceneElapsedMs,
  SceneProgress,
} = require('../dist-test/UI/js/app/lib/scene-card.js');

const Scene = (Extra = {}) => ({
  SceneID: 4,
  Label: 'Walk In',
  Duration: 90,
  Milestones: [],
  HasChatRoom: false,
  MaxGroups: null,
  Colour: '#1E88E5',
  Icon: 'door-open',
  TimerStartedAt: null,
  TimerElapsedMs: null,
  ...Extra,
});
const Entry = (Extra = {}, ReceivedAt = 10_000) => ({ Scene: Scene(Extra), ReceivedAt });

const HOSTILE = '<img src=x onerror=alert(1)>';
const QUOTES = '"onmouseover="x';

// --- SceneElapsedMs ----------------------------------------------------------------

test('a scene that has not been started has no elapsed time', () => {
  assert.equal(SceneElapsedMs(Entry(), 50_000), null);
});

test('the time since the push arrived is added to what had run when it was sent', () => {
  const Running = Entry({ TimerElapsedMs: 4_000 }, 10_000);
  assert.equal(SceneElapsedMs(Running, 10_000), 4_000);
  assert.equal(SceneElapsedMs(Running, 12_500), 6_500);
});

test('a clock that went back since the push counts as no time passed', () => {
  assert.equal(SceneElapsedMs(Entry({ TimerElapsedMs: 4_000 }, 10_000), 9_000), 4_000);
});

// --- NextScenePaint ------------------------------------------------------------------

test('nothing is painted when no scene is running', () => {
  assert.equal(NextScenePaint([], 0), null);
  assert.equal(NextScenePaint([Entry()], 20_000), null);
});

test('a scene with no length, or one that has finished, does not tick', () => {
  assert.equal(NextScenePaint([Entry({ Duration: null, TimerElapsedMs: 1_000 })], 10_000), null);
  assert.equal(NextScenePaint([Entry({ Duration: 0, TimerElapsedMs: 1_000 })], 10_000), null);
  // 90 s long, 90 s run: over.
  assert.equal(NextScenePaint([Entry({ TimerElapsedMs: 90_000 })], 10_000), null);
  assert.equal(NextScenePaint([Entry({ TimerElapsedMs: 80_000 })], 30_000), null);
});

test('the next paint is just past the next second, so the readout has rolled over', () => {
  // 5000 s long: the bar's step is 5 s, so the next second is always sooner.
  const Slow = Entry({ Duration: 5_000, TimerElapsedMs: 250 });
  assert.equal(NextScenePaint([Slow], 10_000), 751);
  assert.equal(NextScenePaint([Entry({ Duration: 5_000, TimerElapsedMs: 0 })], 10_000), 1001);
  assert.equal(NextScenePaint([Entry({ Duration: 5_000, TimerElapsedMs: 999 })], 10_000), 2);
});

test('a short scene is painted as often as its bar moves, but never faster than every 100 ms', () => {
  // The bar moves in 0.1% steps: 90 s -> 90 ms, which is under the floor.
  assert.equal(NextScenePaint([Entry({ Duration: 90, TimerElapsedMs: 500 })], 10_000), 100);
  // 400 s -> a step of 400 ms, sooner than the second.
  assert.equal(NextScenePaint([Entry({ Duration: 400, TimerElapsedMs: 500 })], 10_000), 400);
  // 3600 s -> the second is sooner.
  assert.equal(NextScenePaint([Entry({ Duration: 3600, TimerElapsedMs: 500 })], 10_000), 501);
});

test('with several scenes running, the soonest paint wins and idle ones are ignored', () => {
  const Scenes = [
    Entry({ SceneID: 1, Duration: 5_000, TimerElapsedMs: 100 }),
    Entry({ SceneID: 2 }),
    Entry({ SceneID: 3, Duration: 5_000, TimerElapsedMs: 900 }),
    Entry({ SceneID: 4, Duration: 100, TimerElapsedMs: 100_000 }),
  ];
  assert.equal(NextScenePaint(Scenes, 10_000), 101);
});

test('the time since the push is part of it', () => {
  const Running = Entry({ Duration: 5_000, TimerElapsedMs: 0 }, 10_000);
  assert.equal(NextScenePaint([Running], 10_400), 601);
});

// --- SceneProgress ------------------------------------------------------------------

test('a scene with no length has no progress to show', () => {
  assert.equal(SceneProgress(Entry({ Duration: null }), 10_000), null);
  assert.equal(SceneProgress(Entry({ Duration: 0, TimerElapsedMs: 5 }), 10_000), null);
});

test('an unstarted scene shows its full length and an empty bar', () => {
  assert.deepEqual(SceneProgress(Entry(), 99_999), { Scale: 0, Remaining: '1:30', Ended: false });
});

test('a running scene shows what is left and how far the bar has gone', () => {
  const Running = Entry({ TimerElapsedMs: 30_000 }, 10_000);
  const Start = SceneProgress(Running, 10_000);
  assert.equal(Start.Remaining, '1:00');
  assert.ok(Math.abs(Start.Scale - 1 / 3) < 1e-9);
  assert.equal(Start.Ended, false);
  assert.deepEqual(SceneProgress(Running, 25_000), { Scale: 0.5, Remaining: '0:45', Ended: false });
});

test('a scene that has run its length is marked ended, with a full bar and 0:00', () => {
  const Done = SceneProgress(Entry({ TimerElapsedMs: 89_000 }, 10_000), 12_000);
  assert.deepEqual(Done, { Scale: 1, Remaining: '0:00', Ended: true });
  assert.equal(SceneProgress(Entry({ TimerElapsedMs: 1_000_000 }), 10_000).Scale, 1);
});

// --- SceneCardHtml --------------------------------------------------------------------

test('a card names the scene by its label, colour and icon, and holds the groups it is given', () => {
  const Html = SceneCardHtml(Scene({ Duration: null }), '<div class="flow-group"></div>', {
    Editing: false,
  });
  assert.match(Html, /data-id="4" draggable="false"/);
  assert.match(
    Html,
    /<span class="flow-scene-label text-truncate" title="Walk In">Walk In<\/span>/
  );
  assert.match(Html, /--script-accent:#1E88E5/);
  assert.match(Html, /bi bi-door-open/);
  assert.match(Html, /<div class="flow-scene-groups" data-scene-id="4"><div class="flow-group">/);
  assert.doesNotMatch(Html, /flow-scene-empty/);
});

test('a scene with no groups says so', () => {
  assert.match(
    SceneCardHtml(Scene(), '', { Editing: false }),
    /<div class="flow-scene-empty text-muted text-sm">No Group<\/div>/
  );
});

test('a scene with no length has no timer, no start button and no bar', () => {
  const Html = SceneCardHtml(Scene({ Duration: null }), '', { Editing: false });
  assert.doesNotMatch(Html, /flow-scene-timer|progressbar|data-action="start"/);
});

test('a scene with a length shows its timer, a labelled progress bar and a start button', () => {
  const Html = SceneCardHtml(Scene(), '', { Editing: false });
  assert.match(Html, /<span class="flow-scene-remaining">1:30<\/span>/);
  assert.match(
    Html,
    /role="progressbar" aria-label="Walk In progress" aria-valuemin="0" aria-valuemax="100"/
  );
  assert.match(
    Html,
    /data-action="start" title="Start the timer" aria-label="Start the timer: Walk In"/
  );
});

test('the chat button is there only for a scene with a chat room', () => {
  assert.doesNotMatch(SceneCardHtml(Scene(), '', { Editing: false }), /data-action="chat"/);
  assert.match(
    SceneCardHtml(Scene({ HasChatRoom: true }), '', { Editing: false }),
    /data-action="chat" title="Open chat" aria-label="Open chat: Walk In"/
  );
});

test('Edit mode adds the grip, duplicate and edit, and lets the card be dragged', () => {
  const Editing = SceneCardHtml(Scene(), '', { Editing: true });
  assert.match(Editing, /draggable="true"/);
  assert.match(Editing, /script-manager-grip/);
  assert.match(Editing, /data-action="duplicate" title="Duplicate scene"/);
  assert.match(Editing, /data-action="edit" title="Edit scene" aria-label="Edit scene: Walk In"/);
  const Showing = SceneCardHtml(Scene(), '', { Editing: false });
  assert.doesNotMatch(Showing, /script-manager-grip|data-action="duplicate"|data-action="edit"/);
  assert.match(Showing, /draggable="false"/);
});

test('every control on a card is a button that names its scene', () => {
  const Html = SceneCardHtml(Scene({ HasChatRoom: true }), '', { Editing: true });
  const Buttons = startTags(Html).filter((Tag) => Tag.Name === 'button');
  assert.deepEqual(
    Buttons.map((Tag) => Tag.Attrs['data-action']),
    ['chat', 'start', 'duplicate', 'edit']
  );
  for (const Button of Buttons) {
    assert.equal(Button.Attrs.type, 'button');
    assert.match(Button.Attrs['aria-label'], /: Walk In$/);
  }
});

test('milestones are marked on the bar and listed beneath it', () => {
  const Html = SceneCardHtml(
    Scene({
      Milestones: [
        { Label: 'Warning', Offset: 45, Colour: '#E53935' },
        { Label: '', Offset: 60, Colour: '#43A047' },
      ],
    }),
    '',
    { Editing: false }
  );
  assert.match(
    Html,
    /<span class="flow-milestone" style="left:50%;background:#E53935" title="Warning · 0:45">/
  );
  assert.match(Html, /style="left:66\.6+\d*%;background:#43A047" title="1:00"/);
  assert.match(
    Html,
    /<span class="flow-colour-dot" style="background:#E53935"><\/span>Warning<\/span>/
  );
  // With no label the chip says when.
  assert.match(
    Html,
    /<span class="flow-colour-dot" style="background:#43A047"><\/span>1:00<\/span>/
  );
});

test('a milestone outside the scene is held at its ends', () => {
  const Html = SceneCardHtml(
    Scene({
      Milestones: [
        { Label: 'Late', Offset: 500, Colour: '#111111' },
        { Label: 'Early', Offset: -20, Colour: '#222222' },
      ],
    }),
    '',
    { Editing: false }
  );
  assert.match(Html, /left:100%;background:#111111/);
  assert.match(Html, /left:0%;background:#222222/);
});

test('a scene with milestones but no length draws none', () => {
  const Html = SceneCardHtml(
    Scene({ Duration: null, Milestones: [{ Label: 'A', Offset: 5, Colour: '#111111' }] }),
    '',
    { Editing: false }
  );
  assert.doesNotMatch(Html, /flow-milestone/);
});

test('a hostile label, icon, colour or milestone is escaped wherever it is printed', () => {
  for (const Bad of [HOSTILE, QUOTES]) {
    const Html = SceneCardHtml(
      Scene({
        Label: Bad,
        Icon: Bad,
        Colour: Bad,
        HasChatRoom: true,
        Milestones: [{ Label: Bad, Offset: 30, Colour: Bad }],
      }),
      '',
      { Editing: true }
    );
    assert.deepEqual(injectedMarkup(Html), [], Bad);
    assert.doesNotMatch(Html, /<img|"onmouseover/);
  }
  const Html = SceneCardHtml(Scene({ Label: HOSTILE }), '', { Editing: false });
  assert.match(Html, /title="&lt;img src=x onerror=alert\(1\)&gt;"/);
  assert.match(Html, /aria-label="&lt;img src=x onerror=alert\(1\)&gt; progress"/);
  assert.match(Html, /aria-label="Start the timer: &lt;img/);
});
