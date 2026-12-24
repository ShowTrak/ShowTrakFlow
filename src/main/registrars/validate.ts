// Validation of IPC arguments. Everything arriving from the renderer is
// `unknown`; these narrow it or throw a ValidationError, which the registrars
// turn into an `[Error, null]` result rather than an exception in the renderer.
import type { ResultTuple, SettingValue as SettingValueType } from '@showtrak/protocol/flow';

export class ValidationError extends Error {}

export function SettingKey(Value: unknown): string {
  if (typeof Value !== 'string' || !/^[A-Z0-9_]{1,64}$/.test(Value)) {
    throw new ValidationError('Invalid Setting Key');
  }
  return Value;
}

export function SettingValue(Value: unknown): SettingValueType {
  if (typeof Value === 'boolean' || typeof Value === 'number' || typeof Value === 'string') {
    if (typeof Value === 'string' && Value.length > 1000)
      throw new ValidationError('Value too long');
    return Value;
  }
  throw new ValidationError('Invalid setting value');
}

// Run a handler body, mapping a ValidationError (or any throw) to a result tuple.
export async function Guard<T>(
  Fn: () => Promise<ResultTuple<T>> | ResultTuple<T>
): Promise<ResultTuple<T>> {
  try {
    return await Fn();
  } catch (Err) {
    return [Err instanceof Error ? Err.message : String(Err), null];
  }
}
