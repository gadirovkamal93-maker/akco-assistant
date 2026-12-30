import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

import app.main as main_module
import app.tools.system as system_tools
from app.llm.base import ChatMessage, LLMProvider, LLMResponse, ModelVendor, ToolCallRequest
from app.llm.providers import _claude_messages, _gemini_contents, _ollama_messages, _openai_messages


class ScriptedProvider(LLMProvider):
    vendor = ModelVendor.OLLAMA

    def __init__(self, script, sink=None):
        self.script = list(script)
        self.sink = sink
        self.default_model = "scripted"

    async def generate(self, messages, tools=None, model=None):
        if self.sink is not None:
            self.sink.append(list(messages))
        step = self.script.pop(0)
        if callable(step):
            return step(messages)
        return step


def fake_ollama(provider):
    return lambda **kwargs: provider


class TestWebSocketProtocol(unittest.TestCase):
    def test_ready_permission_approve_flow_and_local_memory(self):
        with tempfile.TemporaryDirectory() as tmp:
            notes = Path(tmp) / "notes"
            data_dir = Path(tmp) / "data"
            calls: list[list[ChatMessage]] = []
            provider = ScriptedProvider(
                [
                    LLMResponse(
                        tool_calls=[
                            ToolCallRequest(
                                id="call_1",
                                name="save_voice_note",
                                arguments={
                                    "title": "Meeting",
                                    "content": "Call at 5",
                                    "notes_dir": str(notes),
                                },
                            )
                        ],
                        input_tokens=12,
                        output_tokens=8,
                    ),
                    lambda messages: LLMResponse(
                        content=(
                            "Готово, заметка сохранена."
                            if "Meeting.md" in messages[-1].content and messages[-1].role == "tool"
                            else "Заметка не найдена."
                        ),
                        input_tokens=20,
                        output_tokens=6,
                    ),
                ],
                sink=calls,
            )
            env = {"AKCO_VENDOR": "ollama", "AKCO_DATA_DIR": str(data_dir)}
            with patch.dict(os.environ, env, clear=False), patch.object(
                main_module, "OllamaProvider", fake_ollama(provider)
            ), patch.object(system_tools, "DEFAULT_ALLOWED_ROOTS", [Path(tmp)]):
                client = TestClient(main_module.app)
                with client.websocket_connect("/ws/agent") as ws:
                    ready = ws.receive_json()
                    self.assertEqual(ready["type"], "ready")
                    self.assertTrue(ready["llm_ready"])
                    self.assertEqual(ready["provider"], "ollama")
                    self.assertEqual(ready["model"], "scripted")
                    self.assertTrue(any(v["id"] == "aristocrat" for v in ready["presets"]["voices"]))
                    self.assertTrue(any(p["id"] == "calm_mentor" for p in ready["presets"]["personalities"]))
                    self.assertTrue(any(v["id"] == "ollama" for v in ready["presets"]["vendors"]))

                    ws.send_json({"type": "chat", "text": "Сохрани заметку о встрече"})
                    first = ws.receive_json()
                    self.assertEqual((first["type"], first["entity_state"]), ("status", "thinking"))
                    perm = ws.receive_json()
                    self.assertEqual(perm["type"], "permission_request")
                    self.assertEqual(perm["request"]["action_name"], "save_voice_note")
                    self.assertEqual(perm["request"]["risk_level"], "confirm")

                    ws.send_json({
                        "type": "permission_response",
                        "request_id": perm["request"]["request_id"],
                        "approved": True,
                    })

                    events = []
                    while True:
                        event = ws.receive_json()
                        events.append(event)
                        if event["type"] in ("response", "error"):
                            break
                    self.assertIn(("status", "working"), [(e.get("type"), e.get("entity_state")) for e in events])
                    self.assertIn(("status", "thinking"), [(e.get("type"), e.get("entity_state")) for e in events])
                    response = events[-1]
                    self.assertEqual(response["type"], "response")
                    self.assertEqual(response["entity_state"], "response")
                    self.assertIn("заметка сохранена", response["message"])

                    # The second LLM call must contain the paired tool message.
                    tool_msg = calls[1][-1]
                    self.assertEqual(tool_msg.role, "tool")
                    self.assertEqual(tool_msg.tool_call_id, "call_1")
                    self.assertEqual(tool_msg.name, "save_voice_note")
                    self.assertIn("Meeting.md", tool_msg.content)

            self.assertTrue((notes / "Meeting.md").exists())

            conn = sqlite3.connect(str(data_dir / "memory.db"))
            try:
                messages = conn.execute("SELECT role, content FROM messages ORDER BY id").fetchall()
                audit = conn.execute(
                    "SELECT action_name, risk_level, approved FROM audit_log ORDER BY id"
                ).fetchall()
            finally:
                conn.close()
            self.assertEqual([m[0] for m in messages], ["user", "assistant"])
            self.assertIn("заметка сохранена", messages[1][1])
            self.assertEqual(audit, [("save_voice_note", "confirm", 1)])

            # A new connection seeds its history from the same local memory.
            calls2: list[list[ChatMessage]] = []
            provider2 = ScriptedProvider([LLMResponse(content="Помню.")], sink=calls2)
            with patch.dict(os.environ, env, clear=False), patch.object(
                main_module, "OllamaProvider", fake_ollama(provider2)
            ), patch.object(system_tools, "DEFAULT_ALLOWED_ROOTS", [Path(tmp)]):
                client = TestClient(main_module.app)
                with client.websocket_connect("/ws/agent") as ws:
                    ws.receive_json()
                    ws.send_json({"type": "chat", "text": "Что мы обсуждали?"})
                    received = []
                    while True:
                        event = ws.receive_json()
                        received.append(event)
                        if event["type"] in ("response", "error"):
                            break
                    self.assertEqual(received[-1]["type"], "response")
            seeded = [(m.role, m.content) for m in calls2[0]]
            self.assertIn(("user", "Сохрани заметку о встрече"), seeded)
            self.assertIn(("assistant", "Готово, заметка сохранена."), seeded)

    def test_permission_denied_is_reported_to_model_and_audited(self):
        with tempfile.TemporaryDirectory() as tmp:
            data_dir = Path(tmp) / "data"
            provider = ScriptedProvider(
                [
                    LLMResponse(
                        tool_calls=[
                            ToolCallRequest(
                                id="call_del",
                                name="move_to_trash",
                                arguments={"target": str(Path(tmp) / "victim.txt")},
                            )
                        ]
                    ),
                    lambda messages: LLMResponse(
                        content="Отменено." if "Denied by user." in messages[-1].content else "Странно."
                    ),
                ]
            )
            env = {"AKCO_VENDOR": "ollama", "AKCO_DATA_DIR": str(data_dir)}
            with patch.dict(os.environ, env, clear=False), patch.object(
                main_module, "OllamaProvider", fake_ollama(provider)
            ):
                client = TestClient(main_module.app)
                with client.websocket_connect("/ws/agent") as ws:
                    ws.receive_json()
                    ws.send_json({"type": "chat", "text": "Удали файл"})
                    ws.receive_json()  # thinking
                    perm = ws.receive_json()
                    ws.send_json({
                        "type": "permission_response",
                        "request_id": perm["request"]["request_id"],
                        "approved": False,
                    })
                    events = []
                    while True:
                        event = ws.receive_json()
                        events.append(event)
                        if event["type"] in ("response", "error"):
                            break
                    self.assertEqual(events[-1]["type"], "response")
                    self.assertEqual(events[-1]["message"], "Отменено.")
                    # No "working" state should be announced for a denied action.
                    self.assertFalse(
                        any(e.get("type") == "status" and e.get("entity_state") == "working" for e in events)
                    )
            conn = sqlite3.connect(str(data_dir / "memory.db"))
            try:
                audit = conn.execute("SELECT action_name, approved FROM audit_log").fetchall()
            finally:
                conn.close()
            self.assertEqual(audit, [("move_to_trash", 0)])

    def test_missing_api_key_returns_error_event_and_configure_enables_ollama(self):
        with tempfile.TemporaryDirectory() as tmp:
            data_dir = Path(tmp) / "data"
            sink: list[list[ChatMessage]] = []
            provider = ScriptedProvider([LLMResponse(content="Привет от локальной модели.")], sink=sink)
            env = {"AKCO_VENDOR": "openai", "AKCO_API_KEY": "", "AKCO_DATA_DIR": str(data_dir)}
            with patch.dict(os.environ, env, clear=False), patch.object(
                main_module, "OllamaProvider", fake_ollama(provider)
            ):
                client = TestClient(main_module.app)
                with client.websocket_connect("/ws/agent") as ws:
                    ready = ws.receive_json()
                    self.assertFalse(ready["llm_ready"])
                    self.assertIn("ключ", ready["llm_error"].lower())

                    ws.send_json({"type": "chat", "text": "Привет"})
                    err = ws.receive_json()
                    self.assertEqual((err["type"], err["entity_state"]), ("error", "error"))
                    self.assertIn("ключ", err["message"].lower())

                    ws.send_json({"type": "configure", "vendor": "ollama", "model": "scripted"})
                    configured = ws.receive_json()
                    self.assertEqual(configured["type"], "configured")
                    self.assertTrue(configured["llm_ready"])
                    self.assertEqual(configured["model"], "scripted")

                    ws.send_json({"type": "update_profile", "personality": "concise_partner", "voice": "tars"})
                    updated = ws.receive_json()
                    self.assertEqual(updated["type"], "profile_updated")
                    self.assertEqual(updated["personality"]["id"], "concise_partner")
                    self.assertEqual(updated["voice"]["id"], "tars")

                    ws.send_json({"type": "chat", "text": "Привет"})
                    states = []
                    while True:
                        event = ws.receive_json()
                        states.append((event["type"], event.get("entity_state")))
                        if event["type"] in ("response", "error"):
                            break
                    self.assertEqual(states[-1], ("response", "response"))
                    # The provider call carries the updated system prompt personality.
                    system_prompt = sink[0][0].content
                    self.assertIn("1-2 crisp sentences", system_prompt)

    def test_configure_does_not_leak_startup_key_to_other_vendor(self):
        with tempfile.TemporaryDirectory() as tmp:
            env = {
                "AKCO_VENDOR": "openai",
                "AKCO_API_KEY": "sk-openai-only",
                "AKCO_DATA_DIR": str(Path(tmp) / "data"),
            }
            with patch.dict(os.environ, env, clear=False):
                client = TestClient(main_module.app)
                with client.websocket_connect("/ws/agent") as ws:
                    ready = ws.receive_json()
                    self.assertTrue(ready["llm_ready"])

                    # Switching vendor without entering a key must not reuse the OpenAI key.
                    ws.send_json({"type": "configure", "vendor": "claude"})
                    configured = ws.receive_json()
                    self.assertEqual(configured["type"], "configured")
                    self.assertEqual(configured["provider"], "claude")
                    self.assertFalse(configured["llm_ready"])
                    self.assertIn("ключ", configured["llm_error"].lower())

                    ws.send_json({"type": "chat", "text": "Привет"})
                    err = ws.receive_json()
                    self.assertEqual((err["type"], err["entity_state"]), ("error", "error"))

                    # Explicit key for the vendor is remembered for this session only.
                    ws.send_json({"type": "configure", "vendor": "claude", "api_key": "sk-ant-session"})
                    configured = ws.receive_json()
                    self.assertTrue(configured["llm_ready"])
                    self.assertEqual(configured["provider"], "claude")

                    # Switching back to the startup vendor uses the startup key again.
                    ws.send_json({"type": "configure", "vendor": "openai"})
                    back = ws.receive_json()
                    self.assertTrue(back["llm_ready"])
                    self.assertEqual(back["provider"], "openai")

    def test_configure_rejects_unknown_vendor(self):
        with tempfile.TemporaryDirectory() as tmp:
            env = {"AKCO_VENDOR": "ollama", "AKCO_DATA_DIR": str(Path(tmp) / "data")}
            provider = ScriptedProvider([LLMResponse(content="ok")])
            with patch.dict(os.environ, env, clear=False), patch.object(
                main_module, "OllamaProvider", fake_ollama(provider)
            ):
                client = TestClient(main_module.app)
                with client.websocket_connect("/ws/agent") as ws:
                    ws.receive_json()
                    ws.send_json({"type": "configure", "vendor": "does-not-exist"})
                    err = ws.receive_json()
                    self.assertEqual(err["type"], "error")
                    self.assertIn("провайдер", err["message"].lower())


