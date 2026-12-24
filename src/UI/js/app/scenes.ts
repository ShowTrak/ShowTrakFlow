// The main area: a card per scene, top to bottom, with the groups in it and its
// timer, and under them the groups that are finished. In Edit mode scenes are
// reordered by their grip, and groups are dragged within a scene and between
// scenes. The cards are drawn from the scenes and the queue as last pushed;
// running timers are painted between pushes by the paint loop.
import { OpenChatRoom } from './chat-panel';
import { DrawList } from './lib/draw-list';
import { ItemAfterPointer, WireDragReorder } from './lib/drag-reorder';
import { SceneGroupHtml, SummariseQueue } from './lib/group-html';
import { CreatePaintLoop } from './lib/paint-loop';
import { NextScenePaint, SceneCardHtml, SceneProgress, type AnchoredScene } from './lib/scene-card';
import { EditQueueGroup } from './group-editor';
import { OnModeChange } from './mode';
import { OpenSceneEditor } from './scene-editor';
import { OnShowData } from './show-data';
import { Mode, Queue, Scenes } from './state';
import { Failed } from './utils';
import type { QueueGroupView } from '@showtrak/protocol/flow';

// When the scenes on screen arrived: their timers are counted on from there.
let ReceivedAt = Date.now();
const Anchored = (): AnchoredScene[] => Scenes.map((Scene) => ({ Scene, ReceivedAt }));

// How many of a group's notes have been looked at, and the group whose notes
// are open. Neither is part of the show: they are this window's.
const SeenNotes = new Map<number, number>();
let NotesOpen: number | null = null;

const SceneList = () => document.getElementById('SCENE_LIST');

function GroupHtml(Group: QueueGroupView): string {
  return SceneGroupHtml(Group, {
    Draggable: Mode === 'EDIT' && Group.Location === 'SCENE',
    Unread: Group.Notes.length > (SeenNotes.get(Group.InstanceID) ?? 0),
    NotesOpen: Group.InstanceID === NotesOpen,
  });
}

function Render(Force = false): void {
  const Editing = Mode === 'EDIT';
  const Cards = Scenes.map((Scene) =>
    SceneCardHtml(
      Scene,
      Queue.filter((G) => G.Location === 'SCENE' && G.SceneID === Scene.SceneID)
        .map(GroupHtml)
        .join(''),
      { Editing }
    )
  ).join('');
  DrawList(SceneList(), Cards, Force);
  const Done = Queue.filter((Group) => Group.Location === 'DONE');
  DrawList(document.getElementById('COMPLETED_GROUPS'), Done.map(GroupHtml).join(''));
  $('#COMPLETED').toggleClass('d-none', !Done.length);
  $('#EMPTY_STATE').toggleClass('d-none', Scenes.length > 0);
  $('#BOTTOM_BAR_STATUS').text(SummariseQueue(Queue));
  Paint();
  Timers.Schedule();
}

function Paint(): void {
  const Now = Date.now();
  for (const Entry of Anchored()) {
    const State = SceneProgress(Entry, Now);
    const Timer = SceneList()?.querySelector(
      `.flow-scene[data-id="${Entry.Scene.SceneID}"] .flow-scene-timer`
    );
    if (!State || !Timer) continue;
    Timer.classList.toggle('is-ended', State.Ended);
    const Track = Timer.querySelector<HTMLElement>('.flow-scene-track')!;
    Track.setAttribute('aria-valuenow', String(Math.round(State.Scale * 100)));
    Track.querySelector<HTMLElement>('.flow-scene-fill')!.style.transform =
      `scaleX(${State.Scale.toFixed(4)})`;
    const Readout = Timer.querySelector('.flow-scene-remaining')!;
    if (Readout.textContent !== State.Remaining) Readout.textContent = State.Remaining;
  }
}

const Timers = CreatePaintLoop({
  Delay: () => NextScenePaint(Anchored(), Date.now()),
  Paint,
});

const FindScene = (ID: number) => Scenes.find((Scene) => Scene.SceneID === ID);
const ClosestID = (Element: Element, Selector: string): number =>
  Number(Element.closest(Selector)?.getAttribute('data-id'));

/** Another show was opened: its groups have the same IDs, but not the same notes. */
export function ForgetSeenNotes(): void {
  SeenNotes.clear();
  NotesOpen = null;
}

// --- Dragging a group between scenes -----------------------------------------
// Within its own scene the group moves as it is dragged; over another scene that
// scene is marked, and the group is only put there when it is dropped (moving it
// on the way past would keep changing the height of the cards under the pointer).

