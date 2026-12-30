/**
 * Optional voice output through the browser's Web Speech API.
 * Falls back silently when the browser has no TTS voice for the requested language.
 */

interface VoiceLike {
  lang: string;
  name: string;
}

export class SpeechSpeaker {
  private enabled = false;
  private pitch = 1;
  private rate = 1;
  private lang = 'ru-RU';

  get supported(): boolean {
    return (
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      typeof window.SpeechSynthesisUtterance !== 'undefined'
    );
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(value: boolean): void {
    this.enabled = value;
    if (!value) this.stop();
  }

  setVoiceHint(preset?: { pitch?: number; speech_rate?: number }): void {
    if (preset && typeof preset.pitch === 'number' && Number.isFinite(preset.pitch)) {
      this.pitch = Math.min(2, Math.max(0.5, preset.pitch));
    }
    if (preset && typeof preset.speech_rate === 'number' && Number.isFinite(preset.speech_rate)) {
      // macOS `say` words per minute (default preset = 185 wpm) -> Web Speech rate.
      this.rate = Math.min(1.3, Math.max(0.75, preset.speech_rate / 185));
    }
  }

  voicesForLanguage(lang = this.lang): VoiceLike[] {
    if (!this.supported) return [];
    const prefix = lang.slice(0, 2).toLowerCase();
    return window.speechSynthesis
      .getVoices()
      .filter((voice) => voice.lang.toLowerCase().startsWith(prefix))
      .map((voice) => ({ lang: voice.lang, name: voice.name }));
  }

  hasVoiceForLanguage(lang = this.lang): boolean {
    return this.voicesForLanguage(lang).length > 0;
  }

  speak(text: string): boolean {
    if (!this.enabled || !this.supported) return false;
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean) return false;
    try {
      const voices = window.speechSynthesis.getVoices();
      const prefix = this.lang.slice(0, 2).toLowerCase();
      const voice =
        voices.find((v) => v.lang.toLowerCase() === this.lang.toLowerCase()) ??
        voices.find((v) => v.lang.toLowerCase().startsWith(prefix));
      // No matching voice: stay silent instead of reading Russian with an English voice.
      if (!voice) return false;

      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(clean.slice(0, 1200));
      utterance.lang = voice.lang || this.lang;
      utterance.voice = voice;
      utterance.pitch = this.pitch;
      utterance.rate = this.rate;
      window.speechSynthesis.speak(utterance);
      return true;
    } catch {
      return false;
    }
  }

  stop(): void {
    if (!this.supported) return;
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Nothing to cancel.
    }
  }
}
