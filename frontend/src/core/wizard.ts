/**
 * First-Run Wizard — мастер первого запуска AKCO.
 * Показывается один раз, когда в localStorage ещё нет сохранённых настроек,
 * и проводит пользователя через: выбор провайдера → ключ/модель → диагностику
 * → разрешения → финиш. После прохождения настройки сохраняются и открывается
 * основной интерфейс.
 *
 * Диагностика Ollama и папки данных запрашивается с бэкенда (/diagnostics).
 */

export type WizardStep =
  | 'welcome'
  | 'provider'
  | 'credentials'
  | 'diagnostics'
  | 'permissions'
  | 'finish';

export interface WizardProviderOption {
  id: string;
  label: string;
  description: string;
  needsKey: boolean;
  defaultModel: string;
}

export interface WizardState {
  step: WizardStep;
  provider: string | null;
  model: string;
  apiKey: string;
  baseUrl: string;
  ollamaAvailable: boolean;
  ollamaModels: string[];
  modelAvailable: boolean;
  dataDirWritable: boolean;
  dataDirPath: string;
  microphoneOk: boolean;
  accessibilityOk: boolean;
  diagnosticsDone: boolean;
  error: string | null;
  saving: boolean;
}

const PROVIDERS: WizardProviderOption[] = [
  {
    id: 'ollama',
    label: 'Ollama (локально)',
    description:
      'Модель работает на вашем компьютере. Ключ не нужен, данные не уходят в сеть.',
    needsKey: false,
    defaultModel: 'llama3.2',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    description:
      'Облачная модель по вашему API-ключу. Ключ хранится только в памяти вкладки.',
    needsKey: true,
    defaultModel: 'gpt-4o-mini',
  },
  {
    id: 'claude',
    label: 'Claude',
    description:
      'Облачная модель Anthropic по вашему API-ключу.',
    needsKey: true,
    defaultModel: 'claude-3-5-sonnet-latest',
  },
  {
    id: 'gemini',
    label: 'Gemini',
    description:
      'Облачная модель Google по вашему API-ключу.',
    needsKey: true,
    defaultModel: 'gemini-2.0-flash',
  },
];

const STORAGE_KEY = 'akco.wizard.v1';
const UI_SETTINGS_KEY = 'akco.ui-settings.v1';

export class FirstRunWizard {
  private readonly root: HTMLElement;
  private state: WizardState = {
    step: 'welcome',
    provider: null,
    model: '',
    apiKey: '',
    baseUrl: '',
    ollamaAvailable: false,
    ollamaModels: [],
    modelAvailable: false,
    dataDirWritable: false,
    dataDirPath: '',
    microphoneOk: false,
    accessibilityOk: false,
    diagnosticsDone: false,
    error: null,
    saving: false,
  };

  private onComplete: (() => void) | null = null;
  private onClose: (() => void) | null = null;

  // DOM elements (filled in render)
  private stepEls: Record<WizardStep, HTMLElement> = {} as Record<WizardStep, HTMLElement>;
  private providerListEl!: HTMLElement;
  private providerErrorEl!: HTMLElement;
  private keyInputEl!: HTMLInputElement;
  private modelInputEl!: HTMLInputElement;
  private baseUrlInputEl!: HTMLInputElement;
  private diagRunBtn!: HTMLButtonElement;
  private diagStatusEl!: HTMLElement;
  private diagResultsEl!: HTMLElement;
  private micCheckBtn!: HTMLButtonElement;
  private micStatusEl!: HTMLElement;
  private finishBtn!: HTMLButtonElement;
  private finishErrorEl!: HTMLElement;

  constructor(root: HTMLElement) {
    this.root = root;
  }

  /** Returns true if the wizard should be shown (no saved UI settings). */
  static shouldShow(): boolean {
    try {
      const raw = window.localStorage.getItem(UI_SETTINGS_KEY);
      if (!raw) return true;
      const parsed = JSON.parse(raw);
      return typeof parsed !== 'object' || parsed === null || Object.keys(parsed).length === 0;
    } catch {
      return true;
    }
  }

  setOnComplete(cb: () => void): void {
    this.onComplete = cb;
  }

  setOnClose(cb: () => void): void {
    this.onClose = cb;
  }

