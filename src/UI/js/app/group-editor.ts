// The group editor: a group in a flow, or in the running show. The two hold the
// same things (label, ID, time, colour, notes and flags); only where they are
// saved differs, and saving one never changes the other.
import { CreateEditor } from './lib/editor';
import { FormatNoteTime } from './lib/group-html';
import { SelectedColour, SwatchesHtml, WireSwatches } from './lib/colour-swatches';
import { ConfirmationDialog } from './lib/toasts';
import { Flags, Queue, ShowColours } from './state';
import { Failed, Safe } from './utils';
import type {
  FlowGroupView,
  GroupDetailsView,
  GroupFlagView,
  GroupNoteView,
  GroupPatchView,
  ResultTuple,
} from '@showtrak/protocol/flow';

const Editor = CreateEditor('SHOWTRAK_MODAL_GROUP_EDITOR', 'GROUP_EDITOR');

let Notes: GroupNoteView[] = [];
let GroupFlags: GroupFlagView[] = [];

function RemoveButtonHtml(Index: number, What: string): string {
  return `<button type="button" class="btn btn-sm btn-delete" data-remove="${Index}" title="Remove ${What}" aria-label="Remove ${What}"><i class="bi bi-trash-fill" aria-hidden="true"></i></button>`;
}

function RenderNotes(): void {
  $('#GROUP_EDITOR_NOTES').html(
    Notes.map(
      (Note, Index) => `<div class="flow-editor-row bg-ghost-light rounded p-2">
        <span class="flow-editor-row-text">${Safe(Note.Message)}<span class="text-muted text-sm d-block">${Safe(FormatNoteTime(Note.Timestamp))}</span></span>
        ${RemoveButtonHtml(Index, 'note')}
      </div>`
    ).join('')
  );
}

function RenderFlags(): void {
  $('#GROUP_EDITOR_FLAGS').html(
    GroupFlags.map(
      (Flag, Index) => `<div class="flow-editor-row bg-ghost-light rounded p-2">
        <i class="bi bi-${Safe(Flag.Icon)}" style="color:${Safe(Flag.Colour)}" aria-hidden="true"></i>
        <span class="flow-editor-row-text">${Safe(Flag.Label)}${Flag.Comment ? `<span class="text-muted text-sm d-block">${Safe(Flag.Comment)}</span>` : ''}</span>
        ${RemoveButtonHtml(Index, 'flag')}
      </div>`
    ).join('')
  );
  $('#GROUP_EDITOR_FLAG_SELECT').html(
    Flags.map((Flag) => `<option value="${Flag.FlagID}">${Safe(Flag.Label)}</option>`).join('')
  );
  // A show with no flags has nothing to choose from (they are made in Show Settings).
  $('#GROUP_EDITOR_FLAG_ADD_ROW').toggleClass('d-none', !Flags.length);
  $('#GROUP_EDITOR_NO_FLAGS').toggleClass('d-none', Flags.length > 0 || GroupFlags.length > 0);
}

function AddNote(): void {
  const Message = String($('#GROUP_EDITOR_NOTE').val() ?? '').trim();
  if (!Message) return;
  Notes.push({ Message, Timestamp: Date.now(), AuthorID: 0 });
  $('#GROUP_EDITOR_NOTE').val('');
  RenderNotes();
}

function AddFlag(): void {
  const Flag = Flags.find((F) => F.FlagID === Number($('#GROUP_EDITOR_FLAG_SELECT').val()));
  if (!Flag) return;
  GroupFlags.push({
    DefinitionID: Flag.FlagID,
    Label: Flag.Label,
    Icon: Flag.Icon,
    Colour: Flag.Colour,
    Comment: String($('#GROUP_EDITOR_FLAG_COMMENT').val() ?? '').trim() || null,
    Timestamp: Date.now(),
    AuthorID: 0,
  });
  $('#GROUP_EDITOR_FLAG_COMMENT').val('');
  RenderFlags();
}

