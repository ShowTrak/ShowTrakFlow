// src/Modules/FlowManager: flows (reusable, ordered lists of groups such as
// "Monday") and the groups in each. What a stage manager builds here is what
// gets loaded into the running show, so the rules (names required, group IDs
// unique within a flow, order kept after a delete, malformed stored data read
// safely) and what each change announces on the broadcast bus matter. Run over
// a real temp database with a recording bus.
const test = require('node:test');
const assert = require('node:assert/strict');

const { QuietLogs, OpenShow, RawExec } = require('./helpers/data-helpers');
QuietLogs();

const Names = (List) => List.map((Item) => Item.Label);

async function WithFlow(t, Label = 'Monday') {
  const Show = OpenShow(t);
  const [Err, Flow] = await Show.Flows.Create({ Label });
  assert.equal(Err, null);
  Show.Bus.Clear();
  return { ...Show, Flow };
}

// --- Flows -------------------------------------------------------------------

test('a new show has no flows', async (t) => {
  const { Flows } = OpenShow(t);
  assert.deepEqual(await Flows.GetAll(), []);
});

test('Create adds a flow at the end and announces the whole list', async (t) => {
  const { Flows, Bus } = OpenShow(t);
  const [Err, First] = await Flows.Create({ Label: 'Monday' });
  assert.equal(Err, null);
  assert.equal(First.Label, 'Monday');
  assert.equal(First.SortOrder, 0);
  await Flows.Create({ Label: 'Tuesday' });
  assert.deepEqual(Names(await Flows.GetAll()), ['Monday', 'Tuesday']);
  const Announced = Bus.Of('FlowsUpdated');
  assert.equal(Announced.length, 2);
  assert.deepEqual(Names(Announced[1][0]), ['Monday', 'Tuesday']);
});

test('Create needs a name, and announces nothing when it refuses', async (t) => {
  const { Flows, Bus } = OpenShow(t);
  for (const Patch of [{}, { Label: '' }, { Label: undefined }]) {
    assert.deepEqual(await Flows.Create(Patch), ['A flow name is required', null]);
  }
  assert.deepEqual(Bus.Emitted, []);
  assert.deepEqual(await Flows.GetAll(), []);
});

test('Update renames a flow and announces; one that is not there is "Flow not found"', async (t) => {
  const { Flows, Bus, Flow } = await WithFlow(t);
  const [Err, Renamed] = await Flows.Update(Flow.FlowID, { Label: 'Bank Holiday' });
  assert.equal(Err, null);
  assert.equal(Renamed.Label, 'Bank Holiday');
  assert.deepEqual(Names(Bus.Of('FlowsUpdated')[0][0]), ['Bank Holiday']);
  Bus.Clear();
  assert.deepEqual(await Flows.Update(9999, { Label: 'x' }), ['Flow not found', null]);
  assert.deepEqual(Bus.Emitted, []);
});

test('Reorder puts flows in the order given and announces it', async (t) => {
  const { Flows, Bus } = OpenShow(t);
  const [, A] = await Flows.Create({ Label: 'A' });
  const [, B] = await Flows.Create({ Label: 'B' });
  const [, C] = await Flows.Create({ Label: 'C' });
  Bus.Clear();
  assert.deepEqual(await Flows.Reorder([C.FlowID, A.FlowID, B.FlowID]), [null, true]);
  assert.deepEqual(Names(await Flows.GetAll()), ['C', 'A', 'B']);
  assert.deepEqual(Names(Bus.Of('FlowsUpdated')[0][0]), ['C', 'A', 'B']);
});

test('after a delete the remaining flows keep their order, and a new one goes last', async (t) => {
  const { Flows } = OpenShow(t);
  const [, A] = await Flows.Create({ Label: 'A' });
  const [, B] = await Flows.Create({ Label: 'B' });
  await Flows.Create({ Label: 'C' });
  assert.deepEqual(await Flows.Delete(B.FlowID), [null, true]);
  assert.deepEqual(Names(await Flows.GetAll()), ['A', 'C']);
  await Flows.Create({ Label: 'D' });
  assert.deepEqual(Names(await Flows.GetAll()), ['A', 'C', 'D']);
  await Flows.Reorder([A.FlowID]);
  assert.deepEqual(Names(await Flows.GetAll()), ['A', 'C', 'D']);
});

