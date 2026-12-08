/**
 * A pixel canvas: the office's drawings are painted here pixel by pixel, the way a pixel
 * artist works, then uploaded once into the atlas. One pixel is one scene unit (`TEXEL`).
 *
 * Every pixel also carries a tag saying which part painted it (nothing, a shadow, or a
 * numbered part), so finishing passes can find edges: the silhouette gets a darker
 * outline, the front edges of a top get a light rim.
 */
import { mix, shade } from './color';

/** Tag of a pixel nothing painted. */
export const EMPTY = 0;
/** Tag of a contact shadow: drawn under things, never outlined. */
export const SHADOW = 1;
/** The first tag for parts. */
export const PART = 2;

/** A flat colour, or a function giving the colour of a pixel (-1 leaves it unpainted). */
export type Paint = number | ((px: number, py: number) => number);

/** A rectangle in scene units. */
export interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Painted pixels ready to upload: where they sit and their premultiplied RGBA bytes. */
export interface Pixels {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  rgba(): Uint8Array;
}

/** The ink of outlines: a deep violet-brown that sits well with every material. */
export const OUTLINE_INK = 0x241b2b;

export class PixelCanvas implements Pixels {
  readonly color: Uint32Array;
  readonly alpha: Float32Array;
  readonly tags: Uint16Array;
  private nextTag = PART;

  /** A canvas covering scene units [left, left + width) × [top, top + height). */
  constructor(
    readonly left: number,
    readonly top: number,
    readonly width: number,
    readonly height: number,
  ) {
    const n = Math.max(0, width * height);
    this.color = new Uint32Array(n);
    this.alpha = new Float32Array(n);
    this.tags = new Uint16Array(n);
  }

  /** Reserves `count` consecutive part tags and returns the first. */
  tag(count = 1): number {
    const first = this.nextTag;
    this.nextTag += count;
    return first;
  }

  /** The index of scene pixel (px, py), or -1 outside the canvas. */
  index(px: number, py: number): number {
    const x = Math.floor(px) - this.left;
    const y = Math.floor(py) - this.top;
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return -1;
    return y * this.width + x;
  }

  tagAt(px: number, py: number): number {
    const i = this.index(px, py);
    return i < 0 ? EMPTY : this.tags[i]!;
  }

  colorAt(px: number, py: number): number {
    const i = this.index(px, py);
    return i < 0 ? 0 : this.color[i]!;
  }

  alphaAt(px: number, py: number): number {
    const i = this.index(px, py);
    return i < 0 ? 0 : this.alpha[i]!;
  }

  /** Paints one pixel over what is there (source-over). */
  put(px: number, py: number, color: number, alpha = 1, tag = PART): void {
    const i = this.index(px, py);
    if (i < 0 || alpha <= 0) return;
    if (alpha >= 1) {
      this.color[i] = color;
      this.alpha[i] = 1;
      this.tags[i] = tag;
      return;
    }
    const da = this.alpha[i]!;
    const out = alpha + da * (1 - alpha);
    this.color[i] = da <= 0 ? color : mix(this.color[i]!, color, alpha / out);
    this.alpha[i] = out;
    if (this.tags[i] === EMPTY) this.tags[i] = tag;
  }

  /** Makes a pixel transparent again (a hole for something behind to show through). */
  clear(px: number, py: number): void {
    const i = this.index(px, py);
    if (i < 0) return;
    this.alpha[i] = 0;
    this.tags[i] = EMPTY;
  }

  /** Replaces the colour of a painted pixel, keeping its opacity and tag. */
  recolor(px: number, py: number, color: number): void {
    const i = this.index(px, py);
    if (i >= 0 && this.alpha[i]! > 0) this.color[i] = color;
  }

