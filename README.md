# AKCO *(Working Title)*

> Personal AI agent with a 3D interactive entity, voice/text interface, local-first privacy, and permission-gated computer control.

**One Agent. One Interface. Your Digital World.**

## Status (28.12.2026)

| Layer | State |
| :--- | :--- |
| **Frontend — visual identity, 3D entity, states, haptics** (`frontend/`) | ✅ Working demo prototype: 7-state FSM, Three.js scene, Liquid Glass UI, responsive layout, reduced motion, haptic vocabulary, icons, 24 QA screenshots. **Not yet connected to the backend** — voice/LLM/memory/tools are demo-only and labelled as such in the UI. |
| **Backend — Agent Core scaffold** (`backend/`) | 🟡 Code exists (FastAPI + WebSocket, permission gate, 4 LLM adapters, macOS tools, SQLite store, voice stub, tests) but was **not run** in this environment (needs Python ≥ 3.12 + `pytest`). `LocalMemoryStore` and the voice engine are not wired into the WebSocket loop yet. |
| **Desktop shell (Tauri 2), native haptics, macOS packaging** | ❌ Not started. |

This branch (`feat/visual-prototype-stage1`) replaces the earlier inline-styled React mock in `frontend/` with the
Stage 1–2 visual prototype (it stays in git history). Its mock-only panels (voice/persona/model selects, skills
list, confirm gate) return in the new design during Stage 1 wiring, connected to real backend events.

| Desktop — Idle | Desktop — Thinking | Desktop — Error |
| :---: | :---: | :---: |
| ![Idle](docs/screenshots/desktop-01-idle.webp) | ![Thinking](docs/screenshots/desktop-thinking.webp) | ![Error](docs/screenshots/desktop-error.webp) |

| Mobile | State rail (overlay) | Tablet |
| :---: | :---: | :---: |
| ![Mobile](docs/screenshots/mobile-01-idle.webp) | ![Rail](docs/screenshots/mobile-rail-open.webp) | ![Tablet](docs/screenshots/tablet-idle.webp) |

All 24 previews (7 states on desktop/mobile, demo pipeline, tablet, reduced motion, closed rail) are in
[`docs/screenshots/`](docs/screenshots/).

## Frontend quick start

Requires Node.js 20+ and a browser with WebGL2. `shots` and `icons` use a locally installed Edge/Chrome
(override with `AKCO_BROWSER=/path/to/browser`); no Playwright browsers are downloaded.

```bash
cd frontend
npm install
npm run dev        # http://127.0.0.1:5173
npm run build      # tsc --noEmit && vite build -> frontend/dist
npm run preview    # serve the production build
npm run shots      # 24 screenshots (PNG) + QA report -> ../docs/screenshots/
npm run icons      # public/icon.svg -> icon-64.png, icon-180.png, icon-512.png
```

`npm run shots` starts `vite preview` itself (or uses `AKCO_URL`), runs headless Edge with SwiftShader,
and writes `docs/screenshots/report.json`. Raw PNGs are git-ignored; the previews committed here are WebP
copies of the same capture.

### Windows: run everything with one command

