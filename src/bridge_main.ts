// Preload bridge for the main window: exposes `window.API`.
//
// This is a SANDBOXED preload script. Its `require` can only resolve Electron
// built-ins, not local files, so the channel allowlists are inlined here rather
// than imported from src/common/api.ts. Drift is a COMPILE error: the imports
// below are type-only (erased from the emitted JS), and each list is checked
// against @showtrak/protocol/flow's channel unions in both directions, as
// src/common/api.ts checks its own. invoke() and subscribe() are typed by the
// protocol's InvokeMap and PushMap, so each window.API method must take and
// answer what its channel does.
import { contextBridge, ipcRenderer } from 'electron';
import type {
  AssertTrue,
  ChannelListCheck,
  FlowAPI,
  InvokeChannel,
  InvokeMap,
  PushChannel,
  PushMap,
  Unsubscribe,
} from '@showtrak/protocol/flow';

const INVOKE_CHANNEL_LIST = [
  'Config:Get',
  'Loaded',
  'Settings:Get',
  'Settings:Set',
  'Mode:Get',
  'Mode:Set',
  'Flows:List',
  'Flow:Create',
  'Flow:Update',
  'Flow:Delete',
  'Flows:Reorder',
  'FlowGroups:List',
  'FlowGroup:Create',
  'FlowGroup:Update',
  'FlowGroup:Delete',
  'FlowGroups:Reorder',
  'Queue:List',
  'Queue:LoadFlow',
  'Queue:LoadNext',
  'Queue:Add',
  'Queue:Update',
  'Queue:Move',
  'Queue:Delete',
  'Queue:Reorder',
  'Queue:Reset',
  'Scenes:List',
  'Scene:Create',
  'Scene:Update',
  'Scene:Duplicate',
  'Scene:Delete',
  'Scenes:Reorder',
  'Scene:StartTimer',
  'Flags:List',
  'Flag:Create',
  'Flag:Update',
  'Flag:Delete',
  'Flags:Reorder',
  'RemoteUsers:List',
  'RemoteUser:Create',
  'RemoteUser:Update',
  'RemoteUser:Delete',
  'ShowColours:List',
  'ShowColour:Create',
  'ShowColour:Update',
  'ShowColour:Delete',
  'ShowColours:Reset',
  'ChatRooms:List',
  'ChatRoom:Create',
  'ChatRoom:Update',
  'ChatRoom:Delete',
  'Chat:GetMessages',
  'Chat:Send',
  'Alerts:GetTriggers',
  'Alerts:GetActionTypes',
  'Alerts:List',
  'Alert:Create',
  'Alert:Update',
  'Alert:Delete',
  'Alerts:GetActionsEnabled',
  'Alerts:SetActionsEnabled',
  'Show:GetCurrentFile',
  'Show:New',
  'Show:Open',
  'Show:Save',
  'Show:SaveAs',
  'Show:CheckUpgrade',
  'Show:ResolveUpgrade',
  'Show:HasUnsavedData',
  'Show:EnsureFileExists',
  'Show:TakeOpenRequest',
  'Show:OpenRequested',
  'App:OpenBackupsFolder',
  'Services:GetStatus',
  'OSC:GetRoutes',
  'App:OpenLogsFolder',
  'App:OpenExternal',
  'App:GetDependencies',
  'App:GetLicense',
  'AppUpdate:Check',
  'AppUpdate:Install',
  'Shutdown',
] as const;
type _InvokeChannelsMatch = AssertTrue<ChannelListCheck<InvokeChannel, typeof INVOKE_CHANNEL_LIST>>;
const INVOKE_CHANNELS = new Set<string>(INVOKE_CHANNEL_LIST);

const PUSH_CHANNEL_LIST = [
  'Settings:Updated',
  'Mode:Updated',
  'Flows:Updated',
  'FlowGroups:Updated',
  'Queue:Updated',
  'Scenes:Updated',
  'Flags:Updated',
  'RemoteUsers:Updated',
  'ShowColours:Updated',
  'ChatRooms:Updated',
  'Chat:MessagesChanged',
  'Alerts:RulesUpdated',
  'Alerts:ActionsEnabledUpdated',
  'Alert:Triggered',
  'Alert:Show',
  'Alert:PlaySound',
  'ShowFile:Updated',
  'ShowFile:OpenRequested',
  'Services:Status',
  'WebUI:ClientCount',
  'AppUpdate:Status',
  'Notify',
  'AppMenuAction',
  'ShutdownRequested',
  'MainWindowFullscreenChanged',
] as const;
type _PushChannelsMatch = AssertTrue<ChannelListCheck<PushChannel, typeof PUSH_CHANNEL_LIST>>;
const PUSH_CHANNELS = new Set<string>(PUSH_CHANNEL_LIST);

function invoke<C extends InvokeChannel>(
  Channel: C,
  ...Args: InvokeMap[C]['Args']
): Promise<InvokeMap[C]['Result']> {
  if (!INVOKE_CHANNELS.has(Channel)) throw new Error(`Blocked invoke channel: ${Channel}`);
  // Electron leaves the reply untyped; what each channel answers is the
  // contract's (InvokeMap), which the main process's handlers are typed by too.
  return ipcRenderer.invoke(Channel, ...Args) as Promise<InvokeMap[C]['Result']>;
}