  /** Mark the wizard as completed so it does not show again. */
  async complete(): Promise<void> {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ done: true, at: Date.now() }));
    } catch {
      // Ignore storage errors.
    }
    if (this.onComplete) this.onComplete();
  }

  /** Render the wizard into the root element. */
  render(): void {
    this.root.innerHTML = this.template();
    this.bindElements();
    this.bindEvents();
    this.renderStep();
  }

  private template(): string {
    const providersHtml = PROVIDERS.map((p) => `
      <button class="wizard__provider-btn" type="button" data-provider="${p.id}"
          ${p.needsKey ? '' : 'data-no-key'}>
        <span class="wizard__provider-name">${this.escape(p.label)}</span>
        <span class="wizard__provider-desc">${this.escape(p.description)}</span>
        ${p.needsKey ? '<span class="wizard__provider-key">требуется ключ</span>' : ''}
      </button>
    `).join('');

    return `
    <div class="wizard" data-wizard>
      <div class="wizard__backdrop" data-wizard-backdrop></div>
      <div class="wizard__card">
        <header class="wizard__head">
          <span class="wizard__eyebrow">AKCO · Первый запуск</span>
          <h2 class="wizard__title" data-wizard-title>Добро пожаловать</h2>
          <button class="wizard__close" type="button" data-wizard-close aria-label="Закрыть мастер">✕</button>
        </header>

        <div class="wizard__body">
          <!-- progress -->
          <ol class="wizard__steps" role="tablist">
            ${(['welcome','provider','credentials','diagnostics','permissions','finish'] as WizardStep[]).map((s) =>
              `<li class="wizard__step" role="tab" data-step="${s}">${this.stepLabel(s)}</li>`
            ).join('')}
          </ol>

          <!-- welcome -->
          <section class="wizard__panel" id="wizard-welcome" data-panel="welcome">
            <p>AKCO — локальный голосовой ИИ-агент. Работает поверх вашего Ollama или вашего
               API-ключа OpenAI / Claude / Gemini. Ключи и данные остаются на вашем компьютере.</p>
            <p class="wizard__note">Мастер проведет вас через настройку за две минуты.</p>
          </section>

          <!-- provider -->
          <section class="wizard__panel hidden" id="wizard-provider" data-panel="provider">
            <p>Выберите, какой моделью пользоваться:</p>
            <div class="wizard__provider-grid" data-provider-grid>
              ${providersHtml}
            </div>
            <p class="wizard__error hidden" id="wizard-provider-error" data-provider-error>
              Выберите провайдера, чтобы продолжить.
            </p>
          </section>

          <!-- credentials -->
          <section class="wizard__panel hidden" id="wizard-credentials" data-panel="credentials">
            <label class="wizard__field">
              <span class="wizard__field-label" data-key-label>API-ключ</span>
              <input class="wizard__field-input" data-key-input type="password"
                     placeholder="Введите API-ключ" autocomplete="off" spellcheck="false"/>
            </label>
            <label class="wizard__field">
              <span class="wizard__field-label">Модель</span>
              <input class="wizard__field-input" data-model-input type="text" spellcheck="false"/>
            </label>
            <label class="wizard__field">
              <span class="wizard__field-label">Базовый URL (опционально)</span>
              <input class="wizard__field-input" data-base-url-input type="url" spellcheck="false"/>
            </label>
            <p class="wizard__error hidden" id="wizard-credentials-error" data-credentials-error></p>
          </section>

          <!-- diagnostics -->
          <section class="wizard__panel hidden" id="wizard-diagnostics" data-panel="diagnostics">
            <p>Проверяем подключение и окружение перед стартом.</p>
            <button class="wizard__btn wizard__btn--primary" type="button" data-diag-run>
              Проверить Ollama и папку данных
            </button>
            <p class="wizard__error hidden" id="wizard-diagnostics-error" data-diagnostics-error></p>
            <div class="wizard__diag" id="wizard-diagnostics-results" data-diagnostics-results></div>
          </section>

          <!-- permissions -->
          <section class="wizard__panel hidden" id="wizard-permissions" data-panel="permissions">
            <p>Разрешения для голоса и доступа к экрану:</p>
            <div class="wizard__perm" data-perm-mic>
              <span class="wizard__perm-label">Микрофон (Push-to-Talk)</span>
              <button class="wizard__btn" type="button" data-mic-check>Проверить микрофон</button>
              <span class="wizard__perm-status" data-mic-status>Не проверено</span>
            </div>
            <div class="wizard__perm" data-perm-accessibility>
              <span class="wizard__perm-label">Доступ к экрану (управление приложениями)</span>
              <span class="wizard__perm-status" data-accessibility-status>Не проверено</span>
            </div>
            <p class="wizard__note">Микрофон нужен для голосового ввода. Доступ к экрану — для
               действий с приложениями (только после вашего подтверждения).</p>
          </section>

          <!-- finish -->
          <section class="wizard__panel hidden" id="wizard-finish" data-panel="finish">
            <p>Готово к работе. Нажмите «Завершить», чтобы открыть AKCO.</p>
            <p class="wizard__error hidden" id="wizard-finish-error" data-finish-error></p>
          </section>
        </div>

        <footer class="wizard__foot">
          <button class="wizard__btn wizard__btn--ghost" type="button" data-wizard-back hidden>Назад</button>
          <button class="wizard__btn wizard__btn--next" type="button" data-wizard-next>Далее</button>
          <button class="wizard__btn wizard__btn--primary hidden" type="button" data-wizard-finish>Завершить</button>
        </footer>
      </div>
    </div>
    `;
  }

  private stepLabel(step: WizardStep): string {
    const labels: Record<WizardStep, string> = {
      welcome: '1 · Приветствие',
      provider: '2 · Провайдер',
      credentials: '3 · Ключ и модель',
      diagnostics: '4 · Диагностика',
      permissions: '5 · Разрешения',
      finish: '6 · Готово',
    };
    return labels[step];
  }

  private escape(text: string): string {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  private bindElements(): void {
    for (const step of ['welcome','provider','credentials','diagnostics','permissions','finish'] as const) {
      this.stepEls[step] = this.root.querySelector(`[data-panel="${step}"]`)!;
    }
    this.providerListEl = this.root.querySelector('[data-provider-grid]')!;
    this.providerErrorEl = this.root.querySelector('[data-provider-error]')!;
    this.keyInputEl = this.root.querySelector('[data-key-input]')!;
    this.modelInputEl = this.root.querySelector('[data-model-input]')!;
    this.baseUrlInputEl = this.root.querySelector('[data-base-url-input]')!;
    this.diagRunBtn = this.root.querySelector('[data-diag-run]')!;
    this.diagStatusEl = this.root.querySelector('[data-diagnostics-error]')!;
    this.diagResultsEl = this.root.querySelector('[data-diagnostics-results]')!;
    this.micCheckBtn = this.root.querySelector('[data-mic-check]')!;
    this.micStatusEl = this.root.querySelector('[data-mic-status]')!;
    this.finishBtn = this.root.querySelector('[data-wizard-finish]')!;
    this.finishErrorEl = this.root.querySelector('[data-finish-error]')!;
  }

  private bindEvents(): void {
    // Close
    this.root.querySelector('[data-wizard-close]')?.addEventListener('click', () => {
      if (this.onClose) this.onClose();
    });
    this.root.querySelector('[data-wizard-backdrop]')?.addEventListener('click', () => {
      if (this.onClose) this.onClose();
    });

    // Provider selection
    this.providerListEl.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('[data-provider]') as HTMLElement;
      if (!btn) return;
      const id = btn.dataset.provider!;
      this.selectProvider(id);
    });

    // Credentials input
    this.keyInputEl.addEventListener('input', () => { this.state.apiKey = this.keyInputEl.value; });
    this.modelInputEl.addEventListener('input', () => { this.state.model = this.modelInputEl.value; });
    this.baseUrlInputEl.addEventListener('input', () => { this.state.baseUrl = this.baseUrlInputEl.value; });

    // Navigation
    this.root.querySelector('[data-wizard-back]')?.addEventListener('click', () => this.prevStep());
    const nextBtn = this.root.querySelector('[data-wizard-next]')!;
    nextBtn.addEventListener('click', () => this.nextStep());
    this.finishBtn.addEventListener('click', () => this.finish());

    // Diagnostics
    this.diagRunBtn.addEventListener('click', () => this.runDiagnostics());

    // Microphone check
    this.micCheckBtn.addEventListener('click', () => this.checkMicrophone());
  }

  private selectProvider(id: string): void {
    this.state.provider = id;
    const provider = PROVIDERS.find((p) => p.id === id)!;
    this.state.model = provider.defaultModel;
    this.state.apiKey = '';
    this.state.baseUrl = '';
    this.modelInputEl.value = provider.defaultModel;
    this.keyInputEl.value = '';
    this.baseUrlInputEl.value = '';
    this.keyInputEl.disabled = !provider.needsKey;
    this.keyInputEl.placeholder = provider.needsKey ? 'Введите API-ключ' : 'Не требуется для Ollama';
    this.renderStep();
  }

  private renderStep(): void {
    // Hide all panels
    for (const el of Object.values(this.stepEls)) el.classList.add('hidden');

    // Update step progress
    const stepEls = this.root.querySelectorAll<HTMLElement>('[data-step]');
    stepEls.forEach((el) => {
      const s = el.dataset.step! as WizardStep;
      el.classList.toggle('is-active', s === this.state.step);
      el.classList.toggle('is-done', this.isStepDone(s));
    });

    // Show current panel
    const panel = this.stepEls[this.state.step];
    if (panel) panel.classList.remove('hidden');

    // Footer buttons
    const backBtn = this.root.querySelector<HTMLButtonElement>('[data-wizard-back]')!;
    const nextBtn = this.root.querySelector<HTMLButtonElement>('[data-wizard-next]')!;
    const finishBtn = this.root.querySelector<HTMLButtonElement>('[data-wizard-finish]')!;

    backBtn.hidden = this.state.step === 'welcome';
    finishBtn.hidden = this.state.step !== 'finish';
    nextBtn.hidden = this.state.step === 'finish';

    // Next button state
    if (!nextBtn.hidden) {
      nextBtn.disabled = !this.canGoNext();
    }

    // Provider error
    if (this.state.step === 'provider') {
      this.providerErrorEl.classList.toggle('hidden', this.state.provider !== null);
    }

    // Credentials error
    if (this.state.step === 'credentials') {
      const errEl = this.root.querySelector<HTMLElement>('[data-credentials-error]')!;
      errEl.classList.add('hidden');
      if (this.state.provider && PROVIDERS.find((p) => p.id === this.state.provider)?.needsKey && !this.state.apiKey) {
        errEl.textContent = 'Введите API-ключ для выбранного провайдера.';
        errEl.classList.remove('hidden');
      }
    }

    // Finish button state
    if (!finishBtn.hidden) {
      finishBtn.disabled = this.state.saving || !!this.state.error;
    }
  }

  private isStepDone(step: WizardStep): boolean {
    const order: WizardStep[] = ['welcome','provider','credentials','diagnostics','permissions','finish'];
    return order.indexOf(step) < order.indexOf(this.state.step);
  }

  private canGoNext(): boolean {
    switch (this.state.step) {
      case 'welcome': return true;
      case 'provider': return this.state.provider !== null;
      case 'credentials': {
        const provider = PROVIDERS.find((p) => p.id === this.state.provider);
        if (provider?.needsKey && !this.state.apiKey) return false;
        return true;
      }
      case 'diagnostics': return this.state.diagnosticsDone;
      case 'permissions': return true;
      default: return false;
    }
  }

  private nextStep(): void {
    if (!this.canGoNext()) return;
    const order: WizardStep[] = ['welcome','provider','credentials','diagnostics','permissions','finish'];
    const idx = order.indexOf(this.state.step);
    if (idx < order.length - 1) {
      this.state.step = order[idx + 1];
      this.renderStep();
    }
  }

  private prevStep(): void {
    const order: WizardStep[] = ['welcome','provider','credentials','diagnostics','permissions','finish'];
    const idx = order.indexOf(this.state.step);
    if (idx > 0) {
      this.state.step = order[idx - 1];
      this.renderStep();
    }
  }

  private async runDiagnostics(): Promise<void> {
    if (!this.state.provider) {
      this.setDiagnosticsError('Выберите провайдера перед диагностикой.');
      return;
    }
    this.diagRunBtn.disabled = true;
    this.diagStatusEl.classList.add('hidden');
    this.diagResultsEl.innerHTML = '';

    try {
      const resp = await fetch('/diagnostics', { method: 'GET' });
      if (!resp.ok) throw new Error(`Диагностика недоступна (${resp.status})`);
      const data = await resp.json();

      const ollama = data.ollama as any;
      const dataDir = data.data_dir as any;

      this.state.ollamaAvailable = ollama.available;
      this.state.ollamaModels = ollama.models || [];
      this.state.modelAvailable = ollama.model_available;
      this.state.dataDirWritable = dataDir.writable;
      this.state.dataDirPath = dataDir.path;
      this.state.diagnosticsDone = true;
      this.state.error = null;

      this.diagResultsEl.innerHTML = `
        <div class="wizard__diag-item">
          <span class="wizard__diag-label">Ollama</span>
          <span class="wizard__diag-value ${ollama.available ? 'ok' : 'bad'}">
            ${ollama.available ? 'Доступен' : 'Недоступен'}
          </span>
        </div>
        ${ollama.available ? `
        <div class="wizard__diag-item">
          <span class="wizard__diag-label">Модель "${this.state.model}"</span>
          <span class="wizard__diag-value ${ollama.model_available ? 'ok' : 'bad'}">
            ${ollama.model_available ? 'Найдена' : 'Не найдена'}
          </span>
        </div>
        <div class="wizard__diag-item">
          <span class="wizard__diag-label">Установленные модели</span>
          <span class="wizard__diag-value muted">${(ollama.models as string[]).join(', ') || '—'}</span>
        </div>
        ` : ''}
        <div class="wizard__diag-item">
          <span class="wizard__diag-label">Папка данных</span>
          <span class="wizard__diag-value ${dataDir.writable ? 'ok' : 'bad'}">
            ${dataDir.writable ? 'Доступна для записи' : 'Недоступна'}
          </span>
        </div>
      `;

      if (ollama.detail_short) {
        const hint = document.createElement('p');
        hint.className = 'wizard__diag-hint';
        hint.textContent = ollama.detail_short;
        this.diagResultsEl.append(hint);
      }

    } catch (exc) {
      this.setDiagnosticsError(`Ошибка диагностики: ${exc}`);
    } finally {
      this.diagRunBtn.disabled = false;
      this.renderStep();
    }
  }

  private setDiagnosticsError(msg: string): void {
    this.diagStatusEl.textContent = msg;
    this.diagStatusEl.classList.remove('hidden');
  }

  private async checkMicrophone(): Promise<void> {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.micStatusEl.textContent = 'API микрофона не поддерживается браузером.';
      this.micStatusEl.className = 'wizard__perm-status bad';
      this.state.microphoneOk = false;
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      this.micStatusEl.textContent = 'Микрофон доступен.';
      this.micStatusEl.className = 'wizard__perm-status ok';
      this.state.microphoneOk = true;
    } catch {
      this.micStatusEl.textContent = 'Доступ к микрофону запрещен.';
      this.micStatusEl.className = 'wizard__perm-status bad';
      this.state.microphoneOk = false;
    }
    this.renderStep();
  }

  private async finish(): Promise<void> {
    if (!this.state.provider) return;
    this.state.saving = true;
    this.state.error = null;
    this.renderStep();

    try {
      // Persist UI settings (vendor, model, voice, etc.)
      const settings = {
        vendor: this.state.provider,
        model: this.state.model || PROVIDERS.find((p) => p.id === this.state.provider)?.defaultModel,
        speech: true,
        soundMuted: false,
        density: 'orb' as const,
      };
      try {
        window.localStorage.setItem(UI_SETTINGS_KEY, JSON.stringify(settings));
      } catch {
        // Ignore storage errors.
      }

      this.state.saving = false;
      await this.complete();
    } catch (exc) {
      this.state.saving = false;
      this.state.error = String(exc);
      this.finishErrorEl.textContent = this.state.error;
      this.finishErrorEl.classList.remove('hidden');
      this.renderStep();
    }
  }
}
