"""Clipboard Whisper (Priority #1 MVP).

Reads clipboard content ONLY on explicit user trigger (never polls in background),
redacts credentials/secrets before any LLM sees them, classifies the text type,
suggests a single concise next action, and wraps content in `<untrusted_data>`
to prevent prompt injection.
"""
import re
from app.core.security import wrap_untrusted_data

MAX_CLIPBOARD_CHARS = 4000

_SECRET_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("private_key", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----")),
    ("openai_or_anthropic_key", re.compile(r"\b(?:sk-ant-[A-Za-z0-9\-_]{16,}|sk-[A-Za-z0-9\-_]{20,})\b")),
    ("github_token", re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b")),
    ("google_api_key", re.compile(r"\bAIza[0-9A-Za-z\-_]{30,}\b")),
    ("aws_access_key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("bearer_token", re.compile(r"(?i)\bBearer\s+[A-Za-z0-9\-._~+/]+=*")),
    ("jwt_token", re.compile(r"\beyJ[A-Za-z0-9\-_]{10,}\.[A-Za-z0-9\-_]{10,}\.[A-Za-z0-9\-_]{10,}\b")),
    (
        "secret_assignment",
        re.compile(r"(?i)\b(password|passwd|pwd|api_key|apikey|secret|token)\s*[:=]\s*['\"]?([^\s'\"]{6,})['\"]?"),
    ),
]

_URL_RE = re.compile(r"^https?://\S+$", re.IGNORECASE)
_TRACEBACK_RE = re.compile(
    r"(Traceback \(most recent call last\)|^\s*File \".+\", line \d+|\b(?:TypeError|ValueError|KeyError|AttributeError|RuntimeError|SyntaxError|ReferenceError|Uncaught|Exception|ERR_[A-Z_]+):)",
    re.MULTILINE,
)
_CODE_RE = re.compile(
    r"(^\s*(?:def |class |import |from .+ import |const |let |function |export |async |#include )|=>|\{\s*\n)",
    re.MULTILINE,
)


def redact_secrets(text: str) -> tuple[str, list[str]]:
    """Replace sensitive credentials/tokens with `[REDACTED:<kind>]`."""
    found: list[str] = []
    redacted = text
    for kind, pattern in _SECRET_PATTERNS:
        if kind == "secret_assignment":
            def _repl(match: re.Match[str]) -> str:
                found.append(kind)
                return f"{match.group(1)}=[REDACTED:{kind}]"
            redacted = pattern.sub(_repl, redacted)
        else:
            matches = pattern.findall(redacted)
            if matches:
                found.extend([kind] * len(matches))
                redacted = pattern.sub(f"[REDACTED:{kind}]", redacted)
    return redacted, found


def classify_clipboard_text(text: str) -> tuple[str, str]:
    """Return `(content_kind, suggested_action)` for the given clipboard text."""
    stripped = text.strip()
    if not stripped:
        return "empty", "Буфер обмена пуст."
    if _URL_RE.match(stripped):
        return "url", "Открыть ссылку или сделать краткую выжимку?"
    if _TRACEBACK_RE.search(stripped):
        return "error_traceback", "Объяснить эту ошибку и предложить исправление?"
    if _CODE_RE.search(stripped):
        return "code", "Разобрать этот фрагмент кода или найти ошибки?"
    # Detect mostly Latin prose for translation hint
    latin = sum(1 for c in stripped if "a" <= c.lower() <= "z")
    cyrillic = sum(1 for c in stripped if "а" <= c.lower() <= "я" or c.lower() == "ё")
    if latin > 20 and latin > cyrillic * 2:
        return "foreign_text", "Перевести на русский или сделать краткую выжимку?"
    return "text", "Сохранить в заметку или кратко пересказать?"


def read_system_clipboard() -> tuple[bool, str]:
    """Read OS clipboard on demand via `pyperclip` (never runs in background)."""
    try:
        import pyperclip  # type: ignore
        return True, str(pyperclip.paste() or "")
    except ImportError:
        return False, "pyperclip is not installed on this host (pass `text` from UI or run `pip install pyperclip`)."
    except Exception as exc:
        return False, f"Could not access system clipboard: {exc}"


def inspect_clipboard(text: str | None = None) -> dict:
    """SAFE (explicit trigger): Inspect clipboard text with secret redaction and prompt-injection wrapping."""
    if text is None:
        ok, raw_or_err = read_system_clipboard()
        if not ok:
            return {"ok": False, "error": raw_or_err}
        raw_text = raw_or_err
    else:
        raw_text = text

    if not raw_text.strip():
        return {"ok": True, "kind": "empty", "suggestion": "Буфер обмена пуст.", "redacted_count": 0, "content": ""}

    truncated = False
    if len(raw_text) > MAX_CLIPBOARD_CHARS:
        raw_text = raw_text[:MAX_CLIPBOARD_CHARS]
        truncated = True

    cleaned, redacted_kinds = redact_secrets(raw_text)
    kind, suggestion = classify_clipboard_text(cleaned)

    return {
        "ok": True,
        "kind": kind,
        "suggestion": suggestion,
        "truncated": truncated,
        "redacted_count": len(redacted_kinds),
        "redacted_types": sorted(set(redacted_kinds)),
        "content": wrap_untrusted_data("clipboard", cleaned),
    }