class TestProviderMessageFormats(unittest.TestCase):
    def setUp(self):
        self.messages = [
            ChatMessage(role="system", content="sys"),
            ChatMessage(role="user", content="hi"),
            ChatMessage(
                role="assistant",
                content="",
                tool_calls=[ToolCallRequest(id="c1", name="analyze_storage", arguments={})],
            ),
            ChatMessage(role="tool", content='{"ok": true}', tool_call_id="c1", name="analyze_storage"),
            ChatMessage(role="assistant", content="done"),
        ]

    def test_openai_messages(self):
        out = _openai_messages(self.messages)
        self.assertEqual(out[0], {"role": "system", "content": "sys"})
        self.assertEqual(out[2]["role"], "assistant")
        self.assertIsNone(out[2]["content"])
        self.assertEqual(out[2]["tool_calls"][0]["id"], "c1")
        self.assertEqual(out[2]["tool_calls"][0]["function"]["name"], "analyze_storage")
        self.assertEqual(out[3], {"role": "tool", "tool_call_id": "c1", "content": '{"ok": true}'})
        self.assertEqual(out[4], {"role": "assistant", "content": "done"})

    def test_claude_messages(self):
        out = _claude_messages(self.messages)
        self.assertEqual(out[0], {"role": "user", "content": "hi"})
        self.assertEqual(out[1]["role"], "assistant")
        self.assertEqual(out[1]["content"][0], {"type": "tool_use", "id": "c1", "name": "analyze_storage", "input": {}})
        self.assertEqual(out[2]["role"], "user")
        self.assertEqual(
            out[2]["content"],
            [{"type": "tool_result", "tool_use_id": "c1", "content": '{"ok": true}'}],
        )
        self.assertEqual(out[3], {"role": "assistant", "content": [{"type": "text", "text": "done"}]})

    def test_gemini_contents(self):
        out = _gemini_contents(self.messages)
        self.assertEqual(out[0], {"role": "user", "parts": [{"text": "hi"}]})
        self.assertEqual(out[1]["role"], "model")
        self.assertEqual(out[1]["parts"], [{"functionCall": {"name": "analyze_storage", "args": {}}}])
        self.assertEqual(out[2]["role"], "user")
        self.assertEqual(
            out[2]["parts"],
            [{"functionResponse": {"name": "analyze_storage", "response": {"ok": True}}}],
        )
        self.assertEqual(out[3], {"role": "model", "parts": [{"text": "done"}]})

    def test_ollama_messages(self):
        out = _ollama_messages(self.messages)
        self.assertEqual(out[0], {"role": "system", "content": "sys"})
        self.assertEqual(out[2]["role"], "assistant")
        self.assertEqual(
            out[2]["tool_calls"],
            [{"function": {"name": "analyze_storage", "arguments": {}}}],
        )
        self.assertEqual(out[3], {"role": "tool", "content": '{"ok": true}', "tool_name": "analyze_storage"})
        self.assertEqual(out[4], {"role": "assistant", "content": "done"})

    def test_tool_schema_exposes_real_parameters(self):
        from app.core.security import tool_parameter_schema

        schema = tool_parameter_schema("save_voice_note")
        self.assertEqual(schema["type"], "object")
        self.assertIn("title", schema["properties"])
        self.assertIn("content", schema["properties"])
        self.assertIn("notes_dir", schema["properties"])
        self.assertEqual(schema.get("required", []), ["title", "content"])


if __name__ == "__main__":
    unittest.main()
