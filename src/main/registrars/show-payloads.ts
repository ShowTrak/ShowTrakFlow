// Validation of what the renderer sends about the show: IDs, and the fields of
// each item. A patch carries only the fields to change, so only those present
// are checked and returned; anything else it holds is dropped.
import { ValidationError } from './validate';
import { DEFAULT_FLAG_COLOUR } from '../../common/show';
import { IsArray, IsRecord } from '@showtrak/protocol/common';
import type {
  AlertRuleActionView,
  AlertRulePatchView,
  ChatRoomPatchView,
  ChatRoomType,
  FlagPatchView,
  FlowPatchView,
  GroupFlagView,
  GroupNoteView,
  GroupPatchView,
  MilestoneView,
  QueueLocation,
  QueueMoveView,
  RemoteUserPatchView,
  ScenePatchView,
  ShowColourPatchView,
} from '@showtrak/protocol/flow';

const GROUP_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const HEX_PATTERN = /^#?[0-9A-Fa-f]{6}$/;
const ICON_PATTERN = /^[A-Za-z0-9-]+$/;
const PIN_PATTERN = /^\d{4}$/;
const LOCATIONS: readonly QueueLocation[] = ['QUEUE', 'SCENE', 'DONE'];
const ROOM_TYPES: readonly ChatRoomType[] = ['CUSTOM', 'SCENE'];

// Far more than any show has; a list past this is a mistake, not a show.
const MAX_ITEMS = 10_000;

type Fields = Record<string, unknown>;

function Fail(Message: string): never {
  throw new ValidationError(Message);
}

function Text(Value: unknown, Name: string, MaxLength: number, MinLength = 1): string {
  if (typeof Value !== 'string') Fail(`${Name} must be text`);
  const Trimmed = Value.trim();
  if (!Trimmed) Fail(`${Name} is required`);
  if (Trimmed.length < MinLength) Fail(`${Name} must be at least ${MinLength} characters`);
  if (Trimmed.length > MaxLength) Fail(`${Name} must be at most ${MaxLength} characters`);
  return Trimmed;
}

const IsEmpty = (Value: unknown): boolean => Value === null || Value === undefined || Value === '';

function HexColour(Value: unknown, Name: string): string {
  if (typeof Value !== 'string' || !HEX_PATTERN.test(Value.trim())) {
    Fail(`${Name} must be a 6-digit hex colour`);
  }
  return `#${Value.trim().replace(/^#/, '').toUpperCase()}`;
}

function Icon(Value: unknown, Name: string): string {
  const Found = Text(Value, Name, 64);
  if (!ICON_PATTERN.test(Found)) {
    Fail(`${Name} must be a Bootstrap icon name (letters, numbers and dashes)`);
  }
  return Found;
}

/** A finite number, or the default for anything else. */
function NumberOr(Value: unknown, Default: number): number {
  const Num = IsEmpty(Value) ? NaN : Number(Value);
  return Number.isFinite(Num) ? Num : Default;
}

function Record(Value: unknown, Name: string): Fields {
  if (!IsRecord(Value) || IsArray(Value)) Fail(`${Name} must be an object`);
  return Value;
}

function List(Value: unknown, Name: string): unknown[] {
  if (!IsArray(Value)) Fail(`${Name} must be a list`);
  if (Value.length > MAX_ITEMS) Fail(`${Name} is too long`);
  return Value;
}

/**
 * The patch a payload makes: each field checked by its own rule, and only when
 * the payload has it.
 */
function Patch<View extends object>(
  Value: unknown,
  Name: string,
  Rules: { [K in keyof View]-?: (Value: unknown) => View[K] }
): View {
  const Source = Record(Value, Name);
  const Out: Partial<View> = {};
  for (const Key of Object.keys(Rules) as (keyof View & string)[]) {
    if (Source[Key] !== undefined) Out[Key] = Rules[Key](Source[Key]);
  }
  return Out as View;
}

// ---- IDs --------------------------------------------------------------------

/** A row ID: a positive whole number. Name is what the message calls it ("Flow ID"). */
export function ItemID(Value: unknown, Name: string): number {
  if (typeof Value !== 'number' || !Number.isInteger(Value) || Value <= 0) {
    Fail(`${Name} must be a positive integer`);
  }
  return Value;
}

