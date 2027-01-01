# AKCO — этапы 3–4: голос, память, инструменты и нативные хаптики

> **Статус (31.12.2026):** 🟡 проект и промпты для следующих этапов. Вертикальный срез этапа 1 уже
> выполнен и описан в корневом [`README.md`](../README.md): `frontend/` подключён к FastAPI по
> `/ws/agent`, работают текстовый чат, реальные события `thinking/working/response/error`, permission
> card, настройки профиля и SQLite-история. Ничего из **этого файла** (STT, стриминг токенов,
> векторная память, нативные хаптики) в срез ещё не входит; код-эскизы — ТЗ на следующие итерации,
> перед копированием проверяйте актуальные версии библиотек и лицензии.
>
> **Предусловие выполнено:** визуальный слой в `akco-assistant/frontend`, WebSocket к FastAPI,
> события состояния и permission gate уже есть — можно подключать голос и расширять инструменты.

---

## 0. Общий контракт событий (Frontend ↔ Agent Core)

Один WebSocket (`ws://127.0.0.1:<port>/ws/agent?token=<session-token>`), JSON-сообщения с полем `type`.
Клиентская сторона переводит события в `window.AKCO.setState(...)` **только** по факту события.

| Направление | `type` | Поля | Реакция прототипа |
| :--- | :--- | :--- | :--- |
| S→C | `ready` | `entity_state: "idle"`, `message`, `profile` | `setState('idle')`, приветствие в карточке |
| C→S | `chat` | `text`, `request_id` | — (UI уже в `thinking`) |
| C→S | `cancel` | `request_id` | `Escape` во время запроса |
| S→C | `status` | `entity_state: "thinking" \| "working"`, `detail?` | `setState(entity_state)` |
| S→C | `token` | `request_id`, `delta` | дописывание текста в карточке ответа |
| S→C | `permission_request` | `entity_state: "working"`, `request: {request_id, action_name, description, parameters, risk_level, reason, diff}` | карточка «Разрешить / Отклонить» с unified-diff, причиной и риском; состояние остаётся `working`, контур «дышит» |
| C→S | `permission_response` | `request_id`, `approved` | — |
| S→C | `response` | `request_id`, `message`, `tokens_used` | `setState('response')` + финальный текст |
| S→C | `error` | `message`, `code?` | `setState('error')` + текст ошибки |
| S→C | `trace` | `turn_id`, `seq`, `at`, `kind` (`turn_started` / `model_call` / `tool_call` / `permission_request` / `permission_decision` / `tool_result` / `assistant_reply` / `error`) + поля шага | панель «Трасса действий»: живой журнал шагов; готовый ход экспортируется в `akco.replay.v1` и проигрывается в браузере |
| S→C | `stt_partial` / `stt_final` | `text`, `request_id` | `listening` → после `stt_final` уходит `chat` |
| S→C | `tts_start` / `tts_chunk` / `tts_end` | `request_id`, `format`, `sample_rate`, `data?` | воспроизведение; амплитуда → `window.AKCO.pushAudioLevel(level)` |

Правила: один активный `request_id`; при отмене backend отменяет `asyncio.Task` и прекращает TTS;
`listening` показывается только при открытом микрофоне; ошибка соединения → `error` с понятным текстом.

---

## 1. Этап 3 — голос

### 1.1. Поток данных

```text
[Микрофон / Web Audio 16 kHz mono]
   │  PCM-фреймы (AudioWorklet, 20–40 мс) + локальный VAD
   ▼  WebSocket (бинарные кадры или base64 в JSON)
[Agent Core: STT-очередь]  ── faster-whisper (CTranslate2, int8) ──► частичный/финальный текст
   │  stt_final
   ▼
[Agent Core: run_turn] ── LLM ──► [TTS-адаптер] ──► поток аудио (PCM/WAV/Opus)
   │  tts_start / tts_chunk / tts_end
   ▼
[Frontend: <audio>/WebAudio]  ── амплитуда ──► window.AKCO.pushAudioLevel(level)
```

- **Push-to-talk в v0.1**, wake word — позже (и только с постоянным индикатором в menu bar).
- Микрофон открывается только по явному действию (клик по кнопке или удержание клавиши); повторный клик / `Escape` закрывает поток.
- VAD (Silero VAD) отсекает тишину: это лечит главную болезнь Whisper — «галлюцинации» на шуме и тишине.

