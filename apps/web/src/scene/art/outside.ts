/**
 * The view out of the windows (decision 44), painted pixel by pixel for the hour: the sky
 * from the horizon up, clouds by day, stars at night, the sunrise or sunset glow on the
 * side the sun is, and the town beyond. A garage looks out on trees and roofs, an office
 * on a street of low blocks, a studio on a city of towers whose windows light up at night.
 *
 * The neon theme looks out on a night city instead: packed towers in a violet haze, windows
 * lit in neon colours, signs glowing down their fronts and along their roofs.
 *
 * The view is drawn on the window's own plane, so it leans with the wall like the rest of
 * the room. One canvas per window, repainted by the scene every few minutes.
 */
import type { Daylight } from '../daylight';
import type { OfficePlan, OfficeStyle, WallSide, WindowSpan } from '../iso';
import { facing } from '../lights';
import { CLASSIC } from '../themes';
import type { OfficeTheme } from '../themes';
import { canvasFor } from './canvas';
import type { PixelCanvas } from './canvas';
import { mix } from './color';
import { bayer, cloud, hash } from './noise';
import { PANE_TOP, RECESS, paneShape } from './room';

/** Where the horizon sits, in scene units up the wall, per office (higher floors see more sky). */
const HORIZON: Record<OfficeStyle, number> = { garage: 52, office: 49, studio: 46 };

/** Bands of sky colour, dithered into each other. */
const SKY_BANDS = 9;

/** One building or tree of the town: from where to where along the wall, how tall, how far. */
interface Shape {
  from: number;
  to: number;
  top: number;
  far: boolean;
  seed: number;
  kind: 'block' | 'tree' | 'roof';
}

/**
 * The town seen from one window, left to right along the wall, `u` in tiles. Deterministic:
 * the same window always shows the same street.
 */
function townFor(style: OfficeStyle, side: WallSide, from: number, to: number, neon: boolean): Shape[] {
  const shapes: Shape[] = [];
  const salt = side === 'left' ? 101 : 202;
  const city = neon || style === 'studio';
  const layers: {
    far: boolean;
    min: number;
    max: number;
    wMin: number;
    wMax: number;
    kind: Shape['kind'];
  }[] = neon
    ? [
        { far: true, min: 30, max: 58, wMin: 0.18, wMax: 0.4, kind: 'block' },
        { far: false, min: 14, max: 34, wMin: 0.25, wMax: 0.5, kind: 'block' },
      ]
    : style === 'garage'
      ? [
          { far: true, min: 3, max: 9, wMin: 0.5, wMax: 1, kind: 'roof' },
          { far: false, min: 5, max: 16, wMin: 0.25, wMax: 0.55, kind: 'tree' },
        ]
      : style === 'office'
        ? [
            { far: true, min: 12, max: 26, wMin: 0.3, wMax: 0.6, kind: 'block' },
            { far: false, min: 4, max: 13, wMin: 0.2, wMax: 0.4, kind: 'tree' },
          ]
        : [
            { far: true, min: 22, max: 46, wMin: 0.18, wMax: 0.42, kind: 'block' },
            { far: false, min: 8, max: 24, wMin: 0.3, wMax: 0.6, kind: 'block' },
          ];
  layers.forEach((layer, li) => {
    let u = from - 0.6 - hash(li, 3, salt) * 0.4;
    let i = 0;
    while (u < to + 0.6) {
      const r = hash(Math.floor(u * 7), li, salt + i);
      const w = layer.wMin + (layer.wMax - layer.wMin) * r;
      // Trees and roofs leave gaps; a city is packed.
      const gap = layer.kind === 'block' && city ? 0.02 : hash(i, li, salt + 7) * 0.25;
      shapes.push({
        from: u,
        to: u + w,
        top: layer.min + (layer.max - layer.min) * hash(i, li + 5, salt),
        far: layer.far,
        seed: salt * 31 + li * 7 + i,
        kind: layer.kind,
      });
      u += w + gap;
      i++;
    }
  });
  return shapes;
}

/** The point of the glass plane under scene pixel (px, py): `u` along the wall, `z` up it. */
function glassPoint(side: WallSide, px: number, py: number): [number, number] {
  const sx = px + 0.5;
  const sy = py + 0.5;
  if (side === 'left') {
    const u = -sx / 32 - RECESS;
    return [u, (u - RECESS) * 16 - sy];
  }
  const u = sx / 32 - RECESS;
  return [u, (u - RECESS) * 16 - sy];
}

