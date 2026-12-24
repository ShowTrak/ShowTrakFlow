// The Chat panel: the rooms (the show's own first, then the scenes'), and the
// messages of the one that is open. A push only says that a room has changed;
// the open room's messages are fetched again when it does.
import { ChatMessagesHtml } from './lib/chat-html';
import { DrawList } from './lib/draw-list';
import { EmptyListHtml, IconBadgeHtml, SideRowHtml } from './lib/side-row';
import { OnShowData } from './show-data';
import { ShowPanel } from './side-panels';
import { ChatRooms } from './state';
import { Failed } from './utils';
import type { ChatRoomRef } from '@showtrak/protocol/flow';

let Open: ChatRoomRef | null = null;
// Which fetch is the latest: an answer that arrives after a newer one was asked
// for is about another room, or out of date.
let Fetch = 0;

const SameRoom = (A: ChatRoomRef | null, B: ChatRoomRef | null): boolean =>
  !!A && !!B && A.RoomType === B.RoomType && A.RoomID === B.RoomID;
const OpenedRoom = () => ChatRooms.find((Room) => SameRoom(Room, Open));

function Render(): void {
  const Room = OpenedRoom();
  if (!Room) Open = null;
  $('#CHAT_ROOMS_VIEW').toggleClass('d-none', !!Room);
  $('#CHAT_ROOM_VIEW').toggleClass('d-none', !Room);
  $('#CHAT_ROOM_TITLE')
    .text(Room?.Label ?? '')
    .attr('title', Room?.Label ?? '');
  // A row's ID is its place in the list: a custom room and a scene can share one.
  DrawList(
    document.getElementById('CHAT_ROOM_LIST'),
    ChatRooms.map((R, Index) =>
      SideRowHtml({
        ID: Index,
        Label: R.Label,
        Lead: IconBadgeHtml(R.Icon, R.Colour),
        Meta: `<span class="badge bg-ghost-light text-light">${R.RoomType === 'SCENE' ? 'Scene' : 'Custom'}</span>`,
        Opens: true,
      })
    ).join('') || EmptyListHtml('No chat rooms yet')
  );
}

async function LoadMessages(): Promise<void> {
  const Room = Open;
  const ThisFetch = ++Fetch;
  if (!Room) return;
  const Result = await window.API.GetChatMessages(Room.RoomType, Room.RoomID);
  if (ThisFetch !== Fetch || Failed(Result)) return;
  const List = document.getElementById('CHAT_MESSAGES')!;
  // Follow new messages, unless the operator has scrolled back to read older ones.
  const AtEnd = List.scrollHeight - List.scrollTop - List.clientHeight < 40;
  if (DrawList(List, ChatMessagesHtml(Result[1] ?? [])) && AtEnd) {
    List.scrollTop = List.scrollHeight;
  }
}

/** Show a room, opening the panel if it is closed. */
export function OpenChatRoom(Room: ChatRoomRef): void {
  Open = { RoomType: Room.RoomType, RoomID: Room.RoomID };
  $('#CHAT_INPUT').val('');
  DrawList(document.getElementById('CHAT_MESSAGES'), '', true);
  ShowPanel('chat');
  Render();
  void LoadMessages();
  $('#CHAT_INPUT').trigger('focus');
}

/** Back to the rooms. */
export function CloseChatRoom(): void {
  Open = null;
  Fetch++;
  Render();
}

async function Send(): Promise<void> {
  const Room = Open;
  const Message = String($('#CHAT_INPUT').val() ?? '').trim();
  if (!Room || !Message) return;
  // Cleared at once, so a second Enter cannot send it twice; put back if it did
  // not go and nothing else has been typed.
  $('#CHAT_INPUT').val('');
  if (Failed(await window.API.SendChatMessage(Room.RoomType, Room.RoomID, Message))) {
    if (SameRoom(Room, Open) && !$('#CHAT_INPUT').val()) $('#CHAT_INPUT').val(Message);
  }
}

export function InitChatPanel(): void {
  $('#CHAT_ROOM_LIST').on('click', '.side-row-open', function () {
    const Room = ChatRooms[Number($(this).closest('[data-id]').attr('data-id'))];
    if (Room) OpenChatRoom(Room);
  });
  $('#CHAT_BACK').on('click', () => CloseChatRoom());
  $('#CHAT_COMPOSE').on('submit', (Event) => {
    Event.preventDefault();
    void Send();
  });
  window.API.OnChatMessagesChanged((Room) => {
    if (SameRoom(Room, Open)) void LoadMessages();
  });
  OnShowData(['ChatRooms'], Render);
  Render();
}
