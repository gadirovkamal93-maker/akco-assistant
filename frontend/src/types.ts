import type { AgentState } from './core/states';
import type { HapticKind } from './core/haptics';
import type { ConnectionStatus } from './core/agent-client';

/**
 * Public bridge for the future native shell / Python sidecar.
 * Every method is safe to call from the console or injected script.
 */
export interface AkcoPublicApi {
  version: string;
  /** Switch the agent state (1 of the 7 canonical states). Returns false for unknown ids. */
  setState(id: string): boolean;
  getState(): AgentState;
  /** Push real microphone/VAD loudness in 0..1 while `listening` is active. */
  pushAudioLevel(level: number): void;
  /** Fire a semantic haptic pulse via window.AKCO_NATIVE or the Web Vibration API. */
  fireHaptic(kind: HapticKind): void;
  getDiagnostics(): {
    state: AgentState;
    reducedMotion: boolean;
    hapticsSupported: boolean;
    lastHaptic: { kind: HapticKind; at: number; transport: 'native' | 'vibration' | 'none' };
    transitions: number;
    /** Live link to the local Agent Core (`?demo=1` keeps this `disconnected`). */
    connection: ConnectionStatus;
  };
}

declare global {
  interface Window {
    AKCO?: AkcoPublicApi;
  }
}

export {};
