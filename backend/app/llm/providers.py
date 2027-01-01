import json
import httpx
from app.core.security import get_tool_json_schema
from app.llm.base import ChatMessage, LLMError, LLMProvider, LLMResponse, ModelVendor, ToolCallRequest

DEFAULT_TIMEOUT_SEC = 30.0


def _openai_tools(tools: dict) -> list[dict]:
    return [
        {
            "type": "function",
            "function": {
                "name": name,
                "description": spec["description"],
                "parameters": get_tool_json_schema(name),
            },
        }
        for name, spec in tools.items()
    ]


def _tool_name(m: ChatMessage) -> str:
    return m.tool_name or m.name or "tool"


def _openai_payload(messages: list[ChatMessage], tools: dict | None, model: str) -> dict:
    payload: dict = {"model": model, "messages": _openai_messages(messages)}
    if tools:
        payload["tools"] = _openai_tools(tools)
    return payload


def _openai_messages(messages: list[ChatMessage]) -> list[dict]:
    out: list[dict] = []
    for m in messages:
        if m.role == "assistant" and m.tool_calls:
            out.append(
                {
                    "role": "assistant",
                    "content": m.content or None,
                    "tool_calls": [
                        {
                            "id": c.id,
                            "type": "function",
                            "function": {
                                "name": c.name,
                                "arguments": json.dumps(c.arguments, ensure_ascii=False),
                            },
                        }
                        for c in m.tool_calls
                    ],
                }
            )
        elif m.role == "tool":
            out.append({"role": "tool", "tool_call_id": m.tool_call_id or "", "content": m.content})
        else:
            out.append({"role": m.role, "content": m.content})
    return out


class OpenAIProvider(LLMProvider):
    vendor = ModelVendor.OPENAI

    def __init__(
        self,
        api_key: str,
        default_model: str = "gpt-4o-mini",
        base_url: str = "https://api.openai.com/v1",
    ):
        self.api_key = api_key
        self.default_model = default_model
        self.base_url = base_url.rstrip("/")

    async def generate(
        self,
        messages: list[ChatMessage],
        tools: dict | None = None,
        model: str | None = None,
    ) -> LLMResponse:
        payload = _openai_payload(messages, tools, model or self.default_model)
        try:
            async with httpx.AsyncClient(timeout=DEFAULT_TIMEOUT_SEC) as client:
                resp = await client.post(
                    f"{self.base_url}/chat/completions",
                    headers={"Authorization": f"Bearer {self.api_key}"},
                    json=payload,
                )
                resp.raise_for_status()
                data = resp.json()
        except httpx.HTTPError as exc:
            raise LLMError(f"OpenAI request failed: {exc}") from exc

        choice = data["choices"][0]["message"]
        calls: list[ToolCallRequest] = []
        for index, tc in enumerate(choice.get("tool_calls") or []):
            fn = tc.get("function", {})
            raw_args = fn.get("arguments") or "{}"
            try:
                args = json.loads(raw_args) if isinstance(raw_args, str) else raw_args
            except json.JSONDecodeError:
                args = {}
            calls.append(
                ToolCallRequest(
                    id=tc.get("id") or f"call_{index}",
                    name=fn.get("name", ""),
                    arguments=args if isinstance(args, dict) else {},
                )
            )
        usage = data.get("usage", {})
        return LLMResponse(
            content=choice.get("content") or "",
            tool_calls=calls,
            input_tokens=usage.get("prompt_tokens", 0),
            output_tokens=usage.get("completion_tokens", 0),
        )


def _claude_messages(messages: list[ChatMessage]) -> list[dict]:
    chat: list[dict] = []
    for m in messages:
        if m.role == "system":
            continue
        if m.role == "assistant":
            blocks: list[dict] = []
            if m.content:
                blocks.append({"type": "text", "text": m.content})
            for c in m.tool_calls:
                blocks.append({"type": "tool_use", "id": c.id, "name": c.name, "input": c.arguments})
            chat.append({"role": "assistant", "content": blocks or [{"type": "text", "text": ""}]})
        elif m.role == "tool":
            block = {
                "type": "tool_result",
                "tool_use_id": m.tool_call_id or "",
                "content": m.content,
            }
            # Consecutive tool results belong to a single user turn.
            if chat and chat[-1]["role"] == "user" and isinstance(chat[-1]["content"], list):
                chat[-1]["content"].append(block)
            else:
                chat.append({"role": "user", "content": [block]})
        else:
            chat.append({"role": "user", "content": m.content})
    return chat


