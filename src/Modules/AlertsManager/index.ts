// AlertsManager: the show's alert rules, and running their actions when
// something a rule listens for happens. Rules are held in memory and announced
// on the broadcast bus as 'AlertRulesUpdated' with the full list; a rule that
// fires is announced as 'AlertTriggered' with what each of its actions did.
//
// "Alert actions" as a whole can be switched off (AlertActionsEnabled) while a
// show is being set up. That lasts until the app closes and is not part of the
// show.
import { CreateLogger } from '../Logger';
import { Manager as BroadcastManager } from '../Broadcast';
import { Manager as AppDb, type Database } from '../DB';
import { Manager as AppShowLock, LockMethods, type ShowLock } from '../ShowLock';
import { Manager as AppAlertActions } from '../AlertActions';
import type { AlertContext } from '../AlertActions/types';
import { JsonArray, TextOr, type Row } from '../ListStore';
import { CreateLoadOnce } from '../Utils';
import { TRIGGER_CATALOG } from './triggers';
import { IsArray, IsRecord } from '@showtrak/protocol/common';
import type {
  AlertActionType,
  AlertRuleActionView,
  AlertRulePatchView,
  AlertRuleView,
  AlertTriggeredEvent,
  AlertTriggerType,
  ResultTuple,
} from '@showtrak/protocol/flow';

const Logger = CreateLogger('AlertsManager');

export interface AlertsManagerOptions {
  Db?: Database;
  Broadcast?: { emit(Event: string, ...Args: unknown[]): unknown };
  /** The lock every write to the show takes (see Modules/ShowLock). */
  Lock?: ShowLock;
  Actions?: Pick<typeof AppAlertActions, 'GetAll' | 'Has' | 'ValidateSettings' | 'Execute'>;
  Triggers?: readonly AlertTriggerType[];
}

// The TriggerType column holds a JSON array of trigger IDs, as ShowTrak
// Server's does; 0.1 stored one bare ID.
function ParseTriggerTypes(Value: unknown): string[] {
  const Text = String(Value ?? '').trim();
  if (!Text) return [];
  if (!Text.startsWith('[')) return [Text];
  return [...new Set(JsonArray<unknown>(Text).map((ID) => String(ID).trim()))].filter(Boolean);
}

function ParseRecord(Value: unknown): Record<string, unknown> {
  if (typeof Value !== 'string') return {};
  try {
    const Parsed: unknown = JSON.parse(Value);
    return IsRecord(Parsed) && !IsArray(Parsed) ? Parsed : {};
  } catch {
    return {};
  }
}

function RuleFromRow(Row: Row): AlertRuleView {
  return {
    RuleID: Number(Row.RuleID),
    Title: TextOr(Row.Title, 'Alert'),
    // Flow's rules always cover the whole show.
    Scope: { Workspace: true, Groups: [], Clients: [] },
    TriggerTypes: ParseTriggerTypes(Row.TriggerType),
    TriggerConfig: ParseRecord(Row.TriggerConfig),
    Actions: JsonArray<unknown>(Row.Actions)
      .filter(IsRecord)
      .map((Action): AlertRuleActionView => ({
        ...Action,
        Type: String(Action.Type ?? ''),
        Settings: IsRecord(Action.Settings) ? Action.Settings : {},
      })),
    Enabled: !!Row.Enabled,
    Timestamp: Number(Row.Timestamp) || 0,
    UpdatedAt: Number(Row.UpdatedAt) || 0,
  };
}

/** An alert in words: what the trigger said, or the best that can be made of it. */
export function DescribeContext(Context: AlertContext): string {
  const Description = typeof Context.Description === 'string' ? Context.Description.trim() : '';
  if (Description) return Description;
  if (Context.EntityName) {
    return `${String(Context.EntityName)} triggered ${String(Context.TriggerType || 'an alert')}`;
  }
  return 'Alert triggered';
}

