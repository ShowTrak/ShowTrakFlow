import type {
  ActionLogger,
  AlertActionInput,
  AlertActionResult,
  AlertActionSettingField,
  AlertContext,
} from './types';
import { DEFAULT_OSC_PORT } from '../Config/constants';

import { Client, Message } from 'node-osc';

const ID = 'osc-trigger';

const Settings: AlertActionSettingField[] = [
  { Key: 'TargetIP', Label: 'Target IP / Hostname', Type: 'string', Default: '127.0.0.1' },
  { Key: 'Port', Label: 'Port', Type: 'number', Default: DEFAULT_OSC_PORT, Min: 1, Max: 65535 },
  { Key: 'Message', Label: 'OSC Message Path', Type: 'string', Default: '/API/Alert' },
];

function interpolate(Input: unknown, Context: AlertContext): string {
  const Source = String(Input == null ? '' : Input);
  const Tokens: Record<string, string> = {
    triggerType: String(Context.TriggerType ?? ''),
    entityName: String(Context.EntityName ?? ''),
    severity: String(Context.Severity ?? ''),
  };

  return Source.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_m, key: string) =>
    Object.prototype.hasOwnProperty.call(Tokens, key) ? (Tokens[key] ?? '') : ''
  );
}

function NormalizeSettings(Input: unknown): { TargetIP: string; Port: number; Message: string } {
  const Next = (Input && typeof Input === 'object' ? Input : {}) as Record<string, unknown>;
  const Port = Number(Next.Port);
  return {
    TargetIP: String(Next.TargetIP || '127.0.0.1').trim(),
    Port: Number.isFinite(Port) ? Math.max(1, Math.min(65535, Math.round(Port))) : DEFAULT_OSC_PORT,
    Message: String(Next.Message || '/API/Alert').trim() || '/API/Alert',
  };
}

function ValidateSettings(SettingsInput: unknown): boolean {
  const S = NormalizeSettings(SettingsInput);
  if (!S.TargetIP) throw new Error('Target IP / Hostname is required');
  if (!S.Message.startsWith('/')) throw new Error('OSC Message Path must start with "/"');
  return true;
}

async function Execute(
  Action: AlertActionInput,
  Context: AlertContext,
  Logger: ActionLogger
): Promise<AlertActionResult> {
  const S = NormalizeSettings(Action?.Settings);
  const MsgPath = interpolate(S.Message, Context);

  return new Promise<AlertActionResult>((resolve) => {
    let ClientRef: Client | undefined;
    try {
      const Connection = new Client(S.TargetIP, S.Port);
      ClientRef = Connection;
      const MessageRef = new Message(MsgPath);
      Connection.send(MessageRef, () => {
        try {
          Connection.close();
        } catch (_closeErr) {
          void 0;
        }
        Logger.info(`OSC alert sent to ${S.TargetIP}:${S.Port} (${MsgPath})`);
        resolve({ Success: true });
      });
    } catch (Err) {
      try {
        if (ClientRef) ClientRef.close();
      } catch (_closeErr) {
        void 0;
      }
      resolve({
        Success: false,
        Error: Err && (Err as Error).message ? (Err as Error).message : String(Err),
      });
    }
  });
}

export const Name = 'OSC Trigger';
export const Description = 'Sends an OSC message to another device.';
export { ID, Settings, NormalizeSettings, ValidateSettings, Execute };
