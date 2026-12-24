// IPC: the running show (the queue, and the groups in the scenes).
import { RPC } from '../rpc';
import { Manager as QueueManager } from '../../Modules/QueueManager';
import { Guard } from './validate';
import { GroupPatch, ItemID, ItemIDs, QueueMove } from './show-payloads';

const InstanceID = (Value: unknown) => ItemID(Value, 'Queue instance ID');

export function register(): void {
  RPC.handle('Queue:List', async () => QueueManager.GetAll());
  RPC.handle('Queue:LoadFlow', (_E, FlowID) =>
    Guard(() => QueueManager.LoadFlow(ItemID(FlowID, 'Flow ID')))
  );
  RPC.handle('Queue:LoadNext', () => Guard(() => QueueManager.LoadNext()));
  RPC.handle('Queue:Add', (_E, Patch) => Guard(() => QueueManager.Add(GroupPatch(Patch))));
  RPC.handle('Queue:Update', (_E, ID, Patch) =>
    Guard(() => QueueManager.Update(InstanceID(ID), GroupPatch(Patch)))
  );
  RPC.handle('Queue:Move', (_E, ID, To) =>
    Guard(() => QueueManager.Move(InstanceID(ID), QueueMove(To)))
  );
  RPC.handle('Queue:Delete', (_E, ID) => Guard(() => QueueManager.Delete(InstanceID(ID))));
  RPC.handle('Queue:Reorder', (_E, IDs) =>
    Guard(() => QueueManager.Reorder(ItemIDs(IDs, 'Queue instance IDs')))
  );
  RPC.handle('Queue:Reset', () => Guard(() => QueueManager.Reset()));
}
