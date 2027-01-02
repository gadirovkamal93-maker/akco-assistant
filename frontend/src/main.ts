import '@fontsource-variable/inter';
import './styles/tokens.css';
import './styles/app.css';

import { AgentStateMachine } from './core/state-machine';
import { HAPTIC_KINDS, Haptics, type HapticKind } from './core/haptics';
import { isAgentState, type AgentState } from './core/states';
import { AgentClient, resolveAgentUrl } from './core/agent-client';
import { SpeechSpeaker } from './core/speech';
import { AkcoScene } from './scene/AkcoScene';
import { App } from './ui/App';
import { FirstRunWizard } from './core/wizard';
import type { AkcoPublicApi } from './types';

const VERSION = '0.1.0';
const params = new URLSearchParams(window.location.search);
const requestedState = params.get('state');
const initialState: AgentState = isAgentState(requestedState) ? requestedState : 'idle';
const demoOnly = params.get('demo') === '1';

function showWebGLFallback(uiRoot: HTMLElement, error: unknown): void {
  console.error('[AKCO] WebGL init failed:', error);
  uiRoot.innerHTML = `
    <div class="fallback" role="alert">
      <div class="fallback__card">
        <h1 class="fallback__title">AKCO не смог запустить 3D-сцену</h1>
        <p class="fallback__text">
          Для визуального прототипа нужен браузер с WebGL 2 и аппаратным ускорением.
        </p>
        <p class="fallback__hint">
          Откройте страницу в актуальной версии Chrome, Edge, Safari или Firefox и убедитесь,
          что аппаратное ускорение включено. Исходники и документация — в папке проекта.
        </p>
      </div>
    </div>`;
}

function launchApp(): void {
  const sceneRoot = document.getElementById('scene');
  const uiRoot = document.getElementById('ui');
  if (!sceneRoot || !uiRoot) throw new Error('AKCO: #scene or #ui is missing from index.html');

  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

  let scene: AkcoScene;
  try {
    scene = new AkcoScene(sceneRoot, {
      initialState,
      reducedMotion: motionQuery.matches,
    });
  } catch (error) {
    showWebGLFallback(uiRoot, error);
    return;
  }

  const fsm = new AgentStateMachine(initialState);
  const haptics = new Haptics();
  const client = new AgentClient(resolveAgentUrl());
  const speaker = new SpeechSpeaker();
  const app = new App(uiRoot, { fsm, scene, haptics, client, speaker });

  const api: AkcoPublicApi = {
    version: VERSION,

    setState(id: string): boolean {
      if (!isAgentState(id)) return false;
      app.cancelAllDemoWork();
      app.go(id, 'native');
      return true;
    },

    getState(): AgentState {
      return fsm.current;
    },

    pushAudioLevel(level: number): void {
      if (typeof level !== 'number' || Number.isNaN(level)) return;
      scene.pushAudioLevel(level);
    },

    fireHaptic(kind: HapticKind): void {
      if (typeof kind !== 'string' || !(HAPTIC_KINDS as readonly string[]).includes(kind)) return;
      haptics.fire(kind);
    },

    getDiagnostics() {
      return {
        state: fsm.current,
        reducedMotion: motionQuery.matches,
        hapticsSupported: haptics.supported,
        lastHaptic: { ...haptics.last },
        transitions: fsm.previousEvents.length,
        connection: client.status,
      };
    },
  };

  window.AKCO = api;

  // `?demo=1` keeps the page in standalone demo mode (used by screenshot QA);
  // otherwise the page connects to the local Agent Core and falls back to the
  // demo pipeline whenever the core is offline.
  if (demoOnly) {
    client.startPaused();
  } else {
    client.connect();
  }

  document.documentElement.dataset.ready = 'true';

  if (import.meta.env.DEV) {
    console.info(
      `[AKCO] v${VERSION} · Agent Core WS: ${client.url} · ` +
        (demoOnly
          ? 'standalone demo mode (?demo=1).'
          : 'live chat when connected; automatic demo fallback while the core is offline.'),
    );
  }
}

function boot(): void {
  const wizardRoot = document.getElementById('wizard');
  if (!wizardRoot) throw new Error('AKCO: #wizard is missing from index.html');

  if (FirstRunWizard.shouldShow()) {
    // Показать мастер первого запуска поверх основного интерфейса.
    wizardRoot.hidden = false;
    const wizard = new FirstRunWizard(wizardRoot);
    wizard.render();
    wizard.setOnComplete(() => {
      wizardRoot.hidden = true;
      launchApp();
    });
    wizard.setOnClose(() => {
      wizardRoot.hidden = true;
      launchApp();
    });
  } else {
    launchApp();
  }
}

boot();
