// src/Modules/ListStore: the ordered, in-memory list every show manager is built
// on (flows, scenes, flags, remote users, colours, chat rooms, the queue), and
// the group columns the flows and the queue share. Every change a manager makes
// goes through Write, so what the store promises (one transaction, then a fresh
// read, so memory always matches the show) is what keeps the screen and the
// show file from disagreeing. Run over a real temp database.
const test = require('node:test');
const assert = require('node:assert/strict');

const { QuietLogs, CountingDb } = require('./helpers/data-helpers');
QuietLogs();

const {
  ColourOr,
  CreateListStore,
  ItemColumns,
  JsonArray,
  TextOr,
  NumberOrNull,
  InOrder,
} = require('../dist/Modules/ListStore');
const {
  GroupFromRow,
  GroupToColumns,
  NewGroupColumns,
  NextGroupID,
} = require('../dist/Modules/ListStore/groups');
const { DEFAULT_FLAG_COLOUR } = require('../dist/common/show');
const { TempDatabase } = require('./helpers/temp-db');

function FlowStore(Db) {
  return CreateListStore({
    Db,
    Table: 'Flows',
    IdColumn: 'FlowID',
    IdOf: (Flow) => Flow.FlowID,
    Noun: 'flow',
    FromRow: (Row) => ({
      FlowID: Number(Row.FlowID),
      Label: TextOr(Row.Label, 'Flow'),
      ...ItemColumns(Row),
    }),
  });
}

async function Setup(t, { Wrap } = {}) {
  const Temp = TempDatabase();
  t.after(() => Temp.cleanup());
  await Temp.Db.Ready();
  const Db = Wrap ? Wrap(Temp.Db) : Temp.Db;
  const Store = FlowStore(Db);
  await Store.Ensure();
  return { Store, Db, Temp };
}

const Labels = (Store) => Store.List().map((Flow) => Flow.Label);

async function Add(Store, ...Names) {
  for (const Label of Names) {
    const [Err] = await Store.Insert({ Label });
    assert.equal(Err, null);
  }
}

// --- Reading a column --------------------------------------------------------

test('JsonArray reads a JSON array, and anything else as an empty one', () => {
  assert.deepEqual(JsonArray('[1,2]'), [1, 2]);
  assert.deepEqual(JsonArray('[{"Label":"Fog"}]'), [{ Label: 'Fog' }]);
  for (const Bad of [
    '{"a":1}',
    '"text"',
    '42',
    'null',
    '[1,',
    'not json',
    '',
    '   ',
    null,
    undefined,
    7,
    {},
  ]) {
    assert.deepEqual(JsonArray(Bad), [], JSON.stringify(Bad));
  }
});

test('TextOr keeps real text and falls back to the default for anything empty or not text', () => {
  assert.equal(TextOr('Act One', 'Group'), 'Act One');
  assert.equal(TextOr('  padded  ', 'Group'), '  padded  ', 'text is not trimmed on the way out');
  for (const Bad of ['', '   ', null, undefined, 5, {}]) {
    assert.equal(TextOr(Bad, 'Group'), 'Group', JSON.stringify(Bad));
  }
});

test('NumberOrNull reads a number, and null for empty or unusable values', () => {
  assert.equal(NumberOrNull(5), 5);
  assert.equal(NumberOrNull('12'), 12);
  assert.equal(NumberOrNull(0), 0, 'zero is a number');
  for (const Bad of [null, undefined, '', 'abc', NaN, Infinity]) {
    assert.equal(NumberOrNull(Bad), null, String(Bad));
  }
});

test('ItemColumns reads the three columns every item has, with 0 for a bad one', () => {
  assert.deepEqual(ItemColumns({ SortOrder: 3, Timestamp: 10, UpdatedAt: 20 }), {
    SortOrder: 3,
    Timestamp: 10,
    UpdatedAt: 20,
  });
  assert.deepEqual(ItemColumns({ SortOrder: 'x', Timestamp: null }), {
    SortOrder: 0,
    Timestamp: 0,
    UpdatedAt: 0,
  });
});

