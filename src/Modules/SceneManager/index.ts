// SceneManager: the scenes, the ordered body of the show. A scene can have a
// length, milestones along it, a limit on how many groups fit, and a chat room.
// Every change is announced on the broadcast bus as 'ScenesUpdated' with the
// full list.
//
// A scene's timer is the moment it was started, kept in the show, so it carries
// on through a restart. Nothing counts down here: each view says how long the
// timer had run when it was sent, and the page animates from there.
import { Manager as BroadcastManager } from '../Broadcast';
import { Manager as AppDb, type Database } from '../DB';
import {
  ColourOr,
  CreateListStore,
  ItemColumns,
  JsonObjects,
  NumberOrNull,
  TextOr,
  type Columns,
} from '../ListStore';
import { Manager as AppShowLock, LockMethods, type ShowLock } from '../ShowLock';
import { DEFAULT_SCENE_COLOUR, DEFAULT_SCENE_ICON } from '../../common/show';
import type {
  MilestoneView,
  ResultTuple,
  ScenePatchView,
  SceneView,
} from '@showtrak/protocol/flow';

export interface SceneManagerOptions {
  Db?: Database;
  Broadcast?: { emit(Event: string, ...Args: unknown[]): unknown };
  /** The lock every write to the show takes (see Modules/ShowLock). */
  Lock?: ShowLock;
  /** The time now, in Unix epoch milliseconds. */
  Now?: () => number;
}

function ToColumns(Patch: ScenePatchView): Columns {
  const { Milestones, HasChatRoom, ...Rest } = Patch;
  const Values: Columns = { ...Rest };
  if (Milestones !== undefined) Values.Milestones = JSON.stringify(Milestones);
  if (HasChatRoom !== undefined) Values.HasChatRoom = HasChatRoom ? 1 : 0;
  return Values;
}

export function CreateSceneManager(Options: SceneManagerOptions = {}) {
  const Broadcast = Options.Broadcast ?? BroadcastManager;
  const Now = Options.Now ?? Date.now;
  const Store = CreateListStore<SceneView>({
    Db: Options.Db ?? AppDb,
    Table: 'Scenes',
    IdColumn: 'SceneID',
    IdOf: (Scene) => Scene.SceneID,
    Noun: 'scene',
    FromRow: (Row) => ({
      SceneID: Number(Row.SceneID),
      Label: TextOr(Row.Label, 'Scene'),
      Duration: NumberOrNull(Row.Duration),
      Milestones: JsonObjects<MilestoneView>(Row.Milestones).map((Milestone) => ({
        ...Milestone,
        Colour: ColourOr(Milestone.Colour, DEFAULT_SCENE_COLOUR),
      })),
      HasChatRoom: Number(Row.HasChatRoom) === 1,
      MaxGroups: NumberOrNull(Row.MaxGroups),
      Colour: ColourOr(Row.Colour, DEFAULT_SCENE_COLOUR),
      Icon: TextOr(Row.Icon, DEFAULT_SCENE_ICON),
      TimerStartedAt: NumberOrNull(Row.TimerStartedAt),
      TimerElapsedMs: null,
      ...ItemColumns(Row),
    }),
  });

  // The scene as sent now, with how long its timer has run.
  const Current = (Scene: SceneView): SceneView => ({
    ...Scene,
    TimerElapsedMs:
      Scene.TimerStartedAt === null ? null : Math.max(0, Now() - Scene.TimerStartedAt),
  });
  const Answer = ([Err, Scene]: ResultTuple<SceneView>): ResultTuple<SceneView> => {
    if (Err || !Scene) return [Err, null];
    Announce();
    return [null, Current(Scene)];
  };

  function Announce(): void {
    Broadcast.emit('ScenesUpdated', Store.List().map(Current));
  }

  const Manager = {
    async GetAll(): Promise<SceneView[]> {
      await Store.Ensure();
      return Store.List().map(Current);
    },

    async Get(SceneID: unknown): Promise<SceneView | null> {
      await Store.Ensure();
      const Scene = Store.Find(SceneID);
      return Scene ? Current(Scene) : null;
    },

    async Create(Patch: ScenePatchView): Promise<ResultTuple<SceneView>> {
      if (!Patch.Label) return ['A scene label is required', null];
      return Answer(
        await Store.Insert(
          ToColumns({
            Duration: null,
            Milestones: [],
            HasChatRoom: false,
            MaxGroups: null,
            Colour: DEFAULT_SCENE_COLOUR,
            Icon: DEFAULT_SCENE_ICON,
            ...Patch,
          })
        )
      );
    },

    async Update(SceneID: number, Patch: ScenePatchView): Promise<ResultTuple<SceneView>> {
      return Answer(await Store.Update(SceneID, ToColumns(Patch)));
    },

    /** A copy of the scene at the end of the list, without its groups, chat or timer. */
    async Duplicate(SceneID: number): Promise<ResultTuple<SceneView>> {
      await Store.Ensure();
      const Source = Store.Find(SceneID);
      if (!Source) return [Store.NotFound, null];
      const { Label, Duration, Milestones, HasChatRoom, MaxGroups, Colour, Icon } = Source;
      return Manager.Create({
        Label,
        Duration,
        Milestones,
        HasChatRoom,
        MaxGroups,
        Colour,
        Icon,
      });
    },

    /**
     * Delete a scene and its chat messages. Its groups must already have been
     * moved out (QueueManager.ReturnFromScene).
     */
    async Delete(SceneID: number): Promise<ResultTuple<true>> {
      const Result = await Store.Remove(SceneID, [
        [`DELETE FROM ChatMessages WHERE RoomType = 'SCENE' AND RoomID = ?`, [SceneID]],
      ]);
      if (!Result[0]) Announce();
      return Result;
    },

    async Reorder(SceneIDs: readonly number[]): Promise<ResultTuple<true>> {
      const Result = await Store.Reorder(SceneIDs);
      if (!Result[0]) Announce();
      return Result;
    },

    /** Start the scene's timer, or start it again from the beginning. */
    async StartTimer(SceneID: number): Promise<ResultTuple<SceneView>> {
      await Store.Ensure();
      const Scene = Store.Find(SceneID);
      if (!Scene) return [Store.NotFound, null];
      if (!Scene.Duration) return ['This scene has no duration set', null];
      return Answer(await Store.Update(SceneID, { TimerStartedAt: Now() }));
    },

    async Reload(): Promise<void> {
      await Store.Reload();
      Announce();
    },
  };

  LockMethods(
    Manager,
    ['Create', 'Update', 'Duplicate', 'Delete', 'Reorder', 'StartTimer'],
    Options.Lock ?? AppShowLock
  );
  return Manager;
}

export type SceneManager = ReturnType<typeof CreateSceneManager>;

export const Manager: SceneManager = CreateSceneManager();
