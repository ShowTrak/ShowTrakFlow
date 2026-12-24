// src/Modules/QueueManager: the running show. Loading a flow copies its groups
// into the queue; each group then moves into a scene, through the scenes and to
// done. Everything is written as it happens so the running show survives a
// restart or a crash, and the copies are the show's own: changing one never
// changes the flow it came from. Run over a real temp database with a
// recording bus.
const test = require('node:test');
const assert = require('node:assert/strict');

const { QuietLogs, OpenShow, CountingDb } = require('./helpers/data-helpers');
QuietLogs();

const { CreateQueueManager } = require('../dist/Modules/QueueManager');

const Ids = (List) => List.map((G) => G.GroupID);
const Where = (List) => List.map((G) => `${G.GroupID}@${G.Location}${G.SceneID ?? ''}`);

// A flow "Monday" with the given groups, and two scenes.
async function Setup(t, Labels = ['A', 'B', 'C']) {
  const Show = OpenShow(t);
  const [, Flow] = await Show.Flows.Create({ Label: 'Monday' });
  for (const Label of Labels) {
    await Show.Flows.CreateGroup(Flow.FlowID, { GroupID: Label, Label: `Group ${Label}` });
  }
  const [, Stage] = await Show.Scenes.Create({ Label: 'Stage' });
  const [, Wings] = await Show.Scenes.Create({ Label: 'Wings' });
  return { ...Show, Flow, Stage, Wings };
}

async function Loaded(t, Labels) {
  const Show = await Setup(t, Labels);
  await Show.Queue.LoadFlow(Show.Flow.FlowID);
  Show.Bus.Clear();
  return Show;
}

const Instance = async (Queue, GroupID) =>
  (await Queue.GetAll()).find((G) => G.GroupID === GroupID);

// --- Loading a flow ----------------------------------------------------------

test('a new show has an empty queue', async (t) => {
  const { Queue } = OpenShow(t);
  assert.deepEqual(await Queue.GetAll(), []);
});

test("LoadFlow copies the flow's groups into the queue, in order, and announces the list", async (t) => {
  const { Queue, Flows, Flow, Bus } = await Setup(t);
  await Flows.UpdateGroup((await Flows.GetGroups(Flow.FlowID))[1][0].RowID, {
    Time: '19:30',
    Colour: '#E53935',
    Notes: [{ Message: 'hold' }],
    Flags: [{ Label: 'Fog', Icon: 'cloud', Colour: '#5B8DEF' }],
  });
  Bus.Clear();
  assert.deepEqual(await Queue.LoadFlow(Flow.FlowID), [null, true]);
  const List = await Queue.GetAll();
  assert.deepEqual(Where(List), ['A@QUEUE', 'B@QUEUE', 'C@QUEUE']);
  assert.deepEqual(
    [List[0].Label, List[0].Time, List[0].Colour, List[0].Notes, List[0].Flags],
    [
      'Group A',
      '19:30',
      '#E53935',
      [{ Message: 'hold' }],
      [{ Label: 'Fog', Icon: 'cloud', Colour: '#5B8DEF' }],
    ]
  );
  assert.ok(List.every((G) => G.SourceFlowID === Flow.FlowID && G.SceneID === null));
  assert.deepEqual(
    List.map((G) => G.SortOrder),
    [0, 1, 2]
  );
  const [Announced] = Bus.Of('QueueUpdated');
  assert.deepEqual(Ids(Announced[0]), ['A', 'B', 'C']);
});

test('loading a flow replaces the running show, groups in scenes and done included', async (t) => {
  const { Queue, Flow, Stage } = await Loaded(t);
  const A = await Instance(Queue, 'A');
  const B = await Instance(Queue, 'B');
  await Queue.Move(A.InstanceID, { Location: 'SCENE', SceneID: Stage.SceneID });
  await Queue.Move(B.InstanceID, { Location: 'DONE' });
  await Queue.Add({ Label: 'Extra' });
  assert.equal((await Queue.GetAll()).length, 4);
  assert.deepEqual(await Queue.LoadFlow(Flow.FlowID), [null, true]);
  assert.deepEqual(Where(await Queue.GetAll()), ['A@QUEUE', 'B@QUEUE', 'C@QUEUE']);
});

