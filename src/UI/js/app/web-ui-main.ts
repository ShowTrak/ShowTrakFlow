// Web UI entry point (bundled into WebUI/app.js): signing in with the passcode,
// and whether the host can be reached. It has nothing to show after that yet:
// add the first view of the scenes here, and what it needs to the host's
// events (src/Modules/WebUI and @showtrak/protocol/flow).
import type { WebUIHello, WebUILoginRequest, WebUILoginResult } from '@showtrak/protocol/flow';

function SetOnline(Online: boolean): void {
  const Status = document.getElementById('CONNECTION_STATUS');
  document.body.classList.toggle('is-offline', !Online);
  if (!Status) return;
  Status.textContent = Online ? 'Connected' : 'Offline';
  Status.className = `web-ui-connection ${Online ? 'is-online' : 'is-offline'}`;
}

// --- Passcode (as ShowTrak Server's Web UI login) -----------------------------

// What the browser keeps after a sign-in: the host's token, never the passcode
// (so it cannot be read back out of a crew phone).
const TOKEN_KEY = 'showtrak-flow:web-ui:token';
const PIN_LENGTH = 4;
let Pin = '';
let Socket: WebUISocket | null = null;

function Stored(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function Store(Value: string | null): void {
  try {
    if (Value === null) window.localStorage.removeItem(TOKEN_KEY);
    else window.localStorage.setItem(TOKEN_KEY, Value);
  } catch {
    // Private browsing may refuse storage: the passcode is then asked each visit.
  }
}

function LoginVisible(): boolean {
  const Overlay = document.getElementById('WEB_LOGIN_OVERLAY');
  return !!Overlay && !Overlay.classList.contains('d-none');
}

function SetLoginError(Message: string): void {
  const Node = document.getElementById('WEB_LOGIN_ERROR');
  if (!Node) return;
  Node.textContent = Message;
  Node.classList.toggle('d-none', !Message);
}

function RenderPin(): void {
  const Dots = document.getElementById('WEB_LOGIN_DOTS');
  if (!Dots) return;
  Dots.classList.toggle('is-empty', Pin.length === 0);
  let Html = '';
  for (let I = 0; I < PIN_LENGTH; I++) {
    Html += `<span class="web-pin-dot${I < Pin.length ? ' is-filled' : ''}"></span>`;
  }
  Dots.innerHTML = Html;
}

function ShowLogin(Visible: boolean): void {
  document.getElementById('WEB_LOGIN_OVERLAY')?.classList.toggle('d-none', !Visible);
  if (Visible) {
    Pin = '';
    RenderPin();
  }
}

// A sign-in answer as the page reads it: any field a WebUILoginResult can
// carry, each optional. A host of another version may answer in some other
// shape (or not at all), which then reads as a failed sign-in.
type FieldName<T> = T extends unknown ? keyof T : never;
type FieldType<T, K extends PropertyKey> = T extends unknown
  ? K extends keyof T
    ? T[K]
    : never
  : never;
type LoginReply = {
  [K in FieldName<WebUILoginResult>]?: FieldType<WebUILoginResult, K>;
};

function SendLogin(
  Credentials: WebUILoginRequest,
  OnReply: (Reply: LoginReply | null | undefined) => void
): void {
  if (!Socket) return;
  Socket.emit('auth:login', Credentials, OnReply);
}

function SubmitPin(): void {
  if (Pin.length < PIN_LENGTH) {
    SetLoginError('Enter the 4 digit passcode.');
    return;
  }
  SendLogin({ password: Pin }, (Reply) => {
    if (Reply && Reply.ok) {
      if (typeof Reply.token === 'string') Store(Reply.token);
      SetLoginError('');
      ShowLogin(false);
      return;
    }
    Pin = '';
    RenderPin();
    SetLoginError(
      Reply && Reply.error === 'rate_limited'
        ? `Too many attempts. Try again in ${Math.ceil((Reply.retryAfterMs ?? 0) / 60000)} minutes.`
        : 'Incorrect passcode. Please try again.'
    );
  });
}

function PinKey(Digit: string): void {
  if (Pin.length >= PIN_LENGTH) return;
  SetLoginError('');
  Pin += Digit;
  RenderPin();
  // A fixed-length code submits itself once complete (after the last dot paints).
  if (Pin.length === PIN_LENGTH) setTimeout(SubmitPin, 120);
}

function WireLogin(): void {
  document.getElementById('WEB_LOGIN_PAD')?.addEventListener('click', (Event) => {
    const Key = (Event.target as HTMLElement | null)?.closest('.web-pin-key');
    if (!Key) return;
    const Action = Key.getAttribute('data-action');
    if (Action === 'submit') return SubmitPin();
    if (Action === 'backspace') {
      SetLoginError('');
      Pin = Pin.slice(0, -1);
      return RenderPin();
    }
    const Digit = Key.getAttribute('data-key');
    if (Digit) PinKey(Digit);
  });
  document.addEventListener('keydown', (Event) => {
    if (!LoginVisible()) return;
    if (Event.key >= '0' && Event.key <= '9') PinKey(Event.key);
    else if (Event.key === 'Backspace') {
      Pin = Pin.slice(0, -1);
      RenderPin();
    } else if (Event.key === 'Enter') SubmitPin();
    else return;
    Event.preventDefault();
  });
}

// The host's greeting: straight in, or a passcode is needed. The token this
// browser was given at its last sign-in is tried first, silently.
function OnHello(Hello: Partial<WebUIHello> | null): void {
  if (!Hello || !Hello.PasswordProtection || Hello.Authed) {
    ShowLogin(false);
    return;
  }
  const Remembered = Stored();
  if (!Remembered) {
    ShowLogin(true);
    return;
  }
  SendLogin({ token: Remembered }, (Reply) => {
    if (Reply && Reply.ok) {
      ShowLogin(false);
      return;
    }
    // A token that no longer works (the passcode changed) is forgotten.
    if (Reply && Reply.error === 'invalid_password') Store(null);
    ShowLogin(true);
    if (Reply && Reply.error === 'rate_limited')
      SetLoginError('Too many attempts. Try again later.');
  });
}

WireLogin();

if (typeof io === 'function') {
  Socket = io({
    transports: ['websocket', 'polling'],
    // Fall back to polling where WebSockets are blocked (some venue Wi-Fi):
    // without this the client only ever tries the first transport.
    tryAllTransports: true,
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10000,
  });
  Socket.on('connect', () => SetOnline(true));
  Socket.on('disconnect', () => SetOnline(false));
  Socket.on('connect_error', () => SetOnline(false));
  Socket.on('hello', (Hello: Partial<WebUIHello> | null) => OnHello(Hello));
}

window.addEventListener('offline', () => SetOnline(false));

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/service-worker.js').catch(() => {});
  });
}
