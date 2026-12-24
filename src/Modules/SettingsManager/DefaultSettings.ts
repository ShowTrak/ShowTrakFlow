// Every setting ShowTrak Flow has, with its default. The shapes and field
// meanings match ShowTrak Server's DefaultSettings (Type, Options, Min/Max, Unit,
// ShowWhen, OnUpdateEvent), and so does the Preferences modal that renders them.
//
// Machine settings (Scope: 'INSTALL') are stored with this installation, not in
// the show file, so opening someone else's show never changes how this machine
// updates, starts or closes, or how it is reached on the network: the OSC and
// Web UI ports and bind addresses belong to this machine's network, and
// the Web UI passcode must not be switched off (or carried to another
// computer) by a show file. Everything else travels with the show file.
//
// Keys kept from 0.1 keep their stored values.
import type {
  SettingDefinition as ProtocolSettingDefinition,
  SettingGroupView,
  SettingType,
  SettingValue,
} from '@showtrak/protocol/flow';
import { DEFAULT_OSC_PORT, DEFAULT_WEBUI_PORT } from '../Config/constants';
import { ValidateBindAddress, ValidatePasscode, ValidatePort } from './validators';

// A validator returns null when the value is acceptable, or the message to show.
export type SettingValidator = (
  Value: SettingValue,
  Current: SettingValue
) => Promise<string | null> | string | null;

/**
 * One entry of the settings table: the definition the ShowTrak desktop
 * apps share (@showtrak/protocol), over the setting types Flow uses, plus what
 * only Flow's main process reads. A Scope of 'INSTALL' keeps the value
 * with this installation (install-settings.ts) instead of in the open show
 * file.
 */
export interface SettingDefinition extends ProtocolSettingDefinition<SettingType> {
  /**
   * Edited with an explicit Save button rather than applied as typed: used for
   * network settings, where every intermediate keystroke would rebind a socket.
   * Sent to the renderer as SettingView.RequiresSave.
   */
  RequiresSave?: boolean;
  Validate?: SettingValidator;
}

