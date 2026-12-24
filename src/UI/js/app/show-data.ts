// The show as the main process sends it: every push is put in the state here,
// once, and the parts of the page that show it are told after that. A module
// asks to be told with OnShowData rather than subscribing to the push itself, so
// none can ever draw from the state as it was before.
import {
  setChatRooms,
  setFlags,
  setFlows,
  setQueue,
  setRemoteUsers,
  setScenes,
  setShowColours,
} from './state';
import { HandleNonFatalError } from './utils';

export type ShowDataPart =
  'Flows' | 'Queue' | 'Scenes' | 'Flags' | 'RemoteUsers' | 'ShowColours' | 'ChatRooms';

const Listeners = new Map<ShowDataPart, Set<() => void>>();

/** Run Listener after any of these parts of the show changes. */
export function OnShowData(Parts: readonly ShowDataPart[], Listener: () => void): void {
  for (const Part of Parts) {
    const Existing = Listeners.get(Part);
    if (Existing) Existing.add(Listener);
    else Listeners.set(Part, new Set([Listener]));
  }
}

function Changed(Part: ShowDataPart): void {
  for (const Listener of Listeners.get(Part) ?? []) {
    try {
      Listener();
    } catch (Err) {
      HandleNonFatalError(`ShowData:${Part}`, Err);
    }
  }
}

export function InitShowData(): void {
  const Receive =
    <T>(Part: ShowDataPart, Store: (Value: T) => void) =>
    (Value: T) => {
      Store(Value);
      Changed(Part);
    };
  window.API.OnFlows(Receive('Flows', setFlows));
  window.API.OnQueue(Receive('Queue', setQueue));
  window.API.OnScenes(Receive('Scenes', setScenes));
  window.API.OnFlags(Receive('Flags', setFlags));
  window.API.OnRemoteUsers(Receive('RemoteUsers', setRemoteUsers));
  window.API.OnShowColours(Receive('ShowColours', setShowColours));
  window.API.OnChatRooms(Receive('ChatRooms', setChatRooms));
}
