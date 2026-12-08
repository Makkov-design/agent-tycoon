/**
 * Deterministic noise for the painted art: the same office looks the same on every start
 * and on every machine, so nothing here uses `Math.random`.
 */

/** A well-mixed hash of an integer, in [0, 1). */
function mixHash(i: number): number {
  let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  h = Math.imul(h ^ 0x27d4eb2f, 0x165667b1);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/**
 * The hash table: painting a big floor asks for millions of hashes, and a lookup is
 * several times cheaper than mixing bits each time. It repeats every 256 pixels, which no
 * eye finds in speckle and grain.
 */
const TABLE = new Float32Array(256 * 256).map((_, i) => mixHash(i));

/** A random-looking value for integer coordinates (and a seed), in [0, 1). */
export function hash(x: number, y: number, seed = 0): number {
  return TABLE[((x & 255) | ((y & 255) << 8)) ^ (Math.imul(seed, 40503) & 0xffff)]!;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** Smooth value noise in [0, 1): one random value per integer lattice point, blended between. */
export function noise(x: number, y: number, seed = 0): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smooth(x - ix);
  const fy = smooth(y - iy);
  const a = hash(ix, iy, seed);
  const b = hash(ix + 1, iy, seed);
  const c = hash(ix, iy + 1, seed);
  const d = hash(ix + 1, iy + 1, seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** `noise` that repeats every `period` lattice cells in both directions, without a seam. */
export function periodicNoise(x: number, y: number, period: number, seed = 0): number {
  return tileNoise(x, y, period, period, seed);
}

/** `noise` that repeats every `px` lattice cells across and `py` down, without a seam. */
export function tileNoise(x: number, y: number, px: number, py: number, seed = 0): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smooth(x - ix);
  const fy = smooth(y - iy);
  const x0 = wrap(ix, px);
  const y0 = wrap(iy, py);
  const x1 = x0 + 1 === px ? 0 : x0 + 1;
  const y1 = y0 + 1 === py ? 0 : y0 + 1;
  const a = hash(x0, y0, seed);
  const b = hash(x1, y0, seed);
  const c = hash(x0, y1, seed);
  const d = hash(x1, y1, seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** `v` wrapped into [0, period). */
function wrap(v: number, period: number): number {
  const r = v % period;
  return r < 0 ? r + period : r;
}

/** Two octaves of `noise`, for blotches that are neither too round nor too busy. */
export function cloud(x: number, y: number, seed = 0): number {
  return noise(x, y, seed) * 0.65 + noise(x * 2.1 + 17, y * 2.1 + 5, seed + 1) * 0.35;
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

/** The 4×4 ordered-dither threshold of a pixel, in (0, 1): the classic pixel-art dither. */
export function bayer(x: number, y: number): number {
  return BAYER[((y & 3) << 2) | (x & 3)]!;
}