### 1.2. STT: faster-whisper (план)

Код — MIT (`SYSTRAN/faster-whisper`); веса Whisper — MIT (проверьте карточку выбранной модели).
Модели: `tiny`/`base` — быстрые черновики, `small`/`medium` — компромисс для CPU, `large-v3`/`turbo` — GPU.

```python
# backend/app/voice/stt.py — ЭСКИЗ, не запускалось
from functools import lru_cache
import numpy as np
from faster_whisper import WhisperModel

@lru_cache(maxsize=1)
def _model(name: str = "small", device: str = "auto", compute_type: str = "int8") -> WhisperModel:
    return WhisperModel(name, device=device, compute_type=compute_type)

def transcribe_pcm16(pcm: bytes, sample_rate: int = 16000, language: str | None = "ru") -> str:
    """PCM mono int16 → текст. VAD отсекает тишину и шум."""
    audio = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768.0
    if audio.size < int(sample_rate * 0.25):
        return ""
    segments, _info = _model().transcribe(
        audio,
        language=language,          # None → автоопределение
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 350},
        beam_size=3,
        condition_on_previous_text=False,  # меньше «зацикливаний» на коротких фразах
    )
    return " ".join(seg.text.strip() for seg in segments).strip()
```

Критерии приёмки этапа STT: русская фраза 3–8 с распознаётся с приемлемой точностью на целевом Mac;
тишина/шум дают пустую строку; задержка первого частичного результата ≤ 1.5 с (CPU `small` — целевой ориентир, замеряется на устройстве).

### 1.3. TTS: сравнение и рекомендация

Проверено по GitHub API на 28.12.2026 (лицензии и статус репозиториев могут измениться):

| Вариант | Лицензия / статус | Языки | Плюсы | Минусы |
| :--- | :--- | :--- | :--- | :--- |
| **macOS `say`** (уже в `backend/app/voice/engine.py`) | системный, бесплатно | русский, английский и др. | 0 зависимостей, офлайн, мгновенное внедрение | «системный» голос, мало эмоций |
| **Chatterbox** (`resemble-ai/chatterbox`) | код MIT; **репозиторий в архиве с августа 2026** | Multilingual V3 — 23+ языка (русский проверять на своём тексте), Turbo, Nano | качество и клонирование голоса | архив → нет поддержки и обновлений; фиксируйте версию весов и проверяйте русскую фонетику |
| **EmoVoice** | код MIT, **веса CC-BY-NC** | EN, ZH | эмоциональная выразительность | NC-веса нельзя в коммерческий продукт; русского нет |
| **EmotiVoice** | Apache-2.0 | EN, ZH | лицензия дружелюбна | русского нет |
| **Dia** | Apache-2.0 | только английский | диалоговость | русского нет |
| **ElevenLabs / Cartesia** (облако) | коммерческие API | русский и др. | лучшее качество/эмоции/задержка | платно, данные уходят в облако; проверяйте актуальные тарифы и лимиты на официальных сайтах |

**Рекомендация:** v0.1 — `say` за протоколом `TTSEngine`; затем локальный TTS для русского, если
найдётся приемлемая по качеству и лицензии модель; облачный TTS — явная опция «Голос в облаке»
с предупреждением в UI. Не обещать «эмоциональный русский голос Chatterbox» до реального теста.

```python
# backend/app/voice/tts.py — ЭСКИЗ, не запускалось
from typing import Protocol, AsyncIterator
from enum import Enum

class Emotion(str, Enum):
    CALM = "calm"; JOY = "joy"; TENSION = "tension"; FATIGUE = "fatigue"

class TTSEngine(Protocol):
    async def synthesize(self, text: str, voice_id: str, emotion: Emotion, lang: str = "ru") -> AsyncIterator[bytes]: ...

def emotion_for_state(entity_state: str) -> Emotion:
    return {
        "response": Emotion.JOY,
        "error": Emotion.TENSION,
        "sleep": Emotion.FATIGUE,
    }.get(entity_state, Emotion.CALM)
```