test('loading a flow leaves the flow itself as it was', async (t) => {
  const { Queue, Flows, Flow, Db } = await Setup(t);
  const [, Before] = await Db.All('SELECT * FROM FlowGroups ORDER BY RowID');
  await Queue.LoadFlow(Flow.FlowID);
  const A = await Instance(Queue, 'A');
  await Queue.Update(A.InstanceID, { Label: 'Changed in the show' });
  await Queue.Delete((await Instance(Queue, 'B')).InstanceID);
  const [, After] = await Db.All('SELECT * FROM FlowGroups ORDER BY RowID');
  assert.deepEqual(After, Before);
  assert.deepEqual(Ids((await Flows.GetGroups(Flow.FlowID))[1]), ['A', 'B', 'C']);
});

test('changing a flow after loading it does not change the running show', async (t) => {
  const { Queue, Flows, Flow } = await Setup(t);
  await Queue.LoadFlow(Flow.FlowID);
  const [, Groups] = await Flows.GetGroups(Flow.FlowID);
  await Flows.UpdateGroup(Groups[0].RowID, { Label: 'Renamed in the flow' });
  await Flows.DeleteGroup(Groups[1].RowID);
  assert.deepEqual(
    (await Queue.GetAll()).map((G) => G.Label),
    ['Group A', 'Group B', 'Group C']
  );
});

test('an empty flow clears the running show', async (t) => {
  const { Queue, Flows } = await Loaded(t);
  const [, Empty] = await Flows.Create({ Label: 'Empty' });
  assert.deepEqual(await Queue.LoadFlow(Empty.FlowID), [null, true]);
  assert.deepEqual(await Queue.GetAll(), []);
});

test('a flow that does not exist is refused, and the running show is left alone', async (t) => {
  const { Queue, Bus } = await Loaded(t);
  assert.deepEqual(await Queue.LoadFlow(404), ['Flow not found', null]);
  assert.deepEqual(Ids(await Queue.GetAll()), ['A', 'B', 'C']);
  assert.deepEqual(Bus.Emitted, []);
});

test('loading is all or nothing: a failure part way leaves the show that was running', async (t) => {
  const { Db, Flows, Scenes, Flow, Bus, Lock } = await Setup(t);
  const Healthy = CreateQueueManager({ Db, Broadcast: Bus, Lock, Flows, Scenes });
  await Healthy.LoadFlow(Flow.FlowID);
  await Healthy.Add({ Label: 'Mine' });
  Bus.Clear();
  const Failing = CreateQueueManager({
    Db: CountingDb(Db, { Fail: (Method) => (Method === 'Batch' ? new Error('disk full') : null) }),
    Broadcast: Bus,
    Lock,
    Flows,
    Scenes,
  });
  assert.deepEqual(await Failing.LoadFlow(Flow.FlowID), ['Failed to load the flow', null]);
  assert.deepEqual(Bus.Emitted, []);
  assert.deepEqual(Ids(await Healthy.Reload().then(() => Healthy.GetAll())), ['A', 'B', 'C', 'Q1']);
});

test('the running show is still there for a new manager, as after a restart', async (t) => {
  const { Queue, Db, Bus, Lock, Flows, Scenes, Stage } = await Loaded(t);
  const B = await Instance(Queue, 'B');
  await Queue.Move(B.InstanceID, { Location: 'SCENE', SceneID: Stage.SceneID });
  const Restarted = CreateQueueManager({ Db, Broadcast: Bus, Lock, Flows, Scenes });
  assert.deepEqual(Where(await Restarted.GetAll()), [
    'A@QUEUE',
    'C@QUEUE',
    'B@SCENE' + Stage.SceneID,
  ]);
});

// --- Adding, changing, deleting ----------------------------------------------

test('Add puts a group at the end of the queue with the next free ID (Q1, Q2, ...)', async (t) => {
  const { Queue, Bus } = OpenShow(t);
  const [Err, First] = await Queue.Add({ Label: 'Interval' });
  assert.equal(Err, null);
  assert.equal(First.GroupID, 'Q1');
  assert.equal(First.Location, 'QUEUE');
  assert.equal(First.SourceFlowID, null);
  const [, Second] = await Queue.Add({ Label: 'Encore' });
  assert.equal(Second.GroupID, 'Q2');
  const [, Custom] = await Queue.Add({ Label: 'Special', GroupID: 'SPECIAL', Time: '22:00' });
  assert.deepEqual([Custom.GroupID, Custom.Time], ['SPECIAL', '22:00']);
  assert.deepEqual(Ids(await Queue.GetAll()), ['Q1', 'Q2', 'SPECIAL']);
  assert.equal(Bus.Of('QueueUpdated').length, 3);
});