`start-akco.ps1` in the repository root starts the local Agent Core
(`http://127.0.0.1:8000`) together with a local Ollama model when Ollama is running,
then starts the visual prototype and opens `http://127.0.0.1:5173`:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-akco.ps1
```

Prerequisites on this PC (already installed here): Node.js 20+, Python 3.12 virtual
environment in `backend\.venv` with `fastapi`, `uvicorn[standard]`, `pydantic`,
`pydantic-settings`, `httpx` (and `pytest` for tests), and optionally
[Ollama](https://ollama.com) with `ollama pull llama3.2` for free local answers.
With `AKCO_VENDOR=ollama` no `AKCO_API_KEY` is needed; `AKCO_MODEL` overrides the model.

> Reminder: the visual prototype is still a demo — it does not consume backend events yet.
> The Agent Core answers over the WebSocket `/ws/agent` (text only; Ollama provider does not
> pass tools to the model yet). Logs are written to `logs/`.

### Controls

| Input | Action |
| :--- | :--- |
| `1` … `5` | Idle · Listening · Thinking · Error · Response |
| `W` (or Cyrillic `ц`) | Working (tool execution mode) |
| `0` | Deep Sleep / wake up (Wake-Up Sweep) |
| `[` / `]` or arrow keys | Cycle through all seven states |
| `Escape` | Close reply card → stop the demo microphone → close the rail → return to Idle |
| Typed text + `Enter` / send button | Demo pipeline: Thinking (1.35 s) → Working (1.35 s) → Response with a clearly labelled demo answer |
| Microphone button | Demo Listening mode (no real audio capture) |
| Moon button | Sleep / wake |
| `?state=thinking` | Initial state for screenshots/debugging |

### Public API

```ts
window.AKCO = {
  version: '0.1.0',
  setState(id: 'idle' | 'listening' | 'thinking' | 'working' | 'response' | 'error' | 'sleep'): boolean,
  getState(): AgentState,
  pushAudioLevel(level: number): void,   // 0..1 external audio level -> scene reactivity
  fireHaptic(kind: HapticKind): void,
  getDiagnostics(): { state; reducedMotion; hapticsSupported; lastHaptic; transitions },
};
```

Haptics bridge for native shells: `window.AKCO_NATIVE = { haptic(kind, pattern) { … } }` is preferred over
`navigator.vibrate`. Kinds: `tap, select, wake, listening, thinking, working, success, error, sleep`.

### What works vs. what is demo

| Works ✅ | Demo / not implemented ❌ |
| :--- | :--- |
| Three.js scene (WebGL2): parametric four-lobed shell, liquid-chrome core, contour with sweep shader, eyes, orbit lines, ripples, response halo, starfield, bloom, PMREM studio | Real voice input/output (STT/TTS), LLM, memory, tools, WebSocket to backend |
| 7-state FSM, damped transitions, Wake-Up Sweep, reduced motion, WebGL fallback | Physical haptics on a device (only the vocabulary/bridge/transport is tested) |
| Liquid Glass UI: top bar, editorial block, state rail with sliding lens, dock, reply card, mobile overlay | Native shells (Tauri/iOS/Android), real agent status (demo runs on timers) |
| Icons 64/180/512 px, responsive 390/820/1440 px, keyboard, `?state=` | GPU performance/native haptics/microphone — not verified (screenshots: headless Edge + SwiftShader) |

## Repository structure

```text
.
├── frontend/                 # New visual prototype (Vite 8 + TypeScript 7 + Three.js 0.188)
│   ├── src/core/             # 7 states, FSM, haptics vocabulary
│   ├── src/scene/            # AkcoScene, LobedSurface, OutlineTube, Eyes, WaveField, StudioEnvironment
│   ├── src/ui/               # App shell, demo pipeline, rail lens, reply card
│   ├── src/styles/           # design tokens + layout/glass/responsive CSS
│   ├── public/               # icon.svg, icon-64/180/512.png
│   └── scripts/              # capture.mjs (QA + screenshots), render-icons.mjs
├── backend/                  # FastAPI Agent Core scaffold (not wired to the new frontend yet)
│   ├── app/core/             # agent loop, permissions, persona, security
│   ├── app/llm/              # OpenAI, Claude, Gemini, Ollama adapters
│   ├── app/memory/           # SQLite LocalMemoryStore
│   ├── app/tools/            # macOS file/notes/storage tools
│   ├── app/voice/            # TTS engine stub (macOS `say`)
│   ├── app/skills/           # skills registry
│   └── tests/                # pytest suite (not run in this environment)
├── docs/
│   ├── 00_INITIAL_ANALYSIS.md          # full A–H analysis (RU): product, architecture, stack, MVP, roadmap, risks
│   ├── 01_VISUAL_SYSTEM.md             # visual system, states, motion, haptics, accessibility, QA (RU)
│   ├── 02_VOICE_MEMORY_TOOLS_PROMPTS.md # Stage 3–4 prompts/code sketches: voice, memory, tools, native haptics (RU)
│   ├── ARCHITECTURE.md, DESIGN_SPEC.md, DESIGN_SYSTEM_BRIEF.md, ROADMAP.md, TECH_STACK_CATALOG.md
│   ├── references/           # entity concept sheets
│   └── screenshots/          # 24 WebP previews + report.json
├── .gitignore
└── README.md
```

## Documentation

- [`docs/00_INITIAL_ANALYSIS.md`](docs/00_INITIAL_ANALYSIS.md) — the required initial analysis **A–H** (Russian): product assessment, architecture, stack comparison, MVP scope, roadmap, visual identity assessment, top-10 risks, recommendation.
- [`docs/01_VISUAL_SYSTEM.md`](docs/01_VISUAL_SYSTEM.md) — tokens, entity anatomy, 7-state table, transitions, UI, icons, haptics, accessibility, QA evidence.
- [`docs/02_VOICE_MEMORY_TOOLS_PROMPTS.md`](docs/02_VOICE_MEMORY_TOOLS_PROMPTS.md) — concrete prompts + code sketches for faster-whisper STT, TTS options and licences, SQLite/FTS5 memory, tool registry with permission gate, and Swift/Kotlin haptic bridges. **Not run.**
- Existing documents: [`ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`DESIGN_SPEC.md`](docs/DESIGN_SPEC.md), [`ROADMAP.md`](docs/ROADMAP.md), [`TECH_STACK_CATALOG.md`](docs/TECH_STACK_CATALOG.md).

## Next step (Stage 1 — vertical slice)

1. Connect `frontend/` to `/ws/agent`: backend events (`status`, `permission_request`, `response`, `error`) drive the 7-state FSM; keep the demo mode as an explicit fallback when the socket is unavailable.
2. Bring back settings (provider, model, voice, personality, Mister/Missis) and the permission card (Approve / Deny) in the new design.
3. Make the backend runnable: Python 3.12, `pytest` green, `LocalMemoryStore` wired into the WebSocket loop, streaming tokens.
4. Tauri 2 shell + Python sidecar spike, then measure real macOS GPU frame rate, latency, and native haptics.
5. Only then: voice (Stage 3) and memory/tools (Stage 4) per `docs/02_VOICE_MEMORY_TOOLS_PROMPTS.md`.

## Tech stack

| Layer | Technology | Why |
| :--- | :--- | :--- |
| **Desktop Shell** | **Tauri v2** (Rust + WebView) *(planned)* | Lightweight (~10 MB vs Electron's ~150 MB), native macOS permissions, fast IPC |
| **UI & 3D Entity** | **TypeScript + Vite + Three.js** (visual prototype); React when the settings/history UI grows | The 3D scene is imperative and does not need a React reconciler; zero extra abstraction in the prototype |
| **Agent Core & AI** | **Python 3.12 + FastAPI + WebSockets** (sidecar) | Best ecosystem for LLM/STT/TTS and macOS automation |
| **Local Memory** | **SQLite** (WAL) + FTS5 → `sqlite-vec` | One local file, zero admin, local-first by default |
| **OS Control (macOS)** | **Python + AppleScript / `osascript` / `pyobjc`** | Native file ops, app launching, screen context |
| **Local inference** | **Ollama** (dev) / **llama.cpp** (embedded) | Offline-capable mode without vendor lock-in |

Details, alternatives and verified licence notes: [`docs/00_INITIAL_ANALYSIS.md`](docs/00_INITIAL_ANALYSIS.md) (section C).
