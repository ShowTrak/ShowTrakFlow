// src/Modules/SceneManager: the scenes, the ordered body of the show. A scene
// can have a length, milestones, a limit on how many groups fit and a chat
// room; its timer is the moment it was started, kept in the show so it carries
// on through a restart. Each view says how long the timer had run when it was
// sent, so the clock is injected here. Run over a real temp database with a
// recording bus.
const test = require('node:test');
const assert = require('node:assert/strict');

const { QuietLogs, OpenShow } = require('./helpers/data-helpers');
const { FakeClock } = require('./helpers/fake-clock');
QuietLogs();

const { CreateSceneManager } = require('../dist/Modules/SceneManager');
const Show = require('../dist/common/show');

const Labels = (List) => List.map((Scene) => Scene.Label);

function Setup(t, Start = 1_000_000) {
  const Clock = FakeClock(Start);
  return { ...OpenShow(t, { Now: Clock }), Clock };
}

// --- Creating ----------------------------------------------------------------

test('a new show has no scenes', async (t) => {
  const { Scenes } = Setup(t);
  assert.deepEqual(await Scenes.GetAll(), []);
});

test('Create makes a scene with the defaults, at the end, and announces the whole list', async (t) => {
  const { Scenes, Bus } = Setup(t);
  const [Err, Scene] = await Scenes.Create({ Label: 'Stage' });
  assert.equal(Err, null);
  assert.deepEqual(
    {
      Label: Scene.Label,
      Duration: Scene.Duration,
      Milestones: Scene.Milestones,
      HasChatRoom: Scene.HasChatRoom,
      MaxGroups: Scene.MaxGroups,
      Colour: Scene.Colour,
      Icon: Scene.Icon,
      TimerStartedAt: Scene.TimerStartedAt,
      TimerElapsedMs: Scene.TimerElapsedMs,
      SortOrder: Scene.SortOrder,
    },
    {
      Label: 'Stage',
      Duration: null,
      Milestones: [],
      HasChatRoom: false,
      MaxGroups: null,
      Colour: Show.DEFAULT_SCENE_COLOUR,
      Icon: Show.DEFAULT_SCENE_ICON,
      TimerStartedAt: null,
      TimerElapsedMs: null,
      SortOrder: 0,
    }
  );
  await Scenes.Create({ Label: 'Wings' });
  assert.deepEqual(Labels(await Scenes.GetAll()), ['Stage', 'Wings']);
  const Announced = Bus.Of('ScenesUpdated');
  assert.equal(Announced.length, 2);
  assert.deepEqual(Labels(Announced[1][0]), ['Stage', 'Wings']);
});

test('Create keeps what the patch gives it', async (t) => {
  const { Scenes } = Setup(t);
  const [Err, Scene] = await Scenes.Create({
    Label: 'Scene Change',
    Duration: 90,
    Milestones: [{ Label: 'Fly out', Offset: 30, Colour: '#43A047' }],
    HasChatRoom: true,
    MaxGroups: 2,
    Colour: '#43A047',
    Icon: 'star',
  });
  assert.equal(Err, null);
  assert.deepEqual(
    [
      Scene.Duration,
      Scene.Milestones,
      Scene.HasChatRoom,
      Scene.MaxGroups,
      Scene.Colour,
      Scene.Icon,
    ],
    [90, [{ Label: 'Fly out', Offset: 30, Colour: '#43A047' }], true, 2, '#43A047', 'star']
  );
});

test('Create needs a label, and announces nothing when it refuses', async (t) => {
  const { Scenes, Bus } = Setup(t);
  assert.deepEqual(await Scenes.Create({}), ['A scene label is required', null]);
  assert.deepEqual(await Scenes.Create({ Label: '' }), ['A scene label is required', null]);
  assert.deepEqual(Bus.Emitted, []);
});

// --- Reading -----------------------------------------------------------------

test('Get finds a scene by number or numeric string, and answers null for anything else', async (t) => {
  const { Scenes } = Setup(t);
  const [, Scene] = await Scenes.Create({ Label: 'Stage' });
  assert.equal((await Scenes.Get(Scene.SceneID)).Label, 'Stage');
  assert.equal((await Scenes.Get(String(Scene.SceneID))).Label, 'Stage');
  for (const Bad of [404, null, undefined, 'x', 1.5]) {
    assert.equal(await Scenes.Get(Bad), null, String(Bad));
  }
});

