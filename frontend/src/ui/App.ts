import {
  CYCLE_ORDER,
  KEY_TO_STATE,
  MODE_STATES,
  PRIMARY_STATES,
  STATES,
  isAgentState,
  type AgentState,
} from '../core/states';
import type { AgentStateMachine, StateChangeEvent, TransitionReason } from '../core/state-machine';
import { STATE_HAPTICS, type Haptics } from '../core/haptics';
import { AgentWsClient, type AgentServerEvent, type PermissionRequestPayload, type WsStatus } from '../core/ws-client';
import { ActionTraceStore, DEMO_REPLAY_EVENTS } from '../core/trace';
import type { AkcoScene } from '../scene/AkcoScene';
import { ICONS, LOGO_MARK } from './icons';

interface AppDeps {
  fsm: AgentStateMachine;
  scene: AkcoScene;
  haptics: Haptics;
}

const STATE_META: Record<AgentState, string> = {
  idle: 'Готов услышать',
  listening: 'Микрофон · демо-режим',
  thinking: 'Строит план',
  working: 'Выполняет шаги',
  response: 'Ответ готов',
  error: 'Нужно повторить',
  sleep: 'Микрофон выключен',
};

function q<T extends Element>(root: ParentNode, selector: string): T {
  const el = root.querySelector(selector);
  if (!el) throw new Error(`AKCO UI: missing element ${selector}`);
  return el as T;
}

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

function railButton(id: AgentState): string {
  const s = STATES[id];
  const mode = s.group === 'mode';
  const icon = id === 'working' ? ICONS.working : id === 'sleep' ? ICONS.moon : '';
  return `
    <button class="rail-item${mode ? ' rail-item--mode' : ''}" type="button" data-state="${id}" aria-pressed="false">
      <span class="rail-item__num">${s.num}</span>
      ${icon ? `<span class="rail-item__icon">${icon}</span>` : ''}
      <span class="rail-item__label">${s.railLabel}</span>
      <span class="rail-item__dot" aria-hidden="true"></span>
    </button>`;
}

