// The OSC address space. The addresses are the ones 0.1 had, so a show file in
// QLab, Companion and friends keeps working.
//
// An address may hold parameters (":Name"), and a trailing one may also be sent
// as the message's first OSC argument instead of a path segment, which is the
// only way to send a value containing characters an OSC address cannot (spaces,
// slashes).
import type { OscRouteView } from '@showtrak/protocol/flow';

export type OscParams = Record<string, string>;

export interface OscRouteContext {
  /** Close the app. Confirmed: without asking whoever is at it. */
  Quit(Confirmed: boolean): void;
}

/** What a route did: ok with a message for the operator, or a failure. */
export interface OscOutcome {
  Ok: boolean;
  Message: string;
}

/** A route: its address and title, as the OSC Reference lists them, and what it does. */
export interface OscRoute extends OscRouteView {
  Handler(Params: OscParams, Context: OscRouteContext): Promise<OscOutcome>;
}

const Ok = (Message: string): OscOutcome => ({ Ok: true, Message });

export const ROUTES: OscRoute[] = [
  {
    Path: '/API/Shutdown',
    Title: 'Close ShowTrak Flow, asking first if Stop Accidental Shutdowns is on',
    async Handler(_Params, Context) {
      Context.Quit(false);
      return Ok('Shutdown requested');
    },
  },
  {
    Path: '/API/Shutdown/Force',
    Title: 'Close ShowTrak Flow without asking',
    async Handler(_Params, Context) {
      Context.Quit(true);
      return Ok('Shutting down');
    },
  },
];

export interface RouteMatch {
  Route: OscRoute;
  Params: OscParams;
}

function Segments(Path: string): string[] {
  return Path.split('/').filter((Part) => Part.length > 0);
}

/**
 * Find the route an address (plus its OSC arguments) addresses. A route matches
 * when every literal segment is equal and every ":param" segment is present,
 * or, for a trailing parameter only, when it is supplied as the first argument.
 */
export function MatchRoute(
  Address: string,
  Args: unknown[] = [],
  Routes: OscRoute[] = ROUTES
): RouteMatch | null {
  const Parts = Segments(String(Address || ''));
  for (const Route of Routes) {
    const Pattern = Segments(Route.Path);
    const Last = Pattern[Pattern.length - 1] ?? '';
    const TrailingFromArg =
      Parts.length === Pattern.length - 1 && Last.startsWith(':') && Args.length > 0;
    if (Parts.length !== Pattern.length && !TrailingFromArg) continue;
    const Params: OscParams = {};
    let Matched = true;
    for (let Index = 0; Index < Pattern.length; Index++) {
      const Expected = Pattern[Index]!;
      const Actual =
        Index < Parts.length ? Parts[Index]! : TrailingFromArg ? String(Args[0]) : undefined;
      if (Actual === undefined) {
        Matched = false;
        break;
      }
      if (Expected.startsWith(':')) Params[Expected.slice(1)] = Actual;
      else if (Expected !== Actual) {
        Matched = false;
        break;
      }
    }
    if (Matched) return { Route, Params };
  }
  return null;
}
