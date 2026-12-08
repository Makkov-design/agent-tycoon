/**
 * Quality tiers for the office scene. A tier decides how sharp the canvas is, how many
 * particles fly, whether lamps glow and steam rises, and how often the office is redrawn
 * while nothing moves. The tier is picked from the hardware (`auto`) or by hand in the
 * settings; the choice is kept in the browser.
 */

export const QUALITY_TIERS = ['low', 'medium', 'high'] as const;
export type QualityTier = (typeof QUALITY_TIERS)[number];
export type QualityChoice = 'auto' | QualityTier;
export const QUALITY_CHOICES: readonly QualityChoice[] = ['auto', ...QUALITY_TIERS];

export interface QualityProfile {
  tier: QualityTier;
  /** Cap on the renderer resolution (device pixels per CSS pixel). */
  maxResolution: number;
  antialias: boolean;
  /** Frames per second while nothing moves (people keep typing and breathing at this rate). */
  idleFps: number;
  /** Multiplier for particle counts: confetti, bursts. */
  particles: number;
  /** Warm lamp glows over desks at night (additive blending). */
  glow: boolean;
  /** Steam over the coffee machines and other ambient puffs. */
  steam: boolean;
  /** Scale at which smooth drawings (name tags, glows) are baked; pixel art is always one texel per art pixel. */
  textureScale: number;
}

export const QUALITY_PROFILES: Record<QualityTier, QualityProfile> = {
  low: {
    tier: 'low',
    maxResolution: 1,
    antialias: false,
    idleFps: 10,
    particles: 0.35,
    glow: false,
    steam: false,
    textureScale: 1,
  },
  medium: {
    tier: 'medium',
    maxResolution: 1.5,
    antialias: false,
    idleFps: 15,
    particles: 0.7,
    glow: true,
    steam: true,
    textureScale: 2,
  },
  high: {
    tier: 'high',
    maxResolution: 2,
    antialias: true,
    idleFps: 20,
    particles: 1,
    glow: true,
    steam: true,
    textureScale: 2,
  },
};

/** What `detectTier` looks at; gathered by `describeHardware` in the browser. */
export interface Hardware {
  cores: number | null;
  memoryGb: number | null;
  devicePixelRatio: number;
  /** The WebGL renderer string, e.g. "ANGLE (Intel, Intel(R) HD Graphics 520 ...)", when readable. */
  gpu: string | null;
  saveData: boolean;
}

const SOFTWARE_GPU = /swiftshader|llvmpipe|softpipe|software|microsoft basic render|mesa offscreen/i;
/** Integrated laptop graphics of the 2012–2017 generations and mobile GPUs: fine at medium. */
const MODEST_GPU = /intel.*(hd|uhd|iris)\D*(graphics)?\s*(\d{3,4})|mali|adreno|powervr|apple gpu|apple a\d/i;

/** Picks a tier from the hardware. Pure, so the rules can be unit-tested. */
export function detectTier(hw: Hardware): QualityTier {
  if (hw.saveData) return 'low';
  if (hw.gpu && SOFTWARE_GPU.test(hw.gpu)) return 'low';
  if ((hw.cores !== null && hw.cores <= 2) || (hw.memoryGb !== null && hw.memoryGb <= 2)) return 'low';
  if (hw.gpu && MODEST_GPU.test(hw.gpu)) return 'medium';
  if (hw.cores !== null && hw.cores <= 4) return 'medium';
  if (hw.gpu === null) return 'medium';
  return 'high';
}

/** Reads what the browser tells about the machine. Never throws; unknowns are null. */
export function describeHardware(): Hardware {
  const nav = typeof navigator === 'undefined' ? null : navigator;
  const n = nav as (Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } }) | null;
  return {
    cores: typeof n?.hardwareConcurrency === 'number' ? n.hardwareConcurrency : null,
    memoryGb: typeof n?.deviceMemory === 'number' ? n.deviceMemory : null,
    devicePixelRatio: typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1,
    gpu: readGpu(),
    saveData: Boolean(n?.connection?.saveData),
  };
}

function readGpu(): string | null {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    if (!gl) return null;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return typeof name === 'string' ? name : null;
  } catch {
    return null;
  }
}

/**
 * Whether the automatic tier should step down: true when most recent frames took longer
 * than a 60 fps budget leaves for the scene. `frameMs` are the last rendered frames' costs.
 */
export function shouldStepDown(frameMs: readonly number[], budgetMs = 12): boolean {
  if (frameMs.length < 90) return false;
  let slow = 0;
  for (const ms of frameMs) if (ms > budgetMs) slow++;
  return slow / frameMs.length > 0.5;
}

export function lowerTier(tier: QualityTier): QualityTier {
  return tier === 'high' ? 'medium' : 'low';
}

const STORAGE_KEY = 'agent-tycoon.quality';

export function loadQualityChoice(): QualityChoice {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved && (QUALITY_CHOICES as readonly string[]).includes(saved)
      ? (saved as QualityChoice)
      : 'auto';
  } catch {
    return 'auto';
  }
}

function saveQualityChoice(choice: QualityChoice): void {
  try {
    localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    /* storage may be unavailable */
  }
}

type Listener = (profile: QualityProfile, choice: QualityChoice) => void;

/** The current quality: the user's choice, the tier it resolves to, and change notifications. */
class QualityStore {
  choice: QualityChoice = loadQualityChoice();
  /** The hardware's tier, used while the choice is `auto`; stepped down when frames run slow. */
  autoTier: QualityTier | null = null;
  private listeners = new Set<Listener>();

  get profile(): QualityProfile {
    const tier = this.choice === 'auto' ? (this.autoTier ??= detectTier(describeHardware())) : this.choice;
    return QUALITY_PROFILES[tier];
  }

  set(choice: QualityChoice): void {
    if (choice === this.choice) return;
    this.choice = choice;
    saveQualityChoice(choice);
    this.emit();
  }

  /** Lowers the automatic tier after slow frames; a no-op when the user picked a tier by hand. */
  stepDown(): boolean {
    if (this.choice !== 'auto') return false;
    const current = this.profile.tier;
    if (current === 'low') return false;
    this.autoTier = lowerTier(current);
    this.emit();
    return true;
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener(this.profile, this.choice);
  }
}

export const quality = new QualityStore();
