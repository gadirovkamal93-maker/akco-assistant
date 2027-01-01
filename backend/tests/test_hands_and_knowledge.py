import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

from app.core.agent import AgentSession
from app.core.permissions import PermissionRequest
from app.core.persona import UserProfile
from app.core.security import validate_tool_arguments
from app.llm.base import ChatMessage, LLMProvider, LLMResponse, ModelVendor, ToolCallRequest
from app.memory.store import LocalMemoryStore
from app.tools.desktop import open_app, open_url
from app.tools.web_knowledge import get_weather, search_knowledge


class _StubProvider(LLMProvider):
    vendor = ModelVendor.OPENAI

    def __init__(self, responses: list[LLMResponse]):
        self._responses = list(responses)

    async def generate(self, messages: list[ChatMessage], tools: dict | None = None, model: str | None = None) -> LLMResponse:
        return self._responses.pop(0)


class TestHandsAndKnowledge(unittest.IsolatedAsyncioTestCase):
    def test_open_url_and_open_app_safety(self):
        bad_url = open_url("file:///etc/passwd")
        self.assertFalse(bad_url["ok"])
        bad_js = open_url("javascript:alert(1)")
        self.assertFalse(bad_js["ok"])

        with patch("app.tools.desktop.webbrowser.open", return_value=True) as mock_open:
            ok_url = open_url("https://en.wikipedia.org/wiki/Bruce_Wayne")
            self.assertTrue(ok_url["ok"])
            mock_open.assert_called_once()

        bad_app = open_app("rm -rf /")
        self.assertFalse(bad_app["ok"])

    def test_gui_argument_bounds(self):
        ok_click, _ = validate_tool_arguments("gui_click", {"x": 500, "y": 300})
        self.assertTrue(ok_click)
        bad_click, _ = validate_tool_arguments("gui_click", {"x": -10, "y": 300})
        self.assertFalse(bad_click)
        ok_type, _ = validate_tool_arguments("gui_type", {"text": "Hello AKCO"})
        self.assertTrue(ok_type)

    async def test_weather_and_knowledge_wrapping(self):
        weather_resp = MagicMock()
        weather_resp.raise_for_status = MagicMock()
        weather_resp.json.return_value = {
            "current_condition": [
                {"temp_C": "12", "FeelsLikeC": "10", "weatherDesc": [{"value": "Clear"}], "humidity": "60", "windspeedKmph": "11"}
            ]
        }
        mock_client = AsyncMock()
        mock_client.__aenter__.return_value.get = AsyncMock(return_value=weather_resp)

        with patch("app.tools.web_knowledge.httpx.AsyncClient", return_value=mock_client):
            res = await get_weather("Berlin")
            self.assertTrue(res["ok"])
            self.assertIn("<untrusted_data", res["weather"])
            self.assertIn("12°C", res["weather"])

        search_resp = MagicMock()
        search_resp.raise_for_status = MagicMock()
        search_resp.json.return_value = {"query": {"search": [{"title": "Бэтмен"}]}}

        sum_resp = MagicMock()
        sum_resp.raise_for_status = MagicMock()
        sum_resp.json.return_value = {"extract": "Брюс Уэйн — вымышленный персонаж DC Comics."}

        wiki_client = AsyncMock()
        wiki_client.__aenter__.return_value.get = AsyncMock(side_effect=[search_resp, sum_resp])

        with patch("app.tools.web_knowledge.httpx.AsyncClient", return_value=wiki_client):
            kres = await search_knowledge("Брюс Уэйн", lang="ru")
            self.assertTrue(kres["ok"])
            self.assertIn("Брюс Уэйн", kres["summary"])
            self.assertIn("<untrusted_data", kres["summary"])

    async def test_agent_persists_memory_and_gates_desktop_open(self):
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "akco.db"
            mem = LocalMemoryStore(db_path)
            provider = _StubProvider([
                LLMResponse(
                    tool_calls=[
                        ToolCallRequest(
                            id="1",
                            name="open_url",
                            arguments={"url": "https://example.com"},
                        )
                    ]
                ),
                LLMResponse(content="Открыл страницу example.com, Mister Kamal."),
            ])

            async def deny(_req: PermissionRequest) -> bool:
                return False

            events: list[dict] = []

            async def emit(ev: dict) -> None:
                events.append(ev)

            session = AgentSession(provider=provider, profile=UserProfile(), memory_store=mem)
            reply = await session.run_turn("Открой example.com", deny, emit)
            self.assertIn("example.com", reply)
            self.assertEqual(len(session.audit_log), 1)
            self.assertFalse(session.audit_log[0].approved)
            self.assertEqual(len(mem.recent_messages()), 2)


if __name__ == "__main__":
    unittest.main()