const TEMPLATE = `
<div class="app" data-app data-state="idle">
  <header class="topbar">
    <div class="brand" aria-label="AKCO — Personal Intelligence System">
      ${LOGO_MARK}
      <span class="brand__word">AKCO</span>
      <span class="brand__divider" aria-hidden="true"></span>
      <span class="brand__sub">Personal Intelligence System</span>
    </div>
    <div class="topbar__actions">
      <span class="demo-pill" data-conn-pill title="Статус подключения к backend /ws/agent">
        <i class="demo-pill__dot" aria-hidden="true"></i>
        <span data-conn-text>Демо-прототип</span>
      </span>
      <button class="glass-icon" type="button" data-rail-toggle aria-label="Показать состояния" aria-expanded="true" title="Состояния">
        ${ICONS.panel}
      </button>
      <button class="glass-icon" type="button" data-sleep-toggle aria-label="Погрузить в глубокий сон" title="Глубокий сон">
        ${ICONS.moon}
      </button>
    </div>
  </header>

  <section class="editorial" aria-live="polite" aria-atomic="true">
    <div class="editorial__eyebrow">
      <span class="editorial__rule" aria-hidden="true"></span>
      <span data-eyebrow>Состояние 01 · Покой</span>
    </div>
    <h1 class="editorial__title" data-title>Покой</h1>
    <p class="editorial__desc" data-desc></p>
    <div class="editorial__meta" data-meta data-state="idle">
      <span class="meta-pulse" aria-hidden="true"><i></i><i></i><i></i></span>
      <span data-meta-text>Готов услышать</span>
    </div>
  </section>

  <aside class="state-rail" data-rail aria-label="Состояния агента">
    <div class="rail__head">
      <span class="rail__title">Состояния</span>
      <span class="rail__badge">демо</span>
    </div>
    <span class="rail__lens" data-lens aria-hidden="true"></span>
    <div class="rail__list" role="group" aria-label="Основные состояния">
      ${PRIMARY_STATES.map(railButton).join('')}
    </div>
    <div class="rail__section" aria-hidden="true">Режимы</div>
    <div class="rail__list rail__list--modes" role="group" aria-label="Режимы">
      ${MODE_STATES.map(railButton).join('')}
    </div>
    <div class="rail__foot" aria-hidden="true">
      <span><kbd>1</kbd>–<kbd>5</kbd> состояния</span>
      <span><kbd>W</kbd> работа</span>
      <span><kbd>0</kbd> сон</span>
    </div>
  </aside>
  <button class="rail-backdrop" type="button" data-rail-backdrop tabindex="-1" aria-label="Закрыть список состояний"></button>

  <section class="composer" aria-label="Запрос к Аксо">
    <div class="reply" data-reply aria-live="polite">
      <div class="reply__top">
        <span class="reply__label" data-reply-label>Ответ Аксо</span>
        <div class="reply__actions">
          <button class="reply__export" type="button" data-export-trace title="Экспортировать трассировку akco.replay.v1">JSON</button>
          <button class="reply__close" type="button" data-reply-close aria-label="Закрыть ответ">
            ${ICONS.close}
          </button>
        </div>
      </div>
      <p class="reply__user" data-reply-user hidden></p>
      <p class="reply__text" data-reply-text></p>
      <div class="perm-card" data-perm-card hidden>
        <p class="perm-card__desc" data-perm-desc></p>
        <div class="perm-card__btns">
          <button class="perm-card__btn perm-card__btn--allow" type="button" data-perm-allow>Разрешить</button>
          <button class="perm-card__btn perm-card__btn--deny" type="button" data-perm-deny>Отклонить</button>
        </div>
      </div>
      <div class="reply__typing" data-typing aria-hidden="true">
        <span></span><span></span><span></span>
        <em>Аксо собирает ответ…</em>
      </div>
    </div>
    <form class="dock" data-dock data-form autocomplete="off" novalidate>
      <button class="dock__mic" type="button" data-mic aria-label="Начать слушать (демо)" aria-pressed="false" title="Слушать (демо)">
        ${ICONS.mic}
      </button>
      <label class="dock__field">
        <span class="sr-only">Сообщение для Аксо</span>
        <input data-input type="text" name="prompt" placeholder="Спросите Аксо…" maxlength="280" autocomplete="off" spellcheck="false" />
      </label>
      <span class="dock__enter" aria-hidden="true">↵</span>
      <button class="dock__send" type="submit" data-send aria-label="Отправить запрос" disabled>
        ${ICONS.arrowUp}
      </button>
    </form>
    <p class="footnote">Демо: голос и модель не подключены · <span>1–5</span> — состояния</p>
  </section>
</div>`;

export class App {
  readonly root: HTMLElement;
  private readonly fsm: AgentStateMachine;
  private readonly scene: AkcoScene;
  private readonly haptics: Haptics;

  private readonly appEl: HTMLElement;
  private readonly railEl: HTMLElement;
  private readonly lensEl: HTMLElement;
  private readonly eyebrowEl: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly descEl: HTMLElement;
  private readonly metaEl: HTMLElement;
  private readonly metaTextEl: HTMLElement;
  private readonly connTextEl: HTMLElement;
  private readonly replyLabelEl: HTMLElement;
  private readonly replyEl: HTMLElement;
  private readonly replyUserEl: HTMLElement;
  private readonly replyTextEl: HTMLElement;
  private readonly replyCloseEl: HTMLButtonElement;
  private readonly exportTraceEl: HTMLButtonElement;
  private readonly permCardEl: HTMLElement;
  private readonly permDescEl: HTMLElement;
  private readonly permAllowEl: HTMLButtonElement;
  private readonly permDenyEl: HTMLButtonElement;
  private readonly dockEl: HTMLElement;
  private readonly formEl: HTMLFormElement;
  private readonly inputEl: HTMLInputElement;
  private readonly micEl: HTMLButtonElement;
  private readonly sendEl: HTMLButtonElement;
  private readonly railToggleEl: HTMLButtonElement;
  private readonly railBackdropEl: HTMLButtonElement;
  private readonly sleepBtnEl: HTMLButtonElement;
  private readonly stateButtons = new Map<AgentState, HTMLButtonElement>();

  private readonly wsClient: AgentWsClient;
  private readonly traceStore = new ActionTraceStore();
  private pendingPerm: PermissionRequestPayload | null = null;
  private railOpen = false;
  private prefersReducedMotion = false;
  private timers: number[] = [];
  private pipelineRun = 0;
  private pipelineActive = false;
  private replyVisible = false;
  private replyHasUserText = false;