function ReadFields(): GroupPatchView {
  // A note typed but not added yet is meant to be there.
  AddNote();
  return {
    Label: String($('#GROUP_EDITOR_LABEL').val() ?? ''),
    GroupID: String($('#GROUP_EDITOR_ID').val() ?? '').trim(),
    Time: String($('#GROUP_EDITOR_TIME').val() ?? '').trim() || null,
    Colour: SelectedColour(document.getElementById('GROUP_EDITOR_COLOURS')),
    Notes,
    Flags: GroupFlags,
  };
}

function Open(
  Group: GroupDetailsView | null,
  Save: (Patch: GroupPatchView) => Promise<ResultTuple<unknown>>,
  Delete?: { Question: string; Run: () => Promise<ResultTuple<true>> }
): void {
  Notes = (Group?.Notes ?? []).map((Note) => ({ ...Note }));
  GroupFlags = (Group?.Flags ?? []).map((Flag) => ({ ...Flag }));
  $('#GROUP_EDITOR_LABEL').val(Group?.Label ?? '');
  $('#GROUP_EDITOR_ID').val(Group?.GroupID ?? '');
  $('#GROUP_EDITOR_TIME').val(Group?.Time ?? '');
  $('#GROUP_EDITOR_COLOURS').html(SwatchesHtml(ShowColours, Group?.Colour ?? null, true));
  $('#GROUP_EDITOR_NOTE, #GROUP_EDITOR_FLAG_COMMENT').val('');
  RenderNotes();
  RenderFlags();
  Editor.Open({
    Title: Group ? 'Edit Group' : 'New Group',
    Save: async () => !Failed(await Save(ReadFields())),
    ...(Delete
      ? {
          Delete: async () => {
            const Confirmed = await ConfirmationDialog(Delete.Question, {
              ConfirmLabel: 'Delete Group',
            });
            return !!Confirmed && !Failed(await Delete.Run());
          },
        }
      : {}),
  });
}

export function AddQueueGroup(): void {
  Open(null, (Patch) => window.API.AddQueueGroup(Patch));
}

export function EditQueueGroup(InstanceID: number): void {
  const Group = Queue.find((G) => G.InstanceID === InstanceID);
  if (!Group) return;
  Open(Group, (Patch) => window.API.UpdateQueueGroup(InstanceID, Patch), {
    Question: `Delete "${Group.Label}" from the running show? The flow it came from is not changed.`,
    Run: () => window.API.DeleteQueueGroup(InstanceID),
  });
}

export function AddFlowGroup(FlowID: number): void {
  Open(null, (Patch) => window.API.CreateFlowGroup(FlowID, Patch));
}

export function EditFlowGroup(Group: FlowGroupView): void {
  Open(Group, (Patch) => window.API.UpdateFlowGroup(Group.RowID, Patch), {
    Question: `Delete "${Group.Label}" from this flow? This cannot be undone.`,
    Run: () => window.API.DeleteFlowGroup(Group.RowID),
  });
}

export const DiscardGroupEditor = (): void => Editor.Discard();

export function InitGroupEditor(): void {
  Editor.Init();
  WireSwatches(document.getElementById('GROUP_EDITOR_COLOURS')!);
  const RemoveFrom = (List: string, Remove: (Index: number) => void) =>
    $(List).on('click', '[data-remove]', function (this: HTMLElement) {
      Remove(Number(this.getAttribute('data-remove')));
    });
  RemoveFrom('#GROUP_EDITOR_NOTES', (Index) => {
    Notes.splice(Index, 1);
    RenderNotes();
  });
  RemoveFrom('#GROUP_EDITOR_FLAGS', (Index) => {
    GroupFlags.splice(Index, 1);
    RenderFlags();
  });
  $('#GROUP_EDITOR_NOTE_ADD').on('click', () => AddNote());
  $('#GROUP_EDITOR_FLAG_ADD').on('click', () => AddFlag());
  // Enter in these two adds the note or the flag rather than saving the group.
  const EnterAdds = (Field: string, Add: () => void) =>
    $(Field).on('keydown', (Event) => {
      if (Event.key !== 'Enter') return;
      Event.preventDefault();
      Add();
    });
  EnterAdds('#GROUP_EDITOR_NOTE', AddNote);
  EnterAdds('#GROUP_EDITOR_FLAG_COMMENT', AddFlag);
}
