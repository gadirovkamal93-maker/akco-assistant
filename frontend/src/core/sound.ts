/**
 * Earcons — короткие неинтрузивные звуковые отклики для AKCO.
 * Web Audio API без внешних библиотек. Все звуки приглушены (volume ~0.10),
 * чтобы не утомлять при частом использовании.
 *
 * Поддерживается переключатель Mute / Subtle, сохраняемый в localStorage.
 */

export type EarconKind =
  | 'ptt-start'   // начало прослушивания (Push-to-Talk)
  | 'ptt-stop'    // окончание прослушивания
  | 'permission'  // пришла permission_request (карточка Approve/Deny)
  | 'approve'     // пользователь нажал Разрешить
  | 'deny'        // пользователь нажал Отклонить
  | 'success'     // задача выполнена / реплей сохранён
  | 'error'       // ошибка ядра или сети
  | 'tap'         // тонкий клик по интерфейсу
  | 'select';     // выбор / переключение

const SOUND_STORAGE_KEY = 'akco.sound.v1';
const DEFAULT_VOLUME = 0.10;

interface SavedSound {
  muted?: boolean;
}

export class Earcons {
  private readonly ctx: AudioContext | null = null;
  private _muted = false;
  private volume = DEFAULT_VOLUME;
  private started = false;

  constructor() {
    const AudioContextCtor =
      typeof window !== 'undefined'
        ? (window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
        : undefined;
    if (AudioContextCtor) {
      this.ctx = new AudioContextCtor();
    }
    this.loadMute();
  }

  get isMuted(): boolean {
    return this._muted;
  }

  set muted(value: boolean) {
    this._muted = value;
    this.saveMute();
  }

  /** Resume the AudioContext on first user gesture (browsers block it otherwise). */
  private ensureStarted(): void {
    if (this.started || !this.ctx) return;
    this.ctx.resume().catch(() => {
      // Autoplay policy: will retry on next gesture.
    });
    this.started = true;
  }

  private loadMute(): void {
    try {
      const raw = window.localStorage.getItem(SOUND_STORAGE_KEY);
      if (raw) {
        const parsed: SavedSound = JSON.parse(raw);
        if (typeof parsed.muted === 'boolean') this._muted = parsed.muted;
      }
    } catch {
      // Storage unavailable: default to unmuted.
    }
  }

  private saveMute(): void {
    try {
      window.localStorage.setItem(SOUND_STORAGE_KEY, JSON.stringify({ muted: this._muted }));
    } catch {
      // Ignore: mute preference is session-only if storage is blocked.
    }
  }

  /**
   * Play a short tone. `when` is relative to currentTime (seconds) for scheduling.
   */
  private tone(
    freq: number,
    durationSec: number,
    type: OscillatorType = 'sine',
    detune: number = 0,
    when: number = 0,
  ): void {
    if (!this.ctx || this._muted) return;
    const start = this.ctx.currentTime + when;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    osc.detune.setValueAtTime(detune, start);
    gain.gain.setValueAtTime(this.volume, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + durationSec);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(start);
    osc.stop(start + durationSec);
  }

  /** Short click/click-like earcon. */
  private click(freq: number, durationSec: number, type: OscillatorType = 'square'): void {
    this.tone(freq, durationSec, type, 0, 0);
  }

  /** Ascending two-note chime. */
  private chime(low: number, high: number, durationSec: number): void {
    if (!this.ctx || this._muted) return;
    this.tone(low, durationSec, 'sine', 0, 0);
    this.tone(high, durationSec, 'sine', 0, durationSec * 0.6);
  }

  /** Descending two-note chime (deny / error-ish but softer). */
  private descendingChime(high: number, low: number, durationSec: number): void {
    if (!this.ctx || this._muted) return;
    this.tone(high, durationSec, 'sine', 0, 0);
    this.tone(low, durationSec, 'sine', 0, durationSec * 0.6);
  }

  /** Low error rumble + sharp click. */
  private errorBurst(): void {
    if (!this.ctx || this._muted) return;
    // Low rumble
    this.tone(110, 0.18, 'sawtooth', 0, 0);
    // Sharp click after
    this.tone(440, 0.04, 'square', 0, 0.10);
  }

  play(kind: EarconKind): void {
    this.ensureStarted();
    if (this._muted || !this.ctx) return;

    switch (kind) {
      case 'ptt-start':
        // Soft ascending click — listening begun.
        this.click(520, 0.05, 'sine');
        break;
      case 'ptt-stop':
        // Soft descending click — listening ended.
        this.click(380, 0.06, 'sine');
        break;
      case 'permission':
        // Gentle ascending chime — action awaiting your decision.
        this.chime(580, 870, 0.14);
        break;
      case 'approve':
        // Bright ascending chime — confirmed.
        this.chime(660, 990, 0.16);
        break;
      case 'deny':
        // Descending chime — declined, file untouched.
        this.descendingChime(880, 520, 0.16);
        break;
      case 'success':
        // Soft major triad-like confirmation.
        this.chime(740, 1110, 0.18);
        break;
      case 'error':
        this.errorBurst();
        break;
      case 'tap':
        // Very subtle UI click.
        this.click(900, 0.03, 'sine');
        break;
      case 'select':
        // Slightly richer selection click.
        this.click(700, 0.04, 'triangle');
        break;
    }
  }
}