// --- InOrder -----------------------------------------------------------------

test('InOrder puts the listed items in the order asked for, among the places they hold', () => {
  const Items = [{ ID: 1 }, { ID: 2 }, { ID: 3 }, { ID: 4 }];
  const Ids = (List) => List.map((I) => I.ID);
  const IdOf = (I) => I.ID;
  assert.deepEqual(Ids(InOrder(Items, [4, 3, 2, 1], IdOf)), [4, 3, 2, 1]);
  // Items not listed stay where they are; the listed ones swap among their own places.
  assert.deepEqual(Ids(InOrder(Items, [3, 1], IdOf)), [3, 2, 1, 4]);
  assert.deepEqual(Ids(InOrder(Items, [], IdOf)), [1, 2, 3, 4]);
  assert.deepEqual(Ids(InOrder(Items, [2, 2, 2], IdOf)), [1, 2, 3, 4], 'a repeat counts once');
  assert.deepEqual(
    Ids(InOrder(Items, [9, 4, 8, 1], IdOf)),
    [4, 2, 3, 1],
    'unknown IDs are ignored'
  );
});

// --- The store ---------------------------------------------------------------

test('an empty store lists nothing, and finds nothing', async (t) => {
  const { Store } = await Setup(t);
  assert.deepEqual(Store.List(), []);
  assert.equal(Store.Find(1), undefined);
  assert.equal(Store.NextSortOrder(), 0);
});

test('the not-found message is the noun, capitalised', () => {
  const Store = CreateListStore({
    Db: {},
    Table: 'T',
    IdColumn: 'ID',
    IdOf: (Item) => Item.ID,
    Noun: 'remote user',
    FromRow: (Row) => Row,
  });
  assert.equal(Store.NotFound, 'Remote user not found');
});

test('Insert adds an item at the end with its place and times, and answers it', async (t) => {
  const { Store } = await Setup(t);
  const Before = Date.now();
  const [Err, First] = await Store.Insert({ Label: 'Monday' });
  assert.equal(Err, null);
  assert.equal(First.Label, 'Monday');
  assert.equal(First.SortOrder, 0);
  assert.ok(First.Timestamp >= Before && First.Timestamp === First.UpdatedAt);
  const [, Second] = await Store.Insert({ Label: 'Tuesday' });
  assert.equal(Second.SortOrder, 1);
  assert.notEqual(Second.FlowID, First.FlowID);
  assert.deepEqual(Labels(Store), ['Monday', 'Tuesday']);
  assert.equal(Store.NextSortOrder(), 2);
});

test('Insert is reported when the database refuses it, and the list is unchanged', async (t) => {
  const { Store } = await Setup(t);
  await Add(Store, 'Kept');
  // A column the table does not have.
  const [Err, Item] = await Store.Insert({ Nonsense: 1 });
  assert.equal(Err, 'Failed to create the flow');
  assert.equal(Item, null);
  assert.deepEqual(Labels(Store), ['Kept']);
});

test('List returns copies, so a caller cannot change what the store holds', async (t) => {
  const { Store } = await Setup(t);
  await Add(Store, 'A');
  const Listed = Store.List();
  Listed[0].Label = 'Tampered';
  Listed.pop();
  assert.deepEqual(Labels(Store), ['A']);
});

test('Find takes a number or a numeric string, and refuses everything else', async (t) => {
  const { Store } = await Setup(t);
  await Add(Store, 'A');
  const ID = Store.List()[0].FlowID;
  assert.equal(Store.Find(ID).Label, 'A');
  assert.equal(Store.Find(String(ID)).Label, 'A');
  for (const Bad of [ID + 100, 0.5, 'abc', null, undefined, NaN, {}]) {
    assert.equal(Store.Find(Bad), undefined, String(Bad));
  }
});

