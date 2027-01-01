/**
 * Action trace + replay.
 *
 * The Agent Core streams structured `trace` events for every turn
 * (turn_started → model_call → tool_call → permission_request → permission_decision
 *  → tool_result → assistant_reply | error). The UI shows them live, can export a
 * finished turn as a portable `akco.replay.v1` JSON file and can play such a file
 * back purely in the browser — no socket, no backend, no access to the machine.
 */

import type { AgentState } from './states';

export const TRACE_STORAGE_KEY = 'akco.traces.v1';
export const REPLAY_FORMAT = 'akco.replay.v1';
export const DEMO_REPLAY_URL = './replays/note-demo.json';

export const TRACE_KINDS = [
  'turn_started',
  'model_call',
  'tool_call',
  'permission_request',
  'permission_decision',
  'tool_result',
  'assistant_reply',
  'error',
] as const;

export type TraceKind = (typeof TRACE_KINDS)[number];
export type TurnOutcome = 'pending' | 'response' | 'error';

export interface TraceStep {
  seq: number;
  /** Epoch milliseconds (server clock). */
  at: number;
  kind: TraceKind;
  text?: string;
  step?: number;
  tool?: string;
  arguments?: Record<string, unknown>;
  call_id?: string;
  request_id?: string;
  action_name?: string;
  parameters?: Record<string, unknown>;
  risk_level?: string;
  approved?: boolean;
  ok?: boolean;
  summary?: string;
  message?: string;
  tokens_used?: number;
  reason?: string;
  diff?: string;
}

/** Wire event: `{ type: 'trace', turn_id, seq, at, kind, ... }`. */
export interface TraceEvent extends TraceStep {
  type: 'trace';
  turn_id: string;
}

export interface TurnTrace {
  id: string;
  prompt: string;
  provider?: string;
  model?: string;
  startedAt: number;
  finishedAt?: number;
  steps: TraceStep[];
  outcome: TurnOutcome;
  reply?: string;
}

/** A step inside a replay file: timing is relative to the previous step. */
export type ReplayStep = Omit<TraceStep, 'at'> & { after: number };

export interface ReplayFile {
  format: typeof REPLAY_FORMAT;
  title: string;
  createdAt: string;
  source: 'recorded' | 'demo' | 'imported';
  provider?: string;
  model?: string;
  prompt: string;
  steps: ReplayStep[];
  finalState: 'response' | 'error';
  reply: string;
}

export interface TraceContext {
  provider?: string;
  model?: string;
}

