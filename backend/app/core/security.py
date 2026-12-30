import re
from pathlib import Path
from pydantic import BaseModel, ConfigDict, Field, ValidationError


class SearchFilesArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    query: str = Field(min_length=1, max_length=200)
    root: str = Field(default="", max_length=500)


class ReadFileArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    file_path: str = Field(min_length=1, max_length=500)


class SaveNoteArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(min_length=1, max_length=120)
    content: str = Field(min_length=1, max_length=20_000)
    notes_dir: str = Field(default="", max_length=500)


class TrashArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    target: str = Field(min_length=1, max_length=500)


class EmptyArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")


TOOL_ARG_SCHEMAS: dict[str, type[BaseModel]] = {
    "search_local_files": SearchFilesArgs,
    "read_local_file": ReadFileArgs,
    "analyze_storage": EmptyArgs,
    "save_voice_note": SaveNoteArgs,
    "move_to_trash": TrashArgs,
}


def tool_parameter_schema(tool_name: str) -> dict:
    """JSON schema for a tool's arguments, shared by every LLM provider adapter."""
    model = TOOL_ARG_SCHEMAS.get(tool_name)
    if model is None:
        return {"type": "object", "properties": {}, "additionalProperties": True}
    schema = model.model_json_schema()
    schema.pop("title", None)
    return schema


def validate_tool_arguments(tool_name: str, raw_args: dict) -> tuple[bool, dict | str]:
    schema = TOOL_ARG_SCHEMAS.get(tool_name)
    if not schema:
        return False, f"No validation schema for tool '{tool_name}'."
    try:
        parsed = schema.model_validate(raw_args)
        return True, parsed.model_dump()
    except ValidationError as exc:
        return False, f"Invalid tool arguments: {exc.errors()}"


def is_safe_path(target: Path, allowed_roots: list[Path]) -> bool:
    """Block path traversal, null bytes, and symlinks escaping allowed_roots."""
    raw_str = str(target)
    if "\x00" in raw_str:
        return False
    expanded = target.expanduser()
    if expanded.is_symlink():
        resolved_link = expanded.resolve()
        if not any(resolved_link.is_relative_to(r.expanduser().resolve()) for r in allowed_roots):
            return False
    resolved = expanded.resolve()
    return any(resolved.is_relative_to(r.expanduser().resolve()) for r in allowed_roots)


def wrap_untrusted_data(source: str, content: str) -> str:
    """Neutralize prompt-injection delimiter tags inside untrusted file/tool data."""
    sanitized = re.sub(r"</?untrusted_data[^>]*>", "[filtered_tag]", content, flags=re.IGNORECASE)
    return f'<untrusted_data source="{source}">\n{sanitized}\n</untrusted_data>'