- **Эмоция следует за состоянием:** `response → joy`, `error → tension`, `sleep → fatigue`, остальные — `calm` (в репозитории уже есть `emotion_for_state`).
- На фронте: при `tts_chunk` создаём/дописываем `MediaSource` или ставим чанки в очередь WebAudio; AnalyserNode считает RMS → `AKCO.pushAudioLevel(rms)` — ядро и глаза реагируют на **реальный** голос.

### 1.4. Клиентская часть (эскиз)

```ts
// frontend/src/audio/mic.ts — ЭСКИЗ, не запускалось
export async function openMic(onPcm: (chunk: ArrayBuffer) => void, onLevel: (rms: number) => void) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, sampleRate: 16000 },
  });
  const ctx = new AudioContext({ sampleRate: 16000 });
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser(); analyser.fftSize = 512;
  source.connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(buf);
    let sum = 0; for (const v of buf) sum += v * v;
    onLevel(Math.min(1, Math.sqrt(sum / buf.length) * 4));
  }, 50);
  // PCM-захват через AudioWorklet → Int16Array → onPcm(chunk.buffer)
  return { stop: () => { clearInterval(timer); stream.getTracks().forEach(t => t.stop()); void ctx.close(); } };
}
```

> Эскиз намеренно не включает полный AudioWorklet: конкретную реализацию capture-процессора
> нужно написать и протестировать в браузере (Chrome/Safari WebView различаются).

### 1.5. Промпт для ИИ-исполнителя (этап 3)

```text
Ты работаешь в репозитории akco-assistant. Сначала убедись, что выполнен этап 1 (вертикальный срез:
frontend этого репозитория подключён к /ws/agent, состояния приходят из событий backend).
Задача: добавить push-to-talk голосовой ввод и озвучку ответов.
Требования:
1. backend/app/voice/stt.py: функция transcribe(pcm16, sample_rate) на faster-whisper с VAD;
   модель из env AKCO_STT_MODEL (по умолчанию "small"), language из env AKCO_STT_LANG ("ru").
2. backend/app/voice/tts.py: протокол TTSEngine + MacSayEngine (через существующий speak_macos),
   эмоция из emotion_for_state. Никаких облачных вызовов без явного согласия пользователя.
3. main.py: бинарные/JSON-кадры аудио от клиента → накопление → при тишине/VAD-конце transcribe →
   событие stt_final → запуск run_turn. Новые события: stt_partial, stt_final, tts_start, tts_chunk, tts_end.
4. Frontend: кнопка микрофона в dock открывает поток, шлёт PCM, при stt_final переводит FSM в thinking;
   во время воспроизведения TTS амплитуда идёт в window.AKCO.pushAudioLevel; Escape закрывает микрофон
   и останавливает озвучку. Состояние listening — только при открытом микрофоне.
5. Тесты: pytest на emotion_for_state и на пустой/шумовой PCM (пустая строка); ручной чек-лист для
   русского и английского. Не утверждай, что тесты прошли, если не запускал их.
Ограничения: никаких секретов в коде; Windows-разработка не должна ломать импорт macOS-модулей.
```

**Риски этапа 3:** задержка STT+TTS на CPU → ощущение «тормоза» (лечится моделями `base/small`, VAD и стримингом); галлюцинации Whisper → VAD + `condition_on_previous_text=False`; лицензии и архивность TTS (см. таблицу); отсутствие русского в open-weight TTS; перебивание озвучки пользователем (barge-in) → глушить TTS при открытии микрофона; приватность → явный индикатор микрофона.

---

## 2. Этап 4 — память и инструменты

### 2.1. SQLite-схема (эволюция существующего `LocalMemoryStore`)

```sql
-- backend/app/memory/migrations/001_init.sql (эскиз)
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, title TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL,            -- user | assistant | tool | system
  content TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
  content, content='messages', content_rowid='id', tokenize='unicode61 remove_diacritics 2'
);
-- триггеры синхронизации messages ↔ messages_fts (AI/AU/AD)

CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,            -- preference | fact | decision | project
  content TEXT NOT NULL,
  source_message_id INTEGER REFERENCES messages(id) ON DELETE SET NULL,
  confidence REAL DEFAULT 0.5,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  deleted_at TEXT                -- мягкое удаление, «забыть»
);
CREATE TABLE IF NOT EXISTS audit_log (   -- уже есть в store.py, оставляем
  id INTEGER PRIMARY KEY AUTOINCREMENT, timestamp TEXT NOT NULL, action_name TEXT NOT NULL,
  risk_level TEXT NOT NULL, approved INTEGER NOT NULL, summary TEXT NOT NULL
);
```