function WireGroupDrag(List: HTMLElement): void {
  let Dragging: HTMLElement | null = null;
  let Dropped = false;
  const Zone = (Event: DragEvent) =>
    (Event.target as Element).closest?.<HTMLElement>('.flow-scene-groups') ?? null;
  const Others = (Groups: Element) =>
    Array.from(Groups.querySelectorAll('.flow-group')).filter((Group) => Group !== Dragging);
  const Mark = (Target: Element | null) => {
    for (const Marked of Array.from(List.querySelectorAll('.is-drop-target'))) {
      if (Marked !== Target) Marked.classList.remove('is-drop-target');
    }
    Target?.classList.add('is-drop-target');
  };

  List.addEventListener('dragstart', (Event) => {
    const Group = Event.target instanceof HTMLElement ? Event.target : null;
    if (!Group?.matches('.flow-group')) return;
    Dragging = Group;
    Dropped = false;
    Group.classList.add('dragging');
    if (Event.dataTransfer) {
      Event.dataTransfer.effectAllowed = 'move';
      Event.dataTransfer.setData('text/plain', Group.getAttribute('data-id') ?? '');
    }
  });
  List.addEventListener('dragover', (Event) => {
    if (!Dragging) return;
    const Target = Zone(Event);
    Mark(Target);
    if (!Target) return;
    Event.preventDefault();
    if (Target !== Dragging.parentElement) return;
    const Before = ItemAfterPointer(Others(Target), Event.clientY);
    if (Before !== Dragging.nextElementSibling) Target.insertBefore(Dragging, Before);
  });
  List.addEventListener('drop', (Event) => {
    const Target = Zone(Event);
    if (!Dragging || !Target) return;
    Event.preventDefault();
    Dropped = true;
    const Groups = Others(Target);
    const Before = ItemAfterPointer(Groups, Event.clientY);
    void window.API.MoveQueueGroup(Number(Dragging.getAttribute('data-id')), {
      Location: 'SCENE',
      SceneID: Number(Target.getAttribute('data-scene-id')),
      Index: Before ? Groups.indexOf(Before) : Groups.length,
    }).then((Result) => {
      if (Failed(Result)) Render(true);
    });
  });
  List.addEventListener('dragend', () => {
    if (!Dragging) return;
    Dragging.classList.remove('dragging');
    Dragging = null;
    Mark(null);
    if (!Dropped) Render(true);
  });
}

// --- Wiring ------------------------------------------------------------------

async function RunSceneAction(Action: string | null, SceneID: number): Promise<void> {
  const Scene = FindScene(SceneID);
  if (!Scene) return;
  if (Action === 'chat') OpenChatRoom({ RoomType: 'SCENE', RoomID: SceneID });
  if (Action === 'start') Failed(await window.API.StartSceneTimer(SceneID));
  if (Action === 'duplicate') Failed(await window.API.DuplicateScene(SceneID));
  if (Action === 'edit') OpenSceneEditor(Scene);
}

function CloseNotes(): void {
  if (NotesOpen === null) return;
  NotesOpen = null;
  Render();
}

export function InitScenes(): void {
  const List = SceneList()!;
  $(List).on('click', '.flow-scene-actions [data-action]', function (this: HTMLElement) {
    void RunSceneAction(this.getAttribute('data-action'), ClosestID(this, '.flow-scene'));
  });
  $('#SCENE_VIEW')
    .on('click', '.flow-group-edit', function (this: HTMLElement) {
      EditQueueGroup(ClosestID(this, '.flow-group'));
    })
    .on('click', '.flow-group-notes-btn', function (this: HTMLElement) {
      const ID = ClosestID(this, '.flow-group');
      SeenNotes.set(ID, Queue.find((Group) => Group.InstanceID === ID)?.Notes.length ?? 0);
      NotesOpen = NotesOpen === ID ? null : ID;
      Render();
    });
  $(document)
    .on('mousedown', (Event) => {
      if (!$(Event.target).closest('.flow-group').length) CloseNotes();
    })
    .on('keydown', (Event) => {
      if (Event.key === 'Escape') CloseNotes();
    });

  WireDragReorder(List, {
    Item: '.flow-scene',
    Handle: '.script-manager-grip',
    OnReorder: async (IDs) => !Failed(await window.API.ReorderScenes(IDs)),
    Redraw: () => Render(true),
  });
  WireGroupDrag(List);

  OnShowData(['Scenes'], () => {
    ReceivedAt = Date.now();
    Render();
  });
  OnShowData(['Queue'], () => Render());
  OnModeChange(() => Render(true));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) Paint();
    Timers.Schedule();
  });
}
