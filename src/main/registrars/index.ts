// Registers every IPC handler, grouped by domain as in ShowTrak Server.
import { register as RegisterFlows } from './flows';
import { register as RegisterQueue } from './queue';
import { register as RegisterScenes } from './scenes';
import { register as RegisterShowSettings } from './show-settings';
import { register as RegisterChat } from './chat';
import { register as RegisterAlerts } from './alerts';
import { register as RegisterShow } from './show';
import { register as RegisterSettings } from './settings';
import { register as RegisterServices } from './services';
import { register as RegisterUpdates } from './updates';
import { register as RegisterSystem, type SystemDeps } from './system';

export function RegisterAllHandlers(Deps: SystemDeps): void {
  RegisterFlows();
  RegisterQueue();
  RegisterScenes();
  RegisterShowSettings();
  RegisterChat();
  RegisterAlerts();
  RegisterShow();
  RegisterSettings();
  RegisterServices();
  RegisterUpdates();
  RegisterSystem(Deps);
}
