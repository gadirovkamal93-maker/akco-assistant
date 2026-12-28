from enum import Enum
from pydantic import BaseModel


class Honorific(str, Enum):
    MISTER = "Mister"
    MISSIS = "Missis"


class PersonalityId(str, Enum):
    CALM_MENTOR = "calm_mentor"        # Спокойный наставник (v0.1 default)
    CONCISE_PARTNER = "concise_partner"  # Краткий напарник
    LIVELY_FRIEND = "lively_friend"    # Живой друг


class VoiceArchetypeId(str, Enum):
    ARISTOCRAT = "aristocrat"   # В духе J.A.R.V.I.S.: ровный, интеллигентный, выверенный
    RESONANT = "resonant"       # В духе Ultron: глубокий, спокойный, весомый баритон
    CRISP_WARM = "crisp_warm"   # В духе Karen: тёплый, чёткий, дружелюбный


class VoicePreset(BaseModel):
    id: VoiceArchetypeId
    label: str
    description: str
    macos_voice_en: str
    macos_voice_ru: str
    speech_rate: int = 185  # words per minute for macOS `say`


class PersonalityPreset(BaseModel):
    id: PersonalityId
    label: str
    style_instruction: str
    eye_speed: float
    blink_interval_sec: float


VOICE_PRESETS: dict[VoiceArchetypeId, VoicePreset] = {
    VoiceArchetypeId.ARISTOCRAT: VoicePreset(
        id=VoiceArchetypeId.ARISTOCRAT,
        label="Интеллигентный (стиль J.A.R.V.I.S.)",
        description="Спокойная, выверенная, вежливая подача.",
        macos_voice_en="Daniel",
        macos_voice_ru="Yuri",
        speech_rate=185,
    ),
    VoiceArchetypeId.RESONANT: VoicePreset(
        id=VoiceArchetypeId.RESONANT,
        label="Глубокий баритон (стиль Ultron)",
        description="Размеренный, низкий, уверенный тембр.",
        macos_voice_en="Alex",
        macos_voice_ru="Yuri",
        speech_rate=168,
    ),
    VoiceArchetypeId.CRISP_WARM: VoicePreset(
        id=VoiceArchetypeId.CRISP_WARM,
        label="Чёткий и тёплый (стиль Karen)",
        description="Ясный, живой и внимательный женский тембр.",
        macos_voice_en="Samantha",
        macos_voice_ru="Milena",
        speech_rate=192,
    ),
}

PERSONALITY_PRESETS: dict[PersonalityId, PersonalityPreset] = {
    PersonalityId.CALM_MENTOR: PersonalityPreset(
        id=PersonalityId.CALM_MENTOR,
        label="Спокойный наставник",
        style_instruction=(
            "Speak calmly, clearly, and step-by-step. Explain what you are doing on screen "
            "before and after every action without rushing."
        ),
        eye_speed=0.6,
        blink_interval_sec=4.5,
    ),
    PersonalityId.CONCISE_PARTNER: PersonalityPreset(
        id=PersonalityId.CONCISE_PARTNER,
        label="Краткий напарник",
        style_instruction="Reply in 1-2 crisp sentences, strictly to the point.",
        eye_speed=1.0,
        blink_interval_sec=3.8,
    ),
    PersonalityId.LIVELY_FRIEND: PersonalityPreset(
        id=PersonalityId.LIVELY_FRIEND,
        label="Живой друг",
        style_instruction="Be warm, lightly witty, yet focused on helping the user get work done.",
        eye_speed=1.35,
        blink_interval_sec=2.6,
    ),
}


class UserProfile(BaseModel):
    name: str = "Kamal"
    honorific: Honorific = Honorific.MISTER
    language: str = "ru"
    personality: PersonalityId = PersonalityId.CALM_MENTOR
    voice: VoiceArchetypeId = VoiceArchetypeId.ARISTOCRAT


def build_system_prompt(profile: UserProfile) -> str:
    address = f"{profile.honorific.value} {profile.name}".strip()
    personality = PERSONALITY_PRESETS[profile.personality]
    return (
        f"You are AKCO, the user's personal macOS AI assistant. "
        f"Always address the user respectfully as '{address}'. "
        f"Respond in '{profile.language}' unless the user switches language. "
        f"Personality style: {personality.style_instruction} "
        f"Never fabricate file contents or action results. "
        f"For sensitive actions (creating/moving/trashing files or changing settings), "
        f"always ask for explicit permission first and narrate what happened afterward."
    )
