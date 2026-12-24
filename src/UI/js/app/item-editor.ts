// One editor for the small things a show is set up with: a flow's name, a flag,
// a remote user, a show colour, a custom chat room. They differ only in which
// fields they have, so the modal holds every field and shows the ones the kind
// being edited uses (its elements say which in data-field).
import {
  DEFAULT_CHAT_ROOM_COLOUR,
  DEFAULT_CHAT_ROOM_ICON,
  DEFAULT_FLAG_COLOUR,
  DEFAULT_FLAG_ICON,
  DEFAULT_REMOTE_USER_COLOUR,
  DEFAULT_REMOTE_USER_ICON,
} from '../../../common/show';
import { NewItemColour, SelectedColour, SwatchesHtml, WireSwatches } from './lib/colour-swatches';
import { OpenIconPicker } from './icon-picker';
import { CreateEditor } from './lib/editor';
import { ConfirmationDialog } from './lib/toasts';
import { ShowColours } from './state';
import { Failed, Safe } from './utils';
import type {
  ChatRoomView,
  FlagView,
  FlowView,
  RemoteUserView,
  ResultTuple,
  ShowColourView,
} from '@showtrak/protocol/flow';

const Editor = CreateEditor('SHOWTRAK_MODAL_ITEM_EDITOR', 'ITEM_EDITOR');

type Field = 'swatches' | 'hex' | 'pin' | 'admin';

/** Everything the modal can hold. Each kind reads the ones it has. */
interface Values {
  Label: string;
  Colour: string;
  Icon: string;
  Pin: string;
  IsAdmin: boolean;
}

interface Session {
  Title: string;
  /** What its name is called: "Username", for a user. */
  NameLabel: string;
  Fields: readonly Field[];
  Values: Partial<Values>;
  Save: (Values: Values) => Promise<ResultTuple<unknown>>;
  Delete?: { Question: string; ConfirmLabel: string; Run: () => Promise<ResultTuple<true>> };
}

let Icon = '';

function RenderIcon(): void {
  $('#ITEM_EDITOR_ICON').html(`<i class="bi bi-${Safe(Icon)}" aria-hidden="true"></i>`);
}

const FieldText = (ID: string) => String($('#' + ID).val() ?? '').trim();

function ReadFields(Fields: readonly Field[]): Values {
  const Hex = FieldText('ITEM_EDITOR_HEX');
  return {
    Label: FieldText('ITEM_EDITOR_LABEL'),
    Colour: Fields.includes('hex')
      ? Hex
      : (SelectedColour(document.getElementById('ITEM_EDITOR_COLOURS')) ?? ''),
    Icon,
    Pin: FieldText('ITEM_EDITOR_PIN'),
    IsAdmin: $('#ITEM_EDITOR_ADMIN').is(':checked'),
  };
}

function Open(Session: Session): void {
  const { Values } = Session;
  Icon = Values.Icon ?? '';
  RenderIcon();
  $('#ITEM_EDITOR [data-field]').each(function () {
    const Used = Session.Fields.includes(this.getAttribute('data-field') as Field);
    this.classList.toggle('d-none', !Used);
  });
  $('#ITEM_EDITOR_LABEL')
    .val(Values.Label ?? '')
    .attr('placeholder', Session.NameLabel);
  $('label[for="ITEM_EDITOR_LABEL"]').text(Session.NameLabel);
  $('#ITEM_EDITOR_COLOURS').html(SwatchesHtml(ShowColours, Values.Colour ?? null));
  $('#ITEM_EDITOR_HEX').val(Values.Colour ?? '');
  $('#ITEM_EDITOR_HEX_PICKER').val((Values.Colour ?? '#FFFFFF').toLowerCase());
  $('#ITEM_EDITOR_PIN').val(Values.Pin ?? '');
  $('#ITEM_EDITOR_ADMIN').prop('checked', Values.IsAdmin ?? false);
  const Delete = Session.Delete;
  Editor.Open({
    Title: Session.Title,
    Save: async () => !Failed(await Session.Save(ReadFields(Session.Fields))),
    ...(Delete
      ? {
          Delete: async () => {
            const Confirmed = await ConfirmationDialog(Delete.Question, {
              ConfirmLabel: Delete.ConfirmLabel,
            });
            return !!Confirmed && !Failed(await Delete.Run());
          },
        }
      : {}),
  });
}

export function EditFlow(Flow: FlowView | null, OnCreated?: (Flow: FlowView) => void): void {
  Open({
    Title: Flow ? 'Edit Flow' : 'New Flow',
    NameLabel: 'Flow Name',
    Fields: [],
    Values: { Label: Flow?.Label },
    Save: async ({ Label }) => {
      if (Flow) return window.API.UpdateFlow(Flow.FlowID, { Label });
      const Result = await window.API.CreateFlow({ Label });
      if (Result[1]) OnCreated?.(Result[1]);
      return Result;
    },
    ...(Flow && {
      Delete: {
        Question: `Delete "${Flow.Label}" and its groups? Groups already in the running show stay there. This cannot be undone.`,
        ConfirmLabel: 'Delete Flow',
        Run: () => window.API.DeleteFlow(Flow.FlowID),
      },
    }),
  });
}