test('Update changes the columns given, moves UpdatedAt on and keeps the rest', async (t) => {
  const { Store } = await Setup(t);
  await Add(Store, 'Old');
  const Before = Store.List()[0];
  await new Promise((resolve) => setTimeout(resolve, 5));
  const [Err, After] = await Store.Update(Before.FlowID, { Label: 'New' });
  assert.equal(Err, null);
  assert.equal(After.Label, 'New');
  assert.equal(After.Timestamp, Before.Timestamp);
  assert.ok(After.UpdatedAt > Before.UpdatedAt);
  assert.equal(After.SortOrder, Before.SortOrder);
});

test('Update of an item that is not there says so, and with nothing to change writes nothing', async (t) => {
  let Counting;
  const { Store } = await Setup(t, {
    Wrap: (Inner) => (Counting = CountingDb(Inner)),
  });
  await Add(Store, 'A');
  assert.deepEqual(await Store.Update(404, { Label: 'x' }), ['Flow not found', null]);
  const Batches = Counting.Calls.Batch.length;
  const Reads = Counting.Calls.All.length;
  const [Err, Same] = await Store.Update(Store.List()[0].FlowID, {});
  assert.equal(Err, null);
  assert.equal(Same.Label, 'A');
  assert.equal(Counting.Calls.Batch.length, Batches);
  assert.equal(Counting.Calls.All.length, Reads, 'not even read again');
});

test('Remove deletes the item and whatever is passed with it, in one transaction', async (t) => {
  const { Store, Temp } = await Setup(t);
  await Add(Store, 'A', 'B');
  const [A, B] = Store.List();
  await Temp.Db.Run(
    "INSERT INTO FlowGroups (FlowID, GroupID, Label, Timestamp, UpdatedAt) VALUES (?, 'G1', 'g', 1, 1)",
    [A.FlowID]
  );
  const [Err] = await Store.Remove(A.FlowID, [
    ['DELETE FROM FlowGroups WHERE FlowID = ?', [A.FlowID]],
  ]);
  assert.equal(Err, null);
  assert.deepEqual(Labels(Store), ['B']);
  assert.deepEqual((await Temp.Db.All('SELECT * FROM FlowGroups'))[1], []);
  assert.equal(Store.Find(B.FlowID).Label, 'B');
});

test('Remove is all or nothing: a failing extra statement keeps the item', async (t) => {
  const { Store } = await Setup(t);
  await Add(Store, 'A');
  const ID = Store.List()[0].FlowID;
  const [Err] = await Store.Remove(ID, [['DELETE FROM NoSuchTable']]);
  assert.equal(Err, 'Failed to delete the flow');
  assert.deepEqual(Labels(Store), ['A']);
});

test('Remove of an item that is not there says so', async (t) => {
  const { Store } = await Setup(t);
  assert.deepEqual(await Store.Remove(404), ['Flow not found', null]);
});

test('Reorder numbers the items as listed, and writes only the ones that moved', async (t) => {
  const Runs = [];
  const { Store } = await Setup(t, {
    Wrap: (Inner) => ({
      ...CountingDb(Inner),
      Batch: (Statements, Options) => {
        Runs.push(Statements.length);
        return Inner.Batch(Statements, Options);
      },
    }),
  });
  await Add(Store, 'A', 'B', 'C', 'D');
  const [A, B, C, D] = Store.List();
  Runs.length = 0;
  assert.deepEqual(await Store.Reorder([A.FlowID, B.FlowID, D.FlowID, C.FlowID]), [null, true]);
  assert.deepEqual(Labels(Store), ['A', 'B', 'D', 'C']);
  assert.deepEqual(Runs, [2], 'two updates, for the two that moved');
  assert.deepEqual(
    Store.List().map((Flow) => Flow.SortOrder),
    [0, 1, 2, 3]
  );
  // Already in that order: nothing to write.
  Runs.length = 0;
  await Store.Reorder([A.FlowID, B.FlowID]);
  assert.deepEqual(Runs, []);
});