test('Add needs a label and announces nothing when it refuses', async (t) => {
  const { Queue, Bus } = OpenShow(t);
  assert.deepEqual(await Queue.Add({}), ['A group label is required', null]);
  assert.deepEqual(await Queue.Add({ Label: '' }), ['A group label is required', null]);
  assert.deepEqual(Bus.Emitted, []);
});

test('Update changes the show\'s copy only, and announces; an unknown group is "Group not found"', async (t) => {
  const { Queue, Bus } = await Loaded(t);
  const A = await Instance(Queue, 'A');
  const [Err, Changed] = await Queue.Update(A.InstanceID, {
    Label: 'New name',
    Time: '20:15',
    Notes: [{ Text: 'late' }],
  });
  assert.equal(Err, null);
  assert.deepEqual(
    [Changed.Label, Changed.Time, Changed.Notes],
    ['New name', '20:15', [{ Text: 'late' }]]
  );
  assert.equal(Changed.GroupID, 'A', 'the ID is kept');
  assert.equal(Bus.Of('QueueUpdated').length, 1);
  Bus.Clear();
  assert.deepEqual(await Queue.Update(404, { Label: 'x' }), ['Group not found', null]);
  assert.deepEqual(Bus.Emitted, []);
});

test('Delete removes a group, keeps the rest in order, and a new one goes after the last', async (t) => {
  const { Queue, Bus } = await Loaded(t);
  const B = await Instance(Queue, 'B');
  assert.deepEqual(await Queue.Delete(B.InstanceID), [null, true]);
  assert.deepEqual(Ids(await Queue.GetAll()), ['A', 'C']);
  assert.equal(Bus.Of('QueueUpdated').length, 1);
  assert.deepEqual(await Queue.Delete(B.InstanceID), ['Group not found', null]);
  await Queue.Add({ Label: 'D' });
  assert.deepEqual(Ids(await Queue.GetAll()), ['A', 'C', 'Q1']);
});

test('Reorder puts the listed groups in the order given and announces it', async (t) => {
  const { Queue, Bus } = await Loaded(t);
  const [A, B, C] = await Queue.GetAll();
  assert.deepEqual(await Queue.Reorder([C.InstanceID, A.InstanceID, B.InstanceID]), [null, true]);
  assert.deepEqual(Ids(await Queue.GetAll()), ['C', 'A', 'B']);
  assert.equal(Bus.Of('QueueUpdated').length, 1);
});

test('a group whose Notes or Flags column holds malformed JSON reads as having none', async (t) => {
  const { Queue, Db } = await Loaded(t);
  await Db.Run("UPDATE QueueGroups SET Notes = '{broken', Flags = 'not json' WHERE GroupID = 'A'");
  await Queue.Reload();
  const A = await Instance(Queue, 'A');
  assert.deepEqual([A.Notes, A.Flags], [[], []]);
});

test('a location the show does not know reads as the queue, and a damaged scene ID as none', async (t) => {
  const { Queue, Db } = await Loaded(t);
  await Db.Run("UPDATE QueueGroups SET Location = 'LIMBO', SceneID = 'x' WHERE GroupID = 'A'");
  await Queue.Reload();
  const A = await Instance(Queue, 'A');
  assert.deepEqual([A.Location, A.SceneID], ['QUEUE', null]);
});

// --- Moving ------------------------------------------------------------------

test('Move puts a group at the end of a scene, and announces the whole list', async (t) => {
  const { Queue, Bus, Stage } = await Loaded(t);
  const [A, B] = await Queue.GetAll();
  const [Err, Moved] = await Queue.Move(A.InstanceID, {
    Location: 'SCENE',
    SceneID: Stage.SceneID,
  });
  assert.equal(Err, null);
  assert.deepEqual([Moved.Location, Moved.SceneID], ['SCENE', Stage.SceneID]);
  await Queue.Move(B.InstanceID, { Location: 'SCENE', SceneID: Stage.SceneID });
  const InStage = (await Queue.GetAll()).filter((G) => G.Location === 'SCENE');
  assert.deepEqual(Ids(InStage), ['A', 'B'], 'the second joins after the first');
  assert.equal(Bus.Of('QueueUpdated').length, 2);
  assert.equal(Bus.Of('QueueUpdated')[1][0].length, 3);
});