export function EditFlag(Flag: FlagView | null): void {
  Open({
    Title: Flag ? 'Edit Flag' : 'New Flag',
    NameLabel: 'Label',
    Fields: ['swatches'],
    Values: Flag ?? {
      Colour: NewItemColour(ShowColours, DEFAULT_FLAG_COLOUR),
      Icon: DEFAULT_FLAG_ICON,
    },
    Save: ({ Label, Colour, Icon }) =>
      Flag
        ? window.API.UpdateFlag(Flag.FlagID, { Label, Colour, Icon })
        : window.API.CreateFlag({ Label, Colour, Icon }),
    ...(Flag && {
      Delete: {
        Question: `Delete the flag "${Flag.Label}"? Groups that already have it keep it.`,
        ConfirmLabel: 'Delete Flag',
        Run: () => window.API.DeleteFlag(Flag.FlagID),
      },
    }),
  });
}

export function EditRemoteUser(User: RemoteUserView | null): void {
  Open({
    Title: User ? 'Edit Remote User' : 'New Remote User',
    NameLabel: 'Username',
    Fields: ['swatches', 'pin', 'admin'],
    Values: User
      ? { ...User, Label: User.Username }
      : {
          Colour: NewItemColour(ShowColours, DEFAULT_REMOTE_USER_COLOUR),
          Icon: DEFAULT_REMOTE_USER_ICON,
        },
    Save: ({ Label, ...Rest }) =>
      User
        ? window.API.UpdateRemoteUser(User.RemoteUserID, { Username: Label, ...Rest })
        : window.API.CreateRemoteUser({ Username: Label, ...Rest }),
    ...(User && {
      Delete: {
        Question: `Delete the remote user "${User.Username}"? This cannot be undone.`,
        ConfirmLabel: 'Delete Remote User',
        Run: () => window.API.DeleteRemoteUser(User.RemoteUserID),
      },
    }),
  });
}

export function EditShowColour(Colour: ShowColourView | null): void {
  Open({
    Title: Colour ? 'Edit Show Colour' : 'New Show Colour',
    NameLabel: 'Label',
    Fields: ['hex'],
    Values: Colour ?? { Colour: '#FFFFFF' },
    Save: ({ Label, Colour: Hex }) =>
      Colour
        ? window.API.UpdateShowColour(Colour.ShowColourID, { Label, Colour: Hex })
        : window.API.CreateShowColour({ Label, Colour: Hex }),
    ...(Colour && {
      Delete: {
        Question: `Delete the show colour "${Colour.Label}"? Anything already in that colour keeps it.`,
        ConfirmLabel: 'Delete Show Colour',
        Run: () => window.API.DeleteShowColour(Colour.ShowColourID),
      },
    }),
  });
}

/** A custom chat room. A scene's room is part of the scene, in the scene editor. */
export function EditChatRoom(Room: ChatRoomView | null): void {
  Open({
    Title: Room ? 'Edit Chat Room' : 'New Chat Room',
    NameLabel: 'Label',
    Fields: ['swatches'],
    Values: Room ?? {
      Colour: NewItemColour(ShowColours, DEFAULT_CHAT_ROOM_COLOUR),
      Icon: DEFAULT_CHAT_ROOM_ICON,
    },
    Save: ({ Label, Colour, Icon }) =>
      Room
        ? window.API.UpdateChatRoom(Room.RoomID, { Label, Colour, Icon })
        : window.API.CreateChatRoom({ Label, Colour, Icon }),
    ...(Room && {
      Delete: {
        Question: `Delete the chat room "${Room.Label}" and its messages? This cannot be undone.`,
        ConfirmLabel: 'Delete Chat Room',
        Run: () => window.API.DeleteChatRoom(Room.RoomID),
      },
    }),
  });
}

export const DiscardItemEditor = (): void => Editor.Discard();

export function InitItemEditor(): void {
  Editor.Init();
  WireSwatches(document.getElementById('ITEM_EDITOR_COLOURS')!);
  $('#ITEM_EDITOR_ICON').on('click', async () => {
    const Chosen = await OpenIconPicker(Icon);
    if (Chosen) Icon = Chosen;
    RenderIcon();
  });
  // The colour field and the system's colour picker show the same colour.
  $('#ITEM_EDITOR_HEX_PICKER').on('input', function () {
    $('#ITEM_EDITOR_HEX').val(String($(this).val() ?? '').toUpperCase());
  });
  $('#ITEM_EDITOR_HEX').on('input', () => {
    const Hex = FieldText('ITEM_EDITOR_HEX').replace(/^#?/, '#');
    if (/^#[0-9a-f]{6}$/i.test(Hex)) $('#ITEM_EDITOR_HEX_PICKER').val(Hex.toLowerCase());
  });
}
