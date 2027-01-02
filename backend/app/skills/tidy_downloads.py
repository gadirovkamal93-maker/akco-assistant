"""Smart Tidy — разбор папки «Загрузки» с планом и откатом.

- plan_tidy_downloads (SAFE): сканирует ~/Downloads, предлагает план раскладки.
  Ничего не перемещает.
- apply_tidy_downloads (CONFIRM): выполняет утверждённый план, перемещает
  файлы в Корзину или в категориальные папки, сохраняет манифест для отката.
- undo_last_tidy (CONFIRM): откатывает последнее перемещение по манифесту.
"""

import json
import shutil
import time
from datetime import datetime, timezone
from pathlib import Path

from app.core.security import is_safe_path, wrap_untrusted_data
from app.tools.system import move_to_trash, DEFAULT_ALLOWED_ROOTS

UNDO_DIR = Path.home() / ".akco" / "undo"
UNDO_DIR.mkdir(parents=True, exist_ok=True)

DOWNLOAD_CATEGORIES: dict[str, list[str]] = {
    "Документы": [".pdf", ".doc", ".docx", ".txt", ".rtf", ".odt", ".xls", ".xlsx", ".ppt", ".pptx"],
    "Изображения": [".jpg", ".jpeg", ".png", ".gif", ".bmp", ".svg", ".webp", ".ico"],
    "Архивы": [".zip", ".rar", ".7z", ".tar", ".gz", ".bz2"],
    "Медиа": [".mp4", ".mov", ".avi", ".mkv", ".mp3", ".wav", ".flac", ".ogg"],
    "Инсталляторы": [".exe", ".msi", ".dmg", ".pkg"],
}

TRASHABLE_EXTENSIONS = set(DOWNLOAD_CATEGORIES["Инсталляторы"])


def _downloads_dir() -> Path:
    return Path.home() / "Downloads"


def _category_for_file(file_path: Path) -> str:
    ext = file_path.suffix.lower()
    for category, extensions in DOWNLOAD_CATEGORIES.items():
        if ext in extensions:
            return category
    return "Прочее"


def plan_tidy_downloads(allowed_roots: list[Path] | None = None) -> dict:
    """SAFE: сканирует ~/Downloads и предлагает план раскладки по категориям.

    Ничего не перемещает. Возвращает список файлов с категориями и флагом trash
    для инсталляторов (.exe/.msi/.dmg).
    """
    roots = allowed_roots if allowed_roots is not None else DEFAULT_ALLOWED_ROOTS
    downloads = _downloads_dir()

    if not is_safe_path(downloads, roots):
        return {"ok": False, "error": f"Access denied outside allowed directories: {downloads}"}
    if not downloads.exists() or not downloads.is_dir():
        return {
            "ok": True,
            "files": [],
            "plan": [],
            "summary": wrap_untrusted_data(
                "plan_tidy_downloads", "Папка Загрузки не найдена или пуста."
            ),
        }

    files: list[dict] = []
    for item in downloads.iterdir():
        if item.is_symlink() or not item.is_file():
            continue
        if not is_safe_path(item, roots):
            continue
        category = _category_for_file(item)
        is_trashable = item.suffix.lower() in TRASHABLE_EXTENSIONS
        files.append(
            {
                "name": item.name,
                "path": str(item),
                "size": item.stat().st_size,
                "category": category,
                "trash": is_trashable,
            }
        )

    # Sort: trashable first, then by category, then by name
    files.sort(key=lambda f: (not f["trash"], f["category"], f["name"]))

    plan: list[dict] = []
    for f in files:
        action = "move_to_trash" if f["trash"] else f"move_to_category_{f['category']}"
        plan.append(
            {
                "file": f["name"],
                "path": f["path"],
                "action": action,
                "category": f["category"],
                "size": f["size"],
            }
        )

    trashable_count = sum(1 for f in files if f["trash"])
    total_size = sum(f["size"] for f in files)

    summary = (
        f"Найдено {len(files)} файлов в Загрузках. "
        f"{trashable_count} инсталляторов (.exe/.msi/.dmg) предложено в Корзину. "
        f"Общий размер: {total_size / 1024 / 1024:.1f} МБ."
    )

    return {
        "ok": True,
        "files": files,
        "plan": plan,
        "summary": wrap_untrusted_data("plan_tidy_downloads", summary),
    }