  /**
   * Fills a polygon (flat x, y pairs in scene units). A pixel is inside when its centre
   * is, so shapes sharing an edge share no pixels and leave no gaps, and isometric edges
   * come out as clean two-pixel steps.
   */
  fill(points: readonly number[], paint: Paint, tag = PART, alpha = 1): void {
    const n = points.length / 2;
    if (n < 3) return;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 1; i < points.length; i += 2) {
      minY = Math.min(minY, points[i]!);
      maxY = Math.max(maxY, points[i]!);
    }
    const y0 = Math.max(this.top, Math.floor(minY));
    const y1 = Math.min(this.top + this.height - 1, Math.ceil(maxY));
    const xs: number[] = [];
    for (let py = y0; py <= y1; py++) {
      const yc = py + 0.5;
      xs.length = 0;
      for (let i = 0; i < n; i++) {
        const ax = points[i * 2]!;
        const ay = points[i * 2 + 1]!;
        const j = (i + 1) % n;
        const bx = points[j * 2]!;
        const by = points[j * 2 + 1]!;
        if ((ay <= yc && by > yc) || (by <= yc && ay > yc)) xs.push(ax + ((yc - ay) / (by - ay)) * (bx - ax));
      }
      xs.sort((a, b) => a - b);
      const row = (py - this.top) * this.width - this.left;
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const from = Math.max(this.left, Math.ceil(xs[k]! - 0.5));
        const to = Math.min(this.left + this.width - 1, Math.ceil(xs[k + 1]! - 0.5) - 1);
        for (let px = from; px <= to; px++) {
          const c = typeof paint === 'number' ? paint : paint(px, py);
          if (c < 0) continue;
          if (alpha >= 1) {
            // The common case, inline: an opaque pixel replaces what was there.
            const i = row + px;
            this.color[i] = c;
            this.alpha[i] = 1;
            this.tags[i] = tag;
          } else {
            this.put(px, py, c, alpha, tag);
          }
        }
      }
    }
  }

  /** Fills the pixels of an axis-aligned rectangle. */
  rect(x: number, y: number, w: number, h: number, paint: Paint, tag = PART, alpha = 1): void {
    const x0 = Math.round(x);
    const y0 = Math.round(y);
    for (let py = y0; py < y0 + Math.round(h); py++) {
      for (let px = x0; px < x0 + Math.round(w); px++) {
        const c = typeof paint === 'number' ? paint : paint(px, py);
        if (c >= 0) this.put(px, py, c, alpha, tag);
      }
    }
  }

  /** Fills an ellipse centred on (cx, cy) with half-axes rx, ry. */
  ellipse(cx: number, cy: number, rx: number, ry: number, paint: Paint, tag = PART, alpha = 1): void {
    for (let py = Math.floor(cy - ry); py <= Math.ceil(cy + ry); py++) {
      for (let px = Math.floor(cx - rx); px <= Math.ceil(cx + rx); px++) {
        const dx = (px + 0.5 - cx) / rx;
        const dy = (py + 0.5 - cy) / ry;
        if (dx * dx + dy * dy > 1) continue;
        const c = typeof paint === 'number' ? paint : paint(px, py);
        if (c >= 0) this.put(px, py, c, alpha, tag);
      }
    }
  }

  /** A one-pixel line from (x0, y0) to (x1, y1), Bresenham's way. */
  line(x0: number, y0: number, x1: number, y1: number, paint: Paint, tag = PART, alpha = 1): void {
    let x = Math.round(x0);
    let y = Math.round(y0);
    const ex = Math.round(x1);
    const ey = Math.round(y1);
    const dx = Math.abs(ex - x);
    const dy = -Math.abs(ey - y);
    const sx = x < ex ? 1 : -1;
    const sy = y < ey ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      const c = typeof paint === 'number' ? paint : paint(x, y);
      if (c >= 0) this.put(x, y, c, alpha, tag);
      if (x === ex && y === ey) return;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y += sy;
      }
    }
  }

  /**
   * An isometric line: two pixels across for every pixel down (or up), the clean
   * stair-step pixel artists use for edges in this projection. `dir` is +1 for lines
   * running down to the right, -1 for lines running up to the right.
   */
  isoLine(x: number, y: number, length: number, dir: 1 | -1, paint: Paint, tag = PART, alpha = 1): void {
    for (let i = 0; i < length; i++) {
      const px = Math.round(x) + i;
      const py = Math.round(y) + dir * Math.floor(i / 2);
      const c = typeof paint === 'number' ? paint : paint(px, py);
      if (c >= 0) this.put(px, py, c, alpha, tag);
    }
  }

  /** Whether a pixel counts as solid for outlines: painted by a part, not a shadow. */
  private solid(i: number): boolean {
    return this.tags[i]! >= PART && this.alpha[i]! > 0.5;
  }

  /**
   * The pixel artist's "selective outline": every solid pixel on the silhouette is pulled
   * towards the outline ink, more on the shadowed sides (below, left) than on the lit
   * top. Only parts tagged `from` and later are outlined; the canvas size stays the same.
   */
  outline(from = PART, strength = 1): void {
    const { width: w, height: h } = this;
    const edits: [number, number][] = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!this.solid(i) || this.tags[i]! < from) continue;
        const up = y > 0 && this.solid(i - w);
        const down = y < h - 1 && this.solid(i + w);
        const left = x > 0 && this.solid(i - 1);
        const right = x < w - 1 && this.solid(i + 1);
        if (up && down && left && right) continue;
        const t = !down || !left ? 0.62 : !right ? 0.5 : 0.36;
        edits.push([i, mix(this.color[i]!, OUTLINE_INK, Math.min(1, t * strength))]);
      }
    }
    for (const [i, c] of edits) this.color[i] = c;
  }

  /** Pixel bounds [x0, x1) × [y0, y1) in canvas indices for scene rect, clamped (all of it by default). */
  private span(r?: Bounds): [number, number, number, number] {
    if (!r) return [0, this.width, 0, this.height];
    return [
      Math.max(0, Math.floor(r.x0) - this.left - 1),
      Math.min(this.width, Math.ceil(r.x1) - this.left + 1),
      Math.max(0, Math.floor(r.y0) - this.top - 1),
      Math.min(this.height, Math.ceil(r.y1) - this.top + 1),
    ];
  }

  /**
   * Lights the pixels of part `top` that sit right above one of `below`: the bright rim
   * where a top meets the faces under it. `within` limits the search to where the parts are.
   */
  rim(top: number, below: readonly number[], amount = 0.35, within?: Bounds): void {
    const w = this.width;
    const [x0, x1, y0, y1] = this.span(within);
    const edits: [number, number][] = [];
    for (let y = y0; y < Math.min(y1, this.height - 1); y++) {
      for (let x = x0; x < x1; x++) {
        const i = y * w + x;
        if (this.tags[i] !== top) continue;
        if (below.includes(this.tags[i + w]!)) edits.push([i, shade(this.color[i]!, amount)]);
      }
    }
    for (const [i, c] of edits) this.color[i] = c;
  }

  /**
   * Lights the pixels of part `a` that sit right left of part `b`: the edge where two
   * faces meet catches the light.
   */
  seam(a: number, b: number, amount = 0.18, within?: Bounds): void {
    const w = this.width;
    const [x0, x1, y0, y1] = this.span(within);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < Math.min(x1, w - 1); x++) {
        const i = y * w + x;
        if (this.tags[i] === a && this.tags[i + 1] === b) this.color[i] = shade(this.color[i]!, amount);
      }
    }
  }

  /** The pixels as premultiplied RGBA bytes, ready to upload as a texture. */
  rgba(): Uint8Array {
    const out = new Uint8Array(this.width * this.height * 4);
    for (let i = 0; i < this.color.length; i++) {
      const a = this.alpha[i]!;
      if (a <= 0) continue;
      const c = this.color[i]!;
      const o = i * 4;
      out[o] = Math.round(((c >> 16) & 0xff) * a);
      out[o + 1] = Math.round(((c >> 8) & 0xff) * a);
      out[o + 2] = Math.round((c & 0xff) * a);
      out[o + 3] = Math.round(a * 255);
    }
    return out;
  }
}

/** A canvas just big enough for scene units [x0, x1) × [y0, y1), with whole-pixel edges. */
export function canvasFor(x0: number, y0: number, x1: number, y1: number): PixelCanvas {
  const left = Math.floor(x0);
  const top = Math.floor(y0);
  return new PixelCanvas(left, top, Math.ceil(x1) - left, Math.ceil(y1) - top);
}
