// IPC: chat rooms and their messages.
import { RPC } from '../rpc';
import { Manager as ChatRoomsManager } from '../../Modules/ChatRoomsManager';
import { Guard } from './validate';
import { ChatMessage, ChatRoomPatch, ItemID, RoomType } from './show-payloads';

const RoomID = (Value: unknown) => ItemID(Value, 'Chat room ID');

export function register(): void {
  RPC.handle('ChatRooms:List', async () => ChatRoomsManager.GetAll());
  RPC.handle('ChatRoom:Create', (_E, Patch) =>
    Guard(() => ChatRoomsManager.Create(ChatRoomPatch(Patch)))
  );
  RPC.handle('ChatRoom:Update', (_E, ID, Patch) =>
    Guard(() => ChatRoomsManager.Update(RoomID(ID), ChatRoomPatch(Patch)))
  );
  RPC.handle('ChatRoom:Delete', (_E, ID) => Guard(() => ChatRoomsManager.Delete(RoomID(ID))));

  RPC.handle('Chat:GetMessages', (_E, Type, ID) =>
    Guard(() => ChatRoomsManager.GetMessages(RoomType(Type), RoomID(ID)))
  );
  RPC.handle('Chat:Send', (_E, Type, ID, Message) =>
    Guard(() => ChatRoomsManager.Send(RoomType(Type), RoomID(ID), ChatMessage(Message)))
  );
}