def apply_tidy_downloads(
    plan: list[dict], allowed_roots: list[Path] | None = None
) -> dict:
    """CONFIRM: выполняет утверждённый план.

    Перемещает файлы в Корзину (инсталляторы) или в категориальные папки
    внутри Загрузок. Не перезаписывает существующие файлы (добавляет суффикс).
    Сохраняет локальный JSON-манифест перемещений в ~/.akco/undo/ для отката.
    """
    roots = allowed_roots if allowed_roots is not None else DEFAULT_ALLOWED_ROOTS
    downloads = _downloads_dir()

    if not is_safe_path(downloads, roots):
        return {"ok": False, "error": f"Access denied outside allowed directories: {downloads}"}

    moved: list[dict] = []
    errors: list[dict] = []

    for step in plan:
        file_path = Path(step["path"])
        action = step["action"]
        category = step.get("category", "Прочее")

        if not file_path.exists():
            errors.append({"file": step.get("file", "unknown"), "error": "File not found"})
            continue

        if not is_safe_path(file_path, roots):
            errors.append({"file": step.get("file", "unknown"), "error": "Access denied"})
            continue

        try:
            if action == "move_to_trash":
                result = move_to_trash(file_path, allowed_roots=roots)
                if result.get("ok"):
                    moved.append(
                        {
                            "file": file_path.name,
                            "original_path": str(file_path),
                            "action": "move_to_trash",
                            "category": category,
                            "trashed_to": result.get("trashed_to", "Recycle Bin"),
                            "timestamp": datetime.now(timezone.utc).isoformat(),
                        }
                    )
                else:
                    errors.append(
                        {
                            "file": file_path.name,
                            "error": result.get("error", "Unknown error"),
                        }
                    )
            else:
                # Move to category folder inside Downloads
                dest_dir = downloads / category
                dest_dir.mkdir(parents=True, exist_ok=True)
                dest = dest_dir / file_path.name
                # Avoid overwriting: add suffix if exists
                if dest.exists():
                    stem = file_path.stem
                    suffix = file_path.suffix
                    counter = 1
                    while dest.exists():
                        dest = dest_dir / f"{stem}_{counter}{suffix}"
                        counter += 1
                shutil.move(str(file_path), str(dest))
                moved.append(
                    {
                        "file": file_path.name,
                        "original_path": str(file_path),
                        "action": "move_to_category",
                        "category": category,
                        "new_path": str(dest),
                        "timestamp": datetime.now(timezone.utc).isoformat(),
                    }
                )
        except Exception as exc:  # noqa: BLE001
            errors.append({"file": file_path.name, "error": str(exc)})

    # Save manifest for undo
    if moved:
        manifest = {
            "created_at": datetime.now(timezone.utc).isoformat(),
            "moved": moved,
        }
        manifest_file = UNDO_DIR / f"tidy_{int(time.time())}.json"
        manifest_file.write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
        )

    return {
        "ok": True,
        "moved": moved,
        "errors": errors,
        "summary": wrap_untrusted_data(
            "apply_tidy_downloads",
            f"Перемещено {len(moved)} файлов, ошибок: {len(errors)}.",
        ),
    }


def undo_last_tidy(allowed_roots: list[Path] | None = None) -> dict:
    """CONFIRM: откатывает последнее перемещение по сохранённому манифесту.

    Файлы из категориальных папок возвращаются на исходные пути.
    Файлы из Корзины — восстановление из ОС не поддерживается программно,
    пользователю предлагается восстановить вручную.
    """
    roots = allowed_roots if allowed_roots is not None else DEFAULT_ALLOWED_ROOTS

    # Find the most recent manifest
    manifests = sorted(
        UNDO_DIR.glob("tidy_*.json"), key=lambda p: p.stat().st_mtime, reverse=True
    )
    if not manifests:
        return {"ok": False, "error": "Нет сохранённых манифестов для отката."}

    latest_manifest = manifests[0]
    try:
        data = json.loads(latest_manifest.read_text(encoding="utf-8"))
    except Exception as exc:
        return {"ok": False, "error": f"Не удалось прочитать манифест: {exc}"}

    moved = data.get("moved", [])
    restored: list[dict] = []
    errors: list[dict] = []

    for entry in moved:
        original_path = Path(entry["original_path"])
        action = entry.get("action", "")

        if action == "move_to_trash":
            errors.append(
                {
                    "file": entry["file"],
                    "error": "Файл был перемещён в Корзину ОС — восстановление только вручную.",
                }
            )
        elif action == "move_to_category":
            new_path = Path(entry.get("new_path", ""))
            if new_path.exists() and is_safe_path(new_path, roots):
                try:
                    dest = original_path
                    if dest.exists():
                        stem = original_path.stem
                        suffix = original_path.suffix
                        counter = 1
                        while dest.exists():
                            dest = original_path.parent / f"{stem}_{counter}{suffix}"
                            counter += 1
                    shutil.move(str(new_path), str(dest))
                    restored.append(
                        {
                            "file": entry["file"],
                            "original_path": str(dest),
                            "category": entry.get("category", "Прочее"),
                        }
                    )
                except Exception as exc:  # noqa: BLE001
                    errors.append({"file": entry["file"], "error": str(exc)})
            else:
                errors.append({"file": entry["file"], "error": "Категорийный файл не найден"})

    # Remove processed manifest
    try:
        latest_manifest.unlink()
    except Exception:  # noqa: BLE001
        pass

    return {
        "ok": True,
        "restored": restored,
        "errors": errors,
        "summary": wrap_untrusted_data(
            "undo_last_tidy",
            f"Восстановлено {len(restored)} файлов, ошибок: {len(errors)}.",
        ),
    }
