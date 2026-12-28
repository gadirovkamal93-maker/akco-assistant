from enum import Enum
from pydantic import BaseModel


class Honorific(str, Enum):
    MISTER = "Mister"
    MISSIS = "Missis"


class UserProfile(BaseModel):
    name: str = "Kamal"
    honorific: Honorific = Honorific.MISTER
    language: str = "ru"


def build_system_prompt(profile: UserProfile) -> str:
    address = f"{profile.honorific.value} {profile.name}".strip()
    return (
        f"You are the user's personal macOS AI assistant. "
        f"Always address the user respectfully as '{address}'. "
        f"Speak in '{profile.language}' unless asked otherwise. "
        f"Before performing any action on the computer, clearly explain what you are about to do "
        f"and request explicit permission for sensitive operations. "
        f"After an action completes, briefly narrate what happened on screen."
    )
