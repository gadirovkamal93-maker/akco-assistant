import type { AgentState } from './states';

/**
 * Haptic vocabulary shared by web, iOS and Android shells.
 * Values are durations in milliseconds; zeros are pauses.
 * Native shells receive the semantic kind (preferred) or the pattern.
 */
export type HapticKind =
  | 'tap'
  | 'press'
  | 'release'
  | 'select'
  | 'wake'
  | 'listening'
  | 'thinking'
  | 'working'
  | 'success'
  | 'error'
  | 'sleep';

export const HAPTIC_PATTERNS: Record<HapticKind, readonly number[]> = {
  tap: [7],
  press: [6],
  release: [4],
  select: [9],
  wake: [8, 28, 14],
  listening: [10, 44, 10],
  thinking: [6, 36, 12],
  working: [9, 38, 9],
  success: [10, 56, 18],
  error: [18, 42, 24],
  sleep: [20],
};

/** Runtime list of valid haptic kinds (used to validate bridge calls). */
export const HAPTIC_KINDS = Object.keys(HAPTIC_PATTERNS) as HapticKind[];

/** Scenario map: what the user feels when the agent enters a state. */
export const STATE_HAPTICS: Record<AgentState, HapticKind> = {
  idle: 'tap',
  listening: 'listening',
  thinking: 'thinking',
  working: 'working',
  response: 'success',
  error: 'error',
  sleep: 'sleep',
};

interface NativeHapticBridge {
  haptic?: (kind: HapticKind, pattern: readonly number[]) => void;
}

declare global {
  interface Window {
    AKCO_NATIVE?: NativeHapticBridge & Record<string, unknown>;
  }
}

/**
 * Web fallback uses the Vibration API where it exists (Android Chrome,
 * some WebViews); iOS Safari does not expose it, so the native shell must
 * implement `window.AKCO_NATIVE.haptic` (UIImpactFeedbackGenerator /
 * UINotificationFeedbackGenerator on iOS, VibrationEffect on Android).
 */
export class Haptics {
  private _supported = false;
  private _last: { kind: HapticKind; at: number; transport: 'native' | 'vibration' | 'none' } = {
    kind: 'tap',
    at: 0,
    transport: 'none',
  };
  enabled = true;

  constructor() {
    this._supported = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
  }

  get supported(): boolean {
    return this._supported || typeof window.AKCO_NATIVE?.haptic === 'function';
  }

  get last() {
    return this._last;
  }

  fire(kind: HapticKind): void {
    if (!this.enabled) return;
    const pattern = HAPTIC_PATTERNS[kind];
    const native = window.AKCO_NATIVE?.haptic;
    const now = performance.now();

    if (typeof native === 'function') {
      try {
        native(kind, pattern);
        this._last = { kind, at: now, transport: 'native' };
        return;
      } catch {
        // Fall through to the web implementation.
      }
    }

    // Browsers reject navigator.vibrate until the user has interacted with the
    // page (and log a console error). Replays and auto-demos may fire haptics
    // before any gesture, so skip vibration quietly in that case.
    const activation = (navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } }).userActivation;
    if (this._supported && (!activation || activation.hasBeenActive !== false)) {
      try {
        navigator.vibrate([...pattern]);
        this._last = { kind, at: now, transport: 'vibration' };
        return;
      } catch {
        // Ignore: vibration can be blocked by permissions / user settings.
      }
    }

    this._last = { kind, at: now, transport: 'none' };
  }
}
