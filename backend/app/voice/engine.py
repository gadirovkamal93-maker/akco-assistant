from enum import Enum
import subprocess
import sys
from app.core.persona import VOICE_PRESETS, VoiceArchetypeId


class VoiceEmotion(str, Enum):
    CALM = "calm"
    JOY = "joy"
    TENSION = "tension"
    FATIGUE = "fatigue"


class TTSEngineKind(str, Enum):
    MACOS_SYSTEM = "macos_system"    # v0.1 free offline
    CHATTERBOX = "chatterbox"        # v0.2 open-source local
    EMOVOICE = "emovoice"            # v0.2 open-source emotional
    ELEVENLABS = "elevenlabs"        # commercial benchmark
    CARTESIA_SONIC = "cartesia_sonic"  # commercial low-latency


def emotion_for_state(entity_state: str) -> VoiceEmotion:
    if entity_state == "response":
        return VoiceEmotion.JOY
    if entity_state == "error":
        return VoiceEmotion.TENSION
    if entity_state == "deep_sleep":
        return VoiceEmotion.FATIGUE
    return VoiceEmotion.CALM


def speak_macos(text: str, voice_id: VoiceArchetypeId, language: str = "ru") -> bool:
    """Speak text using native macOS `say` on Darwin (no-op on non-macOS)."""
    if sys.platform != "darwin" or not text.strip():
        return False
    preset = VOICE_PRESETS[voice_id]
    voice_name = preset.macos_voice_ru if language.startswith("ru") else preset.macos_voice_en
    subprocess.Popen(
        ["say", "-v", voice_name, "-r", str(preset.speech_rate), text],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return True
