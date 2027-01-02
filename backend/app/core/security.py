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


class EditFileArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    file_path: str = Field(min_length=1, max_length=500)
    old_text: str = Field(min_length=1, max_length=20_000)
    new_text: str = Field(min_length=0, max_length=20_000)
    replace_all: bool = False


class EmptyArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")


class WeatherArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    city: str = Field(min_length=1, max_length=120)


class KnowledgeArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    query: str = Field(min_length=1, max_length=200)
    lang: str = Field(default="ru", max_length=10)


class OpenUrlArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    url: str = Field(min_length=8, max_length=1000)


class OpenAppArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    app_name: str = Field(min_length=1, max_length=60)


class GuiClickArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    x: int = Field(ge=0, le=10000)
    y: int = Field(ge=0, le=10000)


class GuiTypeArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=1, max_length=500)


class PlanTidyArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ApplyTidyArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    plan: list = Field(default_factory=list)


class UndoTidyArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")


TOOL_ARG_SCHEMAS: dict[str, type[BaseModel]] = {
    "search_local_files": SearchFilesArgs,
    "read_local_file": ReadFileArgs,
    "analyze_storage": EmptyArgs,
    "save_voice_note": SaveNoteArgs,
    "move_to_trash": TrashArgs,
    "edit_text_file": EditFileArgs,
    "get_weather": WeatherArgs,
    "search_knowledge": KnowledgeArgs,
    "open_url": OpenUrlArgs,
    "open_app": OpenAppArgs,
    "gui_click": GuiClickArgs,
    "gui_type": GuiTypeArgs,
    "plan_tidy_downloads": PlanTidyArgs,
    "apply_tidy_downloads": ApplyTidyArgs,
    "undo_last_tidy": UndoTidyArgs,
}


def _strip_titles(value):
    """Recursively drop pydantic's cosmetic `title` metadata for provider schemas.

    Keys inside `properties` / `$defs` are user/model names (a tool really has a
    field called `title`), so they are preserved while their schemas are cleaned.
    """
    if isinstance(value, dict):
        out: dict = {}
        for key, item in value.items():
            if key == "title":
                # Metadata key, unless we are inside a properties map (handled below).
                continue
            if key in ("properties", "$defs", "definitions") and isinstance(item, dict):
                out[key] = {name: _strip_titles(schema) for name, schema in item.items()}
            else:
                out[key] = _strip_titles(item)
        return out
    if isinstance(value, list):
        return [_strip_titles(item) for item in value]
    return value


def get_tool_json_schema(tool_name: str) -> dict:
    """Real JSON schema for a tool's arguments, shared by every LLM provider adapter."""
    model = TOOL_ARG_SCHEMAS.get(tool_name)
    if model is None:
        return {"type": "object", "properties": {}, "additionalProperties": True}
    return _strip_titles(model.model_json_schema())


def tool_parameter_schema(tool_name: str) -> dict:
    """Backward-compatible alias for get_tool_json_schema."""
    return get_tool_json_schema(tool_name)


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