test('Delete removes the flow and its groups together, and announces', async (t) => {
  const { Flows, Db, Bus, Flow } = await WithFlow(t);
  const [, Other] = await Flows.Create({ Label: 'Other' });
  await Flows.CreateGroup(Flow.FlowID, { Label: 'Act One' });
  await Flows.CreateGroup(Flow.FlowID, { Label: 'Act Two' });
  await Flows.CreateGroup(Other.FlowID, { Label: 'Kept' });
  Bus.Clear();
  assert.deepEqual(await Flows.Delete(Flow.FlowID), [null, true]);
  assert.deepEqual(Names(await Flows.GetAll()), ['Other']);
  assert.deepEqual(await Flows.GetGroups(Flow.FlowID), ['Flow not found', null]);
  const [, Rows] = await Db.All('SELECT Label FROM FlowGroups');
  assert.deepEqual(Rows, [{ Label: 'Kept' }], 'no group of the deleted flow is left behind');
  assert.equal(Bus.Of('FlowsUpdated').length, 1);
  assert.equal((await Flows.GetGroups(Other.FlowID))[1].length, 1);
});

test('Delete of a flow that is not there says so and announces nothing', async (t) => {
  const { Flows, Bus } = await WithFlow(t);
  assert.deepEqual(await Flows.Delete(404), ['Flow not found', null]);
  assert.deepEqual(Bus.Emitted, []);
});

test('deleting a flow leaves the groups already loaded into the running show', async (t) => {
  const { Flows, Queue, Flow } = await WithFlow(t);
  await Flows.CreateGroup(Flow.FlowID, { Label: 'Act One' });
  await Queue.LoadFlow(Flow.FlowID);
  await Flows.Delete(Flow.FlowID);
  assert.deepEqual(
    (await Queue.GetAll()).map((G) => G.Label),
    ['Act One']
  );
});

// --- Groups ------------------------------------------------------------------

test('CreateGroup gives the next free ID (G1, G2, ...) when none is asked for', async (t) => {
  const { Flows, Bus, Flow } = await WithFlow(t);
  const [, First] = await Flows.CreateGroup(Flow.FlowID, { Label: 'Act One' });
  assert.equal(First.GroupID, 'G1');
  assert.equal(First.FlowID, Flow.FlowID);
  assert.deepEqual([First.Time, First.Colour, First.Notes, First.Flags], [null, null, [], []]);
  const [, Second] = await Flows.CreateGroup(Flow.FlowID, { Label: 'Act Two' });
  assert.equal(Second.GroupID, 'G2');
  const Announced = Bus.Of('FlowGroupsUpdated');
  assert.equal(Announced.length, 2);
  assert.equal(Announced[1][0], Flow.FlowID);
  assert.deepEqual(Names(Announced[1][1]), ['Act One', 'Act Two']);
});

test('CreateGroup keeps what the patch gives it', async (t) => {
  const { Flows, Flow } = await WithFlow(t);
  const Patch = {
    GroupID: 'OPEN',
    Label: 'Opening',
    Time: '19:30',
    Colour: '#E53935',
    Notes: [{ Text: 'Hold for house' }],
    Flags: [{ Label: 'Fog', Icon: 'cloud', Colour: '#5B8DEF' }],
  };
  const [Err, Group] = await Flows.CreateGroup(Flow.FlowID, Patch);
  assert.equal(Err, null);
  assert.deepEqual(
    {
      ...Group,
      RowID: undefined,
      FlowID: undefined,
      SortOrder: undefined,
      Timestamp: undefined,
      UpdatedAt: undefined,
    },
    {
      ...Patch,
      RowID: undefined,
      FlowID: undefined,
      SortOrder: undefined,
      Timestamp: undefined,
      UpdatedAt: undefined,
    }
  );
});

test('CreateGroup needs a label and a flow that exists, and a group ID not already in the flow', async (t) => {
  const { Flows, Bus, Flow } = await WithFlow(t);
  assert.deepEqual(await Flows.CreateGroup(404, { Label: 'x' }), ['Flow not found', null]);
  assert.deepEqual(await Flows.CreateGroup(Flow.FlowID, {}), ['A group label is required', null]);
  assert.deepEqual(await Flows.CreateGroup(Flow.FlowID, { Label: '' }), [
    'A group label is required',
    null,
  ]);
  await Flows.CreateGroup(Flow.FlowID, { GroupID: 'A', Label: 'One' });
  Bus.Clear();
  assert.deepEqual(await Flows.CreateGroup(Flow.FlowID, { GroupID: 'A', Label: 'Dup' }), [
    'Group ID "A" already exists in this flow',
    null,
  ]);
  assert.deepEqual(Bus.Emitted, []);
});

test('the same group ID may be used in two flows', async (t) => {
  const { Flows, Flow } = await WithFlow(t);
  const [, Other] = await Flows.Create({ Label: 'Tuesday' });
  assert.equal((await Flows.CreateGroup(Flow.FlowID, { GroupID: 'A', Label: 'One' }))[0], null);
  assert.equal((await Flows.CreateGroup(Other.FlowID, { GroupID: 'A', Label: 'One' }))[0], null);
});

