# System Architecture

## Design Principles
1. **Model Independence:** The UI and Agent Core never depend on a specific LLM vendor. Switching between Gemini, Claude, and OpenAI (or a local model) happens in one adapter layer.
2. **Permission-First Execution:** No destructive or sensitive OS action runs without an explicit user approval token and an audit log entry.
3. **Local-First Privacy:** Conversation history, user profile (`Mister` / `Missis`), notes, and action logs live locally on the machine. Files are only sent to an LLM when the user explicitly requests a task involving them.
4. **Action Narration:** The agent explains *what* it is doing and *why* on screen, both in text/UI status and (when enabled) via voice.

## High-Level Layers

```text
+-------------------------------------------------------------------+
|  USER INTERFACE & EXPERIENCE (Tauri + React + Three.js)           |
|  - 3D Entity (idle, listening, thinking, speaking, acting)        |
|  - Text & Voice Input / Output                                    |
|  - Permission Confirmation Modal & Live Action Feed               |
+-------------------------------------------------------------------+
                                  |  WebSocket / REST (localhost)
+-------------------------------------------------------------------+
|  AGENT CORE (Python / FastAPI)                                    |
|  - Request Understanding & Task Planner                           |
|  - Persona Engine (Mister / Missis addressing, action narration)  |
|  - Permission Gate & Audit Logger                                 |
+-------------------------------------------------------------------+
       |                    |                    |
+--------------+    +---------------+    +--------------------------+
| INTELLIGENCE |    |    MEMORY     |    | COMPUTER & AUTOMATION    |
| - Gemini     |    | - User Profile|    | - macOS File Manager     |
| - Claude     |    | - Notes Store |    | - Local Search           |
| - OpenAI     |    | - Chat History|    | - App & Screen Context   |
| (Unified API)|    | - Project Ctx |    | - System Optimization    |
+--------------+    +---------------+    +--------------------------+
                                  |
+-------------------------------------------------------------------+
|  SYSTEM LAYER (macOS)                                             |
|  - File System, Spotlight/mdfind, AppleScript, Accessibility API  |
+-------------------------------------------------------------------+
```

## Key Modules

### 1. Intelligence (`backend/app/llm/`)
- `base.py`: Abstract `LLMProvider` interface (`generate`, `stream`, `tool_call`).
- `providers.py`: Adapters for **Google Gemini**, **Anthropic Claude**, and **OpenAI ChatGPT**, plus a `ModelRouter` that picks the right provider based on user config or task type.

### 2. Persona & Narration (`backend/app/core/persona.py`)
- Stores owner title (`Mister` / `Missis` / custom) and name.
- Injects consistent system instructions so the assistant:
  - Addresses the owner respectfully (`Mister` / `Missis`).
  - Explains on-screen actions step-by-step before and after execution.

### 3. Permission Gate (`backend/app/core/permissions.py`)
- Classifies every tool call into risk tiers:
  - `SAFE` (read-only search, listing files, reading notes) -> auto-allowed (configurable).
  - `CONFIRM` (creating/moving/deleting files, system optimization, running commands, opening apps) -> pauses execution and sends a `permission_request` event over WebSocket to the UI.
- Logs every decision (approved/denied, timestamp, parameters) locally.

### 4. macOS Computer Layer (`backend/app/tools/macos.py`)
- File operations (create, move, organize, search via `mdfind`/Python).
- Voice-to-note creation (Markdown notes saved locally).
- System optimization helpers (safe cache inspection, disk usage analysis, process overview — always gated by confirmation).
- Screen/app narration hooks (active window / app awareness via macOS Accessibility / AppleScript).
