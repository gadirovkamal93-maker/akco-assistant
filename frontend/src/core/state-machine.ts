import type { AgentState } from './states';

export type TransitionReason = 'user' | 'demo' | 'native' | 'idle-timeout' | 'agent';

export interface StateChangeEvent {
  type: 'change';
  from: AgentState;
  to: AgentState;
  reason: TransitionReason;
  at: number;
}

type Listener = (event: StateChangeEvent) => void;

/**
 * Small, framework-free finite state machine.
 * It is intentionally the only place that decides what the agent "is doing",
 * so the 3D scene, the UI and haptics never drift apart.
 */
export class AgentStateMachine {
  private _current: AgentState;
  private listeners = new Set<Listener>();
  private history: StateChangeEvent[] = [];

  constructor(initial: AgentState = 'idle') {
    this._current = initial;
  }

  get current(): AgentState {
    return this._current;
  }

  get previousEvents(): readonly StateChangeEvent[] {
    return this.history;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  transition(to: AgentState, reason: TransitionReason = 'user'): boolean {
    if (to === this._current) return false;
    const event: StateChangeEvent = {
      type: 'change',
      from: this._current,
      to,
      reason,
      at: performance.now(),
    };
    this._current = to;
    this.history.push(event);
    if (this.history.length > 32) this.history.shift();
    this.listeners.forEach((listener) => listener(event));
    return true;
  }
}