test('Move to an index places the group among those already there', async (t) => {
  const { Queue, Stage } = await Loaded(t, ['A', 'B', 'C', 'D']);
  const Q = await Queue.GetAll();
  for (const G of Q.slice(0, 3)) {
    await Queue.Move(G.InstanceID, { Location: 'SCENE', SceneID: Stage.SceneID });
  }
  const D = await Instance(Queue, 'D');
  await Queue.Move(D.InstanceID, { Location: 'SCENE', SceneID: Stage.SceneID, Index: 1 });
  const InStage = (await Queue.GetAll()).filter((G) => G.SceneID === Stage.SceneID);
  assert.deepEqual(Ids(InStage), ['A', 'D', 'B', 'C']);
});

test('Move to index 0, or an index past the end, or a negative one, stays in range', async (t) => {
  const { Queue, Stage } = await Loaded(t, ['A', 'B', 'C']);
  const [A, B, C] = await Queue.GetAll();
  const Scene = { Location: 'SCENE', SceneID: Stage.SceneID };
  await Queue.Move(A.InstanceID, Scene);
  await Queue.Move(B.InstanceID, { ...Scene, Index: 0 });
  await Queue.Move(C.InstanceID, { ...Scene, Index: 99 });
  const InStage = () => Queue.GetAll().then((L) => L.filter((G) => G.SceneID === Stage.SceneID));
  assert.deepEqual(Ids(await InStage()), ['B', 'A', 'C']);
  await Queue.Move(C.InstanceID, { ...Scene, Index: -5 });
  assert.deepEqual(Ids(await InStage()), ['C', 'B', 'A']);
});

test('a group moved within its own scene is reordered, not added twice', async (t) => {
  const { Queue, Stage } = await Loaded(t);
  const [A, B] = await Queue.GetAll();
  const Scene = { Location: 'SCENE', SceneID: Stage.SceneID };
  await Queue.Move(A.InstanceID, Scene);
  await Queue.Move(B.InstanceID, Scene);
  await Queue.Move(B.InstanceID, { ...Scene, Index: 0 });
  assert.deepEqual(Ids((await Queue.GetAll()).filter((G) => G.Location === 'SCENE')), ['B', 'A']);
  assert.equal((await Queue.GetAll()).length, 3);
});

test('Move between scenes, back to the queue, and to done, clearing the scene when there is none', async (t) => {
  const { Queue, Stage, Wings } = await Loaded(t);
  const A = await Instance(Queue, 'A');
  await Queue.Move(A.InstanceID, { Location: 'SCENE', SceneID: Stage.SceneID });
  assert.equal((await Instance(Queue, 'A')).SceneID, Stage.SceneID);
  await Queue.Move(A.InstanceID, { Location: 'SCENE', SceneID: Wings.SceneID });
  assert.equal((await Instance(Queue, 'A')).SceneID, Wings.SceneID);
  await Queue.Move(A.InstanceID, { Location: 'DONE', SceneID: Wings.SceneID });
  assert.deepEqual(
    Where([await Instance(Queue, 'A')]),
    ['A@DONE'],
    'a scene ID is meaningless outside a scene'
  );
  await Queue.Move(A.InstanceID, { Location: 'QUEUE' });
  assert.deepEqual(Where([await Instance(Queue, 'A')]), ['A@QUEUE']);
});

test('a group sent back to the queue goes after the groups already waiting there', async (t) => {
  const { Queue, Stage } = await Loaded(t);
  const A = await Instance(Queue, 'A');
  await Queue.Move(A.InstanceID, { Location: 'SCENE', SceneID: Stage.SceneID });
  await Queue.Move(A.InstanceID, { Location: 'QUEUE' });
  assert.deepEqual(Ids((await Queue.GetAll()).filter((G) => G.Location === 'QUEUE')), [
    'B',
    'C',
    'A',
  ]);
});

