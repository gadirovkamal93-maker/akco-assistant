import asyncio
import os
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from pathlib import Path
from app.memory.store import LocalMemoryStore
from app.core.agent import AgentSession
from app.core.permissions import PermissionRequest
from app.core.persona import (
    PERSONALITY_PRESETS,
    VOICE_PRESETS,
    PersonalityId,
    UserProfile,
    VoiceArchetypeId,
)
from app.llm.base import ModelVendor
from app.llm.providers import OllamaProvider, create_provider
from app.skills.registry import DEFAULT_SKILLS

app = FastAPI(title="AKCO Agent Core", version="0.1.0")
default_profile = UserProfile()


@app.get("/health")
async def health() -> dict:
    return {"status": "ok", "version": "0.1.0"}


@app.get("/skills")
async def get_skills() -> dict:
    return {"skills": [s.model_dump() for s in DEFAULT_SKILLS]}


@app.get("/presets")
async def get_presets() -> dict:
    return {
        "personalities": [p.model_dump() for p in PERSONALITY_PRESETS.values()],
        "voices": [v.model_dump() for v in VOICE_PRESETS.values()],
    }


@app.websocket("/ws/agent")
async def agent_socket(websocket: WebSocket) -> None:
    await websocket.accept()
    vendor_name = os.getenv("AKCO_VENDOR", "openai")
    api_key = os.getenv("AKCO_API_KEY", "")
    vendor = ModelVendor(vendor_name)
    profile = default_profile.model_copy()

    await websocket.send_json({
        "type": "ready",
        "entity_state": "idle",
        "message": f"{profile.honorific.value} {profile.name}, система готова к работе.",
        "voice": VOICE_PRESETS[profile.voice].model_dump(),
        "personality": PERSONALITY_PRESETS[profile.personality].model_dump(),
    })

    memory_store = LocalMemoryStore(Path.home() / ".akco" / "akco_memory.db")
    if vendor == ModelVendor.OLLAMA:
        # Local model via Ollama: no API key needed.
        provider = OllamaProvider(
            base_url=os.getenv("AKCO_OLLAMA_URL", "http://localhost:11434"),
            default_model=os.getenv("AKCO_MODEL", "llama3.2"),
        )
        session = AgentSession(provider=provider, profile=profile, memory_store=memory_store)
    elif api_key:
        provider = create_provider(vendor, api_key)
        if os.getenv("AKCO_MODEL"):
            provider.default_model = os.getenv("AKCO_MODEL", "")
        session = AgentSession(provider=provider, profile=profile, memory_store=memory_store)
    else:
        session = None
    pending_permissions: dict[str, asyncio.Future[bool]] = {}

    async def ask_permission(req: PermissionRequest) -> bool:
        fut: asyncio.Future[bool] = asyncio.get_running_loop().create_future()
        pending_permissions[req.request_id] = fut
        try:
            return await asyncio.wait_for(fut, timeout=120.0)
        except asyncio.TimeoutError:
            return False
        finally:
            pending_permissions.pop(req.request_id, None)

    async def emit_event(event: dict) -> None:
        await websocket.send_json(event)

    try:
        while True:
            data = await websocket.receive_json()
            msg_type = data.get("type", "chat")

            if msg_type == "permission_response":
                req_id = data.get("request_id", "")
                if req_id in pending_permissions and not pending_permissions[req_id].done():
                    pending_permissions[req_id].set_result(bool(data.get("approved", False)))
                continue

            if msg_type == "update_profile":
                if "personality" in data:
                    profile.personality = PersonalityId(data["personality"])
                if "voice" in data:
                    profile.voice = VoiceArchetypeId(data["voice"])
                await websocket.send_json({
                    "type": "profile_updated",
                    "voice": VOICE_PRESETS[profile.voice].model_dump(),
                    "personality": PERSONALITY_PRESETS[profile.personality].model_dump(),
                })
                continue

            user_text = data.get("text", "")
            if not session:
                await websocket.send_json({
                    "type": "error",
                    "entity_state": "error",
                    "message": "API-ключ не задан (AKCO_API_KEY). Укажите ключ в настройках.",
                })
                continue

            asyncio.create_task(session.run_turn(user_text, ask_permission, emit_event))
    except WebSocketDisconnect:
        pass
