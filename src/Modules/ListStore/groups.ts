// The columns a group has wherever it is kept: in a flow (FlowGroups) or in the
// running show (QueueGroups). Notes and Flags are JSON arrays.
import { DEFAULT_FLAG_COLOUR } from '../../common/show';
import { ColourOr, JsonObjects, TextOr, type Columns, type Row } from '.';
import type {
  GroupDetailsView,
  GroupFlagView,
  GroupNoteView,
  GroupPatchView,
} from '@showtrak/protocol/flow';

export function GroupFromRow(Row: Row): GroupDetailsView {
  return {
    GroupID: TextOr(Row.GroupID, ''),
    Label: TextOr(Row.Label, 'Group'),
    Time: TextOr(Row.Time, '') || null,
    Colour: ColourOr(Row.Colour, null),
    Notes: JsonObjects<GroupNoteView>(Row.Notes),
    Flags: JsonObjects<GroupFlagView>(Row.Flags).map((Flag) => ({
      ...Flag,
      Colour: ColourOr(Flag.Colour, DEFAULT_FLAG_COLOUR),
    })),
  };
}

/** The columns a patch sets; a field it does not have is left alone. */
export function GroupToColumns(Patch: GroupPatchView): Columns {
  const Values: Columns = {};
  for (const Field of ['GroupID', 'Label', 'Time', 'Colour'] as const) {
    if (Patch[Field] !== undefined) Values[Field] = Patch[Field];
  }
  if (Patch.Notes) Values.Notes = JSON.stringify(Patch.Notes);
  if (Patch.Flags) Values.Flags = JSON.stringify(Patch.Flags);
  return Values;
}

/** Every column of a new group, with what the patch leaves out empty. */
export function NewGroupColumns(GroupID: string, Label: string, Patch: GroupPatchView): Columns {
  return GroupToColumns({
    Time: null,
    Colour: null,
    Notes: [],
    Flags: [],
    ...Patch,
    GroupID,
    Label,
  });
}

/** The first unused group ID: the prefix and a number ("G4"). */
export function NextGroupID(Prefix: string, Groups: readonly GroupDetailsView[]): string {
  const Taken = new Set(Groups.map((Group) => Group.GroupID));
  let Next = 1;
  while (Taken.has(`${Prefix}${Next}`)) Next++;
  return `${Prefix}${Next}`;
}
