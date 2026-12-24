// The Show Settings panel: the flags, remote users, colours and chat rooms this
// show is set up with. They are part of the show file, unlike Preferences, and
// are changed in Edit mode.
import { EditChatRoom, EditFlag, EditRemoteUser, EditShowColour } from './item-editor';
import { DrawList } from './lib/draw-list';
import { WireDragReorder } from './lib/drag-reorder';
import { ColourDotHtml, EmptyListHtml, IconBadgeHtml, SideRowHtml } from './lib/side-row';
import { ConfirmationDialog } from './lib/toasts';
import { OnModeChange } from './mode';
import { OnShowData } from './show-data';
import { ChatRooms, Flags, Mode, RemoteUsers, ShowColours } from './state';
import { Failed } from './utils';

const CustomRooms = () => ChatRooms.filter((Room) => Room.RoomType === 'CUSTOM');
const Badge = (Text: string) => `<span class="badge bg-ghost-light text-light">${Text}</span>`;

function Draw(ID: string, Rows: string[], Empty: string, Force = false): void {
  DrawList(document.getElementById(ID), Rows.join('') || EmptyListHtml(Empty), Force);
}

function RenderFlags(Force = false): void {
  const Editing = Mode === 'EDIT';
  const Rows = Flags.map((Flag) =>
    SideRowHtml({
      ID: Flag.FlagID,
      Label: Flag.Label,
      Lead: IconBadgeHtml(Flag.Icon, Flag.Colour),
      Draggable: Editing,
      Opens: Editing,
    })
  );
  Draw('FLAG_LIST', Rows, 'No flags yet', Force);
}

function Render(): void {
  const Opens = Mode === 'EDIT';
  RenderFlags();
  Draw(
    'REMOTE_USER_LIST',
    RemoteUsers.map((User) =>
      SideRowHtml({
        ID: User.RemoteUserID,
        Label: User.Username,
        Lead: IconBadgeHtml(User.Icon, User.Colour),
        Meta: Badge(User.IsAdmin ? 'Admin' : 'User'),
        Opens,
      })
    ),
    'No remote users yet'
  );
  Draw(
    'SHOW_COLOUR_LIST',
    ShowColours.map((Colour) =>
      SideRowHtml({
        ID: Colour.ShowColourID,
        Label: Colour.Label,
        Lead: ColourDotHtml(Colour.Colour),
        Opens,
      })
    ),
    'No show colours yet'
  );
  Draw(
    'CUSTOM_ROOM_LIST',
    CustomRooms().map((Room) =>
      SideRowHtml({
        ID: Room.RoomID,
        Label: Room.Label,
        Lead: IconBadgeHtml(Room.Icon, Room.Colour),
        Opens,
      })
    ),
    'No chat rooms yet'
  );
}

export function InitShowSettingsPanel(): void {
  // Clicking a row opens its item. Rows are only buttons in Edit mode.
  const Opens = <T>(
    List: string,
    Items: () => readonly T[],
    ID: (Item: T) => number,
    Edit: (Item: T) => void
  ) =>
    $('#' + List).on('click', 'button.side-row-open', function () {
      const RowID = Number($(this).closest('[data-id]').attr('data-id'));
      const Item = Items().find((I) => ID(I) === RowID);
      if (Item) Edit(Item);
    });
  Opens(
    'FLAG_LIST',
    () => Flags,
    (Flag) => Flag.FlagID,
    EditFlag
  );
  Opens(
    'REMOTE_USER_LIST',
    () => RemoteUsers,
    (User) => User.RemoteUserID,
    EditRemoteUser
  );
  Opens(
    'SHOW_COLOUR_LIST',
    () => ShowColours,
    (Colour) => Colour.ShowColourID,
    EditShowColour
  );
  Opens('CUSTOM_ROOM_LIST', CustomRooms, (Room) => Room.RoomID, EditChatRoom);

  $('#FLAG_NEW').on('click', () => EditFlag(null));
  $('#REMOTE_USER_NEW').on('click', () => EditRemoteUser(null));
  $('#SHOW_COLOUR_NEW').on('click', () => EditShowColour(null));
  $('#CUSTOM_ROOM_NEW').on('click', () => EditChatRoom(null));
  $('#SHOW_COLOUR_RESET').on('click', async () => {
    const Confirmed = await ConfirmationDialog(
      'Reset the show colours? The ones you added or changed are replaced with the defaults.',
      { ConfirmLabel: 'Reset Show Colours' }
    );
    if (Confirmed) Failed(await window.API.ResetShowColours());
  });

  WireDragReorder(document.getElementById('FLAG_LIST')!, {
    Item: '.side-row',
    OnReorder: async (IDs) => !Failed(await window.API.ReorderFlags(IDs)),
    Redraw: () => RenderFlags(true),
  });
  OnShowData(['Flags', 'RemoteUsers', 'ShowColours', 'ChatRooms'], Render);
  OnModeChange(() => Render());
  Render();
}
