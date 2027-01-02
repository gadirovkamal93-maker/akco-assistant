import sys
from enum import Enum
from pydantic import BaseModel


class Honorific(str, Enum):
    MISTER = "Mister"
    MISSIS = "Missis"


class PersonalityId(str, Enum):
    CALM_MENTOR = "calm_mentor"          # Спокойный наставник (v0.1 default)
    CONCISE_PARTNER = "concise_partner"  # Краткий напарник
    LIVELY_FRIEND = "lively_friend"      # Живой друг


class VoiceArchetypeId(str, Enum):
    ARISTOCRAT = "aristocrat"   # Стиль J.A.R.V.I.S.: ровный, интеллигентный
    RESONANT = "resonant"       # Стиль Ultron: глубокий, весомый баритон
    CRISP_WARM = "crisp_warm"   # Стиль Karen: тёплый, чёткий женский тембр
    TARS = "tars"               # Стиль TARS: точный, уверенный, лёгкий сухой юмор
    FRIDAY = "friday"           # Стиль F.R.I.D.A.Y.: энергичный, собранный напарник
    SAMANTHA = "samantha"       # Стиль Samantha (Her): мягкий, живой человеческий тембр
    ORACLE = "oracle"           # Стиль Оракул / HAL: сверхровный аналитический голос


class VoicePreset(BaseModel):
    id: VoiceArchetypeId
    label: str
    description: str
    gender: str = "male"  # "male" | "female"
    macos_voice_en: str
    macos_voice_ru: str
    windows_voice_ru: str = "Microsoft Pavel"
    edge_voice_ru: str = "ru-RU-DmitryNeural"
    edge_rate: str = "+0%"
    edge_pitch: str = "+0Hz"
    silero_speaker_ru: str = "aidar"  # aidar | eugene | baya | kseniya | xenia
    speech_rate: int = 185  # words per minute for macOS `say`
    pitch: float = 1.0      # relative pitch for Web/neural TTS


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
        gender="male",
        macos_voice_en="Daniel",
        macos_voice_ru="Yuri",
        windows_voice_ru="Microsoft Pavel",
        edge_voice_ru="ru-RU-DmitryNeural",
        edge_rate="+0%",
        edge_pitch="-4Hz",
        silero_speaker_ru="aidar",
        speech_rate=185,
        pitch=0.95,
    ),
    VoiceArchetypeId.RESONANT: VoicePreset(
        id=VoiceArchetypeId.RESONANT,
        label="Глубокий баритон (стиль Ultron)",
        description="Размеренный, низкий, уверенный тембр.",
        gender="male",
        macos_voice_en="Alex",
        macos_voice_ru="Yuri",
        windows_voice_ru="Microsoft Pavel",
        edge_voice_ru="ru-RU-DmitryNeural",
        edge_rate="-10%",
        edge_pitch="-14Hz",
        silero_speaker_ru="eugene",
        speech_rate=166,
        pitch=0.78,
    ),
    VoiceArchetypeId.CRISP_WARM: VoicePreset(
        id=VoiceArchetypeId.CRISP_WARM,
        label="Чёткий и тёплый (стиль Karen)",
        description="Ясный, живой и внимательный женский тембр.",
        gender="female",
        macos_voice_en="Samantha",
        macos_voice_ru="Milena",
        windows_voice_ru="Microsoft Irina",
        edge_voice_ru="ru-RU-SvetlanaNeural",
        edge_rate="+4%",
        edge_pitch="+4Hz",
        silero_speaker_ru="kseniya",
        speech_rate=192,
        pitch=1.08,
    ),
    VoiceArchetypeId.TARS: VoicePreset(
        id=VoiceArchetypeId.TARS,
        label="Тактик с юмором (стиль TARS)",
        description="Чёткий, собранный, с лёгкой долей сухого юмора.",
        gender="male",
        macos_voice_en="Tom",
        macos_voice_ru="Yuri",
        windows_voice_ru="Microsoft Pavel",
        edge_voice_ru="ru-RU-DmitryNeural",
        edge_rate="+6%",
        edge_pitch="-6Hz",
        silero_speaker_ru="aidar",
        speech_rate=195,
        pitch=0.9,
    ),
    VoiceArchetypeId.FRIDAY: VoicePreset(
        id=VoiceArchetypeId.FRIDAY,
        label="Энергичный напарник (стиль F.R.I.D.A.Y.)",
        description="Быстрый, рабочий, сфокусированный на задаче тембр.",
        gender="female",
        macos_voice_en="Moira",
        macos_voice_ru="Milena",
        windows_voice_ru="Microsoft Irina",
        edge_voice_ru="ru-RU-SvetlanaNeural",
        edge_rate="+9%",
        edge_pitch="+2Hz",
        silero_speaker_ru="baya",
        speech_rate=202,
        pitch=1.05,
    ),
    VoiceArchetypeId.SAMANTHA: VoicePreset(
        id=VoiceArchetypeId.SAMANTHA,
        label="Живой компаньон (стиль Samantha)",
        description="Максимально мягкий, естественный и тёплый голос.",
        gender="female",
        macos_voice_en="Ava",
        macos_voice_ru="Katya",
        windows_voice_ru="Microsoft Irina",
        edge_voice_ru="ru-RU-SvetlanaNeural",
        edge_rate="-2%",
        edge_pitch="+6Hz",
        silero_speaker_ru="xenia",
        speech_rate=182,
        pitch=1.1,
    ),
    VoiceArchetypeId.ORACLE: VoicePreset(
        id=VoiceArchetypeId.ORACLE,
        label="Спокойный оракул (стиль HAL)",
        description="Сверхровный, гипнотически спокойный аналитический тон.",
        gender="male",
        macos_voice_en="Fred",
        macos_voice_ru="Yuri",
        windows_voice_ru="Microsoft Pavel",
        edge_voice_ru="ru-RU-DmitryNeural",
        edge_rate="-12%",
        edge_pitch="-8Hz",
        silero_speaker_ru="eugene",
        speech_rate=162,
        pitch=0.85,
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


def platform_name() -> str:
    if sys.platform == "win32":
        return "Windows"
    if sys.platform == "darwin":
        return "macOS"
    return "Linux"


def build_system_prompt(profile: UserProfile) -> str:
    address = f"{profile.honorific.value} {profile.name}".strip()
    personality = PERSONALITY_PRESETS[profile.personality]
    return (
        f"You are AKCO, the user's personal AI assistant on {platform_name()}. "
        f"Always address the user respectfully as '{address}'. "
        f"Respond in '{profile.language}' unless the user switches language. "
        f"Personality style: {personality.style_instruction} "
        f"Never fabricate file contents or action results. "
        f"For sensitive actions (creating/moving/trashing files or changing settings), "
        f"always ask for explicit permission first and narrate what happened afterward."
    )