def _claude_payload(messages: list[ChatMessage], tools: dict | None, model: str) -> dict:
    system_parts = [m.content for m in messages if m.role == "system"]
    payload: dict = {
        "model": model,
        "max_tokens": 1024,
        "messages": _claude_messages(messages),
    }
    if system_parts:
        payload["system"] = "\n".join(system_parts)
    if tools:
        payload["tools"] = [
            {
                "name": name,
                "description": spec["description"],
                "input_schema": get_tool_json_schema(name),
            }
            for name, spec in tools.items()
        ]
    return payload


class ClaudeProvider(LLMProvider):
    vendor = ModelVendor.CLAUDE

    def __init__(self, api_key: str, default_model: str = "claude-3-5-sonnet-latest"):
        self.api_key = api_key
        self.default_model = default_model

    async def generate(
        self,
        messages: list[ChatMessage],
        tools: dict | None = None,
        model: str | None = None,
    ) -> LLMResponse:
        payload = _claude_payload(messages, tools, model or self.default_model)
        try:
            async with httpx.AsyncClient(timeout=DEFAULT_TIMEOUT_SEC) as client:
                resp = await client.post(
                    "https://api.anthropic.com/v1/messages",
                    headers={
                        "x-api-key": self.api_key,
                        "anthropic-version": "2023-06-01",
                    },
                    json=payload,
                )
                resp.raise_for_status()
                data = resp.json()
        except httpx.HTTPError as exc:
            raise LLMError(f"Claude request failed: {exc}") from exc

        text_parts: list[str] = []
        calls: list[ToolCallRequest] = []
        for block in data.get("content", []):
            if block.get("type") == "text":
                text_parts.append(block.get("text", ""))
            elif block.get("type") == "tool_use":
                calls.append(
                    ToolCallRequest(
                        id=block["id"],
                        name=block["name"],
                        arguments=block.get("input", {}),
                    )
                )
        usage = data.get("usage", {})
        return LLMResponse(
            content="\n".join(text_parts),
            tool_calls=calls,
            input_tokens=usage.get("input_tokens", 0),
            output_tokens=usage.get("output_tokens", 0),
        )


def _gemini_contents(messages: list[ChatMessage]) -> list[dict]:
    contents: list[dict] = []
    for m in messages:
        if m.role == "system":
            continue
        if m.role == "assistant":
            parts: list[dict] = []
            if m.content:
                parts.append({"text": m.content})
            for c in m.tool_calls:
                parts.append({"functionCall": {"name": c.name, "args": c.arguments}})
            contents.append({"role": "model", "parts": parts or [{"text": ""}]})
        elif m.role == "tool":
            try:
                payload = json.loads(m.content)
            except json.JSONDecodeError:
                payload = {"result": m.content}
            part = {
                "functionResponse": {
                    "name": _tool_name(m),
                    "response": payload if isinstance(payload, dict) else {"result": payload},
                }
            }
            if (
                contents
                and contents[-1]["role"] == "user"
                and any("functionResponse" in p for p in contents[-1]["parts"])
            ):
                contents[-1]["parts"].append(part)
            else:
                contents.append({"role": "user", "parts": [part]})
        else:
            contents.append({"role": "user", "parts": [{"text": m.content}]})
    return contents


def _gemini_payload(messages: list[ChatMessage], tools: dict | None, model: str) -> dict:
    system_parts = [m.content for m in messages if m.role == "system"]
    payload: dict = {"contents": _gemini_contents(messages)}
    if system_parts:
        payload["systemInstruction"] = {"parts": [{"text": "\n".join(system_parts)}]}
    if tools:
        payload["tools"] = [
            {
                "functionDeclarations": [
                    {
                        "name": name,
                        "description": spec["description"],
                        "parameters": get_tool_json_schema(name),
                    }
                    for name, spec in tools.items()
                ]
            }
        ]
    return payload


