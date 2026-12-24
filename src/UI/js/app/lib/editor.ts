// The plumbing of an editor modal: its title bar, and its Save, Cancel and
// Delete buttons. The modal's own module fills in the fields and says what
// saving and deleting do. Nothing is saved until Save (or Enter in a field), and
// closing it any other way leaves everything as it was.
//
// The elements are named after the editor: PREFIX_HEADER, PREFIX_SAVE,
// PREFIX_CANCEL and PREFIX_DELETE (whose row is hidden for a new item).
import { buildModalHeader, type ModalHeaderHandle } from '@showtrak/protocol/ui/modal-header';
import { closeModal, openModal } from './modal';
import { HandleNonFatalError } from '../utils';

export interface EditorSession {
  Title: string;
  /** Save what is in the fields. Resolves false to stay open (it says why itself). */
  Save: () => Promise<boolean>;
  /** Ask, then delete. Resolves false when it was not deleted. Left out for a new item. */
  Delete?: () => Promise<boolean>;
}

export interface Editor {
  Init(): void;
  Open(Session: EditorSession): void;
  /** Close it and forget what it was editing: another show has been opened. */
  Discard(): void;
}

export function CreateEditor(ModalID: string, Prefix: string): Editor {
  let Current: EditorSession | null = null;
  let Header: ModalHeaderHandle | null = null;
  let Busy = false;

  const Buttons = () => $(`#${Prefix}_SAVE, #${Prefix}_DELETE`);

  async function Run(What: 'Save' | 'Delete'): Promise<void> {
    const Session = Current;
    const Action = Session?.[What];
    // A second click, or Enter held down, while the first is on its way.
    if (!Action || Busy) return;
    Busy = true;
    Buttons().prop('disabled', true);
    try {
      if ((await Action()) && Current === Session) {
        Current = null;
        closeModal(ModalID);
      }
    } catch (Err) {
      HandleNonFatalError(`Editor:${Prefix}:${What}`, Err);
    } finally {
      Busy = false;
      Buttons().prop('disabled', false);
    }
  }

  return {
    Init() {
      Header = buildModalHeader({ title: '', onClose: () => closeModal(ModalID) });
      $(`#${Prefix}_HEADER`).empty().append(Header.$el);
      $(`#${Prefix}_SAVE`).on('click', () => void Run('Save'));
      $(`#${Prefix}_DELETE`).on('click', () => void Run('Delete'));
      $(`#${Prefix}_CANCEL`).on('click', () => closeModal(ModalID));
      // Enter saves, except in a field that does something else with it.
      $('#' + ModalID).on('keydown', 'input', function (this: HTMLInputElement, Event) {
        if (Event.key !== 'Enter' || Event.isDefaultPrevented()) return;
        if (['checkbox', 'color'].includes(this.type)) return;
        Event.preventDefault();
        void Run('Save');
      });
      $('#' + ModalID).on('shown.bs.modal', () => {
        $(`#${ModalID} [data-autofocus]`).trigger('focus');
      });
    },
    Open(Session) {
      Current = Session;
      Header?.setTitle(Session.Title);
      $(`#${Prefix}_DELETE`).closest('.st-action-row').toggleClass('d-none', !Session.Delete);
      openModal(ModalID);
    },
    Discard() {
      Current = null;
      closeModal(ModalID);
    },
  };
}
