"""Platform-aware local tools (Windows, macOS, Linux).

Moved here from app/tools/macos.py: the tools never used AppleScript, so they work
on every desktop OS. Files always go to the OS trash (Recycle Bin on Windows,
~/.Trash on macOS), never permanently deleted.
"""
import shutil
import sys
import time
from datetime import datetime
from pathlib import Path

from app.core.permissions import RiskLevel
from app.core.security import is_safe_path, wrap_untrusted_data

MAX_TOOL_OUTPUT_CHARS = 4000

DEFAULT_ALLOWED_ROOTS = [
    Path.home() / "Desktop",
    Path.home() / "Documents",
    Path.home() / "Downloads",
    Path.home() / "Projects",
]


def _truncate(text: str, limit: int = MAX_TOOL_OUTPUT_CHARS) -> str:
    if len(text) <= limit:
        return text
    return text[:limit] + f"\n... [truncated {len(text) - limit} chars to protect token budget]"


def is_path_allowed(target: Path, allowed_roots: list[Path] | None = None) -> bool:
    roots = allowed_roots if allowed_roots is not None else DEFAULT_ALLOWED_ROOTS
    return is_safe_path(target, roots)


def search_local_files(query: str, root: Path, allowed_roots: list[Path] | None = None) -> dict:
    """SAFE: Search local files by filename within allowed workspace directories."""
    if not is_path_allowed(root, allowed_roots):
        return {"ok": False, "error": f"Access denied outside allowed directories: {root}"}
    if not root.exists():
        return {"ok": True, "matches": []}
    q = query.lower()
    matches = [str(p) for p in root.rglob("*") if not p.is_symlink() and q in p.name.lower()][:50]
    return {"ok": True, "matches": matches}


def read_local_file(file_path: Path, allowed_roots: list[Path] | None = None) -> dict:
    """SAFE: Read a text file within allowed directories with untrusted-data wrapping."""
    if not is_path_allowed(file_path, allowed_roots):
        return {"ok": False, "error": f"Access denied outside allowed directories: {file_path}"}
    if not file_path.exists() or not file_path.is_file():
        return {"ok": False, "error": f"File not found: {file_path}"}
    content = _truncate(file_path.read_text(encoding="utf-8", errors="replace"))
    return {"ok": True, "content": wrap_untrusted_data(str(file_path.name), content)}


def save_voice_note(title: str, content: str, notes_dir: Path, allowed_roots: list[Path] | None = None) -> dict:
    """CONFIRM: Save a voice-dictated Markdown note locally."""
    if not is_path_allowed(notes_dir, allowed_roots):
        return {"ok": False, "error": f"Access denied outside allowed directories: {notes_dir}"}
    notes_dir.mkdir(parents=True, exist_ok=True)
    safe_name = "".join(c if c.isalnum() or c in ("-", "_") else "_" for c in title).strip("_") or "note"
    target = notes_dir / f"{safe_name}.md"
    stamp = datetime.now().strftime("%Y-%m-%d %H:%M")
    target.write_text(f"# {title}\n\n*Created: {stamp}*\n\n{content}\n", encoding="utf-8")
    return {"ok": True, "path": str(target)}


def _move_into_folder(target: Path, dest_dir: Path) -> dict:
    dest_dir = dest_dir.expanduser()
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest = dest_dir / f"{target.name}.{int(time.time())}"
    shutil.move(str(target), str(dest))
    return {"ok": True, "trashed_to": str(dest)}


def move_to_trash(
    target: Path,
    trash_dir: Path | None = None,
    allowed_roots: list[Path] | None = None,
) -> dict:
    """CONFIRM: Move a file/folder to the OS trash instead of deleting it.

    Windows -> Recycle Bin (via send2trash), macOS/Linux -> system Trash.
    If ``trash_dir`` is given explicitly, the item is moved into that folder
    instead (used by tests and custom setups).
    """
    if not is_path_allowed(target, allowed_roots):
        return {"ok": False, "error": f"Access denied outside allowed directories: {target}"}
    if not target.exists():
        return {"ok": False, "error": f"Target not found: {target}"}
    if trash_dir is not None:
        return _move_into_folder(target, trash_dir)

    try:
        from send2trash import send2trash
    except ImportError:
        if sys.platform == "darwin":
            return _move_into_folder(target, Path.home() / ".Trash")
        return {"ok": False, "error": "send2trash is not installed: run `uv pip install send2trash`."}

    try:
        send2trash(str(target))
    except Exception as exc:  # OSError, TrashPermissionError, ...
        return {"ok": False, "error": f"Could not move to trash: {exc}"}
    label = "Recycle Bin" if sys.platform == "win32" else "Trash"
    return {"ok": True, "trashed_to": label}


def analyze_storage() -> dict:
    """SAFE: Inspect disk usage on the current computer before proposing any cleanup."""
    usage = shutil.disk_usage(Path.home())
    gb = 1024 ** 3
    return {
        "ok": True,
        "platform": sys.platform,
        "total_gb": round(usage.total / gb, 1),
        "used_gb": round(usage.used / gb, 1),
        "free_gb": round(usage.free / gb, 1),
    }


# Backward-compatible alias for the old macOS-only name.
analyze_macos_storage = analyze_storage


TOOL_REGISTRY: dict[str, dict] = {
    "search_local_files": {
        "risk": RiskLevel.SAFE,
        "description": "Search files by name inside allowed user directories (Desktop, Documents, Downloads, Projects).",
    },
    "read_local_file": {
        "risk": RiskLevel.SAFE,
        "description": "Read a text file inside allowed user directories.",
    },
    "analyze_storage": {
        "risk": RiskLevel.SAFE,
        "description": "Check disk total/used/free space on this computer.",
    },
    "save_voice_note": {
        "risk": RiskLevel.CONFIRM,
        "description": "Save a Markdown note to the user's Documents/AKCO_Notes folder.",
    },
    "move_to_trash": {
        "risk": RiskLevel.CONFIRM,
        "description": "Move a file or directory to the OS trash (Windows Recycle Bin / macOS Trash), never permanently delete.",
    },
    "get_weather": {
        "risk": RiskLevel.SAFE,
        "description": "Get current weather for any city (wttr.in).",
    },
    "search_knowledge": {
        "risk": RiskLevel.SAFE,
        "description": "Look up factual encyclopedia information about people, characters, or topics (Wikipedia).",
    },
    "open_url": {
        "risk": RiskLevel.CONFIRM,
        "description": "Open an http/https URL in the user's web browser.",
    },
    "open_app": {
        "risk": RiskLevel.CONFIRM,
        "description": "Open an allowlisted desktop app (calculator, notes, terminal, browser, vscode).",
    },
    "gui_click": {
        "risk": RiskLevel.CONFIRM,
        "description": "Click at screen coordinates (x, y) on the user's desktop.",
    },
    "gui_type": {
        "risk": RiskLevel.CONFIRM,
        "description": "Type text into the currently focused window.",
    },
}
