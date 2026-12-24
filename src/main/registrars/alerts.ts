// IPC: alert rules, and the switch for alert actions as a whole.
import { RPC } from '../rpc';
import { Manager as AlertsManager } from '../../Modules/AlertsManager';
import { Guard } from './validate';
import { AlertRulePatch, ItemID } from './show-payloads';

const RuleID = (Value: unknown) => ItemID(Value, 'Alert rule ID');

export function register(): void {
  RPC.handle('Alerts:GetTriggers', async () => AlertsManager.GetTriggers());
  RPC.handle('Alerts:GetActionTypes', async () => AlertsManager.GetActionTypes());
  RPC.handle('Alerts:List', async () => AlertsManager.GetAll());
  RPC.handle('Alert:Create', (_E, Patch) =>
    Guard(() => AlertsManager.Create(AlertRulePatch(Patch)))
  );
  RPC.handle('Alert:Update', (_E, ID, Patch) =>
    Guard(() => AlertsManager.Update(RuleID(ID), AlertRulePatch(Patch)))
  );
  RPC.handle('Alert:Delete', (_E, ID) => Guard(() => AlertsManager.Delete(RuleID(ID))));
  RPC.handle('Alerts:GetActionsEnabled', async () => AlertsManager.GetActionsEnabled());
  RPC.handle('Alerts:SetActionsEnabled', async (_E, Enabled) =>
    AlertsManager.SetActionsEnabled(Enabled === true)
  );
}