- На v0.1–v0.2 достаточно `messages` + FTS5 (поиск по истории, токенизация Unicode для русского).
- `sqlite-vec` (векторный поиск) — следующим шагом, когда FTS перестанет находить по смыслу; эмбеддинги — локальная модель или облако по выбору.
- **Mem0** (Apache-2.0) и **Letta** (Apache-2.0) подключаются адаптером `MemoryBackend` позже, если понадобится извлечение фактов и дедупликация; `Graphiti` — если действительно нужны временные графы. Для v0.1 они — лишняя зависимость и потенциальная утечка данных.
- Память в облако не уходит. Пользователь может посмотреть, изменить и удалить любую запись (`memories.deleted_at`, затем физическая чистка).

### 2.2. Извлечение и использование памяти

- После каждого `response` — фоновый шаг «извлечение фактов»: LLM получает последний обмен и возвращает JSON `[{kind, content, confidence}]`; записи с низкой уверенностью не сохраняются; дубли отсекаются нормализованным сравнением + FTS.
- Перед `thinking` в system-контекст подмешиваются релевантные `memories` (семантика/FTS) и последние сообщения; лимит по токенам.
- Никаких сканирований личных файлов без явного разрешения.

### 2.3. Инструменты и permission gate

```python
# backend/app/tools/contract.py — ЭСКИЗ
from dataclasses import dataclass
from enum import Enum
from typing import Any, Awaitable, Callable

class Risk(str, Enum):
    SAFE = "SAFE"          # только чтение
    CONFIRM = "CONFIRM"    # изменение системы / файлов / запуск

@dataclass(frozen=True)
class ToolSpec:
    name: str
    description: str
    schema: dict[str, Any]     # JSON Schema аргументов
    risk: Risk
    handler: Callable[[dict[str, Any]], Awaitable[dict[str, Any]]]
```

- **SAFE:** `search_local_files`, `read_local_file`, `analyze_macos_storage` (только чтение), `list_notes`.
- **CONFIRM:** `save_voice_note`, `move_to_trash` (всегда в корзину, никогда `rm`), `open_app`, `run_shell` (белый список), системные настройки.
- **UI-карточка разрешения** (её нужно добавить в `App.ts`): при `permission_request` показывается стеклянная карточка с названием действия, параметрами (человекочитаемо), кнопками «Разрешить» / «Отклонить»; фокус на «Отклонить»; ответ отправляется `permission_response`. Пока карточка открыта, состояние остаётся `working`, но контур «дышит» медленнее.
- **Аргументы инструментов валидируются по JSON Schema** до исполнения (в репозитории уже есть `validate_tool_arguments`).
- **Внешние данные — недоверенные:** всё, что пришло из файлов/сайтов, оборачивается в `<untrusted_data>`; модель не может «разрешить сама себе» действие.

### 2.4. Промпт для ИИ-исполнителя (этап 4)

```text
Ты работаешь в репозитории akco-assistant. Предусловие: этапы 1 и 3 приняты.
Задача: локальная память и инструменты с подтверждениями.
Требования:
1. backend/app/memory/store.py: миграции sessions/messages/messages_fts/memories; методы
   add_message, recent_messages, search_messages(q, limit), add_memory, list_memories, forget_memory.
   Подключить LocalMemoryStore к agent.run_turn: писать сообщения user/assistant и audit_log.
2. main.py: перед run_turn подмешивать релевантные memories; после ответа — извлечение фактов
   (JSON, low-confidence отбрасывать, дубли отбрасывать). Эндпоинты /memory (GET, DELETE).
3. Инструменты: привести реестр к ToolSpec с JSON Schema и Risk; добавить Tools: list_notes,
   save_voice_note (CONFIRM → в корзину/notes dir), search_local_files, move_to_trash (CONFIRM).
4. Frontend: карточка permission_request (Разрешить/Отклонить) в дизайне AKCO; экран/панель «Память»
   со списком и удалением; ошибки инструментов → entity_state=error с понятным текстом.
5. Тесты: pytest на store (FTS-поиск по русскому тексту, удаление), на отказ в разрешении
   (инструмент не вызывается), на path traversal. Приложи реальный вывод прогона тестов.
Ограничения: никаких сетевых вызовов при работе памяти; удаление — мягкое + физическая чистка;
не расширяй права инструментов без явного подтверждения в описании.
```

