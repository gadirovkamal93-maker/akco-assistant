import asyncio
import os
from pathlib import Path

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
import httpx
from app.core.agent import AgentSession
from app.core.permissions import PermissionRequest
from app.core.persona import (
    PERSONALITY_PRESETS,
    VOICE_PRESETS,
    Honorific,
    PersonalityId,
    UserProfile,
    VoiceArchetypeId,
)
from app.llm.base import LLMProvider, ModelVendor
from app.llm.providers import OllamaProvider, create_provider
from app.memory.store import LocalMemoryStore
from app.skills.registry import DEFAULT_SKILLS

app = FastAPI(title="AKCO Agent Core", version="0.1.0")
default_profile = UserProfile()

DEFAULT_MODELS: dict[ModelVendor, str] = {
    ModelVendor.OPENAI: "gpt-4o-mini",
    ModelVendor.CLAUDE: "claude-3-5-sonnet-latest",
    ModelVendor.GEMINI: "gemini-2.0-flash",
    ModelVendor.OLLAMA: "llama3.2",
}
VENDOR_LABELS: dict[ModelVendor, str] = {
    ModelVendor.OPENAI: "OpenAI",
    ModelVendor.CLAUDE: "Claude",
    ModelVendor.GEMINI: "Gemini",
    ModelVendor.OLLAMA: "Ollama (локально)",
}

_memory_stores: dict[Path, LocalMemoryStore] = {}


def get_memory() -> LocalMemoryStore:
    """Local-first SQLite store; location can be overridden with AKCO_DATA_DIR."""
    data_dir = Path(os.getenv("AKCO_DATA_DIR", str(Path.home() / ".akco")))
    db_path = (data_dir / "memory.db").resolve()
    store = _memory_stores.get(db_path)
    if store is None:
        store = LocalMemoryStore(db_path)
        _memory_stores[db_path] = store
    return store


def _profile_payload(profile: UserProfile) -> dict:
    return {
        "name": profile.name,
        "honorific": profile.honorific.value,
        "language": profile.language,
        "personality": profile.personality.value,
        "voice": profile.voice.value,
    }


def _presets_payload() -> dict:
    return {
        "personalities": [p.model_dump(mode="json") for p in PERSONALITY_PRESETS.values()],
        "voices": [v.model_dump(mode="json") for v in VOICE_PRESETS.values()],
        "vendors": [
            {
                "id": v.value,
                "label": VENDOR_LABELS.get(v, v.value),
                "default_model": DEFAULT_MODELS[v],
                "needs_key": v != ModelVendor.OLLAMA,
            }
            for v in ModelVendor
        ],
        "honorifics": [{"id": h.value, "label": h.value} for h in Honorific],
    }


def _vendor_env(vendor: ModelVendor) -> tuple[str, str, str]:
    """Fallback settings from environment variables for a provider."""
    api_key = os.getenv("AKCO_API_KEY", "")
    model = os.getenv("AKCO_MODEL", "") or DEFAULT_MODELS[vendor]
    if vendor == ModelVendor.OLLAMA:
        base_url = os.getenv("AKCO_OLLAMA_URL", "http://localhost:11434")
    elif vendor == ModelVendor.OPENAI:
        base_url = os.getenv("AKCO_OPENAI_BASE_URL", "https://api.openai.com/v1")
    else:
        base_url = ""
    return api_key, model, base_url


def _build_provider(
    vendor: ModelVendor,
    api_key: str,
    model: str,
    base_url: str,
) -> LLMProvider | None:
    if vendor != ModelVendor.OLLAMA and not api_key:
        return None
    target_model = model or DEFAULT_MODELS[vendor]
    if vendor == ModelVendor.OLLAMA:
        return OllamaProvider(
            base_url=base_url or "http://localhost:11434",
            default_model=target_model,
        )
    provider = create_provider(vendor, api_key, base_url=base_url or None)
    provider.default_model = target_model
    return provider


def _build_session(
    vendor: ModelVendor,
    api_key: str,
    model: str,
    base_url: str,
    profile: UserProfile,
) -> AgentSession | None:
    provider = _build_provider(vendor, api_key, model, base_url)
    if provider is None:
        return None
    session = AgentSession(provider=provider, profile=profile)
    try:
        session.load_history(get_memory().recent_messages(limit=12))
    except Exception:
        # Local memory must never block the agent from starting.
        pass
    return session


def _info_payload(
    event_type: str,
    vendor: ModelVendor,
    model: str,
    session: AgentSession | None,
    profile: UserProfile,
    llm_error: str = "",
) -> dict:
    active_model = getattr(session.provider, "default_model", model) if session else model
    return {
        "type": event_type,
        "entity_state": "idle",
        "message": f"{profile.honorific.value} {profile.name}, система готова к работе.",
        "voice": VOICE_PRESETS[profile.voice].model_dump(mode="json"),
        "personality": PERSONALITY_PRESETS[profile.personality].model_dump(mode="json"),
        "profile": _profile_payload(profile),
        "provider": vendor.value,
        "model": active_model,
        "llm_ready": session is not None,
        "llm_error": llm_error,
        "presets": _presets_payload(),
    }


