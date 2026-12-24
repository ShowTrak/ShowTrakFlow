// The Alert Rules manager (ShowTrak Server's): the list of rules, the editor
// for one (title, triggers, actions), and the editor for one of its actions.
// Leaving an editor saves it, as in Server, so neither has a Save button. The
// one difference is that a Flow rule covers the whole show, so there is no
// choice of targets. While Flow has nothing for a rule to listen for (the
// trigger catalogue is empty), the list says so and no rule can be made.
import { buildModalHeader } from '@showtrak/protocol/ui/modal-header';
import { ActionFieldsHtml, DescribeRule, KnownTriggers } from './lib/alert-summary';
import { closeModal, openModal } from './lib/modal';
import { ConfirmationDialog, Notify } from './lib/toasts';
import { CloseAllModals } from './modals';
import { PreviewSound } from './sounds';
import { AlertRules, setAlertRules } from './state';
import { Failed, Safe } from './utils';
import type {
  AlertActionType,
  AlertRuleActionView,
  AlertRuleView,
  AlertTriggerType,
} from '@showtrak/protocol';
import type { AlertRulePatchView } from '@showtrak/protocol/flow';

const MODAL = 'SHOWTRAK_MODAL_ALERT_MANAGER';

type Panel = 'List' | 'Rule' | 'Action';

let Triggers: AlertTriggerType[] = [];
let ActionTypes: AlertActionType[] = [];

/** The rule being edited; RuleID is null for a new one, and the whole null for none. */
interface Draft {
  RuleID: number | null;
  TriggerTypes: string[];
  Actions: AlertRuleActionView[];
}
let Editing: Draft | null = null;
let ActionIndex: number | null = null;

const ActionTypeByID = (ID: string) => ActionTypes.find((A) => A.ID === ID);

function ShowPanel(Panel: Panel): void {
  $('#ALERT_MANAGER_LIST_PANEL').toggleClass('d-none', Panel !== 'List');
  $('#ALERT_MANAGER_EDITOR_PANEL').toggleClass('d-none', Panel === 'List');
  $('#ALERT_RULE_EDITOR_BODY').toggleClass('d-none', Panel !== 'Rule');
  $('#ALERT_ACTION_EDITOR_PANEL').toggleClass('d-none', Panel !== 'Action');
}

// --- The list ----------------------------------------------------------------

function RowHtml(Class: string, Data: string, Title: string, Detail: string): string {
  return `<div class="rounded bg-ghost p-2 d-grid gap-1 text-start border-0 ${Class}" ${Data} role="button" tabindex="0">
    <strong class="text-break">${Safe(Title)}</strong>
    ${Detail ? `<small class="text-muted text-break">${Safe(Detail)}</small>` : ''}
    <i class="bi bi-chevron-right ${Class === 'alert-rule-open' ? 'alert-rule-chevron' : 'alert-action-chevron'}" aria-hidden="true"></i>
  </div>`;
}

function RenderList(): void {
  $('#ALERT_RULE_CREATE_BUTTON').prop('disabled', !Triggers.length);
  $('#ALERT_MANAGER_NO_TRIGGERS').toggleClass('d-none', !!Triggers.length);
  $('#ALERT_RULE_MANAGER_LIST').html(
    AlertRules.map((Rule) =>
      RowHtml(
        'alert-rule-open',
        `data-ruleid="${Rule.RuleID}"`,
        Rule.Title || `Rule ${Rule.RuleID}`,
        DescribeRule(Rule, Triggers, ActionTypes)
      )
    ).join('') ||
      '<div class="rounded bg-ghost p-2 text-center text-muted">No alert rules yet.</div>'
  );
}

// --- A rule ------------------------------------------------------------------

function RenderTriggers(): void {
  const Selected = new Set(Editing?.TriggerTypes ?? []);
  const Names = Triggers.filter((T) => Selected.has(T.ID)).map((T) => T.Name);
  const Text = !Names.length
    ? 'Select triggers'
    : Names.length === 1
      ? Names[0]!
      : `${Names[0]} +${Names.length - 1}`;
  $('#ALERT_RULE_TRIGGER_TOGGLE').html(
    `<span>${Safe(Text)}</span><i class="bi bi-chevron-down ms-2" aria-hidden="true"></i>`
  );
  // Grouped by category, in the order the catalogue has them.
  const Categories = [...new Set(Triggers.map((T) => T.Category || 'Other'))];
  $('#ALERT_RULE_TRIGGER_MENU').html(
    Categories.map(
      (Category) =>
        `<div class="alert-multiselect-heading">${Safe(Category)}</div>` +
        Triggers.filter((T) => (T.Category || 'Other') === Category)
          .map(
            (T) =>
              `<label class="alert-multiselect-option"><input type="checkbox" value="${Safe(T.ID)}"${Selected.has(T.ID) ? ' checked' : ''} /><span>${Safe(T.Name)}</span></label>`
          )
          .join('')
    ).join('') || '<div class="text-muted text-sm p-2">No triggers available.</div>'
  );
}

