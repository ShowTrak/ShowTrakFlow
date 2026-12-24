// The repaint loop for running scene timers. It sleeps until a scene would next
// show something different (see NextScenePaint), then paints in the next
// animation frame, so DOM writes land with the frame that draws them and cost
// one style and layout pass. Nothing runs between those points, and nothing at
// all while the page is hidden.
export interface PaintLoop {
  /** Re-plan the next paint from the timers as they are now. */
  Schedule(): void;
  /** Drop any planned paint. */
  Cancel(): void;
}

export function CreatePaintLoop(Options: {
  /** Ms until the next paint is due, or null when nothing ticks. */
  Delay: () => number | null;
  /** Repaint whatever ticks. */
  Paint: () => void;
}): PaintLoop {
  let Timer: ReturnType<typeof setTimeout> | null = null;
  let Frame: number | null = null;

  function Cancel(): void {
    if (Timer !== null) clearTimeout(Timer);
    if (Frame !== null) cancelAnimationFrame(Frame);
    Timer = null;
    Frame = null;
  }

  function Schedule(): void {
    Cancel();
    if (document.hidden) return;
    const Delay = Options.Delay();
    if (Delay === null) return;
    Timer = setTimeout(() => {
      Timer = null;
      Frame = requestAnimationFrame(() => {
        Frame = null;
        Options.Paint();
        Schedule();
      });
    }, Delay);
  }

  return { Schedule, Cancel };
}
