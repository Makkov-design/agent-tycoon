/**
 * Everything the office sounds like, synthesised with the Web Audio API so the
 * app ships no audio files: short UI and game effects, the typing ambience of a
 * busy office and a soft generative background tune.
 *
 * The engine is silent until the first user gesture (browsers require one) and
 * degrades to a no-op where `AudioContext` does not exist, such as in tests.
 */

export type SfxName =
  | 'click'
  | 'pop'
  | 'ding'
  | 'levelup'
  | 'cash'
  | 'buzz'
  | 'alert'
  | 'fanfare'
  | 'hire'
  | 'blip'
  | 'coffee'
  | 'door'
  | 'error'
  | 'waiting';

export interface AudioSettings {
  muted: boolean;
  /** 0..1 */
  sfx: number;
  /** 0..1 */
  music: number;
}

export const DEFAULT_AUDIO: AudioSettings = { muted: false, sfx: 0.7, music: 0.35 };
const STORAGE_KEY = 'agent-tycoon.audio';

export function loadAudioSettings(): AudioSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_AUDIO };
    const parsed = JSON.parse(raw) as Partial<AudioSettings>;
    return {
      muted: Boolean(parsed.muted),
      sfx: clamp01(parsed.sfx ?? DEFAULT_AUDIO.sfx),
      music: clamp01(parsed.music ?? DEFAULT_AUDIO.music),
    };
  } catch {
    return { ...DEFAULT_AUDIO };
  }
}

export function saveAudioSettings(settings: AudioSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* storage may be unavailable */
  }
}

function clamp01(n: number): number {
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
}

type Ctx = AudioContext;

/** A pentatonic scale (C major) over two octaves, in Hz. */
const SCALE = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99, 880.0];
const BASS = [130.81, 98.0, 110.0, 146.83];

export class AudioEngine {
  private ctx: Ctx | null = null;
  private master: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private settings: AudioSettings;
  private typingRate = 0;
  private typingTimer: ReturnType<typeof setTimeout> | null = null;
  private musicTimer: ReturnType<typeof setInterval> | null = null;
  private nextBeat = 0;
  private beat = 0;
  private lastSfx = new Map<SfxName, number>();
  private listeners = new Set<(settings: AudioSettings) => void>();

  constructor(settings: AudioSettings = loadAudioSettings()) {
    this.settings = settings;
  }

  get available(): boolean {
    return typeof window !== 'undefined' && 'AudioContext' in window;
  }

  get current(): AudioSettings {
    return { ...this.settings };
  }

  /** True once the audio context exists and is actually playing. */
  get running(): boolean {
    return this.ctx?.state === 'running';
  }