function RenderActions(): void {
  $('#ALERT_RULE_ACTIONS_LIST').html(
    (Editing?.Actions ?? [])
      .map((Action, Index) =>
        RowHtml(
          'alert-action-open',
          `data-action-index="${Index}"`,
          ActionTypeByID(Action.Type)?.Name ?? (Action.Type || 'Action'),
          ''
        )
      )
      .join('') ||
      '<div class="rounded bg-ghost p-2 text-muted text-center">No actions configured.</div>'
  );
}

function OpenRule(Rule: AlertRuleView | null): void {
  const Known = KnownTriggers(Rule?.TriggerTypes ?? [], Triggers);
  Editing = {
    RuleID: Rule?.RuleID ?? null,
    // A new rule starts on the first trigger there is.
    TriggerTypes: Rule || !Triggers[0] ? Known : [Triggers[0].ID],
    Actions: (Rule?.Actions ?? []).map((Action) => ({ ...Action })),
  };
  ActionIndex = null;
  $('#ALERT_RULE_EDITOR_TITLE').text(Rule ? 'Edit Alert Rule' : 'Create Alert Rule');
  $('#ALERT_RULE_TITLE').val(Rule?.Title ?? '');
  $('#ALERT_RULE_DELETE').toggleClass('d-none', !Rule);
  $('#ALERT_RULE_TRIGGER_MENU').addClass('d-none');
  RenderTriggers();
  RenderActions();
  ShowPanel('Rule');
}

function DraftProblem(Patch: AlertRulePatchView): string | null {
  if (!Patch.Title) return 'Rule not saved: a title is required';
  if (!Patch.TriggerTypes?.length) return 'Rule not saved: select at least one trigger';
  if (!Patch.Actions?.length) return 'Rule not saved: add at least one action';
  return null;
}

// Leaving the editor saves the rule. A new one that was never filled in is
// dropped, and one that is not finished is left as it was, saying why.
async function SaveRule(): Promise<void> {
  const Rule = Editing;
  if (!Rule) return;
  Editing = null;
  const Patch: AlertRulePatchView = {
    Title: String($('#ALERT_RULE_TITLE').val() ?? '').trim(),
    TriggerTypes: Rule.TriggerTypes,
    Actions: Rule.Actions,
  };
  if (Rule.RuleID === null && !Patch.Title && !Rule.Actions.length) return;
  if (Failed(DraftProblem(Patch))) return;
  const Result =
    Rule.RuleID === null
      ? await window.API.CreateAlertRule({ ...Patch, Enabled: true })
      : await window.API.UpdateAlertRule(Rule.RuleID, Patch);
  if (Failed(Result)) return;
  void Notify(Rule.RuleID === null ? 'Alert rule created.' : 'Alert rule saved.', 'success', 1500);
}

async function BackToList(): Promise<void> {
  await SaveRule();
  ShowPanel('List');
}

async function DeleteRule(): Promise<void> {
  const RuleID = Editing?.RuleID ?? null;
  if (RuleID === null) return;
  const Confirmed = await ConfirmationDialog('Delete this alert rule? This cannot be undone.', {
    ConfirmLabel: 'Delete Alert Rule',
  });
  if (!Confirmed || Failed(await window.API.DeleteAlertRule(RuleID))) return;
  void Notify('Alert rule deleted.', 'success', 1500);
  Editing = null;
  ShowPanel('List');
}

// --- An action ---------------------------------------------------------------

function RenderActionFields(TypeID: string, Settings: Record<string, unknown>): void {
  $('#ALERT_ACTION_EDITOR_SETTINGS').html(ActionFieldsHtml(ActionTypeByID(TypeID), Settings));
}

function OpenAction(Index: number): void {
  const Action = Editing?.Actions[Index];
  if (!Action) return;
  ActionIndex = Index;
  $('#ALERT_ACTION_EDITOR_TYPE').html(
    ActionTypes.map(
      (Type) =>
        `<option value="${Safe(Type.ID)}"${Type.ID === Action.Type ? ' selected' : ''}>${Safe(Type.Name)}</option>`
    ).join('')
  );
  RenderActionFields(Action.Type, Action.Settings);
  ShowPanel('Action');
}

function AddAction(): void {
  if (!Editing || !ActionTypes[0]) return;
  Editing.Actions.push({ Type: ActionTypes[0].ID, Settings: {} });
  OpenAction(Editing.Actions.length - 1);
}

function ReadActionSettings(): Record<string, unknown> {
  const Settings: Record<string, unknown> = {};
  $('#ALERT_ACTION_EDITOR_SETTINGS [data-key]').each(function (this: HTMLElement) {
    const Key = this.getAttribute('data-key')!;
    const Type = this.getAttribute('data-type');
    const Value = String($(this).val() ?? '');
    if (Type === 'boolean') Settings[Key] = $(this).is(':checked');
    else if (Type === 'number') Settings[Key] = Number(Value) || 0;
    else Settings[Key] = Value;
  });
  return Settings;
}

