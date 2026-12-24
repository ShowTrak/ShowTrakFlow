// ChatRoomsManager: the show's chat rooms and what is said in them. A room is
// either one made in Show Settings (CUSTOM) or a scene's own (SCENE, for a
// scene with Chat Room turned on). Messages sent from this app are signed
// Control. Announced on the broadcast bus: 'ChatRoomsUpdated' when the custom
// rooms change (scene rooms change with the scenes), and 'ChatMessagesChanged'
// with the room when a message is sent.
import { Manager as BroadcastManager } from '../Broadcast';
import { Manager as AppDb, type Database } from '../DB';
import { ColourOr, CreateListStore, ItemColumns, TextOr, type Row } from '../ListStore';
import { Manager as AppScenes, type SceneManager } from '../SceneManager';
import { Manager as AppShowLock, LockMethods, type ShowLock } from '../ShowLock';
import { DEFAULT_CHAT_ROOM_COLOUR, DEFAULT_CHAT_ROOM_ICON } from '../../common/show';
import type {
  ChatMessageView,
  ChatRoomPatchView,
  ChatRoomType,
  ChatRoomView,
  ResultTuple,
  ShowItemView,
} from '@showtrak/protocol/flow';

export interface ChatRoomsManagerOptions {
  Db?: Database;
  Broadcast?: { emit(Event: string, ...Args: unknown[]): unknown };
  Scenes?: Pick<SceneManager, 'Get' | 'GetAll'>;
  /** The lock every write to the show takes (see Modules/ShowLock). */
  Lock?: ShowLock;
}

/** Who a message from this app is from. */
const CONTROL = { AuthorLabel: 'Control', AuthorIcon: 'gear-fill', AuthorColour: '#E53935' };

type CustomRoom = ChatRoomView & ShowItemView;

function MessageFromRow(Row: Row): ChatMessageView {
  return {
    MessageID: Number(Row.MessageID),
    RoomType: Row.RoomType === 'SCENE' ? 'SCENE' : 'CUSTOM',
    RoomID: Number(Row.RoomID),
    AuthorLabel: TextOr(Row.AuthorLabel, 'Unknown'),
    AuthorIcon: TextOr(Row.AuthorIcon, 'person-fill'),
    AuthorColour: ColourOr(Row.AuthorColour, '#FFFFFF'),
    Message: TextOr(Row.Message, ''),
    Timestamp: Number(Row.Timestamp) || 0,
  };
}

const ToView = ({ RoomType, RoomID, Label, Icon, Colour }: ChatRoomView): ChatRoomView => ({
  RoomType,
  RoomID,
  Label,
  Icon,
  Colour,
});

