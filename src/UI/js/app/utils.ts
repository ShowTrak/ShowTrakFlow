// Renderer utilities: Wait, reporting a failed request, and the HTML escaper
// and error reporter every module uses, which are the renderer kit's (shared
// with ShowTrak Server) and re-exported here.
import { Notify } from './lib/toasts';

export { Safe } from '@showtrak/protocol/ui/html';
export { HandleNonFatalError } from '@showtrak/protocol/ui/errors';

export function Wait(Ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Ms));
}

/**
 * Whether a request to the main process failed, telling the operator why. Takes
 * the result tuple, or its error alone.
 */
export function Failed(Result: readonly [string | null, unknown?] | string | null): boolean {
  const Err = typeof Result === 'string' || Result === null ? Result : Result[0];
  if (!Err) return false;
  void Notify(Err, 'error');
  return true;
}
