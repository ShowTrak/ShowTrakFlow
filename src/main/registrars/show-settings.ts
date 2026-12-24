// IPC: Show Settings (flags, remote users and the show's colours; its custom
// chat rooms are with the rest of chat, in ./chat).
import { RPC } from '../rpc';
import { Manager as FlagManager } from '../../Modules/FlagManager';
import { Manager as RemoteUsersManager } from '../../Modules/RemoteUsersManager';
import { Manager as ShowColoursManager } from '../../Modules/ShowColoursManager';
import { Guard } from './validate';
import { FlagPatch, ItemID, ItemIDs, RemoteUserPatch, ShowColourPatch } from './show-payloads';

const FlagID = (Value: unknown) => ItemID(Value, 'Flag ID');
const RemoteUserID = (Value: unknown) => ItemID(Value, 'Remote user ID');
const ShowColourID = (Value: unknown) => ItemID(Value, 'Show colour ID');

export function register(): void {
  RPC.handle('Flags:List', async () => FlagManager.GetAll());
  RPC.handle('Flag:Create', (_E, Patch) => Guard(() => FlagManager.Create(FlagPatch(Patch))));
  RPC.handle('Flag:Update', (_E, ID, Patch) =>
    Guard(() => FlagManager.Update(FlagID(ID), FlagPatch(Patch)))
  );
  RPC.handle('Flag:Delete', (_E, ID) => Guard(() => FlagManager.Delete(FlagID(ID))));
  RPC.handle('Flags:Reorder', (_E, IDs) =>
    Guard(() => FlagManager.Reorder(ItemIDs(IDs, 'Flag IDs')))
  );

  RPC.handle('RemoteUsers:List', async () => RemoteUsersManager.GetAll());
  RPC.handle('RemoteUser:Create', (_E, Patch) =>
    Guard(() => RemoteUsersManager.Create(RemoteUserPatch(Patch)))
  );
  RPC.handle('RemoteUser:Update', (_E, ID, Patch) =>
    Guard(() => RemoteUsersManager.Update(RemoteUserID(ID), RemoteUserPatch(Patch)))
  );
  RPC.handle('RemoteUser:Delete', (_E, ID) =>
    Guard(() => RemoteUsersManager.Delete(RemoteUserID(ID)))
  );

  RPC.handle('ShowColours:List', async () => ShowColoursManager.GetAll());
  RPC.handle('ShowColour:Create', (_E, Patch) =>
    Guard(() => ShowColoursManager.Create(ShowColourPatch(Patch)))
  );
  RPC.handle('ShowColour:Update', (_E, ID, Patch) =>
    Guard(() => ShowColoursManager.Update(ShowColourID(ID), ShowColourPatch(Patch)))
  );
  RPC.handle('ShowColour:Delete', (_E, ID) =>
    Guard(() => ShowColoursManager.Delete(ShowColourID(ID)))
  );
  RPC.handle('ShowColours:Reset', () => Guard(() => ShowColoursManager.Reset()));
}