export function ItemIDs(Value: unknown, Name: string): number[] {
  return List(Value, Name).map((ID) => ItemID(ID, `${Name} entry`));
}

// ---- Groups -----------------------------------------------------------------

function Notes(Value: unknown): GroupNoteView[] {
  return List(Value, 'Notes').map((Entry) => {
    const Note = Record(Entry, 'Each note');
    return {
      Message: Text(Note.Message, 'Note message', 2000),
      Timestamp: NumberOr(Note.Timestamp, Date.now()),
      AuthorID: NumberOr(Note.AuthorID, 0),
    };
  });
}

function Flags(Value: unknown): GroupFlagView[] {
  return List(Value, 'Flags').map((Entry) => {
    const Flag = Record(Entry, 'Each flag');
    return {
      ...(IsEmpty(Flag.DefinitionID)
        ? {}
        : { DefinitionID: ItemID(Flag.DefinitionID, 'Flag definition ID') }),
      Label: Text(Flag.Label, 'Flag label', 80),
      Icon: Icon(Flag.Icon, 'Flag icon'),
      Colour: IsEmpty(Flag.Colour) ? DEFAULT_FLAG_COLOUR : HexColour(Flag.Colour, 'Flag colour'),
      Comment: IsEmpty(Flag.Comment) ? null : Text(Flag.Comment, 'Flag comment', 2000),
      Timestamp: NumberOr(Flag.Timestamp, Date.now()),
      AuthorID: NumberOr(Flag.AuthorID, 0),
    };
  });
}

export function GroupPatch(Value: unknown): GroupPatchView {
  const { GroupID, ...Rest } = Patch<GroupPatchView>(Value, 'Group', {
    // Left out when empty: a new group is then given the next free ID, and an
    // existing one keeps its own.
    GroupID(ID) {
      if (IsEmpty(ID)) return undefined;
      const Trimmed = Text(ID, 'Group ID', 64);
      if (!GROUP_ID_PATTERN.test(Trimmed)) {
        Fail('Group ID can only have letters, numbers, dashes and underscores');
      }
      return Trimmed;
    },
    Label: (Label) => Text(Label, 'Group label', 200),
    Time(Time) {
      if (IsEmpty(Time)) return null;
      if (typeof Time !== 'string' || !TIME_PATTERN.test(Time.trim())) {
        Fail('Group time must be in HH:MM format');
      }
      return Time.trim();
    },
    Colour: (Colour) => (IsEmpty(Colour) ? null : HexColour(Colour, 'Group colour')),
    Notes: (Value) => (Value === null ? [] : Notes(Value)),
    Flags: (Value) => (Value === null ? [] : Flags(Value)),
  });
  return GroupID === undefined ? Rest : { GroupID, ...Rest };
}

export function QueueMove(Value: unknown): QueueMoveView {
  const To = Record(Value, 'Move');
  const Location = LOCATIONS.find((L) => L === To.Location);
  if (!Location) Fail('Location must be QUEUE, SCENE or DONE');
  const Move: QueueMoveView = { Location };
  if (Location === 'SCENE') Move.SceneID = ItemID(To.SceneID, 'Scene ID');
  if (!IsEmpty(To.Index)) {
    const Index = Number(To.Index);
    if (!Number.isInteger(Index) || Index < 0) Fail('Position must be a whole number');
    Move.Index = Index;
  }
  return Move;
}

// ---- Flows and scenes -------------------------------------------------------

export function FlowPatch(Value: unknown): FlowPatchView {
  return Patch<FlowPatchView>(Value, 'Flow', {
    Label: (Label) => Text(Label, 'Flow name', 200),
  });
}

function Milestones(Value: unknown): MilestoneView[] {
  return List(Value, 'Milestones').map((Entry) => {
    const Milestone = Record(Entry, 'Each milestone');
    const Offset = IsEmpty(Milestone.Offset) ? NaN : Number(Milestone.Offset);
    if (!Number.isFinite(Offset) || Offset < 0) {
      Fail('Milestone time must be a non-negative number of seconds');
    }
    return {
      Label: IsEmpty(Milestone.Label) ? '' : Text(Milestone.Label, 'Milestone label', 120),
      Offset: Math.round(Offset),
      Colour: HexColour(Milestone.Colour, 'Milestone colour'),
    };
  });
}