@app.get("/health")
async def health() -> dict:
    return {"status": "ok", "version": "0.1.0"}


@app.get("/presets")
async def get_presets() -> dict:
    return _presets_payload()


@app.get("/skills")
async def get_skills() -> dict:
    return {"skills": [s.model_dump() for s in DEFAULT_SKILLS]}


@app.get("/diagnostics")
async def diagnostics() -> dict:
    """First-Run Wizard diagnostics: Ollama availability, model presence, data dir writability."""
    results: dict = {
        "ollama": {"available": False, "detail": "", "models": [], "model_available": False},
        "data_dir": {"writable": False, "path": "", "detail": ""},
    }

    vendor_name = os.getenv("AKCO_VENDOR", "ollama")
    try:
        vendor = ModelVendor(vendor_name)
    except ValueError:
        vendor = ModelVendor.OLLAMA

    model = os.getenv("AKCO_MODEL", "") or DEFAULT_MODELS.get(vendor, "llama3.2")

    # --- Ollama availability -----------------------------------------------
    if vendor == ModelVendor.OLLAMA:
        base_url = os.getenv("AKCO_OLLAMA_URL", "http://localhost:11434")
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                resp = await client.get(f"{base_url.rstrip('/')}/api/tags")
                resp.raise_for_status()
                data = resp.json()
                models = [str(m.get("name", "")) for m in data.get("models", [])]
                model_available = model in models or any(model in m for m in models)
                results["ollama"] = {
                    "available": True,
                    "detail": f"Ollama отвечает на {base_url}",
                    "models": models,
                    "model_available": model_available,
                    "detail_short": ("Модель «{model}» найдена" if model_available
                                     else f"Модель «{model}» не найдена. Выполните: ollama pull {model}"),
                }
        except Exception as exc:
            results["ollama"] = {
                "available": False,
                "detail": f"Ollama недоступен на {base_url}: {exc}",
                "models": [],
                "model_available": False,
                "detail_short": "Запустите Ollama (https://ollama.com) и загрузите модель.",
            }
    else:
        results["ollama"] = {
            "available": True,
            "detail": "Провайдер не Ollama — локальная проверка пропущена.",
            "models": [],
            "model_available": True,
            "detail_short": "Используется облачный провайдер.",
        }

    # --- Data directory writability ----------------------------------------
    data_dir = Path(os.getenv("AKCO_DATA_DIR", str(Path.home() / ".akco")))
    results["data_dir"]["path"] = str(data_dir)
    try:
        data_dir.mkdir(parents=True, exist_ok=True)
        test_file = data_dir / ".akco_write_test"
        test_file.write_text("ok", encoding="utf-8")
        test_file.unlink()
        results["data_dir"]["writable"] = True
        results["data_dir"]["detail"] = "Папка данных доступна для записи"
    except Exception as exc:
        results["data_dir"]["writable"] = False
        results["data_dir"]["detail"] = f"Не удалось записать в папку данных: {exc}"

    return results


