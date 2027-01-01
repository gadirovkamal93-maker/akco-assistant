# AKCO *(Working Title)*

> Personal AI agent with a 3D interactive entity, voice/text interface, local-first privacy, and permission-gated computer control.

**One Agent. One Interface. Your Digital World.**

## Status (31.12.2026)

| Layer | State |
| :--- | :--- |
| **Frontend — visual identity, 3D entity, states, haptics + live Agent Core bridge** (`frontend/`) | ✅ 7-state FSM, Three.js scene, Liquid Glass UI, responsive layout, reduced motion, haptic vocabulary, icons, 24 QA screenshots. **Connected to the backend over `/ws/agent`**: text chat, real `thinking → working → response / error` events, permission card (Approve / Deny), settings sheet (provider, model, API key, Mister/Missis, personality, voice, browser speech toggle), connection status pill, reconnect with backoff. Falls back to the labelled demo pipeline when the core is offline; `?demo=1` forces standalone demo mode. |
| **Backend — Agent Core** (`backend/`) | ✅ Runs on Windows (macOS paths kept): FastAPI + WebSocket `/ws/agent`, 4 LLM adapters with tool-calling (OpenAI, Claude, Gemini, Ollama), permission gate with timeout + audit log, platform-aware tools (notes, search/read, disk usage, **Windows Recycle Bin** / macOS Trash), `LocalMemoryStore` (SQLite history + audit log, seeded into new sessions), `/presets`, `/skills`. `pytest`: **21 passed** on Windows. Live browser E2E against a scripted OpenAI-compatible server verified approve/deny, key errors, settings and history after reload. Not wired yet: token streaming, STT, server TTS in the socket loop, live calls to real Claude/Gemini/OpenAI keys. |
| **Desktop shell (Tauri 2), native haptics, macOS packaging** | ❌ Not started. |

