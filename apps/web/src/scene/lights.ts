/**
 * Where the light in the office comes from (decision 44): the sun through the windows,
 * the sky's glow in front of them, and the lamps that stay on at night. Plain geometry in
 * scene coordinates, free of Pixi so it can be unit-tested; `lighting.ts` draws it.
 */
import { PANE_BOTTOM, PANE_TOP } from './art/room';
import type { Daylight } from './daylight';
import { toScreen, WALL_H } from './iso';
import type { OfficePlan, WallSide, WindowSpan } from './iso';
import { CLASSIC } from './themes';
import type { OfficeTheme } from './themes';

/** Scene units of height per tile of floor: how far a ray falls while it crosses a tile. */
const Z_PER_TILE = 32;
/** One pixel across an isometric axis, in tiles (as in `art/room.ts`). */
const P = 1 / 32;

/** A patch of sunlight on the floor: a polygon (flat x, y pairs, scene units) and how bright. */
export interface SunPatch {
  points: number[];
  strength: number;
}

/** A soft round light: where (scene units), how far it reaches across, its colour and strength. */
export interface Glow {
  x: number;
  y: number;
  radius: number;
  color: number;
  strength: number;
}

/**
 * The glass of a window as its four panes, split by the sash bars the way `art/room.ts`
 * paints them: [from, to] along the wall and [bottom, top] up it.
 */
export function panesOf(span: WindowSpan): [number, number, number, number][] {
  const mid = (span.from + span.to) / 2;
  const transom = PANE_BOTTOM + (PANE_TOP - PANE_BOTTOM) * 0.68;
  const u = [
    [span.from + 2 * P, mid - P],
    [mid + P, span.to - 2 * P],
  ];
  const z = [
    [PANE_BOTTOM + 2, transom - 1],
    [transom + 1, PANE_TOP - 2],
  ];
  return u.flatMap(([u0, u1]) =>
    z.map(([z0, z1]) => [u0!, u1!, z0!, z1!] as [number, number, number, number]),
  );
}

/** How squarely the sun faces a wall's windows, 0 to 1. */
export function facing(side: WallSide, light: Daylight): number {
  const angle = (light.azimuth * Math.PI) / 2;
  return Math.max(0, side === 'left' ? Math.cos(angle) : Math.sin(angle));
}

/**
 * The patches of sunlight the windows throw on the floor: each pane's glass followed along
 * the sun's rays down to the floor, cut to the room. Low sun throws long patches, high sun
 * short ones; the morning sun comes in through the left wall, the evening sun the right.
 */
export function sunPatches(plan: OfficePlan, light: Daylight): SunPatch[] {
  if (light.sun <= 0.01 || light.elevation <= 0.5) return [];
  const slope = Math.tan((light.elevation * Math.PI) / 180);
  const angle = (light.azimuth * Math.PI) / 2;
  const hx = Math.cos(angle);
  const hy = Math.sin(angle);
  const patches: SunPatch[] = [];
  for (const span of plan.windows) {
    const strength = light.sun * facing(span.side, light);
    if (strength < 0.03) continue;
    for (const [u0, u1, z0, z1] of panesOf(span)) {
      const corners: [number, number][] = [
        [u0, z0],
        [u1, z0],
        [u1, z1],
        [u0, z1],
      ];
      const floor = corners.map(([u, z]): [number, number] => {
        const d = z / Z_PER_TILE / slope;
        return span.side === 'left' ? [d * hx, u + d * hy] : [u + d * hx, d * hy];
      });
      const inside = clipToRect(floor, plan.width, plan.height);
      if (inside.length < 3) continue;
      patches.push({
        points: inside.flatMap(([x, y]) => {
          const s = toScreen(x, y);
          return [s.sx, s.sy];
        }),
        strength,
      });
    }
  }
  return patches;
}

/** The sky's own light on the floor in front of each window. */
export function windowGlows(plan: OfficePlan): Glow[] {
  return plan.windows.map((span) => {
    const along = (span.from + span.to) / 2;
    const at = span.side === 'left' ? toScreen(1.4, along) : toScreen(along, 1.4);
    return { x: at.sx, y: at.sy, radius: 70 + (span.to - span.from) * 24, color: 0xffffff, strength: 1 };
  });
}

/** Lights that stay on at night: the coffee corner, the cooler, the server racks, the door. */
export function roomLamps(plan: OfficePlan, t: OfficeTheme = CLASSIC): Glow[] {
  const lamps: Glow[] = [];
  for (const f of plan.furniture) {
    const at = toScreen(f.x + 0.5, f.y + 0.5);
    if (f.kind === 'coffee')
      lamps.push({ x: at.sx, y: at.sy, radius: 90, color: t.light.coffee, strength: 0.75 });
    else if (f.kind === 'cooler')
      lamps.push({ x: at.sx, y: at.sy, radius: 50, color: 0x8cc8ff, strength: 0.45 });
    else if (f.kind === 'rack')
      lamps.push({ x: at.sx, y: at.sy, radius: 60, color: 0x6cf0b4, strength: 0.4 });
  }
  const door = toScreen(plan.door.tile.x + 0.5, plan.door.tile.y + 0.5);
  lamps.push({ x: door.sx, y: door.sy, radius: 70, color: 0xffc98a, strength: 0.5 });
  return lamps;
}

/** Tiles between two glows along a neon tube. */
const TUBE_STEP = 1.5;

/**
 * The light of a theme's neon tubes (none in a theme without them): a row of glows on the
 * floor along the foot of each back wall, and on the wall under the cove light at its top,
 * in the wall's colour. Full strength; the hour scales it (`ThemeLight.neonDay`, `neonNight`).
 */
export function neonGlows(plan: OfficePlan, t: OfficeTheme): Glow[] {
  const neon = t.neon;
  if (!neon) return [];
  const glows: Glow[] = [];
  for (const side of ['left', 'right'] as const) {
    const color = side === 'left' ? neon.left : neon.right;
    const length = side === 'left' ? plan.height : plan.width;
    const n = Math.max(1, Math.round(length / TUBE_STEP));
    for (let i = 0; i < n; i++) {
      const u = ((i + 0.5) * length) / n;
      const foot = side === 'left' ? toScreen(0.3, u) : toScreen(u, 0.3);
      glows.push({ x: foot.sx, y: foot.sy, radius: 56, color, strength: 0.7 });
      const top = side === 'left' ? toScreen(0, u) : toScreen(u, 0);
      glows.push({ x: top.sx, y: top.sy - WALL_H + 14, radius: 64, color, strength: 0.5 });
    }
  }
  return glows;
}

/** A polygon cut to the rectangle [0, w] × [0, h] (Sutherland–Hodgman). */
export function clipToRect(points: [number, number][], w: number, h: number): [number, number][] {
  let out = points;
  const edges: ((p: [number, number]) => number)[] = [
    (p) => p[0],
    (p) => w - p[0],
    (p) => p[1],
    (p) => h - p[1],
  ];
  for (const inside of edges) {
    const next: [number, number][] = [];
    for (let i = 0; i < out.length; i++) {
      const a = out[i]!;
      const b = out[(i + 1) % out.length]!;
      const da = inside(a);
      const db = inside(b);
      if (da >= 0) next.push(a);
      if (da >= 0 !== db >= 0) {
        const t = da / (da - db);
        next.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    out = next;
    if (out.length === 0) break;
  }
  return out;
}
