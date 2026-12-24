// What an alert rule says, in words, and the fields its actions' settings are
// edited with (both as in ShowTrak Server's Alert Rules). Pure, for the tests.
import { Safe } from '@showtrak/protocol/ui/html';
import type { AlertActionType, AlertRuleView, AlertTriggerType } from '@showtrak/protocol';

// How each action type reads in a summary: its verb, then what it acts on, once
// and in the plural. Any other type reads as "run <its name>".
const ACTION_PHRASES = new Map<string, { Verb: string; One: string; Many: string }>([
  ['osc-trigger', { Verb: 'send', One: 'an OSC message', Many: 'OSC messages' }],
  ['discord-webhook', { Verb: 'send', One: 'a message on Discord', Many: 'messages on Discord' }],
  ['slack-webhook', { Verb: 'send', One: 'a message on Slack', Many: 'messages on Slack' }],
  ['teams-webhook', { Verb: 'send', One: 'a message on Teams', Many: 'messages on Teams' }],
  ['telegram-bot', { Verb: 'send', One: 'a message on Telegram', Many: 'messages on Telegram' }],
  ['http-api', { Verb: 'send', One: 'an HTTP request', Many: 'HTTP requests' }],
  ['play-sound', { Verb: 'play', One: 'an alert sound', Many: 'alert sounds' }],
  ['showtrak-alert', { Verb: 'create', One: 'a ShowTrak alert', Many: 'ShowTrak alerts' }],
]);

/** "a", "a and b", "a, b and c" (or with "or"). */
export function JoinWords(Items: readonly string[], Last: 'and' | 'or' = 'and'): string {
  if (Items.length < 2) return Items[0] ?? '';
  return `${Items.slice(0, -1).join(', ')} ${Last} ${Items[Items.length - 1]}`;
}

/** The IDs among TriggerTypes this version has a trigger for, once each. */
export function KnownTriggers(
  TriggerTypes: readonly string[],
  Catalogue: readonly AlertTriggerType[]
): string[] {
  return [...new Set(TriggerTypes)].filter((ID) => Catalogue.some((T) => T.ID === ID));
}

/** "Scene Finished or Group Loaded: play an alert sound and send an OSC message." */
export function DescribeRule(
  Rule: Pick<AlertRuleView, 'TriggerTypes' | 'Actions'>,
  Triggers: readonly AlertTriggerType[],
  ActionTypes: readonly AlertActionType[]
): string {
  const Names = KnownTriggers(Rule.TriggerTypes, Triggers).map(
    (ID) => Triggers.find((T) => T.ID === ID)!.Name
  );
  const Counts = new Map<string, number>();
  for (const Action of Rule.Actions) Counts.set(Action.Type, (Counts.get(Action.Type) ?? 0) + 1);
  const Phrases = [...Counts].map(([Type, Count]) => {
    const Phrase = ACTION_PHRASES.get(Type);
    if (Phrase) {
      return Count > 1 ? `${Phrase.Verb} ${Count} ${Phrase.Many}` : `${Phrase.Verb} ${Phrase.One}`;
    }
    const Name = ActionTypes.find((A) => A.ID === Type)?.Name ?? Type;
    return Count > 1 ? `run ${Count} ${Name} actions` : `run ${Name}`;
  });
  return `${JoinWords(Names, 'or') || 'No trigger'}: ${JoinWords(Phrases) || 'no actions'}.`;
}

interface Choice {
  Value: string;
  Label: string;
}
// A select's options are plain values, or { Value, Label }.
function Choices(Options: readonly unknown[]): Choice[] {
  return Options.map((Option) => {
    const Entry = (typeof Option === 'object' && Option ? Option : { Value: Option }) as {
      Value?: unknown;
      Label?: unknown;
    };
    return { Value: String(Entry.Value), Label: String(Entry.Label ?? Entry.Value) };
  });
}

/** The fields an action type declares, filled from Settings (its defaults otherwise). */
export function ActionFieldsHtml(
  ActionType: AlertActionType | undefined,
  Settings: Record<string, unknown>
): string {
  if (!ActionType) return '<small class="text-muted">Unknown action type.</small>';
  const Html = ActionType.Settings.map((Field, Index) => {
    const Value = Object.hasOwn(Settings, Field.Key) ? Settings[Field.Key] : Field.Default;
    const Text = Safe(Value === null || Value === undefined ? '' : String(Value));
    const Label = Safe(Field.Label || Field.Key);
    const ID = `ALERT_ACTION_FIELD_${Index}`;
    const Key = `id="${ID}" data-key="${Safe(Field.Key)}"`;
    if (Field.Hidden)
      return `<input type="hidden" ${Key} data-type="${Safe(Field.Type)}" value="${Text}" />`;
    if (Field.Type === 'boolean') {
      return `<div class="form-check form-switch ps-0 d-flex align-items-center justify-content-between field-box p-2">
        <label class="form-check-label mb-0 ms-2" for="${ID}">${Label}</label>
        <input class="form-check-input ms-2 me-2" type="checkbox" ${Key} data-type="boolean"${Value ? ' checked' : ''} />
      </div>`;
    }
    if (Field.Type === 'select') {
      const Options = Choices(Field.Options ?? [])
        .map(
          (Option) =>
            `<option value="${Safe(Option.Value)}"${Option.Value === String(Value) ? ' selected' : ''}>${Safe(Option.Label)}</option>`
        )
        .join('');
      const Preview =
        Field.Preview === 'sound'
          ? '<button type="button" class="btn bg-ghost text-white" data-sound-preview title="Preview sound"><i class="bi bi-play-fill" aria-hidden="true"></i> Preview</button>'
          : '';
      return `<div class="d-flex gap-2 align-items-stretch">
        <div class="form-floating flex-grow-1">
          <select class="form-select" ${Key} data-type="select">${Options}</select>
          <label for="${ID}">${Label}</label>
        </div>
        ${Preview}
      </div>`;
    }
    const IsNumber = Field.Type === 'number';
    const Limits =
      (typeof Field.Min === 'number' ? ` min="${Field.Min}"` : '') +
      (typeof Field.Max === 'number' ? ` max="${Field.Max}"` : '');
    return `<div class="form-floating">
      <input type="${IsNumber ? 'number' : 'text'}" class="form-control" ${Key} data-type="${IsNumber ? 'number' : 'string'}" value="${Text}"${IsNumber ? Limits : ''} placeholder="${Label}" autocomplete="off" />
      <label for="${ID}">${Label}</label>
    </div>`;
  }).join('');
  return Html || '<small class="text-muted">This action has no settings.</small>';
}
