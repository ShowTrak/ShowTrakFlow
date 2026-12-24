// The Flows panel: the show's flows, and the groups of the one that is open.
// Flows are made and changed in Edit mode; in Show mode they can be looked
// through and loaded into the running show.
import { AddFlowGroup, EditFlowGroup } from './group-editor';
import { EditFlow } from './item-editor';
import { DrawList } from './lib/draw-list';
import { WireDragReorder } from './lib/drag-reorder';
import { GroupRowHtml } from './lib/group-html';
import { EmptyListHtml, SideRowHtml } from './lib/side-row';
import { OnModeChange } from './mode';
import { LoadFlow } from './queue-panel';
import { OnShowData } from './show-data';
import { Flows, Mode } from './state';
import { Failed, Safe } from './utils';
import type { FlowGroupView } from '@showtrak/protocol/flow';

// The flow that is open, and its groups (null until they have arrived).
let OpenID: number | null = null;
let Groups: FlowGroupView[] | null = null;

const FlowList = () => document.getElementById('FLOW_LIST');
const GroupList = () => document.getElementById('FLOW_GROUP_LIST');
const OpenedFlow = () => Flows.find((Flow) => Flow.FlowID === OpenID);
const RowID = (Element: HTMLElement): number =>
  Number(Element.closest('[data-id]')?.getAttribute('data-id'));

function RenderFlows(Force = false): void {
  const Editing = Mode === 'EDIT';
  DrawList(
    FlowList(),
    Flows.map((Flow) =>
      SideRowHtml({
        ID: Flow.FlowID,
        Label: Flow.Label,
        Draggable: Editing,
        Opens: true,
        Actions: `<button type="button" class="flow-icon-btn" data-action="load" title="Load into the queue" aria-label="Load ${Safe(Flow.Label)} into the queue"><i class="bi bi-box-arrow-in-down" aria-hidden="true"></i></button>`,
      })
    ).join('') || EmptyListHtml('No flows yet'),
    Force
  );
}

function RenderGroups(Force = false): void {
  const Editing = Mode === 'EDIT';
  DrawList(
    GroupList(),
    Groups === null
      ? ''
      : Groups.map((Group) =>
          GroupRowHtml(Group, Group.RowID, { Draggable: Editing, Opens: Editing })
        ).join('') || EmptyListHtml('No groups yet'),
    Force
  );
}

function Render(): void {
  // Deleted, here or by opening another show: back to the list.
  const Flow = OpenedFlow();
  if (!Flow) OpenID = null;
  $('#FLOWS_LIST_VIEW').toggleClass('d-none', !!Flow);
  $('#FLOWS_GROUPS_VIEW').toggleClass('d-none', !Flow);
  $('#FLOW_TITLE')
    .text(Flow?.Label ?? '')
    .attr('title', Flow?.Label ?? '');
  RenderFlows();
  RenderGroups();
}

async function OpenFlow(FlowID: number): Promise<void> {
  OpenID = FlowID;
  Groups = null;
  Render();
  const Result = await window.API.ListFlowGroups(FlowID);
  // Another flow was opened while this one was on its way.
  if (OpenID !== FlowID || Failed(Result)) return;
  Groups = Result[1] ?? [];
  RenderGroups();
}

/** Back to the list: another show was opened, and its flows can have the same IDs. */
export function CloseFlow(): void {
  OpenID = null;
  Groups = null;
  Render();
}

export function InitFlowsPanel(): void {
  $('#FLOW_NEW').on('click', () => EditFlow(null, (Flow) => void OpenFlow(Flow.FlowID)));
  $('#FLOW_BACK').on('click', () => CloseFlow());
  $('#FLOW_EDIT').on('click', () => {
    const Flow = OpenedFlow();
    if (Flow) EditFlow(Flow);
  });
  $('#FLOW_GROUP_NEW').on('click', () => {
    if (OpenID !== null) AddFlowGroup(OpenID);
  });
  $('#FLOW_LIST')
    .on('click', '.side-row-open', function (this: HTMLElement) {
      void OpenFlow(RowID(this));
    })
    .on('click', '[data-action="load"]', function (this: HTMLElement) {
      void LoadFlow(RowID(this));
    });
  $('#FLOW_GROUP_LIST').on('click', 'button.side-row-open', function (this: HTMLElement) {
    const Group = Groups?.find((G) => G.RowID === RowID(this));
    if (Group) EditFlowGroup(Group);
  });

  WireDragReorder(FlowList()!, {
    Item: '.side-row',
    OnReorder: async (IDs) => !Failed(await window.API.ReorderFlows(IDs)),
    Redraw: () => RenderFlows(true),
  });
  WireDragReorder(GroupList()!, {
    Item: '.side-row',
    OnReorder: async (IDs) =>
      OpenID !== null && !Failed(await window.API.ReorderFlowGroups(OpenID, IDs)),
    Redraw: () => RenderGroups(true),
  });

  window.API.OnFlowGroups((FlowID, Value) => {
    if (FlowID !== OpenID) return;
    Groups = Value;
    RenderGroups();
  });
  OnShowData(['Flows'], Render);
  OnModeChange(() => Render());
  Render();
}
