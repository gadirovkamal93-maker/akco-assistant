# AGENTS.md — AKCO (Аксо)

## Что такое AKCO
Локальный голосовой ИИ-агент (Personal Intelligence System). Связка `frontend/` (Vite + TypeScript + Three.js) ↔ `backend/` (FastAPI + Python 3.12) по WebSocket `/ws/agent`.

## Стек
- Backend: FastAPI, uvicorn, pydantic v2, httpx, send2trash, Python 3.12 (`.venv`)
- Frontend: Vite, TypeScript, Three.js, Inter шрифт, Web Audio API, Web Speech API
- Сборка: `npm --prefix frontend run build`, `npm --prefix frontend run typecheck`
- Тесты backend: `.\.venv\Scripts\python.exe -m pytest -q` (из `backend/`)
- Тесты frontend: E2E через `akco-e2e\diff_probe.mjs` и `trace_probe.mjs` (Brave)

## Ключевые модули (уже реализованы)
- `backend/app/main.py` — FastAPI приложение, WebSocket `/ws/agent`, эндпоинт `/diagnostics`, `/health`, `/presets`, `/skills`
- `backend/app/core/agent.py` — `AgentSession`, повороты агента, `MAX_STEPS_PER_TURN=6`, `MAX_SESSION_TOKENS=100_000`, Voice-to-Diff, Context Guard
- `backend/app/core/security.py` — `wrap_untrusted_data`, `get_tool_json_schema`, `validate_tool_arguments`, `is_safe_path`
- `backend/app/core/permissions.py` — `RiskLevel`, `PermissionRequest`, `ActionAuditEntry`
- `backend/app/core/persona.py` — `UserProfile`, голоса, личности, системный промпт
- `backend/app/tools/system.py` — `edit_text_file`, `save_voice_note`, `move_to_trash`, `preview_tool`, `analyze_storage`
- `backend/app/tools/desktop.py` — `open_url`, `open_app`, `gui_click`, `gui_type`
- `backend/app/tools/web_knowledge.py` — `get_weather`, `search_knowledge`
- `backend/app/memory/store.py` — `LocalMemoryStore` (SQLite)
- `backend/app/llm/providers.py` — OpenAI, Claude, Gemini, Ollama адаптеры с реальными JSON-схемами
- `backend/app/llm/base.py` — `ChatMessage`, `LLMResponse`, `ToolCallRequest`
- `backend/app/skills/registry.py` — навыки и инструменты
- `frontend/src/ui/App.ts` — главный UI, PermissionCard, trace/replay, Earcons (звук), режимы плотности (Orb/Deck/Showcase)
- `frontend/src/core/haptics.ts` — тактильная обратная связь
- `frontend/src/core/sound.ts` — Earcons (Web Audio API)
- `frontend/src/core/agent-client.ts` — WebSocket клиент `/ws/agent`
- `frontend/src/core/wizard.ts` — First-Run Wizard (мастер первого запуска)
- `frontend/src/core/trace.ts` — трассировка и реплей (`?replay=demo`)
- `frontend/src/styles/tokens.css` — дизайн-токены (Liquid Glass)
- `frontend/src/styles/app.css` — стили приложения

## Protected apps/data (не трогать)
Brave, CS2, Dota 2, Steam, Discord, After Effects, Roblox/Roblox Studio, Fishstrap, Telegram, AKCO project files, AbsentMotion, personal projects/OneDrive, `pagefile.sys`.

## Git
- Главная ветка: `main`
- Small fixes: `fix/<что>`
- Feature branches: `func/<задача>`

## Отладка
- Backend логи: `C:\Users\gadir\AppData\Local\Temp\opencode\akco-e2e\backend.err.log`
- Frontend логи: `C:\Users\gadir\AppData\Local\Temp\opencode\akco-e2e\vite.err.log`
- Mock OpenAI: `C:\Users\gadir\AppData\Local\Temp\opencode\akco-e2e\mock.err.log`
- Порты: 8000 (backend), 5173 (frontend), 18080 (mock)