class GeminiProvider(LLMProvider):
    vendor = ModelVendor.GEMINI

    def __init__(self, api_key: str, default_model: str = "gemini-2.0-flash"):
        self.api_key = api_key
        self.default_model = default_model

    async def generate(
        self,
        messages: list[ChatMessage],
        tools: dict | None = None,
        model: str | None = None,
    ) -> LLMResponse:
        target_model = model or self.default_model
        payload = _gemini_payload(messages, tools, target_model)
        try:
            async with httpx.AsyncClient(timeout=DEFAULT_TIMEOUT_SEC) as client:
                resp = await client.post(
                    f"https://generativelanguage.googleapis.com/v1beta/models/{target_model}:generateContent",
                    params={"key": self.api_key},
                    json=payload,
                )
                resp.raise_for_status()
                data = resp.json()
        except httpx.HTTPError as exc:
            raise LLMError(f"Gemini request failed: {exc}") from exc

        candidates = data.get("candidates", [])
        text_parts: list[str] = []
        calls: list[ToolCallRequest] = []
        if candidates:
            parts = candidates[0].get("content", {}).get("parts", [])
            for index, part in enumerate(parts):
                if "text" in part:
                    text_parts.append(part.get("text", ""))
                elif "functionCall" in part:
                    fc = part["functionCall"]
                    calls.append(
                        ToolCallRequest(
                            id=f"call_{index}",
                            name=fc.get("name", ""),
                            arguments=fc.get("args") or {},
                        )
                    )
        usage = data.get("usageMetadata", {})
        return LLMResponse(
            content="".join(text_parts),
            tool_calls=calls,
            input_tokens=usage.get("promptTokenCount", 0),
            output_tokens=usage.get("candidatesTokenCount", 0),
        )


def _ollama_messages(messages: list[ChatMessage]) -> list[dict]:
    out: list[dict] = []
    for m in messages:
        if m.role == "assistant" and m.tool_calls:
            out.append(
                {
                    "role": "assistant",
                    "content": m.content,
                    "tool_calls": [
                        {"function": {"name": c.name, "arguments": c.arguments}} for c in m.tool_calls
                    ],
                }
            )
        elif m.role == "tool":
            item: dict = {"role": "tool", "content": m.content}
            if m.tool_name or m.name:
                item["tool_name"] = _tool_name(m)
            out.append(item)
        else:
            out.append({"role": m.role, "content": m.content})
    return out


def _ollama_payload(messages: list[ChatMessage], tools: dict | None, model: str) -> dict:
    payload: dict = {
        "model": model,
        "messages": _ollama_messages(messages),
        "stream": False,
    }
    if tools:
        payload["tools"] = _openai_tools(tools)
    return payload


class OllamaProvider(LLMProvider):
    vendor = ModelVendor.OLLAMA

    def __init__(self, base_url: str = "http://localhost:11434", default_model: str = "llama3.2"):
        self.base_url = base_url.rstrip("/")
        self.default_model = default_model

    async def generate(
        self,
        messages: list[ChatMessage],
        tools: dict | None = None,
        model: str | None = None,
    ) -> LLMResponse:
        payload = _ollama_payload(messages, tools, model or self.default_model)
        try:
            async with httpx.AsyncClient(timeout=60.0) as client:
                resp = await client.post(f"{self.base_url}/api/chat", json=payload)
                resp.raise_for_status()
                data = resp.json()
        except httpx.HTTPError as exc:
            raise LLMError(f"Ollama request failed: {exc}") from exc

        msg = data.get("message", {})
        calls: list[ToolCallRequest] = []
        for index, tc in enumerate(msg.get("tool_calls") or []):
            fn = tc.get("function", {})
            args = fn.get("arguments", {})
            if isinstance(args, str):
                try:
                    args = json.loads(args)
                except json.JSONDecodeError:
                    args = {}
            calls.append(
                ToolCallRequest(
                    id=tc.get("id") or f"call_{index}",
                    name=fn.get("name", ""),
                    arguments=args if isinstance(args, dict) else {},
                )
            )
        return LLMResponse(
            content=msg.get("content", ""),
            tool_calls=calls,
            input_tokens=data.get("prompt_eval_count", 0),
            output_tokens=data.get("eval_count", 0),
        )


def create_provider(
    vendor: ModelVendor,
    api_key: str = "",
    base_url: str | None = None,
) -> LLMProvider:
    if vendor == ModelVendor.OPENAI:
        return OpenAIProvider(
            api_key,
            base_url=base_url or "https://api.openai.com/v1",
        )
    if vendor == ModelVendor.CLAUDE:
        return ClaudeProvider(api_key)
    if vendor == ModelVendor.GEMINI:
        return GeminiProvider(api_key)
    if vendor == ModelVendor.OLLAMA:
        return OllamaProvider(base_url=base_url or "http://localhost:11434")
    raise ValueError(f"Unsupported vendor: {vendor}")