export const DefaultSettings: SettingDefinition[] = [
  {
    Group: 'Machine',
    Key: 'SYSTEM_AUTO_MAXIMIZE_ON_BOOT',
    Title: 'Auto Maximise Window on Boot',
    Description: 'Open ShowTrak Flow maximised. Takes effect the next time it starts.',
    Type: 'BOOLEAN',
    DefaultValue: false,
    Scope: 'INSTALL',
  },
  {
    Group: 'Machine',
    Key: 'SYSTEM_CONFIRM_SHUTDOWN_ON_ALT_F4',
    Title: 'Stop Accidental Shutdowns',
    Description: 'Ask for confirmation before quitting ShowTrak Flow.',
    Type: 'BOOLEAN',
    DefaultValue: true,
    Scope: 'INSTALL',
  },
  {
    Group: 'Machine',
    Key: 'SYSTEM_AUTO_UPDATE_ENABLED',
    Title: 'Automatic Updates',
    Description:
      'Download new releases in the background. They install the next time ShowTrak Flow restarts.',
    Type: 'BOOLEAN',
    DefaultValue: false,
    OnUpdateEvent: 'AutoUpdateSettingsChanged',
    Scope: 'INSTALL',
  },
  {
    Group: 'Machine',
    Key: 'SYSTEM_UPDATE_CHANNEL',
    Title: 'Update Channel',
    Description:
      'Beta also offers pre-releases, always moving to the newest release of any kind. Switching back to Stable keeps the installed version until a newer stable release is out.',
    Type: 'OPTION',
    DefaultValue: 'Stable',
    Options: ['Stable', 'Beta'],
    OnUpdateEvent: 'AutoUpdateSettingsChanged',
    Scope: 'INSTALL',
  },
  {
    Group: 'Machine',
    Key: 'SYSTEM_AUTOSAVE_ENABLED',
    Title: 'Enable Autosave',
    Description:
      'Save the open show file automatically while it has unsaved changes, and on closing.',
    Type: 'BOOLEAN',
    DefaultValue: true,
    OnUpdateEvent: 'AutosaveSettingsChanged',
    Scope: 'INSTALL',
  },
  {
    Group: 'Machine',
    Key: 'SYSTEM_AUTOSAVE_INTERVAL_MINUTES',
    Title: 'Autosave Interval',
    Description: 'How often the show file is saved while it has unsaved changes.',
    Type: 'INTEGER',
    DefaultValue: 5,
    Min: 1,
    Max: 120,
    Unit: 'minutes',
    ShowWhen: ['SYSTEM_AUTOSAVE_ENABLED'],
    OnUpdateEvent: 'AutosaveSettingsChanged',
    Scope: 'INSTALL',
  },
  {
    Group: 'Alerts',
    Key: 'ALERT_SOUND_VOLUME',
    Title: 'Alert Volume',
    Description: 'Volume of the sounds alerts play.',
    Type: 'SLIDER',
    DefaultValue: 80,
    Min: 0,
    Max: 100,
    Unit: '%',
  },
  {
    Group: 'Alerts',
    Key: 'NOTIFY_SETTINGS_CHANGES',
    Title: 'Settings Change Notifications',
    Description: 'Show a notification whenever a setting is changed or saved.',
    Type: 'BOOLEAN',
    DefaultValue: true,
  },
  {
    Group: 'Alerts',
    Key: 'NOTIFY_OSC_DEBUG',
    Title: 'OSC Notifications',
    Description: 'Show a notification for every OSC command received, and for OSC errors.',
    Type: 'BOOLEAN',
    DefaultValue: true,
  },
  {
    Group: 'Web',
    Key: 'WEBUI_ENABLED',
    Title: 'Enable Web UI',
    Description: 'Serve the Web UI to browsers on the local network.',
    Type: 'BOOLEAN',
    DefaultValue: true,
    OnUpdateEvent: 'WebUI:Restart',
    Scope: 'INSTALL',
  },
  {
    Group: 'Web',
    Key: 'WEBUI_PORT',
    Title: 'Web UI Port',
    Description: 'TCP port the Web UI is served on.',
    Type: 'INTEGER',
    DefaultValue: DEFAULT_WEBUI_PORT,
    Min: 1,
    Max: 65535,
    OnUpdateEvent: 'WebUI:Restart',
    ShowWhen: ['WEBUI_ENABLED'],
    RequiresSave: true,
    Validate: (Value, Current) => ValidatePort('tcp', Value, Current),
    Scope: 'INSTALL',
  },
  {
    Group: 'Web',
    Key: 'WEBUI_BIND',
    Title: 'Web UI Bind Address',
    Description: 'IPv4 address to serve the Web UI on (0.0.0.0 for every interface).',
    Type: 'STRING',
    DefaultValue: '0.0.0.0',
    OnUpdateEvent: 'WebUI:Restart',
    ShowWhen: ['WEBUI_ENABLED'],
    RequiresSave: true,
    Validate: (Value) => ValidateBindAddress('tcp', Value),
    Scope: 'INSTALL',
  },
  {
    Group: 'Web',
    Key: 'WEBUI_PASSWORD_PROTECTION_ENABLED',
    Title: 'Password Protection Enabled',
    Description: 'Require the passcode to open the Web UI. Applies once a passcode is set below.',
    Type: 'BOOLEAN',
    DefaultValue: false,
    ShowWhen: ['WEBUI_ENABLED'],
    // Connected browsers are asked again (or let straight in) at once.
    OnUpdateEvent: 'WebUI:AuthChanged',
    Scope: 'INSTALL',
  },
  {
    Group: 'Web',
    Key: 'WEBUI_PASSWORD',
    Title: 'Password (4 Digit Numeric)',
    Description: 'Browsers that have entered it stay signed in until it is changed.',
    Type: 'STRING',
    DefaultValue: '',
    ShowWhen: ['WEBUI_ENABLED', 'WEBUI_PASSWORD_PROTECTION_ENABLED'],
    RequiresSave: true,
    Validate: (Value) => ValidatePasscode(Value),
    // A new passcode signs every browser out.
    OnUpdateEvent: 'WebUI:AuthChanged',
    Scope: 'INSTALL',
  },
  {
    Group: 'OSC',
    Key: 'OSC_ENABLE',
    Title: 'Enable OSC Server',
    Description: 'Listen for OSC commands from other show control software.',
    Type: 'BOOLEAN',
    DefaultValue: true,
    OnUpdateEvent: 'OSC:Restart',
    Scope: 'INSTALL',
  },
  {
    Group: 'OSC',
    Key: 'OSC_PORT',
    Title: 'OSC Port',
    Description: 'UDP port to listen for OSC commands on.',
    Type: 'INTEGER',
    DefaultValue: DEFAULT_OSC_PORT,
    Min: 1,
    Max: 65535,
    OnUpdateEvent: 'OSC:Restart',
    ShowWhen: ['OSC_ENABLE'],
    RequiresSave: true,
    Validate: (Value, Current) => ValidatePort('udp', Value, Current),
    Scope: 'INSTALL',
  },
  {
    Group: 'OSC',
    Key: 'OSC_BIND',
    Title: 'OSC Bind Address',
    Description: 'IPv4 address to listen on (0.0.0.0 for every interface).',
    Type: 'STRING',
    DefaultValue: '0.0.0.0',
    OnUpdateEvent: 'OSC:Restart',
    ShowWhen: ['OSC_ENABLE'],
    RequiresSave: true,
    Validate: (Value) => ValidateBindAddress('udp', Value),
    Scope: 'INSTALL',
  },
];

export const Groups: SettingGroupView[] = [
  { Name: 'Machine', Title: 'Machine Settings' },
  { Name: 'Alerts', Title: 'Alerts' },
  { Name: 'Web', Title: 'Web UI' },
  { Name: 'OSC', Title: 'OSC' },
];
