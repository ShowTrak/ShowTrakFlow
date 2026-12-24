// Ambient declarations for the renderer's vendored global libraries that are
// this app's alone. They are loaded via <script> tags (offline, no bundling)
// and referenced as globals.
//
// jQuery ($) is typed via @types/jquery (tsconfig.renderer.json `types:
// ["jquery"]`); Bootstrap and Howler, which ShowTrak Server's renderer loads
// too, by the protocol's shared/src/ui/vendors.d.ts, which the renderer
// configs include. Do not declare those again here.

// ---- Socket.IO client (Web UI only) -----------------------------------------
// Served by the Web UI at /socket.io/socket.io.js. The page's own events are
// typed by its event maps in @showtrak/protocol/flow. The page still treats
// what arrives as untrusted (a host of another version may send something
// else), so its handlers take what they read defensively.

type WebUIServerEvents = import('@showtrak/protocol/flow').WebUIServerToClientEvents;
type WebUIClientEvents = import('@showtrak/protocol/flow').WebUIClientToServerEvents;

interface WebUISocket {
  on<E extends keyof WebUIServerEvents>(event: E, handler: WebUIServerEvents[E]): WebUISocket;
  on(event: 'connect' | 'disconnect' | 'connect_error', handler: () => void): WebUISocket;
  emit<E extends keyof WebUIClientEvents>(
    event: E,
    ...args: Parameters<WebUIClientEvents[E]>
  ): WebUISocket;
  io: { on(event: string, handler: (...args: never[]) => void): void };
  connect(): WebUISocket;
  connected: boolean;
}

declare function io(options?: Record<string, unknown>): WebUISocket;
