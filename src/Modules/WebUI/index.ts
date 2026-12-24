// Web UI: ShowTrak Flow in a browser on the network. For now it is the way in
// and nothing more: the page (dist/WebUI), the passcode, and signing in. What
// the teams will see and do there comes later, so no show data is sent to a
// browser yet, and the socket accepts nothing but a sign-in.
//
// Express serves the page and the shared styling it borrows from the desktop
// UI. Every event and payload of the socket is declared in
// @showtrak/protocol/flow (webui.d.ts), and the Socket.IO server is typed by
// those event maps.
import http from 'http';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import express from 'express';
import { Server as SocketServer, type Socket } from 'socket.io';
import { CreateLogger } from '../Logger';
import { Manager as BroadcastManager } from '../Broadcast';
import { Manager as AppDataManager } from '../AppData';
import { ReplaceFileSync } from '@showtrak/protocol/runtime';
import { Manager as AppSettings, type SettingsManagerShape } from '../SettingsManager';
import type {
  ResultTuple,
  WebUIClientToServerEvents,
  WebUIHello,
  WebUILoginResult,
  WebUIServerToClientEvents,
} from '@showtrak/protocol/flow';
import { DEFAULT_WEBUI_PORT } from '../Config/constants';
import { IsRecord } from '@showtrak/protocol/common';
import { DIST_ROOT } from '../Config/dist-root';
import { Config } from '../Config';

const Logger = CreateLogger('WebUI');

// The Socket.IO server and its sockets, typed by the protocol's event maps: what
// the host may send, and what browsers may send it.
type WebUIServer = SocketServer<WebUIClientToServerEvents, WebUIServerToClientEvents>;
type WebUISocket = Socket<WebUIClientToServerEvents, WebUIServerToClientEvents>;

export interface WebUIOptions {
  Settings?: SettingsManagerShape;
  Broadcast?: {
    emit(Event: string, ...Args: unknown[]): unknown;
    on(Event: string, Handler: (...Args: never[]) => void): unknown;
    off(Event: string, Handler: (...Args: never[]) => void): unknown;
  };
  /** The built app root holding UI/ and WebUI/ (default: dist/). */
  StaticRoot?: string;
  /** Wall clock for the login lockout (tests). */
  Now?: () => number;
  /**
   * Where the sign-in key is kept, so signed-in browsers stay signed in across
   * restarts (default: Storage/webui-session.json). null keeps it in
   * memory only (tests).
   */
  SessionKeyFile?: (() => string) | null;
}

// --- Passcode ------------------------------------------------------------------
// As ShowTrak Server's Web UI: protection plus a 4-digit passcode
// (WEBUI_PASSWORD_PROTECTION_ENABLED / WEBUI_PASSWORD). Anything about the show
// may only ever go to sockets in the AUTHED_ROOM; an unauthenticated socket
// gets 'hello' and nothing else until it logs in.
//
// A browser that enters the passcode is given a sign-in token in return and
// keeps that, never the passcode itself (as Server's Web UI keeps a session
// token): anyone holding the phone cannot read the passcode back out of it, and
// a token sent to some other host answering at the same address is no use
// there. The token is one random key, kept with the install so browsers stay
// signed in across restarts, and replaced whenever the passcode or protection
// changes, which signs every browser out (an old passcode set again does not
// bring old browsers back).
export const AUTHED_ROOM = 'authed';

// A 4-digit passcode is only 10,000 guesses, so failed attempts are limited per
// address, as in Server: this many inside the window locks it out for a while.
export const LOGIN_MAX_FAILURES = 10;
export const LOGIN_WINDOW_MS = 60 * 1000;
export const LOGIN_LOCKOUT_MS = 5 * 60 * 1000;
// Across every address: many devices guessing at once (or one device with many
// addresses) would get through the per-address limit in minutes. Past this
// many failures in the window, passcode sign-ins are paused for everyone
// (browsers already holding a token still get in) and the operator is told.
export const LOGIN_GLOBAL_MAX_FAILURES = 50;
export const LOGIN_GLOBAL_WINDOW_MS = 10 * 60 * 1000;
export const LOGIN_GLOBAL_LOCKOUT_MS = 10 * 60 * 1000;
// Old attempt records are dropped this often, so the map stays small.
const LOGIN_SWEEP_INTERVAL_MS = 10 * 60 * 1000;

