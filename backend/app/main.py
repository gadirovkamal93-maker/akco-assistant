from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from app.core.persona import UserProfile, build_system_prompt

app = FastAPI(title="AKCO Agent Core", version="0.1.0")
default_profile = UserProfile()


@app.get("/health")
async def health() -> dict:
    return {"status": "ok", "version": "0.1.0"}


@app.websocket("/ws/agent")
async def agent_socket(websocket: WebSocket) -> None:
    await websocket.accept()
    system_prompt = build_system_prompt(default_profile)
    await websocket.send_json({
        "type": "ready",
        "entity_state": "idle",
        "message": f"{default_profile.honorific.value} {default_profile.name}, система готова к работе.",
        "system_prompt_preview": system_prompt,
    })
    try:
        while True:
            data = await websocket.receive_json()
            user_text = data.get("text", "")
            await websocket.send_json({
                "type": "narration",
                "entity_state": "thinking",
                "message": f"Принял запрос: «{user_text}». Подключаю модуль интеллекта...",
            })
    except WebSocketDisconnect:
        pass
