/**
 * The painter of people: a figure is laid out as shapes of materials (skin, the top, the
 * hair…), each pixel at a shade level, then lit and resolved to colours from each
 * material's ramp, the way a pixel artist shades a sprite. Shapes are written as rows of
 * characters, one character a pixel, a legend saying which material and shade each
 * character means; the lighting does the rest, so one drawing serves every colour.
 *
 * The light comes from above and from the front: a figure faces right, so its right side
 * (the front) is lit and its left side (the back) falls in shade, its tops catch the light
 * and its undersides darken. Every shape gets a darker outline where it meets the empty
 * page or a shape it stands in front of.
 */
import { OUTLINE_INK, PixelCanvas } from './canvas';
import { mix, ramp } from './color';
import { bayer } from './noise';

/** A material: a ramp of shades, darkest first, its base in the middle. */
export type Ramp = readonly number[];

/** Steps in a figure's ramps. */
export const STEPS = 7;
const MID = 3;

/** A ramp for a figure's material: a base colour shaded towards cool darks and warm lights. */
export function figureRamp(base: number, spread = 0.6): Ramp {
  return ramp(base, STEPS, spread);
}

/** What a legend character paints: a material, a shape it belongs to, a shade level. */
export interface Brush {
  /** Index into the figure's materials. */
  mat: number;
  /** Shapes are lit and outlined separately: an arm in front of a body has its own edge. */
  shape: number;
  /** Ramp steps above (+) or below (−) the material's base. */
  level?: number;
  /** Whether the light shapes it (eyes, teeth and buttons keep their flat colour). */
  flat?: boolean;
}

export type Legend = Record<string, Brush | null>;

/** How the light falls on a shape. */
export interface Form {
  /** Shade at the back (left) edge and the front (right) edge of each row, blended across. */
  back: number;
  front: number;
  /** Extra on pixels whose top is open (lit) and whose bottom is open (in shade). */
  top: number;
  bottom: number;
  /**
   * Round shapes (a head) are lit by their outline instead of across rows: shade reaches
   * `round` pixels in from the back and lower edge, light a few pixels in from the front
   * and upper edge, so the terminator curves with the shape.
   */
  round?: number;
}

export const DEFAULT_FORM: Form = { back: -0.9, front: 0.35, top: 0.7, bottom: -0.7 };

export class Figure {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  /** Material + 1 per pixel (0: empty). */
  readonly mat: Uint8Array;
  readonly level: Float32Array;
  readonly shape: Uint8Array;
  readonly flat: Uint8Array;

  /** A figure covering scene units [x0, x1) × [y0, y1). */
  constructor(x0: number, y0: number, x1: number, y1: number) {
    this.left = x0;
    this.top = y0;
    this.width = x1 - x0;
    this.height = y1 - y0;
    const n = this.width * this.height;
    this.mat = new Uint8Array(n);
    this.level = new Float32Array(n);
    this.shape = new Uint8Array(n);
    this.flat = new Uint8Array(n);
  }

  index(px: number, py: number): number {
    const x = px - this.left;
    const y = py - this.top;
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return -1;
    return y * this.width + x;
  }

  /** Paints one pixel with `brush` (over whatever is there). */
  put(px: number, py: number, brush: Brush): void {
    const i = this.index(px, py);
    if (i < 0) return;
    this.mat[i] = brush.mat + 1;
    this.shape[i] = brush.shape;
    this.level[i] = brush.level ?? 0;
    this.flat[i] = brush.flat ? 1 : 0;
  }

  /** Clears a pixel. */
  erase(px: number, py: number): void {
    const i = this.index(px, py);
    if (i >= 0) this.mat[i] = 0;
  }

  /** Whether a pixel is painted (and, given `shape`, painted by that shape). */
  has(px: number, py: number, shape?: number): boolean {
    const i = this.index(px, py);
    return i >= 0 && this.mat[i]! > 0 && (shape === undefined || this.shape[i] === shape);
  }

  /** Moves a pixel's shade by `by` ramp steps, if it is painted. */
  nudge(px: number, py: number, by: number): void {
    const i = this.index(px, py);
    if (i >= 0 && this.mat[i]! > 0) this.level[i]! += by;
  }

  /** Paints `rows` with the top-left character at (x0, y0); characters not in `legend` are skipped. */
  draw(rows: readonly string[], x0: number, y0: number, legend: Legend, mirror = false): void {
    for (let y = 0; y < rows.length; y++) {
      const row = rows[y]!;
      for (let x = 0; x < row.length; x++) {
        const brush = legend[row[x]!];
        if (brush === undefined) continue;
        const px = mirror ? x0 + row.length - 1 - x : x0 + x;
        if (brush === null) this.erase(px, y0 + y);
        else this.put(px, y0 + y, brush);
      }
    }
  }