interface LoginAttempts {
  Failures: number;
  WindowStart: number;
  LockedUntil: number;
}

// The browser's address for rate limiting. An IPv4 client reaching a dual-stack
// socket shows up as ::ffff:a.b.c.d; it is the same client as a.b.c.d.
export function ClientAddress(Raw: string | undefined | null): string {
  const Address = String(Raw || 'unknown');
  return Address.startsWith('::ffff:') ? Address.slice(7) : Address;
}

// Socket.IO passes an acknowledgement callback as the last argument when the
// browser asked for a reply (anything else there is just what it sent).
function IsAck(Value: unknown): Value is (Result: WebUILoginResult) => void {
  return typeof Value === 'function';
}

// Constant-time comparison (both sides hashed to a fixed width first).
export function PasscodeMatches(Input: string, Expected: string): boolean {
  const A = crypto.createHash('sha256').update(Input, 'utf8').digest();
  const B = crypto.createHash('sha256').update(Expected, 'utf8').digest();
  return crypto.timingSafeEqual(A, B);
}

// The page runs only its own scripts (no inline JS, nothing remote)
// and talks only to this host (Socket.IO over HTTP polling or a WebSocket).
export const WEBUI_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self' ws: wss:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'",
].join('; ');

// The only thing a browser sends is a sign-in (a few bytes); anything bigger is
// refused before Socket.IO buffers it.
const MAX_INBOUND_BYTES = 4096;
// A request that has not sent its headers or finished within these is dropped,
// so a stalled client cannot hold a connection (and a restart or quit) open.
const HEADERS_TIMEOUT_MS = 10_000;
const REQUEST_TIMEOUT_MS = 30_000;
// A port still held by the copy of the app that is closing (an update restart)
// is retried a few times before the Web UI gives up on it.
const LISTEN_RETRY_DELAYS_MS = [500, 1000, 2000];

