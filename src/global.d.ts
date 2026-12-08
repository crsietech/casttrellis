import type { WirelessDebugAPI } from './types/ipc';

declare global {
  interface Window {
    wirelessDebug: WirelessDebugAPI;
  }
}