  /** Creates the context; must be called from a user gesture the first time. */
  unlock(): void {
    if (!this.available) return;
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext();
      } catch {
        // Audio is blocked or unsupported: stay silent rather than break the gesture handler.
        return;
      }
      this.master = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.musicGain = this.ctx.createGain();
      this.sfxGain.connect(this.master);
      this.musicGain.connect(this.master);
      this.master.connect(this.ctx.destination);
      this.applySettings();
      this.scheduleTyping();
      this.startMusic();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {
        /* not allowed yet; the next gesture tries again */
      });
    }
  }

  configure(patch: Partial<AudioSettings>): AudioSettings {
    this.settings = { ...this.settings, ...patch };
    saveAudioSettings(this.settings);
    this.applySettings();
    for (const listener of this.listeners) listener(this.current);
    return this.current;
  }

  /** Notifies on every `configure`, so UI that mirrors the settings stays in step with shortcuts. */
  onChange(listener: (settings: AudioSettings) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private applySettings(): void {
    if (!this.ctx || !this.master || !this.sfxGain || !this.musicGain) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.settings.muted ? 0 : 1, t, 0.02);
    this.sfxGain.gain.setTargetAtTime(this.settings.sfx, t, 0.02);
    this.musicGain.gain.setTargetAtTime(this.settings.music * 0.5, t, 0.05);
  }

  /** How many people are typing right now; drives the keyboard ambience. */
  setTyping(count: number): void {
    this.typingRate = Math.max(0, count);
  }

  play(name: SfxName): void {
    const ctx = this.ctx;
    if (!ctx || !this.sfxGain || this.settings.muted || this.settings.sfx <= 0) return;
    // Identical effects fired in the same tick (a burst of events) play once.
    const now = performance.now();
    if (now - (this.lastSfx.get(name) ?? -1000) < 60) return;
    this.lastSfx.set(name, now);
    const t = ctx.currentTime;
    switch (name) {
      case 'click':
        this.tone(1800, t, 0.03, 0.15, 'square');
        break;
      case 'pop':
        this.sweep(300, 700, t, 0.08, 0.2, 'sine');
        break;
      case 'ding':
        this.tone(880, t, 0.25, 0.25, 'sine');
        this.tone(1320, t + 0.08, 0.3, 0.18, 'sine');
        break;
      case 'levelup':
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
          this.tone(f, t + i * 0.09, 0.22, 0.22, 'triangle'),
        );
        break;
      case 'cash':
        this.noise(t, 0.05, 0.25, 4000);
        this.tone(1568, t + 0.03, 0.18, 0.18, 'triangle');
        this.tone(2093, t + 0.1, 0.25, 0.15, 'triangle');
        break;
      case 'buzz':
        this.tone(140, t, 0.22, 0.22, 'sawtooth');
        this.tone(110, t + 0.1, 0.2, 0.18, 'sawtooth');
        break;
      case 'alert':
        this.tone(660, t, 0.12, 0.2, 'square');
        this.tone(660, t + 0.18, 0.12, 0.2, 'square');
        this.tone(880, t + 0.36, 0.25, 0.2, 'square');
        break;
      case 'fanfare':
        [392, 523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
          this.tone(f, t + i * 0.11, i === 4 ? 0.6 : 0.2, 0.22, 'triangle'),
        );
        this.noise(t + 0.4, 0.4, 0.15, 6000);
        break;
      case 'hire':
        this.sweep(400, 900, t, 0.18, 0.2, 'triangle');
        this.tone(1200, t + 0.2, 0.25, 0.18, 'sine');
        break;
      case 'blip':
        this.sweep(600, 1200, t, 0.1, 0.18, 'sine');
        break;
      case 'coffee':
        this.noise(t, 0.35, 0.12, 900);
        this.sweep(220, 330, t + 0.1, 0.3, 0.1, 'sine');
        break;
      case 'door':
        // A latch click and the soft thud of a closing door.
        this.noise(t, 0.04, 0.18, 2500);
        this.tone(95, t + 0.12, 0.12, 0.22, 'sine');
        this.noise(t + 0.12, 0.08, 0.1, 600);
        break;
      case 'error':
        this.tone(200, t, 0.15, 0.2, 'square');
        this.tone(160, t + 0.14, 0.2, 0.2, 'square');
        break;
      case 'waiting':
        // Someone in the office needs you: a soft knock-knock that rises, not an alarm.
        this.tone(587.33, t, 0.1, 0.16, 'triangle');
        this.tone(880, t + 0.13, 0.22, 0.16, 'triangle');
        break;
    }
  }

  dispose(): void {
    if (this.typingTimer) clearTimeout(this.typingTimer);
    if (this.musicTimer) clearInterval(this.musicTimer);
    this.typingTimer = null;
    this.musicTimer = null;
    this.ctx?.close().catch(() => {
      /* already closed */
    });
    this.ctx = null;
    this.master = this.sfxGain = this.musicGain = null;
    this.noiseBuffer = null;
  }

  private tone(
    freq: number,
    at: number,
    duration: number,
    volume: number,
    type: OscillatorType,
    dest: GainNode | null = this.sfxGain,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !dest) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, at);
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(volume, at + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, at + duration);
    osc.connect(gain).connect(dest);
    osc.start(at);
    osc.stop(at + duration + 0.02);
  }

  private sweep(
    from: number,
    to: number,
    at: number,
    duration: number,
    volume: number,
    type: OscillatorType,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.sfxGain) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + duration);
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + duration);
    osc.connect(gain).connect(this.sfxGain);
    osc.start(at);
    osc.stop(at + duration + 0.02);
  }

  private noise(at: number, duration: number, volume: number, cutoff: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.sfxGain) return;
    if (!this.noiseBuffer) {
      const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buffer;
    }
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + duration);
    src.connect(filter).connect(gain).connect(this.sfxGain);
    src.start(at);
    src.stop(at + duration + 0.02);
  }

  /** Random, quiet key clicks whose density follows the number of people typing. */
  private scheduleTyping(): void {
    const tick = () => {
      const ctx = this.ctx;
      if (!ctx) return;
      if (this.typingRate > 0 && !this.settings.muted && this.settings.sfx > 0) {
        const t = ctx.currentTime;
        this.noise(t, 0.02, 0.05 + Math.random() * 0.04, 2500 + Math.random() * 2500);
      }
      const density = Math.min(6, this.typingRate);
      const delay = density > 0 ? 90 + Math.random() * (600 / density) : 500;
      this.typingTimer = setTimeout(tick, delay);
    };
    tick();
  }

  /** A gentle pentatonic loop scheduled a beat ahead, so it never stutters. */
  private startMusic(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const beatSeconds = 60 / 92;
    this.nextBeat = ctx.currentTime + 0.1;
    this.musicTimer = setInterval(() => {
      if (!this.ctx || this.settings.muted || this.settings.music <= 0) {
        this.nextBeat = this.ctx ? this.ctx.currentTime + 0.1 : 0;
        return;
      }
      // After a stall (background tab, suspended context) pick up from now instead of
      // firing every missed beat at once.
      if (this.nextBeat < this.ctx.currentTime) this.nextBeat = this.ctx.currentTime + 0.05;
      while (this.nextBeat < this.ctx.currentTime + 0.4) {
        this.playBeat(this.nextBeat, this.beat, beatSeconds);
        this.beat += 1;
        this.nextBeat += beatSeconds / 2;
      }
    }, 120);
  }

  private playBeat(at: number, beat: number, beatSeconds: number): void {
    const bar = Math.floor(beat / 8);
    const step = beat % 8;
    const bass = BASS[bar % BASS.length] ?? 130.81;
    if (step === 0 || step === 5) this.tone(bass, at, beatSeconds * 0.9, 0.35, 'triangle', this.musicGain);
    // Melody: a wandering pentatonic line that rests now and then.
    const seed = Math.sin(beat * 12.9898 + bar * 78.233) * 43758.5453;
    const r = seed - Math.floor(seed);
    if (r < 0.62) {
      const idx = Math.floor(((Math.sin(beat * 0.9) + 1) / 2) * (SCALE.length - 1));
      const note = SCALE[Math.max(0, Math.min(SCALE.length - 1, idx + (r < 0.2 ? 2 : 0)))] ?? 440;
      this.tone(note, at, beatSeconds * 0.45, 0.16, 'sine', this.musicGain);
    }
    if (step % 2 === 1 && r > 0.3) this.tone(1760, at, 0.03, 0.025, 'square', this.musicGain);
  }
}