test('a scene with damaged data in the database reads with safe defaults', async (t) => {
  const { Scenes, Db } = Setup(t);
  await Db.Run(
    `INSERT INTO Scenes (Label, Duration, Milestones, HasChatRoom, MaxGroups, Colour, Icon, SortOrder, Timestamp, UpdatedAt)
     VALUES ('', 'abc', '{broken', 7, '', '  ', '', 0, 1, 1)`
  );
  await Db.Run(
    `INSERT INTO Scenes (Label, Milestones, SortOrder, Timestamp, UpdatedAt)
     VALUES ('Wrong shape', '{"At":1}', 1, 1, 1)`
  );
  const [Damaged, WrongShape] = await Scenes.GetAll();
  assert.deepEqual(
    [Damaged.Label, Damaged.Duration, Damaged.Milestones, Damaged.HasChatRoom, Damaged.MaxGroups],
    ['Scene', null, [], false, null],
    'only a 1 turns the chat room on'
  );
  assert.equal(Damaged.Colour, Show.DEFAULT_SCENE_COLOUR);
  assert.equal(Damaged.Icon, Show.DEFAULT_SCENE_ICON);
  assert.deepEqual(WrongShape.Milestones, []);
});

// --- Updating ----------------------------------------------------------------

test('Update changes the fields in the patch only, and announces', async (t) => {
  const { Scenes, Bus } = Setup(t);
  const [, Scene] = await Scenes.Create({ Label: 'Stage', Duration: 60, Colour: '#43A047' });
  Bus.Clear();
  const [Err, Changed] = await Scenes.Update(Scene.SceneID, {
    Label: 'Main Stage',
    Milestones: [{ Label: 'Lights', Offset: 10, Colour: '#43A047' }],
    HasChatRoom: true,
    MaxGroups: 3,
  });
  assert.equal(Err, null);
  assert.deepEqual(
    [Changed.Label, Changed.Duration, Changed.Colour, Changed.HasChatRoom, Changed.MaxGroups],
    ['Main Stage', 60, '#43A047', true, 3]
  );
  assert.deepEqual(Changed.Milestones, [{ Label: 'Lights', Offset: 10, Colour: '#43A047' }]);
  assert.equal(Bus.Of('ScenesUpdated').length, 1);
});

test('Update can clear a limit, a length and the chat room again', async (t) => {
  const { Scenes } = Setup(t);
  const [, Scene] = await Scenes.Create({
    Label: 'S',
    Duration: 60,
    MaxGroups: 2,
    HasChatRoom: true,
  });
  const [, Cleared] = await Scenes.Update(Scene.SceneID, {
    Duration: null,
    MaxGroups: null,
    HasChatRoom: false,
    Milestones: [],
  });
  assert.deepEqual(
    [Cleared.Duration, Cleared.MaxGroups, Cleared.HasChatRoom, Cleared.Milestones],
    [null, null, false, []]
  );
});

test('Update of a scene that is not there is "Scene not found", and announces nothing', async (t) => {
  const { Scenes, Bus } = Setup(t);
  assert.deepEqual(await Scenes.Update(404, { Label: 'x' }), ['Scene not found', null]);
  assert.deepEqual(Bus.Emitted, []);
});

// --- Duplicating -------------------------------------------------------------

test('Duplicate copies a scene to the end of the list without its groups, chat or timer', async (t) => {
  const { Scenes, Queue, Chat, Bus, Clock } = Setup(t);
  const [, Original] = await Scenes.Create({
    Label: 'Stage',
    Duration: 60,
    Milestones: [{ Label: 'Go', Offset: 5, Colour: '#43A047' }],
    HasChatRoom: true,
    MaxGroups: 2,
    Colour: '#43A047',
    Icon: 'star',
  });
  await Scenes.Create({ Label: 'Wings' });
  await Scenes.StartTimer(Original.SceneID);
  await Chat.Send('SCENE', Original.SceneID, 'Standby');
  const [, Group] = await Queue.Add({ Label: 'A' });
  await Queue.Move(Group.InstanceID, { Location: 'SCENE', SceneID: Original.SceneID });
  Bus.Clear();
  Clock.Advance(5000);

  const [Err, Copy] = await Scenes.Duplicate(Original.SceneID);
  assert.equal(Err, null);
  assert.notEqual(Copy.SceneID, Original.SceneID);
  assert.deepEqual(Labels(await Scenes.GetAll()), ['Stage', 'Wings', 'Stage']);
  assert.deepEqual(
    [Copy.Duration, Copy.Milestones, Copy.HasChatRoom, Copy.MaxGroups, Copy.Colour, Copy.Icon],
    [60, [{ Label: 'Go', Offset: 5, Colour: '#43A047' }], true, 2, '#43A047', 'star']
  );
  assert.equal(Copy.TimerStartedAt, null, 'the copy is not running');
  assert.deepEqual((await Chat.GetMessages('SCENE', Copy.SceneID))[1], []);
  assert.equal(
    (await Queue.GetAll()).filter((G) => G.SceneID === Copy.SceneID).length,
    0,
    'no group follows the copy'
  );
  assert.equal(
    (await Scenes.Get(Original.SceneID)).TimerStartedAt !== null,
    true,
    'the original is untouched'
  );
  assert.equal(Bus.Of('ScenesUpdated').length, 1, 'one announcement for the copy');
});

