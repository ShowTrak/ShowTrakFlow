// The scene editor: name, length and the milestones along it, colour and icon,
// chat room, and how many groups fit.
import {
  DEFAULT_SCENE_COLOUR,
  DEFAULT_SCENE_ICON,
  FormatDuration,
  ParseDuration,
} from '../../../common/show';
import {
  ColourOptionsHtml,
  NewItemColour,
  SelectedColour,
  SwatchesHtml,
  WireSwatches,
} from './lib/colour-swatches';
import { OpenIconPicker } from './icon-picker';
import { CreateEditor } from './lib/editor';
import { ConfirmationDialog } from './lib/toasts';
import { ShowColours } from './state';
import { Failed, Safe } from './utils';
import type { MilestoneView, ScenePatchView, SceneView } from '@showtrak/protocol/flow';

const Editor = CreateEditor('SHOWTRAK_MODAL_SCENE_EDITOR', 'SCENE_EDITOR');

let Icon = DEFAULT_SCENE_ICON;

function RenderIcon(): void {
  $('#SCENE_EDITOR_ICON').html(`<i class="bi bi-${Safe(Icon)}" aria-hidden="true"></i>`);
}

function MilestoneHtml(Milestone: MilestoneView | null): string {
  const Colour = Milestone?.Colour ?? ShowColours[0]?.Colour ?? DEFAULT_SCENE_COLOUR;
  return `<div class="flow-milestone-row bg-ghost-light rounded p-2">
    <input type="text" class="form-control form-control-sm border-0" data-field="time" value="${Milestone ? FormatDuration(Milestone.Offset) : ''}" placeholder="m:ss" aria-label="Milestone time" maxlength="9" autocomplete="off" />
    <input type="text" class="form-control form-control-sm border-0" data-field="label" value="${Safe(Milestone?.Label ?? '')}" placeholder="Label" aria-label="Milestone label" maxlength="120" autocomplete="off" />
    <select class="form-select form-select-sm border-0" data-field="colour" aria-label="Milestone colour">${ColourOptionsHtml(ShowColours, Colour)}</select>
    <button type="button" class="btn btn-sm btn-delete" data-remove title="Remove milestone" aria-label="Remove milestone"><i class="bi bi-trash-fill" aria-hidden="true"></i></button>
  </div>`;
}

/** The milestones as entered, or what is wrong with them. */
function ReadMilestones(): MilestoneView[] | string {
  const Milestones: MilestoneView[] = [];
  for (const Row of $('#SCENE_EDITOR_MILESTONES .flow-milestone-row').toArray()) {
    const Field = (Name: string) =>
      String($(Row).find(`[data-field="${Name}"]`).val() ?? '').trim();
    const Offset = ParseDuration(Field('time'));
    // A row left empty was never meant to be one.
    if (Offset === null && !Field('label')) continue;
    if (typeof Offset !== 'number') return 'Each milestone needs a time, in m:ss or seconds';
    Milestones.push({ Label: Field('label'), Offset, Colour: Field('colour') });
  }
  return Milestones.sort((A, B) => A.Offset - B.Offset);
}

/** The scene as entered, or null after saying what is wrong with it. */
function ReadFields(): ScenePatchView | null {
  const Duration = ParseDuration(String($('#SCENE_EDITOR_DURATION').val() ?? ''));
  if (Duration === undefined) {
    Failed('Duration must be in m:ss or seconds');
    return null;
  }
  const Milestones = ReadMilestones();
  if (typeof Milestones === 'string') {
    Failed(Milestones);
    return null;
  }
  const MaxGroups = String($('#SCENE_EDITOR_MAX_GROUPS').val() ?? '').trim();
  return {
    Label: String($('#SCENE_EDITOR_LABEL').val() ?? ''),
    Duration,
    Milestones,
    MaxGroups: MaxGroups ? Number(MaxGroups) : null,
    HasChatRoom: $('#SCENE_EDITOR_CHAT_ROOM').is(':checked'),
    Colour: SelectedColour(document.getElementById('SCENE_EDITOR_COLOURS')) ?? DEFAULT_SCENE_COLOUR,
    Icon,
  };
}

export function OpenSceneEditor(Scene: SceneView | null = null): void {
  Icon = Scene?.Icon ?? DEFAULT_SCENE_ICON;
  RenderIcon();
  $('#SCENE_EDITOR_LABEL').val(Scene?.Label ?? '');
  $('#SCENE_EDITOR_DURATION').val(FormatDuration(Scene?.Duration));
  $('#SCENE_EDITOR_MAX_GROUPS').val(Scene?.MaxGroups ?? '');
  $('#SCENE_EDITOR_CHAT_ROOM').prop('checked', Scene?.HasChatRoom ?? false);
  $('#SCENE_EDITOR_COLOURS').html(
    SwatchesHtml(ShowColours, Scene?.Colour ?? NewItemColour(ShowColours, DEFAULT_SCENE_COLOUR))
  );
  $('#SCENE_EDITOR_MILESTONES').html((Scene?.Milestones ?? []).map(MilestoneHtml).join(''));
  Editor.Open({
    Title: Scene ? 'Edit Scene' : 'New Scene',
    Save: async () => {
      const Patch = ReadFields();
      if (!Patch) return false;
      return !Failed(
        Scene
          ? await window.API.UpdateScene(Scene.SceneID, Patch)
          : await window.API.CreateScene(Patch)
      );
    },
    ...(Scene
      ? {
          Delete: async () => {
            const Confirmed = await ConfirmationDialog(
              `Delete "${Scene.Label}"? Its groups go back to the queue, and its chat messages are deleted. This cannot be undone.`,
              { ConfirmLabel: 'Delete Scene' }
            );
            return !!Confirmed && !Failed(await window.API.DeleteScene(Scene.SceneID));
          },
        }
      : {}),
  });
}

export const DiscardSceneEditor = (): void => Editor.Discard();

export function InitSceneEditor(): void {
  Editor.Init();
  WireSwatches(document.getElementById('SCENE_EDITOR_COLOURS')!);
  $('#SCENE_EDITOR_ICON').on('click', async () => {
    const Chosen = await OpenIconPicker(Icon);
    if (Chosen) Icon = Chosen;
    RenderIcon();
  });
  $('#SCENE_EDITOR_MILESTONE_ADD').on('click', () => {
    $('#SCENE_EDITOR_MILESTONES').append(MilestoneHtml(null));
    $('#SCENE_EDITOR_MILESTONES [data-field="time"]').last().trigger('focus');
  });
  $('#SCENE_EDITOR_MILESTONES').on('click', '[data-remove]', function () {
    $(this).closest('.flow-milestone-row').remove();
  });
}
