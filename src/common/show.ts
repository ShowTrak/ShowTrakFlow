// What the main process and the renderer both need to know about a show: the
// defaults of a new item, scene timer maths, and how a length of time reads.
// Pure functions, so the two can never disagree about what a timer shows.

export const DEFAULT_SCENE_COLOUR = '#1E88E5';
export const DEFAULT_SCENE_ICON = 'chat-left-text-fill';
export const DEFAULT_FLAG_COLOUR = '#F4C453';
export const DEFAULT_FLAG_ICON = 'flag';
export const DEFAULT_REMOTE_USER_COLOUR = '#5B8DEF';
export const DEFAULT_REMOTE_USER_ICON = 'person-fill';
export const DEFAULT_CHAT_ROOM_COLOUR = '#1E88E5';
export const DEFAULT_CHAT_ROOM_ICON = 'chat-square-text';

/** The palette a new show starts with, and what Reset Defaults puts back. */
export const DEFAULT_SHOW_COLOURS: ReadonlyArray<{ Label: string; Colour: string }> = [
  { Label: 'Red', Colour: '#E53935' },
  { Label: 'Orange', Colour: '#FB8C00' },
  { Label: 'Yellow', Colour: '#FDD835' },
  { Label: 'Green', Colour: '#43A047' },
  { Label: 'Blue', Colour: '#1E88E5' },
  { Label: 'Indigo', Colour: '#3949AB' },
  { Label: 'Violet', Colour: '#8E24AA' },
];

export interface SceneTimerState {
  Running: boolean;
  /** Whole seconds left, rounded up, so it reads 0:00 only once the time is up. */
  RemainingSeconds: number;
  /** 0-100. */
  Progress: number;
}

/**
 * Where a scene's timer is after ElapsedMs. A scene with no length has no
 * timer (null); one that has not been started (ElapsedMs null) shows its full
 * length.
 */
export function ComputeSceneTimer(
  Duration: number | null,
  ElapsedMs: number | null
): SceneTimerState | null {
  if (Duration === null || !(Duration > 0)) return null;
  if (ElapsedMs === null) return { Running: false, RemainingSeconds: Duration, Progress: 0 };
  const Elapsed = Math.max(0, ElapsedMs) / 1000;
  return {
    Running: Elapsed < Duration,
    RemainingSeconds: Math.max(0, Math.ceil(Duration - Elapsed)),
    Progress: Math.min(100, (Elapsed / Duration) * 100),
  };
}

/** Seconds as m:ss, or h:mm:ss from an hour up. */
export function FormatDuration(Seconds: number | null | undefined): string {
  if (Seconds === null || Seconds === undefined || !Number.isFinite(Seconds)) return '';
  const Total = Math.max(0, Math.round(Seconds));
  const Hours = Math.floor(Total / 3600);
  const Minutes = Math.floor((Total % 3600) / 60);
  const Pad = (N: number) => String(N).padStart(2, '0');
  return Hours > 0
    ? `${Hours}:${Pad(Minutes)}:${Pad(Total % 60)}`
    : `${Minutes}:${Pad(Total % 60)}`;
}

/**
 * A length of time as typed: "m:ss", "h:mm:ss" or plain seconds. Empty is null
 * (no length); anything else that is not a time is undefined.
 */
export function ParseDuration(Value: string): number | null | undefined {
  const Text = Value.trim();
  if (!Text) return null;
  if (/^\d{1,7}$/.test(Text)) return Number(Text);
  const Match = /^(?:(\d{1,3}):)?(\d{1,4}):([0-5]?\d)$/.exec(Text);
  if (!Match) return undefined;
  const [, Hours, Minutes, Seconds] = Match;
  if (Hours !== undefined && Number(Minutes) > 59) return undefined;
  return Number(Hours ?? 0) * 3600 + Number(Minutes) * 60 + Number(Seconds);
}