// Back keeps what was entered: Delete Action is the way to be rid of one.
function CloseAction(): void {
  const Type = String($('#ALERT_ACTION_EDITOR_TYPE').val() ?? '');
  if (Editing && ActionIndex !== null && Type) {
    Editing.Actions[ActionIndex] = { Type, Settings: ReadActionSettings() };
  }
  ActionIndex = null;
  RenderActions();
  ShowPanel('Rule');
}

// --- The modal ---------------------------------------------------------------

export async function OpenAlertRules(): Promise<void> {
  await CloseAllModals();
  [Triggers, ActionTypes] = await Promise.all([
    window.API.GetAlertTriggers(),
    window.API.GetAlertActionTypes(),
  ]);
  setAlertRules(await window.API.ListAlertRules());
  Editing = null;
  ActionIndex = null;
  RenderList();
  ShowPanel('List');
  openModal(MODAL);
}

/** Another show was opened: the rule being edited is not one of its rules. */
export function DiscardAlertRuleEditor(): void {
  Editing = null;
  ActionIndex = null;
}

// Closing the modal, by its button, Escape or a click outside, saves what was
// being edited, as Back does.
function CommitAndSave(): void {
  if (!Editing) return;
  if (ActionIndex !== null) CloseAction();
  void SaveRule();
}

function OnActivate(Selector: string, List: string, Fn: (Row: HTMLElement) => void): void {
  $(List)
    .on('click', Selector, function (this: HTMLElement) {
      Fn(this);
    })
    .on('keydown', Selector, function (this: HTMLElement, Event) {
      if (Event.key !== 'Enter' && Event.key !== ' ') return;
      Event.preventDefault();
      Fn(this);
    });
}

function BuildHeaders(): void {
  const Close = () => closeModal(MODAL);
  const Build = (Placeholder: string, Title: string, TitleID: string, OnBack?: () => unknown) =>
    $('#' + Placeholder)
      .empty()
      .append(
        buildModalHeader({
          title: Title,
          titleId: TitleID,
          onClose: Close,
          ...(OnBack ? { onBack: OnBack } : {}),
        }).$el
      );
  Build('ALERT_MANAGER_LIST_HEADER', 'Alert Rules', 'SHOWTRAK_MODAL_ALERT_MANAGER_Label');
  Build('ALERT_RULE_EDITOR_HEADER', 'Create Alert Rule', 'ALERT_RULE_EDITOR_TITLE', () =>
    BackToList()
  );
  Build('ALERT_ACTION_EDITOR_HEADER', 'Edit Action', 'ALERT_ACTION_EDITOR_TITLE', () =>
    CloseAction()
  );
}

export function InitAlertRules(): void {
  BuildHeaders();
  OnActivate('.alert-rule-open', '#ALERT_RULE_MANAGER_LIST', (Row) => {
    const Rule = AlertRules.find((R) => R.RuleID === Number(Row.getAttribute('data-ruleid')));
    if (Rule) OpenRule(Rule);
  });
  OnActivate('.alert-action-open', '#ALERT_RULE_ACTIONS_LIST', (Row) =>
    OpenAction(Number(Row.getAttribute('data-action-index')))
  );
  $('#ALERT_RULE_CREATE_BUTTON').on('click', () => OpenRule(null));
  $('#ALERT_RULE_DELETE').on('click', () => void DeleteRule());
  $('#ALERT_RULE_ADD_ACTION').on('click', () => AddAction());

  $('#ALERT_RULE_TRIGGER_TOGGLE').on('click', () =>
    $('#ALERT_RULE_TRIGGER_MENU').toggleClass('d-none')
  );
  $('#ALERT_RULE_TRIGGER_MENU').on('change', 'input', () => {
    if (!Editing) return;
    Editing.TriggerTypes = $('#ALERT_RULE_TRIGGER_MENU input:checked')
      .toArray()
      .map((Input) => (Input as HTMLInputElement).value);
    RenderTriggers();
  });
  $(document).on('mousedown', (Event) => {
    if (!$(Event.target).closest('#ALERT_RULE_TRIGGER_DROPDOWN').length) {
      $('#ALERT_RULE_TRIGGER_MENU').addClass('d-none');
    }
  });

  $('#ALERT_ACTION_EDITOR_TYPE').on('change', function (this: HTMLElement) {
    RenderActionFields(String($(this).val() ?? ''), {});
  });
  $('#ALERT_ACTION_EDITOR_SETTINGS').on('click', '[data-sound-preview]', () =>
    PreviewSound(String($('#ALERT_ACTION_EDITOR_SETTINGS [data-key="Sound"]').val() ?? ''))
  );
  $('#ALERT_ACTION_EDITOR_DELETE').on('click', () => {
    if (Editing && ActionIndex !== null) Editing.Actions.splice(ActionIndex, 1);
    ActionIndex = null;
    RenderActions();
    ShowPanel('Rule');
  });

  $('#' + MODAL).on('hide.bs.modal', () => CommitAndSave());
  window.API.OnAlertRules((Rules) => {
    setAlertRules(Rules);
    RenderList();
  });
}
