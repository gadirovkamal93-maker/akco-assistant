from pydantic import BaseModel
from app.core.permissions import RiskLevel


class AgentSkill(BaseModel):
    id: str
    name: str
    role: str
    description: str
    tools: list[str]
    risk_level: RiskLevel
    enabled: bool = True


DEFAULT_SKILLS: list[AgentSkill] = [
    AgentSkill(
        id="workspace_setup",
        name="Workspace Setup",
        role="Project Architect",
        description="Подготовка структуры папок, README и базовых файлов для нового проекта.",
        tools=["search_local_files", "save_voice_note"],
        risk_level=RiskLevel.CONFIRM,
    ),
    AgentSkill(
        id="voice_notes",
        name="Voice Notes",
        role="Personal Scribe",
        description="Преобразование голосовой диктовки владельца в структурированные Markdown-заметки.",
        tools=["save_voice_note"],
        risk_level=RiskLevel.CONFIRM,
    ),
    AgentSkill(
        id="local_search",
        name="Local Search",
        role="Knowledge Retriever",
        description="Безопасный поиск по локальным документам и проектам в разрешённых папках.",
        tools=["search_local_files", "read_local_file"],
        risk_level=RiskLevel.SAFE,
    ),
    AgentSkill(
        id="system_optimizer",
        name="System Optimizer",
        role="System Caretaker",
        description="Анализ занятого места на диске и безопасное перемещение мусора в системную корзину (Windows Recycle Bin / macOS Trash).",
        tools=["analyze_storage", "move_to_trash"],
        risk_level=RiskLevel.CONFIRM,
    ),
    AgentSkill(
        id="screen_narrator",
        name="Screen Narrator",
        role="Live Companion",
        description="Пошаговое объяснение происходящего на экране и статуса выполнения задач.",
        tools=[],
        risk_level=RiskLevel.SAFE,
    ),
    AgentSkill(
        id="web_knowledge",
        name="Web Knowledge & Weather",
        role="Information Researcher",
        description="Получение актуальной погоды и энциклопедических справок (люди, персонажи, факты).",
        tools=["get_weather", "search_knowledge"],
        risk_level=RiskLevel.SAFE,
    ),
    AgentSkill(
        id="desktop_control",
        name="Desktop & Window Hands",
        role="UI Operator",
        description="Открытие разрешённых приложений и ссылок, клики и ввод текста на экране через Confirm Gate.",
        tools=["open_url", "open_app", "gui_click", "gui_type"],
        risk_level=RiskLevel.CONFIRM,
    ),
    AgentSkill(
        id="clipboard_whisper",
        name="Clipboard Whisper",
        role="Context Assistant",
        description="Чтение буфера обмена строго по запросу, маскировка секретов, классификация (ошибка/код/ссылка/текст) и 1 быстрая подсказка.",
        tools=["inspect_clipboard"],
        risk_level=RiskLevel.SAFE,
    ),
]
