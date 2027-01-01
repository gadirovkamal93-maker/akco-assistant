export type TraceStage = 'request' | 'model' | 'tool' | 'permission' | 'result' | 'reply';

export interface TraceEvent {
  at: string;
  stage: TraceStage;
  detail: string;
}

export interface AkcoReplayBundle {
  schema: 'akco.replay.v1';
  createdAt: string;
  events: TraceEvent[];
}

const STORAGE_KEY = 'akco.trace.v1';

export const DEMO_REPLAY_EVENTS: TraceEvent[] = [
  { at: '00:00.0', stage: 'request', detail: 'Запрос: «Сохрани заметку о созвоне на 17:00»' },
  { at: '00:00.4', stage: 'model', detail: 'Модель выбрала инструмент save_voice_note' },
  { at: '00:00.8', stage: 'tool', detail: 'Валидация пути ~/Documents/AKCO_Notes/meeting.md' },
  { at: '00:01.1', stage: 'permission', detail: 'Confirm Gate: владелец подтвердил запись (CONFIRM)' },
  { at: '00:01.6', stage: 'result', detail: 'Заметка сохранена локально (audit_log обновлён)' },
  { at: '00:02.0', stage: 'reply', detail: 'Mister Kamal, заметка о созвоне на 17:00 сохранена.' },
];

export class ActionTraceStore {
  private events: TraceEvent[] = [];

  constructor() {
    this.load();
  }

  record(stage: TraceStage, detail: string): TraceEvent {
    const ev: TraceEvent = {
      at: new Date().toISOString(),
      stage,
      detail,
    };
    this.events.push(ev);
    if (this.events.length > 100) this.events = this.events.slice(-100);
    this.save();
    return ev;
  }

  list(): TraceEvent[] {
    return [...this.events];
  }

  exportBundle(): AkcoReplayBundle {
    return {
      schema: 'akco.replay.v1',
      createdAt: new Date().toISOString(),
      events: this.list(),
    };
  }

  private save(): void {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.events));
    } catch {
      // ignore storage quota errors
    }
  }

  private load(): void {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) this.events = parsed;
      }
    } catch {
      this.events = [];
    }
  }
}
