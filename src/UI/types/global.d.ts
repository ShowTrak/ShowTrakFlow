// Ambient global augmentation for the desktop renderer: `window.API`, the
// preload bridge (src/bridge_main.ts). The contract is FlowAPI, in
// @showtrak/protocol/flow.
import type { FlowAPI } from '@showtrak/protocol/flow';

declare global {
  interface Window {
    API: FlowAPI;
  }
}

export {};