test('every move is saved in the order the groups now have, one place each', async (t) => {
  const { Queue, Stage, Db } = await Loaded(t);
  const [A, B, C] = await Queue.GetAll();
  await Queue.Move(C.InstanceID, { Location: 'SCENE', SceneID: Stage.SceneID });
  await Queue.Move(A.InstanceID, { Location: 'DONE' });
  await Queue.Move(B.InstanceID, { Location: 'SCENE', SceneID: Stage.SceneID, Index: 0 });
  const [, Rows] = await Db.All('SELECT SortOrder FROM QueueGroups ORDER BY SortOrder');
  assert.deepEqual(
    Rows.map((R) => R.SortOrder),
    [0, 1, 2]
  );
});

test('Move refuses a group or a scene that is not there, and changes nothing', async (t) => {
  const { Queue, Bus } = await Loaded(t);
  const A = await Instance(Queue, 'A');
  assert.deepEqual(await Queue.Move(404, { Location: 'QUEUE' }), ['Group not found', null]);
  assert.deepEqual(await Queue.Move(A.InstanceID, { Location: 'SCENE', SceneID: 404 }), [
    'Scene not found',
    null,
  ]);
  assert.deepEqual(await Queue.Move(A.InstanceID, { Location: 'SCENE' }), [
    'Scene not found',
    null,
  ]);
  assert.deepEqual(Bus.Emitted, []);
  assert.equal((await Instance(Queue, 'A')).Location, 'QUEUE');
});

// --- Scene capacity ----------------------------------------------------------

test('a scene that holds one group is full with one, and says so', async (t) => {
  const { Queue, Scenes, Stage, Bus } = await Loaded(t);
  await Scenes.Update(Stage.SceneID, { MaxGroups: 1 });
  const [A, B] = await Queue.GetAll();
  assert.equal(
    (await Queue.Move(A.InstanceID, { Location: 'SCENE', SceneID: Stage.SceneID }))[0],
    null
  );
  Bus.Clear();
  assert.deepEqual(await Queue.Move(B.InstanceID, { Location: 'SCENE', SceneID: Stage.SceneID }), [
    'Stage is full (1 group at most)',
    null,
  ]);
  assert.deepEqual(Bus.Emitted, []);
  assert.equal((await Instance(Queue, 'B')).Location, 'QUEUE');
});

test('the message counts groups in the plural, and a scene takes exactly its limit', async (t) => {
  const { Queue, Scenes, Stage } = await Loaded(t, ['A', 'B', 'C', 'D']);
  await Scenes.Update(Stage.SceneID, { MaxGroups: 3 });
  const Scene = { Location: 'SCENE', SceneID: Stage.SceneID };
  const [A, B, C, D] = await Queue.GetAll();
  for (const G of [A, B, C]) assert.equal((await Queue.Move(G.InstanceID, Scene))[0], null);
  assert.deepEqual(await Queue.Move(D.InstanceID, Scene), [
    'Stage is full (3 groups at most)',
    null,
  ]);
});

test('a full scene still lets its own group be reordered', async (t) => {
  const { Queue, Scenes, Stage } = await Loaded(t);
  await Scenes.Update(Stage.SceneID, { MaxGroups: 2 });
  const Scene = { Location: 'SCENE', SceneID: Stage.SceneID };
  const [A, B] = await Queue.GetAll();
  await Queue.Move(A.InstanceID, Scene);
  await Queue.Move(B.InstanceID, Scene);
  assert.equal((await Queue.Move(B.InstanceID, { ...Scene, Index: 0 }))[0], null);
  assert.deepEqual(Ids((await Queue.GetAll()).filter((G) => G.Location === 'SCENE')), ['B', 'A']);
});

test('only the groups in a scene count towards its limit, not the queue or the other scenes', async (t) => {
  const { Queue, Scenes, Stage, Wings } = await Loaded(t);
  await Scenes.Update(Stage.SceneID, { MaxGroups: 1 });
  const [A, B, C] = await Queue.GetAll();
  await Queue.Move(A.InstanceID, { Location: 'SCENE', SceneID: Wings.SceneID });
  await Queue.Move(B.InstanceID, { Location: 'DONE' });
  assert.equal(
    (await Queue.Move(C.InstanceID, { Location: 'SCENE', SceneID: Stage.SceneID }))[0],
    null
  );
});