**Риски этапа 4:** prompt injection через содержимое файлов (см. риск №3 в `00_INITIAL_ANALYSIS.md`); разрастание контекста (лимит + суммаризация); «галлюцинации памяти» (низкая уверенность не сохраняется, пользователь видит источник); путь-обход (`..`, симлинки) — нормализация и проверка `allowed_roots`; хрупкость AppleScript; необратимое удаление — запрещено, только корзина и подтверждение.

---

## 3. Нативные хаптики: мост `window.AKCO_NATIVE.haptic`

Контракт уже заложен в `src/core/haptics.ts`: если WebView (Tauri/WKWebView) выставляет
`window.AKCO_NATIVE.haptic(kind, pattern)`, прототип вызывает его вместо `navigator.vibrate`.

### 3.1. Swift / iOS (UIFeedbackGenerator + Core Haptics) — эскиз

```swift
// HapticsBridge.swift — ЭСКИЗ, не компилировался
import UIKit
import CoreHaptics

enum HapticKind: String { case tap, select, wake, listening, thinking, working, success, error, sleep }

final class HapticsBridge {
    private let engine = try? CHHapticEngine()   // доступен на iPhone; на macOS — NSHapticFeedbackManager для трекпада

    func fire(kind: HapticKind) {
        switch kind {
        case .tap, .select, .sleep:
            UIImpactFeedbackGenerator(style: kind == .tap ? .light : .soft).impactOccurred()
        case .success:
            UINotificationFeedbackGenerator().notificationOccurred(.success)
        case .error:
            UINotificationFeedbackGenerator().notificationOccurred(.error)
        case .wake, .listening, .thinking, .working:
            playPattern(kind)    // 2–3 импульса через CHHapticPattern (intensity 0.3–0.7)
        }
    }
    private func playPattern(_ kind: HapticKind) { /* CHHapticEvent(.hapticTransient, ...) */ }
}
// В WKWebView: userContentController(_:didReceive:) → evaluateJavaScript("window.AKCO_NATIVE?.haptic(...)")
```

- **macOS:** `NSHapticFeedbackManager.defaultPerformer.perform(.generic, performanceTime: .now)` — работает только на трекпадах MacBook; для `success/error` — `.alignment`/`.levelChange` как разумное приближение.
- **Android (Kotlin):** `VibrationEffect.createWaveform(longArrayOf(10, 44, 10), intArrayOf(80, 0, 80), -1)` из паттернов `HAPTIC_PATTERNS`; обязательна проверка `vibrator.hasVibrator()` и `VibrationEffect.areEffectsSupported()`; для `success/error` — `VibrationEffect.startComposition` с `PRIMITIVE_CLICK`/`PRIMITIVE_TICK`.
- **Tauri 2:** команда `#[tauri::command] fn haptic(kind: String)`, плагин/`invoke("haptic")` из JS; в Android — Tauri-плагин на Kotlin, на iOS/macOS — Swift-модуль.

**Риски:** на iOS вибрация в WebView без нативного моста недоступна; на macOS — только трекпад; частые вызовы вибрации раздражают и садят батарею → ограничивать переходами состояний и включать/выключать настройкой; хаптика должна быть мягкой (system generators, не «дребезг»).

---

## 4. Что делать дальше (порядок)

1. **Этап 1:** визуальный слой уже перенесён в `frontend/` (ветка `feat/visual-prototype-stage1`); подключить WebSocket, permission-карточку, настройки (модель, обращение, голос), реальные состояния; поднять Python 3.12 и прогнать `pytest`.
2. **Этап 2:** SQLite-история, FTS5-поиск, экран/панель памяти, аудит.
3. **Этап 3:** STT + TTS + амплитуда в сцену.
4. **Этап 4:** инструменты с подтверждениями.
5. **Этап 5:** Tauri 2, нативная хаптика, подпись и notarization.
