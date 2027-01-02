"""Platform-aware local tools (Windows, macOS, Linux).

Moved here from app/tools/macos.py: the tools never used AppleScript, so they work
on every desktop OS. Files always go to the OS trash (Recycle Bin on Windows,
~/.Trash on macOS), never permanently deleted.
"""
import difflib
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
    target = _note_target_path(title, notes_dir)
    stamp = datetime.now().strftime("%Y-%m-%d %H:%M")
    target.write_text(f"# {title}\n\n*Created: {stamp}*\n\n{content}\n", encoding="utf-8")
    return {"ok": True, "path": str(target)}


def _unified_diff(before: str, after: str, path_label: str) -> str:
    """Compact unified diff used in the permission card and action trace."""
    before_lines = before.splitlines(keepends=False)
    after_lines = after.splitlines(keepends=False)
    diff = difflib.unified_diff(
        before_lines,
        after_lines,
        fromfile=f"a/{path_label}",
        tofile=f"b/{path_label}",
        lineterm="",
        n=2,
    )
    text = "\n".join(diff)
    # Keep permission payloads small; the full file is never needed in the card.
    if len(text) > 6000:
        text = text[:6000] + "\n... [diff truncated]"
    return text


def preview_edit_text_file(
    file_path: Path,
    old_text: str,
    new_text: str,
    replace_all: bool = False,
    allowed_roots: list[Path] | None = None,
) -> dict:
    """SAFE preview: validate the edit and return the diff without writing."""
    if not is_path_allowed(file_path, allowed_roots):
        return {"ok": False, "error": f"Access denied outside allowed directories: {file_path}"}
    if not file_path.exists() or not file_path.is_file():
        return {"ok": False, "error": f"File not found: {file_path}"}
    try:
        before = file_path.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        return {"ok": False, "error": "File is not a UTF-8 text file."}
    occurrences = before.count(old_text)
    if occurrences == 0:
        return {"ok": False, "error": "old_text not found in the file; nothing to replace."}
    if occurrences > 1 and not replace_all:
        return {
            "ok": False,
            "error": f"old_text matches {occurrences} places; set replace_all=true or make it unique.",
        }
    if replace_all:
        after = before.replace(old_text, new_text)
    else:
        after = before.replace(old_text, new_text, 1)
    label = file_path.name
    return {
        "ok": True,
        "path": str(file_path),
        "occurrences": occurrences,
        "replacements": occurrences if replace_all else 1,
        "diff": _unified_diff(before, after, label),
        "before_chars": len(before),
        "after_chars": len(after),
    }


def edit_text_file(
    file_path: Path,
    old_text: str,
    new_text: str,
    replace_all: bool = False,
    allowed_roots: list[Path] | None = None,
) -> dict:
    """CONFIRM: Apply an exact text replacement after the user approved the diff."""
    preview = preview_edit_text_file(file_path, old_text, new_text, replace_all, allowed_roots)
    if not preview.get("ok"):
        return preview
    before = file_path.read_text(encoding="utf-8")
    if replace_all:
        after = before.replace(old_text, new_text)
    else:
        after = before.replace(old_text, new_text, 1)
    file_path.write_text(after, encoding="utf-8")
    return {
        "ok": True,
        "path": str(file_path),
        "replacements": preview["replacements"],
        "diff": preview["diff"],
    }


def _note_target_path(title: str, notes_dir: Path) -> Path:
    safe_name = "".join(c if c.isalnum() or c in ("-", "_") else "_" for c in title).strip("_") or "note"
    return notes_dir / f"{safe_name}.md"


def preview_save_voice_note(
    title: str,
    content: str,
    notes_dir: Path,
    allowed_roots: list[Path] | None = None,
) -> dict:
    """SAFE preview: show the Markdown file diff before the note is written."""
    if not is_path_allowed(notes_dir, allowed_roots):
        return {"ok": False, "error": f"Access denied outside allowed directories: {notes_dir}"}
    target = _note_target_path(title, notes_dir)
    stamp = datetime.now().strftime("%Y-%m-%d %H:%M")
    after = f"# {title}\n\n*Created: {stamp}*\n\n{content}\n"
    before = ""
    if target.exists() and target.is_file():
        try:
            before = target.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            before = ""
    label = target.name
    return {
        "ok": True,
        "path": str(target),
        "exists": target.exists(),
        "diff": _unified_diff(before, after, label),
    }


def preview_move_to_trash(target: Path, allowed_roots: list[Path] | None = None) -> dict:
    """SAFE preview: describe what disappears from its current location."""
    if not is_path_allowed(target, allowed_roots):
        return {"ok": False, "error": f"Access denied outside allowed directories: {target}"}
    if not target.exists():
        return {"ok": False, "error": f"Target not found: {target}"}
    kind = "folder" if target.is_dir() else "file"
    try:
        size = target.stat().st_size if target.is_file() else 0
    except OSError:
        size = 0
    diff = (
        f"--- a/{target.name}\n"
        f"+++ /dev/null (moved to Recycle Bin / Trash)\n"
        f"@@\n"
        f"- {kind}: {target}\n"
        + (f"- size: {size} bytes\n" if size else "")
    )
    return {"ok": True, "path": str(target), "kind": kind, "diff": diff}


