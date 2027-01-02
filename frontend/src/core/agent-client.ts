/**
 * WebSocket bridge to the local AKCO Agent Core (FastAPI, /ws/agent).
 * The visual prototype stays fully usable in demo mode when the core is offline.
 */

import type { TraceEvent } from './trace';

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected';

export interface VoicePreset {
  id: string;
  label: string;
  description: string;
  speech_rate: number;
  pitch: number;
}

export interface PersonalityPreset {
  id: string;
  label: string;
  style_instruction: string;
  eye_speed?: number;
  blink_interval_sec?: number;
}

export interface VendorOption {
  id: string;
  label: string;
  default_model: string;
  needs_key: boolean;
  /** Список доступных моделей (для Ollama при авто-детекции). */
  models?: string[];
  /** Базовый URL для OpenAI-совместимых провайдеров. */
  base_url?: string;
}

export interface HonorificOption {
  id: string;
  label: string;
}

export interface Presets {
  personalities: PersonalityPreset[];
  voices: VoicePreset[];
  vendors: VendorOption[];
  honorifics: HonorificOption[];
}

export interface ProfileInfo {
  name: string;
  honorific: string;
  language: string;
  personality: string;
  voice: string;
}

export interface InfoEvent {
  type: 'ready' | 'configured';
  entity_state: string;
  message: string;
  voice: VoicePreset;
  personality: PersonalityPreset;
  profile: ProfileInfo;
  provider: string;
  model: string;
  llm_ready: boolean;
  llm_error?: string;
  presets: Presets;
}

export interface PermissionRequestView {
  request_id: string;
  idempotency_key: string;
  action_name: string;
  description: string;
  parameters: Record<string, unknown>;
  risk_level: string;
  /** Why the agent wants this action (tool metadata). */
  reason?: string;
  /** Unified-diff / change preview shown before approval. */
  diff?: string;
}

export type AgentStateEventName = 'thinking' | 'working' | 'response' | 'error' | 'idle' | string;

export type AgentEvent =
  | InfoEvent
  | { type: 'status'; entity_state: AgentStateEventName; tool?: string }
  | { type: 'permission_request'; entity_state?: string; request: PermissionRequestView; idempotency_key?: string }
  | { type: 'response'; entity_state?: string; message: string; tokens_used?: number }
  | { type: 'error'; entity_state?: string; message: string }
  | { type: 'profile_updated'; voice: VoicePreset; personality: PersonalityPreset; profile: ProfileInfo }
  | TraceEvent;

export interface ConfigurePayload {
  vendor: string;
  model?: string;
  api_key?: string;
  base_url?: string;
}

type StatusListener = (status: ConnectionStatus) => void;
type EventListener = (event: AgentEvent) => void;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function resolveAgentUrl(): string {
  const params = new URLSearchParams(window.location.search);
  const fromQuery = params.get('ws');
  if (fromQuery) return fromQuery;
  const fromEnv = import.meta.env.VITE_AKCO_WS_URL;
  if (typeof fromEnv === 'string' && fromEnv.length > 0) return fromEnv;
  // Same-origin WebSocket: Vite proxies /ws to the local core (see vite.config.ts),
  // so dev, preview and HTTPS tunnels all work without mixed-content or CORS issues.
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  if (window.location.host && window.location.protocol.startsWith('http')) {
    return `${proto}//${window.location.host}/ws/agent`;
  }
  return 'ws://127.0.0.1:8000/ws/agent';
}

export class AgentClient {
  readonly url: string;
  private ws: WebSocket | null = null;
  private currentStatus: ConnectionStatus = 'disconnected';
  private readonly statusListeners = new Set<StatusListener>();
  private readonly eventListeners = new Set<EventListener>();
  private retryTimer: number | null = null;
  private retryAttempt = 0;
  private manualClose = false;
  private paused = false;

  constructor(url: string) {
    this.url = url;
  }

  get status(): ConnectionStatus {
    return this.currentStatus;
  }

  get isConnected(): boolean {
    return this.currentStatus === 'connected' && this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  onStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  onEvent(listener: EventListener): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  /** Start connecting (and keep retrying with backoff while the page is open). */
  connect(): void {
    this.manualClose = false;
    this.paused = false;
    this.clearRetry();
    this.open();
  }

  /** Pause in explicit demo mode (`?demo=1`); later connect() calls are still allowed. */
  startPaused(): void {
    this.paused = true;
    this.manualClose = false;
    this.clearRetry();
    this.closeSocket();
    this.setStatus('disconnected');
  }

  /** User-initiated reconnect from the status pill. */
  reconnect(): void {
    this.retryAttempt = 0;
    this.manualClose = false;
    this.paused = false;
    this.clearRetry();
    this.closeSocket();
    this.setStatus('disconnected');
    this.open();
  }

  disconnect(): void {
    this.manualClose = true;
    this.clearRetry();
    this.closeSocket();
    this.setStatus('disconnected');
  }

  send(payload: Record<string, unknown>): boolean {
    if (!this.isConnected || !this.ws) return false;
    try {
      this.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  chat(text: string): boolean {
    return this.send({ type: 'chat', text });
  }

  respondPermission(requestId: string, approved: boolean, idempotencyKey?: string): boolean {
    return this.send({
      type: 'permission_response',
      request_id: requestId,
      approved,
      ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
    });
  }

  updateProfile(patch: { personality?: string; voice?: string; honorific?: string; name?: string }): boolean {
    return this.send({ type: 'update_profile', ...patch });
  }

  configure(config: ConfigurePayload): boolean {
    return this.send({ type: 'configure', ...config });
  }

  private setStatus(next: ConnectionStatus): void {
    if (next === this.currentStatus) return;
    this.currentStatus = next;
    this.statusListeners.forEach((listener) => listener(next));
  }

  private open(): void {
    if (this.paused || this.manualClose) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;

    this.clearRetry();
    this.setStatus('connecting');

    let socket: WebSocket;
    try {
      socket = new WebSocket(this.url);
    } catch {
      this.setStatus('disconnected');
      this.scheduleReconnect();
      return;
    }
    this.ws = socket;

    socket.onopen = () => {
      if (this.ws !== socket) return;
      this.retryAttempt = 0;
      this.setStatus('connected');
    };

    socket.onmessage = (message) => {
      if (this.ws !== socket) return;
      this.handleMessage(message.data);
    };

    socket.onerror = () => {
      // The browser always fires `close` after an error; reconnect logic lives there.
    };

    socket.onclose = () => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.setStatus('disconnected');
      this.scheduleReconnect();
    };
  }

  private closeSocket(): void {
    const socket = this.ws;
    this.ws = null;
    if (!socket) return;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    try {
      socket.close();
    } catch {
      // Already closed.
    }
  }

  private clearRetry(): void {
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.manualClose || this.paused) return;
    this.clearRetry();
    const delay = Math.min(8000, 750 * 2 ** Math.min(this.retryAttempt, 4));
    this.retryAttempt += 1;
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = null;
      this.open();
    }, delay);
  }

  private handleMessage(raw: unknown): void {
    if (typeof raw !== 'string') return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    if (!isRecord(parsed) || typeof parsed.type !== 'string') return;
    this.eventListeners.forEach((listener) => listener(parsed as unknown as AgentEvent));
  }
}
