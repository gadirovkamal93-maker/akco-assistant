import tempfile
import unittest
from pathlib import Path

from app.core.agent import AgentSession
from app.core.permissions import PermissionRequest
from app.core.persona import (
    Honorific,
    PersonalityId,
    UserProfile,
    VoiceArchetypeId,
    build_system_prompt,
)
from app.llm.base import ChatMessage, LLMError, LLMProvider, LLMResponse, ModelVendor, ToolCallRequest
from app.tools.macos import is_path_allowed, move_to_trash, save_voice_note


class MockProvider(LLMProvider):
    vendor = ModelVendor.OPENAI

    def __init__(self, responses: list[LLMResponse | Exception]):
        self._responses = list(responses)

    async def generate(self, messages: list[ChatMessage], tools: dict | None = None, model: str | None = None) -> LLMResponse:
        nxt = self._responses.pop(0)
        if isinstance(nxt, Exception):
            raise nxt
        return nxt


class TestAgentCore(unittest.IsolatedAsyncioTestCase):
    def test_persona_and_voice_independent(self):
        profile = UserProfile(
            name="Kamal",
            honorific=Honorific.MISTER,
            personality=PersonalityId.CONCISE_PARTNER,
            voice=VoiceArchetypeId.RESONANT,
        )
        prompt = build_system_prompt(profile)
        self.assertIn("Mister Kamal", prompt)
        self.assertIn("1-2 crisp sentences", prompt)

    def test_sandbox_blocks_system_paths_and_uses_trash(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "Documents"
            trash = Path(tmp) / "Trash"
            root.mkdir()
            self.assertFalse(is_path_allowed(Path("/etc/passwd"), [root]))
            self.assertTrue(is_path_allowed(root / "note.md", [root]))

            res = save_voice_note("Test", "Hello world", root, [root])
            self.assertTrue(res["ok"])
            note_path = Path(res["path"])
            self.assertTrue(note_path.exists())

            trash_res = move_to_trash(note_path, trash_dir=trash, allowed_roots=[root])
            self.assertTrue(trash_res["ok"])
            self.assertFalse(note_path.exists())
            self.assertTrue(Path(trash_res["trashed_to"]).exists())

    async def test_agent_loop_permission_gate_and_error_state(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "Documents"
            root.mkdir()
            provider = MockProvider([
                LLMResponse(
                    tool_calls=[
                        ToolCallRequest(
                            id="1",
                            name="save_voice_note",
                            arguments={"title": "Meeting", "content": "Call at 5", "notes_dir": str(root)},
                        )
                    ],
                    input_tokens=10,
                    output_tokens=10,
                ),
                LLMResponse(content="Заметка сохранена, Mister Kamal.", input_tokens=15, output_tokens=8),
            ])
            events: list[dict] = []

            async def ask_perm(_req: PermissionRequest) -> bool:
                return True

            async def emit(ev: dict) -> None:
                events.append(ev)

            session = AgentSession(provider=provider, profile=UserProfile(), allowed_roots=[root])
            reply = await session.run_turn("Запиши заметку", ask_perm, emit)
            self.assertIn("Заметка сохранена", reply)
            self.assertEqual(len(session.audit_log), 1)
            self.assertTrue(session.audit_log[0].approved)
            self.assertTrue(any(e["entity_state"] == "awaiting_permission" for e in events))

            # Verify error state on LLM failure
            err_provider = MockProvider([LLMError("timeout")])
            err_events: list[dict] = []
            err_session = AgentSession(provider=err_provider, profile=UserProfile(), allowed_roots=[root])
            await err_session.run_turn("Привет", ask_perm, lambda e: self._collect(err_events, e))
            self.assertTrue(any(e["entity_state"] == "error" for e in err_events))

    @staticmethod
    async def _collect(buf: list[dict], ev: dict) -> None:
        buf.append(ev)


if __name__ == "__main__":
    unittest.main()
