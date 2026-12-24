// What an alert rule can fire on. Flow has no triggers yet, so no rule can be
// made: the Alerts window says so rather than offering an empty list. Add one
// here (and call AlertsManager.Evaluate where it happens) and the editor, the
// validators and the manager all pick it up.
import type { AlertTriggerType } from '@showtrak/protocol/flow';

export const TRIGGER_CATALOG: readonly AlertTriggerType[] = [];
