import '@fontsource-variable/inter';
import './styles/tokens.css';
import './styles/app.css';

import { AgentStateMachine } from './core/state-machine';
import { HAPTIC_KINDS, Haptics, type HapticKind } from './core/haptics';
import { isAgentState, type AgentState } from './core/states';
import { AkcoScene } from './scene/AkcoScene';
import { App } from './ui/App';
import type { AkcoPublicApi } from './types';

const VERSION = '0.1.0';
const params = new URLSearchParams(window.location.search);
const requestedState = params.get('state');
const initialState: AgentState = isAgentState(requestedState) ? requestedState : 'idle';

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

function boot(): void {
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
  const app = new App(uiRoot, { fsm, scene, haptics });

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
      };
    },
  };

  window.AKCO = api;
  document.documentElement.dataset.ready = 'true';

  if (import.meta.env.DEV) {
    console.info(
      `[AKCO] visual prototype v${VERSION} · demo only: no STT, LLM, TTS, memory or tools are connected. ` +
        'Use window.AKCO.setState("thinking") from the console to drive the scene.',
    );
  }
}

boot();
