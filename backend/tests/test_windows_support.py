import sys
import tempfile
import unittest
from pathlib import Path

from app.core.persona import UserProfile, VoiceArchetypeId, build_system_prompt, platform_name
from app.core.security import TOOL_ARG_SCHEMAS, validate_tool_arguments
from app.tools.system import TOOL_REGISTRY, analyze_storage, move_to_trash
from app.voice.engine import VoiceEmotion, emotion_for_state, speak, speak_windows


class TestPlatformNeutralCore(unittest.TestCase):
    def test_tools_registry_is_platform_neutral(self):
        self.assertIn("analyze_storage", TOOL_REGISTRY)
        self.assertNotIn("analyze_macos_storage", TOOL_REGISTRY)
        self.assertIn("analyze_storage", TOOL_ARG_SCHEMAS)
        ok, parsed = validate_tool_arguments("analyze_storage", {})
        self.assertTrue(ok)
        self.assertEqual(parsed, {})

    def test_analyze_storage_reports_disk_usage(self):
        res = analyze_storage()
        self.assertTrue(res["ok"])
        self.assertEqual(res["platform"], sys.platform)
        self.assertGreater(res["total_gb"], 0)
        self.assertGreaterEqual(res["free_gb"], 0)
        self.assertLessEqual(res["used_gb"], res["total_gb"])

    def test_system_prompt_names_current_platform(self):
        prompt = build_system_prompt(UserProfile())
        self.assertIn(platform_name(), prompt)
        self.assertNotIn("personal macOS AI assistant", prompt)

    def test_emotion_and_empty_speech(self):
        self.assertEqual(emotion_for_state("sleep"), VoiceEmotion.FATIGUE)
        self.assertEqual(emotion_for_state("deep_sleep"), VoiceEmotion.FATIGUE)
        self.assertEqual(emotion_for_state("response"), VoiceEmotion.JOY)
        self.assertFalse(speak("   ", VoiceArchetypeId.ARISTOCRAT, "ru"))
        self.assertFalse(speak_windows("", VoiceArchetypeId.ARISTOCRAT, "ru"))


@unittest.skipUnless(sys.platform == "win32", "Windows-only checks")
class TestWindowsSupport(unittest.TestCase):
    def test_sapi_synthesizes_supported_language_to_wav(self):
        from app.voice.engine import windows_installed_voices

        if not any(v.lower().startswith("en") for v in windows_installed_voices()):
            self.skipTest("No English SAPI voice installed")
        with tempfile.TemporaryDirectory() as tmp:
            wav = Path(tmp) / "akco.wav"
            ok = speak_windows(
                "Hello, Mister Kamal. This is AKCO.",
                VoiceArchetypeId.ARISTOCRAT,
                language="en",
                wav_path=wav,
            )
            self.assertTrue(ok)
            self.assertTrue(wav.exists())
            self.assertGreater(wav.stat().st_size, 1000)
            self.assertEqual(wav.read_bytes()[:4], b"RIFF")

    def test_sapi_is_silent_when_language_voice_is_missing(self):
        from app.voice.engine import windows_installed_voices

        if any(v.lower().startswith("ru") for v in windows_installed_voices()):
            self.skipTest("Russian SAPI voice is installed")
        with tempfile.TemporaryDirectory() as tmp:
            wav = Path(tmp) / "ru.wav"
            ok = speak_windows(
                "Привет, это АКСО.",
                VoiceArchetypeId.ARISTOCRAT,
                language="ru",
                wav_path=wav,
            )
            self.assertFalse(ok)

    def test_move_to_trash_uses_windows_recycle_bin(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            victim = root / "akco-trash-test.txt"
            victim.write_text("test", encoding="utf-8")
            res = move_to_trash(victim, allowed_roots=[root])
            self.assertTrue(res["ok"], res)
            self.assertEqual(res["trashed_to"], "Recycle Bin")
            self.assertFalse(victim.exists())


if __name__ == "__main__":
    unittest.main()
