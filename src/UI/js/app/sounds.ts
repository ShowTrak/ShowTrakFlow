// The built-in alert sounds: played for an alert rule's Play Sound action, and
// previewed in the rule's editor. Each player is made, and its file fetched,
// the first time it is wanted.
import { SettingValue } from './state';
import { HandleNonFatalError } from './utils';

const SOURCES: Readonly<Record<string, string>> = {
  Notification: 'audio/alert_1.m4a',
  Alert: 'audio/alert_2.m4a',
  Warning: 'audio/alert_3.m4a',
};
const FALLBACK = 'Notification';

const Players = new Map<string, Howl>();

/** Play a built-in sound at Volume (0-100). A name this version lacks plays the first one. */
export function PlayAlertSound(Name: string, Volume: number): void {
  if (typeof Howl === 'undefined') return;
  const Known = Object.hasOwn(SOURCES, Name) ? Name : FALLBACK;
  try {
    let Player = Players.get(Known);
    if (!Player) {
      Player = new Howl({ src: [SOURCES[Known]!], preload: false });
      Players.set(Known, Player);
    }
    if (Player.state() === 'unloaded') Player.load();
    Player.volume(Math.min(1, Math.max(0, Volume / 100)));
    Player.play();
  } catch (Err) {
    HandleNonFatalError('Sounds:Play', Err);
  }
}

/** Play a sound as it would be for an alert, at the volume in Preferences. */
export function PreviewSound(Name: string): void {
  const Volume = Number(SettingValue('ALERT_SOUND_VOLUME') ?? 100);
  PlayAlertSound(Name, Number.isFinite(Volume) ? Volume : 100);
}

export function InitSounds(): void {
  window.API.OnPlayAlertSound(({ Name, Volume }) => PlayAlertSound(Name, Volume));
}
