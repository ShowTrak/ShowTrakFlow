// Broadcast bus -> renderer. Every main-process event the UI cares about is
// forwarded here, so the modules themselves never touch a window.
import { Manager as BroadcastManager } from '../Modules/Broadcast';
import { Manager as SettingsManager } from '../Modules/SettingsManager';
import { Manager as FlowManager } from '../Modules/FlowManager';
import { Manager as QueueManager } from '../Modules/QueueManager';
import { Manager as SceneManager } from '../Modules/SceneManager';
import { Manager as FlagManager } from '../Modules/FlagManager';
import { Manager as RemoteUsersManager } from '../Modules/RemoteUsersManager';
import { Manager as ShowColoursManager } from '../Modules/ShowColoursManager';
import { Manager as ChatRoomsManager } from '../Modules/ChatRoomsManager';
import { Manager as AlertsManager } from '../Modules/AlertsManager';
import { CreateLogger } from '../Modules/Logger';
import { PushToRenderers } from './renderer-bus';
import { ModeManager } from './mode';
import type {
  AlertRuleView,
  AlertTriggeredEvent,
  ChatRoomRef,
  FlagView,
  FlowGroupView,
  FlowView,
  QueueGroupView,
  RemoteUserView,
  SceneView,
  ShowColourView,
  ShowTrakAlert,
} from '@showtrak/protocol/flow';

const Logger = CreateLogger('Bridge');

// Notification categories, each silenced by a setting. A notification without
// a category always shows.
export const NOTIFICATION_CATEGORY_SETTINGS: Readonly<Record<string, string>> = {
  'settings-change': 'NOTIFY_SETTINGS_CHANGES',
  'osc-debug': 'NOTIFY_OSC_DEBUG',
};

export async function ShouldNotify(Category: unknown): Promise<boolean> {
  if (!Category) return true;
  const Key = NOTIFICATION_CATEGORY_SETTINGS[String(Category).toLowerCase()];
  if (!Key) return true;
  return (await SettingsManager.GetValue(Key)) !== false;
}

export async function PushSettings(): Promise<void> {
  PushToRenderers(
    'Settings:Updated',
    await SettingsManager.GetAll(),
    await SettingsManager.GetGroups()
  );
}

export async function PushFlows(): Promise<void> {
  PushToRenderers('Flows:Updated', await FlowManager.GetAll());
}

export async function PushQueue(): Promise<void> {
  PushToRenderers('Queue:Updated', await QueueManager.GetAll());
}

export async function PushScenes(): Promise<void> {
  PushToRenderers('Scenes:Updated', await SceneManager.GetAll());
}

export async function PushFlags(): Promise<void> {
  PushToRenderers('Flags:Updated', await FlagManager.GetAll());
}

export async function PushRemoteUsers(): Promise<void> {
  PushToRenderers('RemoteUsers:Updated', await RemoteUsersManager.GetAll());
}

export async function PushShowColours(): Promise<void> {
  PushToRenderers('ShowColours:Updated', await ShowColoursManager.GetAll());
}

export async function PushChatRooms(): Promise<void> {
  PushToRenderers('ChatRooms:Updated', await ChatRoomsManager.GetAll());
}

export async function PushAlertRules(): Promise<void> {
  PushToRenderers('Alerts:RulesUpdated', await AlertsManager.GetAll());
  PushToRenderers('Alerts:ActionsEnabledUpdated', AlertsManager.GetActionsEnabled());
}

/** The Play Sound action: which sound, at the volume set in Preferences. */
async function PushAlertSound(Name: string): Promise<void> {
  const Volume = Number(await SettingsManager.GetValue('ALERT_SOUND_VOLUME'));
  PushToRenderers('Alert:PlaySound', { Name, Volume: Number.isFinite(Volume) ? Volume : 100 });
}

export function PushMode(): void {
  PushToRenderers('Mode:Updated', ModeManager.Get());
}

