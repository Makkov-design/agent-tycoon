/**
 * Surface grains: how a material varies across its faces, in ramp levels. Wood has grain
 * and plank seams, fabric a weave, metal brushed streaks, plaster and concrete a quiet
 * mottle with the odd speck. They read at one texel per scene unit; added together with
 * the ramps' dithering they are what turns flat colour into a surface.
 */
import { cloud, hash, noise, periodicNoise, tileNoise } from './noise';
import type { Grain } from './solid';

const tables = new Map<string, Float32Array>();

/**
 * A `w`×`h` table of `f` at whole points, made on first use and kept: a big floor asks a
 * grain for half a million pixels, and a lookup is far cheaper than noise each time.
 */
function table(key: string, w: number, h: number, f: (a: number, b: number) => number): Float32Array {
  let t = tables.get(key);
  if (!t) {
    t = new Float32Array(w * h);
    for (let b = 0; b < h; b++) for (let a = 0; a < w; a++) t[b * w + a] = f(a, b);
    tables.set(key, t);
  }
  return t;
}

/** Pixels along the grain before the wood table repeats: a whole number of floor cells' worth. */
export const WOOD_ALONG = 256;
/** Pixels across the grain before it repeats: a whole number of planks of every width the floors use. */
const WOOD_ACROSS = 64;

/**
 * Wood grain along `along` and across `across` pixels: rings, streaks, darker lines. It
 * repeats every `WOOD_ALONG` × `WOOD_ACROSS` pixels without a seam, so a floor painted one
 * cell at a time joins up.
 */
function woodAt(along: number, across: number, seed: number): number {
  const a = along / WOOD_ALONG;
  const b = across / WOOD_ACROSS;
  const warp = tileNoise(a * 9, b * 8, 9, 8, seed) * 5;
  // Nine rings across the table, so the last meets the first.
  const ring = Math.sin(b * Math.PI * 18 + warp);
  let g = 0;
  if (ring > 0.8) g -= 0.55;
  else if (ring < -0.9) g += 0.3;
  return g + (tileNoise(a * 5, b * 19, 5, 19, seed + 3) - 0.5) * 0.5;
}

/**
 * The wood table. One table serves every seed: a seed only moves where along it a piece of
 * wood reads.
 */
function woodTable(): Float32Array {
  return table('wood', WOOD_ALONG, WOOD_ACROSS, (a, b) => woodAt(a, b, 0));
}

/** Where along a shared table a seed starts reading. */
const shift = (seed: number, by: number) => Math.imul(seed, by) & 0xffff;

/** Wood whose grain runs along `axis`: soft growth rings, darker streaks, the odd knot-dark line. */
export function woodGrain(axis: 'x' | 'y', seed = 0, depth = 1): Grain {
  const t = woodTable();
  const off = shift(seed, 331);
  return (x, y, z, face) => {
    const along = (axis === 'x' ? x : y) * 32;
    const across = face === 'top' ? (axis === 'x' ? y : x) * 32 : z;
    // End grain (a side cut across the grain) is darker and plain.
    if (face !== 'top' && ((axis === 'x' && face === 'right') || (axis === 'y' && face === 'left'))) {
      return -0.35 + (noise(across * 0.5, along * 0.5, seed) - 0.5) * 0.4 * depth;
    }
    return t[(((along | 0) + off) & (WOOD_ALONG - 1)) | (((across | 0) & (WOOD_ACROSS - 1)) << 8)]! * depth;
  };
}

/**
 * Planks of `width` tiles running along `axis`, with seams and staggered ends, over wood
 * grain. The pattern repeats every `cell` tiles both ways (`cell` a whole number of plank
 * widths and lengths), so a floor can be painted one cell at a time.
 */
export function planks(axis: 'x' | 'y', width: number, length: number, seed = 0, cell = 8): Grain {
  const wood = woodGrain(axis, seed, 0.8);
  const t = woodTable();
  const off = shift(seed, 331);
  const rows = Math.round(cell / width);
  const perRow = Math.round(cell / length);
  return (x, y, z, face, px, py) => {
    if (face !== 'top') return wood(x, y, z, face, px, py);
    const along = axis === 'x' ? x : y;
    const across = axis === 'x' ? y : x;
    const row = Math.floor(across / width);
    // A seam is one pixel: a band of 1/32 tile across an isometric axis is one pixel tall.
    const inRow = across - row * width;
    if (inRow < 1 / 32) return -1.35;
    const r = ((row % rows) + rows) % rows;
    const offset = hash(r, 7, seed) * length;
    const pos = along + offset;
    const plank = Math.floor(pos / length);
    if (pos - plank * length < 1 / 16) return -1.1;
    const tone = (hash(r, ((plank % perRow) + perRow) % perRow, seed + 1) - 0.5) * 0.7;
    // Each row reads the grain from a different stretch, so no two rows repeat.
    const a = ((along * 32) | 0) + r * 211 + off;
    return t[(a & (WOOD_ALONG - 1)) | ((((across * 32) | 0) & (WOOD_ACROSS - 1)) << 8)]! * 0.8 + tone;
  };
}

/** A woven fabric: soft mottling with the odd darker thread. */
export function weave(seed = 0, depth = 1): Grain {
  return (x, y, z, _face, px, py) => {
    const thread = hash(px >> 1, py, seed) > 0.93 ? -0.25 : 0;
    return (thread + (cloud(x * 5 + z * 0.1, y * 5 + z * 0.15, seed) - 0.5) * 0.5) * depth;
  };
}

/** Brushed metal: thin streaks along the rows and a gentle sheen. */
export function brushed(seed = 0, depth = 1): Grain {
  return (_x, _y, _z, _face, px, py) => (hash(py, Math.floor(px / 7), seed) - 0.5) * 0.3 * depth;
}

/** Plaster or paint: a quiet mottle, a rare speck. */
export function plaster(seed = 0, depth = 1): Grain {
  // 1024 pixels along a wall (longer than any), 128 up (taller than any).
  const t = table('plaster', 1024, 128, (a, b) => (cloud((a * 3) / 32, b * 0.05, 0) - 0.5) * 0.4);
  const off = shift(seed, 397);
  return (x, y, z, _face, px, py) => {
    const m = t[(((((x + y) * 32) | 0) + off) & 1023) | (((z | 0) & 127) << 10)]!;
    const h = hash(px, py, seed + 9);
    return (m + (h > 0.985 ? -0.5 : 0)) * depth;
  };
}

/** Concrete: blotches, dark and light specks. */
export function concrete(seed = 0, depth = 1): Grain {
  // Blotches about 25 pixels across, from noise that repeats every 256 pixels without a seam.
  const t = table('concrete', 256, 256, (a, b) => {
    const k = 1 / 256;
    const n =
      periodicNoise(a * 10 * k, b * 10 * k, 10, 0) * 0.65 +
      periodicNoise(a * 21 * k, b * 21 * k, 21, 1) * 0.35;
    return (n - 0.5) * 0.9;
  });
  const off = shift(seed, 101);
  return (x, y, z, face, px, py) => {
    const u = face === 'top' ? x * 32 : (face === 'left' ? x : y) * 32;
    const v = face === 'top' ? y * 32 : z;
    const blot = t[(((u | 0) + off) & 255) | ((((v | 0) + off) & 255) << 8)]!;
    const h = hash(px, py, seed + 5);
    const speck = h > 0.94 ? -0.6 : h < 0.03 ? 0.45 : 0;
    return (blot + speck) * depth;
  };
}