def preview_tool(name: str, args: dict, allowed_roots: list[Path] | None = None) -> dict | None:
    """Build the change preview (diff) for a CONFIRM tool without executing it."""
    try:
        if name == "edit_text_file":
            return preview_edit_text_file(
                file_path=Path(args["file_path"]),
                old_text=args["old_text"],
                new_text=args["new_text"],
                replace_all=bool(args.get("replace_all", False)),
                allowed_roots=allowed_roots,
            )
        if name == "save_voice_note":
            notes_dir = Path(args.get("notes_dir") or str(Path.home() / "Documents" / "AKCO_Notes"))
            return preview_save_voice_note(
                title=args["title"],
                content=args["content"],
                notes_dir=notes_dir,
                allowed_roots=allowed_roots,
            )
        if name == "move_to_trash":
            return preview_move_to_trash(Path(args["target"]), allowed_roots=allowed_roots)
        if name == "apply_tidy_downloads":
            return preview_apply_tidy_downloads(args.get("plan", []), allowed_roots=allowed_roots)
    except (KeyError, TypeError, OSError) as exc:
        return {"ok": False, "error": f"Could not build preview: {exc}"}
    return None


def preview_apply_tidy_downloads(plan: list[dict], allowed_roots: list[Path] | None = None) -> dict:
    """SAFE preview: validates the tidy plan without executing it."""
    roots = allowed_roots if allowed_roots is not None else DEFAULT_ALLOWED_ROOTS
    downloads = Path.home() / "Downloads"

    if not is_safe_path(downloads, roots):
        return {"ok": False, "error": f"Access denied outside allowed directories: {downloads}"}

    validated: list[dict] = []
    errors: list[dict] = []

    for step in plan:
        file_path = Path(step.get("path", ""))
        action = step.get("action", "")
        category = step.get("category", "Прочее")

        if not file_path.exists():
            errors.append({"file": step.get("file", "unknown"), "error": "File not found"})
            continue

        if not is_safe_path(file_path, roots):
            errors.append({"file": step.get("file", "unknown"), "error": "Access denied"})
            continue

        validated.append(
            {
                "file": step.get("file", file_path.name),
                "path": str(file_path),
                "action": action,
                "category": category,
                "size": file_path.stat().st_size if file_path.is_file() else 0,
            }
        )

    trashable = sum(1 for v in validated if v["action"] == "move_to_trash")
    categorized = len(validated) - trashable

    return {
        "ok": True,
        "plan": validated,
        "errors": errors,
        "summary": (
            f"Будет перемещено {len(validated)} файлов: "
            f"{trashable} в Корзину, {categorized} по категориям. Ошибок: {len(errors)}."
        ),
    }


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
        "diff": "Список путей к файлам по запросу; файлы не изменяются и не удаляются.",
        "reason": "Пользователь хочет найти файлы без ручного поиска.",
    },
    "read_local_file": {
        "risk": RiskLevel.SAFE,
        "description": "Read a text file inside allowed user directories.",
        "diff": "Показывает содержимое файла; файловая система не меняется.",
        "reason": "Пользователю нужно увидеть содержимое файла.",
    },
    "analyze_storage": {
        "risk": RiskLevel.SAFE,
        "description": "Check disk total/used/free space on this computer.",
        "diff": "Отчёт о занятом и свободном месте на диске; файлы не изменяются.",
        "reason": "Пользователь хочет оценить место перед очисткой.",
    },
    "save_voice_note": {
        "risk": RiskLevel.CONFIRM,
        "description": "Save a Markdown note to the user's Documents/AKCO_Notes folder.",
        "diff": "Создаётся новый Markdown-файл (.md) с заголовком и текстом заметки.",
        "reason": "Пользователь продиктовал текст и хочет сохранить его как заметку.",
    },
    "move_to_trash": {
        "risk": RiskLevel.CONFIRM,
        "description": "Move a file or directory to the OS trash (Windows Recycle Bin / macOS Trash), never permanently delete.",
        "diff": "Объект перемещается в Корзину; его можно восстановить, окончательного удаления нет.",
        "reason": "Пользователь хочет убрать файл, но сохранить возможность восстановления.",
    },
    "edit_text_file": {
        "risk": RiskLevel.CONFIRM,
        "description": "Replace an exact text fragment in a UTF-8 text file; the user sees the unified diff before approval.",
        "diff": "Точная замена old_text → new_text в одном файле; перед записью показывается unified-diff.",
        "reason": "Пользователь попросил изменить существующий текстовый файл, код или заметку.",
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
    "plan_tidy_downloads": {
        "risk": RiskLevel.SAFE,
        "description": "Сканирует папку Загрузки и предлагает план раскладки файлов по категориям. Ничего не перемещает.",
    },
    "apply_tidy_downloads": {
        "risk": RiskLevel.CONFIRM,
        "description": "Выполняет утверждённый план разбора Загрузок: перемещает файлы в Корзину или категориальные папки, сохраняет манифест для отката.",
    },
    "undo_last_tidy": {
        "risk": RiskLevel.CONFIRM,
        "description": "Откатывает последнее разбора Загрузок по сохранённому манифесту.",
    },
}