  /**
   * Lights shape `shape`: across each row from the back edge to the front, brighter on
   * tops, darker on undersides. Shapes are lit after they are all laid out, so an edge
   * against another shape counts as open.
   */
  light(shape: number, form: Form = DEFAULT_FORM): void {
    const { width: w, height: h } = this;
    const own = (x: number, y: number) =>
      x >= 0 && y >= 0 && x < w && y < h && this.mat[y * w + x]! > 0 && this.shape[y * w + x] === shape;
    for (let y = 0; y < h; y++) {
      let l = -1;
      let r = -1;
      for (let x = 0; x < w; x++) {
        if (!own(x, y)) continue;
        if (l < 0) l = x;
        r = x;
      }
      if (l < 0) continue;
      for (let x = l; x <= r; x++) {
        if (!own(x, y)) continue;
        const i = y * w + x;
        if (this.flat[i]) continue;
        let d: number;
        if (form.round) {
          // How far the edge is towards the back and down, and towards the front and up.
          const back = reach(own, x, y, -1, 0.5, form.round);
          const front = reach(own, x, y, 1, -0.6, 3);
          d =
            form.back * Math.max(0, 1 - (back - 1) / form.round) +
            form.front * Math.max(0, 1 - (front - 1) / 3);
        } else {
          const u = r === l ? 0.5 : (x - l) / (r - l);
          d = form.back + (form.front - form.back) * u;
        }
        if (!own(x, y - 1)) d += form.top;
        if (!own(x, y + 1)) d += form.bottom;
        this.level[i]! += d;
      }
    }
  }

  /**
   * The colours: each pixel its material's shade at its level (with `dither`, two
   * neighbouring shades mixed in an ordered pattern near the middle), and an outline where
   * a shape meets the page or another shape in front of it.
   */
  resolve(materials: readonly Ramp[], outline: OutlineStyle = {}, dither = false): PixelCanvas {
    const { width: w, height: h } = this;
    const c = new PixelCanvas(this.left, this.top, w, h);
    for (let i = 0; i < this.mat.length; i++) {
      const m = this.mat[i]!;
      if (m === 0) continue;
      const shades = materials[m - 1]!;
      const v = MID + this.level[i]!;
      const base = Math.floor(v);
      const f = v - base;
      const x = i % w;
      const y = (i - x) / w;
      // Clean bands of shade by default; a dither between two shades only where asked for.
      const step = !dither
        ? Math.round(v)
        : f < 0.35
          ? base
          : f > 0.65
            ? base + 1
            : base + (bayer(x, y) < (f - 0.35) / 0.3 ? 1 : 0);
      c.color[i] = shades[Math.max(0, Math.min(shades.length - 1, step))]!;
      c.alpha[i] = 1;
      c.tags[i] = 2 + this.shape[i]!;
    }
    this.outline(c, outline);
    return c;
  }

  /** Darkens the pixels on a shape's edge towards the outline ink. */
  private outline(c: PixelCanvas, style: OutlineStyle): void {
    const { width: w, height: h } = this;
    const ink = style.ink ?? OUTLINE_INK;
    const strong = style.strong ?? 0.78;
    const soft = style.soft ?? 0.55;
    const inner = style.inner ?? 0.45;
    const skip = style.skip ?? [];
    const edits: [number, number][] = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (this.mat[i] === 0) continue;
        const s = this.shape[i]!;
        if (skip.includes(s)) continue;
        // What lies beyond each side: the page (0), the same shape (1), another shape (2).
        const side = (nx: number, ny: number) => {
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) return 0;
          const j = ny * w + nx;
          if (this.mat[j] === 0) return 0;
          return this.shape[j] === s || skip.includes(this.shape[j]!) ? 1 : 2;
        };
        const up = side(x, y - 1);
        const down = side(x, y + 1);
        const left = side(x - 1, y);
        const right = side(x + 1, y);
        if (up === 0 || down === 0 || left === 0 || right === 0) {
          // The silhouette: heavier on the shaded sides.
          const t = down === 0 || left === 0 ? strong : soft;
          edits.push([i, mix(c.color[i]!, ink, t)]);
        } else if ((down === 2 || left === 2) && this.shape[i]! > this.shapeBelow(x, y, w)) {
          // A shape in front of another: a thinner line where it overlaps.
          edits.push([i, mix(c.color[i]!, ink, inner)]);
        }
      }
    }
    for (const [i, col] of edits) c.color[i] = col;
  }

  /** The shape under or behind a pixel (the lower of its left and lower neighbours). */
  private shapeBelow(x: number, y: number, w: number): number {
    const below = y + 1 < this.height && this.mat[(y + 1) * w + x]! > 0 ? this.shape[(y + 1) * w + x]! : 255;
    const left = x > 0 && this.mat[y * w + x - 1]! > 0 ? this.shape[y * w + x - 1]! : 255;
    return Math.min(below, left);
  }
}

/** Steps from (x, y) along (dx, dy) until the shape ends, at most `max` + 1. */
function reach(
  own: (x: number, y: number) => boolean,
  x: number,
  y: number,
  dx: number,
  dy: number,
  max: number,
): number {
  for (let k = 1; k <= max; k++) if (!own(Math.round(x + dx * k), Math.round(y + dy * k))) return k;
  return max + 1;
}

export interface OutlineStyle {
  ink?: number;
  /** How far silhouette pixels go towards the ink on the shaded sides and the lit sides. */
  strong?: number;
  soft?: number;
  /** How dark the line is where a shape overlaps a shape behind it. */
  inner?: number;
  /** Shapes that get no outline of their own (eyes, blush, a shadow). */
  skip?: number[];
}