This branch (`feat/visual-prototype-stage1`) replaces the earlier inline-styled React mock in `frontend/` with the
visual prototype (it stays in git history). Its mock-only panels now return live in the new design: the settings
sheet and the permission card are connected to real backend events.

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
`pydantic-settings`, `httpx`, `send2trash` (and `pytest` for tests), and optionally
[Ollama](https://ollama.com) with `ollama pull llama3.2` for free local answers.
With `AKCO_VENDOR=ollama` no `AKCO_API_KEY` is needed; `AKCO_MODEL` overrides the model.
Ollama is optional and was removed from this PC during a disk cleanup: for local models install
[Ollama](https://ollama.com) and run `ollama pull llama3.2`, or use any other provider / an
OpenAI-compatible server via `AKCO_OPENAI_BASE_URL` (for example `http://127.0.0.1:18080/v1`).

Environment variables read by the Agent Core: `AKCO_VENDOR` (`openai` default, `claude`, `gemini`,
`ollama`), `AKCO_MODEL`, `AKCO_API_KEY` (belongs to the startup vendor only and is never sent to a
different provider), `AKCO_OPENAI_BASE_URL`, `AKCO_OLLAMA_URL`, and `AKCO_DATA_DIR` (default
`~/.akco`, SQLite file `memory.db`). API keys typed into the settings sheet stay in backend memory
for that WebSocket session and are not written to disk or `localStorage`.

When the page opens, the status pill shows the real connection state:

| Pill | Meaning |
| :--- | :--- |
| `Демо-режим` | Core is offline (or `?demo=1`): typed requests run the demo pipeline (Thinking → Working → Response, labelled «Демо-ответ») |
| `Подключение…` | WebSocket is connecting / waiting for the core's `ready` event |
| `AKCO онлайн` | Core connected and the model is configured — chat, tools, permission card and history are live |
| `Ядро без ИИ` | Core connected but the provider has no API key: open settings (pill or gear button) and pick a provider / enter a key |

In the browser, `?demo=1` forces standalone demo mode (used by `npm run shots`) and
`?ws=ws://host:port/ws/agent` overrides the default `ws://127.0.0.1:8000/ws/agent`.
Logs from `start-akco.ps1` are written to `logs/`.

Platform support in the Agent Core:

- **Tools** (Windows, macOS, Linux): `search_local_files`, `read_local_file`, `save_voice_note`
  (→ `Documents\AKCO_Notes`), `edit_text_file` (exact `old_text` → `new_text` replacement in a
  UTF-8 file), `analyze_storage` (disk usage), `move_to_trash` — Windows **Recycle Bin** via
  `send2trash`, macOS `~/.Trash`. Nothing is deleted permanently. `save_voice_note`,
  `edit_text_file` and `move_to_trash` are `CONFIRM` actions: the UI shows a permission card
  (Approve / Deny) with the change preview, reason and risk, and the backend waits up to 120 s
  for the decision.
- **Memory** (`app/memory/store.py`): `LocalMemoryStore` keeps the conversation (`messages`) and the
  permission audit log (`audit_log`) in SQLite; a new connection seeds the session with the last
  12 user/assistant messages. Clearing the history = delete `memory.db`.
- **Built-in TTS** (`app/voice/engine.py`): macOS `say` or Windows SAPI (`System.Speech`).
  Windows speaks only languages whose voices are installed: this PC has English and German
  voices, **no Russian voice** — `speak_windows()` stays silent for Russian until a Russian
  speech pack is added. The socket loop does not call SAPI yet; the UI offers optional reply
  read-aloud through the browser Web Speech API (only if a Russian voice exists there).

### Agent Core WebSocket protocol (`/ws/agent`)

Server → client: `ready` / `configured` (`provider`, `model`, `llm_ready`, `llm_error`, `profile`,
`voice`, `personality`, `presets`), `status` (`entity_state: "thinking" | "working"`, optional
`tool`), `permission_request` (`request: {request_id, action_name, description, parameters,
risk_level, reason, diff}`, `entity_state: "working"`), `response` (`message`, `tokens_used`),
`error` (`message`), `profile_updated` (`voice`, `personality`, `profile`), `trace`.

`trace` is the structured per-turn journal: `{type: "trace", turn_id, seq, at, kind, ...}` where
`kind` runs through `turn_started` → `model_call` → `tool_call` → (`permission_request` →
`permission_decision`) → `tool_result` → `model_call` … → `assistant_reply` (or `error`). Steps
carry the tool name and arguments, permission parameters and decision, a truncated tool result
summary, the reply text and `tokens_used`; `at` is the server time in epoch ms.

Client → server: `{type:"chat", text}`, `{type:"permission_response", request_id, approved}`,
`{type:"configure", vendor, model?, api_key?, base_url?}`, `{type:"update_profile",
personality?, voice?, honorific?, name?}`.

A confirmed tool turn emits `thinking → permission_request → working → thinking → response`;
the permission event keeps `entity_state: "working"`, matching the 7-state FSM, while the
permission card is open. A denied permission is returned to the model as `Denied by user`, so it
answers truthfully without executing the action. A missing API key produces an `error` event
that is displayed in the reply card and the pill switches to `Ядро без ИИ`.

### Voice-to-Diff and Context Guard

Every `CONFIRM` action builds a **server-side preview before the permission card is shown**;
the LLM never author-supplies the diff that the user approves:

- `edit_text_file` computes a real unified diff (`difflib.unified_diff`) from the file on disk;
  `save_voice_note` previews the new/updated Markdown file; `move_to_trash` shows what will be
  moved to the Recycle Bin / Trash.
- The card shows the action, the reason (`reason`), the risk level (`risk_level`) and the
  diff (added/removed lines are colour-coded); raw call parameters are collapsed.
- **Approve** applies exactly the previewed change; **Deny** leaves the file untouched and
  the model receives `Denied by user`.
- **Context Guard:** if the preview cannot be built (file missing, `old_text` not found or
  ambiguous, path outside allowed roots), the permission card is not shown at all — the error
  goes back to the model as the tool result. Approved or denied, the same `diff` and `reason`
  are recorded in the `permission_request` trace step for replay/audit.
- Path checks stay inside allowed user directories; `edit_text_file` is `extra="forbid"` and
  accepts only `file_path`, `old_text`, `new_text`, `replace_all`.

### Action trace and replay (turning the agent into a demo you can publish)

The topbar timeline button opens the **«Трасса действий»** panel. Every live turn is recorded
from `trace` events and shown as a timeline: user request, model call, tool call with arguments,
permission request/decision, tool result, reply or error, each with a relative timestamp. Finished
turns are kept in `localStorage` (`akco.traces.v1`, last 8) and survive a reload.

- **Сохранить JSON** exports the selected turn as a portable `akco.replay.v1` file. Permission
  parameters and tool arguments are included as they were recorded — review a file before
  publishing it.
- **Смотреть реплей** plays the bundled recording `frontend/public/replays/note-demo.json`
  (a real note-saving turn, paced for viewing) entirely in the browser: entity states, reply card
  and trace steps switch on recorded timers. No WebSocket, no backend, no access to the visitor's
  machine.
- `?replay=demo` opens the trace panel and auto-plays that recording on load (use it on the
  landing page or in a README GIF); `?replay=./replays/<file>.json` plays any same-origin file.

A replay file is plain JSON: `{format: "akco.replay.v1", title, prompt, provider, model, steps:
[{seq, kind, after, ...fields}], finalState, reply}` where `after` is the delay in ms from the
previous step (capped at 15 s on import). Unknown fields are dropped on load; the UI only renders
text via `textContent`.

### Controls

| Input | Action |
| :--- | :--- |
| `1` … `5` | Idle · Listening · Thinking · Error · Response (state preview; rail/keyboard switching is ignored while a live turn is running) |
| `W` (or Cyrillic `ц`) | Working (tool execution mode) |
| `0` | Deep Sleep / wake up (Wake-Up Sweep) |
| `[` / `]` or arrow keys | Cycle through all seven states |
| `Escape` | Close settings → deny a pending permission request → close the mobile rail → cancel the demo pipeline / close the reply card → Idle |
| Typed text + `Enter` / send button | With the core connected: live chat through `/ws/agent`. Offline: demo pipeline — Thinking (1.35 s) → Working (1.35 s) → Response, labelled «Демо-ответ» |
| Microphone button | Disabled while the core is connected (STT not wired yet); offline: demo Listening mode (no real audio capture) |
| Gear button / connected pill | Settings sheet: provider, model, API key, Mister/Missis, personality, voice, read-aloud toggle |
| Timeline button (next to the gear) | Trace panel: live steps of each turn, saved journal (last 8 turns), **Сохранить JSON** replay export, **Смотреть реплей** (bundled `data/demo` recording, browser-only) |
| Offline pill | Reconnect to the Agent Core |
| Moon button | Sleep / wake |
| `?state=thinking` | Initial state for screenshots/debugging |
| `?demo=1` / `?ws=…` | Force standalone demo mode / override the WebSocket URL |

### Public API

```ts
window.AKCO = {
  version: '0.1.0',
  setState(id: 'idle' | 'listening' | 'thinking' | 'working' | 'response' | 'error' | 'sleep'): boolean,
  getState(): AgentState,
  pushAudioLevel(level: number): void,   // 0..1 external audio level -> scene reactivity
  fireHaptic(kind: HapticKind): void,
  getDiagnostics(): { state; reducedMotion; hapticsSupported; lastHaptic; transitions; connection },
};
```

Haptics bridge for native shells: `window.AKCO_NATIVE = { haptic(kind, pattern) { … } }` is preferred over
`navigator.vibrate`. Kinds: `tap, select, wake, listening, thinking, working, success, error, sleep`.

### What works vs. what is demo

| Works ✅ | Not implemented / demo only ❌ |
| :--- | :--- |
| Three.js scene (WebGL2): parametric four-lobed shell, liquid-chrome core, contour with sweep shader, eyes, orbit lines, ripples, response halo, starfield, bloom, PMREM studio | Real voice input (STT): the mic button is disabled while the core is connected |
| 7-state FSM, damped transitions, Wake-Up Sweep, reduced motion, WebGL fallback | Token streaming: live replies arrive as one `response` event |
| Liquid Glass UI: top bar with real connection pill, editorial block, state rail with sliding lens, dock, reply card, settings sheet, permission card, mobile overlay | Server-side TTS in the socket loop (browser Web Speech read-aloud is optional and needs a matching voice; this PC has no Russian SAPI voice) |
| Live Agent Core bridge: text chat, real `thinking / working / response / error` events, Approve/Deny permission card, settings (provider, model, API key, honorific, personality, voice), reconnect with backoff, labelled demo fallback | Live calls to real Claude / Gemini / OpenAI keys — adapters and message formats are unit-tested, the loop was live-tested against an OpenAI-compatible server only |
| Local memory: SQLite conversation history (last 12 messages seed a new session), preference persistence in `localStorage`, permission audit log | Physical haptics on a device (only the vocabulary/bridge/transport is tested) |
| Action trace + replay: per-turn `trace` events, timeline panel, JSON export (`akco.replay.v1`), bundled browser-only demo replay (`?replay=demo`) | Voice input (STT), streaming tokens, TTS in the socket loop |
| Voice-to-Diff + Context Guard: real unified-diff preview, reason, risk badge and Approve/Deny for `edit_text_file`, `save_voice_note`, `move_to_trash`; invalid previews are rejected before the card | True live calls to real Claude / Gemini / OpenAI keys (adapters and payloads are unit-tested; end-to-end tested against an OpenAI-compatible mock only) |
| Icons 64/180/512 px, responsive 390/820/1440 px, keyboard, `?state=`, `?demo=1`, `?ws=` | Native shells (Tauri/iOS/Android); GPU performance — not verified (screenshots: headless Edge + SwiftShader) |

## Repository structure

```text
.
├── frontend/                 # Visual prototype + live Agent Core bridge (Vite 8 + TypeScript 7 + Three.js 0.188)
│   ├── src/core/             # 7 states, FSM, haptics vocabulary, AgentClient (WebSocket), SpeechSpeaker
│   ├── src/scene/            # AkcoScene, LobedSurface, OutlineTube, Eyes, WaveField, StudioEnvironment
│   ├── src/ui/               # App shell, live bridge, settings sheet, permission card, demo pipeline, rail lens
│   ├── src/styles/           # design tokens + layout/glass/responsive CSS
│   ├── public/               # icon.svg, icon-64/180/512.png
│   └── scripts/              # capture.mjs (QA + screenshots, runs with ?demo=1), render-icons.mjs
├── backend/                  # FastAPI Agent Core, connected to frontend over /ws/agent
│   ├── app/core/             # agent loop (tool calls + history), permissions, persona, security
│   ├── app/llm/              # OpenAI, Claude, Gemini, Ollama adapters with tool-calling
│   ├── app/memory/           # SQLite LocalMemoryStore (messages + audit log)
│   ├── app/tools/            # platform-aware tools: system.py (Win/macOS/Linux) + macos.py shim
│   ├── app/voice/            # TTS: macOS `say` + Windows SAPI (System.Speech), not in socket loop yet
│   ├── app/skills/           # skills registry
│   └── tests/                # pytest suite (21 passed on Windows)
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

## Vertical slice: done and next steps

Done in this slice:

1. `frontend/` ↔ `/ws/agent`: backend events (`status`, `permission_request`, `response`, `error`, `profile_updated`) drive the 7-state FSM; demo mode stays as the explicit fallback when the socket is unavailable.
2. Settings sheet (provider, model, API key, Mister/Missis, personality, voice, browser read-aloud) and permission card (Approve / Deny) are live; the permission decision is awaited by the backend (120 s timeout) and audited in SQLite.
3. Backend runtime: `LocalMemoryStore` history seeding/persistence wired into the WebSocket loop; all four adapters send real tool schemas and tool-call/tool-result messages (including Ollama).

Product hooks (agreed order):

1. ✅ **Live action trace + saved replay** (flagship for README/landing): trace panel with every turn, JSON export (`akco.replay.v1`), bundled browser-only `data/demo` replay, `?replay=demo`. See the section above.
2. ✅ **Voice-to-Diff + Context Guard** (done): real unified-diff preview computed server-side, reason and risk in the permission card, apply only after approval, invalid previews rejected before the card, diff/reason recorded in the trace. See «Voice-to-Diff and Context Guard» above.
3. Local voice secretary to Markdown: dictate → clean Markdown note in `Documents\AKCO_Notes` (reuses the notes tool and the permission card).

Then the rest of the backlog:

- Streaming tokens, server TTS in the socket loop, Task History + undo (conversation and audit log are already persisted).
- Personality System expansion (wire preset `eye_speed` / `blink_interval_sec` into the scene, store profile in SQLite).
- Autonomous Agent Mode, Skills Marketplace, Visual Computer Vision.
- Alongside: Tauri 2 shell + Python sidecar spike, real GPU frame rate / latency / native haptics measurements, and live tests with real provider keys.

## Tech stack

| Layer | Technology | Why |
| :--- | :--- | :--- |
| **Desktop Shell** | **Tauri v2** (Rust + WebView) *(planned)* | Lightweight (~10 MB vs Electron's ~150 MB), native OS permissions, fast IPC |
| **UI & 3D Entity** | **TypeScript + Vite + Three.js** (visual prototype); React when the settings/history UI grows | The 3D scene is imperative and does not need a React reconciler; zero extra abstraction in the prototype |
| **Agent Core & AI** | **Python 3.12 + FastAPI + WebSockets** (sidecar) | Best ecosystem for LLM/STT/TTS and OS automation |
| **Local Memory** | **SQLite** (WAL) + FTS5 → `sqlite-vec` | One local file, zero admin, local-first by default |
| **OS Control** | **Python stdlib + `send2trash`** now; AppleScript / `osascript` / `pyobjc` (macOS) and PowerShell / Win32 (Windows) for later actions | File/disk/notes tools already work on Windows and macOS; deeper OS control is platform-specific |
| **Local inference** | **Ollama** (dev) / **llama.cpp** (embedded) | Offline-capable mode without vendor lock-in |

Details, alternatives and verified licence notes: [`docs/00_INITIAL_ANALYSIS.md`](docs/00_INITIAL_ANALYSIS.md) (section C).
