// ListStore: an ordered list of the show's items, in one table, held in memory.
// Flows, scenes, flags, remote users, show colours, chat rooms and the queue
// are all one of these: each row has an ID, the item's own columns, a
// SortOrder, and when it was created and last changed.
//
// A manager owns its store and adds what is particular to it (the rules a
// change must follow, what it announces). Every change goes through Write: one
// transaction, then the table is read again, so what is in memory is always
// what the show holds. The lists are short, and changes come from a person.
import type { Database, RunResult, Statement } from '../DB';
import type { ResultTuple, ShowItemView } from '@showtrak/protocol/flow';
import { CreateLoadOnce } from '../Utils';

export type Columns = Record<string, unknown>;

/** A row as SQLite returns it: every column unchecked. */
export type Row = Record<string, unknown>;

export interface ListStoreOptions<View extends ShowItemView> {
  Db: Database;
  Table: string;
  /** The table's ID column. */
  IdColumn: string;
  IdOf(Item: View): number;
  /** What one item is called in an error: "flag" gives "Flag not found". */
  Noun: string;
  /** A row as the rest of the app sees it, with a default for anything unusable. */
  FromRow(Row: Row): View;
}

/** The three columns every item has, read from its row. */
export function ItemColumns(Row: Row): ShowItemView {
  return {
    SortOrder: Number(Row.SortOrder) || 0,
    Timestamp: Number(Row.Timestamp) || 0,
    UpdatedAt: Number(Row.UpdatedAt) || 0,
  };
}

/** A column that holds a JSON array; anything else reads as an empty one. */
export function JsonArray<T>(Value: unknown): T[] {
  if (typeof Value !== 'string' || !Value.trim()) return [];
  try {
    const Parsed: unknown = JSON.parse(Value);
    return Array.isArray(Parsed) ? (Parsed as T[]) : [];
  } catch {
    return [];
  }
}

/** The objects of a JSON array; anything else in it is dropped. */
export function JsonObjects<T extends object>(Value: unknown): T[] {
  return JsonArray<T | null>(Value).filter((Item): Item is T => !!Item && typeof Item === 'object');
}

/** Text, or the default when the column is empty or missing. */
export function TextOr(Value: unknown, Default: string): string {
  return typeof Value === 'string' && Value.trim() ? Value : Default;
}

/**
 * A #RRGGBB colour, or the default when the column holds anything else. Checked
 * as it is read, not only as it is written: a page puts it straight into a
 * style, and a show file can come from anywhere.
 */
export function ColourOr<T extends string | null>(Value: unknown, Default: T): string | T {
  return typeof Value === 'string' && /^#[0-9a-f]{6}$/i.test(Value) ? Value : Default;
}

/** A number, or null when the column is empty or holds something else. */
export function NumberOrNull(Value: unknown): number | null {
  if (Value === null || Value === undefined || Value === '') return null;
  const Num = Number(Value);
  return Number.isFinite(Num) ? Num : null;
}

/**
 * The listed items in the order asked for, among the places they already hold:
 * items not listed stay where they are.
 */
export function InOrder<View>(
  Items: readonly View[],
  IDs: readonly number[],
  IdOf: (Item: View) => number
): View[] {
  const Wanted = [...new Set(IDs)].flatMap((ID) => Items.filter((Item) => IdOf(Item) === ID));
  const Moving = new Set(Wanted);
  let Next = 0;
  return Items.map((Item) => (Moving.has(Item) ? Wanted[Next++]! : Item));
}