test('Reorder with some items listed moves those among their own places', async (t) => {
  const { Store } = await Setup(t);
  await Add(Store, 'A', 'B', 'C');
  const [A, , C] = Store.List();
  await Store.Reorder([C.FlowID, A.FlowID]);
  assert.deepEqual(Labels(Store), ['C', 'B', 'A']);
  await Store.Reorder([404]);
  assert.deepEqual(Labels(Store), ['C', 'B', 'A'], 'unknown IDs are ignored');
});

test('after a delete the places stay in order, and a new item goes after the last', async (t) => {
  const { Store } = await Setup(t);
  await Add(Store, 'A', 'B', 'C');
  await Store.Remove(Store.List()[1].FlowID);
  assert.deepEqual(Labels(Store), ['A', 'C']);
  await Add(Store, 'D');
  assert.deepEqual(Labels(Store), ['A', 'C', 'D']);
  const Orders = Store.List().map((Flow) => Flow.SortOrder);
  assert.deepEqual(
    Orders,
    [...Orders].sort((X, Y) => X - Y)
  );
  assert.equal(new Set(Orders).size, 3, 'no two share a place');
});

test('Write with nothing to run does nothing, and a failing write leaves memory as it was', async (t) => {
  const { Store } = await Setup(t);
  await Add(Store, 'A');
  assert.deepEqual(await Store.Write([], 'unused'), [null, []]);
  const [Err, Results] = await Store.Write(
    [Store.InsertSql({ Label: 'B' }), ['SELEKT nonsense']],
    'Could not save'
  );
  assert.equal(Err, 'Could not save');
  assert.equal(Results, null);
  assert.deepEqual(Labels(Store), ['A'], 'the first statement was undone with the rest');
});

test('a failed read after a write is thrown, not hidden', async (t) => {
  let FailReads = false;
  const { Store } = await Setup(t, {
    Wrap: (Inner) =>
      CountingDb(Inner, {
        Fail: (Method) => (FailReads && Method === 'All' ? new Error('gone') : null),
      }),
  });
  FailReads = true;
  await assert.rejects(Store.Insert({ Label: 'A' }), /gone/);
});

test('Reload reads the table again, dropping what was held', async (t) => {
  const { Store, Temp } = await Setup(t);
  await Add(Store, 'A');
  await Temp.Db.Run("UPDATE Flows SET Label = 'Changed underneath'");
  assert.deepEqual(Labels(Store), ['A'], 'held until told');
  await Store.Reload();
  assert.deepEqual(Labels(Store), ['Changed underneath']);
  await Temp.Db.Run('DELETE FROM Flows');
  await Store.Reload();
  assert.deepEqual(Store.List(), []);
});

test('Ensure reads once, however many ask together', async (t) => {
  const Temp = TempDatabase();
  t.after(() => Temp.cleanup());
  await Temp.Db.Ready();
  const Counting = CountingDb(Temp.Db);
  const Store = FlowStore(Counting);
  await Promise.all([Store.Ensure(), Store.Ensure(), Store.Ensure()]);
  await Store.Ensure();
  assert.equal(Counting.Calls.All.length, 1);
});

test('a row with an empty label reads with the default, so the screen never shows a blank', async (t) => {
  const { Store, Temp } = await Setup(t);
  await Temp.Db.Run(
    "INSERT INTO Flows (Label, SortOrder, Timestamp, UpdatedAt) VALUES ('  ', 0, 1, 1)"
  );
  await Store.Reload();
  assert.equal(Store.List()[0].Label, 'Flow');
});

// --- Group columns -----------------------------------------------------------

