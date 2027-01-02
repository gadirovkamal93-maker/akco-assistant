import subprocess
import sys
import tempfile
import uuid
from enum import Enum
from pathlib import Path

from app.core.persona import VOICE_PRESETS, VoiceArchetypeId


class VoiceEmotion(str, Enum):
    CALM = "calm"
    JOY = "joy"
    TENSION = "tension"
    FATIGUE = "fatigue"


class TTSEngineKind(str, Enum):
    MACOS_SYSTEM = "macos_system"    # v0.1 macOS: free offline `say`
    WINDOWS_SAPI = "windows_sapi"    # v0.1 Windows: built-in System.Speech (SAPI)
    EDGE_NEURAL = "edge_neural"      # free Microsoft Neural RU voices (DmitryNeural / SvetlanaNeural)
    SILERO_RU = "silero_ru"          # offline Russian neural TTS (aidar, eugene, baya, kseniya, xenia)
    CHATTERBOX = "chatterbox"        # v0.2 open-source local
    EMOVOICE = "emovoice"            # v0.2 open-source emotional
    ELEVENLABS = "elevenlabs"        # commercial benchmark
    CARTESIA_SONIC = "cartesia_sonic"  # commercial low-latency


def emotion_for_state(entity_state: str) -> VoiceEmotion:
    if entity_state == "response":
        return VoiceEmotion.JOY
    if entity_state == "error":
        return VoiceEmotion.TENSION
    if entity_state in ("deep_sleep", "sleep"):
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


def synthesize_edge_ru(text: str, voice_id: VoiceArchetypeId, out_mp3: str | Path) -> bool:
    """Optional cross-platform neural Russian TTS via `edge-tts` CLI/package (no Windows RU pack needed)."""
    if not text.strip():
        return False
    preset = VOICE_PRESETS[voice_id]
    target = Path(out_mp3)
    target.parent.mkdir(parents=True, exist_ok=True)
    try:
        proc = subprocess.run(
            [
                sys.executable, "-m", "edge_tts",
                "--voice", preset.edge_voice_ru,
                "--rate", preset.edge_rate,
                "--pitch", preset.edge_pitch,
                "--text", text,
                "--write-media", str(target),
            ],
            capture_output=True,
            timeout=30,
        )
        return proc.returncode == 0 and target.exists() and target.stat().st_size > 500
    except (OSError, subprocess.SubprocessError):
        return False


# Windows System.Speech (SAPI) script. Text is passed through a UTF-8 file so
# Cyrillic and other non-ASCII text survives PowerShell 5.1 quoting rules.
_SAPI_SCRIPT = r"""param(
    [Parameter(Mandatory=$true)][string]$TextFile,
    [string]$WavFile = '',
    [string]$Culture = 'en-US',
    [string]$PreferredVoice = '',
    [int]$Rate = 0
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
    $voices = @($synth.GetInstalledVoices() | ForEach-Object { $_.VoiceInfo })
    $pick = $null
    if ($PreferredVoice) {
        $pick = $voices | Where-Object { $_.Culture.Name -like ($Culture.Split('-')[0] + '-*') -and $_.Name -like ('*' + $PreferredVoice + '*') } | Select-Object -First 1
    }
    if (-not $pick) {
        $pick = $voices | Where-Object { $_.Culture.Name -eq $Culture } | Select-Object -First 1
    }
    if (-not $pick) {
        $prefix = $Culture.Split('-')[0] + '-'
        $pick = $voices | Where-Object { $_.Culture.Name -like ($prefix + '*') } | Select-Object -First 1
    }
    # No installed voice for the requested language: stay silent instead of
    # reading the text with a foreign voice (which produces empty output anyway).
    if (-not $pick) { exit 2 }
    $synth.SelectVoice($pick.Name)
    $synth.Rate = [Math]::Max(-10, [Math]::Min(10, $Rate))
    $synth.Volume = 100
    $text = [IO.File]::ReadAllText($TextFile, [Text.Encoding]::UTF8)
    if ($WavFile) {
        $synth.SetOutputToWaveFile($WavFile)
        $synth.Speak($text)
        $synth.SetOutputToNull()
    } else {
        $synth.Speak($text)
    }
} finally {
    $synth.Dispose()
    Remove-Item -LiteralPath $TextFile -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue
}
"""

_CREATE_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0
_INSTALLED_VOICES: list[str] | None = None


