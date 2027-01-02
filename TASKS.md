# TASKS.md — AKCO

## Текущее состояние
Проект собран и запушен в `main` (коммит `43f71f8`). Реализовано:
- Core Agent + WebSocket `/ws/agent`
- Permission Gate (Approve/Deny + diff + reason/risk)
- Voice-to-Diff + Context Guard
- 4 провайдера LLM (Ollama/OpenAI/Claude/Gemini) с реальными JSON-схемами
- SQLite память, трассировка + реплей
- Sensory layer (Earcons, Mute toggle, density modes Orb/Deck/Showcase)
- First-Run Wizard + `/diagnostics` + `.env.example`
- 37 backend тестов, frontend typecheck + build чистые
- E2E: diff_probe 11/11, trace_probe 31/31

## Задачи (брать по одной, ветка func/<задача>)
1. [ ] Запустить проект с нуля как новый пользователь, проверить состояния и функции, составить отчёт (works / broken / how to reproduce)
2. [ ] Проверить консоль браузера на ошибки, пропавшие файлы, зашитые ключи в коде
3. [ ] Создать `docs/03_EXTENSION_PLAN.md` или обновить существующие docs на основе `docs/FAILURE_MODES.md`
4. [ ] Добавить `idempotency_key` в схему `PermissionRequest` и мутирующие инструменты
5. [ ] Гибридный роутер: простые команды → Ollama, сложные → BYOK
6. [ ] CLI `akco doctor` (дублирует `/diagnostics`)
7. [ ] Тест на реконнект WebSocket во время открытой карты `permission_request`
8. [ ] Тест на `redaction` в `task_history` (секрет не попадает в журнал)

## Правила работы
- Ветка: `func/<задача>` для фич, `fix/<что>` для мелких ошибок
- Не удалять и не переписывать целиком
- Интерфейс и главный цикл не трогать без необходимости
- Добавлять обработку ошибок и простой тест к каждой задаче
- Конец: объяснение простыми словами + PowerShell команда для проверки
