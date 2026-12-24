// QueueManager: the running show. Loading a flow copies its groups into the
// queue; from there each moves into a scene and through the scenes, and last to
// done. The copies are this show's own: changing one never changes the flow it
// came from. Everything is written as it happens, so the running show is still
// there after a restart or a crash, until it is reset or another flow is loaded.
//
// All the groups are one ordered list, whatever their location: the order of a
// scene's groups is the order they have in it. Every change is announced on
// the broadcast bus as 'QueueUpdated' with the full list.
import { Manager as BroadcastManager } from '../Broadcast';
import { Manager as AppDb, type Database } from '../DB';
import { Manager as AppFlows, type FlowManager } from '../FlowManager';
import { CreateListStore, ItemColumns, NumberOrNull, type Columns } from '../ListStore';
import { GroupFromRow, GroupToColumns, NewGroupColumns, NextGroupID } from '../ListStore/groups';
import { Manager as AppScenes, type SceneManager } from '../SceneManager';
import { Manager as AppShowLock, LockMethods, type ShowLock } from '../ShowLock';
import type {
  GroupDetailsView,
  GroupPatchView,
  QueueGroupView,
  QueueLocation,
  QueueMoveView,
  ResultTuple,
} from '@showtrak/protocol/flow';

export interface QueueManagerOptions {
  Db?: Database;
  Broadcast?: { emit(Event: string, ...Args: unknown[]): unknown };
  Flows?: Pick<FlowManager, 'GetGroups'>;
  Scenes?: Pick<SceneManager, 'Get' | 'GetAll'>;
  /** The lock every write to the show takes (see Modules/ShowLock). */
  Lock?: ShowLock;
}

const LOCATIONS: readonly QueueLocation[] = ['QUEUE', 'SCENE', 'DONE'];

// A group as it joins the queue.
function QueuedColumns(Group: GroupDetailsView, SourceFlowID: number | null): Columns {
  return {
    ...NewGroupColumns(Group.GroupID, Group.Label, Group),
    Location: 'QUEUE',
    SceneID: null,
    SourceFlowID,
  };
}

