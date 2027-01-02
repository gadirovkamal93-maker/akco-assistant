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
import { Earcons } from '../core/sound';
import type { AkcoScene } from '../scene/AkcoScene';
import type {
  AgentClient,
  AgentEvent,
  ConnectionStatus,
  InfoEvent,
  PermissionRequestView,
  Presets,
} from '../core/agent-client';
import type { SpeechSpeaker } from '../core/speech';
import {
  DEMO_REPLAY_URL,
  TraceStore,
  parseReplay,
  replayStateForStep,
  turnToReplay,
  type ReplayFile,
  type ReplayStep,
  type TraceEvent,
  type TraceStep,
  type TurnTrace,
} from '../core/trace';
import { ICONS, LOGO_MARK } from './icons';

interface AppDeps {
  fsm: AgentStateMachine;
  scene: AkcoScene;
  haptics: Haptics;
  client: AgentClient;
  speaker: SpeechSpeaker;
}

interface SavedUiSettings {
  vendor?: string;
  model?: string;
  honorific?: string;
  personality?: string;
  voice?: string;
  speech?: boolean;
  soundMuted?: boolean;
  density?: 'orb' | 'deck' | 'showcase';
}

const SETTINGS_STORAGE_KEY = 'akco.ui-settings.v1';

const STATE_META: Record<AgentState, string> = {
  idle: 'Готов услышать',
  listening: 'Микрофон · демо-режим',
  thinking: 'Строит план',
  working: 'Выполняет шаги',
  response: 'Ответ готов',
  error: 'Нужно повторить',
  sleep: 'Микрофон выключен',
};