export function CreateListStore<View extends ShowItemView>(Options: ListStoreOptions<View>) {
  const { Db, Table, IdColumn, IdOf, Noun, FromRow } = Options;
  const NotFound = `${Noun.charAt(0).toUpperCase()}${Noun.slice(1)} not found`;
  let Items: View[] = [];

  async function Read(): Promise<void> {
    const [Err, Rows] = await Db.All<Row>(
      `SELECT * FROM ${Table} ORDER BY SortOrder ASC, ${IdColumn} ASC`
    );
    if (Err) throw Err;
    Items = (Rows || []).map(FromRow);
  }
  const Loader = CreateLoadOnce(Read);

  const Store = {
    NotFound,

    /** Load the list, if it is not loaded yet. Every other method expects this first. */
    Ensure: Loader.Ensure,

    /** Every item, in order. */
    List: (): View[] => Items.map((Item) => ({ ...Item })),

    Find(ID: unknown): View | undefined {
      const Num = Number(ID);
      return Number.isInteger(Num) ? Items.find((Item) => IdOf(Item) === Num) : undefined;
    },

    /** The place after the last item. */
    NextSortOrder: (): number => Items.reduce((Max, Item) => Math.max(Max, Item.SortOrder), -1) + 1,

    // ---- Statements, for Write -------------------------------------------------

    InsertSql(Values: Columns, SortOrder: number = Store.NextSortOrder()): Statement {
      const Now = Date.now();
      const All: Columns = { ...Values, SortOrder, Timestamp: Now, UpdatedAt: Now };
      const Names = Object.keys(All);
      return [
        `INSERT INTO ${Table} (${Names.join(', ')}) VALUES (${Names.map(() => '?').join(', ')})`,
        Names.map((Name) => All[Name]),
      ];
    },

    UpdateSql(ID: number, Values: Columns): Statement {
      const All: Columns = { ...Values, UpdatedAt: Date.now() };
      const Names = Object.keys(All);
      return [
        `UPDATE ${Table} SET ${Names.map((Name) => `${Name} = ?`).join(', ')} WHERE ${IdColumn} = ?`,
        [...Names.map((Name) => All[Name]), ID],
      ];
    },

    DeleteSql: (ID: number): Statement => [`DELETE FROM ${Table} WHERE ${IdColumn} = ?`, [ID]],

    /** Number the items as listed; only those whose place changes are written. */
    OrderSql(Ordered: readonly View[]): Statement[] {
      return Ordered.flatMap((Item, Index) =>
        Item.SortOrder === Index ? [] : [Store.UpdateSql(IdOf(Item), { SortOrder: Index })]
      );
    },

    // ---- Changes ----------------------------------------------------------------

    /** Run the statements as one transaction, then read the list again. */
    async Write(
      Statements: readonly Statement[],
      Failure: string
    ): Promise<ResultTuple<RunResult[]>> {
      if (!Statements.length) return [null, []];
      const [Err, Results] = await Db.Batch(Statements);
      if (Err || !Results) return [Failure, null];
      await Read();
      return [null, Results];
    },

    /** Add an item at the end of the list. */
    async Insert(Values: Columns): Promise<ResultTuple<View>> {
      await Loader.Ensure();
      const [Err, Results] = await Store.Write(
        [Store.InsertSql(Values)],
        `Failed to create the ${Noun}`
      );
      const Item = Store.Find(Results?.[0]?.lastID);
      return Item ? [null, Item] : [Err ?? NotFound, null];
    },

    /** Change some columns of an item. */
    async Update(ID: unknown, Values: Columns): Promise<ResultTuple<View>> {
      await Loader.Ensure();
      const Current = Store.Find(ID);
      if (!Current) return [NotFound, null];
      if (!Object.keys(Values).length) return [null, Current];
      const [Err] = await Store.Write(
        [Store.UpdateSql(IdOf(Current), Values)],
        `Failed to save the ${Noun}`
      );
      return Err ? [Err, null] : [null, Store.Find(ID)!];
    },

    /** Delete an item, and in the same transaction whatever Also takes with it. */
    async Remove(ID: unknown, Also: readonly Statement[] = []): Promise<ResultTuple<true>> {
      await Loader.Ensure();
      const Current = Store.Find(ID);
      if (!Current) return [NotFound, null];
      const [Err] = await Store.Write(
        [...Also, Store.DeleteSql(IdOf(Current))],
        `Failed to delete the ${Noun}`
      );
      return Err ? [Err, null] : [null, true];
    },

    /** Put the listed items in this order, among the places they already hold. */
    async Reorder(IDs: readonly number[]): Promise<ResultTuple<true>> {
      await Loader.Ensure();
      const [Err] = await Store.Write(
        Store.OrderSql(InOrder(Items, IDs, IdOf)),
        'Failed to save the new order'
      );
      return Err ? [Err, null] : [null, true];
    },

    /** Drop what is held in memory and read the table again (a show swap). */
    async Reload(): Promise<void> {
      await Loader.Reset();
      Items = [];
      await Loader.Ensure();
    },
  };
  return Store;
}

export type ListStore<View extends ShowItemView> = ReturnType<typeof CreateListStore<View>>;