export function CreateQueueManager(Options: QueueManagerOptions = {}) {
  const Broadcast = Options.Broadcast ?? BroadcastManager;
  const Flows = Options.Flows ?? AppFlows;
  const Scenes = Options.Scenes ?? AppScenes;
  const Store = CreateListStore<QueueGroupView>({
    Db: Options.Db ?? AppDb,
    Table: 'QueueGroups',
    IdColumn: 'InstanceID',
    IdOf: (Group) => Group.InstanceID,
    Noun: 'group',
    FromRow: (Row) => ({
      InstanceID: Number(Row.InstanceID),
      Location: LOCATIONS.find((Location) => Location === Row.Location) ?? 'QUEUE',
      SceneID: NumberOrNull(Row.SceneID),
      SourceFlowID: NumberOrNull(Row.SourceFlowID),
      ...GroupFromRow(Row),
      ...ItemColumns(Row),
    }),
  });

  function Announce(): void {
    Broadcast.emit('QueueUpdated', Store.List());
  }

  // Write, then announce. The answer is Value, read once the write is in.
  async function Commit<T>(
    Statements: Parameters<typeof Store.Write>[0],
    Failure: string,
    Value: () => T
  ): Promise<ResultTuple<T>> {
    const [Err] = await Store.Write(Statements, Failure);
    if (Err) return [Err, null];
    Announce();
    return [null, Value()];
  }

  const Manager = {
    async GetAll(): Promise<QueueGroupView[]> {
      await Store.Ensure();
      return Store.List();
    },

    /** Replace the whole running show with a copy of a flow's groups. */
    async LoadFlow(FlowID: number): Promise<ResultTuple<true>> {
      await Store.Ensure();
      const [Err, Groups] = await Flows.GetGroups(FlowID);
      if (Err || !Groups) return [Err, null];
      return Commit(
        [
          ['DELETE FROM QueueGroups'],
          ...Groups.map((Group, Index) => Store.InsertSql(QueuedColumns(Group, FlowID), Index)),
        ],
        'Failed to load the flow',
        () => true as const
      );
    },

    /** Add a group to the end of the queue. One given no ID gets the next free one (Q1, Q2, ...). */
    async Add(Patch: GroupPatchView): Promise<ResultTuple<QueueGroupView>> {
      await Store.Ensure();
      if (!Patch.Label) return ['A group label is required', null];
      const Result = await Store.Insert({
        ...NewGroupColumns(Patch.GroupID || NextGroupID('Q', Store.List()), Patch.Label, Patch),
        Location: 'QUEUE',
        SceneID: null,
        SourceFlowID: null,
      });
      if (!Result[0]) Announce();
      return Result;
    },

    async Update(InstanceID: number, Patch: GroupPatchView): Promise<ResultTuple<QueueGroupView>> {
      const Result = await Store.Update(InstanceID, GroupToColumns(Patch));
      if (!Result[0]) Announce();
      return Result;
    },

    async Delete(InstanceID: number): Promise<ResultTuple<true>> {
      const Result = await Store.Remove(InstanceID);
      if (!Result[0]) Announce();
      return Result;
    },

    async Reorder(InstanceIDs: readonly number[]): Promise<ResultTuple<true>> {
      const Result = await Store.Reorder(InstanceIDs);
      if (!Result[0]) Announce();
      return Result;
    },

    /**
     * Move a group: into a scene, back to the queue, or to done, at a place
     * among the groups already there (the end, unless To.Index says).
     */
    async Move(InstanceID: number, To: QueueMoveView): Promise<ResultTuple<QueueGroupView>> {
      await Store.Ensure();
      const Group = Store.Find(InstanceID);
      if (!Group) return [Store.NotFound, null];
      const SceneID = To.Location === 'SCENE' ? (To.SceneID ?? null) : null;
      const Others = Store.List().filter((G) => G.InstanceID !== InstanceID);
      const There = Others.filter((G) => G.Location === To.Location && G.SceneID === SceneID);

      if (To.Location === 'SCENE') {
        const Scene = await Scenes.Get(SceneID);
        if (!Scene) return ['Scene not found', null];
        const AlreadyIn = Group.Location === 'SCENE' && Group.SceneID === SceneID;
        if (!AlreadyIn && Scene.MaxGroups !== null && There.length >= Scene.MaxGroups) {
          return [
            `${Scene.Label} is full (${Scene.MaxGroups} ${Scene.MaxGroups === 1 ? 'group' : 'groups'} at most)`,
            null,
          ];
        }
      }

      const Next = There[Math.max(0, To.Index ?? There.length)];
      const Last = There[There.length - 1];
      const Place = Next ? Others.indexOf(Next) : Last ? Others.indexOf(Last) + 1 : Others.length;
      return Commit(
        [
          Store.UpdateSql(InstanceID, { Location: To.Location, SceneID }),
          ...Store.OrderSql([...Others.slice(0, Place), Group, ...Others.slice(Place)]),
        ],
        'Failed to move the group',
        () => Store.Find(InstanceID)!
      );
    },

    /** Move the next group in the queue to the front of the first scene. */
    async LoadNext(): Promise<ResultTuple<QueueGroupView>> {
      await Store.Ensure();
      const Next = Store.List().find((Group) => Group.Location === 'QUEUE');
      if (!Next) return ['The queue is empty', null];
      const [First] = await Scenes.GetAll();
      if (!First) return ['Add a scene first', null];
      return Manager.Move(Next.InstanceID, { Location: 'SCENE', SceneID: First.SceneID, Index: 0 });
    },

    /** Put a scene's groups back in the queue, before the scene is deleted. */
    async ReturnFromScene(SceneID: number): Promise<ResultTuple<number>> {
      await Store.Ensure();
      const Groups = Store.List().filter((G) => G.Location === 'SCENE' && G.SceneID === SceneID);
      if (!Groups.length) return [null, 0];
      return Commit(
        Groups.map((G) => Store.UpdateSql(G.InstanceID, { Location: 'QUEUE', SceneID: null })),
        'Failed to return the groups to the queue',
        () => Groups.length
      );
    },

    /** Clear the running show: the queue, and every group in a scene. */
    async Reset(): Promise<ResultTuple<true>> {
      await Store.Ensure();
      return Commit([['DELETE FROM QueueGroups']], 'Failed to reset the show', () => true as const);
    },

    async Reload(): Promise<void> {
      await Store.Reload();
      Announce();
    },
  };

  LockMethods(
    Manager,
    [
      'LoadFlow',
      'Add',
      'Update',
      'Delete',
      'Reorder',
      'Move',
      'LoadNext',
      'ReturnFromScene',
      'Reset',
    ],
    Options.Lock ?? AppShowLock
  );
  return Manager;
}

export type QueueManager = ReturnType<typeof CreateQueueManager>;

export const Manager: QueueManager = CreateQueueManager();
