// IPC: scenes.
import { RPC } from '../rpc';
import { Manager as QueueManager } from '../../Modules/QueueManager';
import { Manager as SceneManager } from '../../Modules/SceneManager';
import { Manager as ShowLock } from '../../Modules/ShowLock';
import { Guard } from './validate';
import { ItemID, ItemIDs, ScenePatch } from './show-payloads';
import type { ResultTuple } from '@showtrak/protocol/flow';

const SceneID = (Value: unknown) => ItemID(Value, 'Scene ID');

// One change to the show: nothing can move a group into the scene between its
// groups leaving and the scene going.
function DeleteScene(ID: number): Promise<ResultTuple<true>> {
  return ShowLock.Exclusive(async (): Promise<ResultTuple<true>> => {
    const [Err] = await QueueManager.ReturnFromScene(ID);
    if (Err) return [Err, null];
    return SceneManager.Delete(ID);
  });
}

export function register(): void {
  RPC.handle('Scenes:List', async () => SceneManager.GetAll());
  RPC.handle('Scene:Create', (_E, Patch) => Guard(() => SceneManager.Create(ScenePatch(Patch))));
  RPC.handle('Scene:Update', (_E, ID, Patch) =>
    Guard(() => SceneManager.Update(SceneID(ID), ScenePatch(Patch)))
  );
  RPC.handle('Scene:Duplicate', (_E, ID) => Guard(() => SceneManager.Duplicate(SceneID(ID))));
  RPC.handle('Scene:Delete', (_E, ID) => Guard(() => DeleteScene(SceneID(ID))));
  RPC.handle('Scenes:Reorder', (_E, IDs) =>
    Guard(() => SceneManager.Reorder(ItemIDs(IDs, 'Scene IDs')))
  );
  RPC.handle('Scene:StartTimer', (_E, ID) => Guard(() => SceneManager.StartTimer(SceneID(ID))));
}
