import shutil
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


def move_to_trash(target: Path, trash_dir: Path | None = None, allowed_roots: list[Path] | None = None) -> dict:
    """CONFIRM: Safely move a file/folder to macOS Trash (~/.Trash) instead of permanent deletion."""
    if not is_path_allowed(target, allowed_roots):
        return {"ok": False, "error": f"Access denied outside allowed directories: {target}"}
    if not target.exists():
        return {"ok": False, "error": f"Target not found: {target}"}
    dest_dir = (trash_dir or (Path.home() / ".Trash")).expanduser()
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest = dest_dir / f"{target.name}.{int(datetime.now().timestamp())}"
    shutil.move(str(target), str(dest))
    return {"ok": True, "trashed_to": str(dest)}


def analyze_macos_storage() -> dict:
    """SAFE: Inspect disk usage on macOS before proposing any cleanup."""
    usage = shutil.disk_usage(Path.home())
    gb = 1024 ** 3
    return {
        "ok": True,
        "total_gb": round(usage.total / gb, 1),
        "used_gb": round(usage.used / gb, 1),
        "free_gb": round(usage.free / gb, 1),
    }


TOOL_REGISTRY: dict[str, dict] = {
    "search_local_files": {
        "risk": RiskLevel.SAFE,
        "description": "Search files by name inside allowed user directories.",
    },
    "read_local_file": {
        "risk": RiskLevel.SAFE,
        "description": "Read a text file inside allowed user directories.",
    },
    "analyze_macos_storage": {
        "risk": RiskLevel.SAFE,
        "description": "Check disk total/used/free space.",
    },
    "save_voice_note": {
        "risk": RiskLevel.CONFIRM,
        "description": "Save a Markdown note to the user's Notes folder.",
    },
    "move_to_trash": {
        "risk": RiskLevel.CONFIRM,
        "description": "Move a file or directory safely to Trash.",
    },
}