test('a limit of zero keeps a scene empty, and no limit lets any number in', async (t) => {
  const { Queue, Scenes, Stage, Wings } = await Loaded(t);
  await Scenes.Update(Stage.SceneID, { MaxGroups: 0 });
  const [A, B, C] = await Queue.GetAll();
  assert.deepEqual(await Queue.Move(A.InstanceID, { Location: 'SCENE', SceneID: Stage.SceneID }), [
    'Stage is full (0 groups at most)',
    null,
  ]);
  for (const G of [A, B, C]) {
    assert.equal(
      (await Queue.Move(G.InstanceID, { Location: 'SCENE', SceneID: Wings.SceneID }))[0],
      null
    );
  }
});

// --- Loading the next group --------------------------------------------------

test('LoadNext moves the first waiting group to the front of the first scene', async (t) => {
  const { Queue, Stage, Bus } = await Loaded(t);
  const [, First] = await Queue.LoadNext();
  assert.equal(First.GroupID, 'A');
  assert.deepEqual([First.Location, First.SceneID], ['SCENE', Stage.SceneID]);
  const [, Second] = await Queue.LoadNext();
  assert.equal(Second.GroupID, 'B');
  assert.deepEqual(
    Ids((await Queue.GetAll()).filter((G) => G.SceneID === Stage.SceneID)),
    ['B', 'A'],
    'the newest is at the front'
  );
  assert.equal(Bus.Of('QueueUpdated').length, 2);
});

test('LoadNext skips groups already in a scene or done, and says when the queue is empty', async (t) => {
  const { Queue } = await Loaded(t, ['A', 'B']);
  const [A] = await Queue.GetAll();
  await Queue.Move(A.InstanceID, { Location: 'DONE' });
  assert.equal((await Queue.LoadNext())[1].GroupID, 'B');
  assert.deepEqual(await Queue.LoadNext(), ['The queue is empty', null]);
});

test('LoadNext needs a scene to load into', async (t) => {
  const Show = OpenShow(t);
  await Show.Queue.Add({ Label: 'Waiting' });
  assert.deepEqual(await Show.Queue.LoadNext(), ['Add a scene first', null]);
});

test('LoadNext is refused when the first scene is full', async (t) => {
  const { Queue, Scenes, Stage } = await Loaded(t);
  await Scenes.Update(Stage.SceneID, { MaxGroups: 1 });
  assert.equal((await Queue.LoadNext())[0], null);
  assert.deepEqual(await Queue.LoadNext(), ['Stage is full (1 group at most)', null]);
});

// --- A scene's groups --------------------------------------------------------

test("ReturnFromScene puts a scene's groups back in the queue and says how many", async (t) => {
  const { Queue, Stage, Wings, Bus } = await Loaded(t, ['A', 'B', 'C', 'D']);
  const [A, B, C] = await Queue.GetAll();
  await Queue.Move(A.InstanceID, { Location: 'SCENE', SceneID: Stage.SceneID });
  await Queue.Move(B.InstanceID, { Location: 'SCENE', SceneID: Stage.SceneID });
  await Queue.Move(C.InstanceID, { Location: 'SCENE', SceneID: Wings.SceneID });
  Bus.Clear();
  assert.deepEqual(await Queue.ReturnFromScene(Stage.SceneID), [null, 2]);
  assert.deepEqual(
    Where(await Queue.GetAll()),
    // They keep the places they had: after the group that was waiting all along.
    ['D@QUEUE', 'A@QUEUE', 'B@QUEUE', 'C@SCENE' + Wings.SceneID]
  );
  assert.equal(Bus.Of('QueueUpdated').length, 1);
  assert.ok((await Queue.GetAll()).filter((G) => G.SceneID === Stage.SceneID).length === 0);
});

test('ReturnFromScene for a scene with no groups changes and announces nothing', async (t) => {
  const { Queue, Stage, Bus } = await Loaded(t);
  assert.deepEqual(await Queue.ReturnFromScene(Stage.SceneID), [null, 0]);
  assert.deepEqual(Bus.Emitted, []);
});