export function CreateChatRoomsManager(Options: ChatRoomsManagerOptions = {}) {
  const Db = Options.Db ?? AppDb;
  const Broadcast = Options.Broadcast ?? BroadcastManager;
  const Scenes = Options.Scenes ?? AppScenes;
  const Rooms = CreateListStore<CustomRoom>({
    Db,
    Table: 'CustomChatRooms',
    IdColumn: 'CustomChatRoomID',
    IdOf: (Room) => Room.RoomID,
    Noun: 'chat room',
    FromRow: (Row) => ({
      RoomType: 'CUSTOM',
      RoomID: Number(Row.CustomChatRoomID),
      Label: TextOr(Row.Label, 'Chat Room'),
      Icon: TextOr(Row.Icon, DEFAULT_CHAT_ROOM_ICON),
      Colour: ColourOr(Row.Colour, DEFAULT_CHAT_ROOM_COLOUR),
      ...ItemColumns(Row),
    }),
  });

  const Answer = ([Err, Room]: ResultTuple<CustomRoom>): ResultTuple<ChatRoomView> => {
    if (Err || !Room) return [Err, null];
    Broadcast.emit('ChatRoomsUpdated');
    return [null, ToView(Room)];
  };

  // Why nothing can be said in this room, or null.
  async function Problem(RoomType: ChatRoomType, RoomID: number): Promise<string | null> {
    if (RoomType === 'CUSTOM') {
      await Rooms.Ensure();
      return Rooms.Find(RoomID) ? null : Rooms.NotFound;
    }
    const Scene = await Scenes.Get(RoomID);
    if (!Scene) return Rooms.NotFound;
    return Scene.HasChatRoom ? null : 'This scene has no chat room';
  }

  const Manager = {
    /** Every room: custom rooms first, then the scenes' in scene order. */
    async GetAll(): Promise<ChatRoomView[]> {
      await Rooms.Ensure();
      const SceneRooms = (await Scenes.GetAll())
        .filter((Scene) => Scene.HasChatRoom)
        .map((Scene) => ToView({ ...Scene, RoomType: 'SCENE', RoomID: Scene.SceneID }));
      return [...Rooms.List().map(ToView), ...SceneRooms];
    },

    async Create(Patch: ChatRoomPatchView): Promise<ResultTuple<ChatRoomView>> {
      if (!Patch.Label) return ['A chat room label is required', null];
      return Answer(
        await Rooms.Insert({
          Label: Patch.Label,
          Icon: Patch.Icon ?? DEFAULT_CHAT_ROOM_ICON,
          Colour: Patch.Colour ?? DEFAULT_CHAT_ROOM_COLOUR,
        })
      );
    },

    async Update(RoomID: number, Patch: ChatRoomPatchView): Promise<ResultTuple<ChatRoomView>> {
      return Answer(await Rooms.Update(RoomID, { ...Patch }));
    },

    /** Delete a custom room and its messages. */
    async Delete(RoomID: number): Promise<ResultTuple<true>> {
      const Result = await Rooms.Remove(RoomID, [
        [`DELETE FROM ChatMessages WHERE RoomType = 'CUSTOM' AND RoomID = ?`, [RoomID]],
      ]);
      if (!Result[0]) Broadcast.emit('ChatRoomsUpdated');
      return Result;
    },

    /** Everything said in a room, oldest first. */
    async GetMessages(
      RoomType: ChatRoomType,
      RoomID: number
    ): Promise<ResultTuple<ChatMessageView[]>> {
      const [Err, Rows] = await Db.All<Row>(
        'SELECT * FROM ChatMessages WHERE RoomType = ? AND RoomID = ? ORDER BY Timestamp ASC, MessageID ASC',
        [RoomType, RoomID]
      );
      return Err ? ['Failed to load the messages', null] : [null, (Rows || []).map(MessageFromRow)];
    },

    async Send(
      RoomType: ChatRoomType,
      RoomID: number,
      Message: string
    ): Promise<ResultTuple<ChatMessageView>> {
      const Reason = await Problem(RoomType, RoomID);
      if (Reason) return [Reason, null];
      const Values = { RoomType, RoomID, ...CONTROL, Message, Timestamp: Date.now() };
      const Names = Object.keys(Values);
      const [Err, Result] = await Db.Run(
        `INSERT INTO ChatMessages (${Names.join(', ')}) VALUES (${Names.map(() => '?').join(', ')})`,
        Object.values(Values)
      );
      if (Err || !Result) return ['Failed to send the message', null];
      Broadcast.emit('ChatMessagesChanged', { RoomType, RoomID });
      return [null, { MessageID: Result.lastID, ...Values }];
    },

    async Reload(): Promise<void> {
      await Rooms.Reload();
      Broadcast.emit('ChatRoomsUpdated');
    },
  };

  LockMethods(Manager, ['Create', 'Update', 'Delete', 'Send'], Options.Lock ?? AppShowLock);
  return Manager;
}

export type ChatRoomsManager = ReturnType<typeof CreateChatRoomsManager>;

export const Manager: ChatRoomsManager = CreateChatRoomsManager();