def windows_installed_voices() -> list[str]:
    """Return cultures of the SAPI voices installed on this Windows PC, e.g. ['en-GB', 'de-DE', 'en-US']."""
    global _INSTALLED_VOICES
    if sys.platform != "win32":
        return []
    if _INSTALLED_VOICES is not None:
        return _INSTALLED_VOICES
    ps = (
        "Add-Type -AssemblyName System.Speech; "
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
        "$s.GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Culture.Name }; "
        "$s.Dispose()"
    )
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps],
            capture_output=True,
            text=True,
            timeout=30,
            creationflags=_CREATE_NO_WINDOW,
        )
        _INSTALLED_VOICES = [line.strip() for line in proc.stdout.splitlines() if line.strip()]
    except (OSError, subprocess.SubprocessError):
        _INSTALLED_VOICES = []
    return _INSTALLED_VOICES


def windows_has_voice_for(language: str) -> bool:
    prefix = "ru" if language.lower().startswith("ru") else "en"
    return any(culture.lower().startswith(prefix) for culture in windows_installed_voices())


def _sapi_rate(speech_rate_wpm: int) -> int:
    """Map words-per-minute (macOS `say`) to the SAPI range -10..10 (0 = normal)."""
    return max(-10, min(10, round((speech_rate_wpm - 185) / 10)))


def speak_windows(
    text: str,
    voice_id: VoiceArchetypeId,
    language: str = "ru",
    wav_path: str | Path | None = None,
) -> bool:
    """Speak text with the built-in Windows SAPI voice (System.Speech).

    * Picks an installed voice matching ``language`` (ru-RU / en-US / ...); if no
      voice for that language is installed, the Windows default voice is used.
    * ``wav_path``: synthesize to a WAV file instead of playing on the speakers
      (synchronous, handy for tests and for streaming to the UI later).
    Returns False on non-Windows systems or for empty text.
    """
    if sys.platform != "win32" or not text.strip():
        return False

    preset = VOICE_PRESETS[voice_id]
    culture = "ru-RU" if language.lower().startswith("ru") else "en-US"
    if not windows_has_voice_for(language):
        return False  # no SAPI voice for this language is installed on this PC
    rate = _sapi_rate(preset.speech_rate)

    preferred_voice = preset.windows_voice_ru if language.lower().startswith("ru") else ""

    if wav_path is not None:
        with tempfile.TemporaryDirectory(prefix="akco_tts_") as tmp:
            tmp_dir = Path(tmp)
            text_file = tmp_dir / "text.txt"
            script_file = tmp_dir / "speak.ps1"
            target = Path(wav_path)
            target.parent.mkdir(parents=True, exist_ok=True)
            try:
                text_file.write_text(text, encoding="utf-8")
                script_file.write_text(_SAPI_SCRIPT, encoding="utf-8-sig")
                proc = subprocess.run(
                    [
                        "powershell", "-NoProfile", "-NonInteractive",
                        "-ExecutionPolicy", "Bypass", "-File", str(script_file),
                        "-TextFile", str(text_file), "-WavFile", str(target),
                        "-Culture", culture, "-PreferredVoice", preferred_voice, "-Rate", str(rate),
                    ],
                    capture_output=True,
                    timeout=90,
                    creationflags=_CREATE_NO_WINDOW,
                )
            except (OSError, subprocess.SubprocessError):
                return False
            return proc.returncode == 0 and target.exists() and target.stat().st_size > 1000

    # Play asynchronously on the default audio device.
    work_dir = Path(tempfile.gettempdir()) / "akco_tts"
    work_dir.mkdir(parents=True, exist_ok=True)
    token = uuid.uuid4().hex
    text_file = work_dir / f"{token}.txt"
    script_file = work_dir / f"{token}.ps1"
    try:
        text_file.write_text(text, encoding="utf-8")
        script_file.write_text(_SAPI_SCRIPT, encoding="utf-8-sig")
        subprocess.Popen(
            [
                "powershell", "-NoProfile", "-NonInteractive",
                "-ExecutionPolicy", "Bypass", "-File", str(script_file),
                "-TextFile", str(text_file), "-Culture", culture,
                "-PreferredVoice", preferred_voice, "-Rate", str(rate),
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=_CREATE_NO_WINDOW,
        )
    except OSError:
        return False
    return True


def speak(
    text: str,
    voice_id: VoiceArchetypeId = VoiceArchetypeId.ARISTOCRAT,
    language: str = "ru",
    wav_path: str | Path | None = None,
) -> bool:
    """Speak text with the platform's built-in TTS engine (macOS `say` / Windows SAPI)."""
    if sys.platform == "darwin":
        return speak_macos(text, voice_id, language)
    if sys.platform == "win32":
        return speak_windows(text, voice_id, language, wav_path=wav_path)
    return False
