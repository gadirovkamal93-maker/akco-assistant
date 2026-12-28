import json
import uuid
from pathlib import Path
from typing import Awaitable, Callable
from app.core.permissions import ActionAuditEntry, PermissionRequest, RiskLevel
from app.core.persona import UserProfile, build_system_prompt
from app.llm.base import ChatMessage, LLMError, LLMProvider
from app.tools.macos import (
    TOOL_REGISTRY,
    analyze_macos_storage,
    move_to_trash,
    read_local_file,
    save_voice_note,
    search_local_files,
)

PermissionCallback = Callable[[PermissionRequest], Awaitable[bool]]
EventCallback = Callable[[dict], Awaitable[None]]

MAX_STEPS_PER_TURN = 6
MAX_SESSION_TOKENS = 100_000


class AgentSession:
    def __init__(
        self,
        provider: LLMProvider,
        profile: UserProfile,
        allowed_roots: list[Path] | None = None,
    ):
        self.provider = provider
        self.profile = profile
        self.allowed_roots = allowed_roots
        self.history: list[ChatMessage] = [
            ChatMessage(role="system", content=build_system_prompt(profile))
        ]
        self.audit_log: list[ActionAuditEntry] = []
        self.total_tokens: int = 0

    def _execute_tool(self, name: str, args: dict) -> dict:
        if name == "search_local_files":
            return search_local_files(
                query=args.get("query", ""),
                root=Path(args.get("root", str(Path.home() / "Documents"))),
                allowed_roots=self.allowed_roots,
            )
        if name == "read_local_file":
            return read_local_file(
                file_path=Path(args.get("file_path", "")),
                allowed_roots=self.allowed_roots,
            )
        if name == "analyze_macos_storage":
            return analyze_macos_storage()
        if name == "save_voice_note":
            return save_voice_note(
                title=args.get("title", "Voice Note"),
                content=args.get("content", ""),
                notes_dir=Path(args.get("notes_dir", str(Path.home() / "Documents" / "AKCO_Notes"))),
                allowed_roots=self.allowed_roots,
            )
        if name == "move_to_trash":
            return move_to_trash(
                target=Path(args.get("target", "")),
                allowed_roots=self.allowed_roots,
            )
        return {"ok": False, "error": f"Unknown tool: {name}"}

    async def run_turn(
        self,
        user_text: str,
        ask_permission: PermissionCallback,
        emit_event: EventCallback,
    ) -> str:
        if self.total_tokens >= MAX_SESSION_TOKENS:
            await emit_event({"type": "error", "entity_state": "error", "message": "Session token budget reached."})
            return "Достигнут лимит токенов текущей сессии."

        self.history.append(ChatMessage(role="user", content=user_text))

        for _step in range(MAX_STEPS_PER_TURN):
            await emit_event({"type": "status", "entity_state": "thinking"})
            try:
                resp = await self.provider.generate(self.history, tools=TOOL_REGISTRY)
            except LLMError as exc:
                await emit_event({"type": "error", "entity_state": "error", "message": str(exc)})
                return f"Ошибка подключения к модели: {exc}"

            self.total_tokens += resp.input_tokens + resp.output_tokens

            if not resp.tool_calls:
                self.history.append(ChatMessage(role="assistant", content=resp.content))
                await emit_event({
                    "type": "response",
                    "entity_state": "response",
                    "message": resp.content,
                    "tokens_used": self.total_tokens,
                })
                return resp.content

            for call in resp.tool_calls:
                spec = TOOL_REGISTRY.get(call.name)
                if not spec:
                    result = {"ok": False, "error": f"Tool '{call.name}' is not registered."}
                else:
                    risk: RiskLevel = spec["risk"]
                    approved = True
                    if risk == RiskLevel.CONFIRM:
                        req = PermissionRequest(
                            request_id=str(uuid.uuid4()),
                            action_name=call.name,
                            description=f"Разрешить действие «{call.name}»?",
                            parameters=call.arguments,
                            risk_level=risk,
                        )
                        await emit_event({
                            "type": "permission_request",
                            "entity_state": "awaiting_permission",
                            "request": req.model_dump(),
                        })
                        approved = await ask_permission(req)

                    if approved:
                        result = self._execute_tool(call.name, call.arguments)
                    else:
                        result = {"ok": False, "error": "Denied by user."}

                    self.audit_log.append(
                        ActionAuditEntry(
                            action_name=call.name,
                            risk_level=risk,
                            approved=approved,
                            summary=json.dumps(result, ensure_ascii=False)[:200],
                        )
                    )

                self.history.append(
                    ChatMessage(role="assistant", content=f"[Tool {call.name}] -> {json.dumps(result, ensure_ascii=False)}")
                )

        await emit_event({"type": "error", "entity_state": "error", "message": "Max agent steps reached."})
        return "Достигнут лимит шагов на одну задачу."
