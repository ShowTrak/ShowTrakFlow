// FlagManager: the flags that can be put on a group, defined in Show Settings.
// Every change is announced on the broadcast bus as 'FlagsUpdated' with the
// full list. A group keeps its own copy of a flag, so changing or deleting a
// definition leaves groups already flagged as they are.
import { Manager as BroadcastManager } from '../Broadcast';
import { Manager as AppDb, type Database } from '../DB';
import { ColourOr, CreateListStore, ItemColumns, TextOr } from '../ListStore';
import { Manager as AppShowLock, LockMethods, type ShowLock } from '../ShowLock';
import { DEFAULT_FLAG_COLOUR, DEFAULT_FLAG_ICON } from '../../common/show';
import type { FlagPatchView, FlagView, ResultTuple } from '@showtrak/protocol/flow';

export interface FlagManagerOptions {
  Db?: Database;
  Broadcast?: { emit(Event: string, ...Args: unknown[]): unknown };
  /** The lock every write to the show takes (see Modules/ShowLock). */
  Lock?: ShowLock;
}

export function CreateFlagManager(Options: FlagManagerOptions = {}) {
  const Broadcast = Options.Broadcast ?? BroadcastManager;
  const Store = CreateListStore<FlagView>({
    Db: Options.Db ?? AppDb,
    Table: 'FlagDefinitions',
    IdColumn: 'FlagID',
    IdOf: (Flag) => Flag.FlagID,
    Noun: 'flag',
    FromRow: (Row) => ({
      FlagID: Number(Row.FlagID),
      Label: TextOr(Row.Label, 'Flag'),
      Icon: TextOr(Row.Icon, DEFAULT_FLAG_ICON),
      Colour: ColourOr(Row.Colour, DEFAULT_FLAG_COLOUR),
      ...ItemColumns(Row),
    }),
  });

  function Announce(): void {
    Broadcast.emit('FlagsUpdated', Store.List());
  }

  const Manager = {
    async GetAll(): Promise<FlagView[]> {
      await Store.Ensure();
      return Store.List();
    },

    async Create(Patch: FlagPatchView): Promise<ResultTuple<FlagView>> {
      if (!Patch.Label) return ['A flag label is required', null];
      const Result = await Store.Insert({
        Label: Patch.Label,
        Icon: Patch.Icon ?? DEFAULT_FLAG_ICON,
        Colour: Patch.Colour ?? DEFAULT_FLAG_COLOUR,
      });
      if (!Result[0]) Announce();
      return Result;
    },

    async Update(FlagID: number, Patch: FlagPatchView): Promise<ResultTuple<FlagView>> {
      const Result = await Store.Update(FlagID, { ...Patch });
      if (!Result[0]) Announce();
      return Result;
    },

    async Delete(FlagID: number): Promise<ResultTuple<true>> {
      const Result = await Store.Remove(FlagID);
      if (!Result[0]) Announce();
      return Result;
    },

    async Reorder(FlagIDs: readonly number[]): Promise<ResultTuple<true>> {
      const Result = await Store.Reorder(FlagIDs);
      if (!Result[0]) Announce();
      return Result;
    },

    async Reload(): Promise<void> {
      await Store.Reload();
      Announce();
    },
  };

  LockMethods(Manager, ['Create', 'Update', 'Delete', 'Reorder'], Options.Lock ?? AppShowLock);
  return Manager;
}

export type FlagManager = ReturnType<typeof CreateFlagManager>;

export const Manager: FlagManager = CreateFlagManager();
