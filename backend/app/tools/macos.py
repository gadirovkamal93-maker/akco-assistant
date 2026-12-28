"""Backward-compatible import path.

The tools live in ``app.tools.system`` and are platform-aware
(Windows, macOS, Linux).
"""
from app.tools.system import (  # noqa: F401
    DEFAULT_ALLOWED_ROOTS,
    MAX_TOOL_OUTPUT_CHARS,
    TOOL_REGISTRY,
    analyze_macos_storage,
    analyze_storage,
    is_path_allowed,
    move_to_trash,
    read_local_file,
    save_voice_note,
    search_local_files,
)
