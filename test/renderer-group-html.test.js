const test = require('node:test');
const assert = require('node:assert/strict');
const { injectedMarkup, startTags } = require('./helpers/ui-source');

// Covers src/UI/js/app/lib/group-html.ts: how a group is drawn in the queue, in
// a flow, in a scene and in the completed list, and the one-line summary of the
// queue in the bottom bar. A group's label, time, notes, flags and colour are
// typed by operators (and notes by remote users) and kept in the show file, so
// each is untrusted wherever it is printed: text, title, aria-label and style.
// The row's Draggable / Opens / Unread / NotesOpen options decide what the page
// can do with it, so they are checked too.
//
// Pure functions, loaded from dist-test/.
const {
  CountNotes,
  FlagIconsHtml,
  FormatNoteTime,
  GroupRowHtml,
  SceneGroupHtml,
  SummariseQueue,
} = require('../dist-test/UI/js/app/lib/group-html.js');

const HOSTILE = '<img src=x onerror=alert(1)>';
const QUOTES = '"onmouseover="x';

const Flag = (Extra = {}) => ({
  Label: 'Wheelchair',
  Icon: 'universal-access',
  Colour: '#F4C453',
  Comment: null,
  Timestamp: 1,
  AuthorID: 0,
  ...Extra,
});
const Note = (Extra = {}) => ({
  Message: 'Running late',
  Timestamp: Date.UTC(2026, 11, 24, 19, 30),
  AuthorID: 0,
  ...Extra,
});
const Group = (Extra = {}) => ({
  GroupID: 'g1',
  Label: 'Smith Party',
  Time: '19:30',
  Colour: '#43A047',
  Notes: [],
  Flags: [],
  InstanceID: 12,
  Location: 'SCENE',
  SceneID: 4,
  SourceFlowID: null,
  ...Extra,
});
const SceneOptions = (Extra = {}) => ({
  Draggable: false,
  Unread: false,
  NotesOpen: false,
  ...Extra,
});

// --- FormatNoteTime -----------------------------------------------------------------

test("a note time is printed in the reader's format, with the day and the time", () => {
  const Text = FormatNoteTime(new Date(2026, 11, 24, 19, 30).getTime());
  assert.match(Text, /24/);
  assert.match(Text, /19|7/);
  assert.match(Text, /30/);
});

test('a time that is not one is left blank, never "Invalid Date"', () => {
  for (const Value of [NaN, Infinity, -Infinity, 8.64e15 + 1]) {
    assert.equal(FormatNoteTime(Value), '', String(Value));
  }
});

// --- CountNotes ---------------------------------------------------------------------

test('notes are counted in the singular and the plural', () => {
  assert.equal(CountNotes(0), '0 notes');
  assert.equal(CountNotes(1), '1 note');
  assert.equal(CountNotes(2), '2 notes');
});

// --- FlagIconsHtml ------------------------------------------------------------------

test('a group with no flags has no flag icons', () => {
  assert.equal(FlagIconsHtml({ Flags: [] }), '');
});

test('each flag is an icon in its colour, named for people who cannot see it', () => {
  const Html = FlagIconsHtml({
    Flags: [
      Flag(),
      Flag({ Label: 'Birthday', Icon: 'cake', Colour: '#E53935', Comment: 'Ruby is 9' }),
    ],
  });
  const Icons = startTags(Html).filter((Tag) => Tag.Name === 'i');
  assert.equal(Icons.length, 2);
  assert.equal(Icons[0].Attrs.class, 'bi bi-universal-access');
  assert.equal(Icons[0].Attrs.style, 'color:#F4C453');
  assert.equal(Icons[0].Attrs.role, 'img');
  assert.equal(Icons[0].Attrs.title, 'Wheelchair');
  assert.equal(Icons[0].Attrs['aria-label'], 'Wheelchair');
  // A comment is part of what the flag says.
  assert.equal(Icons[1].Attrs.title, 'Birthday: Ruby is 9');
  assert.equal(Icons[1].Attrs['aria-label'], 'Birthday: Ruby is 9');
  assert.match(Html, /^<span class="flow-group-flags">/);
});

test('an empty comment is no comment', () => {
  assert.match(FlagIconsHtml({ Flags: [Flag({ Comment: '' })] }), /title="Wheelchair"/);
});

test('a flag with markup in its label, comment, icon or colour is escaped', () => {
  for (const Bad of [HOSTILE, QUOTES]) {
    const Html = FlagIconsHtml({
      Flags: [Flag({ Label: Bad, Comment: Bad, Icon: Bad, Colour: Bad })],
    });
    assert.deepEqual(injectedMarkup(Html), [], Bad);
  }
  assert.match(
    FlagIconsHtml({ Flags: [Flag({ Label: 'a<b', Comment: 'c"d' })] }),
    /title="a&lt;b: c&quot;d" aria-label="a&lt;b: c&quot;d"/
  );
});

// --- GroupRowHtml ---------------------------------------------------------------------

test('a group row leads with its colour and time, and shows its flags and note count after', () => {
  const Html = GroupRowHtml(Group({ Flags: [Flag()], Notes: [Note(), Note()] }), 12, {
    Draggable: true,
    Opens: true,
  });
  assert.match(Html, /data-id="12" draggable="true"/);
  assert.match(
    Html,
    /<span class="flow-colour-dot" style="background:#43A047"><\/span><span class="flow-group-time">19:30<\/span>/
  );
  assert.match(Html, /Smith Party/);
  assert.match(Html, /flow-group-flags/);
  assert.match(Html, /class="flow-group-note-count text-muted text-sm" title="2 notes"/);
  assert.match(Html, /<\/i> 2<\/span>/);
});

