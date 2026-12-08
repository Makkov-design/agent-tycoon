/**
 * Solids for the painted art: faces, boxes and cylinders in the office's isometric
 * projection, shaded pixel by pixel. A face knows where each of its pixels lies in the
 * room (x and y in tiles, z in scene units up from the floor), so a material can put wood
 * grain, weave or speckle on it that lines up across faces, and light and contact
 * shadow can depend on height.
 *
 * The light comes from above and a little from the right: tops are lightest, faces
 * looking to the lower right (+x) are mid, faces looking to the lower left (+y) darkest.
 */
import { TILE_H, TILE_W } from '../iso';
import { ramp } from './color';
import { bayer } from './noise';
import { SHADOW } from './canvas';
import type { Bounds, PixelCanvas } from './canvas';

export type Face = 'top' | 'left' | 'right';
export type V3 = readonly [number, number, number];

const HX = TILE_W / 2;
const HY = TILE_H / 2;

/** Screen position of room point (x, y tiles; z scene units up). */
export function project(x: number, y: number, z = 0): [number, number] {
  return [(x - y) * HX, (x + y) * HY - z];
}

/** Surface variation in ramp levels at a point of a face. */
export type Grain = (x: number, y: number, z: number, face: Face, px: number, py: number) => number;

/** A material: a ramp of shades, which shade each face sits at, and the surface's variation. */
export interface Material {
  ramp: readonly number[];
  top: number;
  left: number;
  right: number;
  grain?: Grain;
}

export interface MaterialOptions {
  steps?: number;
  spread?: number;
  top?: number;
  left?: number;
  right?: number;
  grain?: Grain;
}

/** A material around `base`: on a 7-shade ramp, the right faces show `base` itself. */
export function material(base: number, o: MaterialOptions = {}): Material {
  const steps = o.steps ?? 7;
  const mid = Math.floor(steps / 2);
  return {
    ramp: ramp(base, steps, o.spread ?? 0.62),
    top: o.top ?? mid + 0.85,
    right: o.right ?? mid,
    left: o.left ?? mid - 1,
    ...(o.grain ? { grain: o.grain } : {}),
  };
}

/** The shade of `m` at ramp level `level` for pixel (px, py), dithering between neighbours. */
export function pick(m: Material, level: number, px: number, py: number): number {
  // Near a shade it is that shade: a sparse dither reads as dirt, not as a tone between.
  const base = Math.floor(level);
  const f = level - base;
  const i = f < 0.32 ? base : f > 0.68 ? base + 1 : base + (bayer(px, py) < (f - 0.32) / 0.36 ? 1 : 0);
  return m.ramp[Math.max(0, Math.min(m.ramp.length - 1, i))]!;
}

/**
 * Fills the parallelogram from room point `p` along vectors `a` and `b`, calling `shade`
 * with each pixel's position on it (u along `a`, v along `b`, both 0 to 1).
 */
export function face(
  c: PixelCanvas,
  p: V3,
  a: V3,
  b: V3,
  shade: (u: number, v: number, px: number, py: number) => number,
  tag: number,
  alpha = 1,
): void {
  const [x0, y0] = project(p[0], p[1], p[2]);
  const ax = (a[0] - a[1]) * HX;
  const ay = (a[0] + a[1]) * HY - a[2];
  const bx = (b[0] - b[1]) * HX;
  const by = (b[0] + b[1]) * HY - b[2];
  const det = ax * by - ay * bx;
  if (Math.abs(det) < 1e-9) return;
  const inv = 1 / det;
  c.fill(
    [x0, y0, x0 + ax, y0 + ay, x0 + ax + bx, y0 + ay + by, x0 + bx, y0 + by],
    (px, py) => {
      const dx = px + 0.5 - x0;
      const dy = py + 0.5 - y0;
      const u = (dx * by - dy * bx) * inv;
      const v = (ax * dy - ay * dx) * inv;
      return shade(u < 0 ? 0 : u > 1 ? 1 : u, v < 0 ? 0 : v > 1 ? 1 : v, px, py);
    },
    tag,
    alpha,
  );
}

export interface BoxOptions {
  /** Darken the bottom of the sides where they meet the floor (default: when standing on it). */
  ao?: boolean;
  /** Light rim along the top's front edges, in shade steps (0 for none). */
  rim?: number;
  /** How much lighter the top of a side is than its foot, in ramp levels. */
  gradient?: number;
  /** Faces to paint (default all three). */
  faces?: readonly Face[];
}

export interface BoxTags {
  top: number;
  left: number;
  right: number;
}

/**
 * A box on tiles [x, x + w) × [y, y + d), from height z up to z + h: its top, the side
 * facing +y (seen to the lower left) and the side facing +x (to the lower right).
 */
