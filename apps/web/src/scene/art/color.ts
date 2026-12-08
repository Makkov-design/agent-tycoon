/**
 * Colour for the painted art. Shading in pixel art is a ramp: a handful of shades of one
 * colour, each darker one turned a little towards blue and each lighter one towards warm
 * yellow, the way light and shade look to the eye. Materials pick from their ramp, never
 * from arbitrary blends, so the office keeps a small, coherent palette.
 */

/** The red, green and blue of a 0xRRGGBB colour. */
export function channels(c: number): [number, number, number] {
  return [(c >> 16) & 0xff, (c >> 8) & 0xff, c & 0xff];
}

function pack(r: number, g: number, b: number): number {
  const k = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (k(r) << 16) | (k(g) << 8) | k(b);
}

/** `a` blended towards `b` by `t` in [0, 1]. */
export function mix(a: number, b: number, t: number): number {
  const [ar, ag, ab] = channels(a);
  const [br, bg, bb] = channels(b);
  return pack(ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t);
}

/** Hue in degrees, saturation and lightness in [0, 1]. */
export function toHsl(c: number): [number, number, number] {
  const [r, g, b] = channels(c).map((v) => v / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

export function fromHsl(h: number, s: number, l: number): number {
  const hue = (((h % 360) + 360) % 360) / 360;
  if (s <= 0) return pack(l * 255, l * 255, l * 255);
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    const x = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return pack(f(hue + 1 / 3) * 255, f(hue) * 255, f(hue - 1 / 3) * 255);
}

/** `h` turned towards `target` along the shorter way round, by at most `by` degrees. */
function turn(h: number, target: number, by: number): number {
  const d = ((target - h + 540) % 360) - 180;
  return h + Math.sign(d) * Math.min(Math.abs(d), by);
}

/** Where shadows lean (a cool violet-blue) and where light leans (a warm yellow). */
const COOL = 245;
const WARM = 50;

/**
 * `c` made lighter (`t` > 0) or darker (`t` < 0) by `t` in [-1, 1], hue-shifted the
 * pixel-art way: darker towards cool violet and a touch more saturated, lighter towards
 * warm yellow and a touch less saturated.
 */
export function shade(c: number, t: number): number {
  const [h, s, l] = toHsl(c);
  if (t >= 0) {
    const nl = l + (1 - l) * t * 0.9;
    return fromHsl(turn(h, WARM, 14 * t), Math.max(0, s * (1 - 0.25 * t)), nl);
  }
  const k = -t;
  const nl = l * (1 - k * 0.85);
  return fromHsl(turn(h, COOL, 22 * k), Math.min(1, s + (1 - s) * 0.18 * k + 0.04 * k), nl);
}

/**
 * A ramp of `steps` shades of `base`, darkest first, with `base` itself in the middle.
 * `spread` is how far the ends reach towards black and white (0 to 1).
 */
export function ramp(base: number, steps = 7, spread = 0.62): number[] {
  const mid = Math.floor(steps / 2);
  const out: number[] = [];
  for (let i = 0; i < steps; i++) {
    const t = (i - mid) / Math.max(1, mid);
    out.push(i === mid ? base : shade(base, t * spread));
  }
  return out;
}