const Guard =
  <Args extends unknown[]>(Label: string, Fn: (...Args: Args) => Promise<void> | void) =>
  (...Args: Args): void => {
    Promise.resolve()
      .then(() => Fn(...Args))
      .catch((Err) => Logger.error(`Failed to push ${Label}:`, Err));
  };

let Registered = false;

export function RegisterBroadcastBridge(): void {
  if (Registered) return;
  Registered = true;

  BroadcastManager.on('FlowsUpdated', (Flows: FlowView[]) => {
    PushToRenderers('Flows:Updated', Flows);
  });
  BroadcastManager.on('FlowGroupsUpdated', (FlowID: number, Groups: FlowGroupView[]) => {
    PushToRenderers('FlowGroups:Updated', FlowID, Groups);
  });
  BroadcastManager.on('QueueUpdated', (Queue: QueueGroupView[]) => {
    PushToRenderers('Queue:Updated', Queue);
  });
  // A scene can have a chat room, named and coloured after it.
  BroadcastManager.on('ScenesUpdated', (Scenes: SceneView[]) => {
    PushToRenderers('Scenes:Updated', Scenes);
  });
  BroadcastManager.on('ScenesUpdated', Guard('chat rooms', PushChatRooms));
  BroadcastManager.on('FlagsUpdated', (Flags: FlagView[]) => {
    PushToRenderers('Flags:Updated', Flags);
  });
  BroadcastManager.on('RemoteUsersUpdated', (Users: RemoteUserView[]) => {
    PushToRenderers('RemoteUsers:Updated', Users);
  });
  BroadcastManager.on('ShowColoursUpdated', (Colours: ShowColourView[]) => {
    PushToRenderers('ShowColours:Updated', Colours);
  });
  BroadcastManager.on('ChatRoomsUpdated', Guard('chat rooms', PushChatRooms));
  BroadcastManager.on('ChatMessagesChanged', (Room: ChatRoomRef) => {
    PushToRenderers('Chat:MessagesChanged', Room);
  });
  BroadcastManager.on('AlertRulesUpdated', (Rules: AlertRuleView[]) => {
    PushToRenderers('Alerts:RulesUpdated', Rules);
  });
  BroadcastManager.on('AlertActionsEnabledUpdated', (Enabled: boolean) => {
    PushToRenderers('Alerts:ActionsEnabledUpdated', Enabled);
  });
  BroadcastManager.on('AlertTriggered', (Event: AlertTriggeredEvent) => {
    PushToRenderers('Alert:Triggered', Event);
  });
  BroadcastManager.on('CreateShowTrakAlert', (Alert: ShowTrakAlert) => {
    PushToRenderers('Alert:Show', Alert);
  });
  BroadcastManager.on('PlaySound', Guard('an alert sound', PushAlertSound));
  BroadcastManager.on('SettingsUpdated', Guard('settings', PushSettings));
  BroadcastManager.on('ModeUpdated', Guard('mode', PushMode));
  BroadcastManager.on('WebUI:ClientCount', (Count: unknown) => {
    PushToRenderers('WebUI:ClientCount', Number(Count) || 0);
  });
  BroadcastManager.on(
    'Notify',
    (
      Message: unknown,
      Type?: unknown,
      Duration?: unknown,
      Options?: { category?: unknown } | null
    ) => {
      ShouldNotify(Options?.category)
        .then((Allowed) => {
          if (!Allowed) return;
          PushToRenderers(
            'Notify',
            String(Message ?? ''),
            String(Type || 'info'),
            // No duration (null/undefined) means the renderer's default, not 0,
            // which would make the toast stay until dismissed.
            Duration !== null && Duration !== undefined && Number.isFinite(Number(Duration))
              ? Number(Duration)
              : null
          );
        })
        .catch((Err) => Logger.error('Failed to forward a notification:', Err));
    }
  );
}