test('GetGroups lists a flow\'s own groups in order, and "Flow not found" for one that is not there', async (t) => {
  const { Flows, Flow } = await WithFlow(t);
  const [, Other] = await Flows.Create({ Label: 'Tuesday' });
  await Flows.CreateGroup(Flow.FlowID, { Label: 'A' });
  await Flows.CreateGroup(Other.FlowID, { Label: 'Elsewhere' });
  await Flows.CreateGroup(Flow.FlowID, { Label: 'B' });
  assert.deepEqual(Names((await Flows.GetGroups(Flow.FlowID))[1]), ['A', 'B']);
  assert.deepEqual(await Flows.GetGroups(404), ['Flow not found', null]);
});

test("UpdateGroup changes only the fields in the patch, and announces the flow's groups", async (t) => {
  const { Flows, Bus, Flow } = await WithFlow(t);
  const [, Group] = await Flows.CreateGroup(Flow.FlowID, { Label: 'Act', Time: '19:30' });
  Bus.Clear();
  const [Err, Updated] = await Flows.UpdateGroup(Group.RowID, {
    Label: 'Act One',
    Notes: [{ Text: 'n' }],
  });
  assert.equal(Err, null);
  assert.equal(Updated.Label, 'Act One');
  assert.equal(Updated.Time, '19:30');
  assert.deepEqual(Updated.Notes, [{ Text: 'n' }]);
  assert.equal(Updated.GroupID, 'G1');
  const [Event] = Bus.Of('FlowGroupsUpdated');
  assert.equal(Event[0], Flow.FlowID);
  assert.equal(Event[1][0].Label, 'Act One');
});

test('UpdateGroup can clear a time or colour, and an empty patch changes nothing', async (t) => {
  const { Flows, Flow } = await WithFlow(t);
  const [, Group] = await Flows.CreateGroup(Flow.FlowID, {
    Label: 'Act',
    Time: '19:30',
    Colour: '#E53935',
  });
  const [, Cleared] = await Flows.UpdateGroup(Group.RowID, { Time: null, Colour: null });
  assert.equal(Cleared.Time, null);
  assert.equal(Cleared.Colour, null);
  const [Err, Same] = await Flows.UpdateGroup(Group.RowID, {});
  assert.equal(Err, null);
  assert.equal(Same.Label, 'Act');
});

test('UpdateGroup refuses an ID another group in the flow has, but accepts its own', async (t) => {
  const { Flows, Flow } = await WithFlow(t);
  const [, A] = await Flows.CreateGroup(Flow.FlowID, { GroupID: 'A', Label: 'One' });
  await Flows.CreateGroup(Flow.FlowID, { GroupID: 'B', Label: 'Two' });
  assert.deepEqual(await Flows.UpdateGroup(A.RowID, { GroupID: 'B' }), [
    'Group ID "B" already exists in this flow',
    null,
  ]);
  assert.equal((await Flows.UpdateGroup(A.RowID, { GroupID: 'A', Label: 'One!' }))[0], null);
  assert.equal((await Flows.UpdateGroup(A.RowID, { GroupID: 'C' }))[1].GroupID, 'C');
  assert.deepEqual(await Flows.UpdateGroup(404, { Label: 'x' }), ['Group not found', null]);
});

test('DeleteGroup removes one group, keeps the others in order, and announces', async (t) => {
  const { Flows, Bus, Flow } = await WithFlow(t);
  await Flows.CreateGroup(Flow.FlowID, { Label: 'A' });
  const [, B] = await Flows.CreateGroup(Flow.FlowID, { Label: 'B' });
  await Flows.CreateGroup(Flow.FlowID, { Label: 'C' });
  Bus.Clear();
  assert.deepEqual(await Flows.DeleteGroup(B.RowID), [null, true]);
  assert.deepEqual(Names((await Flows.GetGroups(Flow.FlowID))[1]), ['A', 'C']);
  assert.deepEqual(Names(Bus.Of('FlowGroupsUpdated')[0][1]), ['A', 'C']);
  assert.deepEqual(await Flows.DeleteGroup(B.RowID), ['Group not found', null]);
  await Flows.CreateGroup(Flow.FlowID, { Label: 'D' });
  assert.deepEqual(Names((await Flows.GetGroups(Flow.FlowID))[1]), ['A', 'C', 'D']);
});