export function box(
  c: PixelCanvas,
  x: number,
  y: number,
  z: number,
  w: number,
  d: number,
  h: number,
  m: Material,
  o: BoxOptions = {},
): BoxTags {
  const base = c.tag(3);
  const tags = { top: base, left: base + 1, right: base + 2 };
  const faces = o.faces ?? ['top', 'left', 'right'];
  const ao = o.ao ?? z <= 0;
  const gradient = o.gradient ?? 0.35;
  const side = (level: number, wx: number, wy: number, wz: number, f: Face, px: number, py: number) => {
    const up = wz - z;
    let l = level + (m.grain ? m.grain(wx, wy, wz, f, px, py) : 0);
    if (h > 0) l += (up / h - 0.5) * gradient;
    if (ao && up < 6) l -= (1 - up / 6) * 1.1;
    return pick(m, l, px, py);
  };
  if (faces.includes('left') && h > 0) {
    face(
      c,
      [x, y + d, z],
      [w, 0, 0],
      [0, 0, h],
      (u, v, px, py) => side(m.left, x + u * w, y + d, z + v * h, 'left', px, py),
      tags.left,
    );
  }
  if (faces.includes('right') && h > 0) {
    face(
      c,
      [x + w, y, z],
      [0, d, 0],
      [0, 0, h],
      (u, v, px, py) => side(m.right, x + w, y + u * d, z + v * h, 'right', px, py),
      tags.right,
    );
  }
  if (faces.includes('top')) {
    face(
      c,
      [x, y, z + h],
      [w, 0, 0],
      [0, d, 0],
      (u, v, px, py) => {
        const wx = x + u * w;
        const wy = y + v * d;
        const l = m.top + (m.grain ? m.grain(wx, wy, z + h, 'top', px, py) : 0);
        return pick(m, l, px, py);
      },
      tags.top,
    );
  }
  const rim = o.rim ?? 0.3;
  if (rim > 0) c.rim(tags.top, [tags.left, tags.right], rim, boxBounds(x, y, z, w, d, h));
  return tags;
}

/** Where a box lands on screen. */
export function boxBounds(x: number, y: number, z: number, w: number, d: number, h: number): Bounds {
  const [lx] = project(x, y + d, 0);
  const [rx] = project(x + w, y, 0);
  const [, ty] = project(x, y, z + h);
  const [, by] = project(x + w, y + d, z);
  return { x0: lx, x1: rx, y0: ty, y1: by };
}

/**
 * An upright cylinder around room point (x, y) with radius `r` tiles, from height z up
 * to z + h: a shaded side, lighter towards the right with a highlight, and an oval top.
 * Returns the tags of the side and the top.
 */
export function cylinder(
  c: PixelCanvas,
  x: number,
  y: number,
  z: number,
  r: number,
  h: number,
  m: Material,
  o: { top?: boolean; ao?: boolean; shine?: boolean } = {},
): { side: number; top: number } {
  const base = c.tag(2);
  const [cx, cy] = project(x, y, z);
  const rx = r * HX * Math.SQRT2;
  const ry = rx / 2;
  const ao = o.ao ?? z <= 0;
  for (let px = Math.floor(cx - rx); px <= Math.ceil(cx + rx); px++) {
    const n = (px + 0.5 - cx) / rx;
    if (n <= -1 || n >= 1) continue;
    const e = ry * Math.sqrt(1 - n * n);
    const yTop = cy - h + e;
    const yBottom = cy + e;
    for (let py = Math.floor(yTop); py < Math.ceil(yBottom); py++) {
      if (py + 0.5 < yTop || py + 0.5 > yBottom) continue;
      const up = cy + e - (py + 0.5);
      let l = m.left + (m.right - m.left + 0.9) * ((n + 1) / 2) - 0.25;
      if ((o.shine ?? true) && n > 0.28 && n < 0.5) l += 0.9;
      if (n < -0.8) l -= 0.5;
      if (m.grain) l += m.grain(x + n * r, y, z + up, 'right', px, py);
      if (ao && up < 5) l -= (1 - up / 5) * 0.9;
      c.put(px, py, pick(m, l, px, py), 1, base);
    }
  }
  if (o.top ?? true) {
    c.ellipse(
      cx,
      cy - h,
      rx,
      ry,
      (px, py) => {
        const l = m.top + (m.grain ? m.grain(x, y, z + h, 'top', px, py) : 0);
        return pick(m, l, px, py);
      },
      base + 1,
    );
  }
  return { side: base, top: base + 1 };
}

/** The cool, deep colour of shadows on the floor. */
export const SHADOW_INK = 0x1c1730;

/**
 * A soft contact shadow on the floor under tiles [x, x + w) × [y, y + d), reaching
 * `grow` tiles beyond them and fading in three dithered steps, the pixel-art way.
 */
export function shadow(
  c: PixelCanvas,
  x: number,
  y: number,
  w: number,
  d: number,
  grow = 0.12,
  strength = 0.3,
  z = 0,
): void {
  const pts = [
    project(x - grow, y - grow, z),
    project(x + w + grow, y - grow, z),
    project(x + w + grow, y + d + grow, z),
    project(x - grow, y + d + grow, z),
  ];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  for (let py = Math.floor(Math.min(...ys)); py <= Math.ceil(Math.max(...ys)); py++) {
    for (let px = Math.floor(Math.min(...xs)); px <= Math.ceil(Math.max(...xs)); px++) {
      const sx = (px + 0.5) / HX;
      const sy = (py + 0.5 + z) / HY;
      const wx = (sx + sy) / 2;
      const wy = (sy - sx) / 2;
      const out = Math.max(x - wx, wx - (x + w), y - wy, wy - (y + d), 0);
      if (out > grow) continue;
      const k = 1 - out / Math.max(1e-6, grow);
      const step = Math.floor(k * 2.999 + bayer(px, py) * 0.999) / 3;
      if (step <= 0) continue;
      c.put(px, py, SHADOW_INK, strength * step, SHADOW);
    }
  }
}