test('deleting a scene, as the app does it, returns its groups to the queue and deletes its chat', async (t) => {
  const { Queue, Scenes, Chat, Lock, Stage, Wings, Db } = await Loaded(t);
  await Scenes.Update(Stage.SceneID, { HasChatRoom: true });
  await Scenes.Update(Wings.SceneID, { HasChatRoom: true });
  const [, Custom] = await Chat.Create({ Label: 'Crew' });
  await Chat.Send('SCENE', Stage.SceneID, 'Standby');
  await Chat.Send('SCENE', Stage.SceneID, 'Go');
  await Chat.Send('SCENE', Wings.SceneID, 'Quiet please');
  await Chat.Send('CUSTOM', Custom.RoomID, 'Hello crew');
  const [A, B] = await Queue.GetAll();
  await Queue.Move(A.InstanceID, { Location: 'SCENE', SceneID: Stage.SceneID });
  await Queue.Move(B.InstanceID, { Location: 'SCENE', SceneID: Wings.SceneID });

  // One change to the show, as the scene:delete handler makes it.
  const Deleted = await Lock.Exclusive(async () => {
    const [Err] = await Queue.ReturnFromScene(Stage.SceneID);
    if (Err) return [Err, null];
    return Scenes.Delete(Stage.SceneID);
  });
  assert.deepEqual(Deleted, [null, true]);
  assert.deepEqual(Where(await Queue.GetAll()), ['C@QUEUE', 'A@QUEUE', 'B@SCENE' + Wings.SceneID]);
  assert.equal((await Instance(Queue, 'A')).Location, 'QUEUE', 'back in the queue, not lost');
  assert.equal((await Instance(Queue, 'A')).SceneID, null);
  const [, Messages] = await Db.All(
    'SELECT RoomType, RoomID, Message FROM ChatMessages ORDER BY MessageID'
  );
  assert.deepEqual(Messages, [
    { RoomType: 'SCENE', RoomID: Wings.SceneID, Message: 'Quiet please' },
    { RoomType: 'CUSTOM', RoomID: Custom.RoomID, Message: 'Hello crew' },
  ]);
});

// --- Reset and reload --------------------------------------------------------

test('Reset clears the whole running show, groups in scenes and done included, and announces', async (t) => {
  const { Queue, Stage, Bus } = await Loaded(t);
  const [A, B] = await Queue.GetAll();
  await Queue.Move(A.InstanceID, { Location: 'SCENE', SceneID: Stage.SceneID });
  await Queue.Move(B.InstanceID, { Location: 'DONE' });
  Bus.Clear();
  assert.deepEqual(await Queue.Reset(), [null, true]);
  assert.deepEqual(await Queue.GetAll(), []);
  assert.deepEqual(Bus.Of('QueueUpdated'), [[[]]]);
  assert.deepEqual(await Queue.Reset(), [null, true], 'resetting an empty show is fine');
});

test('Reset leaves the flows and the scenes alone', async (t) => {
  const { Queue, Flows, Scenes } = await Loaded(t);
  await Queue.Reset();
  assert.equal((await Flows.GetAll()).length, 1);
  assert.equal((await Scenes.GetAll()).length, 2);
});

test('Reload reads the show that was swapped in and announces its queue', async (t) => {
  const { Queue, Db, Bus } = await Loaded(t);
  await Db.Run('DELETE FROM QueueGroups');
  await Db.Run(
    "INSERT INTO QueueGroups (GroupID, Label, Location, SortOrder, Timestamp, UpdatedAt) VALUES ('X', 'From the new show', 'DONE', 0, 1, 1)"
  );
  Bus.Clear();
  await Queue.Reload();
  assert.deepEqual(Where(await Queue.GetAll()), ['X@DONE']);
  assert.deepEqual(Ids(Bus.Of('QueueUpdated')[0][0]), ['X']);
});

// --- A write that fails ------------------------------------------------------

test('a move the database refuses is reported and leaves the group where it was', async (t) => {
  const { Db, Flows, Scenes, Lock, Bus, Stage } = await Loaded(t);
  const Healthy = CreateQueueManager({ Db, Broadcast: Bus, Lock, Flows, Scenes });
  await Healthy.GetAll();
  const Failing = CreateQueueManager({
    Db: CountingDb(Db, { Fail: (Method) => (Method === 'Batch' ? new Error('locked') : null) }),
    Broadcast: Bus,
    Lock,
    Flows,
    Scenes,
  });
  const A = (await Failing.GetAll())[0];
  assert.deepEqual(
    await Failing.Move(A.InstanceID, { Location: 'SCENE', SceneID: Stage.SceneID }),
    ['Failed to move the group', null]
  );
  assert.deepEqual(Bus.Emitted, []);
  assert.equal((await Healthy.Reload().then(() => Healthy.GetAll()))[0].Location, 'QUEUE');
});