  constructor(root: HTMLElement, deps: AppDeps) {
    this.root = root;
    this.fsm = deps.fsm;
    this.scene = deps.scene;
    this.haptics = deps.haptics;

    root.innerHTML = TEMPLATE;

    this.appEl = q<HTMLElement>(root, '[data-app]');
    this.railEl = q<HTMLElement>(root, '[data-rail]');
    this.lensEl = q<HTMLElement>(root, '[data-lens]');
    this.eyebrowEl = q<HTMLElement>(root, '[data-eyebrow]');
    this.titleEl = q<HTMLElement>(root, '[data-title]');
    this.descEl = q<HTMLElement>(root, '[data-desc]');
    this.metaEl = q<HTMLElement>(root, '[data-meta]');
    this.metaTextEl = q<HTMLElement>(root, '[data-meta-text]');
    this.connTextEl = q<HTMLElement>(root, '[data-conn-text]');
    this.replyLabelEl = q<HTMLElement>(root, '[data-reply-label]');
    this.replyEl = q<HTMLElement>(root, '[data-reply]');
    this.replyUserEl = q<HTMLElement>(root, '[data-reply-user]');
    this.replyTextEl = q<HTMLElement>(root, '[data-reply-text]');
    this.replyCloseEl = q<HTMLButtonElement>(root, '[data-reply-close]');
    this.exportTraceEl = q<HTMLButtonElement>(root, '[data-export-trace]');
    this.permCardEl = q<HTMLElement>(root, '[data-perm-card]');
    this.permDescEl = q<HTMLElement>(root, '[data-perm-desc]');
    this.permAllowEl = q<HTMLButtonElement>(root, '[data-perm-allow]');
    this.permDenyEl = q<HTMLButtonElement>(root, '[data-perm-deny]');
    this.dockEl = q<HTMLElement>(root, '[data-dock]');
    this.formEl = q<HTMLFormElement>(root, '[data-form]');
    this.inputEl = q<HTMLInputElement>(root, '[data-input]');
    this.micEl = q<HTMLButtonElement>(root, '[data-mic]');
    this.sendEl = q<HTMLButtonElement>(root, '[data-send]');
    this.railToggleEl = q<HTMLButtonElement>(root, '[data-rail-toggle]');
    this.railBackdropEl = q<HTMLButtonElement>(root, '[data-rail-backdrop]');
    this.sleepBtnEl = q<HTMLButtonElement>(root, '[data-sleep-toggle]');

    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl =
      (import.meta.env.VITE_AKCO_WS_URL as string | undefined) ||
      `${wsProto}//${window.location.hostname || '127.0.0.1'}:8000/ws/agent`;
    this.wsClient = new AgentWsClient(wsUrl, this.onWsEvent, this.onWsStatus);

    root.querySelectorAll<HTMLButtonElement>('.rail-item').forEach((btn) => {
      const id = btn.dataset.state;
      if (!id || !isAgentState(id)) return;
      this.stateButtons.set(id, btn);
      btn.addEventListener('click', () => this.selectState(id, 'user', true));
    });

    this.formEl.addEventListener('submit', this.onSubmit);
    this.inputEl.addEventListener('input', this.updateSendState);
    this.micEl.addEventListener('click', this.onMicClick);
    this.replyCloseEl.addEventListener('click', this.onReplyClose);
    this.exportTraceEl.addEventListener('click', this.onExportTrace);
    this.permAllowEl.addEventListener('click', () => this.resolvePermission(true));
    this.permDenyEl.addEventListener('click', () => this.resolvePermission(false));
    this.railToggleEl.addEventListener('click', this.onRailToggle);
    this.sleepBtnEl.addEventListener('click', this.onSleepToggle);
    this.railBackdropEl.addEventListener('click', () => this.closeRail(true));
    window.addEventListener('keydown', this.onKeyDown);
    this.dockEl.addEventListener('pointermove', this.onDockPointerMove, { passive: true });

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.prefersReducedMotion = motionQuery.matches;
    motionQuery.addEventListener('change', (e) => {
      this.prefersReducedMotion = e.matches;
      this.scene.setReducedMotion(e.matches);
    });

    // Initial rail: open on wide desktops only.
    this.setRail(window.matchMedia('(min-width: 1280px)').matches, false);
    window.addEventListener('resize', this.onResize, { passive: true });
    if (document.fonts?.ready) {
      void document.fonts.ready.then(() => this.updateLens());
    }

    // React to every FSM transition (from UI, keyboard, demo pipeline or native bridge).
    this.fsm.subscribe(this.onStateChange);

    this.renderState(this.fsm.current, this.fsm.current, false);
    this.updateSendState();
    requestAnimationFrame(() => this.updateLens());

    const params = new URLSearchParams(window.location.search);
    if (params.get('replay') === 'demo') {
      this.runDemoReplay();
    } else {
      this.wsClient.connect();
    }
  }