export function CreateWebUI(Options: WebUIOptions = {}) {
  const Settings = Options.Settings ?? AppSettings;
  const Broadcast = Options.Broadcast ?? BroadcastManager;
  const StaticRoot = Options.StaticRoot ?? DIST_ROOT;

  const SessionKeyFile =
    Options.SessionKeyFile === undefined
      ? () => path.join(AppDataManager.GetStorageDirectory(), 'webui-session.json')
      : Options.SessionKeyFile;

  let HttpServer: http.Server | null = null;
  let IO: WebUIServer | null = null;
  let Bound: { Host: string; Port: number } | null = null;
  let SweepTimer: ReturnType<typeof setInterval> | null = null;
  let AnnouncedCount = -1;
  const Attempts = new Map<string, LoginAttempts>();
  const GlobalFailures: number[] = [];
  let GlobalLockedUntil = 0;
  const Now = Options.Now ?? (() => Date.now());
  let SessionKey: string | null = null;

  // --- Sign-in key ----------------------------------------------------------

  function ReadSessionKey(): string | null {
    if (!SessionKeyFile) return null;
    try {
      const Saved: unknown = JSON.parse(fs.readFileSync(SessionKeyFile(), 'utf8'));
      const Key = IsRecord(Saved) ? Saved.Key : undefined;
      return typeof Key === 'string' && /^[0-9a-f]{48}$/.test(Key) ? Key : null;
    } catch {
      return null;
    }
  }

  function WriteSessionKey(Key: string): void {
    if (!SessionKeyFile) return;
    try {
      ReplaceFileSync(SessionKeyFile(), JSON.stringify({ Key }));
    } catch (Err) {
      // Browsers then sign in again after the next restart; nothing worse.
      Logger.warn('Web UI: could not keep the sign-in key', Err);
    }
  }

  function CurrentSessionKey(): string {
    if (!SessionKey) SessionKey = ReadSessionKey();
    if (!SessionKey) RotateSessionKey();
    return SessionKey!;
  }

  function RotateSessionKey(): void {
    SessionKey = crypto.randomBytes(24).toString('hex');
    WriteSessionKey(SessionKey);
  }

  // Clients are the browsers signed in (all of them, with no passcode).
  const ClientCount = () => (IO ? (IO.of('/').adapter.rooms.get(AUTHED_ROOM)?.size ?? 0) : 0);

  // Sent when the number of clients changes (not on every sign-in).
  function AnnounceClientCount(): void {
    const Count = ClientCount();
    if (Count === AnnouncedCount) return;
    AnnouncedCount = Count;
    IO?.to(AUTHED_ROOM).emit('clients:count', { count: Count });
    Broadcast.emit('WebUI:ClientCount', Count);
  }

  // The passcode in force, or null when the Web UI is open to anyone.
  async function RequiredPasscode(): Promise<string | null> {
    if (!(await Settings.GetValue('WEBUI_PASSWORD_PROTECTION_ENABLED'))) return null;
    const Passcode = String((await Settings.GetValue('WEBUI_PASSWORD')) ?? '').trim();
    return Passcode.length > 0 ? Passcode : null;
  }

  function Admit(Client: WebUISocket): void {
    Client.join(AUTHED_ROOM);
    AnnounceClientCount();
  }

  // Greet a socket: admit it straight away when there is no passcode, otherwise
  // tell it to log in.
  async function Greet(Client: WebUISocket): Promise<void> {
    const Required = (await RequiredPasscode()) !== null;
    const Authed = !Required;
    Client.emit('hello', {
      Name: Config.Application.Name,
      Version: Config.Application.Version,
      PasswordProtection: Required,
      Authed,
    } satisfies WebUIHello);
    if (Authed) Admit(Client);
  }

  function RetryAfter(Address: string): number {
    const At = Now();
    const Record = Attempts.get(Address);
    const Own = Record && Record.LockedUntil > At ? Record.LockedUntil - At : 0;
    const Global = GlobalLockedUntil > At ? GlobalLockedUntil - At : 0;
    return Math.max(Own, Global);
  }

  function RecordFailure(Address: string): void {
    const At = Now();
    let Record = Attempts.get(Address);
    if (!Record || At - Record.WindowStart > LOGIN_WINDOW_MS) {
      Record = { Failures: 0, WindowStart: At, LockedUntil: 0 };
    }
    Record.Failures += 1;
    if (Record.Failures >= LOGIN_MAX_FAILURES) {
      Record = { Failures: 0, WindowStart: At, LockedUntil: At + LOGIN_LOCKOUT_MS };
    }
    Attempts.set(Address, Record);

    while (GlobalFailures.length && At - GlobalFailures[0]! > LOGIN_GLOBAL_WINDOW_MS) {
      GlobalFailures.shift();
    }
    GlobalFailures.push(At);
    if (GlobalFailures.length >= LOGIN_GLOBAL_MAX_FAILURES && GlobalLockedUntil <= At) {
      GlobalFailures.length = 0;
      GlobalLockedUntil = At + LOGIN_GLOBAL_LOCKOUT_MS;
      const Minutes = Math.round(LOGIN_GLOBAL_LOCKOUT_MS / 60000);
      Logger.warn('Web UI: too many wrong passcodes; passcode sign-ins paused');
      Broadcast.emit(
        'Notify',
        `The Web UI has had many wrong passcodes. New sign-ins are paused for ${Minutes} minutes; browsers already signed in are not affected.`,
        'warning',
        15000
      );
    }
  }

  function SweepAttempts(): void {
    const At = Now();
    for (const [Address, Record] of Attempts) {
      if (Record.LockedUntil <= At && At - Record.WindowStart > LOGIN_WINDOW_MS) {
        Attempts.delete(Address);
      }
    }
  }

  function TokenMatches(Token: unknown): boolean {
    if (typeof Token !== 'string' || !Token) return false;
    return PasscodeMatches(Token, CurrentSessionKey());
  }

  async function Login(Client: WebUISocket, Payload: unknown): Promise<WebUILoginResult> {
    const Required = await RequiredPasscode();
    const Signed = (): WebUILoginResult =>
      Required === null ? { ok: true } : { ok: true, token: CurrentSessionKey() };
    // Already signed in (a browser repeating itself): nothing to do, and no
    // second greeting or client count for every repeat.
    if (Client.rooms.has(AUTHED_ROOM)) return Signed();
    if (Required === null) {
      Admit(Client);
      return Signed();
    }
    const Body = Payload && typeof Payload === 'object' ? (Payload as Record<string, unknown>) : {};
    // A token from an earlier sign-in. A wrong one is not a passcode guess
    // (the key is far too long to guess), so it is not counted as one.
    if (Body.token !== undefined) {
      if (TokenMatches(Body.token)) {
        Admit(Client);
        return Signed();
      }
      return { error: 'invalid_password' };
    }
    const Address = ClientAddress(Client.handshake.address);
    const Wait = RetryAfter(Address);
    if (Wait > 0) return { error: 'rate_limited', retryAfterMs: Wait };
    // A string only: anything else (a number, an array) is not a passcode.
    const Raw = Body.password;
    const Given = typeof Raw === 'string' ? Raw.trim() : '';
    if (!PasscodeMatches(Given, Required)) {
      RecordFailure(Address);
      Logger.warn(`Web UI: incorrect passcode from ${Address}`);
      return { error: 'invalid_password' };
    }
    Attempts.delete(Address);
    Admit(Client);
    return Signed();
  }

  // The passcode or protection changed: a new sign-in key, so every browser is
  // signed out and greeted again (and asked for the new passcode).
  const OnAuthChanged = () => {
    RotateSessionKey();
    if (!IO) return;
    const Sockets = [...IO.of('/').sockets.values()];
    for (const Client of Sockets) Client.leave(AUTHED_ROOM);
    AnnounceClientCount();
    for (const Client of Sockets) {
      Greet(Client).catch((Err) => Logger.error('Web UI: re-greeting failed', Err));
    }
  };

  function BuildApp(): express.Express {
    const App = express();
    App.disable('x-powered-by');
    App.use((_Req, Res, Next) => {
      Res.setHeader('X-Content-Type-Options', 'nosniff');
      Res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      Res.setHeader('Referrer-Policy', 'no-referrer');
      Res.setHeader('Content-Security-Policy', WEBUI_CSP);
      Next();
    });
    App.get('/healthz', (_Req, Res) => {
      Res.type('text/plain').send('ok');
    });
    App.get('/api/info', (_Req, Res) => {
      Res.json({ Name: Config.Application.Name, Version: Config.Application.Version });
    });
    // Only the styling the page uses, not the desktop UI's folder.
    for (const Folder of ['css', 'vendors', 'img']) {
      App.use(`/ui/${Folder}`, express.static(path.join(StaticRoot, 'UI', Folder)));
    }
    App.use('/', express.static(path.join(StaticRoot, 'WebUI'), { index: 'index.html' }));
    return App;
  }

  // Start and Stop run one at a time: a restart (a port change) arriving while
  // the boot start is still reading settings must not leave two servers, or
  // report the Web UI's own port as in use.
  let Serial: Promise<unknown> = Promise.resolve();
  function OneAtATime<T>(Fn: () => Promise<T>): Promise<T> {
    const Run = Serial.then(Fn, Fn);
    Serial = Run.catch(() => undefined);
    return Run;
  }

  function Listen(Server: http.Server, Port: number, Host: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const OnError = (Err: Error) => reject(Err);
      Server.once('error', OnError);
      Server.listen(Port, Host, () => {
        Server.off('error', OnError);
        resolve();
      });
    });
  }

  async function StartNow(): Promise<ResultTuple<boolean>> {
    await StopNow();
    if (!(await Settings.GetValue('WEBUI_ENABLED'))) {
      Logger.log('Web UI disabled in settings');
      return [null, false];
    }
    const Port = Number(await Settings.GetValue('WEBUI_PORT')) || DEFAULT_WEBUI_PORT;
    const Host = String((await Settings.GetValue('WEBUI_BIND')) || '0.0.0.0');

    AnnouncedCount = -1;
    const Server = http.createServer(BuildApp());
    Server.headersTimeout = HEADERS_TIMEOUT_MS;
    Server.requestTimeout = REQUEST_TIMEOUT_MS;
    const Sockets: WebUIServer = new SocketServer<
      WebUIClientToServerEvents,
      WebUIServerToClientEvents
    >(Server, {
      maxHttpBufferSize: MAX_INBOUND_BYTES,
    });
    Sockets.on('connection', (Client) => {
      // Listeners before the first await, so a login sent straight back on
      // 'hello' is never dropped.
      Client.on('auth:login', (Payload: unknown, Ack: unknown) => {
        Login(Client, Payload)
          .then((Result) => {
            if (IsAck(Ack)) Ack(Result);
          })
          .catch((Err) => Logger.error('Web UI: login failed', Err));
      });
      Client.on('disconnect', () => setImmediate(AnnounceClientCount));
      Greet(Client).catch((Err) => Logger.error('Web UI: greeting failed', Err));
    });

    try {
      for (let Attempt = 0; ; Attempt++) {
        try {
          await Listen(Server, Port, Host);
          break;
        } catch (Err) {
          const Delay = LISTEN_RETRY_DELAYS_MS[Attempt];
          if ((Err as NodeJS.ErrnoException).code !== 'EADDRINUSE' || Delay === undefined) {
            throw Err;
          }
          Logger.warn(`Web UI port ${Port} is busy; trying again in ${Delay} ms`);
          await new Promise((resolve) => setTimeout(resolve, Delay));
        }
      }
    } catch (Err) {
      Sockets.close();
      const Code = (Err as NodeJS.ErrnoException).code;
      const Message =
        Code === 'EADDRINUSE'
          ? `Web UI port ${Port} is already in use.`
          : Code === 'EADDRNOTAVAIL'
            ? `Web UI bind address ${Host} is not available.`
            : `The Web UI could not start on ${Host}:${Port}.`;
      Logger.error(Message, Err);
      Broadcast.emit('Notify', Message, 'error');
      return [Message, null];
    }

    HttpServer = Server;
    IO = Sockets;
    Bound = { Host, Port: (Server.address() as { port: number }).port };
    Broadcast.on('WebUI:AuthChanged', OnAuthChanged);
    SweepTimer = setInterval(SweepAttempts, LOGIN_SWEEP_INTERVAL_MS);
    SweepTimer.unref?.();
    Logger.success(`Web UI listening on http://${Host}:${Bound.Port}`);
    AnnounceClientCount();
    return [null, true];
  }

  async function StopNow(): Promise<ResultTuple<boolean>> {
    Broadcast.off('WebUI:AuthChanged', OnAuthChanged);
    if (SweepTimer) {
      clearInterval(SweepTimer);
      SweepTimer = null;
    }
    if (!HttpServer || !IO) return [null, true];
    const Closing = IO;
    const ClosingHttp = HttpServer;
    HttpServer = null;
    IO = null;
    Bound = null;
    // Closing Socket.IO closes the HTTP server too, after dropping the sockets.
    // http.Server.close waits for every open connection to go away, so the
    // rest (keep-alive connections, a request a client stopped reading) are
    // cut: otherwise one stalled phone holds up a restart, or the quit.
    const Closed = new Promise<void>((resolve) => Closing.close(() => resolve()));
    ClosingHttp.closeAllConnections();
    await Closed;
    AnnouncedCount = -1;
    Broadcast.emit('WebUI:ClientCount', 0);
    return [null, true];
  }

  const Instance = {
    Start(): Promise<ResultTuple<boolean>> {
      return OneAtATime(StartNow);
    },

    Stop(): Promise<ResultTuple<boolean>> {
      return OneAtATime(StopNow);
    },

    IsRunning(): boolean {
      return HttpServer !== null;
    },

    /** Where it is listening, or null when it is not. */
    Address(): { Host: string; Port: number } | null {
      return Bound ? { ...Bound } : null;
    },

    ClientCount,
  };

  return Instance;
}

export type WebUI = ReturnType<typeof CreateWebUI>;

export const Manager: WebUI = CreateWebUI();
