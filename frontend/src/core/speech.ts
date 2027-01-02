/**
 * Voice output through the browser's Web Speech API with Russian neural voice ranking.
 * Handles async `voiceschanged` loading and matches male/female AKCO voice archetypes
 * to the best available Russian voices (Edge Natural Dmitry/Svetlana, Google русский,
 * Windows Pavel/Irina, macOS Yuri/Milena/Katya).
 */

interface VoiceLike {
  lang: string;
  name: string;
}

export interface VoiceHintPreset {
  id?: string;
  gender?: string;
  pitch?: number;
  speech_rate?: number;
  macos_voice_ru?: string;
  windows_voice_ru?: string;
  edge_voice_ru?: string;
}

const MALE_RU_HINTS = ['dmitry', 'дмитрий', 'pavel', 'павел', 'yuri', 'юрий', 'maxim', 'максим', 'aleksandr', 'aidar', 'eugene', 'male'];
const FEMALE_RU_HINTS = ['svetlana', 'светлана', 'irina', 'ирина', 'milena', 'милена', 'katya', 'катя', 'dariya', 'tatiana', 'kseniya', 'female'];
const NEURAL_HINTS = ['natural', 'neural', 'online', 'google', 'enhanced', 'premium'];

function scoreRussianVoice(voice: SpeechSynthesisVoice, gender: 'male' | 'female', preferredNames: string[]): number {
  const name = voice.name.toLowerCase();
  const lang = voice.lang.toLowerCase();
  let score = 0;

  if (lang === 'ru-ru' || lang === 'ru_ru') score += 40;
  else if (lang.startsWith('ru')) score += 25;
  else return -1;

  if (NEURAL_HINTS.some((h) => name.includes(h))) score += 30;
  if (preferredNames.some((p) => p && name.includes(p.toLowerCase()))) score += 25;

  const targetHints = gender === 'female' ? FEMALE_RU_HINTS : MALE_RU_HINTS;
  const otherHints = gender === 'female' ? MALE_RU_HINTS : FEMALE_RU_HINTS;
  if (targetHints.some((h) => name.includes(h))) score += 22;
  if (otherHints.some((h) => name.includes(h))) score -= 12;

  return score;
}

export class SpeechSpeaker {
  private enabled = false;
  private pitch = 1;
  private rate = 1;
  private lang = 'ru-RU';
  private gender: 'male' | 'female' = 'male';
  private preferredNames: string[] = [];
  private cachedVoices: SpeechSynthesisVoice[] = [];

  constructor() {
    if (this.supported) {
      this.refreshVoices();
      window.speechSynthesis.addEventListener?.('voiceschanged', () => {
        this.refreshVoices();
      });
    }
  }

  private refreshVoices(): SpeechSynthesisVoice[] {
    if (!this.supported) return [];
    const list = window.speechSynthesis.getVoices();
    if (list.length > 0) this.cachedVoices = list;
    return this.cachedVoices;
  }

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

  setVoiceHint(preset?: VoiceHintPreset): void {
    if (!preset) return;
    if (typeof preset.pitch === 'number' && Number.isFinite(preset.pitch)) {
      this.pitch = Math.min(2, Math.max(0.5, preset.pitch));
    }
    if (typeof preset.speech_rate === 'number' && Number.isFinite(preset.speech_rate)) {
      this.rate = Math.min(1.3, Math.max(0.75, preset.speech_rate / 185));
    }
    if (preset.gender === 'female' || preset.gender === 'male') {
      this.gender = preset.gender;
    }
    this.preferredNames = [
      preset.windows_voice_ru ?? '',
      preset.macos_voice_ru ?? '',
      preset.edge_voice_ru ?? '',
    ].filter(Boolean);
  }

  voicesForLanguage(lang = this.lang): VoiceLike[] {
    if (!this.supported) return [];
    const prefix = lang.slice(0, 2).toLowerCase();
    return this.refreshVoices()
      .filter((voice) => voice.lang.toLowerCase().startsWith(prefix))
      .map((voice) => ({ lang: voice.lang, name: voice.name }));
  }

  hasVoiceForLanguage(lang = this.lang): boolean {
    return this.voicesForLanguage(lang).length > 0;
  }

  private pickBestVoice(): SpeechSynthesisVoice | null {
    const voices = this.refreshVoices();
    if (voices.length === 0) return null;

    if (this.lang.toLowerCase().startsWith('ru')) {
      let best: SpeechSynthesisVoice | null = null;
      let bestScore = -1;
      for (const v of voices) {
        const s = scoreRussianVoice(v, this.gender, this.preferredNames);
        if (s > bestScore) {
          bestScore = s;
          best = v;
        }
      }
      if (best) return best;
    }

    const prefix = this.lang.slice(0, 2).toLowerCase();
    return (
      voices.find((v) => v.lang.toLowerCase() === this.lang.toLowerCase()) ??
      voices.find((v) => v.lang.toLowerCase().startsWith(prefix)) ??
      null
    );
  }

  speak(text: string): boolean {
    if (!this.enabled || !this.supported) return false;
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean) return false;
    try {
      const voice = this.pickBestVoice();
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
