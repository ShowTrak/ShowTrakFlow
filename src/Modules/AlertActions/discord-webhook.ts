import { requestJson } from './_http-shared';
import { NormalizeTimeout, TIMEOUT_SETTING_FIELD } from './_request-timeout';
import type {
  ActionLogger,
  AlertActionInput,
  AlertActionResult,
  AlertActionSettingField,
  AlertContext,
} from './types';

const ID = 'discord-webhook';

const Settings: AlertActionSettingField[] = [
  { Key: 'WebhookURL', Label: 'Webhook URL', Type: 'string', Default: '' },
  TIMEOUT_SETTING_FIELD,
];

function NormalizeSettings(Input: unknown): { WebhookURL: string; Timeout: number } {
  const Next = (Input && typeof Input === 'object' ? Input : {}) as Record<string, unknown>;
  return {
    WebhookURL: String(Next.WebhookURL || '').trim(),
    Timeout: NormalizeTimeout(Next.Timeout),
  };
}

function ValidateSettings(SettingsInput: unknown): boolean {
  const S = NormalizeSettings(SettingsInput);
  if (!S.WebhookURL) throw new Error('Webhook URL is required');
  let Protocol = '';
  try {
    Protocol = new URL(S.WebhookURL).protocol;
  } catch {
    throw new Error('Webhook URL must be a valid URL');
  }
  if (Protocol !== 'https:' && Protocol !== 'http:') {
    throw new Error('Webhook URL must start with https:// or http://');
  }
  return true;
}

// How an alert's severity reads: critical and error are red, success and info
// are green.
function SeverityColour(Severity: unknown): number {
  const S = String(Severity || '').toLowerCase();
  if (S === 'critical' || S === 'error') return 15158332;
  if (S === 'warning') return 16098851;
  if (S === 'success' || S === 'info') return 3066993;
  return 3447003;
}

async function Execute(
  Action: AlertActionInput,
  Context: AlertContext,
  Logger: ActionLogger
): Promise<AlertActionResult> {
  const S = NormalizeSettings(Action?.Settings);
  const Trigger = String(Context.TriggerType || 'Unknown');

  const Response = await requestJson({
    Url: S.WebhookURL,
    Timeout: S.Timeout,
    Body: {
      username: 'ShowTrak Alerts',
      embeds: [
        {
          title: String(Context.Description || '').trim() || `ShowTrak Alert: ${Trigger}`,
          color: SeverityColour(Context.Severity),
          fields: Context.EntityName
            ? [{ name: 'Entity', value: String(Context.EntityName), inline: true }]
            : [],
          timestamp: new Date().toISOString(),
          footer: { text: `ShowTrak Alerts · ${Trigger}` },
        },
      ],
    },
  });

  if (!Response.Success) {
    return {
      Success: false,
      Error: Response.Error || `Webhook request failed (${Response.StatusCode})`,
    };
  }

  Logger.info('Discord webhook alert action succeeded');
  return { Success: true, StatusCode: Response.StatusCode };
}

export const Name = 'Discord Webhook';
export const Description = 'Posts an embed to a Discord webhook.';
export { ID, Settings, NormalizeSettings, ValidateSettings, Execute };
