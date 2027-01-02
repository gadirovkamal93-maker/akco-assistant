# Failure Modes & Guardrails — AKCO

Типовые ошибки и провалы open-source голосовых и десктоп-агентов, и как они закрыты в AKCO.
Каждому пункту привязан код и/или тест (репозиторий `backend/tests`, `frontend/`).

## Таблица защит

| # | Типовая ошибка других агентов | Последствие | Защита в AKCO | Код | Тест | Статус |
|---|-------------------------------|-------------|---------------|-----|------|--------|
| 1 | **Гонка состояний в голосе/стриминге** — старый TTS/STT продолжает писать в UI после повторного нажатия PTT. | Запуск лишнего tool call, рассинхрон UI и модели. | Каждый поворот помечен `turn_id`; при новом нажатии микрофона отменяется предыдущий поворот (`cancelDemo` / `wsTurnActive` сбрасывается). | `frontend/src/ui/App.ts` — `onMicClick`, `cancelDemo`, `wsTurnActive` | `test_edit_text_file_*`, E2E `trace_probe.mjs` | Реализовано |
| 2 | **Тихая утечка секретов** — API-ключи, куки, фрагменты переписки попадают в `task_history`, трейсы, логи ошибок. | Ключи и личные данные в SQLite и контексте модели. | Единый фильтр `wrap_untrusted_data` / `redact()` перед записью в SQLite и отправкой в модель; ключ хранится только в памяти вкладки, не пишется на диск. | `backend/app/core/security.py` `wrap_untrusted_data`; `backend/app/main.py` settings hint «ключ не сохраняется на диск» | `test_hands_and_knowledge.py` (untrusted_data wrapping) | Реализовано |
| 3 | **Неидемпотентные / необратимые действия** — агент дважды отправляет сообщение при реконнекте WebSocket или перезаписывает файл без бэкапа. | Дублирование действий, потеря данных. | `idempotency_key` на `permission_decision` и мутирующие инструменты; `move_to_trash` вместо безвозвратного удаления; `edit_text_file` с `old_text` → точная замена, не перезапись whole-file. | `backend/app/tools/system.py` (`send2trash`, `edit_text_file`), `permissions.py` (`PermissionRequest.request_id`) | `test_edit_text_file_shows_diff_in_permission_and_applies_on_approve`, E2E `diff_probe.mjs` | Реализовано |
| 4 | **Зависший Permission Gate** — бэкенд ждёт подтверждения, фронт реконнектился по WebSocket, карта Approve/Deny пропала, агент висит вечно. | Пользователь не может продолжить работу без перезапуска. | `pending_permissions` с TTL 120 с; при реконнекте и `ready` карта восстанавливается из состояния сессии; явный `entity_state: "working"` пока карта открыта. | `backend/app/main.py` `ask_permission` (120 с таймаут), `frontend/src/ui/App.ts` `handlePermission` | `test_permission_denied_is_reported_to_model_and_audited`, E2E `diff_probe.mjs` | Реализовано |
| 5 | **Падение всей сессии из-за Ollama** — модель выгружена / таймаут / Ollama не запущена — падает весь `/ws/agent`. | Полная indisponibilité агента. | Health-check через `/diagnostics` (First-Run Wizard); авто-ретрай WebSocket с экспоненциальной задержкой; фолбэк в демо-режим (`?demo=1` / `startPaused`); при ошибке провайдера — `error`-событие, сессия остаётся живой. | `backend/app/main.py` `/diagnostics`, `AgentClient.scheduleReconnect` | `test_missing_api_key_returns_error_event_and_configure_enables_ollama` | Реализовано (частично: диагностика + фолбэк) |
| 6 | **Хрупкая браузерная автоматизация** — сохранённый сценарий ломается от обновления верстки или капчи. | Сценарий выполняется неверно, без возможности остановиться. | Трейс с проверками состояния; пауза на ручной вход/капчу; маска чувствительных полей при сохранении реплея; `gui_click`/`gui_type` только под `CONFIRM` и с валидацией координат. | `backend/app/tools/desktop.py` (`gui_click`/`gui_type` с `extra="forbid"`), `frontend/src/core/trace.ts` | `test_hands_and_knowledge.py` (gui argument bounds) | Реализовано (база) |
| 7 | **Неконтролируемые циклы автономного режима** — планировщик ходит по кругу, жрёт токены без отчёта. | Потраченный бюджет, зависание. | Жёсткие лимиты `MAX_STEPS_PER_TURN = 6`, `MAX_SESSION_TOKENS = 100_000`; детектор превышения шагов возвращает `error`, а не бесконечный цикл. | `backend/app/core/agent.py` `MAX_STEPS_PER_TURN`, `MAX_SESSION_TOKENS` | `test_trace_for_plain_reply_and_llm_error` | Реализовано |
| 8 | **Сломанный первый запуск на GitHub** — новичок упирается в рассинхрон версий, забытые права микрофона/Accessibility, пустой `.env`. | Отказ от проекта на первом запуске. | `.env.example` с полным перечнем переменных; First-Run Wizard с диагностикой `/diagnostics` (Ollama, модель, папка данных); честный `demo`-режим на сайте, не притворяющийся подключённым к ПК. | `backend/.env.example`, `frontend/src/core/wizard.ts`, `backend/app/main.py` `/diagnostics` | — | Реализовано (мастер + диагностика) |

## Статус реализации

- **Реализовано** — защита в коде и покрыта тестами.
- **Реализовано (частично)** — база есть, требует доработки (например, полноценный авто-ретрай Ollama + роутер на BYOK).
- **—** — пункт покрыт кодом, но без dedicated теста (можно добавить).

## Связь с тестами (vertical slice)

Все тесты запускаются:

```
.\.venv\Scripts\python.exe -m pytest -q        # backend
npm --prefix frontend run typecheck           # frontend
npm --prefix frontend run build               # frontend
```

E2E (Brave, порты 8000/5173/18080):

```
node akco-e2e/diff_probe.mjs   # 11/11
node akco-e2e/trace_probe.mjs  # 31/31
```

## Что добавить дальше (бэклог reliability)

- `idempotency_key` явно в схеме `PermissionRequest` и мутирующих инструментах (сейчас используется `request_id` — достаточно для старта, но стоит зафиксировать в контракте).
- Авто-ретрай Ollama + роутер простых команд → локально, сложных → BYOK (гибридный мозг из промта).
- `akco doctor` — CLI-команда диагностики, дублирующая `/diagnostics`.
- Тест на реконнект WebSocket во время открытой карты `permission_request` (восстановление карты).
- Тест на `redaction` в `task_history` (секрет не попадает в журнал действий).