/**
 * Paints the view out of window `span` at the light of the hour. `minutes` moves the clouds
 * along through the day.
 */
export function paintOutside(
  plan: OfficePlan,
  span: WindowSpan,
  light: Daylight,
  minutes: number,
  theme: OfficeTheme = CLASSIC,
): PixelCanvas {
  const neon = theme.view === 'neon';
  const shape = paneShape(span);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < shape.length; i += 2) {
    x0 = Math.min(x0, shape[i]!);
    x1 = Math.max(x1, shape[i]!);
    y0 = Math.min(y0, shape[i + 1]!);
    y1 = Math.max(y1, shape[i + 1]!);
  }
  const c = canvasFor(x0, y0, x1, y1);
  const style = plan.style;
  const horizon = HORIZON[style];
  const town = townFor(style, span.side, span.from, span.to, neon);
  const sunSide = facing(span.side, light);
  // A low sun on this side paints the sky round the horizon.
  const glow =
    light.sun > 0 || light.elevation > -8 ? sunSide * Math.max(0, 1 - Math.abs(light.elevation - 2) / 16) : 0;
  const drift = minutes / 400;
  const day = 1 - light.lamps;
  const haze = mix(light.horizon, 0xffffff, 0.15 * day);
  const near = neon
    ? mix(mix(0x15162a, 0x3d3f5c, day), light.horizon, 0.15)
    : mix(mix(0x2b3346, 0x6f7d8e, day), light.horizon, 0.2);
  const far = mix(near, haze, 0.55);
  const leaf = mix(mix(0x15201f, 0x4c8048, day), light.horizon, 0.15);
  const roof = mix(mix(0x1d2030, 0x8a5a4a, day), light.horizon, 0.3);
  const ground = mix(
    mix(0x161d24, neon ? 0x2a2b3d : style === 'garage' ? 0x6f9a58 : 0x8a8f96, day),
    light.horizon,
    0.2,
  );
  const cloudLit = mix(
    mix(0xffffff, light.sunColor, 0.35 * (1 - Math.min(1, light.elevation / 25))),
    light.horizon,
    0.2,
  );
  const cloudDark = mix(light.zenith, 0x8890a8, 0.3 + 0.3 * day);
  const top = PANE_TOP + 4;
  const leafEdge = mix(leaf, haze, 0.25);
  const roofTop = mix(roof, haze, 0.35);
  const house = mix(far, haze, 0.15);
  // By day the windows of the town glint with the sky.
  const glint = (wall: number) => mix(wall, light.horizon, 0.3 * day);
  const houseGlint = glint(house);
  const farGlint = glint(far);
  const nearGlint = glint(near);

  // The sky's bands, and what of the town stands in each column (near first), worked out once.
  const bands: number[] = [];
  // The neon city's haze turns the sky violet, the more so at night.
  const haze2 = neon ? 0.15 + 0.35 * (1 - day) : 0;
  for (let b = 0; b <= SKY_BANDS; b++)
    bands.push(
      mix(
        mix(light.horizon, light.zenith, Math.pow(b / SKY_BANDS, 0.8)),
        0x4a2a7a,
        haze2 * (1 - b / (SKY_BANDS * 2)),
      ),
    );
  const stars = neon ? light.stars * 0.35 : light.stars;
  const columns = new Map<number, Shape[]>();
  const standing = (px: number, u: number): Shape[] => {
    let list = columns.get(px);
    if (!list) {
      list = town.filter((s) => !s.far && u >= s.from && u < s.to);
      list.push(...town.filter((s) => s.far && u >= s.from && u < s.to));
      columns.set(px, list);
    }
    return list;
  };

  c.fill(shape, (px, py) => {
    const [u, z] = glassPoint(span.side, px, py);
    const dither = bayer(px, py);
    // The town first: the nearest thing in front wins.
    for (const s of standing(px, u)) {
      const h = horizon + s.top;
      if (s.kind === 'tree') {
        const across = (u - s.from) / (s.to - s.from);
        const round = Math.sqrt(Math.max(0, 1 - (2 * across - 1) ** 2)) * 5;
        const crown = h - 5 + round + (cloud(u * 9, z / 3, s.seed) - 0.5) * 5;
        if (z < crown) return z < crown - 2.5 || dither < 0.6 ? leaf : leafEdge;
        continue;
      }
      if (s.kind === 'roof') {
        const across = (u - s.from) / (s.to - s.from);
        const peak = h - Math.abs(across - 0.5) * 8;
        if (z >= peak) continue;
        if (z > h - 6) return roofTop;
        return lit(u, z, s, light.city * 0.25, house, houseGlint);
      }
      if (z < h) {
        if (neon) return neonTower(u, z, h, s, light.city, day, s.far ? far : near, theme);
        return s.far
          ? lit(u, z, s, light.city * 0.35, far, farGlint)
          : lit(u, z, s, light.city * 0.5, near, nearGlint);
      }
    }
    if (z < horizon) return ground;
    // The sky: bands from the horizon up, dithered into each other.
    const t = Math.min(1, (z - horizon) / (top - horizon));
    let sky = bands[Math.min(SKY_BANDS, Math.floor(t * SKY_BANDS + dither))]!;
    if (glow > 0.02) {
      const g = glow * Math.max(0, 1 - (z - horizon) / 34);
      sky = mix(sky, light.sunColor, (Math.floor(g * 6 + dither) / 6) * 0.75);
    }
    // Clouds drift by during the day; at night they are dark shapes against the stars.
    if (z > horizon + 6 && cloud(u * 1.3 + drift, z / 8, 17) > 0.6) {
      const under = cloud(u * 1.3 + drift, (z - 2) / 8, 17) <= 0.6;
      const body = day > 0.3 ? cloudLit : cloudDark;
      return under ? mix(body, light.zenith, 0.25) : body;
    }
    if (stars > 0.05 && z > horizon + 10 && hash(px, py, 77) > 1 - 0.014 * stars) {
      return mix(sky, 0xffffff, 0.45 + 0.5 * hash(px, py, 78) * stars);
    }
    return sky;
  });
  return c;
}

