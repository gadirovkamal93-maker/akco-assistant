import os
import sys
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

import app.main as main_module
import app.tools.system as system_tools
from app.core.security import get_tool_json_schema
from app.llm.base import ChatMessage, LLMError, LLMProvider, LLMResponse, ModelVendor, ToolCallRequest
from app.llm.providers import (
    ClaudeProvider,
    GeminiProvider,
    OllamaProvider,
    OpenAIProvider,
    _claude_messages,
    _claude_payload,
    _gemini_contents,
    _gemini_payload,
    _ollama_messages,
    _ollama_payload,
    _openai_messages,
    _openai_payload,
)
from app.tools.system import TOOL_REGISTRY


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


def receive_until(ws, types):
    """Collect events until one of `types` arrives (trace events are interleaved)."""
    events = []
    while True:
        event = ws.receive_json()
        events.append(event)
        if event.get("type") in types:
            return events


def trace_events(events):
    return [e for e in events if e.get("type") == "trace"]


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
                    before_permission = receive_until(ws, {"permission_request"})
                    first_non_trace = next(e for e in before_permission if e["type"] != "trace")
                    self.assertEqual((first_non_trace["type"], first_non_trace["entity_state"]), ("status", "thinking"))
                    perm = before_permission[-1]
                    self.assertEqual(perm["type"], "permission_request")
                    self.assertEqual(perm["request"]["action_name"], "save_voice_note")
                    self.assertEqual(perm["request"]["risk_level"], "confirm")

                    ws.send_json({
                        "type": "permission_response",
                        "request_id": perm["request"]["request_id"],
                        "approved": True,
                    })

                    events = receive_until(ws, {"response", "error"})
                    self.assertIn(("status", "working"), [(e.get("type"), e.get("entity_state")) for e in events])
                    self.assertIn(("status", "thinking"), [(e.get("type"), e.get("entity_state")) for e in events])
                    response = events[-1]
                    self.assertEqual(response["type"], "response")
                    self.assertEqual(response["entity_state"], "response")
                    self.assertIn("заметка сохранена", response["message"])

                    # Trace: structured, ordered, replayable steps for this turn.
                    traces = trace_events(before_permission + events)
                    self.assertEqual(
                        [t["kind"] for t in traces],
                        [
                            "turn_started",
                            "model_call",
                            "tool_call",
                            "permission_request",
                            "permission_decision",
                            "tool_result",
                            "model_call",
                            "assistant_reply",
                        ],
                    )
                    self.assertEqual(len({t["turn_id"] for t in traces}), 1)
                    self.assertEqual([t["seq"] for t in traces], list(range(1, len(traces) + 1)))
                    self.assertTrue(all(isinstance(t["at"], int) for t in traces))
                    self.assertEqual(traces[2]["tool"], "save_voice_note")
                    self.assertEqual(traces[2]["arguments"]["title"], "Meeting")
                    self.assertTrue(traces[4]["approved"])
                    self.assertTrue(traces[5]["ok"])
                    self.assertIn("Meeting.md", traces[5]["summary"])
                    self.assertEqual(traces[-1]["text"], "Готово, заметка сохранена.")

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
            victim = Path(tmp) / "victim.txt"
            victim.write_text("delete me", encoding="utf-8")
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
            ), patch.object(system_tools, "DEFAULT_ALLOWED_ROOTS", [Path(tmp)]):
                client = TestClient(main_module.app)
                with client.websocket_connect("/ws/agent") as ws:
                    ws.receive_json()
                    ws.send_json({"type": "chat", "text": "Удали файл"})
                    before_permission = receive_until(ws, {"permission_request"})
                    perm = before_permission[-1]
                    ws.send_json({
                        "type": "permission_response",
                        "request_id": perm["request"]["request_id"],
                        "approved": False,
                    })
                    events = receive_until(ws, {"response", "error"})
                    self.assertEqual(events[-1]["type"], "response")
                    self.assertEqual(events[-1]["message"], "Отменено.")
                    # No "working" state should be announced for a denied action.
                    self.assertFalse(
                        any(e.get("type") == "status" and e.get("entity_state") == "working" for e in events)
                    )
                    traces = trace_events(before_permission + events)
                    self.assertEqual(
                        [t["kind"] for t in traces],
                        [
                            "turn_started",
                            "model_call",
                            "tool_call",
                            "permission_request",
                            "permission_decision",
                            "tool_result",
                            "model_call",
                            "assistant_reply",
                        ],
                    )
                    self.assertFalse(traces[4]["approved"])
                    self.assertFalse(traces[5]["ok"])
                    self.assertIn("Denied by user.", traces[5]["summary"])
                    self.assertNotIn("working", [e.get("entity_state") for e in traces])
            conn = sqlite3.connect(str(data_dir / "memory.db"))
            try:
                audit = conn.execute("SELECT action_name, approved FROM audit_log").fetchall()
            finally:
                conn.close()
            self.assertEqual(audit, [("move_to_trash", 0)])

    def test_trace_for_plain_reply_and_llm_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            env = {"AKCO_VENDOR": "ollama", "AKCO_DATA_DIR": str(Path(tmp) / "data")}
            provider = ScriptedProvider(
                [
                    LLMResponse(content="Просто ответ", input_tokens=3, output_tokens=2),
                    lambda _messages: (_ for _ in ()).throw(LLMError("upstream is down")),
                ]
            )
            with patch.dict(os.environ, env, clear=False), patch.object(
                main_module, "OllamaProvider", fake_ollama(provider)
            ):
                client = TestClient(main_module.app)
                with client.websocket_connect("/ws/agent") as ws:
                    ws.receive_json()
                    ws.send_json({"type": "chat", "text": "Привет"})
                    events = receive_until(ws, {"response", "error"})
                    traces = trace_events(events)
                    self.assertEqual([t["kind"] for t in traces], ["turn_started", "model_call", "assistant_reply"])
                    self.assertEqual(traces[0]["text"], "Привет")
                    self.assertEqual(traces[2]["text"], "Просто ответ")
                    self.assertEqual(traces[2]["tokens_used"], 5)

                    ws.send_json({"type": "chat", "text": "Ещё раз"})
                    events = receive_until(ws, {"response", "error"})
                    self.assertEqual(events[-1]["type"], "error")
                    traces = trace_events(events)
                    self.assertEqual([t["kind"] for t in traces], ["turn_started", "model_call", "error"])
                    self.assertIn("upstream is down", traces[-1]["message"])
                    # Each turn has its own turn_id and starts from seq 1.
                    self.assertEqual(traces[0]["seq"], 1)

    def test_edit_text_file_shows_diff_in_permission_and_applies_on_approve(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            target = root / "doc.md"
            target.write_text("# Документ\n\nСтарый текст.\n", encoding="utf-8")
            data_dir = root / "data"
            provider = ScriptedProvider(
                [
                    LLMResponse(
                        tool_calls=[
                            ToolCallRequest(
                                id="call_edit_1",
                                name="edit_text_file",
                                arguments={
                                    "file_path": str(target),
                                    "old_text": "Старый текст.",
                                    "new_text": "Новый текст.",
                                },
                            )
                        ]
                    ),
                    lambda messages: LLMResponse(content="Файл обновлён."),
                ]
            )
            env = {"AKCO_VENDOR": "ollama", "AKCO_DATA_DIR": str(data_dir)}
            with patch.dict(os.environ, env, clear=False), patch.object(
                main_module, "OllamaProvider", fake_ollama(provider)
            ), patch.object(system_tools, "DEFAULT_ALLOWED_ROOTS", [root]):
                client = TestClient(main_module.app)
                with client.websocket_connect("/ws/agent") as ws:
                    ws.receive_json()
                    ws.send_json({"type": "chat", "text": "Исправь текст в doc.md"})
                    before_permission = receive_until(ws, {"permission_request"})
                    perm = before_permission[-1]
                    self.assertEqual(perm["request"]["action_name"], "edit_text_file")
                    diff = perm["request"]["diff"]
                    self.assertIn("-Старый текст.", diff)
                    self.assertIn("+Новый текст.", diff)
                    self.assertTrue(perm["request"]["reason"])
                    # The trace copy carries the same preview for replay/audit.
                    trace_perm = next(e for e in before_permission if e.get("kind") == "permission_request")
                    self.assertIn("diff", trace_perm)

                    ws.send_json({
                        "type": "permission_response",
                        "request_id": perm["request"]["request_id"],
                        "approved": True,
                    })
                    events = receive_until(ws, {"response", "error"})
                    self.assertEqual(events[-1]["type"], "response")
                    self.assertIn("Файл обновлён", events[-1]["message"])

            self.assertIn("Новый текст.", target.read_text(encoding="utf-8"))
            self.assertNotIn("Старый текст.", target.read_text(encoding="utf-8"))

    def test_edit_text_file_preview_rejects_ambiguous_and_missing_match(self):
        from app.tools.system import edit_text_file, preview_edit_text_file

        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "repeat.txt"
            target.write_text("один\nодин\n", encoding="utf-8")
            ambiguous = preview_edit_text_file(target, "один", "два", False, [Path(tmp)])
            self.assertFalse(ambiguous["ok"])
            self.assertIn("matches 2", ambiguous["error"])

            applied = edit_text_file(target, "один", "два", True, [Path(tmp)])
            self.assertTrue(applied["ok"])
            self.assertEqual(target.read_text(encoding="utf-8"), "два\nдва\n")
            self.assertIn("-один", applied["diff"])
            self.assertIn("+два", applied["diff"])

            missing = preview_edit_text_file(target, "нет такого", "x", False, [Path(tmp)])
            self.assertFalse(missing["ok"])

    def test_edit_text_file_invalid_preview_guards_before_permission_card(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            target = root / "doc.md"
            target.write_text("Только этот текст.\n", encoding="utf-8")
            data_dir = root / "data"
            seen_tool_messages: list[str] = []

            def after_tool(messages):
                seen_tool_messages.extend(m.content for m in messages if m.role == "tool")
                return LLMResponse(content="Не получилось: фрагмент не найден.")

            provider = ScriptedProvider(
                [
                    LLMResponse(
                        tool_calls=[
                            ToolCallRequest(
                                id="call_edit_missing",
                                name="edit_text_file",
                                arguments={
                                    "file_path": str(target),
                                    "old_text": "Такого текста нет",
                                    "new_text": "Новое",
                                },
                            )
                        ]
                    ),
                    after_tool,
                ]
            )
            env = {"AKCO_VENDOR": "ollama", "AKCO_DATA_DIR": str(data_dir)}
            with patch.dict(os.environ, env, clear=False), patch.object(
                main_module, "OllamaProvider", fake_ollama(provider)
            ), patch.object(system_tools, "DEFAULT_ALLOWED_ROOTS", [root]):
                client = TestClient(main_module.app)
                with client.websocket_connect("/ws/agent") as ws:
                    ws.receive_json()
                    ws.send_json({"type": "chat", "text": "Исправь doc.md"})
                    events = receive_until(ws, {"response", "error"})
                    types = [e.get("type") for e in events]
                    self.assertNotIn("permission_request", types)
                    self.assertEqual(events[-1]["type"], "response")
                    self.assertTrue(any("old_text not found" in m for m in seen_tool_messages))
                    # The original file is untouched and no file was written.
            self.assertEqual(target.read_text(encoding="utf-8"), "Только этот текст.\n")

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

    def test_update_profile_invalid_value_is_atomic_and_does_not_break_chat(self):
        with tempfile.TemporaryDirectory() as tmp:
            data_dir = Path(tmp) / "data"
            calls: list[list[ChatMessage]] = []
            provider = ScriptedProvider([LLMResponse(content="Готово.")], sink=calls)
            env = {"AKCO_VENDOR": "ollama", "AKCO_DATA_DIR": str(data_dir)}
            with patch.dict(os.environ, env, clear=False), patch.object(
                main_module, "OllamaProvider", fake_ollama(provider)
            ):
                client = TestClient(main_module.app)
                with client.websocket_connect("/ws/agent") as ws:
                    ready = ws.receive_json()
                    original_personality = ready["profile"]["personality"]
                    original_voice = ready["profile"]["voice"]

                    # Valid personality + invalid voice must not half-apply.
                    ws.send_json({
                        "type": "update_profile",
                        "personality": "concise_partner",
                        "voice": "does-not-exist",
                    })
                    err = ws.receive_json()
                    self.assertEqual(err["type"], "error")
                    self.assertEqual(err["entity_state"], "error")
                    self.assertIn("профил", err["message"].lower())

                    ws.send_json({"type": "update_profile"})
                    unchanged = ws.receive_json()
                    self.assertEqual(unchanged["type"], "profile_updated")
                    self.assertEqual(unchanged["profile"]["personality"], original_personality)
                    self.assertEqual(unchanged["profile"]["voice"], original_voice)

                    # A valid update still works after the rejected one.
                    ws.send_json({"type": "update_profile", "voice": "tars"})
                    updated = ws.receive_json()
                    self.assertEqual(updated["type"], "profile_updated")
                    self.assertEqual(updated["voice"]["id"], "tars")
                    self.assertEqual(updated["profile"]["personality"], original_personality)

                    ws.send_json({"type": "chat", "text": "Привет"})
                    events = receive_until(ws, {"response", "error"})
                    self.assertEqual(events[-1]["type"], "response")
                    system_prompt = calls[0][0].content
                    self.assertNotIn("1-2 crisp sentences", system_prompt)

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
            ChatMessage(
                role="tool",
                content='{"ok": true}',
                tool_call_id="c1",
                tool_name="analyze_storage",
                name="analyze_storage",
            ),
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
        schema = get_tool_json_schema("save_voice_note")
        self.assertEqual(schema["type"], "object")
        # A tool field is literally named `title`: it must survive schema cleaning.
        self.assertIn("title", schema["properties"])
        self.assertIn("content", schema["properties"])
        self.assertIn("notes_dir", schema["properties"])
        self.assertEqual(schema.get("required", []), ["title", "content"])
        # Cosmetic pydantic `title` metadata is stripped everywhere.
        self.assertNotIn("title", schema)
        self.assertNotIn("title", schema["properties"]["title"])
        self.assertNotIn("title", schema["properties"]["content"])
        self.assertEqual(schema.get("additionalProperties"), False)

        edit_schema = get_tool_json_schema("edit_text_file")
        self.assertEqual(edit_schema.get("required"), ["file_path", "old_text", "new_text"])
        self.assertIn("replace_all", edit_schema["properties"])
        self.assertEqual(get_tool_json_schema("analyze_storage")["properties"], {})


class TestProviderPayloads(unittest.TestCase):
    def setUp(self):
        self.tools = {
            "save_voice_note": TOOL_REGISTRY["save_voice_note"],
            "edit_text_file": TOOL_REGISTRY["edit_text_file"],
        }
        self.messages = [
            ChatMessage(role="system", content="sys"),
            ChatMessage(role="user", content="Запиши заметку"),
            ChatMessage(
                role="assistant",
                content="",
                tool_calls=[
                    ToolCallRequest(
                        id="call_1",
                        name="save_voice_note",
                        arguments={"title": "Встреча", "content": "В 15:00"},
                    )
                ],
            ),
            ChatMessage(
                role="tool",
                content='{"ok": true}',
                tool_call_id="call_1",
                tool_name="save_voice_note",
            ),
            ChatMessage(role="assistant", content="Готово"),
        ]

    def _assert_real_schema(self, schema: dict) -> None:
        self.assertEqual(schema["type"], "object")
        self.assertIn("title", schema["properties"])
        self.assertIn("content", schema["properties"])
        self.assertEqual(schema.get("required"), ["title", "content"])
        self.assertNotIn("title", schema)

    def test_openai_payload_has_real_schema_and_tool_history(self):
        payload = _openai_payload(self.messages, self.tools, "gpt-test")
        self.assertEqual(payload["model"], "gpt-test")
        self.assertEqual(len(payload["tools"]), 2)
        note_tool = next(t for t in payload["tools"] if t["function"]["name"] == "save_voice_note")
        self._assert_real_schema(note_tool["function"]["parameters"])
        assistant = payload["messages"][2]
        self.assertEqual(assistant["role"], "assistant")
        self.assertEqual(assistant["tool_calls"][0]["id"], "call_1")
        self.assertEqual(assistant["tool_calls"][0]["function"]["name"], "save_voice_note")
        self.assertIn("Встреча", assistant["tool_calls"][0]["function"]["arguments"])
        self.assertEqual(
            payload["messages"][3],
            {"role": "tool", "tool_call_id": "call_1", "content": '{"ok": true}'},
        )

    def test_claude_payload_has_input_schema_and_tool_use_blocks(self):
        payload = _claude_payload(self.messages, self.tools, "claude-test")
        self.assertEqual(payload["model"], "claude-test")
        self.assertEqual(payload["system"], "sys")
        note_tool = next(t for t in payload["tools"] if t["name"] == "save_voice_note")
        self._assert_real_schema(note_tool["input_schema"])
        self.assertNotIn("system", [m["role"] for m in payload["messages"]])
        assistant = payload["messages"][1]
        self.assertEqual(assistant["role"], "assistant")
        self.assertEqual(assistant["content"][0]["type"], "tool_use")
        self.assertEqual(assistant["content"][0]["id"], "call_1")
        self.assertEqual(assistant["content"][0]["name"], "save_voice_note")
        self.assertEqual(assistant["content"][0]["input"]["title"], "Встреча")
        tool_result = payload["messages"][2]
        self.assertEqual(tool_result["role"], "user")
        self.assertEqual(
            tool_result["content"],
            [{"type": "tool_result", "tool_use_id": "call_1", "content": '{"ok": true}'}],
        )

    def test_gemini_payload_has_function_declarations_and_matching_response(self):
        payload = _gemini_payload(self.messages, self.tools, "gemini-test")
        self.assertIn("systemInstruction", payload)
        decls = payload["tools"][0]["functionDeclarations"]
        note_decl = next(d for d in decls if d["name"] == "save_voice_note")
        self._assert_real_schema(note_decl["parameters"])
        contents = payload["contents"]
        self.assertEqual(contents[0], {"role": "user", "parts": [{"text": "Запиши заметку"}]})
        self.assertEqual(contents[1]["role"], "model")
        self.assertEqual(
            contents[1]["parts"][0]["functionCall"],
            {"name": "save_voice_note", "args": {"title": "Встреча", "content": "В 15:00"}},
        )
        self.assertEqual(contents[2]["role"], "user")
        self.assertEqual(
            contents[2]["parts"][0]["functionResponse"],
            {"name": "save_voice_note", "response": {"ok": True}},
        )

    def test_ollama_payload_has_tools_and_tool_name(self):
        payload = _ollama_payload(self.messages, self.tools, "llama-test")
        self.assertEqual(payload["model"], "llama-test")
        self.assertFalse(payload["stream"])
        note_tool = next(t for t in payload["tools"] if t["function"]["name"] == "save_voice_note")
        self._assert_real_schema(note_tool["function"]["parameters"])
        assistant = payload["messages"][2]
        self.assertEqual(assistant["role"], "assistant")
        self.assertEqual(
            assistant["tool_calls"],
            [
                {
                    "function": {
                        "name": "save_voice_note",
                        "arguments": {"title": "Встреча", "content": "В 15:00"},
                    }
                }
            ],
        )
        self.assertEqual(
            payload["messages"][3],
            {"role": "tool", "content": '{"ok": true}', "tool_name": "save_voice_note"},
        )


class _FakeAsyncClient:
    """Capture the provider request and return canned JSON."""

    response_data: dict = {}
    last_post: dict = {}

    def __init__(self, *args, **kwargs):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, tb):
        return False

    async def post(self, url, **kwargs):
        type(self).last_post = {"url": url, **kwargs}
        data = type(self).response_data

        class _Resp:
            def raise_for_status(self):
                return None

            def json(self):
                return data

        return _Resp()


class TestProviderRequests(unittest.IsolatedAsyncioTestCase):
    async def test_gemini_request_parses_function_call(self):
        _FakeAsyncClient.response_data = {
            "candidates": [
                {
                    "content": {
                        "parts": [
                            {"functionCall": {"name": "save_voice_note", "args": {"title": "T", "content": "C"}}}
                        ]
                    }
                }
            ]
        }
        _FakeAsyncClient.last_post = {}
        messages = [ChatMessage(role="user", content="Запиши")]
        with patch("app.llm.providers.httpx.AsyncClient", _FakeAsyncClient):
            result = await GeminiProvider("test-key").generate(messages, tools={"save_voice_note": TOOL_REGISTRY["save_voice_note"]})
        self.assertEqual(len(result.tool_calls), 1)
        self.assertEqual(result.tool_calls[0].name, "save_voice_note")
        self.assertEqual(result.tool_calls[0].arguments, {"title": "T", "content": "C"})
        sent = _FakeAsyncClient.last_post["json"]
        self.assertIn("tools", sent)
        self.assertEqual(sent["tools"][0]["functionDeclarations"][0]["name"], "save_voice_note")
        self.assertIn("title", sent["tools"][0]["functionDeclarations"][0]["parameters"]["properties"])

    async def test_ollama_request_parses_tool_calls(self):
        _FakeAsyncClient.response_data = {
            "message": {
                "content": "",
                "tool_calls": [
                    {"function": {"name": "edit_text_file", "arguments": {"file_path": "a.md", "old_text": "a", "new_text": "b"}}}
                ],
            },
            "prompt_eval_count": 5,
            "eval_count": 7,
        }
        _FakeAsyncClient.last_post = {}
        messages = [ChatMessage(role="user", content="Исправь")]
        with patch("app.llm.providers.httpx.AsyncClient", _FakeAsyncClient):
            result = await OllamaProvider(base_url="http://localhost:11434").generate(
                messages, tools={"edit_text_file": TOOL_REGISTRY["edit_text_file"]}
            )
        self.assertEqual(len(result.tool_calls), 1)
        self.assertEqual(result.tool_calls[0].name, "edit_text_file")
        self.assertEqual(result.tool_calls[0].arguments["old_text"], "a")
        self.assertEqual((result.input_tokens, result.output_tokens), (5, 7))
        sent = _FakeAsyncClient.last_post["json"]
        self.assertEqual(sent["tools"][0]["function"]["name"], "edit_text_file")
        self.assertEqual(_FakeAsyncClient.last_post["url"], "http://localhost:11434/api/chat")

    async def test_openai_and_claude_requests_send_real_tools(self):
        _FakeAsyncClient.response_data = {
            "choices": [{"message": {"content": "ok", "tool_calls": [{"id": "x", "function": {"name": "analyze_storage", "arguments": "{}"}}]}}],
            "usage": {"prompt_tokens": 1, "completion_tokens": 2},
        }
        messages = [ChatMessage(role="system", content="sys"), ChatMessage(role="user", content="hi")]
        tools = {"analyze_storage": TOOL_REGISTRY["analyze_storage"]}
        with patch("app.llm.providers.httpx.AsyncClient", _FakeAsyncClient):
            openai_result = await OpenAIProvider("test-key", base_url="http://mock/v1").generate(messages, tools=tools)
        self.assertEqual(openai_result.tool_calls[0].id, "x")
        openai_sent = _FakeAsyncClient.last_post["json"]
        self.assertEqual(openai_sent["tools"][0]["function"]["name"], "analyze_storage")
        self.assertEqual(openai_sent["tools"][0]["function"]["parameters"]["type"], "object")

        _FakeAsyncClient.response_data = {
            "content": [{"type": "tool_use", "id": "tu_1", "name": "analyze_storage", "input": {}}],
            "usage": {"input_tokens": 3, "output_tokens": 4},
        }
        with patch("app.llm.providers.httpx.AsyncClient", _FakeAsyncClient):
            claude_result = await ClaudeProvider("test-key").generate(messages, tools=tools)
        self.assertEqual(claude_result.tool_calls[0].id, "tu_1")
        self.assertEqual(claude_result.tool_calls[0].name, "analyze_storage")
        claude_sent = _FakeAsyncClient.last_post["json"]
        self.assertEqual(claude_sent["tools"][0]["input_schema"]["type"], "object")
        self.assertNotIn("title", claude_sent["tools"][0]["input_schema"])


class TestSmartTidy(unittest.TestCase):
    """Тесты модуля Smart Tidy (разбор папки Загрузки с откатом)."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.downloads = Path(self.tmp.name) / "Downloads"
        self.downloads.mkdir(parents=True)
        self.undo_dir = Path(self.tmp.name) / ".akco" / "undo"
        self.undo_dir.mkdir(parents=True)

    def tearDown(self):
        self.tmp.cleanup()

    def _patch_tidy(self):
        """Возвращает список активных патчей для tidy модуля."""
        return [
            patch.object(
                sys.modules["app.skills.tidy_downloads"], "_downloads_dir", return_value=self.downloads
            ),
            patch.object(
                sys.modules["app.skills.tidy_downloads"], "UNDO_DIR", self.undo_dir
            ),
            patch.object(
                sys.modules["app.skills.tidy_downloads"], "DEFAULT_ALLOWED_ROOTS", [self.downloads]
            ),
        ]

    def _run_patched(self, fn):
        """Выполняет функцию с активными патчами tidy."""
        patches = self._patch_tidy()
        for p in patches:
            p.start()
        try:
            return fn()
        finally:
            for p in patches:
                p.stop()

    def test_plan_tidy_downloads_returns_empty_when_no_files(self):
        """SAFE: пустая папка Загрузки — пустой план."""
        from app.skills.tidy_downloads import plan_tidy_downloads

        result = self._run_patched(lambda: plan_tidy_downloads(allowed_roots=[self.downloads]))
        self.assertTrue(result["ok"])
        self.assertEqual(result["files"], [])
        self.assertEqual(result["plan"], [])

    def test_plan_tidy_downloads_categorizes_files(self):
        """SAFE: файлы классифицируются по расширениям, инсталляторы помечаются в Корзину."""
        from app.skills.tidy_downloads import plan_tidy_downloads

        (self.downloads / "report.pdf").write_text("pdf", encoding="utf-8")
        (self.downloads / "photo.jpg").write_text("jpg", encoding="utf-8")
        (self.downloads / "setup.exe").write_text("exe", encoding="utf-8")
        (self.downloads / "archive.zip").write_text("zip", encoding="utf-8")

        result = self._run_patched(
            lambda: plan_tidy_downloads(allowed_roots=[self.downloads])
        )

        self.assertTrue(result["ok"])
        names = {f["name"] for f in result["files"]}
        self.assertEqual(names, {"report.pdf", "photo.jpg", "setup.exe", "archive.zip"})

        setup = next(f for f in result["files"] if f["name"] == "setup.exe")
        self.assertTrue(setup["trash"])
        self.assertEqual(setup["category"], "Инсталляторы")

        pdf = next(f for f in result["files"] if f["name"] == "report.pdf")
        self.assertFalse(pdf["trash"])
        self.assertEqual(pdf["category"], "Документы")

        # План содержит все файлы с действиями
        self.assertEqual(len(result["plan"]), 4)
        trash_actions = [p for p in result["plan"] if p["action"] == "move_to_trash"]
        self.assertEqual(len(trash_actions), 1)

    def test_apply_tidy_downloads_moves_to_trash_and_creates_manifest(self):
        """CONFIRM: apply перемещает файлы в Корзину и сохраняет манифест."""
        from app.skills.tidy_downloads import plan_tidy_downloads, apply_tidy_downloads

        (self.downloads / "setup.exe").write_text("exe", encoding="utf-8")
        (self.downloads / "notes.txt").write_text("txt", encoding="utf-8")

        def run():
            plan_result = plan_tidy_downloads(allowed_roots=[self.downloads])
            self.assertTrue(plan_result["ok"])
            apply_result = apply_tidy_downloads(
                plan_result["plan"], allowed_roots=[self.downloads]
            )
            self.assertTrue(apply_result["ok"])
            self.assertGreaterEqual(len(apply_result["moved"]), 1)

            # Проверяем, что манифест создан
            manifests = list(self.undo_dir.glob("tidy_*.json"))
            self.assertEqual(len(manifests), 1)
            return apply_result

        self._run_patched(run)

    def test_undo_last_tidy_restores_categorized_files(self):
        """CONFIRM: undo возвращает файлы из категориальных папок."""
        from app.skills.tidy_downloads import (
            plan_tidy_downloads,
            apply_tidy_downloads,
            undo_last_tidy,
        )

        (self.downloads / "report.pdf").write_text("pdf", encoding="utf-8")

        def run():
            plan_result = plan_tidy_downloads(allowed_roots=[self.downloads])
            apply_result = apply_tidy_downloads(
                plan_result["plan"], allowed_roots=[self.downloads]
            )
            self.assertTrue(apply_result["ok"])

            # Находим перемещённый в категорию файл
            moved_to_category = [m for m in apply_result["moved"] if m["action"] == "move_to_category"]
            self.assertGreaterEqual(len(moved_to_category), 1)

            undo_result = undo_last_tidy(allowed_roots=[self.downloads])
            self.assertTrue(undo_result["ok"])
            return undo_result

        self._run_patched(run)


class TestIdempotencyKey(unittest.TestCase):
    """Тесты защиты от дублей permission_response через idempotency_key (пункт 3 FAILURE_MODES)."""

    def test_duplicate_permission_response_with_same_idempotency_key_is_ignored(self):
        """Повторный permission_response с тем же idempotency_key не выполняет действие дважды."""
        with tempfile.TemporaryDirectory() as tmp:
            data_dir = Path(tmp) / "data"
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
                                    "notes_dir": str(Path(tmp) / "notes"),
                                },
                            )
                        ],
                        input_tokens=12,
                        output_tokens=8,
                    ),
                    LLMResponse(content="Готово, заметка сохранена.", input_tokens=20, output_tokens=6),
                ]
            )
            env = {"AKCO_VENDOR": "ollama", "AKCO_DATA_DIR": str(data_dir)}
            with patch.dict(os.environ, env, clear=False), patch.object(
                main_module, "OllamaProvider", fake_ollama(provider)
            ), patch.object(system_tools, "DEFAULT_ALLOWED_ROOTS", [Path(tmp)]):
                client = TestClient(main_module.app)
                with client.websocket_connect("/ws/agent") as ws:
                    ws.receive_json()  # ready
                    ws.send_json({"type": "chat", "text": "Сохрани заметку о встрече"})

                    # Получаем permisoнию с idempotency_key
                    perm = None
                    while True:
                        ev = ws.receive_json()
                        if ev.get("type") == "permission_request":
                            perm = ev
                            break
                    self.assertIsNotNone(perm)
                    req_id = perm["request"]["request_id"]
                    idem_key = perm.get("idempotency_key") or perm["request"].get("idempotency_key")
                    self.assertIsNotNone(idem_key, "idempotency_key должен присутствовать в событии")

                    # Первый ответ Approve — принимается.
                    ws.send_json({
                        "type": "permission_response",
                        "request_id": req_id,
                        "approved": True,
                        "idempotency_key": idem_key,
                    })
                    events = receive_until(ws, {"response", "error"})
                    self.assertEqual(events[-1]["type"], "response")
                    self.assertIn("заметка сохранена", events[-1]["message"])

                    # Второй дубль с тем же idempotency_key — должен быть проигнорирован.
                    # Соединение не должно закрыться.
                    ws.send_json({
                        "type": "permission_response",
                        "request_id": req_id,
                        "approved": True,
                        "idempotency_key": idem_key,
                    })
                    # Соединение всё ещё живо — можно отправить configure.
                    ws.send_json({
                        "type": "configure",
                        "vendor": "ollama",
                        "model": "scripted",
                    })
                    configured = ws.receive_json()
                    self.assertEqual(configured["type"], "configured")


if __name__ == "__main__":
    unittest.main()
