// IPC: flows and the groups in them.
import { RPC } from '../rpc';
import { Manager as FlowManager } from '../../Modules/FlowManager';
import { Guard } from './validate';
import { FlowPatch, GroupPatch, ItemID, ItemIDs } from './show-payloads';

const FlowID = (Value: unknown) => ItemID(Value, 'Flow ID');
const RowID = (Value: unknown) => ItemID(Value, 'Group row ID');

export function register(): void {
  RPC.handle('Flows:List', async () => FlowManager.GetAll());
  RPC.handle('Flow:Create', (_E, Patch) => Guard(() => FlowManager.Create(FlowPatch(Patch))));
  RPC.handle('Flow:Update', (_E, ID, Patch) =>
    Guard(() => FlowManager.Update(FlowID(ID), FlowPatch(Patch)))
  );
  RPC.handle('Flow:Delete', (_E, ID) => Guard(() => FlowManager.Delete(FlowID(ID))));
  RPC.handle('Flows:Reorder', (_E, IDs) =>
    Guard(() => FlowManager.Reorder(ItemIDs(IDs, 'Flow IDs')))
  );

  RPC.handle('FlowGroups:List', (_E, ID) => Guard(() => FlowManager.GetGroups(FlowID(ID))));
  RPC.handle('FlowGroup:Create', (_E, ID, Patch) =>
    Guard(() => FlowManager.CreateGroup(FlowID(ID), GroupPatch(Patch)))
  );
  RPC.handle('FlowGroup:Update', (_E, ID, Patch) =>
    Guard(() => FlowManager.UpdateGroup(RowID(ID), GroupPatch(Patch)))
  );
  RPC.handle('FlowGroup:Delete', (_E, ID) => Guard(() => FlowManager.DeleteGroup(RowID(ID))));
  RPC.handle('FlowGroups:Reorder', (_E, ID, IDs) =>
    Guard(() => FlowManager.ReorderGroups(FlowID(ID), ItemIDs(IDs, 'Group row IDs')))
  );
}