export function ScenePatch(Value: unknown): ScenePatchView {
  return Patch<ScenePatchView>(Value, 'Scene', {
    Label: (Label) => Text(Label, 'Scene label', 200),
    Duration(Duration) {
      if (IsEmpty(Duration)) return null;
      const Seconds = Number(Duration);
      if (!Number.isFinite(Seconds) || Seconds < 0) {
        Fail('Scene duration must be a non-negative number of seconds');
      }
      return Math.round(Seconds);
    },
    Milestones: (Value) => (Value === null ? [] : Milestones(Value)),
    HasChatRoom: (HasChatRoom) => !!HasChatRoom,
    MaxGroups(MaxGroups) {
      if (IsEmpty(MaxGroups)) return null;
      const Most = Number(MaxGroups);
      if (!Number.isInteger(Most) || Most <= 0) {
        Fail('Scene max groups must be a positive integer');
      }
      return Most;
    },
    Colour: (Colour) => HexColour(Colour, 'Scene colour'),
    Icon: (Name) => Icon(Name, 'Scene icon'),
  });
}

// ---- Show settings ----------------------------------------------------------

export function FlagPatch(Value: unknown): FlagPatchView {
  return Patch<FlagPatchView>(Value, 'Flag', {
    Label: (Label) => Text(Label, 'Flag label', 80),
    Icon: (Name) => Icon(Name, 'Flag icon'),
    Colour: (Colour) => HexColour(Colour, 'Flag colour'),
  });
}

export function RemoteUserPatch(Value: unknown): RemoteUserPatchView {
  return Patch<RemoteUserPatchView>(Value, 'Remote user', {
    Username: (Username) => Text(Username, 'Username', 80),
    Pin(Pin) {
      if (typeof Pin !== 'string' || !PIN_PATTERN.test(Pin.trim())) {
        Fail('PIN must be exactly 4 digits');
      }
      return Pin.trim();
    },
    IsAdmin: (IsAdmin) => !!IsAdmin,
    Colour: (Colour) => HexColour(Colour, 'Remote user colour'),
    Icon: (Name) => Icon(Name, 'Remote user icon'),
  });
}

export function ShowColourPatch(Value: unknown): ShowColourPatchView {
  return Patch<ShowColourPatchView>(Value, 'Show colour', {
    Label: (Label) => Text(Label, 'Show colour label', 80),
    Colour: (Colour) => HexColour(Colour, 'Show colour'),
  });
}

// ---- Chat -------------------------------------------------------------------

export function ChatRoomPatch(Value: unknown): ChatRoomPatchView {
  return Patch<ChatRoomPatchView>(Value, 'Chat room', {
    Label: (Label) => Text(Label, 'Chat room label', 120),
    Colour: (Colour) => HexColour(Colour, 'Chat room colour'),
    Icon: (Name) => Icon(Name, 'Chat room icon'),
  });
}

export function RoomType(Value: unknown): ChatRoomType {
  return (
    ROOM_TYPES.find((Type) => Type === Value) ?? Fail('Chat room type must be CUSTOM or SCENE')
  );
}

export const ChatMessage = (Value: unknown): string => Text(Value, 'Chat message', 4000);

// ---- Alert rules ------------------------------------------------------------

function AlertActions(Value: unknown): AlertRuleActionView[] {
  return List(Value, 'Actions').map((Entry) => {
    const Action = Record(Entry, 'Alert action');
    return {
      Type: Text(Action.Type, 'Action type', 64),
      Title: IsEmpty(Action.Title) ? '' : Text(Action.Title, 'Action title', 80),
      Settings: IsEmpty(Action.Settings) ? {} : Record(Action.Settings, 'Action settings'),
    };
  });
}

/** An alert rule's fields. Which triggers and actions exist is the AlertsManager's to say. */
export function AlertRulePatch(Value: unknown): AlertRulePatchView {
  return Patch<AlertRulePatchView>(Value, 'Alert rule', {
    Title: (Title) => Text(Title, 'Title', 120, 2),
    TriggerTypes: (Types) => [
      ...new Set(List(Types, 'Triggers').map((ID) => Text(ID, 'Trigger', 64))),
    ],
    TriggerConfig: (Config) => (Config === null ? {} : Record(Config, 'Trigger settings')),
    Actions: AlertActions,
    Enabled: (Enabled) => !!Enabled,
  });
}