test('Duplicate of a scene that is not there is "Scene not found"', async (t) => {
  const { Scenes } = Setup(t);
  assert.deepEqual(await Scenes.Duplicate(404), ['Scene not found', null]);
});

// --- Deleting and ordering ---------------------------------------------------

test("Delete removes the scene and its chat messages, and no one else's", async (t) => {
  const { Scenes, Chat, Db, Bus } = Setup(t);
  const [, Stage] = await Scenes.Create({ Label: 'Stage', HasChatRoom: true });
  const [, Wings] = await Scenes.Create({ Label: 'Wings', HasChatRoom: true });
  const [, Room] = await Chat.Create({ Label: 'Crew' });
  await Chat.Send('SCENE', Stage.SceneID, 'one');
  await Chat.Send('SCENE', Wings.SceneID, 'two');
  await Chat.Send('CUSTOM', Room.RoomID, 'three');
  // A custom room that happens to have the same number as the scene.
  await Db.Run(
    "INSERT INTO ChatMessages (RoomType, RoomID, AuthorLabel, AuthorIcon, AuthorColour, Message, Timestamp) VALUES ('CUSTOM', ?, 'a', 'b', 'c', 'same number', 1)",
    [Stage.SceneID]
  );
  Bus.Clear();
  assert.deepEqual(await Scenes.Delete(Stage.SceneID), [null, true]);
  assert.deepEqual(Labels(await Scenes.GetAll()), ['Wings']);
  const [, Rows] = await Db.All('SELECT Message FROM ChatMessages ORDER BY MessageID');
  assert.deepEqual(
    Rows.map((R) => R.Message),
    ['two', 'three', 'same number']
  );
  assert.deepEqual(Labels(Bus.Of('ScenesUpdated')[0][0]), ['Wings']);
});

test('Delete of a scene that is not there is "Scene not found", and announces nothing', async (t) => {
  const { Scenes, Bus } = Setup(t);
  assert.deepEqual(await Scenes.Delete(404), ['Scene not found', null]);
  assert.deepEqual(Bus.Emitted, []);
});

test('the scenes keep their order after a delete, and a new one goes last', async (t) => {
  const { Scenes } = Setup(t);
  const [, A] = await Scenes.Create({ Label: 'A' });
  const [, B] = await Scenes.Create({ Label: 'B' });
  await Scenes.Create({ Label: 'C' });
  await Scenes.Delete(B.SceneID);
  assert.deepEqual(Labels(await Scenes.GetAll()), ['A', 'C']);
  await Scenes.Create({ Label: 'D' });
  assert.deepEqual(Labels(await Scenes.GetAll()), ['A', 'C', 'D']);
  assert.equal((await Scenes.Get(A.SceneID)).SortOrder, 0);
});

test('Reorder puts the scenes in the order given and announces it', async (t) => {
  const { Scenes, Bus } = Setup(t);
  const [, A] = await Scenes.Create({ Label: 'A' });
  const [, B] = await Scenes.Create({ Label: 'B' });
  const [, C] = await Scenes.Create({ Label: 'C' });
  Bus.Clear();
  assert.deepEqual(await Scenes.Reorder([C.SceneID, A.SceneID, B.SceneID]), [null, true]);
  assert.deepEqual(Labels(await Scenes.GetAll()), ['C', 'A', 'B']);
  assert.deepEqual(Labels(Bus.Of('ScenesUpdated')[0][0]), ['C', 'A', 'B']);
});

// --- The timer ---------------------------------------------------------------

test('StartTimer needs a length', async (t) => {
  const { Scenes, Bus } = Setup(t);
  const [, NoLength] = await Scenes.Create({ Label: 'None' });
  const [, Zero] = await Scenes.Create({ Label: 'Zero', Duration: 0 });
  assert.deepEqual(await Scenes.StartTimer(NoLength.SceneID), [
    'This scene has no duration set',
    null,
  ]);
  assert.deepEqual(await Scenes.StartTimer(Zero.SceneID), ['This scene has no duration set', null]);
  assert.deepEqual(await Scenes.StartTimer(404), ['Scene not found', null]);
  Bus.Clear();
  assert.equal((await Scenes.Get(NoLength.SceneID)).TimerStartedAt, null);
  assert.deepEqual(Bus.Emitted, []);
});