export function CreateAlertsManager(Options: AlertsManagerOptions = {}) {
  const Db = Options.Db ?? AppDb;
  const Broadcast = Options.Broadcast ?? BroadcastManager;
  const Actions = Options.Actions ?? AppAlertActions;
  const Triggers = Options.Triggers ?? TRIGGER_CATALOG;

  let Rules: AlertRuleView[] = [];
  let ActionsEnabled = true;

  async function Read(): Promise<void> {
    const [Err, Rows] = await Db.All<Row>('SELECT * FROM AlertRules ORDER BY RuleID DESC');
    if (Err) throw Err;
    Rules = (Rows || []).map(RuleFromRow);
  }
  const Loader = CreateLoadOnce(Read);

  const Find = (RuleID: number) => Rules.find((Rule) => Rule.RuleID === Number(RuleID));
  const Announce = () => Broadcast.emit('AlertRulesUpdated', [...Rules]);

  /** What is wrong with a rule about to be saved, or null. */
  function Check(Rule: AlertRulePatchView): string | null {
    if (Rule.TriggerTypes) {
      if (!Rule.TriggerTypes.length) return 'Choose at least one trigger';
      const Unknown = Rule.TriggerTypes.find((ID) => !Triggers.some((T) => T.ID === ID));
      if (Unknown) return `Unknown trigger: ${Unknown}`;
    }
    for (const Action of Rule.Actions ?? []) {
      if (!Actions.Has(Action.Type)) return `Unknown alert action: ${Action.Type}`;
      try {
        Actions.ValidateSettings(Action.Type, Action.Settings);
      } catch (Err) {
        return Err instanceof Error ? Err.message : String(Err);
      }
    }
    return null;
  }

  // What a rule did is bookkeeping, not a change to the show.
  async function RecordHistory(
    Rule: AlertRuleView,
    Context: AlertContext,
    Results: AlertTriggeredEvent['Results']
  ): Promise<void> {
    const [Err] = await Db.Run(
      'INSERT INTO AlertHistory (RuleID, TriggerType, TriggerSource, Context, Result, Timestamp) VALUES (?, ?, ?, ?, ?, ?)',
      [
        Rule.RuleID,
        String(Context.TriggerType ?? ''),
        String(Context.EntityType ?? 'unknown'),
        JSON.stringify(Context),
        JSON.stringify({ Actions: Results }),
        Date.now(),
      ],
      { MarkDirty: false }
    );
    if (Err) Logger.error('Failed to record an alert:', Err);
  }

  async function RunRule(Rule: AlertRuleView, Context: AlertContext): Promise<void> {
    const EventContext = { ...Context, Description: DescribeContext(Context) };
    const Outcomes = await Promise.all(
      Rule.Actions.map((Action) => Actions.Execute(Action, { ...EventContext }))
    );
    const Results = Outcomes.map((Outcome, Index) => ({
      Type: Rule.Actions[Index]!.Type,
      Success: Outcome.Success,
      Error: Outcome.Error ?? null,
    }));
    await RecordHistory(Rule, Context, Results);
    const Event: AlertTriggeredEvent = {
      RuleID: Rule.RuleID,
      RuleTitle: Rule.Title,
      TriggerType: String(Context.TriggerType ?? ''),
      Context: EventContext,
      Results,
      Timestamp: Date.now(),
    };
    Broadcast.emit('AlertTriggered', Event);
  }

  const Manager = {
    async Init(): Promise<void> {
      await Loader.Ensure();
    },

    /** Every rule, newest first. */
    async GetAll(): Promise<AlertRuleView[]> {
      await Loader.Ensure();
      return [...Rules];
    },

    GetTriggers: (): AlertTriggerType[] => [...Triggers],
    GetActionTypes: (): AlertActionType[] => Actions.GetAll(),

    async Create(Patch: AlertRulePatchView): Promise<ResultTuple<AlertRuleView>> {
      await Loader.Ensure();
      if (!Patch.Title) return ['A title is required', null];
      const Problem = Check({ ...Patch, TriggerTypes: Patch.TriggerTypes ?? [] });
      if (Problem) return [Problem, null];
      const Now = Date.now();
      const [Err, Result] = await Db.Run(
        'INSERT INTO AlertRules (Title, Scope, TriggerType, TriggerConfig, Actions, Enabled, Timestamp, UpdatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [
          Patch.Title,
          JSON.stringify({ Workspace: true, Groups: [], Clients: [] }),
          JSON.stringify(Patch.TriggerTypes ?? []),
          JSON.stringify(Patch.TriggerConfig ?? {}),
          JSON.stringify(Patch.Actions ?? []),
          Patch.Enabled === false ? 0 : 1,
          Now,
          Now,
        ]
      );
      if (Err || !Result) return ['Failed to create the alert rule', null];
      await Read();
      Announce();
      return [null, Find(Result.lastID)!];
    },

    async Update(RuleID: number, Patch: AlertRulePatchView): Promise<ResultTuple<AlertRuleView>> {
      await Loader.Ensure();
      const Current = Find(RuleID);
      if (!Current) return ['Alert rule not found', null];
      const Problem = Check(Patch);
      if (Problem) return [Problem, null];
      const Next = { ...Current, ...Patch };
      const [Err] = await Db.Run(
        'UPDATE AlertRules SET Title = ?, TriggerType = ?, TriggerConfig = ?, Actions = ?, Enabled = ?, UpdatedAt = ? WHERE RuleID = ?',
        [
          Next.Title,
          JSON.stringify(Next.TriggerTypes),
          JSON.stringify(Next.TriggerConfig),
          JSON.stringify(Next.Actions),
          Next.Enabled ? 1 : 0,
          Date.now(),
          Current.RuleID,
        ]
      );
      if (Err) return ['Failed to save the alert rule', null];
      await Read();
      Announce();
      return [null, Find(Current.RuleID)!];
    },

    async Delete(RuleID: number): Promise<ResultTuple<true>> {
      await Loader.Ensure();
      const Current = Find(RuleID);
      if (!Current) return ['Alert rule not found', null];
      const [Err] = await Db.Run('DELETE FROM AlertRules WHERE RuleID = ?', [Current.RuleID]);
      if (Err) return ['Failed to delete the alert rule', null];
      await Read();
      Announce();
      return [null, true];
    },

    GetActionsEnabled: (): boolean => ActionsEnabled,

    SetActionsEnabled(Enabled: boolean): boolean {
      if (Enabled !== ActionsEnabled) {
        ActionsEnabled = Enabled;
        Logger.log(`Alert actions ${Enabled ? 'enabled' : 'disabled'}`);
        Broadcast.emit('AlertActionsEnabledUpdated', ActionsEnabled);
      }
      return ActionsEnabled;
    },

    /**
     * Something happened: run every enabled rule that listens for it.
     * Context.TriggerType names the trigger (see ./triggers). Rules do not wait
     * on one another, so a slow webhook never holds back another rule's sound.
     */
    async Evaluate(Context: AlertContext): Promise<void> {
      await Loader.Ensure();
      if (!ActionsEnabled) return;
      const Trigger = String(Context.TriggerType ?? '');
      if (!Trigger) return;
      const Matching = Rules.filter(
        (Rule) => Rule.Enabled && Rule.Actions.length && Rule.TriggerTypes.includes(Trigger)
      );
      await Promise.all(Matching.map((Rule) => RunRule(Rule, Context)));
    },

    /** Drop what is held in memory and read the rules again (a show swap). */
    async Reload(): Promise<void> {
      await Loader.Reset();
      Rules = [];
      await Loader.Ensure();
      Announce();
    },
  };

  LockMethods(Manager, ['Create', 'Update', 'Delete'], Options.Lock ?? AppShowLock);
  return Manager;
}

export type AlertsManager = ReturnType<typeof CreateAlertsManager>;

export const Manager: AlertsManager = CreateAlertsManager();
