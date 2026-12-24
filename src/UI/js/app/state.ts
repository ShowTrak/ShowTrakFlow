// Renderer state shared between modules. Mutated only through the setters, so
// a module reading it always sees the latest push from the main process.
import type {
  AppConfigView,
  AppMode,
  ChatRoomView,
  FlagView,
  FlowView,
  QueueGroupView,
  RemoteUserView,
  SceneView,
  ServicesStatusView,
  SettingGroupView,
  SettingView,
  ShowColourView,
  ShowFileStateView,
} from '@showtrak/protocol/flow';
import type { AlertRuleView } from '@showtrak/protocol';

export let Config: AppConfigView | null = null;
export let Settings: SettingView[] = [];
export let SettingsGroups: SettingGroupView[] = [];
export let Mode: AppMode = 'SHOW';
export let Services: ServicesStatusView | null = null;
export let ConfirmDialogActive = false;
export let ShowFile: ShowFileStateView = { FilePath: null, Unsaved: false, Generation: 0 };

// The show: what the open show file holds, as the main process last sent it.
export let Flows: FlowView[] = [];
export let Queue: QueueGroupView[] = [];
export let Scenes: SceneView[] = [];
export let Flags: FlagView[] = [];
export let RemoteUsers: RemoteUserView[] = [];
export let ShowColours: ShowColourView[] = [];
export let ChatRooms: ChatRoomView[] = [];
export let AlertRules: AlertRuleView[] = [];
export let AlertActionsEnabled = true;

// Pending debounced settings saves, keyed by setting key.
export const SettingDebounceTimers = new Map<string, ReturnType<typeof setTimeout>>();

const List = <T>(Value: T[]): T[] => (Array.isArray(Value) ? Value : []);

export function setConfig(Value: AppConfigView | null): void {
  Config = Value;
}
export function setSettings(Value: SettingView[]): void {
  Settings = List(Value);
}
export function setSettingsGroups(Value: SettingGroupView[]): void {
  SettingsGroups = List(Value);
}
export function setMode(Value: AppMode): void {
  Mode = Value === 'EDIT' ? 'EDIT' : 'SHOW';
}
export function setServices(Value: ServicesStatusView | null): void {
  Services = Value;
}
export function setConfirmDialogActive(Value: boolean): void {
  ConfirmDialogActive = Value;
}
export function setShowFile(Value: ShowFileStateView | null): void {
  ShowFile =
    Value && typeof Value === 'object' ? Value : { FilePath: null, Unsaved: false, Generation: 0 };
}
export function setFlows(Value: FlowView[]): void {
  Flows = List(Value);
}
export function setQueue(Value: QueueGroupView[]): void {
  Queue = List(Value);
}
export function setScenes(Value: SceneView[]): void {
  Scenes = List(Value);
}
export function setFlags(Value: FlagView[]): void {
  Flags = List(Value);
}
export function setRemoteUsers(Value: RemoteUserView[]): void {
  RemoteUsers = List(Value);
}
export function setShowColours(Value: ShowColourView[]): void {
  ShowColours = List(Value);
}
export function setChatRooms(Value: ChatRoomView[]): void {
  ChatRooms = List(Value);
}
export function setAlertRules(Value: AlertRuleView[]): void {
  AlertRules = List(Value);
}
export function setAlertActionsEnabled(Value: boolean): void {
  AlertActionsEnabled = Value;
}

export function SettingValue(Key: string): SettingView['Value'] | null {
  const Setting = Settings.find((S) => S && S.Key === Key);
  return Setting ? Setting.Value : null;
}
