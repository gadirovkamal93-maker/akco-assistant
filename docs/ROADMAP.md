# Development Roadmap

> **Status note (31.12.2026):** Stages 1–2 of the visual brief (identity, 7-state entity, animations, haptics
> vocabulary, Liquid Glass UI, QA screenshots) are implemented in `frontend/` (branch
> `feat/visual-prototype-stage1`). **The vertical slice is wired:** the UI connects to the local Agent Core
> over `/ws/agent` (text chat, real `thinking / working / response / error` events, permission card,
> provider/model/voice/personality settings, SQLite conversation history) and falls back to the labelled
> demo flow when the core is offline. Still open: Tauri shell, real STT, token streaming, server-side TTS
> in the loop, and live tests against real Claude/Gemini/OpenAI keys.
> See [`00_INITIAL_ANALYSIS.md`](./00_INITIAL_ANALYSIS.md) for the full A–H plan, milestones and risks.

## Stage 1: AKCO Core (v0.1 Foundation)
**Goal:** Working macOS desktop shell + 3D entity + text chat + multi-model adapter (Gemini, Claude, OpenAI) + Persona (`Mister` / `Missis`).
- [ ] Initialize Tauri + React + Three.js frontend with base 3D entity states (`idle`, `thinking`, `speaking`).
  *Browser prototype done in Vite + TypeScript + Three.js with 7 states; Tauri shell not started.*
- [x] Initialize Python FastAPI WebSocket backend (`/ws/agent`, runs on Windows and macOS).
- [x] Implement unified `LLMProvider` for Gemini, Claude, OpenAI (+ Ollama) with tool-calling.
  *Message formats are unit-tested; the live loop is verified through an OpenAI-compatible server, real vendor keys are not tested yet.*
- [x] Add User Profile settings (`title`: Mister / Missis, active model) — settings sheet in the UI + `update_profile` over WebSocket.

## Stage 2: Memory & Voice Notes
**Goal:** Persistent context, local search, and voice-dictated notes.
- [x] SQLite storage for conversation history and action audit log (`backend/app/memory/store.py`, `~/.akco/memory.db`).
  *UI preferences (provider/model/voice/personality/speech toggle) live in `localStorage`; profile updates are per-session for now.*
- [x] Local Markdown notes manager + file search/read tools (`save_voice_note` needs confirmation, search/read are safe).
- [ ] Voice input (STT) and voice output (TTS) pipeline for hands-free note taking.
  *Partial: browser Web Speech reads replies aloud when a matching voice is installed; STT and server TTS in the socket loop are not wired.*

## Stage 3: macOS Control & Narration
**Goal:** Safe, permission-gated computer control and on-screen action explanation.
- [x] Permission Gate UI modal (Approve / Deny every sensitive action) — backend waits for the decision with a timeout and writes the audit log.
- [x] File management & workspace setup tools (notes, file search/read, Windows Recycle Bin / macOS Trash, disk usage).
- [ ] Safe macOS optimization tools (disk/cache analysis, cleanup with confirmation).
- [ ] Active window / screen context narration.

## Stage 4: Intelligence & Commercial Polish
**Goal:** Multi-agent routing, custom workflows, packaging for distribution.
- [ ] Smart model routing (fast/cheap model for simple tasks, frontier model for complex reasoning).
- [ ] Extensible plugin/tool SDK.
- [ ] Signed macOS `.dmg` installer & onboarding flow.
