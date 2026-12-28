from pathlib import Path


def search_local_files(query: str, root: Path) -> list[str]:
    """SAFE: Search local files by filename under the given directory."""
    if not root.exists():
        return []
    q = query.lower()
    return [str(p) for p in root.rglob("*") if q in p.name.lower()][:50]


def save_voice_note(title: str, content: str, notes_dir: Path) -> Path:
    """CONFIRM: Save a voice-dictated Markdown note locally."""
    notes_dir.mkdir(parents=True, exist_ok=True)
    safe_name = "".join(c if c.isalnum() or c in ("-", "_") else "_" for c in title).strip("_") or "note"
    target = notes_dir / f"{safe_name}.md"
    target.write_text(f"# {title}\n\n{content}\n", encoding="utf-8")
    return target


def analyze_macos_storage() -> dict:
    """SAFE: Placeholder for macOS disk/cache inspection before proposing optimizations."""
    return {
        "platform": "darwin",
        "status": "stub",
        "message": "Ready to inspect caches and temporary files on macOS with user permission.",
    }
