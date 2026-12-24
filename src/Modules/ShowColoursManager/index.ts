// ShowColoursManager: the show's palette, which every colour picker in the app
// offers. A show always has at least one colour; one with none (a new show, or
// a damaged file) is given the defaults. Every change is announced on the
// broadcast bus as 'ShowColoursUpdated' with the full list. Items keep the
// colour they were given, so changing the palette does not recolour the show.
import { Manager as BroadcastManager } from '../Broadcast';
import { Manager as AppDb, type Database } from '../DB';
import { CreateLogger } from '../Logger';
import { ColourOr, CreateListStore, ItemColumns, TextOr } from '../ListStore';
import { Manager as AppShowLock, LockMethods, type ShowLock } from '../ShowLock';
import { CreateLoadOnce } from '../Utils';
import { DEFAULT_SHOW_COLOURS } from '../../common/show';
import type { ResultTuple, ShowColourPatchView, ShowColourView } from '@showtrak/protocol/flow';

const Logger = CreateLogger('ShowColours');

export interface ShowColoursManagerOptions {
  Db?: Database;
  Broadcast?: { emit(Event: string, ...Args: unknown[]): unknown };
  /** The lock every write to the show takes (see Modules/ShowLock). */
  Lock?: ShowLock;
}

export function CreateShowColoursManager(Options: ShowColoursManagerOptions = {}) {
  const Db = Options.Db ?? AppDb;
  const Broadcast = Options.Broadcast ?? BroadcastManager;
  const Store = CreateListStore<ShowColourView>({
    Db,
    Table: 'ShowColours',
    IdColumn: 'ShowColourID',
    IdOf: (Colour) => Colour.ShowColourID,
    Noun: 'show colour',
    FromRow: (Row) => ({
      ShowColourID: Number(Row.ShowColourID),
      Label: TextOr(Row.Label, 'Colour'),
      Colour: ColourOr(Row.Colour, DEFAULT_SHOW_COLOURS[0]!.Colour),
      ...ItemColumns(Row),
    }),
  });
  const DefaultsSql = () =>
    DEFAULT_SHOW_COLOURS.map((Entry, Index) => Store.InsertSql({ ...Entry }, Index));

  const Loader = CreateLoadOnce(async () => {
    await Store.Ensure();
    if (Store.List().length) return;
    // Not a change anyone made, so it does not mark the show unsaved.
    const [Err] = await Db.Batch(DefaultsSql(), { MarkDirty: false });
    if (Err) Logger.error('Failed to add the default show colours', Err);
    await Store.Reload();
  });

  function Announce(): void {
    Broadcast.emit('ShowColoursUpdated', Store.List());
  }

  const Manager = {
    async GetAll(): Promise<ShowColourView[]> {
      await Loader.Ensure();
      return Store.List();
    },

    async Create(Patch: ShowColourPatchView): Promise<ResultTuple<ShowColourView>> {
      await Loader.Ensure();
      if (!Patch.Label) return ['A colour label is required', null];
      if (!Patch.Colour) return ['A colour is required', null];
      const Result = await Store.Insert({ Label: Patch.Label, Colour: Patch.Colour });
      if (!Result[0]) Announce();
      return Result;
    },

    async Update(ID: number, Patch: ShowColourPatchView): Promise<ResultTuple<ShowColourView>> {
      await Loader.Ensure();
      const Result = await Store.Update(ID, { ...Patch });
      if (!Result[0]) Announce();
      return Result;
    },

    async Delete(ID: number): Promise<ResultTuple<true>> {
      await Loader.Ensure();
      if (Store.Find(ID) && Store.List().length <= 1) {
        return ['At least one show colour is required', null];
      }
      const Result = await Store.Remove(ID);
      if (!Result[0]) Announce();
      return Result;
    },

    /** Replace the palette with the defaults. */
    async Reset(): Promise<ResultTuple<true>> {
      await Loader.Ensure();
      const [Err] = await Store.Write(
        [['DELETE FROM ShowColours'], ...DefaultsSql()],
        'Failed to reset the show colours'
      );
      if (Err) return [Err, null];
      Announce();
      return [null, true];
    },

    async Reload(): Promise<void> {
      await Loader.Reset();
      await Store.Reload();
      await Loader.Ensure();
      Announce();
    },
  };

  LockMethods(Manager, ['Create', 'Update', 'Delete', 'Reset'], Options.Lock ?? AppShowLock);
  return Manager;
}

export type ShowColoursManager = ReturnType<typeof CreateShowColoursManager>;

export const Manager: ShowColoursManager = CreateShowColoursManager();