const ACTION_LABELS: Record<string, string> = {
  search_local_files: 'Поиск файлов',
  read_local_file: 'Чтение файла',
  analyze_storage: 'Проверка диска',
  save_voice_note: 'Сохранить заметку',
  move_to_trash: 'Переместить в Корзину',
  edit_text_file: 'Изменить файл',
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

function actionLabel(name: string): string {
  return ACTION_LABELS[name] ?? name;
}

function permissionDescription(req: PermissionRequestView): string {
  const p = req.parameters ?? {};
  const str = (value: unknown): string => (typeof value === 'string' ? value : value == null ? '' : String(value));
  if (req.action_name === 'save_voice_note') {
    return `Сохранить заметку «${truncate(str(p.title) || 'Без названия', 80)}» в папку «Документы\\AKCO_Notes».`;
  }
  if (req.action_name === 'move_to_trash') {
    return `Переместить в Корзину: ${truncate(str(p.target), 200)}. Файл можно будет восстановить из Корзины.`;
  }
  if (req.action_name === 'edit_text_file') {
    return `Внести правку в файл: ${truncate(str(p.file_path), 200)}.`;
  }
  return req.description || 'Аксо просит разрешение на выполнение действия.';
}

const RISK_LABELS: Record<string, string> = {
  confirm: 'Требует подтверждения',
  safe: 'Безопасное действие',
  low: 'Низкий риск',
  moderate: 'Умеренный риск',
  high: 'Высокий риск',
};

/** Render a unified diff as safe DOM lines (never via innerHTML). */
function renderDiffLines(container: HTMLElement, diff: string): void {
  container.replaceChildren();
  const lines = diff.replace(/\r\n/g, '\n').split('\n');
  for (const raw of lines) {
    const line = el('span', 'diff-line');
    let kind = 'ctx';
    if (raw.startsWith('+++') || raw.startsWith('---')) kind = 'head';
    else if (raw.startsWith('@@')) kind = 'hunk';
    else if (raw.startsWith('+')) kind = 'add';
    else if (raw.startsWith('-')) kind = 'del';
    line.classList.add(`diff-line--${kind}`);
    line.textContent = raw.length > 240 ? `${raw.slice(0, 239)}…` : raw || ' ';
    container.append(line);
  }
}

function formatParams(params: Record<string, unknown>): string {
  let text = '';
  try {
    text = JSON.stringify(params ?? {}, null, 2);
  } catch {
    text = String(params);
  }
  if (!text || text === '{}') return 'Без параметров';
  return text.length > 700 ? `${text.slice(0, 700)}\n…` : text;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

interface TraceStepView {
  label: string;
  detail?: string;
}

/** Human-readable label for one trace/replay step. Text is always rendered via textContent. */
function describeTraceStep(step: TraceStep | ReplayStep): TraceStepView {
  switch (step.kind) {
    case 'turn_started':
      return { label: 'Запрос пользователя', detail: step.text ?? '' };
    case 'model_call':
      return {
        label: step.step && step.step > 0 ? `Обращение к модели · шаг ${step.step + 1}` : 'Обращение к модели',
        ...(step.step && step.step > 0 ? { detail: 'Проверяем результат инструмента и планируем следующий шаг.' } : {}),
      };
    case 'tool_call':
      return { label: `Вызов инструмента · ${actionLabel(step.tool ?? 'инструмент')}`, detail: formatParams(step.arguments ?? {}) };
    case 'permission_request':
      return {
        label: `Запрошено разрешение · ${actionLabel(step.action_name ?? 'действие')}`,
        detail: step.diff ? truncate(step.diff, 700) : formatParams(step.parameters ?? {}),
      };
    case 'permission_decision':
      return {
        label: step.approved ? 'Пользователь разрешил' : 'Пользователь отклонил',
        detail: actionLabel(step.action_name ?? 'действие'),
      };
    case 'tool_result':
      return {
        label: step.ok
          ? `Результат · ${actionLabel(step.tool ?? 'инструмент')}`
          : `Инструмент сообщил об ошибке · ${actionLabel(step.tool ?? 'инструмент')}`,
        detail: truncate(step.summary ?? '', 320),
      };
    case 'assistant_reply':
      return {
        label:
          typeof step.tokens_used === 'number'
            ? `Ответ сформирован · токенов: ${step.tokens_used}`
            : 'Ответ сформирован',
        detail: truncate(step.text ?? '', 420),
      };
    case 'error':
      return { label: 'Ошибка', detail: step.message ?? '' };
    default:
      return { label: String(step.kind) };
  }
}

function replayUrlFor(param: string): string | null {
  if (param === 'demo' || param === 'note') return DEMO_REPLAY_URL;
  // Only same-origin relative paths are accepted from the URL.
  if (/^\.{0,2}\//.test(param) && !param.includes('://') && !param.includes('..')) return param;
  return null;
}

function outcomeLabel(outcome: TurnTrace['outcome']): string {
  if (outcome === 'response') return 'ответ';
  if (outcome === 'error') return 'ошибка';
  return 'выполняется';
}

function loadSavedSettings(): SavedUiSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return {};
    const record = parsed as Record<string, unknown>;
    const out: SavedUiSettings = {};
    for (const key of ['vendor', 'model', 'honorific', 'personality', 'voice'] as const) {
      if (typeof record[key] === 'string' && record[key].length > 0) out[key] = record[key] as string;
    }
    if (typeof record.speech === 'boolean') out.speech = record.speech;
    return out;
  } catch {
    return {};
  }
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
      <button class="conn-pill" type="button" data-conn-pill data-status="demo">
        <i class="conn-pill__dot" aria-hidden="true"></i>
        <span data-conn-label>Демо-режим</span>
      </button>
      <button class="glass-pill glass-pill--wake" type="button" data-wake-btn aria-label="Резкое включение Аксо" title="Мгновенно включить и слушать">
        <span class="glass-pill__dot" aria-hidden="true"></span>
        <span>Включить</span>
      </button>
      <button class="glass-pill" type="button" data-sleep-toggle aria-label="Режим спокойствия (глубокий сон)" title="Спокойствие / Глубокий сон">
        ${ICONS.moon}
        <span data-sleep-label>Спокойствие</span>
      </button>
      <button class="glass-pill glass-icon--trace" type="button" data-trace-toggle aria-label="Трасса действий и реплей" aria-expanded="false" title="Трасса действий">
        ${ICONS.trace}
        <span>Трасса</span>
        <span class="trace-dot" data-trace-dot hidden aria-hidden="true"></span>
      </button>
      <button class="glass-pill" type="button" data-rail-toggle aria-label="Показать состояния" aria-expanded="true" title="Состояния">
        ${ICONS.panel}
        <span>Состояния</span>
      </button>
      <button class="glass-pill glass-pill--settings" type="button" data-settings-toggle aria-label="Настройки AKCO" aria-expanded="false" title="Настройки">
        ${ICONS.gear}
        <span>Настройки</span>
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
        <span class="reply__label" data-reply-label>Демо-ответ</span>
        <button class="reply__close" type="button" data-reply-close aria-label="Закрыть ответ">
          ${ICONS.close}
        </button>
      </div>
      <p class="reply__user" data-reply-user hidden></p>
      <p class="reply__text" data-reply-text></p>
      <div class="reply__typing" data-typing aria-hidden="true">
        <span></span><span></span><span></span>
        <em data-typing-label>Аксо собирает ответ…</em>
      </div>
    </div>
    <form class="dock" data-dock data-form autocomplete="off" novalidate>
      <button class="dock__mic" type="button" data-mic aria-label="Начать слушать (демо)" aria-pressed="false" title="Слушать (демо)">
        ${ICONS.mic}
      </button>
      <label class="dock__field">
        <span class="sr-only">Сообщение для Аксо</span>
        <input data-input type="text" name="prompt" placeholder="Спросите Аксо…" maxlength="500" autocomplete="off" spellcheck="false" />
      </label>
      <span class="dock__enter" aria-hidden="true">↵</span>
      <button class="dock__send" type="submit" data-send aria-label="Отправить запрос" disabled>
        ${ICONS.arrowUp}
      </button>
    </form>
    <p class="footnote" data-footnote>Демо: голос и модель не подключены · <span>1–5</span> — состояния</p>
  </section>

  <div class="permission-backdrop" data-permission-backdrop hidden></div>
  <section class="permission" data-permission hidden role="alertdialog" aria-modal="true" aria-labelledby="perm-title" aria-describedby="perm-desc">
    <div class="permission__head">
      <span class="permission__eyebrow">Требуется подтверждение</span>
      <span class="permission__risk" data-perm-risk>Опасное действие</span>
    </div>
    <h2 class="permission__title" id="perm-title" data-perm-title>Действие</h2>
    <p class="permission__desc" id="perm-desc" data-perm-desc></p>
    <p class="permission__reason" data-perm-reason hidden></p>
    <div class="permission__diff" data-perm-diff-wrap hidden>
      <div class="permission__diff-head">
        <span>Предпросмотр изменений</span>
        <span class="permission__diff-tag">diff</span>
      </div>
      <pre class="permission__diff-body" data-perm-diff></pre>
    </div>
    <details class="permission__params-wrap" data-perm-params-wrap>
      <summary>Параметры вызова</summary>
      <pre class="permission__params" data-perm-params></pre>
    </details>
    <div class="permission__actions">
      <button class="btn" type="button" data-perm-deny>Отклонить</button>
      <button class="btn btn--primary" type="button" data-perm-allow>Разрешить</button>
    </div>
    <p class="permission__hint">Ядро ждёт ответа. Без разрешения действие не выполняется.</p>
  </section>

  <div class="sheet-backdrop" data-settings-backdrop hidden></div>
  <aside class="settings" data-settings hidden role="dialog" aria-modal="true" aria-labelledby="settings-title">
    <header class="settings__head">
      <div>
        <span class="settings__eyebrow">AKCO · локальное ядро</span>
        <h2 class="settings__title" id="settings-title">Настройки</h2>
      </div>
      <button class="glass-icon glass-icon--sm" type="button" data-settings-close aria-label="Закрыть настройки" title="Закрыть">
        ${ICONS.close}
      </button>
    </header>
    <div class="settings__body">
      <p class="settings__notice" data-settings-notice></p>
      <fieldset class="settings__group">
        <legend>Модель</legend>
        <label class="field">
          <span class="field__label">Провайдер</span>
          <select class="field__control" data-set-provider></select>
        </label>
        <label class="field">
          <span class="field__label">Модель</span>
          <input class="field__control" data-set-model type="text" autocomplete="off" spellcheck="false" placeholder="Модель по умолчанию" />
        </label>
        <label class="field">
          <span class="field__label">API-ключ <em>не сохраняется на диск</em></span>
          <input class="field__control" data-set-key type="password" autocomplete="off" spellcheck="false" placeholder="Введите API-ключ" />
        </label>
        <p class="field__hint" data-key-hint></p>
      </fieldset>
      <fieldset class="settings__group">
        <legend>Личность и голос</legend>
        <div class="field">
          <span class="field__label">Обращение</span>
          <div class="seg-control" role="group" aria-label="Обращение" data-seg-honorific>
            <button class="seg-control__btn is-active" type="button" data-seg-val="Mister">Мистер</button>
            <button class="seg-control__btn" type="button" data-seg-val="Missis">Миссис</button>
          </div>
          <select class="field__control sr-only" data-set-honorific tabindex="-1" aria-hidden="true"></select>
        </div>
        <label class="field">
          <span class="field__label">Характер</span>
          <select class="field__control" data-set-personality></select>
        </label>
        <label class="field">
          <span class="field__label">Голос</span>
          <select class="field__control" data-set-voice></select>
        </label>
        <label class="switch">
          <input type="checkbox" data-set-speech />
          <span class="switch__track" aria-hidden="true"><i></i></span>
          <span class="switch__text">Озвучивать ответы<small data-speech-hint></small></span>
        </label>
      </fieldset>
      <fieldset class="settings__group">
        <legend>Восприятие</legend>
        <label class="switch">
          <input type="checkbox" data-set-sound />
          <span class="switch__track" aria-hidden="true"><i></i></span>
          <span class="switch__text">Звук включён<small data-sound-hint>Микрозвуки на действия и решения</small></span>
        </label>
        <div class="field">
          <span class="field__label">Плотность интерфейса</span>
          <div class="seg-control" role="group" aria-label="Плотность интерфейса" data-seg-density>
            <button class="seg-control__btn is-active" type="button" data-seg-val="orb">Orb</button>
            <button class="seg-control__btn" type="button" data-seg-val="deck">Deck</button>
            <button class="seg-control__btn" type="button" data-seg-val="showcase">Showcase</button>
          </div>
          <select class="field__control sr-only" data-set-density tabindex="-1" aria-hidden="true">
            <option value="orb">Orb / Pill — компактный оверлей</option>
            <option value="deck">Command Deck — треды, диффы, логи</option>
            <option value="showcase">Showcase — демо без доступа к ОС</option>
          </select>
        </div>
      </fieldset>
      <p class="settings__status" data-settings-status role="status" aria-live="polite"></p>
    </div>
    <footer class="settings__foot">
      <button class="btn" type="button" data-settings-reset>Сбросить</button>
      <button class="btn btn--primary" type="button" data-settings-save>Применить</button>
    </footer>
  </aside>

  <div class="sheet-backdrop" data-trace-backdrop hidden></div>
  <aside class="trace" data-trace hidden role="dialog" aria-modal="true" aria-labelledby="trace-title">
    <header class="trace__head">
      <div>
        <span class="trace__eyebrow">AKCO · журнал действий</span>
        <h2 class="trace__title" id="trace-title">Трасса действий</h2>
      </div>
      <button class="glass-icon glass-icon--sm" type="button" data-trace-close aria-label="Закрыть трассу" title="Закрыть">
        ${ICONS.close}
      </button>
    </header>
    <p class="trace__status" data-trace-status role="status" aria-live="polite" data-tone="muted">Ожидание запроса…</p>
    <div class="trace__body">
      <div class="trace__empty" data-trace-empty>
        <p class="trace__empty-title">Здесь появится каждый шаг Аксо</p>
        <p class="trace__empty-text">Запрос → модель → инструмент → разрешение → результат → ответ. Живую трассу можно сохранить как реплей, а реплей — проиграть без ядра и без доступа к компьютеру.</p>
      </div>
      <ol class="trace__turns" data-trace-turns aria-label="Ходы агента"></ol>
      <section class="trace__detail" data-trace-detail hidden>
        <div class="trace__detail-head">
          <span class="trace__detail-title" data-trace-detail-title></span>
          <span class="trace__detail-meta" data-trace-detail-meta></span>
        </div>
        <ol class="trace__steps" data-trace-steps></ol>
      </section>
    </div>
    <footer class="trace__foot">
      <button class="btn" type="button" data-trace-replay>Смотреть реплей</button>
      <button class="btn" type="button" data-trace-stop hidden>Остановить</button>
      <button class="btn btn--primary" type="button" data-trace-save disabled>Сохранить JSON</button>
    </footer>
  </aside>
</div>`;

export class App {
  readonly root: HTMLElement;
  private readonly fsm: AgentStateMachine;
  private readonly scene: AkcoScene;
  private readonly haptics: Haptics;
  private readonly client: AgentClient;
  private readonly speaker: SpeechSpeaker;

  private readonly appEl: HTMLElement;
  private readonly railEl: HTMLElement;
  private readonly lensEl: HTMLElement;
  private readonly eyebrowEl: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly descEl: HTMLElement;
  private readonly metaEl: HTMLElement;
  private readonly metaTextEl: HTMLElement;
  private readonly replyEl: HTMLElement;
  private readonly replyLabelEl: HTMLElement;
  private readonly replyUserEl: HTMLElement;
  private readonly replyTextEl: HTMLElement;
  private readonly typingLabelEl: HTMLElement;
  private readonly replyCloseEl: HTMLButtonElement;
  private readonly dockEl: HTMLElement;
  private readonly formEl: HTMLFormElement;
  private readonly inputEl: HTMLInputElement;
  private readonly micEl: HTMLButtonElement;
  private readonly sendEl: HTMLButtonElement;
  private readonly railToggleEl: HTMLButtonElement;
  private readonly railBackdropEl: HTMLButtonElement;
  private readonly sleepBtnEl: HTMLButtonElement;
  private readonly connPillEl: HTMLButtonElement;
  private readonly connLabelEl: HTMLElement;
  private readonly settingsToggleEl: HTMLButtonElement;
  private readonly footnoteEl: HTMLElement;

  private readonly permissionEl: HTMLElement;
  private readonly permBackdropEl: HTMLElement;
  private readonly permTitleEl: HTMLElement;
  private readonly permDescEl: HTMLElement;
  private readonly permParamsEl: HTMLElement;
  private readonly permReasonEl: HTMLElement;
  private readonly permRiskEl: HTMLElement;
  private readonly permDiffWrapEl: HTMLElement;
  private readonly permDiffEl: HTMLElement;
  private readonly permParamsWrapEl: HTMLDetailsElement;
  private readonly permAllowEl: HTMLButtonElement;
  private readonly permDenyEl: HTMLButtonElement;

  private readonly settingsEl: HTMLElement;
  private readonly settingsBackdropEl: HTMLElement;
  private readonly settingsCloseEl: HTMLButtonElement;
  private readonly settingsSaveEl: HTMLButtonElement;
  private readonly settingsResetEl: HTMLButtonElement;
  private readonly settingsNoticeEl: HTMLElement;
  private readonly settingsStatusEl: HTMLElement;
  private readonly setProviderEl: HTMLSelectElement;
  private readonly setModelEl: HTMLInputElement;
  private readonly setKeyEl: HTMLInputElement;
  private readonly setHonorificEl: HTMLSelectElement;
  private readonly setPersonalityEl: HTMLSelectElement;
  private readonly setVoiceEl: HTMLSelectElement;
  private readonly setSpeechEl: HTMLInputElement;
  private readonly keyHintEl: HTMLElement;
  private readonly speechHintEl: HTMLElement;

  private readonly traceToggleEl: HTMLButtonElement;
  private readonly traceDotEl: HTMLElement;
  private readonly traceEl: HTMLElement;
  private readonly traceBackdropEl: HTMLElement;
  private readonly traceCloseEl: HTMLButtonElement;
  private readonly traceStatusEl: HTMLElement;
  private readonly traceEmptyEl: HTMLElement;
  private readonly traceTurnsEl: HTMLOListElement;
  private readonly traceDetailEl: HTMLElement;
  private readonly traceDetailTitleEl: HTMLElement;
  private readonly traceDetailMetaEl: HTMLElement;
  private readonly traceStepsEl: HTMLOListElement;
  private readonly traceReplayEl: HTMLButtonElement;
  private readonly traceStopEl: HTMLButtonElement;
  private readonly traceSaveEl: HTMLButtonElement;

  private readonly stateButtons = new Map<AgentState, HTMLButtonElement>();

  private railOpen = false;
  private prefersReducedMotion = false;
  private timers: number[] = [];
  private pipelineRun = 0;
  private pipelineActive = false;
  private replyVisible = false;
  private replyHasUserText = false;

  // Live agent bridge state
  private saved: SavedUiSettings;
  private connectedInfo: InfoEvent | null = null;
  private presets: Presets | null = null;
  private wsTurnActive = false;
  private permission: PermissionRequestView | null = null;
  private speechEnabled = false;
  private soundMuted = false;
  private density: 'orb' | 'deck' | 'showcase' = 'orb';
  private readonly sound: Earcons;
  private setSoundEl!: HTMLInputElement;
  private setDensityEl!: HTMLSelectElement;
  private settingsOpen = false;
  private settingsDirty = false;
  private settingsReturnFocus: HTMLElement | null = null;

  // Action trace + replay
  private readonly traces = new TraceStore();
  private traceOpen = false;
  private traceReturnFocus: HTMLElement | null = null;
  private traceNotice: { text: string; tone: 'muted' | 'ok' | 'warn' | 'error' } | null = null;
  private selectedTraceId: string | null = null;
  private replay: ReplayFile | null = null;
  private replayLabel = '';
  private replayIndex = -1;
  private replayActive = false;
  private replayTimers: number[] = [];
  private pendingPrompt = '';

  constructor(root: HTMLElement, deps: AppDeps) {
    this.root = root;
    this.fsm = deps.fsm;
    this.scene = deps.scene;
    this.haptics = deps.haptics;
    this.client = deps.client;
    this.speaker = deps.speaker;
    this.sound = new Earcons();

    this.saved = loadSavedSettings();
    this.speechEnabled = this.saved.speech === true;
    this.soundMuted = this.saved.soundMuted === true;
    this.sound.muted = this.soundMuted;
    this.density = this.saved.density ?? 'orb';
    this.speaker.setEnabled(this.speechEnabled);

    root.innerHTML = TEMPLATE;

    this.appEl = q<HTMLElement>(root, '[data-app]');
    this.appEl.dataset.density = this.density;
    this.railEl = q<HTMLElement>(root, '[data-rail]');
    this.lensEl = q<HTMLElement>(root, '[data-lens]');
    this.eyebrowEl = q<HTMLElement>(root, '[data-eyebrow]');
    this.titleEl = q<HTMLElement>(root, '[data-title]');
    this.descEl = q<HTMLElement>(root, '[data-desc]');
    this.metaEl = q<HTMLElement>(root, '[data-meta]');
    this.metaTextEl = q<HTMLElement>(root, '[data-meta-text]');
    this.replyEl = q<HTMLElement>(root, '[data-reply]');
    this.replyLabelEl = q<HTMLElement>(root, '[data-reply-label]');
    this.replyUserEl = q<HTMLElement>(root, '[data-reply-user]');
    this.replyTextEl = q<HTMLElement>(root, '[data-reply-text]');
    this.typingLabelEl = q<HTMLElement>(root, '[data-typing-label]');
    this.replyCloseEl = q<HTMLButtonElement>(root, '[data-reply-close]');
    this.dockEl = q<HTMLElement>(root, '[data-dock]');
    this.formEl = q<HTMLFormElement>(root, '[data-form]');
    this.inputEl = q<HTMLInputElement>(root, '[data-input]');
    this.micEl = q<HTMLButtonElement>(root, '[data-mic]');
    this.sendEl = q<HTMLButtonElement>(root, '[data-send]');
    this.railToggleEl = q<HTMLButtonElement>(root, '[data-rail-toggle]');
    this.railBackdropEl = q<HTMLButtonElement>(root, '[data-rail-backdrop]');
    this.sleepBtnEl = q<HTMLButtonElement>(root, '[data-sleep-toggle]');
    this.connPillEl = q<HTMLButtonElement>(root, '[data-conn-pill]');
    this.connLabelEl = q<HTMLElement>(root, '[data-conn-label]');
    this.settingsToggleEl = q<HTMLButtonElement>(root, '[data-settings-toggle]');
    this.footnoteEl = q<HTMLElement>(root, '[data-footnote]');

    this.permissionEl = q<HTMLElement>(root, '[data-permission]');
    this.permBackdropEl = q<HTMLElement>(root, '[data-permission-backdrop]');
    this.permTitleEl = q<HTMLElement>(root, '[data-perm-title]');
    this.permDescEl = q<HTMLElement>(root, '[data-perm-desc]');
    this.permParamsEl = q<HTMLElement>(root, '[data-perm-params]');
    this.permReasonEl = q<HTMLElement>(root, '[data-perm-reason]');
    this.permRiskEl = q<HTMLElement>(root, '[data-perm-risk]');
    this.permDiffWrapEl = q<HTMLElement>(root, '[data-perm-diff-wrap]');
    this.permDiffEl = q<HTMLElement>(root, '[data-perm-diff]');
    this.permParamsWrapEl = q<HTMLDetailsElement>(root, '[data-perm-params-wrap]');
    this.permAllowEl = q<HTMLButtonElement>(root, '[data-perm-allow]');
    this.permDenyEl = q<HTMLButtonElement>(root, '[data-perm-deny]');

    this.settingsEl = q<HTMLElement>(root, '[data-settings]');
    this.settingsBackdropEl = q<HTMLElement>(root, '[data-settings-backdrop]');
    this.settingsCloseEl = q<HTMLButtonElement>(root, '[data-settings-close]');
    this.settingsSaveEl = q<HTMLButtonElement>(root, '[data-settings-save]');
    this.settingsResetEl = q<HTMLButtonElement>(root, '[data-settings-reset]');
    this.settingsNoticeEl = q<HTMLElement>(root, '[data-settings-notice]');
    this.settingsStatusEl = q<HTMLElement>(root, '[data-settings-status]');
    this.setProviderEl = q<HTMLSelectElement>(root, '[data-set-provider]');
    this.setModelEl = q<HTMLInputElement>(root, '[data-set-model]');
    this.setKeyEl = q<HTMLInputElement>(root, '[data-set-key]');
    this.setHonorificEl = q<HTMLSelectElement>(root, '[data-set-honorific]');
    this.setPersonalityEl = q<HTMLSelectElement>(root, '[data-set-personality]');
    this.setVoiceEl = q<HTMLSelectElement>(root, '[data-set-voice]');
    this.setSpeechEl = q<HTMLInputElement>(root, '[data-set-speech]');
    this.setSoundEl = q<HTMLInputElement>(root, '[data-set-sound]');
    this.setDensityEl = q<HTMLSelectElement>(root, '[data-set-density]');
    this.keyHintEl = q<HTMLElement>(root, '[data-key-hint]');
    this.speechHintEl = q<HTMLElement>(root, '[data-speech-hint]');

    this.traceToggleEl = q<HTMLButtonElement>(root, '[data-trace-toggle]');
    this.traceDotEl = q<HTMLElement>(root, '[data-trace-dot]');
    this.traceEl = q<HTMLElement>(root, '[data-trace]');
    this.traceBackdropEl = q<HTMLElement>(root, '[data-trace-backdrop]');
    this.traceCloseEl = q<HTMLButtonElement>(root, '[data-trace-close]');
    this.traceStatusEl = q<HTMLElement>(root, '[data-trace-status]');
    this.traceEmptyEl = q<HTMLElement>(root, '[data-trace-empty]');
    this.traceTurnsEl = q<HTMLOListElement>(root, '[data-trace-turns]');
    this.traceDetailEl = q<HTMLElement>(root, '[data-trace-detail]');
    this.traceDetailTitleEl = q<HTMLElement>(root, '[data-trace-detail-title]');
    this.traceDetailMetaEl = q<HTMLElement>(root, '[data-trace-detail-meta]');
    this.traceStepsEl = q<HTMLOListElement>(root, '[data-trace-steps]');
    this.traceReplayEl = q<HTMLButtonElement>(root, '[data-trace-replay]');
    this.traceStopEl = q<HTMLButtonElement>(root, '[data-trace-stop]');
    this.traceSaveEl = q<HTMLButtonElement>(root, '[data-trace-save]');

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
    this.railToggleEl.addEventListener('click', this.onRailToggle);
    this.sleepBtnEl.addEventListener('click', this.onSleepToggle);
    const wakeBtn = root.querySelector<HTMLButtonElement>('[data-wake-btn]');
    wakeBtn?.addEventListener('click', () => {
      this.haptics.fire('wake');
      this.cancelAllDemoWork();
      this.go('listening', 'user');
    });

    const bindSegmented = (attr: string, selectEl: HTMLSelectElement) => {
      const group = root.querySelector<HTMLElement>(`[${attr}]`);
      if (!group) return;
      const sync = () => {
        const val = selectEl.value;
        group.querySelectorAll<HTMLButtonElement>('.seg-control__btn').forEach((btn) => {
          btn.classList.toggle('is-active', btn.dataset.segVal === val);
        });
      };
      group.querySelectorAll<HTMLButtonElement>('.seg-control__btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = btn.dataset.segVal;
          if (!val) return;
          this.haptics.fire('press');
          selectEl.value = val;
          sync();
          selectEl.dispatchEvent(new Event('change'));
        });
      });
      selectEl.addEventListener('change', sync);
      sync();
    };
    bindSegmented('data-seg-honorific', this.setHonorificEl);
    bindSegmented('data-seg-density', this.setDensityEl);

    this.railBackdropEl.addEventListener('click', () => this.closeRail(true));
    this.connPillEl.addEventListener('click', this.onConnPillClick);
    this.settingsToggleEl.addEventListener('click', this.onSettingsToggle);
    this.settingsCloseEl.addEventListener('click', () => this.closeSettings(true));
    this.settingsBackdropEl.addEventListener('click', () => this.closeSettings(true));
    this.settingsSaveEl.addEventListener('click', this.onSettingsSave);
    this.settingsResetEl.addEventListener('click', this.onSettingsReset);
    this.setProviderEl.addEventListener('change', this.onSettingsFieldChange);
    this.setModelEl.addEventListener('input', this.onSettingsFieldChange);
    this.setKeyEl.addEventListener('input', this.onSettingsFieldChange);
    this.setHonorificEl.addEventListener('change', this.onSettingsFieldChange);
    this.setPersonalityEl.addEventListener('change', this.onSettingsFieldChange);
    this.setVoiceEl.addEventListener('change', this.onSettingsFieldChange);
    this.setSpeechEl.addEventListener('change', this.onSettingsFieldChange);
    this.setSoundEl.addEventListener('change', () => {
      this.soundMuted = this.setSoundEl.checked;
      this.sound.muted = this.soundMuted;
      this.onSettingsFieldChange();
    });
    this.setDensityEl.addEventListener('change', (e) => {
      const target = e.target as HTMLSelectElement;
      const mode = (target.value as 'orb' | 'deck' | 'showcase') ?? 'orb';
      this.setDensity(mode);
    });
    this.permAllowEl.addEventListener('click', () => this.respondPermission(true));
    this.permDenyEl.addEventListener('click', () => this.respondPermission(false));

    this.traceToggleEl.addEventListener('click', this.onTraceToggle);
    this.traceCloseEl.addEventListener('click', () => this.closeTrace(true));
    this.traceBackdropEl.addEventListener('click', () => this.closeTrace(true));
    this.traceReplayEl.addEventListener('click', this.onReplayDemo);
    this.traceStopEl.addEventListener('click', () => this.stopReplay(true));
    this.traceSaveEl.addEventListener('click', this.onTraceSave);

    window.addEventListener('keydown', this.onKeyDown);
    this.dockEl.addEventListener('pointermove', this.onDockPointerMove, { passive: true });

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.prefersReducedMotion = motionQuery.matches;
    motionQuery.addEventListener('change', (e) => {
      this.prefersReducedMotion = e.matches;
      this.scene.setReducedMotion(e.matches);
    });

    if (this.speaker.supported && 'onvoiceschanged' in window.speechSynthesis) {
      window.speechSynthesis.addEventListener('voiceschanged', this.onVoicesChanged);
    }

    // Initial rail: open on wide desktops only.
    this.setRail(window.matchMedia('(min-width: 1280px)').matches, false);
    window.addEventListener('resize', this.onResize, { passive: true });
    if (document.fonts?.ready) {
      void document.fonts.ready.then(() => this.updateLens());
    }

    this.client.onStatus(this.onConnectionStatus);
    this.client.onEvent(this.onAgentEvent);

    // React to every FSM transition (from UI, keyboard, demo pipeline, backend or native bridge).
    this.fsm.subscribe(this.onStateChange);

    this.renderState(this.fsm.current, this.fsm.current, false);
    this.renderConnectionPill();
    this.renderFootnote();
    this.renderSettingsNotice();
    this.renderSettingsForm(true);
    this.updateDockState(this.fsm.current);
    this.updateSendState();
    this.renderTrace();
    requestAnimationFrame(() => this.updateLens());

    // `?replay=demo` (or a same-origin path) opens the trace panel and plays a recording
    // without connecting to the Agent Core — this is what the landing page demonstrates.
    const replayParam = new URLSearchParams(window.location.search).get('replay');
    if (replayParam) {
      const url = replayUrlFor(replayParam);
      if (url) {
        window.setTimeout(() => {
          void this.startReplayFromUrl(url, replayParam === 'demo' || replayParam === 'note' ? 'data/demo' : replayParam);
        }, 250);
      }
    }
  }

  // ── Public controls (used by the FSM and window.AKCO) ─────────────────────

  go(id: AgentState, reason: TransitionReason = 'user'): boolean {
    return this.fsm.transition(id, reason);
  }

  cancelAllDemoWork(): void {
    this.cancelDemo(true);
    this.stopReplay(false);
    this.replay = null;
    this.replayIndex = -1;
    this.traceNotice = null;
    this.renderTrace();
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
    if (
      state !== 'response' &&
      wasVisible &&
      !this.pipelineActive &&
      !this.wsTurnActive &&
      this.permission === null &&
      !this.replayActive
    ) {
      // Leaving Response through the rail / keys / native bridge hides the current answer.
      // Never hide the reply or the Confirm Gate while a live WebSocket turn or
      // permission decision is still in flight.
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

  // ── Backend bridge ────────────────────────────────────────────────────────

  private onConnectionStatus = (status: ConnectionStatus): void => {
    if (status !== 'connected') {
      const hadTurn = this.wsTurnActive;
      this.connectedInfo = null;
      if (hadTurn) {
        this.failPendingTurn('Соединение с ядром потеряно. Запрос не выполнен.');
      } else {
        this.hidePermission();
        this.permission = null;
      }
    }
    this.renderConnectionPill();
    this.renderFootnote();
    this.renderSettingsNotice();
    this.updateDockState(this.fsm.current);
    this.updateSendState();
    if (this.settingsOpen && !this.settingsDirty) this.renderSettingsForm(true);
  };

  private onAgentEvent = (event: AgentEvent): void => {
    switch (event.type) {
      case 'ready':
        this.handleInfo(event, true);
        break;
      case 'configured':
        this.handleInfo(event, false);
        break;
      case 'status':
        this.handleStatus(event.entity_state, event.tool);
        break;
      case 'permission_request':
        this.handlePermission(event.request);
        break;
      case 'response':
        this.handleResponse(event.message);
        break;
      case 'error':
        this.handleAgentError(event.message);
        break;
      case 'profile_updated':
        this.handleProfileUpdated(event);
        break;
      case 'trace':
        this.handleTraceEvent(event);
        break;
      default:
        break;
    }
  };

  private handleTraceEvent(event: TraceEvent): void {
    if (this.replay !== null) this.stopReplay(true);
    let turn: TurnTrace;
    try {
      turn = this.traces.ingest(event, {
        provider: this.connectedInfo?.provider,
        model: this.connectedInfo?.model,
      });
    } catch {
      return;
    }
    this.selectedTraceId = turn.id;
    this.traceNotice = null;
    this.renderTrace();
  }

  private persistServerSettings(info: InfoEvent): void {
    this.saved = {
      ...this.saved,
      vendor: info.provider,
      model: info.model,
      honorific: info.profile.honorific,
      personality: info.profile.personality,
      voice: info.profile.voice,
    };
    try {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(this.saved));
    } catch {
      // Private mode / storage disabled: settings still work for this tab.
    }
  }

  private handleInfo(info: InfoEvent, isInitial: boolean): void {
    const prevProvider = this.connectedInfo?.provider;
    this.connectedInfo = info;
    this.presets = info.presets;
    this.speaker.setVoiceHint(info.voice);

    if (isInitial) {
      const needVendor =
        (Boolean(this.saved.vendor) && this.saved.vendor !== info.provider) ||
        (Boolean(this.saved.model) && this.saved.model !== info.model);
      const patch: { honorific?: string; personality?: string; voice?: string } = {};
      if (this.saved.honorific && this.saved.honorific !== info.profile.honorific) {
        patch.honorific = this.saved.honorific;
      }
      if (this.saved.personality && this.saved.personality !== info.profile.personality) {
        patch.personality = this.saved.personality;
      }
      if (this.saved.voice && this.saved.voice !== info.profile.voice) {
        patch.voice = this.saved.voice;
      }
      const needProfile = Object.keys(patch).length > 0;
      if (needProfile) this.client.updateProfile(patch);
      if (needVendor) {
        this.client.configure({
          vendor: this.saved.vendor ?? info.provider,
          ...(this.saved.model ? { model: this.saved.model } : {}),
        });
      }
      if (!needVendor && !needProfile) {
        this.persistServerSettings(info);
      }
    } else {
      this.persistServerSettings(info);
      if (prevProvider && prevProvider !== info.provider && info.voice) {
        this.speaker.setVoiceHint(info.voice);
      }
      if (this.settingsOpen && !this.settingsDirty) {
        if (info.llm_ready) {
          this.setSettingsStatus(`Готово: ${info.provider} · ${info.model}.`, 'ok');
        } else {
          this.setSettingsStatus(info.llm_error || 'Модель недоступна: проверьте ключ и провайдера.', 'error');
        }
      }
    }

    this.renderConnectionPill();
    this.renderFootnote();
    this.renderSettingsNotice();
    this.updateDockState(this.fsm.current);
    this.updateSendState();
    if (!this.settingsDirty) this.renderSettingsForm();
  }

  private handleStatus(entityState: string, tool?: string): void {
    if (!this.wsTurnActive) return;
    if (entityState !== 'thinking' && entityState !== 'working') return;
    this.go(entityState, 'agent');
    if (entityState === 'thinking') {
      this.setTypingLabel('Аксо думает…');
    } else if (tool) {
      this.setTypingLabel(`Аксо выполняет: ${actionLabel(tool).toLowerCase()}…`);
    } else {
      this.setTypingLabel('Аксо выполняет шаг…');
    }
    this.updateDockState(this.fsm.current);
  }

  private handlePermission(request: PermissionRequestView): void {
    if (!request || typeof request.request_id !== 'string') return;
    this.wsTurnActive = true;
    this.permission = request;
    if (this.settingsOpen) this.closeSettings(false);

    this.permTitleEl.textContent = actionLabel(request.action_name);
    this.permDescEl.textContent = permissionDescription(request);
    this.permParamsEl.textContent = formatParams(request.parameters ?? {});

    const risk = request.risk_level || 'confirm';
    this.permRiskEl.textContent = RISK_LABELS[risk] ?? risk;
    this.permRiskEl.dataset.risk = risk;

    const reason = (request.reason ?? '').trim();
    this.permReasonEl.textContent = reason ? `Зачем: ${reason}` : '';
    this.permReasonEl.hidden = !reason;

    const diff = (request.diff ?? '').trim();
    if (diff) {
      renderDiffLines(this.permDiffEl, diff);
      this.permDiffWrapEl.hidden = false;
    } else {
      this.permDiffEl.replaceChildren();
      this.permDiffWrapEl.hidden = true;
    }
    this.permParamsWrapEl.open = false;

    this.permBackdropEl.hidden = false;
    this.permissionEl.hidden = false;
    this.permDenyEl.focus({ preventScroll: true });

    this.go('working', 'agent');
    this.setTypingLabel('Ожидает вашего решения…');
    this.updateDockState(this.fsm.current);
    this.updateSendState();
    this.haptics.fire('select');
    this.sound.play('permission');
  }

  private hidePermission(): void {
    this.permission = null;
    this.permBackdropEl.hidden = true;
    this.permissionEl.hidden = true;
  }

  private respondPermission(approved: boolean): void {
    const request = this.permission;
    if (!request) return;
    const sent = this.client.respondPermission(request.request_id, approved);
    if (!sent) {
      this.failPendingTurn('Соединение с ядром потеряно. Действие не выполнено.');
      return;
    }
    this.hidePermission();
    this.setTypingLabel(approved ? 'Аксо выполняет действие…' : 'Аксо учитывает отказ…');
    if (approved) this.go('working', 'agent');
    this.updateSendState();
    this.haptics.fire(approved ? 'select' : 'tap');
    this.sound.play(approved ? 'approve' : 'deny');
  }

  private handleResponse(message: string): void {
    this.wsTurnActive = false;
    this.hidePermission();
    this.go('response', 'agent');
    const text = message || 'Модель вернула пустой ответ.';
    this.showReplyAnswer(text, 'Ответ AKCO');
    this.speaker.speak(message);
    this.sound.play('success');
    const closed = this.traces.completeActive(text);
    if (closed) this.selectedTraceId = closed.id;
    this.pendingPrompt = '';
    this.renderTrace();
    this.updateDockState(this.fsm.current);
    this.updateSendState();
  }

  private handleAgentError(message: string): void {
    const wasTurn = this.wsTurnActive;
    if (!wasTurn && this.settingsOpen) {
      this.setSettingsStatus(message || 'Ядро вернуло ошибку.', 'error');
      return;
    }
    const text = message || 'Неизвестная ошибка ядра.';
    this.wsTurnActive = false;
    this.hidePermission();
    this.speaker.stop();
    this.go('error', 'agent');
    this.showReplyAnswer(text, 'Ошибка ядра');
    this.sound.play('error');
    // A trace:error event already closed the turn; otherwise (e.g. missing API key)
    // record a local error turn so the journal still shows what happened.
    const turn = this.traces.failOrRecord(this.pendingPrompt, text, {
      provider: this.connectedInfo?.provider,
      model: this.connectedInfo?.model,
    });
    this.selectedTraceId = turn.id;
    this.pendingPrompt = '';
    this.traceNotice = null;
    this.renderTrace();
    this.updateDockState(this.fsm.current);
    this.updateSendState();
  }

  private handleProfileUpdated(event: Extract<AgentEvent, { type: 'profile_updated' }>): void {
    if (this.connectedInfo) {
      this.connectedInfo = {
        ...this.connectedInfo,
        voice: event.voice,
        personality: event.personality,
        profile: event.profile,
      };
    }
    this.speaker.setVoiceHint(event.voice);
    if (event.profile) {
      this.saved = {
        ...this.saved,
        honorific: event.profile.honorific,
        personality: event.profile.personality,
        voice: event.profile.voice,
      };
    }
    if (!this.settingsDirty) this.renderSettingsForm();
    if (this.settingsOpen && !this.settingsStatusEl.textContent) {
      this.setSettingsStatus('Профиль обновлён.', 'ok');
    }
    this.updateSpeechHint();
  }

  private failPendingTurn(message: string): void {
    this.wsTurnActive = false;
    this.hidePermission();
    const turn = this.traces.failOrRecord(this.pendingPrompt, message, {
      provider: this.connectedInfo?.provider,
      model: this.connectedInfo?.model,
    });
    this.selectedTraceId = turn.id;
    this.pendingPrompt = '';
    this.traceNotice = null;
    this.renderTrace();
    this.pendingCleanupAfterTurn(message);
  }

  private pendingCleanupAfterTurn(message: string): void {
    this.speaker.stop();
    this.go('error', 'agent');
    this.showReplyAnswer(message, 'Ошибка соединения');
    this.updateDockState(this.fsm.current);
    this.updateSendState();
  }

  // ── Connection pill / settings panel ──────────────────────────────────────

  private renderConnectionPill(): void {
    const status = this.client.status;
    const info = this.connectedInfo;
    let mode: 'demo' | 'connecting' | 'online' | 'degraded' = 'demo';
    let label = 'Демо-режим';
    let title = 'Ядро AKCO не подключено — запросы идут в демо-режиме. Нажмите, чтобы подключиться.';

    if (status === 'connecting') {
      mode = 'connecting';
      label = 'Подключение…';
      title = 'Ищем локальное ядро AKCO на 127.0.0.1:8000';
    } else if (status === 'connected' && !info) {
      mode = 'connecting';
      label = 'Синхронизация…';
      title = 'Соединение установлено, ждём приветствие ядра.';
    } else if (status === 'connected' && info) {
      if (info.llm_ready) {
        mode = 'online';
        label = 'AKCO онлайн';
        title = `Ядро подключено · ${info.provider} / ${info.model}. Нажмите, чтобы открыть настройки.`;
      } else {
        mode = 'degraded';
        label = 'Ядро без ИИ';
        title = 'Соединение с ядром есть, но модель не настроена. Нажмите, чтобы открыть настройки.';
      }
    }

    this.connPillEl.dataset.status = mode;
    this.connLabelEl.textContent = label;
    this.connPillEl.title = title;
    this.connPillEl.setAttribute('aria-label', `${label}. ${title}`);
  }

  private renderFootnote(): void {
    const info = this.connectedInfo;
    if (this.client.isConnected && info) {
      if (info.llm_ready) {
        this.footnoteEl.textContent = `Ядро подключено · ${info.provider} / ${info.model} · 1–5 — состояния`;
      } else {
        this.footnoteEl.textContent = 'Ядро подключено · модель не настроена — откройте настройки · 1–5 — состояния';
      }
      return;
    }
    this.footnoteEl.textContent = 'Демо: голос и модель не подключены · 1–5 — состояния';
  }

  private renderSettingsNotice(): void {
    const info = this.connectedInfo;
    let text = '';
    let tone: 'muted' | 'warn' | 'ok' = 'muted';
    if (!this.client.isConnected) {
      text = 'Ядро не подключено — сейчас работает демо-режим. Настройки можно сохранить и применить после подключения.';
    } else if (!info) {
      text = 'Соединение установлено, ждём ответа ядра…';
    } else if (!info.llm_ready) {
      const vendorLabel = this.presets?.vendors.find((v) => v.id === info.provider)?.label ?? info.provider;
      text = `${info.llm_error || 'Модель не настроена.'} Провайдер: ${vendorLabel}.`;
      tone = 'warn';
    } else {
      text = 'Ядро подключено. Изменения применяются к текущей сессии.';
      tone = 'ok';
    }
    this.settingsNoticeEl.textContent = text;
    this.settingsNoticeEl.dataset.tone = tone;
  }

  private onConnPillClick = (): void => {
    this.haptics.fire('tap');
    if (this.client.status === 'connected') {
      this.openSettings();
      return;
    }
    if (this.client.status === 'connecting') return;
    this.client.reconnect();
    this.renderConnectionPill();
  };

  private onSettingsToggle = (): void => {
    if (this.settingsOpen) this.closeSettings(true);
    else this.openSettings();
  };

  private openSettings(): void {
    if (this.settingsOpen) return;
    if (this.traceOpen) this.closeTrace(false);
    this.settingsOpen = true;
    this.settingsReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.settingsDirty = false;
    this.setKeyEl.value = '';
    this.setSettingsStatus('');
    this.renderSettingsNotice();
    this.renderSettingsForm(true);
    this.settingsBackdropEl.hidden = false;
    this.settingsEl.hidden = false;
    this.settingsToggleEl.setAttribute('aria-expanded', 'true');
    this.settingsToggleEl.classList.add('is-active');
    requestAnimationFrame(() => {
      this.setProviderEl.focus({ preventScroll: true });
    });
    this.haptics.fire('tap');
  }

  private closeSettings(restoreFocus: boolean): void {
    if (!this.settingsOpen) return;
    this.settingsOpen = false;
    this.settingsDirty = false;
    this.settingsEl.hidden = true;
    this.settingsBackdropEl.hidden = true;
    this.setKeyEl.value = '';
    this.settingsToggleEl.setAttribute('aria-expanded', 'false');
    this.settingsToggleEl.classList.remove('is-active');
    this.setSettingsStatus('');
    if (restoreFocus) {
      const target = this.settingsReturnFocus ?? this.settingsToggleEl;
      target.focus({ preventScroll: true });
    }
    this.settingsReturnFocus = null;
    this.haptics.fire('tap');
  }

  private setSettingsStatus(text: string, tone: 'muted' | 'ok' | 'error' = 'muted'): void {
    this.settingsStatusEl.textContent = text;
    this.settingsStatusEl.dataset.tone = tone;
  }

  private onSettingsFieldChange = (): void => {
    this.settingsDirty = true;
    this.updateKeyFieldState();
    this.updateSpeechHint();
    this.setSettingsStatus('');
  };

  private onSettingsReset = (): void => {
    this.settingsDirty = false;
    this.setKeyEl.value = '';
    this.renderSettingsForm(true);
    this.setSettingsStatus('Показаны текущие значения сессии.', 'muted');
  };

  private onSettingsSave = (): void => {
    const vendor = this.setProviderEl.value;
    if (!vendor) {
      this.setSettingsStatus('Ядро ещё не передало список провайдеров. Подключитесь и повторите.', 'error');
      return;
    }
    const model = this.setModelEl.value.trim();
    const honorific = this.setHonorificEl.value;
    const personality = this.setPersonalityEl.value;
    const voice = this.setVoiceEl.value;
    const speech = this.setSpeechEl.checked;
    const apiKey = this.setKeyEl.value.trim();

    this.speaker.setEnabled(speech);
    this.speaker.setVoiceHint(this.presets?.voices.find((v) => v.id === voice));
    this.speechEnabled = speech;

    this.saved = {
      ...this.saved,
      vendor,
      ...(model ? { model } : {}),
      ...(honorific ? { honorific } : {}),
      ...(personality ? { personality } : {}),
      ...(voice ? { voice } : {}),
      speech,
      soundMuted: this.soundMuted,
      density: this.density,
    };
    try {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(this.saved));
    } catch {
      // Storage unavailable: the in-memory copy is enough for this session.
    }

    if (!this.client.isConnected) {
      this.setKeyEl.value = '';
      this.settingsDirty = false;
      this.renderSettingsForm(true);
      this.setSettingsStatus('Сохранено локально. Применю, как только ядро подключится.', 'muted');
      return;
    }

    let sent = false;
    if (honorific || personality || voice) {
      sent =
        this.client.updateProfile({
          ...(honorific ? { honorific } : {}),
          ...(personality ? { personality } : {}),
          ...(voice ? { voice } : {}),
        }) || sent;
    }
    sent =
      this.client.configure({
        vendor,
        ...(model ? { model } : {}),
        ...(apiKey ? { api_key: apiKey } : {}),
      }) || sent;

    if (!sent) {
      this.setSettingsStatus('Не удалось отправить настройки: нет соединения с ядром.', 'error');
      return;
    }
    this.setKeyEl.value = '';
    this.settingsDirty = false;
    this.sound.play('select');
    this.setSettingsStatus('Применяем…', 'muted');
  };

  private fillSelect(
    select: HTMLSelectElement,
    options: Array<{ value: string; label: string }>,
    value: string | undefined,
    placeholder: string,
  ): void {
    select.innerHTML = '';
    if (options.length === 0) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = placeholder;
      option.disabled = true;
      option.selected = true;
      select.append(option);
      return;
    }
    if (value && !options.some((o) => o.value === value)) {
      const extra = document.createElement('option');
      extra.value = value;
      extra.textContent = value;
      select.append(extra);
    }
    options.forEach((opt) => {
      const option = document.createElement('option');
      option.value = opt.value;
      option.textContent = opt.label;
      select.append(option);
    });
    select.value = value ?? options[0]?.value ?? '';
  }

  private renderSettingsForm(force = false): void {
    if (this.settingsDirty && !force) return;
    const info = this.connectedInfo;
    const presets = this.presets;
    const saved = this.saved;
    const provider = info?.provider ?? saved.vendor ?? '';
    const model = info?.model ?? saved.model ?? '';
    const honorific = info?.profile.honorific ?? saved.honorific ?? '';
    const personality = info?.profile.personality ?? saved.personality ?? '';
    const voice = info?.profile.voice ?? saved.voice ?? '';

    const vendors = presets ? presets.vendors.map((v) => ({ value: v.id, label: v.label })) : [];
    const honorifics = presets ? presets.honorifics.map((h) => ({ value: h.id, label: h.label })) : [];
    const personalities = presets ? presets.personalities.map((p) => ({ value: p.id, label: p.label })) : [];
    const voices = presets ? presets.voices.map((v) => ({ value: v.id, label: v.label })) : [];

    this.fillSelect(this.setProviderEl, vendors, provider || undefined, 'Нет данных о ядре');
    this.setModelEl.value = model;
    this.fillSelect(this.setHonorificEl, honorifics, honorific || undefined, '—');
    this.fillSelect(this.setPersonalityEl, personalities, personality || undefined, '—');
    this.fillSelect(this.setVoiceEl, voices, voice || undefined, '—');
    this.setSpeechEl.checked = this.speechEnabled;
    this.setSoundEl.checked = this.soundMuted;
    this.setDensityEl.value = this.density;
    this.root.querySelectorAll<HTMLElement>('[data-seg-honorific] .seg-control__btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.segVal === (this.setHonorificEl.value || 'Mister'));
    });
    this.root.querySelectorAll<HTMLElement>('[data-seg-density] .seg-control__btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.segVal === this.density);
    });
    this.settingsDirty = false;
    this.updateKeyFieldState();
    this.updateSpeechHint();
  }

  private updateKeyFieldState(): void {
    const vendorId = this.setProviderEl.value;
    const vendor = this.presets?.vendors.find((v) => v.id === vendorId);
    const needsKey = vendor ? vendor.needs_key : vendorId !== 'ollama';
    const hasSessionKey =
      this.client.isConnected && this.connectedInfo?.provider === vendorId && this.connectedInfo.llm_ready;

    this.setKeyEl.disabled = !needsKey;
    this.setKeyEl.placeholder = needsKey
      ? hasSessionKey
        ? 'Ключ уже задан в этой сессии'
        : 'Введите API-ключ'
      : 'Для Ollama ключ не нужен';
    this.setModelEl.placeholder = vendor?.default_model ?? 'Модель по умолчанию';
    this.keyHintEl.textContent = needsKey
      ? 'Ключ хранится только в памяти вкладки и передаётся локальному ядру (127.0.0.1). После перезапуска его нужно ввести снова.'
      : 'Ollama работает локально и не требует ключа. Убедитесь, что Ollama запущена и модель загружена.';
  }

  private updateSpeechHint(): void {
    if (!this.speaker.supported) {
      this.speechHintEl.textContent = 'Web Speech API недоступен в этом браузере';
      return;
    }
    const count = this.speaker.voicesForLanguage().length;
    this.speechHintEl.textContent =
      count > 0
        ? `Найдено голосов (ru): ${count}`
        : 'Русский голос в браузере не найден — озвучка будет молчать';
  }

  private onVoicesChanged = (): void => {
    this.updateSpeechHint();
  };

  // ── Action trace + replay ─────────────────────────────────────────────────

  private onTraceToggle = (): void => {
    if (this.traceOpen) this.closeTrace(true);
    else this.openTrace(true);
  };

  private openTrace(focus: boolean): void {
    if (this.traceOpen) return;
    if (this.settingsOpen) this.closeSettings(false);
    this.traceOpen = true;
    this.traceReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.traceBackdropEl.hidden = false;
    this.traceEl.hidden = false;
    this.traceToggleEl.setAttribute('aria-expanded', 'true');
    this.traceToggleEl.classList.add('is-active');
    this.renderTrace();
    if (focus) requestAnimationFrame(() => this.traceCloseEl.focus({ preventScroll: true }));
    this.haptics.fire('tap');
  }

  private closeTrace(restoreFocus: boolean): void {
    if (!this.traceOpen) return;
    if (this.replayActive) this.stopReplay(true);
    this.replay = null;
    this.replayIndex = -1;
    this.traceNotice = null;
    this.traceOpen = false;
    this.traceEl.hidden = true;
    this.traceBackdropEl.hidden = true;
    this.traceToggleEl.setAttribute('aria-expanded', 'false');
    this.traceToggleEl.classList.remove('is-active');
    if (restoreFocus) {
      const target = this.traceReturnFocus;
      if (target && target.isConnected) target.focus({ preventScroll: true });
      else this.traceToggleEl.focus({ preventScroll: true });
    }
    this.traceReturnFocus = null;
    this.updateTraceDot();
    this.haptics.fire('tap');
  }

  private setTraceNotice(text: string, tone: 'muted' | 'ok' | 'warn' | 'error' = 'muted'): void {
    this.traceNotice = text ? { text, tone } : null;
    this.renderTrace();
  }

  private selectedTurn(): TurnTrace | null {
    const list = this.traces.list();
    if (this.selectedTraceId) {
      const found = list.find((turn) => turn.id === this.selectedTraceId);
      if (found) return found;
    }
    const active = this.traces.active;
    if (active) return active;
    return list.length > 0 ? list[list.length - 1] : null;
  }

  private updateTraceDot(): void {
    this.traceDotEl.hidden = this.traceOpen || !(this.wsTurnActive || this.replayActive);
  }

  private buildTraceStep(step: TraceStep | ReplayStep, offsetText: string): HTMLLIElement {
    const view = describeTraceStep(step);
    const li = el('li', 'trace-step');
    li.dataset.traceStep = '';
    li.dataset.kind = step.kind;
    li.dataset.seq = String(step.seq);
    const dot = el('span', 'trace-step__dot');
    dot.setAttribute('aria-hidden', 'true');
    const main = el('div', 'trace-step__main');
    const head = el('div', 'trace-step__head');
    head.append(el('span', 'trace-step__label', view.label), el('time', 'trace-step__time', offsetText));
    main.append(head);
    if (view.detail) main.append(el('pre', 'trace-step__detail', view.detail));
    li.append(dot, main);
    return li;
  }

  private renderTrace(): void {
    this.updateTraceDot();

    let statusText: string;
    let statusTone: string;
    if (this.replay !== null) {
      if (this.replayActive) {
        statusText = `Реплей · ${this.replayLabel} · шаг ${Math.max(0, this.replayIndex + 1)} из ${this.replay.steps.length}`;
        statusTone = 'live';
      } else {
        statusText = `Реплей завершён · ${this.replayLabel}`;
        statusTone = 'ok';
      }
    } else if (this.traceNotice) {
      statusText = this.traceNotice.text;
      statusTone = this.traceNotice.tone;
    } else {
      const pending = this.traces.pending;
      if (pending) {
        statusText = `Идёт запрос · шагов: ${pending.steps.length}`;
        statusTone = 'live';
      } else if (this.traces.list().length > 0) {
        statusText = `Ходов в журнале: ${this.traces.list().length} · выберите ход и сохраните реплей`;
        statusTone = 'muted';
      } else {
        statusText = 'Ожидание запроса…';
        statusTone = 'muted';
      }
    }
    this.traceStatusEl.textContent = statusText;
    this.traceStatusEl.dataset.tone = statusTone;

    const showReplay = this.replay !== null;
    const selected = showReplay ? null : this.selectedTurn();
    this.traceStopEl.hidden = !this.replayActive;
    this.traceReplayEl.disabled = this.replayActive || this.wsTurnActive || this.permission !== null;
    this.traceSaveEl.hidden = showReplay;
    this.traceSaveEl.disabled = !(selected && selected.outcome !== 'pending' && selected.steps.length > 0);

    const turns = this.traces.list();
    const showEmpty = !showReplay && turns.length === 0;
    this.traceEmptyEl.hidden = !showEmpty;
    this.traceTurnsEl.hidden = showReplay || turns.length === 0;
    this.traceDetailEl.hidden = !(showReplay || selected !== null);

    if (showReplay) {
      this.renderReplay();
      return;
    }

    this.traceTurnsEl.replaceChildren();
    for (let i = turns.length - 1; i >= 0; i -= 1) {
      const turn = turns[i];
      const li = el('li', 'trace-turn');
      const btn = el('button', 'trace-turn__btn');
      btn.type = 'button';
      btn.dataset.traceTurn = turn.id;
      btn.dataset.outcome = turn.outcome;
      const isSelected = selected?.id === turn.id;
      btn.classList.toggle('is-selected', isSelected);
      btn.setAttribute('aria-pressed', String(isSelected));
      const head = el('span', 'trace-turn__head');
      head.append(
        el('span', 'trace-turn__index', `#${i + 1}`),
        el('span', 'trace-turn__prompt', truncate(turn.prompt || 'Без текста запроса', 64)),
      );
      const duration = turn.finishedAt !== undefined ? ` · ${Math.max(0, turn.finishedAt - turn.startedAt)} мс` : '';
      const meta = el('span', 'trace-turn__meta', `${outcomeLabel(turn.outcome)} · шагов: ${turn.steps.length}${duration}`);
      btn.append(head, meta);
      btn.addEventListener('click', () => {
        this.selectedTraceId = turn.id;
        this.traceNotice = null;
        this.haptics.fire('tap');
        this.renderTrace();
      });
      li.append(btn);
      this.traceTurnsEl.append(li);
    }

    this.traceStepsEl.replaceChildren();
    if (!selected) return;
    const idx = turns.indexOf(selected);
    this.traceDetailTitleEl.textContent = `Ход #${idx + 1} · ${truncate(selected.prompt || 'без текста', 42)}`;
    const model = [selected.provider, selected.model].filter(Boolean).join(' / ');
    this.traceDetailMetaEl.textContent = [model, `шагов: ${selected.steps.length}`, outcomeLabel(selected.outcome)]
      .filter(Boolean)
      .join(' · ');
    selected.steps.forEach((step) => {
      const offset = `+${(Math.max(0, step.at - selected.startedAt) / 1000).toFixed(2)} с`;
      this.traceStepsEl.append(this.buildTraceStep(step, offset));
    });
  }

  private renderReplay(): void {
    const replay = this.replay;
    if (!replay) return;
    this.traceDetailTitleEl.textContent = `Реплей · ${truncate(replay.title, 48)}`;
    const model = [replay.provider, replay.model].filter(Boolean).join(' / ');
    const shown = this.replayIndex < 0 ? 0 : Math.min(this.replayIndex + 1, replay.steps.length);
    this.traceDetailMetaEl.textContent = [`запись · ${this.replayLabel}`, model, `шаг ${shown} из ${replay.steps.length}`]
      .filter(Boolean)
      .join(' · ');
    this.traceStepsEl.replaceChildren();
    if (this.replayIndex < 0) return;
    const upto = Math.min(this.replayIndex, replay.steps.length - 1);
    let elapsed = 0;
    for (let i = 0; i <= upto; i += 1) {
      elapsed += replay.steps[i].after;
      const li = this.buildTraceStep(replay.steps[i], `+${(elapsed / 1000).toFixed(2)} с`);
      if (i === upto) li.classList.add('is-current');
      this.traceStepsEl.append(li);
    }
  }

  private clearReplayTimers(): void {
    for (const id of this.replayTimers) window.clearTimeout(id);
    this.replayTimers = [];
  }

  private onReplayDemo = (): void => {
    this.haptics.fire('tap');
    void this.startReplayFromUrl(DEMO_REPLAY_URL, 'data/demo');
  };

  private async startReplayFromUrl(url: string, label: string): Promise<void> {
    if (this.wsTurnActive || this.permission) {
      this.setTraceNotice('Дождитесь завершения текущего запроса — затем запустите реплей.', 'warn');
      return;
    }
    if (this.replayActive) this.stopReplay(true);
    if (!this.traceOpen) this.openTrace(false);
    this.setTraceNotice('Загружаем реплей…', 'muted');
    try {
      const response = await fetch(url, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const replay = parseReplay(await response.json());
      if (!replay) throw new Error('формат файла не распознан');
      this.playReplay(replay, label);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.setTraceNotice(`Не удалось загрузить реплей: ${reason}`, 'error');
    }
  }

  /** Purely browser-side playback: no socket, no backend, no access to the machine. */
  private playReplay(replay: ReplayFile, label: string): void {
    this.cancelDemo(true);
    this.clearReplayTimers();
    this.replayActive = false;
    this.replay = replay;
    this.replayLabel = label;
    this.replayIndex = -1;
    this.traceNotice = null;
    if (this.permission) this.hidePermission();
    if (!this.traceOpen) this.openTrace(false);
    this.replayActive = true;
    this.speaker.stop();
    this.haptics.fire('select');
    this.replyHasUserText = Boolean(replay.prompt);
    this.showReplyPending(replay.prompt || undefined, 'Реплей · запись', 'Воспроизводим запись…');
    this.updateDockState(this.fsm.current);
    this.updateSendState();
    this.renderTrace();

    let elapsed = 0;
    replay.steps.forEach((step, index) => {
      if (index > 0) elapsed += step.after;
      const id = window.setTimeout(() => this.applyReplayStep(index), elapsed);
      this.replayTimers.push(id);
    });
    this.replayTimers.push(window.setTimeout(() => this.finishReplay(), elapsed + 700));
  }

  private applyReplayStep(index: number): void {
    const replay = this.replay;
    if (!replay || !this.replayActive) return;
    const step = replay.steps[index];
    if (!step) return;
    this.replayIndex = index;

    if (step.kind === 'assistant_reply') {
      this.go('response', 'demo');
      this.showReplyAnswer(replay.reply || step.text || '', 'Реплей · ответ');
    } else if (step.kind === 'error') {
      this.go('error', 'demo');
      this.showReplyAnswer(step.message || replay.reply || 'Ошибка в записи.', 'Реплей · ошибка');
    } else {
      this.go(replayStateForStep(step.kind), 'demo');
      switch (step.kind) {
        case 'turn_started':
          this.setTypingLabel('Запрос принят…');
          break;
        case 'model_call':
          this.setTypingLabel(step.step && step.step > 0 ? 'Аксо сверяет результат…' : 'Аксо думает…');
          break;
        case 'tool_call':
          this.setTypingLabel(`Аксо вызывает: ${actionLabel(step.tool ?? 'инструмент').toLowerCase()}…`);
          break;
        case 'permission_request':
          this.setTypingLabel('Запрошено разрешение…');
          break;
        case 'permission_decision':
          this.setTypingLabel(step.approved ? 'Разрешение получено (запись)' : 'Пользователь отклонил действие (запись)');
          break;
        case 'tool_result':
          this.setTypingLabel(step.ok ? 'Инструмент вернул результат…' : 'Инструмент вернул ошибку…');
          break;
        default:
          break;
      }
    }
    this.renderTrace();
    this.updateDockState(this.fsm.current);
  }

  private finishReplay(): void {
    if (!this.replay || !this.replayActive) return;
    const replay = this.replay;
    this.replayActive = false;
    this.clearReplayTimers();
    if (this.fsm.current !== 'response' && this.fsm.current !== 'error') {
      if (replay.finalState === 'error') {
        this.go('error', 'demo');
        this.showReplyAnswer(replay.reply || 'Ошибка в записи.', 'Реплей · ошибка');
      } else {
        this.go('response', 'demo');
        this.showReplyAnswer(replay.reply || '', 'Реплей · ответ');
      }
    }
    this.updateDockState(this.fsm.current);
    this.updateSendState();
    this.renderTrace();
  }

  private stopReplay(reset: boolean): void {
    const wasActive = this.replayActive;
    this.clearReplayTimers();
    this.replayActive = false;
    if (reset) {
      this.replay = null;
      this.replayIndex = -1;
      this.traceNotice = null;
      if (wasActive) {
        this.hideReply();
        if (this.fsm.current !== 'idle' && this.fsm.current !== 'sleep') this.go('idle', 'user');
      }
    }
    this.updateDockState(this.fsm.current);
    this.updateSendState();
    this.renderTrace();
  }

  private onTraceSave = (): void => {
    const turn = this.selectedTurn();
    if (!turn) return;
    const replay = turnToReplay(turn);
    if (!replay) {
      this.setTraceNotice('Ход ещё выполняется — реплей можно сохранить после ответа или ошибки.', 'warn');
      return;
    }
    const filename = `akco-replay-${turn.id}.json`;
    try {
      const blob = new Blob([JSON.stringify(replay, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.rel = 'noopener';
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.haptics.fire('success');
      this.setTraceNotice(`Реплей сохранён: ${filename}`, 'ok');
    } catch {
      this.setTraceNotice('Браузер не позволил сохранить файл реплея.', 'error');
    }
  };

  // ── Dock / reply ──────────────────────────────────────────────────────────

  private setDensity(mode: 'orb' | 'deck' | 'showcase'): void {
    this.density = mode;
    this.appEl.dataset.density = mode;
    try {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ ...this.saved, density: mode }));
    } catch {
      // Ignore storage errors.
    }
  }

  private updateDockState(state: AgentState): void {
    const connected = this.client.isConnected;
    const listening = state === 'listening' && !connected && !this.replayActive;
    this.dockEl.dataset.state = state;
    this.micEl.disabled = connected || this.replayActive;
    this.micEl.classList.toggle('is-active', listening);
    this.micEl.setAttribute('aria-pressed', String(listening));
    if (connected) {
      this.micEl.setAttribute('aria-label', 'Голосовой ввод пока не подключён');
      this.micEl.title = 'Голосовой ввод пока не подключён — доступен текстовый чат';
    } else {
      this.micEl.setAttribute('aria-label', listening ? 'Завершить прослушивание (демо)' : 'Начать слушать (демо)');
      this.micEl.title = listening ? 'Завершить и получить демо-ответ' : 'Слушать (демо)';
    }
    if (this.replayActive) {
      this.inputEl.placeholder = 'Идёт реплей записи…';
    } else if (connected) {
      this.inputEl.placeholder = this.permission
        ? 'Подтвердите действие выше…'
        : this.wsTurnActive
          ? 'Аксо работает над запросом…'
          : 'Спросите Аксо…';
    } else {
      this.inputEl.placeholder = listening ? 'Говорите — я слушаю…' : 'Спросите Аксо…';
    }
  }

  private updateSendState = (): void => {
    const hasText = this.inputEl.value.trim().length > 0;
    const blocked = this.wsTurnActive || this.permission !== null || this.replayActive;
    this.sendEl.disabled = !hasText || blocked;
    this.dockEl.classList.toggle('has-text', hasText);
  };

  private dockLightTargetX = 0;
  private dockLightTargetY = 0;
  private dockLightX = 0;
  private dockLightY = 0;
  private dockLightRaf = 0;

  private onDockPointerMove = (e: PointerEvent): void => {
    const rect = this.dockEl.getBoundingClientRect();
    this.dockLightTargetX = e.clientX - rect.left;
    this.dockLightTargetY = e.clientY - rect.top;
    if (!this.dockLightRaf) {
      const step = () => {
        this.dockLightX += (this.dockLightTargetX - this.dockLightX) * 0.14;
        this.dockLightY += (this.dockLightTargetY - this.dockLightY) * 0.14;
        this.dockEl.style.setProperty('--mx', `${this.dockLightX.toFixed(1)}px`);
        this.dockEl.style.setProperty('--my', `${this.dockLightY.toFixed(1)}px`);
        if (
          Math.abs(this.dockLightTargetX - this.dockLightX) > 0.35 ||
          Math.abs(this.dockLightTargetY - this.dockLightY) > 0.35
        ) {
          this.dockLightRaf = requestAnimationFrame(step);
        } else {
          this.dockLightRaf = 0;
        }
      };
      this.dockLightRaf = requestAnimationFrame(step);
    }
  };

  private setTypingLabel(text: string): void {
    this.typingLabelEl.textContent = text;
  }

  private showReplyPending(userText: string | undefined, label: string, typingLabel: string): void {
    this.replyVisible = true;
    this.replyHasUserText = Boolean(userText);
    this.replyLabelEl.textContent = label;
    this.typingLabelEl.textContent = typingLabel;
    this.replyEl.classList.add('is-visible', 'is-pending');
    this.replyUserEl.hidden = !userText;
    this.replyUserEl.textContent = userText ? `«${truncate(userText, 140)}»` : '';
    this.replyTextEl.textContent = '';
  }

  private showReplyAnswer(text: string, label: string): void {
    this.replyVisible = true;
    this.replyLabelEl.textContent = label;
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

  private showReplyFinalDemo(userText?: string): void {
    const text = userText
      ? `Запрос «${truncate(userText, 64)}» принят. Это визуальный прототип Аксо: модель, память и инструменты ещё не подключены, поэтому ответ здесь демонстрационный.`
      : 'Слышу вас. Это визуальный прототип Аксо: распознавание речи, модель и инструменты ещё не подключены — показан только сценарий «Слушает → Думает → Работает → Ответ».';
    this.showReplyAnswer(text, 'Демо-ответ');
  }

  private hideReply(): void {
    this.replyVisible = false;
    this.replyHasUserText = false;
    this.replyEl.classList.remove('is-visible', 'is-pending');
  }

  private onReplyClose = (): void => {
    this.haptics.fire('tap');
    this.wsTurnActive = false;
    this.speaker.stop();
    if (this.replayActive) {
      this.stopReplay(true);
    } else {
      this.hideReply();
      if (this.replay !== null) {
        this.replay = null;
        this.replayIndex = -1;
        this.renderTrace();
      }
    }
    if (this.fsm.current === 'response' || this.fsm.current === 'error') this.go('idle', 'user');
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
    this.replyHasUserText = Boolean(userText);

    this.showReplyPending(userText, 'Демо-ответ', 'Аксо собирает ответ…');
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
      this.showReplyFinalDemo(userText);
    }, thinkMs + workMs);
  }

  private onSubmit = (e: SubmitEvent): void => {
    e.preventDefault();
    if (this.wsTurnActive || this.permission || this.replayActive) return;
    const text = this.inputEl.value.trim();
    if (!text) {
      if (this.fsm.current === 'listening' && !this.client.isConnected) {
        this.runPipeline({});
      } else {
        this.inputEl.focus();
      }
      return;
    }

    if (this.client.isConnected) {
      const sent = this.client.chat(text);
      if (sent) {
        this.inputEl.value = '';
        this.inputEl.blur();
        this.wsTurnActive = true;
        this.pendingPrompt = text;
        this.traceNotice = null;
        this.speaker.stop();
        this.showReplyPending(text, 'Ответ AKCO', 'Аксо думает…');
        this.go('thinking', 'agent');
        this.updateDockState(this.fsm.current);
        this.updateSendState();
        return;
      }
    }

    this.inputEl.value = '';
    this.updateSendState();
    this.inputEl.blur();
    this.runPipeline({ userText: text });
  };

  private onMicClick = (): void => {
    if (this.client.isConnected || this.wsTurnActive || this.replayActive) return;
    if (this.fsm.current === 'listening') {
      this.haptics.fire('tap');
      this.sound.play('ptt-stop');
      this.runPipeline({});
      return;
    }
    this.cancelDemo(true);
    this.go('listening', 'demo');
    this.sound.play('ptt-start');
  };

  // ── State selection / rail ────────────────────────────────────────────────

  private selectState(id: AgentState, reason: TransitionReason = 'user', fromRail = false): void {
    if (this.wsTurnActive && this.client.isConnected) {
      this.haptics.fire('tap');
      return;
    }
    if (this.replayActive) this.stopReplay(true);
    if (this.replay !== null) {
      this.replay = null;
      this.replayIndex = -1;
      this.traceNotice = null;
      this.renderTrace();
    }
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
    if (this.wsTurnActive && this.client.isConnected) {
      this.haptics.fire('tap');
      return;
    }
    if (this.replayActive) this.stopReplay(true);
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
      !!target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable);

    if (e.key === 'Escape') {
      if (this.settingsOpen) {
        this.closeSettings(true);
        return;
      }
      if (this.traceOpen) {
        this.closeTrace(true);
        return;
      }
      if (this.permission) {
        this.respondPermission(false);
        return;
      }
      if (this.wsTurnActive) return;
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
