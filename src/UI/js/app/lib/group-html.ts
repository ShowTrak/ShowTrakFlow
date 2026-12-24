// How a group is drawn: the pieces the queue, a flow and the scenes share, and
// the group as it sits in a scene. Pure markup, for the tests.
import { Safe } from '@showtrak/protocol/ui/html';
import { ColourDotHtml, SideRowHtml } from './side-row';
import type { GroupDetailsView, QueueGroupView } from '@showtrak/protocol/flow';

/** When a note was written, in the reader's own format ("24 Dec, 19:30"). */
export function FormatNoteTime(Timestamp: number): string {
  const When = new Date(Timestamp);
  if (Number.isNaN(When.getTime())) return '';
  return When.toLocaleString([], {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** A group's flags as icons in their own colours; what each means is its tooltip. */
export function FlagIconsHtml(Group: Pick<GroupDetailsView, 'Flags'>): string {
  if (!Group.Flags.length) return '';
  const Icons = Group.Flags.map((Flag) => {
    const Text = Flag.Comment ? `${Flag.Label}: ${Flag.Comment}` : Flag.Label;
    return `<i class="bi bi-${Safe(Flag.Icon)}" style="color:${Safe(Flag.Colour)}" role="img" title="${Safe(Text)}" aria-label="${Safe(Text)}"></i>`;
  }).join('');
  return `<span class="flow-group-flags">${Icons}</span>`;
}

export const CountNotes = (Count: number): string => `${Count} note${Count === 1 ? '' : 's'}`;

/** A group as a row of the queue, or of a flow. */
export function GroupRowHtml(
  Group: GroupDetailsView,
  ID: number,
  Options: { Draggable: boolean; Opens: boolean; Actions?: string }
): string {
  return SideRowHtml({
    ID,
    Label: Group.Label,
    Lead:
      ColourDotHtml(Group.Colour) +
      (Group.Time ? `<span class="flow-group-time">${Safe(Group.Time)}</span>` : ''),
    Meta:
      FlagIconsHtml(Group) +
      (Group.Notes.length
        ? `<span class="flow-group-note-count text-muted text-sm" title="${CountNotes(Group.Notes.length)}"><i class="bi bi-chat-left-text-fill" aria-hidden="true"></i> ${Group.Notes.length}</span>`
        : ''),
    ...Options,
  });
}

export interface SceneGroupOptions {
  /** Edit mode: it can be dragged to another scene. */
  Draggable: boolean;
  /** It has notes nobody has opened yet. */
  Unread: boolean;
  /** Its notes are open. */
  NotesOpen: boolean;
}

/** A group in a scene (or finished): colour, time, label, flags, notes, edit. */
export function SceneGroupHtml(Group: QueueGroupView, Options: SceneGroupOptions): string {
  const Notes = Group.Notes.length
    ? `<button type="button" class="flow-icon-btn flow-group-notes-btn${Options.Unread ? ' has-unread' : ''}" title="${CountNotes(Group.Notes.length)}" aria-label="${CountNotes(Group.Notes.length)}" aria-expanded="${Options.NotesOpen}"><i class="bi bi-chat-left-text-fill" aria-hidden="true"></i>${Group.Notes.length}</button>`
    : '';
  const NotesPanel =
    Options.NotesOpen && Group.Notes.length
      ? `<div class="flow-group-notes d-grid gap-2">${Group.Notes.map(
          (Note) =>
            `<div class="flow-group-note">${Safe(Note.Message)}<div class="text-muted text-sm">${Safe(FormatNoteTime(Note.Timestamp))}</div></div>`
        ).join('')}</div>`
      : '';
  return `<div class="flow-group" data-id="${Group.InstanceID}" draggable="${Options.Draggable}"${Group.Colour ? ` style="--group-colour:${Safe(Group.Colour)}"` : ''}>
    <span class="flow-group-time">${Group.Time ? Safe(Group.Time) : '--:--'}</span>
    <span class="flow-group-label text-truncate" title="${Safe(Group.Label)}">${Safe(Group.Label)}</span>
    ${FlagIconsHtml(Group)}
    ${Notes}
    <button type="button" class="flow-icon-btn flow-group-edit" title="Edit group" aria-label="Edit ${Safe(Group.Label)}"><i class="bi bi-pencil-fill" aria-hidden="true"></i></button>
    ${NotesPanel}
  </div>`;
}

/** The queue at a glance, for the bottom bar. */
export function SummariseQueue(Queue: readonly Pick<QueueGroupView, 'Location'>[]): string {
  if (!Queue.length) return 'No groups loaded';
  const Count = (Location: QueueGroupView['Location']) =>
    Queue.filter((Group) => Group.Location === Location).length;
  const Done = Count('DONE');
  const InScenes = Count('SCENE');
  return [
    `${Count('QUEUE')} in the queue`,
    `${InScenes} in scenes`,
    ...(Done ? [`${Done} completed`] : []),
  ].join(' · ');
}
