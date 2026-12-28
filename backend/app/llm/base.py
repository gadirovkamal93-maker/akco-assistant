from abc import ABC, abstractmethod
from enum import Enum
from typing import AsyncIterator
from pydantic import BaseModel


class ModelVendor(str, Enum):
    GEMINI = "gemini"
    CLAUDE = "claude"
    OPENAI = "openai"


class ChatMessage(BaseModel):
    role: str  # "system" | "user" | "assistant"
    content: str


class LLMProvider(ABC):
    vendor: ModelVendor

    @abstractmethod
    async def generate(self, messages: list[ChatMessage], model: str | None = None) -> str:
        """Return a complete response from the model."""

    @abstractmethod
    async def stream(self, messages: list[ChatMessage], model: str | None = None) -> AsyncIterator[str]:
        """Stream response tokens from the model."""