/**
 * A building's wall with its rows of windows: by day a glint of the sky, at night some
 * of them lit (`share` of them), more of them the later the evening.
 */
function lit(u: number, z: number, s: Shape, share: number, wall: number, glint: number): number {
  const col = Math.floor(u * 32);
  const row = Math.floor(z);
  const inWindow =
    col % 3 !== 0 && row % 4 !== 0 && row % 4 !== 3 && (u - s.from) * 32 > 1 && (s.to - u) * 32 > 1;
  if (!inWindow) return wall;
  const cell = hash(Math.floor(col / 3), Math.floor(row / 4), s.seed);
  if (cell < share) return cell < share * 0.3 ? 0xcfe6ff : 0xffd486;
  return glint;
}

/** Window colours of the neon city. */
const NEON_WINDOWS = [0x2ee6ff, 0xff3fd2, 0xb48cff, 0xfff1c0];

/**
 * A tower of the neon city: rows of windows, a fair share lit in neon colours even by day,
 * a glowing line along the roof and, on some, a sign down the front.
 */
function neonTower(
  u: number,
  z: number,
  h: number,
  s: Shape,
  city: number,
  day: number,
  wall: number,
  theme: OfficeTheme,
): number {
  const signs = theme.neon ?? { left: 0xff3fd2, right: 0x2ee6ff };
  const glowAt = 0.55 + 0.45 * (1 - day);
  const across = (u - s.from) * 32;
  const width = (s.to - s.from) * 32;
  // The roof line.
  if (z > h - 1.5 && !s.far) return mix(wall, signs.right, glowAt);
  // A sign down the front of some towers, a few pixels in from the left.
  if (!s.far && hash(s.seed, 3, 9) > 0.5 && across > 2 && across < 4 && z > h - 18 && z < h - 4) {
    const color = hash(s.seed, 4, 9) > 0.5 ? signs.left : signs.right;
    // Letters: the sign flickers off for a pixel row here and there.
    return Math.floor(z) % 3 === 0 ? mix(wall, color, glowAt * 0.5) : mix(wall, color, glowAt);
  }
  const col = Math.floor(across);
  const row = Math.floor(z);
  const inWindow = col % 3 !== 0 && row % 3 !== 0 && across > 1 && width - across > 1;
  if (!inWindow) return wall;
  const cell = hash(Math.floor(col / 3), Math.floor(row / 3), s.seed);
  const share = 0.2 + 0.5 * city;
  if (cell < share) {
    const color =
      NEON_WINDOWS[
        Math.floor(hash(Math.floor(col / 3), Math.floor(row / 3), s.seed + 1) * NEON_WINDOWS.length)
      ]!;
    return mix(wall, color, (s.far ? 0.45 : 0.7) * (0.6 + 0.4 * (1 - day)));
  }
  return mix(wall, 0x000000, 0.15);
}
