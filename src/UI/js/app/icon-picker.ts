// The icon picker (ShowTrak Server's): a modal with a searchable grid of every
// Bootstrap icon. Resolves with the chosen icon's name (without the "bi-"
// prefix), or null if the operator closed it without choosing.
//
// It is opened from an editor, and only one modal is shown at a time: the
// editor is hidden while the picker is up and comes back when it closes.
import { buildModalHeader } from '@showtrak/protocol/ui/modal-header';
import { closeModal, onceHidden, openModal } from './lib/modal';
import { HandleNonFatalError } from './utils';

const MODAL = 'SHOWTRAK_MODAL_ICONPICKER';

/** "bi bi-terminal", "bi-terminal" or "terminal" as "terminal"; '' when it is not a name. */
export function NormalizeIconName(Value: unknown): string {
  if (typeof Value !== 'string') return '';
  const Name = Value.trim()
    .toLowerCase()
    .replace(/^bi\s+/, '')
    .replace(/^bi-/, '');
  return /^[a-z0-9-]+$/.test(Name) ? Name : '';
}

// Every icon name, from the manifest that comes with the font. Read once.
let IconNames: string[] | null = null;

async function LoadIconNames(): Promise<string[]> {
  if (IconNames) return IconNames;
  try {
    const Response = await fetch('./vendors/bootstrap-icons/font/bootstrap-icons.json');
    if (!Response.ok) throw new Error(`HTTP ${Response.status}`);
    const Manifest: unknown = await Response.json();
    IconNames = Object.keys(Manifest || {}).sort((a, b) => a.localeCompare(b));
  } catch (Err) {
    HandleNonFatalError('IconPicker:LoadManifest', Err);
    return [];
  }
  return IconNames;
}

interface Session {
  Selected: string;
  /** The modal it was opened from, shown again when it closes. */
  ReturnTo: string | null;
  Resolve: (Icon: string | null) => void;
}
let Open: Session | null = null;

// The whole set (about 2,000) draws, but not on every keystroke.
const RENDER_LIMIT = 400;

/** The icons whose name contains what was typed. */
export function MatchIcons(Names: readonly string[], Search: string): string[] {
  const Needle = NormalizeIconName(Search) || Search.trim().toLowerCase();
  return Names.filter((Name) => Name.includes(Needle)).slice(0, RENDER_LIMIT);
}

function RenderGrid(Search: string): void {
  // Names come from the font's own manifest: letters, digits and dashes.
  const Matches = MatchIcons(IconNames ?? [], Search);
  $('#ICON_PICKER_GRID').html(
    Matches.map(
      (Name) =>
        `<button type="button" class="icon-picker-tile${Name === Open?.Selected ? ' selected' : ''}" title="${Name}" data-icon-name="${Name}"><i class="bi bi-${Name}" aria-hidden="true"></i><span class="icon-picker-tile-label">${Name}</span></button>`
    ).join('') || '<div class="text-muted text-sm p-2">No matching icons.</div>'
  );
}

// Every way out ends here, in the picker's 'hidden' event: an icon, the header
// buttons, Escape, the backdrop, or everything being closed.
let Chosen: string | null = null;
function Finish(): void {
  const Session = Open;
  if (!Session) return;
  Open = null;
  if (Session.ReturnTo) openModal(Session.ReturnTo);
  Session.Resolve(Chosen);
}

/** Close the picker without going back to the editor it came from (every modal is closing). */
export function DiscardIconPicker(): void {
  const Session = Open;
  if (!Session) return;
  Open = null;
  closeModal(MODAL);
  Session.Resolve(null);
}

export async function OpenIconPicker(CurrentIcon: unknown = null): Promise<string | null> {
  if (Open) return null;
  await LoadIconNames();
  const From = document.querySelector('.modal.show')?.id || null;
  return new Promise((resolve) => {
    Chosen = null;
    Open = { Selected: NormalizeIconName(CurrentIcon), ReturnTo: From, Resolve: resolve };
    const Show = () => {
      if (!Open) return;
      $('#ICON_PICKER_SEARCH').val('');
      RenderGrid('');
      openModal(MODAL);
    };
    if (From) {
      onceHidden(From, Show);
      closeModal(From);
    } else Show();
  });
}

export function InitIconPicker(): void {
  $('#ICON_PICKER_HEADER')
    .empty()
    .append(
      buildModalHeader({
        title: 'Choose an Icon',
        titleId: 'SHOWTRAK_MODAL_ICONPICKER_Label',
        onBack: () => closeModal(MODAL),
        onClose: () => closeModal(MODAL),
      }).$el
    );
  $('#ICON_PICKER_SEARCH').on('input', function () {
    RenderGrid(String($(this).val() ?? ''));
  });
  $('#ICON_PICKER_GRID').on('click', '.icon-picker-tile', function () {
    Chosen = $(this).attr('data-icon-name') ?? null;
    closeModal(MODAL);
  });
  $('#' + MODAL)
    .on('shown.bs.modal', () => void $('#ICON_PICKER_SEARCH').trigger('focus'))
    .on('hidden.bs.modal', () => Finish());
}
