# AKCO *(Working Title)*

> Personal macOS AI Assistant with a 3D interactive entity, voice/text interface, local-first privacy, and permission-gated computer control.

## Vision
1. **Phase 1 (v0.1):** A reliable, daily-driver personal assistant for **macOS** — one agent, one computer, real tasks.
2. **Phase 2 (Future):** A polished commercial desktop product with modular AI providers and extensible automation.

## Chosen Tech Stack (Option A)
Instead of Java, we use **Option A** for maximum development speed, native macOS feel, and rich 3D/AI ecosystem support:

| Layer | Technology | Why |
| :--- | :--- | :--- |
| **Desktop Shell** | **Tauri v2** (Rust + WebView) | Lightweight (~10 MB vs Electron's ~150 MB), native macOS permissions, fast IPC. |
| **UI & 3D Entity** | **React + TypeScript + Three.js** | Rapid UI iteration, smooth 60fps 3D entity & HUD animations. |
| **Agent Core & AI** | **Python 3.12 + FastAPI + WebSockets** | Best ecosystem for LLMs (Gemini, Claude, OpenAI), local search, and voice (STT/TTS). |
| **Local Memory** | **SQLite** (structured state & logs) + local vector/FTS search | Zero-cloud-leakage local storage; works offline when needed. |
| **OS Control (macOS)** | **Python + AppleScript / `osascript` / `pyobjc`** | Native file ops, app launching, screen context, and system optimization. |

## Core v0.1 Capabilities
- **Model-Agnostic Intelligence:** Unified adapter supporting **Gemini**, **Claude (Anthropic)**, and **ChatGPT (OpenAI)**.
- **Persona & Addressing:** Polite, clear narration of actions; addresses the owner as **Mister / Missis** (configurable in user profile).
- **Voice & Text:** Dictate notes by voice, issue commands, and get spoken/visual explanations of what happens on screen.
- **Permission Gate:** Every sensitive action (deleting files, running shell commands, modifying system settings) requires explicit user confirmation and is recorded in an audit log.
- **Local-First Privacy:** Runs only when the computer is on; no background telemetry or unauthorized file uploads.

## Repository Structure
```text
.
├── docs/
│   ├── ARCHITECTURE.md   # Modular system design & data flow
│   └── ROADMAP.md        # Staged plan from v0.1 to commercial product
├── backend/              # Python FastAPI Agent Core, LLM adapters, macOS tools, memory
├── frontend/             # Tauri + React + TypeScript + Three.js 3D UI
└── .gitignore
```
