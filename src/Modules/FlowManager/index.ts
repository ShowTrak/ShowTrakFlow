// FlowManager: flows, and the groups in each. A flow is a reusable, ordered
// list of groups ("Monday", "Bank Holiday") that is loaded into the queue to
// run a show. Changing a group here changes the flow; the queue keeps its own
// copies (see QueueManager), so a show already running is not affected.
//
// Changes are announced on the broadcast bus as 'FlowsUpdated' with the full
// list, and 'FlowGroupsUpdated' with a flow's ID and its groups.
import { Manager as BroadcastManager } from '../Broadcast';
import { Manager as AppDb, type Database } from '../DB';
import { CreateListStore, InOrder, ItemColumns, TextOr } from '../ListStore';
import { GroupFromRow, GroupToColumns, NewGroupColumns, NextGroupID } from '../ListStore/groups';
import { Manager as AppShowLock, LockMethods, type ShowLock } from '../ShowLock';
import type {
  FlowGroupView,
  FlowPatchView,
  FlowView,
  GroupPatchView,
  ResultTuple,
} from '@showtrak/protocol/flow';

export interface FlowManagerOptions {
  Db?: Database;
  Broadcast?: { emit(Event: string, ...Args: unknown[]): unknown };
  /** The lock every write to the show takes (see Modules/ShowLock). */
  Lock?: ShowLock;
}

export function CreateFlowManager(Options: FlowManagerOptions = {}) {
  const Db = Options.Db ?? AppDb;
  const Broadcast = Options.Broadcast ?? BroadcastManager;
  const Flows = CreateListStore<FlowView>({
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
  // Every flow's groups, in one list.
  const Groups = CreateListStore<FlowGroupView>({
    Db,
    Table: 'FlowGroups',
    IdColumn: 'RowID',
    IdOf: (Group) => Group.RowID,
    Noun: 'group',
    FromRow: (Row) => ({
      RowID: Number(Row.RowID),
      FlowID: Number(Row.FlowID),
      ...GroupFromRow(Row),
      ...ItemColumns(Row),
    }),
  });

  async function Load(): Promise<void> {
    await Flows.Ensure();
    await Groups.Ensure();
  }

  const GroupsOf = (FlowID: number) => Groups.List().filter((Group) => Group.FlowID === FlowID);
  const Taken = (FlowID: number, GroupID: string, ExceptRowID?: number) =>
    GroupsOf(FlowID).some((G) => G.GroupID === GroupID && G.RowID !== ExceptRowID)
      ? `Group ID "${GroupID}" already exists in this flow`
      : null;

  function Announce(): void {
    Broadcast.emit('FlowsUpdated', Flows.List());
  }
  function AnnounceGroups(FlowID: number): void {
    Broadcast.emit('FlowGroupsUpdated', FlowID, GroupsOf(FlowID));
  }

  const Manager = {
    async GetAll(): Promise<FlowView[]> {
      await Load();
      return Flows.List();
    },

    async Create(Patch: FlowPatchView): Promise<ResultTuple<FlowView>> {
      if (!Patch.Label) return ['A flow name is required', null];
      const Result = await Flows.Insert({ Label: Patch.Label });
      if (!Result[0]) Announce();
      return Result;
    },

    async Update(FlowID: number, Patch: FlowPatchView): Promise<ResultTuple<FlowView>> {
      const Result = await Flows.Update(FlowID, { ...Patch });
      if (!Result[0]) Announce();
      return Result;
    },

    /** Delete a flow and its groups. Groups already loaded into the queue stay there. */
    async Delete(FlowID: number): Promise<ResultTuple<true>> {
      const Result = await Flows.Remove(FlowID, [
        ['DELETE FROM FlowGroups WHERE FlowID = ?', [FlowID]],
      ]);
      if (Result[0]) return Result;
      await Groups.Reload();
      Announce();
      return Result;
    },

    async Reorder(FlowIDs: readonly number[]): Promise<ResultTuple<true>> {
      const Result = await Flows.Reorder(FlowIDs);
      if (!Result[0]) Announce();
      return Result;
    },

    /** A flow's groups, in order. */
    async GetGroups(FlowID: number): Promise<ResultTuple<FlowGroupView[]>> {
      await Load();
      return Flows.Find(FlowID) ? [null, GroupsOf(FlowID)] : [Flows.NotFound, null];
    },

    /** Add a group to a flow. One given no ID gets the next free one (G1, G2, ...). */
    async CreateGroup(FlowID: number, Patch: GroupPatchView): Promise<ResultTuple<FlowGroupView>> {
      await Load();
      if (!Flows.Find(FlowID)) return [Flows.NotFound, null];
      if (!Patch.Label) return ['A group label is required', null];
      const GroupID = Patch.GroupID || NextGroupID('G', GroupsOf(FlowID));
      const Problem = Taken(FlowID, GroupID);
      if (Problem) return [Problem, null];
      const Result = await Groups.Insert({
        FlowID,
        ...NewGroupColumns(GroupID, Patch.Label, Patch),
      });
      if (!Result[0]) AnnounceGroups(FlowID);
      return Result;
    },

    async UpdateGroup(RowID: number, Patch: GroupPatchView): Promise<ResultTuple<FlowGroupView>> {
      await Load();
      const Group = Groups.Find(RowID);
      if (!Group) return [Groups.NotFound, null];
      const Problem = Patch.GroupID ? Taken(Group.FlowID, Patch.GroupID, RowID) : null;
      if (Problem) return [Problem, null];
      const Result = await Groups.Update(RowID, GroupToColumns(Patch));
      if (!Result[0]) AnnounceGroups(Group.FlowID);
      return Result;
    },

    async DeleteGroup(RowID: number): Promise<ResultTuple<true>> {
      await Load();
      const Group = Groups.Find(RowID);
      if (!Group) return [Groups.NotFound, null];
      const Result = await Groups.Remove(RowID);
      if (!Result[0]) AnnounceGroups(Group.FlowID);
      return Result;
    },

    async ReorderGroups(FlowID: number, RowIDs: readonly number[]): Promise<ResultTuple<true>> {
      await Load();
      if (!Flows.Find(FlowID)) return [Flows.NotFound, null];
      const [Err] = await Groups.Write(
        Groups.OrderSql(InOrder(GroupsOf(FlowID), RowIDs, (Group) => Group.RowID)),
        'Failed to save the new order'
      );
      if (Err) return [Err, null];
      AnnounceGroups(FlowID);
      return [null, true];
    },

    async Reload(): Promise<void> {
      await Flows.Reload();
      await Groups.Reload();
      Announce();
    },
  };

  LockMethods(
    Manager,
    [
      'Create',
      'Update',
      'Delete',
      'Reorder',
      'CreateGroup',
      'UpdateGroup',
      'DeleteGroup',
      'ReorderGroups',
    ],
    Options.Lock ?? AppShowLock
  );
  return Manager;
}

export type FlowManager = ReturnType<typeof CreateFlowManager>;

export const Manager: FlowManager = CreateFlowManager();