// Subscribe to a push channel; returns the unsubscribe function. The Electron
// event object is never handed to the page.
function subscribe<C extends PushChannel>(
  Channel: C,
  Callback: (...Args: PushMap[C]) => void
): Unsubscribe {
  if (!PUSH_CHANNELS.has(Channel)) throw new Error(`Blocked push channel: ${Channel}`);
  if (typeof Callback !== 'function')
    throw new TypeError(`Callback for ${Channel} must be a function`);
  const Handler = (_Event: unknown, ...Payload: unknown[]) => Callback(...(Payload as PushMap[C]));
  ipcRenderer.on(Channel, Handler);
  return () => ipcRenderer.removeListener(Channel, Handler);
}

const API: FlowAPI = {
  GetConfig: () => invoke('Config:Get'),
  Loaded: () => invoke('Loaded'),

  GetSettings: () => invoke('Settings:Get'),
  SetSetting: (Key, Value) => invoke('Settings:Set', Key, Value),
  OnSettings: (Callback) => subscribe('Settings:Updated', Callback),

  GetMode: () => invoke('Mode:Get'),
  SetMode: (Mode) => invoke('Mode:Set', Mode),
  OnMode: (Callback) => subscribe('Mode:Updated', Callback),

  ListFlows: () => invoke('Flows:List'),
  CreateFlow: (Patch) => invoke('Flow:Create', Patch),
  UpdateFlow: (FlowID, Patch) => invoke('Flow:Update', FlowID, Patch),
  DeleteFlow: (FlowID) => invoke('Flow:Delete', FlowID),
  ReorderFlows: (FlowIDs) => invoke('Flows:Reorder', FlowIDs),
  OnFlows: (Callback) => subscribe('Flows:Updated', Callback),

  ListFlowGroups: (FlowID) => invoke('FlowGroups:List', FlowID),
  CreateFlowGroup: (FlowID, Patch) => invoke('FlowGroup:Create', FlowID, Patch),
  UpdateFlowGroup: (RowID, Patch) => invoke('FlowGroup:Update', RowID, Patch),
  DeleteFlowGroup: (RowID) => invoke('FlowGroup:Delete', RowID),
  ReorderFlowGroups: (FlowID, RowIDs) => invoke('FlowGroups:Reorder', FlowID, RowIDs),
  OnFlowGroups: (Callback) => subscribe('FlowGroups:Updated', Callback),

  ListQueue: () => invoke('Queue:List'),
  LoadFlow: (FlowID) => invoke('Queue:LoadFlow', FlowID),
  LoadNextGroup: () => invoke('Queue:LoadNext'),
  AddQueueGroup: (Patch) => invoke('Queue:Add', Patch),
  UpdateQueueGroup: (InstanceID, Patch) => invoke('Queue:Update', InstanceID, Patch),
  MoveQueueGroup: (InstanceID, To) => invoke('Queue:Move', InstanceID, To),
  DeleteQueueGroup: (InstanceID) => invoke('Queue:Delete', InstanceID),
  ReorderQueue: (InstanceIDs) => invoke('Queue:Reorder', InstanceIDs),
  ResetQueue: () => invoke('Queue:Reset'),
  OnQueue: (Callback) => subscribe('Queue:Updated', Callback),

  ListScenes: () => invoke('Scenes:List'),
  CreateScene: (Patch) => invoke('Scene:Create', Patch),
  UpdateScene: (SceneID, Patch) => invoke('Scene:Update', SceneID, Patch),
  DuplicateScene: (SceneID) => invoke('Scene:Duplicate', SceneID),
  DeleteScene: (SceneID) => invoke('Scene:Delete', SceneID),
  ReorderScenes: (SceneIDs) => invoke('Scenes:Reorder', SceneIDs),
  StartSceneTimer: (SceneID) => invoke('Scene:StartTimer', SceneID),
  OnScenes: (Callback) => subscribe('Scenes:Updated', Callback),

  ListFlags: () => invoke('Flags:List'),
  CreateFlag: (Patch) => invoke('Flag:Create', Patch),
  UpdateFlag: (FlagID, Patch) => invoke('Flag:Update', FlagID, Patch),
  DeleteFlag: (FlagID) => invoke('Flag:Delete', FlagID),
  ReorderFlags: (FlagIDs) => invoke('Flags:Reorder', FlagIDs),
  OnFlags: (Callback) => subscribe('Flags:Updated', Callback),

  ListRemoteUsers: () => invoke('RemoteUsers:List'),
  CreateRemoteUser: (Patch) => invoke('RemoteUser:Create', Patch),
  UpdateRemoteUser: (RemoteUserID, Patch) => invoke('RemoteUser:Update', RemoteUserID, Patch),
  DeleteRemoteUser: (RemoteUserID) => invoke('RemoteUser:Delete', RemoteUserID),
  OnRemoteUsers: (Callback) => subscribe('RemoteUsers:Updated', Callback),

  ListShowColours: () => invoke('ShowColours:List'),
  CreateShowColour: (Patch) => invoke('ShowColour:Create', Patch),
  UpdateShowColour: (ShowColourID, Patch) => invoke('ShowColour:Update', ShowColourID, Patch),
  DeleteShowColour: (ShowColourID) => invoke('ShowColour:Delete', ShowColourID),
  ResetShowColours: () => invoke('ShowColours:Reset'),
  OnShowColours: (Callback) => subscribe('ShowColours:Updated', Callback),

  ListChatRooms: () => invoke('ChatRooms:List'),
  CreateChatRoom: (Patch) => invoke('ChatRoom:Create', Patch),
  UpdateChatRoom: (RoomID, Patch) => invoke('ChatRoom:Update', RoomID, Patch),
  DeleteChatRoom: (RoomID) => invoke('ChatRoom:Delete', RoomID),
  GetChatMessages: (RoomType, RoomID) => invoke('Chat:GetMessages', RoomType, RoomID),
  SendChatMessage: (RoomType, RoomID, Message) => invoke('Chat:Send', RoomType, RoomID, Message),
  OnChatRooms: (Callback) => subscribe('ChatRooms:Updated', Callback),
  OnChatMessagesChanged: (Callback) => subscribe('Chat:MessagesChanged', Callback),

  GetAlertTriggers: () => invoke('Alerts:GetTriggers'),
  GetAlertActionTypes: () => invoke('Alerts:GetActionTypes'),
  ListAlertRules: () => invoke('Alerts:List'),
  CreateAlertRule: (Patch) => invoke('Alert:Create', Patch),
  UpdateAlertRule: (RuleID, Patch) => invoke('Alert:Update', RuleID, Patch),
  DeleteAlertRule: (RuleID) => invoke('Alert:Delete', RuleID),
  GetAlertActionsEnabled: () => invoke('Alerts:GetActionsEnabled'),
  SetAlertActionsEnabled: (Enabled) => invoke('Alerts:SetActionsEnabled', Enabled),
  OnAlertRules: (Callback) => subscribe('Alerts:RulesUpdated', Callback),
  OnAlertActionsEnabled: (Callback) => subscribe('Alerts:ActionsEnabledUpdated', Callback),
  OnAlertTriggered: (Callback) => subscribe('Alert:Triggered', Callback),
  OnShowAlert: (Callback) => subscribe('Alert:Show', Callback),
  OnPlayAlertSound: (Callback) => subscribe('Alert:PlaySound', Callback),

  GetCurrentShowFile: () => invoke('Show:GetCurrentFile'),
  NewShow: () => invoke('Show:New'),
  OpenShow: () => invoke('Show:Open'),
  SaveShow: () => invoke('Show:Save'),
  SaveShowAs: () => invoke('Show:SaveAs'),
  CheckShowFileUpgrade: () => invoke('Show:CheckUpgrade'),
  ResolveShowFileUpgrade: (Accept) => invoke('Show:ResolveUpgrade', Accept),
  HasUnsavedShowData: () => invoke('Show:HasUnsavedData'),
  EnsureShowFileExists: () => invoke('Show:EnsureFileExists'),
  TakeShowFileRequest: () => invoke('Show:TakeOpenRequest'),
  OpenRequestedShow: () => invoke('Show:OpenRequested'),
  OpenBackupsFolder: () => invoke('App:OpenBackupsFolder'),
  OnShowFile: (Callback) => subscribe('ShowFile:Updated', Callback),
  OnShowFileRequest: (Callback) => subscribe('ShowFile:OpenRequested', Callback),

  GetServicesStatus: () => invoke('Services:GetStatus'),
  GetOscRoutes: () => invoke('OSC:GetRoutes'),
  OnServicesStatus: (Callback) => subscribe('Services:Status', Callback),
  OnWebUIClientCount: (Callback) => subscribe('WebUI:ClientCount', Callback),

  OpenLogsFolder: () => invoke('App:OpenLogsFolder'),
  OpenExternal: (Link) => invoke('App:OpenExternal', Link),
  GetDependencies: () => invoke('App:GetDependencies'),
  GetLicense: () => invoke('App:GetLicense'),

  CheckForAppUpdates: () => invoke('AppUpdate:Check'),
  InstallAppUpdate: () => invoke('AppUpdate:Install'),
  Shutdown: (Confirmed = false) => invoke('Shutdown', Confirmed),
  OnAppUpdateStatus: (Callback) => subscribe('AppUpdate:Status', Callback),
  OnNotify: (Callback) => subscribe('Notify', Callback),
  OnAppMenuAction: (Callback) => subscribe('AppMenuAction', Callback),
  OnShutdownRequested: (Callback) => subscribe('ShutdownRequested', Callback),
  OnWindowFullscreenChanged: (Callback) => subscribe('MainWindowFullscreenChanged', Callback),
};

contextBridge.exposeInMainWorld('API', API);
