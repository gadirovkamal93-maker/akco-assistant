export interface PermissionRequestPayload {
  request_id: string;
  action_name: string;
  description: string;
  parameters: Record<string, unknown>;
  risk_level: string;
}

export interface AgentServerEvent {
  type: 'ready' | 'status' | 'permission_request' | 'response' | 'error' | 'profile_updated';
  entity_state?: string;
  message?: string;
  tokens_used?: number;
  request?: PermissionRequestPayload;
}

export type WsStatus = 'connecting' | 'connected' | 'offline';

export class AgentWsClient {
  private ws: WebSocket | null = null;
  private status: WsStatus = 'offline';
  private readonly url: string;
  private readonly onEvent: (ev: AgentServerEvent) => void;
  private readonly onStatus: (st: WsStatus) => void;

  constructor(
    url: string,
    onEvent: (ev: AgentServerEvent) => void,
    onStatus: (st: WsStatus) => void,
  ) {
    this.url = url;
    this.onEvent = onEvent;
    this.onStatus = onStatus;
  }

  get currentStatus(): WsStatus {
    return this.status;
  }

  connect(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.setStatus('connecting');
    try {
      const ws = new WebSocket(this.url);
      this.ws = ws;
      ws.addEventListener('open', () => this.setStatus('connected'));
      ws.addEventListener('message', (msg) => {
        try {
          const parsed = JSON.parse(String(msg.data)) as AgentServerEvent;
          this.onEvent(parsed);
        } catch {
          // ignore malformed frames
        }
      });
      ws.addEventListener('close', () => {
        if (this.ws === ws) this.ws = null;
        this.setStatus('offline');
      });
      ws.addEventListener('error', () => {
        this.setStatus('offline');
      });
    } catch {
      this.setStatus('offline');
    }
  }

  sendChat(text: string): boolean {
    return this.send({ type: 'chat', text });
  }

  sendPermissionResponse(requestId: string, approved: boolean): boolean {
    return this.send({ type: 'permission_response', request_id: requestId, approved });
  }

  private send(payload: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(payload));
    return true;
  }

  private setStatus(next: WsStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.onStatus(next);
  }
}
