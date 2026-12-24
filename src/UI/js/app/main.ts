// Desktop renderer entry point (bundled by esbuild into js/app/bundle.js).
//
// Every push subscription is registered by the Init*() calls below, and only
// then does Init() call window.API.Loaded() to ask for the initial state: a
// push that arrived before its subscriber would be silently dropped.
import { InitAlertRules } from './alert-rules';
import { InitAlertsTray } from './alerts-tray';
import { InitChatPanel } from './chat-panel';
import { InitFlowsPanel } from './flows-panel';
import { InitGroupEditor } from './group-editor';
import { InitIconPicker } from './icon-picker';
import { InitItemEditor } from './item-editor';
import { InitKeyboard } from './keyboard';
import { Notify } from './lib/toasts';
import { InitMenu } from './menu';
import { InitModalHeaders, WireAboutModal } from './modals';
import { InitMode } from './mode';
import { InitQueuePanel } from './queue-panel';
import { InitSceneEditor } from './scene-editor';
import { InitScenes } from './scenes';
import { InitSettings } from './settings';
import { InitShowData } from './show-data';
import { InitShowFile, RunShowFileChecks } from './show-file';
import { InitShowSettingsPanel } from './show-settings-panel';
import { InitSidePanels } from './side-panels';
import { InitSounds } from './sounds';
import { setConfig } from './state';
import { HandleNonFatalError } from './utils';
import { InitServices } from './web-ui-info';
import { wireAppUpdates } from './wire-app-updates';

// As ShowTrak Server: on macOS the drag bar goes away in native full screen.
// Subscribed before anything is awaited, so the state pushed when the window
// finishes loading is never missed.
const IsMacOS =
  (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ===
    'macOS' || /Mac/i.test(navigator.platform || '');
if (IsMacOS) {
  window.API.OnWindowFullscreenChanged((IsFullscreen) => {
    document.body.classList.toggle('macos-native-fullscreen', Boolean(IsFullscreen));
  });
}

async function Init(): Promise<void> {
  try {
    const Config = await window.API.GetConfig();
    setConfig(Config);
    document.body.classList.toggle('platform-darwin', Config.Platform === 'darwin');
    $('#APPLICATION_NAVBAR_TITLE').text(Config.Application.Name);
  } catch (Err) {
    HandleNonFatalError('Init:Config', Err);
  }
  await window.API.Loaded();
  await RunShowFileChecks();
}

InitModalHeaders();
WireAboutModal();
InitMode();
InitSettings();
InitSounds();
InitIconPicker();
InitGroupEditor();
InitSceneEditor();
InitItemEditor();
InitScenes();
InitSidePanels();
InitQueuePanel();
InitFlowsPanel();
InitChatPanel();
InitShowSettingsPanel();
InitAlertRules();
InitAlertsTray();
InitShowFile();
InitServices();
InitKeyboard();
InitMenu();
wireAppUpdates();
InitShowData();
window.API.OnNotify((Message, Type, Duration) => {
  void Notify(Message, Type, Duration ?? 5000);
});
void Init();
