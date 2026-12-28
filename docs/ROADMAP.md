# Development Roadmap

> **Status note (28.12.2026):** Stages 1–2 of the visual brief (identity, 7-state entity, animations, haptics
> vocabulary, Liquid Glass UI, QA screenshots) are implemented as a **demo prototype** in `frontend/`
> (branch `feat/visual-prototype-stage1`). The backend scaffold exists but is not wired to the frontend yet.
> See [`00_INITIAL_ANALYSIS.md`](./00_INITIAL_ANALYSIS.md) for the full A–H plan, milestones and risks.

## Stage 1: AKCO Core (v0.1 Foundation)
**Goal:** Working macOS desktop shell + 3D entity + text chat + multi-model adapter (Gemini, Claude, OpenAI) + Persona (`Mister` / `Missis`).
- [ ] Initialize Tauri + React + Three.js frontend with base 3D entity states (`idle`, `thinking`, `speaking`).
- [ ] Initialize Python FastAPI WebSocket backend.
- [ ] Implement unified `LLMProvider` for Gemini, Claude, and OpenAI.
- [ ] Add User Profile settings (`title`: Mister / Missis, active model).

## Stage 2: Memory & Voice Notes
**Goal:** Persistent context, local search, and voice-dictated notes.
- [ ] SQLite storage for conversation history, user preferences, and action logs.
- [ ] Local Markdown notes manager + fast local file/note search.
- [ ] Voice input (STT) and voice output (TTS) pipeline for hands-free note taking.

## Stage 3: macOS Control & Narration
**Goal:** Safe, permission-gated computer control and on-screen action explanation.
- [ ] Permission Gate UI modal (Approve / Deny every sensitive action).
- [ ] File management & workspace setup tools.
- [ ] Safe macOS optimization tools (disk/cache analysis, cleanup with confirmation).
- [ ] Active window / screen context narration.

## Stage 4: Intelligence & Commercial Polish
**Goal:** Multi-agent routing, custom workflows, packaging for distribution.
- [ ] Smart model routing (fast/cheap model for simple tasks, frontier model for complex reasoning).
- [ ] Extensible plugin/tool SDK.
- [ ] Signed macOS `.dmg` installer & onboarding flow.
