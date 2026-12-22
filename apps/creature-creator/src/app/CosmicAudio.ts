// UTF-8. Zero-dependency Procedural Web Audio Cosmic Soundscape for MonsterWorld Creature Creator.
// Lazy-initializes AudioContext strictly on user gesture (never triggers browser autoplay warnings).

interface Disposable {dispose(): void}

const STORAGE_KEY = 'mw_creator_audio_muted';

export type CosmicActionSoundKind = 'action' | 'dance' | 'pose' | 'emotion' | 'whistle';

export class CosmicAudioEngine implements Disposable {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private muted: boolean;
  private disposed = false;

  constructor() {
    this.muted = this.readStoredMute();
  }

  private readStoredMute(): boolean {
    try {
      return typeof localStorage !== 'undefined' && localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  get isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, muted ? '1' : '0');
      }
    } catch {
      // Ignore storage quota / privacy restrictions
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.24, this.ctx.currentTime, 0.02);
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    if (!this.muted) this.playSelect();
    return this.muted;
  }

  private ensureContext(): { ctx: AudioContext; out: GainNode } | null {
    if (this.disposed || this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      try {
        this.ctx = new Ctor();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = 0.24;
        this.masterGain.connect(this.ctx.destination);
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx && this.masterGain ? { ctx: this.ctx, out: this.masterGain } : null;
  }

  private tone(
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    type: OscillatorType,
    volume: number,
    delaySec = 0,
  ): void {
    const audio = this.ensureContext();
    if (!audio) return;
    const { ctx, out } = audio;
    const t0 = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(40, freqStart), t0);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t0 + durationSec);
    }
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), t0 + Math.min(0.018, durationSec * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + durationSec);
    osc.connect(gain);
    gain.connect(out);
    osc.start(t0);
    osc.stop(t0 + durationSec + 0.02);
  }

  /** Delicate crystalline glass chime for UI/part selection. */
  playSelect(): void {
    this.tone(880, 1174.66, 0.09, 'sine', 0.22);
    this.tone(1760, 1760, 0.07, 'triangle', 0.08, 0.015);
  }

  /** Warm crystalline snap + soft sub-bass thump for attaching parts. */
  playAttach(): void {
    this.tone(185, 92, 0.14, 'sine', 0.34);
    this.tone(523.25, 783.99, 0.16, 'triangle', 0.22, 0.01);
    this.tone(1046.5, 1318.5, 0.22, 'sine', 0.15, 0.045);
  }

  /** Soft descending shimmer for deleting a part. */
  playDelete(): void {
    this.tone(520, 220, 0.16, 'triangle', 0.2);
    this.tone(330, 165, 0.14, 'sine', 0.14, 0.03);
  }

  /** Airy sci-fi harmonic sweep when switching editor modes. */
  playModeSwitch(): void {
    this.tone(392, 587.33, 0.16, 'sine', 0.18);
    this.tone(784, 1174.66, 0.18, 'sine', 0.1, 0.04);
  }

  /** Shimmering pentatonic cosmic harp chord for completed SkinPaint / finish change. */
  playPaintChord(): void {
    const notes = [523.25, 659.25, 783.99, 987.77, 1174.66];
    for (let i = 0; i < notes.length; i++) {
      const f = notes[i]!;
      this.tone(f, f * 1.004, 0.34, i % 2 === 0 ? 'sine' : 'triangle', 0.15 - i * 0.015, i * 0.042);
    }
  }

  /** Signature sound for Test-Drive actions, dances, poses, emotions, and whistle. */
  playAction(kind: CosmicActionSoundKind): void {
    if (kind === 'whistle') {
      this.tone(740, 1480, 0.16, 'sine', 0.24);
      this.tone(1480, 1174.66, 0.22, 'sine', 0.18, 0.14);
      return;
    }
    if (kind === 'dance') {
      this.tone(587.33, 587.33, 0.12, 'triangle', 0.18);
      this.tone(783.99, 880, 0.16, 'sine', 0.16, 0.07);
      this.tone(1046.5, 1174.66, 0.22, 'sine', 0.14, 0.14);
      return;
    }
    if (kind === 'pose') {
      this.tone(440, 659.25, 0.24, 'triangle', 0.2);
      this.tone(880, 1318.5, 0.26, 'sine', 0.13, 0.05);
      return;
    }
    if (kind === 'emotion') {
      this.tone(659.25, 987.77, 0.18, 'sine', 0.18);
      return;
    }
    this.tone(493.88, 739.99, 0.18, 'triangle', 0.2);
  }

  /** Crisp optical shutter click + celestial bell gleam for Photo Studio captures. */
  playPhotoShutter(): void {
    this.tone(1400, 320, 0.045, 'square', 0.16);
    this.tone(1567.98, 2093.0, 0.18, 'sine', 0.12, 0.04);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.masterGain = null;
    }
  }
}