test("ReorderGroups reorders one flow's groups and leaves the other flows alone", async (t) => {
  const { Flows, Bus, Flow } = await WithFlow(t);
  const [, Other] = await Flows.Create({ Label: 'Tuesday' });
  await Flows.CreateGroup(Other.FlowID, { Label: 'Other 1' });
  const [, A] = await Flows.CreateGroup(Flow.FlowID, { Label: 'A' });
  const [, B] = await Flows.CreateGroup(Flow.FlowID, { Label: 'B' });
  const [, C] = await Flows.CreateGroup(Flow.FlowID, { Label: 'C' });
  await Flows.CreateGroup(Other.FlowID, { Label: 'Other 2' });
  Bus.Clear();
  assert.deepEqual(await Flows.ReorderGroups(Flow.FlowID, [C.RowID, A.RowID, B.RowID]), [
    null,
    true,
  ]);
  assert.deepEqual(Names((await Flows.GetGroups(Flow.FlowID))[1]), ['C', 'A', 'B']);
  assert.deepEqual(Names((await Flows.GetGroups(Other.FlowID))[1]), ['Other 1', 'Other 2']);
  assert.equal(Bus.Of('FlowGroupsUpdated')[0][0], Flow.FlowID);
  assert.deepEqual(await Flows.ReorderGroups(404, []), ['Flow not found', null]);
});

test('ReorderGroups ignores groups of another flow in the list it is given', async (t) => {
  const { Flows, Flow } = await WithFlow(t);
  const [, Other] = await Flows.Create({ Label: 'Tuesday' });
  const [, Stranger] = await Flows.CreateGroup(Other.FlowID, { Label: 'Stranger' });
  const [, A] = await Flows.CreateGroup(Flow.FlowID, { Label: 'A' });
  const [, B] = await Flows.CreateGroup(Flow.FlowID, { Label: 'B' });
  await Flows.ReorderGroups(Flow.FlowID, [B.RowID, Stranger.RowID, A.RowID]);
  assert.deepEqual(Names((await Flows.GetGroups(Flow.FlowID))[1]), ['B', 'A']);
  assert.deepEqual(Names((await Flows.GetGroups(Other.FlowID))[1]), ['Stranger']);
});

// --- Damaged data ------------------------------------------------------------

test('a group whose Notes or Flags column holds malformed JSON reads as having none', async (t) => {
  const { Flows, Db, Flow } = await WithFlow(t);
  await Flows.CreateGroup(Flow.FlowID, { Label: 'Damaged' });
  await Flows.CreateGroup(Flow.FlowID, { Label: 'Wrong shape' });
  await Flows.CreateGroup(Flow.FlowID, { Label: 'Good', Notes: [{ Text: 'ok' }] });
  await Db.Run("UPDATE FlowGroups SET Notes = '{not json', Flags = '[1,' WHERE Label = 'Damaged'");
  await Db.Run(
    "UPDATE FlowGroups SET Notes = '{\"a\":1}', Flags = '\"text\"' WHERE Label = 'Wrong shape'"
  );
  await Flows.Reload();
  const [, Groups] = await Flows.GetGroups(Flow.FlowID);
  assert.deepEqual(
    Groups.map((G) => [G.Label, G.Notes.length, G.Flags.length]),
    [
      ['Damaged', 0, 0],
      ['Wrong shape', 0, 0],
      ['Good', 1, 0],
    ]
  );
  // Reading never rewrites the damaged column.
  const [, Row] = await Db.Get("SELECT Notes FROM FlowGroups WHERE Label = 'Damaged'");
  assert.equal(Row.Notes, '{not json');
});

test('a flow with a blank name in the database reads with the default name', async (t) => {
  const { Flows, Temp } = OpenShow(t);
  await Temp.Db.Ready();
  await RawExec(Temp.FilePath, [
    "INSERT INTO Flows (Label, SortOrder, Timestamp, UpdatedAt) VALUES ('', 0, 1, 1)",
  ]);
  assert.deepEqual(Names(await Flows.GetAll()), ['Flow']);
});

// --- Reload (a show was swapped in) -----------------------------------------

test('Reload reads the newly opened show and announces its flows', async (t) => {
  const { Flows, Db, Bus, Flow } = await WithFlow(t);
  await Flows.CreateGroup(Flow.FlowID, { Label: 'Old show group' });
  await Db.Run("UPDATE Flows SET Label = 'New show flow'");
  await Db.Run('DELETE FROM FlowGroups');
  Bus.Clear();
  await Flows.Reload();
  assert.deepEqual(Names(await Flows.GetAll()), ['New show flow']);
  assert.deepEqual((await Flows.GetGroups(Flow.FlowID))[1], []);
  assert.deepEqual(Names(Bus.Of('FlowsUpdated')[0][0]), ['New show flow']);
});

// --- A write that fails ------------------------------------------------------

test('a database that refuses a write is reported, and nothing is announced', async (t) => {
  const { Flows, Db, Bus, Flow } = await WithFlow(t);
  await Flows.GetGroups(Flow.FlowID);
  await Db.Run('DROP TABLE FlowGroups');
  Bus.Clear();
  assert.deepEqual(await Flows.CreateGroup(Flow.FlowID, { Label: 'x' }), [
    'Failed to create the group',
    null,
  ]);
  assert.deepEqual(Bus.Emitted, []);
});