test('a group with no time, no colour, no flags and no notes shows only its label', () => {
  const Html = GroupRowHtml(Group({ Time: null, Colour: null }), 3, {
    Draggable: false,
    Opens: false,
  });
  assert.match(Html, /<span class="flow-colour-dot"><\/span>/);
  assert.doesNotMatch(Html, /flow-group-time|flow-group-flags|flow-group-note-count/);
  assert.match(Html, /draggable="false"/);
});

test('the actions the caller passes end up on the row', () => {
  const Html = GroupRowHtml(Group(), 3, {
    Draggable: false,
    Opens: false,
    Actions: '<button type="button" class="act"></button>',
  });
  assert.match(Html, /class="act"/);
});

test('a group row escapes its label, time and colour', () => {
  for (const Bad of [HOSTILE, QUOTES]) {
    const Html = GroupRowHtml(
      Group({
        Label: Bad,
        Time: Bad,
        Colour: Bad,
        Flags: [Flag({ Label: Bad })],
        Notes: [Note({ Message: Bad })],
      }),
      1,
      { Draggable: true, Opens: true }
    );
    assert.deepEqual(injectedMarkup(Html), [], Bad);
  }
});

// --- SceneGroupHtml ---------------------------------------------------------------------

test('a group in a scene shows its time, label, flags and an edit button', () => {
  const Html = SceneGroupHtml(Group({ Flags: [Flag()] }), SceneOptions());
  assert.match(
    Html,
    /<div class="flow-group" data-id="12" draggable="false" style="--group-colour:#43A047">/
  );
  assert.match(Html, /<span class="flow-group-time">19:30<\/span>/);
  assert.match(
    Html,
    /<span class="flow-group-label text-truncate" title="Smith Party">Smith Party<\/span>/
  );
  assert.match(Html, /flow-group-flags/);
  assert.match(
    Html,
    /class="flow-icon-btn flow-group-edit" title="Edit group" aria-label="Edit Smith Party"/
  );
});

test('a group is identified by its instance, since the same group can be in the show twice', () => {
  assert.match(
    SceneGroupHtml(Group({ InstanceID: 99, GroupID: 'same' }), SceneOptions()),
    /data-id="99"/
  );
});

test('a group with no time shows a placeholder, and one with no colour has no colour variable', () => {
  const Html = SceneGroupHtml(Group({ Time: null, Colour: null }), SceneOptions());
  assert.match(Html, /<span class="flow-group-time">--:--<\/span>/);
  assert.doesNotMatch(Html, /--group-colour/);
});

test('only a group that can be dragged is draggable', () => {
  assert.match(SceneGroupHtml(Group(), SceneOptions({ Draggable: true })), /draggable="true"/);
  assert.match(SceneGroupHtml(Group(), SceneOptions({ Draggable: false })), /draggable="false"/);
});

test('notes get a button, with how many, that says whether they are open or unread', () => {
  const None = SceneGroupHtml(Group(), SceneOptions({ Unread: true }));
  assert.doesNotMatch(None, /flow-group-notes/);

  const Closed = SceneGroupHtml(Group({ Notes: [Note(), Note()] }), SceneOptions());
  assert.match(
    Closed,
    /flow-group-notes-btn" title="2 notes" aria-label="2 notes" aria-expanded="false"/
  );
  assert.doesNotMatch(Closed, /has-unread|class="flow-group-notes /);

  const Unread = SceneGroupHtml(Group({ Notes: [Note()] }), SceneOptions({ Unread: true }));
  assert.match(Unread, /flow-group-notes-btn has-unread" title="1 note"/);
});

test('open notes are listed under the group, each with when it was written', () => {
  const Html = SceneGroupHtml(
    Group({ Notes: [Note({ Message: 'First' }), Note({ Message: 'Second' })] }),
    SceneOptions({ NotesOpen: true })
  );
  assert.match(Html, /aria-expanded="true"/);
  assert.match(
    Html,
    /<div class="flow-group-notes d-grid gap-2"><div class="flow-group-note">First<div class="text-muted text-sm">/
  );
  assert.equal((Html.match(/class="flow-group-note"/g) || []).length, 2);
});

test('a group, note or flag with markup in it is escaped', () => {
  for (const Bad of [HOSTILE, QUOTES]) {
    const Html = SceneGroupHtml(
      Group({
        Label: Bad,
        Time: Bad,
        Colour: Bad,
        Flags: [Flag({ Label: Bad, Comment: Bad, Icon: Bad, Colour: Bad })],
        Notes: [Note({ Message: Bad })],
      }),
      SceneOptions({ NotesOpen: true, Unread: true, Draggable: true })
    );
    assert.deepEqual(injectedMarkup(Html), [], Bad);
  }
  const Html = SceneGroupHtml(Group({ Label: HOSTILE }), SceneOptions());
  assert.match(Html, /aria-label="Edit &lt;img src=x onerror=alert\(1\)&gt;"/);
});

// --- SummariseQueue ----------------------------------------------------------------------

test('an empty queue says no groups are loaded', () => {
  assert.equal(SummariseQueue([]), 'No groups loaded');
});

test('the summary counts the queue, the scenes and, once there are any, the completed', () => {
  const Where = (...Locations) => Locations.map((Location) => ({ Location }));
  assert.equal(SummariseQueue(Where('QUEUE', 'QUEUE', 'SCENE')), '2 in the queue · 1 in scenes');
  assert.equal(
    SummariseQueue(Where('QUEUE', 'SCENE', 'SCENE', 'DONE', 'DONE', 'DONE')),
    '1 in the queue · 2 in scenes · 3 completed'
  );
  assert.equal(SummariseQueue(Where('DONE')), '0 in the queue · 0 in scenes · 1 completed');
});