@app.websocket("/ws/agent")
async def agent_socket(websocket: WebSocket) -> None:
    await websocket.accept()

    vendor_name = os.getenv("AKCO_VENDOR", "openai")
    try:
        vendor = ModelVendor(vendor_name)
    except ValueError:
        # Unknown provider names fall back to the keyless-safe default.
        vendor = ModelVendor.OPENAI

    env_key, model, base_url = _vendor_env(vendor)
    api_key = env_key
    keys: dict[str, str] = {vendor.value: env_key} if env_key else {}
    profile = default_profile.model_copy()
    session = _build_session(vendor, api_key, model, base_url, profile)
    llm_error = (
        ""
        if session
        else "API-ключ не задан для выбранного провайдера. Укажите его в настройках."
    )

    await websocket.send_json(_info_payload("ready", vendor, model, session, profile, llm_error))

    pending_permissions: dict[str, asyncio.Future[bool]] = {}
    tasks: set[asyncio.Task] = set()
    active_task: asyncio.Task | None = None

    async def ask_permission(req: PermissionRequest) -> bool:
        fut: asyncio.Future[bool] = asyncio.get_running_loop().create_future()
        pending_permissions[req.request_id] = fut
        try:
            return await asyncio.wait_for(fut, timeout=120.0)
        except (asyncio.TimeoutError, asyncio.CancelledError):
            return False
        finally:
            pending_permissions.pop(req.request_id, None)

    async def emit_event(event: dict) -> None:
        try:
            await websocket.send_json(event)
        except Exception:
            # Socket closed while a background turn was still finishing.
            pass

    try:
        while True:
            data = await websocket.receive_json()
            msg_type = data.get("type", "chat")

            if msg_type == "permission_response":
                req_id = str(data.get("request_id", ""))
                fut = pending_permissions.get(req_id)
                if fut is not None and not fut.done():
                    fut.set_result(bool(data.get("approved", False)))
                continue

            if msg_type == "configure":
                try:
                    new_vendor = ModelVendor(str(data.get("vendor", vendor.value)))
                except ValueError:
                    await websocket.send_json({
                        "type": "error",
                        "entity_state": "error",
                        "message": "Неизвестный провайдер модели.",
                    })
                    continue

                _env_key, _env_model, env_base = _vendor_env(new_vendor)
                # Only keys explicitly supplied for this vendor (or entered for it in
                # this session) are used. AKCO_API_KEY belongs to the startup vendor
                # and must never be sent to a different provider.
                new_key = str(data.get("api_key") or "").strip() or keys.get(new_vendor.value, "")
                new_model = str(data.get("model") or "").strip() or DEFAULT_MODELS[new_vendor]
                requested_base = str(data.get("base_url") or "").strip()
                if new_vendor in (ModelVendor.OLLAMA, ModelVendor.OPENAI):
                    new_base = requested_base or (env_base if new_vendor != vendor else base_url) or env_base
                else:
                    new_base = ""

                new_session = _build_session(new_vendor, new_key, new_model, new_base, profile)
                vendor = new_vendor
                api_key = new_key
                model = new_model
                base_url = new_base
                session = new_session
                if new_key:
                    keys[new_vendor.value] = new_key
                llm_error = (
                    ""
                    if session
                    else "API-ключ не задан для выбранного провайдера. Укажите его в настройках."
                )
                await websocket.send_json(
                    _info_payload("configured", vendor, model, session, profile, llm_error)
                )
                continue

            if msg_type == "update_profile":
                try:
                    updates: dict = {}
                    if "personality" in data:
                        updates["personality"] = PersonalityId(data["personality"])
                    if "voice" in data:
                        updates["voice"] = VoiceArchetypeId(data["voice"])
                    if "honorific" in data:
                        updates["honorific"] = Honorific(data["honorific"])
                    if "name" in data and str(data["name"]).strip():
                        updates["name"] = str(data["name"]).strip()[:60]
                    # Validate on a copy first so an invalid field never leaves
                    # the profile half-updated.
                    profile = profile.model_copy(update=updates)
                except (ValueError, TypeError):
                    await websocket.send_json({
                        "type": "error",
                        "entity_state": "error",
                        "message": "Недопустимое значение настроек профиля.",
                    })
                    continue
                if session is not None:
                    # Rebuilds history[0] (the system prompt) from the new profile.
                    session.update_profile(profile)
                await websocket.send_json({
                    "type": "profile_updated",
                    "voice": VOICE_PRESETS[profile.voice].model_dump(mode="json"),
                    "personality": PERSONALITY_PRESETS[profile.personality].model_dump(mode="json"),
                    "profile": _profile_payload(profile),
                })
                continue

            user_text = str(data.get("text", "")).strip()
            if not user_text:
                continue
            if session is None:
                await websocket.send_json({
                    "type": "error",
                    "entity_state": "error",
                    "message": llm_error or "Модель не настроена. Откройте настройки.",
                })
                continue

            active_session = session

            async def run_and_persist(text: str = user_text, sess: AgentSession = active_session) -> None:
                audit_before = len(sess.audit_log)
                try:
                    reply = await sess.run_turn(text, ask_permission, emit_event)
                except asyncio.CancelledError:
                    raise
                except Exception as exc:  # keep the socket alive on unexpected failures
                    await emit_event({
                        "type": "error",
                        "entity_state": "error",
                        "message": f"Внутренняя ошибка ядра: {exc}",
                    })
                    return
                try:
                    memory = get_memory()
                    memory.add_message("user", text)
                    memory.add_message("assistant", reply)
                    for entry in sess.audit_log[audit_before:]:
                        memory.log_action(entry)
                except Exception:
                    # Persistence is best-effort; the conversation already succeeded.
                    pass

            if active_task is not None and not active_task.done():
                await websocket.send_json({
                    "type": "error",
                    "entity_state": "error",
                    "message": "Дождитесь завершения текущего запроса.",
                })
                continue
            task = asyncio.create_task(run_and_persist())
            active_task = task
            tasks.add(task)

            def _clear_task(done_task: asyncio.Task) -> None:
                nonlocal active_task
                tasks.discard(done_task)
                if active_task is done_task:
                    active_task = None

            task.add_done_callback(_clear_task)

    except WebSocketDisconnect:
        for fut in pending_permissions.values():
            if not fut.done():
                fut.set_result(False)
        if active_task is not None and not active_task.done():
            active_task.cancel()
            try:
                await active_task
            except (asyncio.CancelledError, Exception):
                pass
    finally:
        for fut in pending_permissions.values():
            if not fut.done():
                fut.set_result(False)
        for task in list(tasks):
            task.cancel()