const MAX_TURNS = 10;
const MAX_STORED_TURNS = 8;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isTraceKind(value: unknown): value is TraceKind {
  return typeof value === 'string' && (TRACE_KINDS as readonly string[]).includes(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Copy only known, well-typed fields from an untrusted step object. */
function sanitizeStepFields(record: Record<string, unknown>): Omit<TraceStep, 'seq' | 'at' | 'kind'> {
  const out: Omit<TraceStep, 'seq' | 'at' | 'kind'> = {};
  if (typeof record.text === 'string') out.text = record.text;
  if (typeof record.step === 'number' && Number.isFinite(record.step)) out.step = record.step;
  if (typeof record.tool === 'string') out.tool = record.tool;
  if (isRecord(record.arguments)) out.arguments = record.arguments;
  if (typeof record.call_id === 'string') out.call_id = record.call_id;
  if (typeof record.request_id === 'string') out.request_id = record.request_id;
  if (typeof record.action_name === 'string') out.action_name = record.action_name;
  if (isRecord(record.parameters)) out.parameters = record.parameters;
  if (typeof record.risk_level === 'string') out.risk_level = record.risk_level;
  if (typeof record.approved === 'boolean') out.approved = record.approved;
  if (typeof record.ok === 'boolean') out.ok = record.ok;
  if (typeof record.summary === 'string') out.summary = record.summary;
  if (typeof record.message === 'string') out.message = record.message;
  if (typeof record.tokens_used === 'number' && Number.isFinite(record.tokens_used)) {
    out.tokens_used = record.tokens_used;
  }
  return out;
}

/** Explicit allow-list so unexpected backend fields never reach the UI or saved files. */
export function stepFromEvent(event: TraceEvent): TraceStep {
  return {
    seq: Number.isFinite(event.seq) ? event.seq : 0,
    at: Number.isFinite(event.at) ? event.at : Date.now(),
    kind: isTraceKind(event.kind) ? event.kind : 'model_call',
    ...sanitizeStepFields(event as unknown as Record<string, unknown>),
  };
}

/** Which entity state a replay step represents. */
export function replayStateForStep(kind: TraceKind): AgentState {
  switch (kind) {
    case 'turn_started':
    case 'model_call':
      return 'thinking';
    case 'tool_call':
    case 'permission_request':
    case 'permission_decision':
    case 'tool_result':
      return 'working';
    case 'assistant_reply':
      return 'response';
    case 'error':
      return 'error';
  }
}

function safeLocalStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export class TraceStore {
  private turns: TurnTrace[] = [];
  private activeId: string | null = null;
  private lastTraceError: { id: string; message: string; at: number } | null = null;

  constructor(private readonly storage: Storage | null = safeLocalStorage()) {
    this.restore();
  }

  /** Turns in chronological order (oldest first). */
  list(): TurnTrace[] {
    return this.turns;
  }

  get active(): TurnTrace | null {
    return this.turns.find((turn) => turn.id === this.activeId) ?? null;
  }

  get pending(): TurnTrace | null {
    for (let i = this.turns.length - 1; i >= 0; i -= 1) {
      if (this.turns[i].outcome === 'pending') return this.turns[i];
    }
    return null;
  }

  /** Add one streamed trace event; creates the turn on first sight and closes it on reply/error. */
  ingest(event: TraceEvent, ctx: TraceContext = {}): TurnTrace {
    const kind = isTraceKind(event.kind) ? event.kind : null;
    if (!kind || typeof event.turn_id !== 'string' || event.turn_id.length === 0) {
      throw new Error('AKCO trace: invalid event');
    }
    let turn = this.turns.find((item) => item.id === event.turn_id);
    if (!turn) {
      turn = {
        id: event.turn_id,
        prompt: '',
        provider: ctx.provider,
        model: ctx.model,
        startedAt: Number.isFinite(event.at) ? event.at : Date.now(),
        steps: [],
        outcome: 'pending',
      };
      this.turns.push(turn);
      this.lastTraceError = null;
    }
    if (ctx.provider && !turn.provider) turn.provider = ctx.provider;
    if (ctx.model && !turn.model) turn.model = ctx.model;

    const step = stepFromEvent({ ...event, kind });
    if (step.kind === 'turn_started' && step.text && !turn.prompt) turn.prompt = step.text;
    if (!turn.steps.some((item) => item.seq === step.seq)) {
      turn.steps.push(step);
      turn.steps.sort((a, b) => a.seq - b.seq);
    }

    if (step.kind === 'assistant_reply') {
      turn.outcome = 'response';
      turn.reply = step.text ?? '';
      turn.finishedAt = step.at;
      this.lastTraceError = null;
    } else if (step.kind === 'error') {
      turn.outcome = 'error';
      turn.reply = step.message ?? '';
      turn.finishedAt = step.at;
      this.lastTraceError = { id: turn.id, message: turn.reply, at: Date.now() };
    }

    this.activeId = turn.id;
    this.trim();
    if (turn.outcome !== 'pending') this.persist();
    return turn;
  }

  /**
   * Close the pending turn with a failure. If the failure was already recorded by a
   * `trace: error` event, reuse that turn instead of creating a duplicate; otherwise
   * (for example a missing API key emits only `error`, no trace) record a local turn.
   */
  failOrRecord(prompt: string, message: string, ctx: TraceContext = {}, at = Date.now()): TurnTrace {
    const pending = this.pending;
    if (pending) {
      if (!pending.steps.some((step) => step.kind === 'error')) {
        const seq = (pending.steps[pending.steps.length - 1]?.seq ?? 0) + 1;
        pending.steps.push({ seq, at, kind: 'error', message });
      }
      pending.outcome = 'error';
      pending.reply = message;
      pending.finishedAt = at;
      this.lastTraceError = null;
      this.persist();
      return pending;
    }

    const recent = this.lastTraceError;
    if (recent && recent.message === message && Date.now() - recent.at < 5000) {
      const existing = this.turns.find((turn) => turn.id === recent.id);
      if (existing) return existing;
    }

    const turn: TurnTrace = {
      id: `local-${at.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      prompt,
      provider: ctx.provider,
      model: ctx.model,
      startedAt: at,
      finishedAt: at,
      steps: [
        { seq: 1, at, kind: 'turn_started', text: prompt },
        { seq: 2, at, kind: 'error', message },
      ],
      outcome: 'error',
      reply: message,
    };
    this.turns.push(turn);
    this.activeId = turn.id;
    this.lastTraceError = null;
    this.trim();
    this.persist();
    return turn;
  }

  /** Safety net for backends/mocks that answer without sending trace events. */
  completeActive(reply: string, at = Date.now()): TurnTrace | null {
    const pending = this.pending;
    if (!pending) return null;
    if (!pending.steps.some((step) => step.kind === 'assistant_reply')) {
      const seq = (pending.steps[pending.steps.length - 1]?.seq ?? 0) + 1;
      pending.steps.push({ seq, at, kind: 'assistant_reply', text: reply });
    }
    pending.outcome = 'response';
    pending.reply = reply;
    pending.finishedAt = at;
    this.lastTraceError = null;
    this.persist();
    return pending;
  }

  clear(): void {
    this.turns = [];
    this.activeId = null;
    this.lastTraceError = null;
    this.persist();
  }

  private trim(): void {
    const overflow = this.turns.length - MAX_TURNS;
    if (overflow > 0) {
      this.turns.splice(0, overflow);
      if (this.activeId && !this.turns.some((turn) => turn.id === this.activeId)) this.activeId = null;
    }
  }

  private persist(): void {
    if (!this.storage) return;
    try {
      const finished = this.turns.filter((turn) => turn.outcome !== 'pending').slice(-MAX_STORED_TURNS);
      this.storage.setItem(TRACE_STORAGE_KEY, JSON.stringify(finished));
    } catch {
      // Storage full / private mode: the in-memory journal still works for this tab.
    }
  }

  private restore(): void {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(TRACE_STORAGE_KEY);
      if (!raw) return;
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      const restored: TurnTrace[] = [];
      for (const item of parsed) {
        const turn = normalizeStoredTurn(item);
        if (turn) restored.push(turn);
      }
      this.turns = restored.slice(-MAX_STORED_TURNS);
    } catch {
      // Corrupted or unavailable storage: start with an empty journal.
    }
  }
}

function normalizeStoredTurn(raw: unknown): TurnTrace | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.length === 0) return null;
  if (raw.outcome !== 'response' && raw.outcome !== 'error') return null;
  if (!Array.isArray(raw.steps) || raw.steps.length === 0) return null;
  const steps: TraceStep[] = [];
  raw.steps.forEach((item, index) => {
    if (!isRecord(item) || !isTraceKind(item.kind)) return;
    steps.push({
      seq: typeof item.seq === 'number' ? item.seq : index + 1,
      at: typeof item.at === 'number' ? item.at : 0,
      kind: item.kind,
      ...sanitizeStepFields(item),
    });
  });
  if (steps.length === 0) return null;
  steps.sort((a, b) => a.seq - b.seq);
  const startedAt = typeof raw.startedAt === 'number' ? raw.startedAt : steps[0].at;
  return {
    id: raw.id,
    prompt: typeof raw.prompt === 'string' ? raw.prompt : '',
    ...(typeof raw.provider === 'string' ? { provider: raw.provider } : {}),
    ...(typeof raw.model === 'string' ? { model: raw.model } : {}),
    startedAt,
    ...(typeof raw.finishedAt === 'number' ? { finishedAt: raw.finishedAt } : {}),
    steps,
    outcome: raw.outcome,
    ...(typeof raw.reply === 'string' ? { reply: raw.reply } : {}),
  };
}

/** Convert a finished live turn into a portable, self-contained replay file. */
export function turnToReplay(turn: TurnTrace, title?: string): ReplayFile | null {
  if (turn.outcome === 'pending' || turn.steps.length === 0) return null;
  const steps: ReplayStep[] = [];
  let previousAt = turn.steps[0].at;
  turn.steps.forEach((step, index) => {
    const { at, ...rest } = step;
    const gap = index === 0 ? 0 : clamp(at - previousAt, 450, 4500);
    previousAt = at;
    steps.push({ ...rest, after: gap });
  });
  const prompt = turn.prompt.trim();
  return {
    format: REPLAY_FORMAT,
    title: title ?? (prompt ? `AKCO: ${prompt.slice(0, 60)}` : 'AKCO: ход агента'),
    createdAt: new Date().toISOString(),
    source: 'recorded',
    ...(turn.provider ? { provider: turn.provider } : {}),
    ...(turn.model ? { model: turn.model } : {}),
    prompt,
    steps,
    finalState: turn.outcome === 'error' ? 'error' : 'response',
    reply: turn.reply ?? '',
  };
}

/** Validate an untrusted replay file (bundled demo or a file saved earlier). */
export function parseReplay(raw: unknown): ReplayFile | null {
  if (!isRecord(raw) || raw.format !== REPLAY_FORMAT) return null;
  if (!Array.isArray(raw.steps) || raw.steps.length === 0) return null;

  const steps: ReplayStep[] = [];
  raw.steps.forEach((item, index) => {
    if (!isRecord(item) || !isTraceKind(item.kind)) return;
    const rawAfter = typeof item.after === 'number' && Number.isFinite(item.after) ? item.after : 900;
    steps.push({
      seq: typeof item.seq === 'number' ? item.seq : index + 1,
      kind: item.kind,
      ...sanitizeStepFields(item),
      after: index === 0 ? 0 : clamp(rawAfter, 0, 15000),
    });
  });
  if (steps.length === 0) return null;

  let reply = typeof raw.reply === 'string' ? raw.reply : '';
  if (!reply) {
    const last = steps[steps.length - 1];
    reply = last.text ?? last.message ?? '';
  }

  const source =
    raw.source === 'recorded' || raw.source === 'demo' || raw.source === 'imported'
      ? raw.source
      : 'imported';

  return {
    format: REPLAY_FORMAT,
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 120) : 'AKCO: реплей',
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
    source,
    ...(typeof raw.provider === 'string' ? { provider: raw.provider } : {}),
    ...(typeof raw.model === 'string' ? { model: raw.model } : {}),
    prompt: typeof raw.prompt === 'string' ? raw.prompt : '',
    steps,
    finalState: raw.finalState === 'error' ? 'error' : 'response',
    reply,
  };
}
