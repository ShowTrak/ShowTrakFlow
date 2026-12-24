// The Queue panel: loading a flow into the running show, the groups still to
// come, and sending the next one into the first scene.
import { AddQueueGroup, EditQueueGroup } from './group-editor';
import { DrawList } from './lib/draw-list';
import { WireDragReorder } from './lib/drag-reorder';
import { GroupRowHtml } from './lib/group-html';
import { EmptyListHtml } from './lib/side-row';
import { ConfirmationDialog, Notify } from './lib/toasts';
import { OnModeChange } from './mode';
import { OnShowData } from './show-data';
import { Flows, Mode, Queue, Scenes } from './state';
import { Failed, Safe } from './utils';

const List = () => document.getElementById('QUEUE_LIST');

function RenderFlowChoice(): void {
  const Select = document.getElementById('QUEUE_FLOW_SELECT') as HTMLSelectElement;
  const Chosen = Select.value;
  Select.innerHTML =
    Flows.map((Flow) => `<option value="${Flow.FlowID}">${Safe(Flow.Label)}</option>`).join('') ||
    '<option value="">No flows</option>';
  if (Flows.some((Flow) => String(Flow.FlowID) === Chosen)) Select.value = Chosen;
  $('#QUEUE_FLOW_SELECT, #QUEUE_LOAD_FLOW').prop('disabled', !Flows.length);
}

function Render(Force = false): void {
  const Upcoming = Queue.filter((Group) => Group.Location === 'QUEUE');
  const Rows = Upcoming.map((Group) =>
    GroupRowHtml(Group, Group.InstanceID, {
      Draggable: true,
      Opens: true,
      Actions:
        Mode === 'SHOW' && Scenes.length
          ? `<button type="button" class="flow-icon-btn is-start" data-action="start" title="Send to the first scene" aria-label="Send ${Safe(Group.Label)} to the first scene"><i class="bi bi-play-fill" aria-hidden="true"></i></button>`
          : '',
    })
  );
  DrawList(
    List(),
    Rows.join('') || EmptyListHtml(Queue.length ? 'No more groups' : 'Load a flow to begin'),
    Force
  );
  $('#QUEUE_LOAD_NEXT').prop('disabled', !Upcoming.length || !Scenes.length);
  $('#QUEUE_RESET').prop('disabled', !Queue.length);
}

/** Put a flow's groups in the queue, asking first when that replaces a running show. */
export async function LoadFlow(FlowID: number): Promise<void> {
  const Flow = Flows.find((F) => F.FlowID === FlowID);
  if (!Flow) return;
  if (Queue.length) {
    const Confirmed = await ConfirmationDialog(
      `Load "${Flow.Label}"? It replaces the running show: the queue, and every group in a scene.`,
      { ConfirmLabel: 'Load Flow' }
    );
    if (!Confirmed) return;
  }
  if (!Failed(await window.API.LoadFlow(FlowID))) {
    void Notify(`Loaded ${Flow.Label}.`, 'success', 2000);
  }
}

async function ResetQueue(): Promise<void> {
  const Confirmed = await ConfirmationDialog(
    'Reset the running show? This clears the queue and every group in a scene. Flows are not changed.',
    { ConfirmLabel: 'Reset Show' }
  );
  if (Confirmed) Failed(await window.API.ResetQueue());
}

export function InitQueuePanel(): void {
  $('#QUEUE_LOAD_FLOW').on('click', () => void LoadFlow(Number($('#QUEUE_FLOW_SELECT').val())));
  $('#QUEUE_RESET').on('click', () => void ResetQueue());
  $('#QUEUE_ADD').on('click', () => AddQueueGroup());
  $('#QUEUE_LOAD_NEXT').on('click', async () => Failed(await window.API.LoadNextGroup()));
  $('#QUEUE_LIST')
    .on('click', '.side-row-open', function () {
      EditQueueGroup(Number($(this).closest('[data-id]').attr('data-id')));
    })
    .on('click', '[data-action="start"]', async function () {
      const First = Scenes[0];
      if (!First) return;
      Failed(
        await window.API.MoveQueueGroup(Number($(this).closest('[data-id]').attr('data-id')), {
          Location: 'SCENE',
          SceneID: First.SceneID,
        })
      );
    });
  WireDragReorder(List()!, {
    Item: '.side-row',
    OnReorder: async (IDs) => !Failed(await window.API.ReorderQueue(IDs)),
    Redraw: () => Render(true),
  });

  OnShowData(['Flows'], RenderFlowChoice);
  OnShowData(['Queue', 'Scenes'], () => Render());
  OnModeChange(() => Render());
  RenderFlowChoice();
  Render();
}