  // ── Public controls (used by the FSM and window.AKCO) ─────────────────────

  go(id: AgentState, reason: TransitionReason = 'user'): boolean {
    return this.fsm.transition(id, reason);
  }

  cancelAllDemoWork(): void {
    this.cancelDemo(true);
  }

  // ── FSM subscription ──────────────────────────────────────────────────────

  private onStateChange = (event: StateChangeEvent): void => {
    this.scene.setState(event.from, event.to);
    this.haptics.fire(STATE_HAPTICS[event.to]);
    this.renderState(event.to, event.from, true);
    // If the state was changed from outside the demo pipeline (native bridge,
    // keyboard), make sure stale timers cannot fire afterwards. When the
    // pipeline itself moves to thinking/working/response it owns the timers.
    if (event.reason !== 'demo' && this.pipelineActive) {
      this.cancelTimers();
      this.pipelineActive = false;
      this.hideReply();
    }
    if (event.to === 'listening' && event.reason !== 'demo') {
      // Native or keyboard-driven listening resets any pending reply visuals.
      this.cancelDemo(true);
    }
    if (event.to === 'sleep') {
      this.cancelDemo(true);
      this.inputEl.blur();
    }
  };

  private renderState(state: AgentState, _prev: AgentState, animate: boolean): void {
    const def = STATES[state];
    const wasVisible = this.replyVisible;

    this.appEl.dataset.state = state;
    document.documentElement.dataset.state = state;
    this.appEl.style.setProperty('--state-accent', def.accent);
    this.eyebrowEl.textContent = def.eyebrow;
    this.titleEl.textContent = def.title;
    this.descEl.textContent = def.description;
    this.metaEl.dataset.state = state;
    this.metaTextEl.textContent = STATE_META[state];
    this.railEl.style.setProperty('--state-accent', def.accent);

    this.stateButtons.forEach((btn, id) => {
      const active = id === state;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const sleeping = state === 'sleep';
    const sleepLabel = sleeping ? 'Разбудить Аксо' : 'Погрузить в глубокий сон';
    this.sleepBtnEl.setAttribute('aria-label', sleepLabel);
    this.sleepBtnEl.title = sleeping ? 'Разбудить' : 'Глубокий сон';
    this.sleepBtnEl.classList.toggle('is-active', sleeping);
    this.sleepBtnEl.setAttribute('aria-pressed', String(sleeping));

    this.updateDockState(state);
    this.updateLens();

    if (animate && !this.prefersReducedMotion) this.animateEditorial();
    if (state !== 'response' && wasVisible && !this.pipelineActive) {
      // Leaving Response through the rail / keys / native bridge hides the demo answer.
      this.hideReply();
    }
  }

  private animateEditorial(): void {
    const easing = 'cubic-bezier(0.16, 1, 0.3, 1)';
    this.eyebrowEl.animate(
      [
        { opacity: 0, transform: 'translateY(6px)' },
        { opacity: 1, transform: 'translateY(0)' },
      ],
      { duration: 520, easing, fill: 'backwards' },
    );
    this.titleEl.animate(
      [
        { opacity: 0, transform: 'translateY(18px)', filter: 'blur(10px)' },
        { opacity: 1, transform: 'translateY(0)', filter: 'blur(0)' },
      ],
      { duration: 760, delay: 30, easing, fill: 'backwards' },
    );
    this.descEl.animate(
      [
        { opacity: 0, transform: 'translateY(10px)', filter: 'blur(5px)' },
        { opacity: 1, transform: 'translateY(0)', filter: 'blur(0)' },
      ],
      { duration: 700, delay: 110, easing, fill: 'backwards' },
    );
    this.metaEl.animate(
      [
        { opacity: 0, transform: 'translateY(6px)' },
        { opacity: 1, transform: 'translateY(0)' },
      ],
      { duration: 560, delay: 190, easing, fill: 'backwards' },
    );
  }

  private updateLens(): void {
    let active: HTMLButtonElement | undefined;
    for (const [id, btn] of this.stateButtons) {
      if (id === this.fsm.current) active = btn;
    }
    if (!active) return;
    const railRect = this.railEl.getBoundingClientRect();
    const rect = active.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const y = rect.top - railRect.top + this.railEl.scrollTop;
    this.lensEl.style.height = `${rect.height}px`;
    this.lensEl.style.transform = `translate3d(0, ${y}px, 0)`;
    this.lensEl.style.opacity = '1';
    this.lensEl.dataset.tone = this.fsm.current === 'error' ? 'error' : 'default';
    this.lensEl.dataset.state = this.fsm.current;
  }

  // ── Dock / reply ──────────────────────────────────────────────────────────

  private updateDockState(state: AgentState): void {
    const listening = state === 'listening';
    this.dockEl.dataset.state = state;
    this.micEl.classList.toggle('is-active', listening);
    this.micEl.setAttribute('aria-pressed', String(listening));
    this.micEl.setAttribute('aria-label', listening ? 'Завершить прослушивание (демо)' : 'Начать слушать (демо)');
    this.micEl.title = listening ? 'Завершить и получить демо-ответ' : 'Слушать (демо)';
    this.inputEl.placeholder = listening ? 'Говорите — я слушаю…' : 'Спросите Аксо…';
  }

  private updateSendState = (): void => {
    const hasText = this.inputEl.value.trim().length > 0;
    this.sendEl.disabled = !hasText;
    this.dockEl.classList.toggle('has-text', hasText);
  };

  private onDockPointerMove = (e: PointerEvent): void => {
    const rect = this.dockEl.getBoundingClientRect();
    this.dockEl.style.setProperty('--mx', `${e.clientX - rect.left}px`);
    this.dockEl.style.setProperty('--my', `${e.clientY - rect.top}px`);
  };

  private showReplyPending(userText?: string): void {
    this.replyVisible = true;
    this.replyHasUserText = Boolean(userText);
    this.replyEl.classList.add('is-visible', 'is-pending');
    this.replyUserEl.hidden = !userText;
    this.replyUserEl.textContent = userText ? `«${truncate(userText, 140)}»` : '';
    this.replyTextEl.textContent = '';
  }

  private showReplyFinal(userText?: string): void {
    this.replyVisible = true;
    const text = userText
      ? `Запрос «${truncate(userText, 64)}» принят. Это визуальный прототип Аксо: модель, память и инструменты ещё не подключены, поэтому ответ здесь демонстрационный.`
      : 'Слышу вас. Это визуальный прототип Аксо: распознавание речи, модель и инструменты ещё не подключены — показан только сценарий «Слушает → Думает → Работает → Ответ».';
    this.replyEl.classList.remove('is-pending');
    this.replyEl.classList.add('is-visible');
    this.replyUserEl.hidden = !this.replyHasUserText;
    this.replyTextEl.textContent = text;
    if (!this.prefersReducedMotion) {
      this.replyTextEl.animate(
        [
          { opacity: 0, transform: 'translateY(6px)', filter: 'blur(4px)' },
          { opacity: 1, transform: 'translateY(0)', filter: 'blur(0)' },
        ],
        { duration: 520, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'backwards' },
      );
    }
  }

  private hideReply(): void {
    this.replyVisible = false;
    this.replyHasUserText = false;
    this.replyEl.classList.remove('is-visible', 'is-pending');
  }

  private onReplyClose = (): void => {
    this.haptics.fire('tap');
    this.hideReply();
    if (this.fsm.current === 'response') this.go('idle', 'user');
  };

  // ── Demo pipeline ─────────────────────────────────────────────────────────

  private addTimer(fn: () => void, ms: number): void {
    const id = window.setTimeout(() => {
      this.timers = this.timers.filter((t) => t !== id);
      fn();
    }, ms);
    this.timers.push(id);
  }

  private cancelTimers(): void {
    for (const id of this.timers) window.clearTimeout(id);
    this.timers = [];
  }

  private cancelDemo(hideReply: boolean): void {
    this.pipelineRun++;
    this.pipelineActive = false;
    this.cancelTimers();
    if (hideReply) this.hideReply();
  }

  private runPipeline(opts: { userText?: string } = {}): void {
    this.cancelDemo(false);
    this.pipelineActive = true;
    const runId = ++this.pipelineRun;
    const userText = opts.userText;

    this.showReplyPending(userText);
    this.go('thinking', 'demo');

    const thinkMs = 1350;
    const workMs = 1350;

    this.addTimer(() => {
      if (runId !== this.pipelineRun) return;
      this.go('working', 'demo');
    }, thinkMs);

    this.addTimer(() => {
      if (runId !== this.pipelineRun) return;
      this.pipelineActive = false;
      this.go('response', 'demo');
      this.showReplyFinal(userText);
    }, thinkMs + workMs);
  }

  private onWsStatus = (status: WsStatus): void => {
    this.connTextEl.textContent =
      status === 'connected' ? 'Онлайн · /ws/agent' : status === 'connecting' ? 'Подключение…' : 'Демо-прототип';
  };

  private onWsEvent = (ev: AgentServerEvent): void => {
    if (ev.type === 'ready') {
      this.traceStore.record('result', ev.message || 'Backend ready');
      return;
    }
    if (ev.type === 'status') {
      const next = ev.entity_state && isAgentState(ev.entity_state) ? ev.entity_state : 'thinking';
      this.traceStore.record('model', `Состояние: ${next}`);
      this.go(next, 'native');
      return;
    }
    if (ev.type === 'permission_request' && ev.request) {
      this.pendingPerm = ev.request;
      this.permDescEl.textContent = ev.request.description;
      this.permCardEl.hidden = false;
      this.replyEl.classList.remove('is-pending');
      this.replyEl.classList.add('is-visible');
      this.traceStore.record('permission', `Запрос: ${ev.request.action_name}`);
      this.go('working', 'native');
      return;
    }
    if (ev.type === 'response') {
      this.pendingPerm = null;
      this.permCardEl.hidden = true;
      this.pipelineActive = false;
      const msg = ev.message || 'Готово.';
      this.traceStore.record('reply', msg);
      this.replyLabelEl.textContent = 'Ответ Аксо';
      this.replyEl.classList.remove('is-pending');
      this.replyEl.classList.add('is-visible');
      this.replyTextEl.textContent = msg;
      this.go('response', 'native');
      return;
    }
    if (ev.type === 'error') {
      this.pendingPerm = null;
      this.permCardEl.hidden = true;
      this.pipelineActive = false;
      const msg = ev.message || 'Ошибка выполнения.';
      this.traceStore.record('result', `Ошибка: ${msg}`);
      this.replyEl.classList.remove('is-pending');
      this.replyEl.classList.add('is-visible');
      this.replyTextEl.textContent = msg;
      this.go('error', 'native');
    }
  };

  private resolvePermission(approved: boolean): void {
    this.haptics.fire('tap');
    const req = this.pendingPerm;
    this.pendingPerm = null;
    this.permCardEl.hidden = true;
    this.traceStore.record('permission', approved ? 'Разрешено владельцем' : 'Отклонено владельцем');
    if (req) {
      this.wsClient.sendPermissionResponse(req.request_id, approved);
    }
  }

  private onExportTrace = (): void => {
    this.haptics.fire('tap');
    const bundle = this.traceStore.exportBundle();
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `akco-trace-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  private runDemoReplay(): void {
    this.connTextEl.textContent = 'Реплей · ?replay=demo';
    this.replyLabelEl.textContent = 'Реплей (akco.replay.v1)';
    this.showReplyPending('Сохрани заметку о созвоне на 17:00');
    this.go('thinking', 'demo');

    DEMO_REPLAY_EVENTS.forEach((ev, idx) => {
      this.addTimer(() => {
        this.traceStore.record(ev.stage, ev.detail);
        if (ev.stage === 'permission') {
          this.go('working', 'demo');
        } else if (ev.stage === 'reply') {
          this.replyEl.classList.remove('is-pending');
          this.replyEl.classList.add('is-visible');
          this.replyTextEl.textContent = ev.detail;
          this.go('response', 'demo');
        }
      }, idx * 450);
    });
  }

  private onSubmit = (e: SubmitEvent): void => {
    e.preventDefault();
    const text = this.inputEl.value.trim();
    if (!text) {
      if (this.fsm.current === 'listening') {
        this.runPipeline({});
      } else {
        this.inputEl.focus();
      }
      return;
    }
    this.inputEl.value = '';
    this.updateSendState();
    this.inputEl.blur();

    this.traceStore.record('request', text);
    if (this.wsClient.currentStatus === 'connected' && this.wsClient.sendChat(text)) {
      this.showReplyPending(text);
      this.go('thinking', 'native');
    } else {
      this.runPipeline({ userText: text });
    }
  };

  private onMicClick = (): void => {
    if (this.fsm.current === 'listening') {
      this.haptics.fire('tap');
      this.runPipeline({});
      return;
    }
    this.cancelDemo(true);
    this.go('listening', 'demo');
  };

  // ── State selection / rail ────────────────────────────────────────────────

  private selectState(id: AgentState, reason: TransitionReason = 'user', fromRail = false): void {
    this.cancelDemo(true);
    const changed = this.go(id, reason);
    if (!changed && fromRail) this.haptics.fire('tap');
    if (fromRail && this.railOpen && !this.isDesktop()) this.closeRail(false);
  }

  private isDesktop(): boolean {
    return window.matchMedia('(min-width: 1280px)').matches;
  }

  private setRail(open: boolean, withHaptic = true): void {
    this.railOpen = open;
    this.appEl.classList.toggle('rail-open', open);
    this.railToggleEl.setAttribute('aria-expanded', String(open));
    this.railToggleEl.setAttribute('aria-label', open ? 'Скрыть состояния' : 'Показать состояния');
    this.railToggleEl.title = open ? 'Скрыть состояния' : 'Показать состояния';
    if (withHaptic) this.haptics.fire('tap');
    requestAnimationFrame(() => this.updateLens());
  }

  private closeRail(withHaptic = true): void {
    if (!this.railOpen) return;
    this.setRail(false, withHaptic);
  }

  private onRailToggle = (): void => {
    this.setRail(!this.railOpen, true);
  };

  private onSleepToggle = (): void => {
    if (this.fsm.current === 'sleep') {
      this.cancelDemo(true);
      this.go('idle', 'user');
    } else {
      this.selectState('sleep', 'user');
    }
  };

  private onResize = (): void => {
    this.updateLens();
  };

  private cycleState(direction: 1 | -1): void {
    const idx = CYCLE_ORDER.indexOf(this.fsm.current);
    const next = CYCLE_ORDER[(idx + direction + CYCLE_ORDER.length) % CYCLE_ORDER.length];
    this.selectState(next, 'user');
    if (this.railEl.contains(document.activeElement)) {
      this.stateButtons.get(next)?.focus({ preventScroll: true });
    }
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    const isTyping =
      !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

    if (e.key === 'Escape') {
      if (this.railOpen && !this.isDesktop()) {
        this.closeRail(true);
        return;
      }
      if (this.pipelineActive) {
        this.cancelDemo(true);
        if (this.fsm.current !== 'idle') this.go('idle', 'user');
        return;
      }
      if (this.replyVisible) {
        this.onReplyClose();
        return;
      }
      if (isTyping) {
        this.inputEl.blur();
        return;
      }
      return;
    }

    if (isTyping || e.metaKey || e.ctrlKey || e.altKey) return;

    const key = e.key.toLowerCase();
    // `ц` is the physical W key on a Russian ЙЦУКЕН layout.
    const mapped = KEY_TO_STATE[key] ?? (key === 'ц' ? 'working' : undefined);
    if (mapped) {
      e.preventDefault();
      this.selectState(mapped, 'user');
      return;
    }

    if (key === ']' || key === '[') {
      e.preventDefault();
      this.cycleState(key === ']' ? 1 : -1);
      return;
    }

    if (
      this.railEl.contains(document.activeElement) &&
      (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'ArrowRight' || e.key === 'ArrowLeft')
    ) {
      e.preventDefault();
      const dir = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1;
      this.cycleState(dir);
    }
  };
}