test('StartTimer records the moment, and every view says how long it had run when sent', async (t) => {
  const { Scenes, Bus, Clock } = Setup(t, 5_000);
  const [, Scene] = await Scenes.Create({ Label: 'Stage', Duration: 60 });
  assert.equal(Scene.TimerElapsedMs, null, 'not started');
  const [Err, Started] = await Scenes.StartTimer(Scene.SceneID);
  assert.equal(Err, null);
  assert.deepEqual([Started.TimerStartedAt, Started.TimerElapsedMs], [5_000, 0]);
  Clock.Advance(12_500);
  assert.equal((await Scenes.Get(Scene.SceneID)).TimerElapsedMs, 12_500);
  assert.equal((await Scenes.GetAll())[0].TimerElapsedMs, 12_500);
  Bus.Clear();
  Clock.Advance(500);
  await Scenes.Update(Scene.SceneID, { Label: 'Stage 2' });
  assert.equal(Bus.Of('ScenesUpdated')[0][0][0].TimerElapsedMs, 13_000, 'announced as of now');
});

test('StartTimer again starts it from the beginning', async (t) => {
  const { Scenes, Clock } = Setup(t, 1_000);
  const [, Scene] = await Scenes.Create({ Label: 'Stage', Duration: 60 });
  await Scenes.StartTimer(Scene.SceneID);
  Clock.Advance(30_000);
  const [, Again] = await Scenes.StartTimer(Scene.SceneID);
  assert.deepEqual([Again.TimerStartedAt, Again.TimerElapsedMs], [31_000, 0]);
});

test('a running timer carries on through a restart, from the moment it was stored', async (t) => {
  const { Scenes, Db, Bus, Lock, Clock } = Setup(t, 1_000);
  const [, Scene] = await Scenes.Create({ Label: 'Stage', Duration: 60 });
  await Scenes.StartTimer(Scene.SceneID);
  Clock.Advance(20_000);
  const Restarted = CreateSceneManager({ Db, Broadcast: Bus, Lock, Now: Clock });
  const [Back] = await Restarted.GetAll();
  assert.deepEqual([Back.TimerStartedAt, Back.TimerElapsedMs], [1_000, 20_000]);
});

test('a clock that has gone backwards never reports negative time', async (t) => {
  const { Scenes, Clock } = Setup(t, 10_000);
  const [, Scene] = await Scenes.Create({ Label: 'Stage', Duration: 60 });
  await Scenes.StartTimer(Scene.SceneID);
  Clock.Set(4_000);
  assert.equal((await Scenes.Get(Scene.SceneID)).TimerElapsedMs, 0);
});

test("changing a scene's length does not restart or stop its timer", async (t) => {
  const { Scenes, Clock } = Setup(t, 1_000);
  const [, Scene] = await Scenes.Create({ Label: 'Stage', Duration: 60 });
  await Scenes.StartTimer(Scene.SceneID);
  Clock.Advance(5_000);
  const [, Changed] = await Scenes.Update(Scene.SceneID, { Duration: 120 });
  assert.deepEqual(
    [Changed.Duration, Changed.TimerStartedAt, Changed.TimerElapsedMs],
    [120, 1_000, 5_000]
  );
});

// --- Reload and failures -----------------------------------------------------

test('Reload reads the newly opened show and announces its scenes', async (t) => {
  const { Scenes, Db, Bus } = Setup(t);
  await Scenes.Create({ Label: 'Old show scene' });
  await Db.Run("UPDATE Scenes SET Label = 'New show scene'");
  Bus.Clear();
  await Scenes.Reload();
  assert.deepEqual(Labels(await Scenes.GetAll()), ['New show scene']);
  assert.deepEqual(Labels(Bus.Of('ScenesUpdated')[0][0]), ['New show scene']);
});

test('a database that refuses a write is reported and nothing is announced', async (t) => {
  const { Scenes, Db, Bus } = Setup(t);
  const [, Scene] = await Scenes.Create({ Label: 'Stage' });
  await Db.Run('DROP TABLE ChatMessages');
  Bus.Clear();
  assert.deepEqual(await Scenes.Delete(Scene.SceneID), ['Failed to delete the scene', null]);
  assert.deepEqual(Labels(await Scenes.GetAll()), ['Stage'], 'the scene is still there');
  assert.deepEqual(Bus.Emitted, []);
});
