// How a scene is drawn: a long, thin card with its name and progress on the
// left, the groups in it across the other half, and its controls at the end.
// Pure markup and timer maths, for the tests; scenes.ts puts them on the page.
import { Safe } from '@showtrak/protocol/ui/html';
import { ComputeSceneTimer, FormatDuration } from '../../../../common/show';
import type { SceneView } from '@showtrak/protocol/flow';

/** A scene as pushed, and when it arrived (Date.now()). */
export interface AnchoredScene {
  Scene: SceneView;
  ReceivedAt: number;
}

/**
 * How long a scene's timer has run at `Now`, or null when it has not been
 * started. The main process times scenes by the clock of the same computer, so
 * the time since the push arrived is simply added: a computer that slept in
 * between is still right when it wakes.
 */
export function SceneElapsedMs({ Scene, ReceivedAt }: AnchoredScene, Now: number): number | null {
  return Scene.TimerElapsedMs === null
    ? null
    : Scene.TimerElapsedMs + Math.max(0, Now - ReceivedAt);
}

// A bar on a short scene moves visibly between seconds; this is as often as any
// is redrawn.
const FASTEST_PAINT_MS = 100;

/** Ms until a scene next shows something different, or null when none is running. */
export function NextScenePaint(Scenes: readonly AnchoredScene[], Now: number): number | null {
  let Next: number | null = null;
  for (const Entry of Scenes) {
    const Elapsed = SceneElapsedMs(Entry, Now);
    const Duration = Entry.Scene.Duration;
    if (Elapsed === null || !Duration || Elapsed >= Duration * 1000) continue;
    // To the next second, just past it so the readout has rolled over.
    const ToSecond = 1000 - (Elapsed % 1000) + 1;
    // The bar moves in 0.1% steps, which on a short scene come sooner.
    const Due = Math.min(ToSecond, Math.max(FASTEST_PAINT_MS, Duration));
    if (Next === null || Due < Next) Next = Due;
  }
  return Next;
}

/** What a scene's bar and readout show at `Now`, or null for a scene with no length. */
export function SceneProgress(
  Entry: AnchoredScene,
  Now: number
): { Scale: number; Remaining: string; Ended: boolean } | null {
  const Timer = ComputeSceneTimer(Entry.Scene.Duration, SceneElapsedMs(Entry, Now));
  if (!Timer) return null;
  return {
    Scale: Timer.Progress / 100,
    Remaining: FormatDuration(Timer.RemainingSeconds),
    Ended: Timer.Progress >= 100,
  };
}

function MilestonesHtml(Scene: SceneView): { Markers: string; Chips: string } {
  const Duration = Scene.Duration ?? 0;
  if (!(Duration > 0) || !Scene.Milestones.length) return { Markers: '', Chips: '' };
  const Markers = Scene.Milestones.map((Milestone) => {
    const Left = Math.max(0, Math.min(100, (Milestone.Offset / Duration) * 100));
    const Text = [Milestone.Label, FormatDuration(Milestone.Offset)].filter(Boolean).join(' · ');
    return `<span class="flow-milestone" style="left:${Left}%;background:${Safe(Milestone.Colour)}" title="${Safe(Text)}"></span>`;
  }).join('');
  const Chips = `<div class="flow-milestone-chips">${Scene.Milestones.map(
    (Milestone) =>
      `<span class="flow-milestone-chip"><span class="flow-colour-dot" style="background:${Safe(Milestone.Colour)}"></span>${Safe(Milestone.Label || FormatDuration(Milestone.Offset))}</span>`
  ).join('')}</div>`;
  return { Markers, Chips };
}

function TimerHtml(Scene: SceneView): string {
  if (!Scene.Duration) return '';
  const { Markers, Chips } = MilestonesHtml(Scene);
  return `<div class="flow-scene-timer">
    <div class="flow-scene-track" role="progressbar" aria-label="${Safe(Scene.Label)} progress" aria-valuemin="0" aria-valuemax="100">
      <div class="flow-scene-fill"></div>${Markers}
    </div>
    <span class="flow-scene-remaining">${FormatDuration(Scene.Duration)}</span>
    ${Chips}
  </div>`;
}

/** The card. Groups is the markup of the groups in it (SceneGroupHtml). */
export function SceneCardHtml(
  Scene: SceneView,
  Groups: string,
  Options: { Editing: boolean }
): string {
  const Button = (Action: string, Icon: string, Title: string, Class = '') =>
    `<button type="button" class="flow-icon-btn${Class}" data-action="${Action}" title="${Title}" aria-label="${Title}: ${Safe(Scene.Label)}"><i class="bi bi-${Icon}" aria-hidden="true"></i></button>`;
  return `<div class="flow-scene rounded bg-ghost p-2" data-id="${Scene.SceneID}" draggable="${Options.Editing}">
    <div class="flow-scene-head">
      ${Options.Editing ? '<span class="script-manager-grip" title="Drag to reorder"><i class="bi bi-grip-vertical" aria-hidden="true"></i></span>' : ''}
      <span class="script-manager-item-icon" style="--script-accent:${Safe(Scene.Colour)}"><i class="bi bi-${Safe(Scene.Icon)}" aria-hidden="true"></i></span>
      <div class="flow-scene-main">
        <span class="flow-scene-label text-truncate" title="${Safe(Scene.Label)}">${Safe(Scene.Label)}</span>
        ${TimerHtml(Scene)}
      </div>
    </div>
    <div class="flow-scene-groups" data-scene-id="${Scene.SceneID}">${
      Groups || '<div class="flow-scene-empty text-muted text-sm">No Group</div>'
    }</div>
    <div class="flow-scene-actions">
      ${Scene.HasChatRoom ? Button('chat', 'chat-left-text-fill', 'Open chat') : ''}
      ${Scene.Duration ? Button('start', 'play-fill', 'Start the timer', ' is-start') : ''}
      ${
        Options.Editing
          ? Button('duplicate', 'copy', 'Duplicate scene') +
            Button('edit', 'pencil-fill', 'Edit scene')
          : ''
      }
    </div>
  </div>`;
}
