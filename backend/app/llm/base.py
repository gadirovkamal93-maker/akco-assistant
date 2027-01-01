from abc import ABC, abstractmethod
from enum import Enum
from pydantic import BaseModel, Field


class ModelVendor(str, Enum):
    GEMINI = "gemini"
    CLAUDE = "claude"
    OPENAI = "openai"
    OLLAMA = "ollama"


class ToolCallRequest(BaseModel):
    id: str
    name: str
    arguments: dict = Field(default_factory=dict)


class ChatMessage(BaseModel):
    role: str  # "system" | "user" | "assistant" | "tool"
    content: str
    # Assistant messages may carry tool calls; tool messages carry the matching result.
    tool_calls: list[ToolCallRequest] = Field(default_factory=list)
    tool_call_id: str | None = None
    tool_name: str | None = None
    name: str | None = None  # legacy alias for tool_name


class LLMResponse(BaseModel):
    content: str = ""
    tool_calls: list[ToolCallRequest] = Field(default_factory=list)
    input_tokens: int = 0
    output_tokens: int = 0


class LLMError(Exception):
    """Raised when an upstream LLM provider fails or times out."""


class LLMProvider(ABC):
    vendor: ModelVendor
    default_model: str

    @abstractmethod
    async def generate(
        self,
        messages: list[ChatMessage],
        tools: dict | None = None,
        model: str | None = None,
    ) -> LLMResponse:
        """Return the assistant's next message, optionally with tool calls."""