test('a group reads from its row with defaults for every column that is missing or damaged', () => {
  assert.deepEqual(
    GroupFromRow({
      GroupID: 'A1',
      Label: 'Act One',
      Time: '19:30',
      Colour: '#E53935',
      Notes: '[{"Message":"hold"}]',
      Flags: '[{"Label":"Fog","Icon":"cloud","Colour":"#5B8DEF"}]',
    }),
    {
      GroupID: 'A1',
      Label: 'Act One',
      Time: '19:30',
      Colour: '#E53935',
      Notes: [{ Message: 'hold' }],
      Flags: [{ Label: 'Fog', Icon: 'cloud', Colour: '#5B8DEF' }],
    }
  );
  assert.deepEqual(
    GroupFromRow({ GroupID: 5, Label: '', Time: '', Colour: null, Notes: '{bad', Flags: '42' }),
    {
      GroupID: '',
      Label: 'Group',
      Time: null,
      Colour: null,
      Notes: [],
      Flags: [],
    }
  );
});

test('a colour that is not #RRGGBB never leaves the database, whatever a show file holds', () => {
  assert.equal(ColourOr('#1e88E5', null), '#1e88E5');
  for (const Bad of [
    'red',
    '#12345',
    '#1234567',
    'red;position:fixed',
    '#1E88E5;x:y',
    '',
    7,
    null,
  ]) {
    assert.equal(ColourOr(Bad, '#FFFFFF'), '#FFFFFF', String(Bad));
  }
  const Group = GroupFromRow({
    GroupID: 'A1',
    Label: 'Act One',
    Colour: 'red;position:fixed',
    Notes: '[null,"text",{"Message":"kept"}]',
    Flags: '[null,{"Label":"Fog","Icon":"cloud","Colour":"url(x)"}]',
  });
  assert.equal(Group.Colour, null);
  assert.deepEqual(Group.Notes, [{ Message: 'kept' }]);
  assert.deepEqual(Group.Flags, [{ Label: 'Fog', Icon: 'cloud', Colour: DEFAULT_FLAG_COLOUR }]);
});

test('GroupToColumns sets only the fields a patch has, and stores notes and flags as JSON', () => {
  assert.deepEqual(GroupToColumns({}), {});
  assert.deepEqual(GroupToColumns({ Label: 'New' }), { Label: 'New' });
  assert.deepEqual(GroupToColumns({ Time: null, Colour: null }), { Time: null, Colour: null });
  assert.deepEqual(GroupToColumns({ Time: '' }), { Time: '' });
  assert.deepEqual(GroupToColumns({ Notes: [{ Message: 'a' }], Flags: [] }), {
    Notes: '[{"Message":"a"}]',
    Flags: '[]',
  });
});

test('NewGroupColumns fills in everything a patch leaves out, and the ID and label always win', () => {
  assert.deepEqual(NewGroupColumns('G1', 'Act', {}), {
    GroupID: 'G1',
    Label: 'Act',
    Time: null,
    Colour: null,
    Notes: '[]',
    Flags: '[]',
  });
  const Columns = NewGroupColumns('G2', 'Real', {
    GroupID: 'Other',
    Label: 'Other',
    Time: '20:00',
  });
  assert.equal(Columns.GroupID, 'G2');
  assert.equal(Columns.Label, 'Real');
  assert.equal(Columns.Time, '20:00');
});

test('NextGroupID is the first unused number after the prefix', () => {
  const Group = (GroupID) => ({ GroupID });
  assert.equal(NextGroupID('G', []), 'G1');
  assert.equal(NextGroupID('G', [Group('G1'), Group('G2')]), 'G3');
  assert.equal(NextGroupID('G', [Group('G2')]), 'G1', 'fills a gap');
  assert.equal(NextGroupID('Q', [Group('G1'), Group('Q1')]), 'Q2', 'only its own prefix');
  assert.equal(NextGroupID('G', [Group('G1'), Group('Gx'), Group('G3')]), 'G2');
});
