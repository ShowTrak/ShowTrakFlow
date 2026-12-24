// RemoteUsersManager: the people who will use Flow from another device, each
// with a 4-digit PIN, defined in Show Settings. Nothing signs in with them yet:
// the Web UI has one passcode for everyone. Every change is announced on the
// broadcast bus as 'RemoteUsersUpdated' with the full list. PINs are never logged.
import { Manager as BroadcastManager } from '../Broadcast';
import { Manager as AppDb, type Database } from '../DB';
import { ColourOr, CreateListStore, ItemColumns, TextOr, type Columns } from '../ListStore';
import { Manager as AppShowLock, LockMethods, type ShowLock } from '../ShowLock';
import { DEFAULT_REMOTE_USER_COLOUR, DEFAULT_REMOTE_USER_ICON } from '../../common/show';
import type { RemoteUserPatchView, RemoteUserView, ResultTuple } from '@showtrak/protocol/flow';

export interface RemoteUsersManagerOptions {
  Db?: Database;
  Broadcast?: { emit(Event: string, ...Args: unknown[]): unknown };
  /** The lock every write to the show takes (see Modules/ShowLock). */
  Lock?: ShowLock;
}

// The columns a patch sets: as given, with the flag as SQLite stores it.
function ToColumns(Patch: RemoteUserPatchView): Columns {
  const { IsAdmin, ...Rest } = Patch;
  return IsAdmin === undefined ? { ...Rest } : { ...Rest, IsAdmin: IsAdmin ? 1 : 0 };
}

export function CreateRemoteUsersManager(Options: RemoteUsersManagerOptions = {}) {
  const Broadcast = Options.Broadcast ?? BroadcastManager;
  const Store = CreateListStore<RemoteUserView>({
    Db: Options.Db ?? AppDb,
    Table: 'RemoteUsers',
    IdColumn: 'RemoteUserID',
    IdOf: (User) => User.RemoteUserID,
    Noun: 'remote user',
    FromRow: (Row) => ({
      RemoteUserID: Number(Row.RemoteUserID),
      Username: TextOr(Row.Username, 'User'),
      Pin: TextOr(Row.Pin, ''),
      IsAdmin: Number(Row.IsAdmin) === 1,
      Icon: TextOr(Row.Icon, DEFAULT_REMOTE_USER_ICON),
      Colour: ColourOr(Row.Colour, DEFAULT_REMOTE_USER_COLOUR),
      ...ItemColumns(Row),
    }),
  });

  function Announce(): void {
    Broadcast.emit('RemoteUsersUpdated', Store.List());
  }

  const Manager = {
    async GetAll(): Promise<RemoteUserView[]> {
      await Store.Ensure();
      return Store.List();
    },

    async Create(Patch: RemoteUserPatchView): Promise<ResultTuple<RemoteUserView>> {
      if (!Patch.Username) return ['A username is required', null];
      if (!Patch.Pin) return ['A 4-digit PIN is required', null];
      const Result = await Store.Insert(
        ToColumns({
          IsAdmin: false,
          Icon: DEFAULT_REMOTE_USER_ICON,
          Colour: DEFAULT_REMOTE_USER_COLOUR,
          ...Patch,
        })
      );
      if (!Result[0]) Announce();
      return Result;
    },

    async Update(ID: number, Patch: RemoteUserPatchView): Promise<ResultTuple<RemoteUserView>> {
      const Result = await Store.Update(ID, ToColumns(Patch));
      if (!Result[0]) Announce();
      return Result;
    },

    async Delete(ID: number): Promise<ResultTuple<true>> {
      const Result = await Store.Remove(ID);
      if (!Result[0]) Announce();
      return Result;
    },

    async Reload(): Promise<void> {
      await Store.Reload();
      Announce();
    },
  };

  LockMethods(Manager, ['Create', 'Update', 'Delete'], Options.Lock ?? AppShowLock);
  return Manager;
}

export type RemoteUsersManager = ReturnType<typeof CreateRemoteUsersManager>;

export const Manager: RemoteUsersManager = CreateRemoteUsersManager();
