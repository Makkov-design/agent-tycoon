/**
 * The room itself, painted pixel by pixel: the floor with its slab, and the two back walls
 * with their windows, door and the things hanging on them.
 *
 * The walls have thickness: their cut tops show, the windows and the door sit back in
 * the wall with a sill and a reveal, and the panes are holes. The view outside is painted
 * behind the wall (`outside.ts`, in the shape of `paneShape`) and changes with the hour.
 */
import { WALL_H } from '../iso';
import type { OfficePlan, WallSide, WindowSpan } from '../iso';
import { darken } from '../palette';
import { CLASSIC } from '../themes';
import type { FloorKind as MainFloor, OfficeTheme, RoomLook } from '../themes';
import { PART, canvasFor } from './canvas';
import type { PixelCanvas } from './canvas';
import { mix } from './color';
import { brushed, concrete, planks, plaster, weave, woodGrain } from './materials';
import { cloud, hash } from './noise';
import { box, face, material, pick, project } from './solid';
import type { Material } from './solid';

/** How deep the floor slab under the room is, in scene units. */
export const SLAB = 14;
/** Wall thickness, in tiles. */
export const WALL_T = 0.16;
/** How far panes and the door sit back in the wall, in tiles. */
export const RECESS = 0.1;
/** One pixel across an isometric axis, in tiles. */
const P = 1 / 32;
/** Window panes run between these heights. */
export const PANE_BOTTOM = 40;
export const PANE_TOP = 95;

// ---------------------------------------------------------------- floor

type FloorKind = MainFloor | 'carpet' | 'tiles' | 'checker';

interface FloorPart {
  kind: FloorKind;
  m: Material;
  alt?: Material;
  room?: { x: number; y: number; w: number; h: number };
}

function floorParts(plan: OfficePlan, t: OfficeTheme): { main: FloorPart; rooms: FloorPart[] } {
  const room = t.rooms[plan.style];
  const main: FloorPart =
    room.floor === 'concrete'
      ? { kind: 'concrete', m: material(room.floorA, { grain: concrete(1), spread: 0.45, top: 3 }) }
      : room.floor === 'planksX'
        ? {
            kind: 'planksX',
            m: material(room.floorA, { grain: planks('x', 0.25, 1.6, 3), spread: 0.5, top: 3 }),
          }
        : room.floor === 'planksY'
          ? {
              kind: 'planksY',
              m: material(room.floorA, { grain: planks('y', 0.2, 2, 5), spread: 0.45, top: 3 }),
            }
          : {
              kind: 'grid',
              m: material(room.floorA, { grain: concrete(2, 0.2), spread: 0.45, top: 3 }),
              alt: material(mix(t.neon?.right ?? room.floorA, room.floorA, 0.45), { spread: 0.3, top: 3 }),
            };
  const rooms: FloorPart[] = plan.rooms.map((r) => {
    const [a, b] = t.roomFloors[r.name];
    if (r.name === 'meeting')
      return { kind: 'carpet', m: material(a, { grain: weave(6), spread: 0.45, top: 3 }), room: r };
    if (r.name === 'lab')
      return { kind: 'tiles', m: material(a, { grain: concrete(4, 0.3), spread: 0.4, top: 3 }), room: r };
    return {
      kind: 'checker',
      m: material(a, { spread: 0.35, top: 3 }),
      alt: material(darken(b, 0.06), { spread: 0.35, top: 3 }),
      room: r,
    };
  });
  return { main, rooms };
}

/** The material `floorLevel` last picked (a checker alternates); kept here so no pixel allocates. */
let picked: Material | null = null;

/** The floor's level at room point (x, y) for one part, before contact shading; sets `picked`. */
function floorLevel(part: FloorPart, x: number, y: number, px: number, py: number): number {
  const m = part.m;
  picked = m;
  const grain = m.grain ? m.grain(x, y, 0, 'top', px, py) : 0;
  switch (part.kind) {
    case 'concrete': {
      // Expansion joints every two tiles.
      const jx = x / 2 - Math.floor(x / 2) < P / 2;
      const jy = y / 2 - Math.floor(y / 2) < P / 2;
      return m.top + grain - (jx || jy ? 1.1 : 0);
    }
    case 'carpet': {
      const r = part.room!;
      const edge = Math.min(x - r.x, y - r.y, r.x + r.w - x, r.y + r.h - y);
      const border = edge > 0.18 && edge < 0.3 ? -0.9 : edge <= 0.18 ? -0.4 : 0;
      return m.top + grain + border;
    }
    case 'tiles': {
      const gx = (x * 2) % 1 < P * 2;
      const gy = (y * 2) % 1 < P * 2;
      return (
        m.top + grain - (gx || gy ? 1.2 : 0) + (hash(Math.floor(x * 2), Math.floor(y * 2), 4) - 0.5) * 0.4
      );
    }
    case 'grid': {
      // Glossy tiles with dark seams; every second seam glows, and a soft sheen runs across.
      const fx = x - Math.floor(x);
      const fy = y - Math.floor(y);
      const sx = fx < P;
      const sy = fy < P;
      if (sx || sy) {
        if ((sx && Math.floor(x) % 2 === 0) || (sy && Math.floor(y) % 2 === 0)) {
          picked = part.alt!;
          return part.alt!.top;
        }
        return m.top - 1.4;
      }
      return m.top + grain * 0.5 + ((x + y) % 2 < 0.12 ? 0.6 : 0) - (fx < 2 * P || fy < 2 * P ? 0.4 : 0);
    }
    case 'checker': {
      const cx = Math.floor(x * 2);
      const cy = Math.floor(y * 2);
      const mm = (cx + cy) % 2 === 0 ? m : part.alt!;
      picked = mm;
      const gx = (x * 2) % 1 < P * 2;
      const gy = (y * 2) % 1 < P * 2;
      return mm.top - (gx || gy ? 0.9 : 0);
    }
    default:
      return m.top + grain;
  }
}

/**
 * The main floor repeats every `CELL` tiles both ways: in a big office one cell is painted
 * pixel by pixel and copied across the room, which is the same picture for a fraction of
 * the work (its grains and planks are made to repeat at that size).
 */
export const CELL = 8;
/** How far from the back walls the floor darkens. */
const FLOOR_AO = 0.4;

/** One cell of a floor part, with half a tile more all round. */
function paintCell(part: FloorPart): PixelCanvas {
  const lo = -0.5;
  const size = CELL + 1;
  const [lx] = project(lo, lo + size, 0);
  const [rx] = project(lo + size, lo, 0);
  const [, ty] = project(lo, lo, 0);
  const [, by] = project(lo + size, lo + size, 0);
  const c = canvasFor(lx - 1, ty - 1, rx + 1, by + 1);
  face(
    c,
    [lo, lo, 0],
    [size, 0, 0],
    [0, size, 0],
    (u, v, px, py) => {
      const l = floorLevel(part, lo + u * size, lo + v * size, px, py);
      return pick(picked!, l, px, py);
    },
    PART,
  );
  return c;
}

/** The floor of the whole office and the slab under its front edges, as one canvas. */
export function paintFloor(plan: OfficePlan, t: OfficeTheme = CLASSIC): PixelCanvas {
  const { width: w, height: h } = plan;
  const room = t.rooms[plan.style];
  const [lx] = project(-WALL_T, h, 0);
  const [rx] = project(w, -WALL_T, 0);
  const [, by] = project(w, h, -SLAB);
  const c = canvasFor(lx - 2, -2, rx + 2, by + 2);
  const { main, rooms } = floorParts(plan, t);
  // Which floor each tile has.
  const at: FloorPart[] = new Array(w * h).fill(main);
  for (const part of rooms) {
    const r = part.room!;
    for (let y = r.y; y < r.y + r.h && y < h; y++)
      for (let x = r.x; x < r.x + r.w && x < w; x++) at[y * w + x] = part;
  }
  const stain = plan.style === 'garage' && room.floor === 'concrete' ? { x: w - 1.6, y: h - 2.4 } : null;
  // A small room is quicker painted directly than through a cell.
  const cell = !stain && w * h >= 2 * (CELL + 1) * (CELL + 1) ? paintCell(main) : null;
  const top = c.tag();
  face(
    c,
    [0, 0, 0],
    [w, 0, 0],
    [0, h, 0],
    (u, v, px, py) => {
      const x = u * w;
      const y = v * h;
      const part = at[Math.min(h - 1, Math.floor(y)) * w + Math.min(w - 1, Math.floor(x))]!;
      const d = Math.min(x, y);
      if (cell && part === main && d >= FLOOR_AO) {
        // The same pixel of the painted cell: whole cells apart is a whole number of pixels.
        const kx = Math.floor(x / CELL);
        const ky = Math.floor(y / CELL);
        return cell.colorAt(px - (kx - ky) * CELL * 32, py - (kx + ky) * CELL * 16);
      }
      let l = floorLevel(part, x, y, px, py);
      const m = picked!;
      // The floor darkens where it meets the walls.
      if (d < FLOOR_AO) l -= Math.pow(1 - d / FLOOR_AO, 1.6) * 1.3;
      if (stain) {
        const s = Math.hypot((x - stain.x) * 1.4, y - stain.y) - cloud(x * 3, y * 3, 7) * 0.5;
        if (s < 0.45) l -= s < 0.25 ? 1.3 : 0.7;
      }
      return pick(m, l, px, py);
    },
    top,
  );
  // The slab: the floor's edge, then the structure under it.
  const edge = material(main.m.ramp[3]!, { spread: 0.5 });
  const body = material(darken(room.floorEdge, 0.25), { grain: concrete(9, 0.5), spread: 0.5 });
  const slab = (x: number, y: number, z: number, f: 'left' | 'right', px: number, py: number) => {
    const depth = -z;
    const sideL = f === 'left' ? 0 : 0.7;
    if (depth < 1) return pick(edge, 4.2 - sideL, px, py);
    if (depth < 4)
      return pick(
        edge,
        2.6 - sideL + (main.kind.startsWith('planks') && hash(px >> 2, 1, 3) > 0.8 ? -0.6 : 0),
        px,
        py,
      );
    let l = 2.4 - sideL + (body.grain ? body.grain(x, y, z, f, px, py) : 0);
    if (depth > SLAB - 2) l -= 1;
    return pick(body, l, px, py);
  };
  const s = c.tag(2);
  face(
    c,
    [-WALL_T, h, -SLAB],
    [w + WALL_T, 0, 0],
    [0, 0, SLAB],
    (u, v, px, py) => slab(-WALL_T + u * (w + WALL_T), h, -SLAB + v * SLAB, 'left', px, py),
    s,
  );
  face(
    c,
    [w, -WALL_T, -SLAB],
    [0, h + WALL_T, 0],
    [0, 0, SLAB],
    (u, v, px, py) => slab(w, -WALL_T + u * (h + WALL_T), -SLAB + v * SLAB, 'right', px, py),
    s + 1,
  );
  c.seam(s, s + 1, 0.2, {
    x0: project(w, h, 0)[0] - 2,
    x1: project(w, h, 0)[0] + 2,
    y0: project(w, h, 0)[1] - 2,
    y1: project(w, h, -SLAB)[1] + 2,
  });
  return c;
}

// ---------------------------------------------------------------- walls

/** Room point at `along` tiles on wall `side`, `depth` tiles into it, `z` up. */
function wallPoint(side: WallSide, along: number, z: number, depth = 0): [number, number, number] {
  return side === 'left' ? [-depth, along, z] : [along, -depth, z];
}

/**
 * Fills the rectangle [u0, u1] × [z0, z1] of wall `side` (`depth` tiles into the wall,
 * negative stands out into the room), calling `shade` with the wall position of each pixel.
 */
function wallFace(
  c: PixelCanvas,
  side: WallSide,
  u0: number,
  u1: number,
  z0: number,
  z1: number,
  shadeAt: (u: number, z: number, px: number, py: number) => number,
  tag: number,
  depth = 0,
): void {
  const p = wallPoint(side, u0, z0, depth);
  const a: [number, number, number] = side === 'left' ? [0, u1 - u0, 0] : [u1 - u0, 0, 0];
  face(
    c,
    p,
    a,
    [0, 0, z1 - z0],
    (u, v, px, py) => shadeAt(u0 + u * (u1 - u0), z0 + v * (z1 - z0), px, py),
    tag,
  );
}

interface WallStyle {
  /** The wall's colour, with its quiet plaster grain. */
  plaster: Material;
  /** Shade of the lower part, if it differs (wainscot, block wall). */
  lower?: (u: number, z: number, px: number, py: number) => number;
  /** Whether `lower` covers the whole wall (blocks, panels) rather than up to the rail. */
  full?: boolean;
}

function wallStyles(room: RoomLook): Record<WallSide, WallStyle> {
  const make = (side: WallSide): WallStyle => {
    const base = side === 'left' ? room.wallLeft : room.wallRight;
    const plasterM = material(base, { grain: plaster(side === 'left' ? 2 : 3, 0.6), spread: 0.45 });
    if (room.walls === 'panels') {
      // Smooth panels half a tile wide, a seam across at shoulder height, lit on one edge.
      const panel = material(base, { grain: plaster(side === 'left' ? 2 : 3, 0.3), spread: 0.45 });
      return {
        plaster: panel,
        full: true,
        lower: (u, z, px, py) => {
          const f = (u * 2) % 1;
          let l = 3 + (panel.grain ? panel.grain(u, 0, z, side === 'left' ? 'right' : 'left', px, py) : 0);
          l += (z / WALL_H - 0.55) * 0.8;
          if (f < P * 2 || Math.abs(z - 64) < 1) l -= 1.3;
          else if (f < P * 4 || Math.abs(z - 66) < 1) l += 0.5;
          if (u < 0.45) l -= Math.pow(1 - u / 0.45, 1.5) * 0.9;
          return pick(panel, l, px, py);
        },
      };
    }
    if (room.walls === 'blocks') {
      // Bare blocks: staggered courses, mortar lines, a tone per block.
      const blocks = material(base, { grain: concrete(side === 'left' ? 5 : 6, 0.3), spread: 0.45 });
      return {
        plaster: blocks,
        full: true,
        lower: (u, z, px, py) => {
          const course = Math.floor(z / 15);
          const off = course % 2 === 0 ? 0 : 0.25;
          const along = u + off;
          const block = Math.floor(along / 0.5);
          let l = 3 + (blocks.grain ? blocks.grain(u, 0, z, side === 'left' ? 'right' : 'left', px, py) : 0);
          l += (hash(block, course, side === 'left' ? 1 : 2) - 0.5) * 0.5;
          if (z - course * 15 < 1.2 || along - block * 0.5 < P) l -= 1;
          else if (z - course * 15 > 13.6) l += 0.5;
          return pick(blocks, l, px, py);
        },
      };
    }
    if (room.walls === 'beadboard') {
      // Beadboard wainscot under a chair rail.
      const panel = material(darken(base, 0.1), { grain: plaster(8, 0.4), spread: 0.45 });
      return {
        plaster: plasterM,
        lower: (u, z, px, py) => {
          if (z >= 38) return -1;
          if (z >= 35) return pick(panel, z >= 37 ? 4.4 : 3.6, px, py);
          if (z >= 34) return pick(panel, 1.6, px, py);
          const groove = u * 8 - Math.floor(u * 8) < P * 8;
          return pick(panel, 3 + (groove ? -0.9 : 0) + (z < 10 ? -0.4 : 0), px, py);
        },
      };
    }
    return { plaster: plasterM };
  };
  return { left: make('left'), right: make('right') };
}

/** The spans of wall `side` taken by windows and the door, to keep decor off them. */
function busySpans(plan: OfficePlan, side: WallSide): [number, number][] {
  const spans: [number, number][] = plan.windows
    .filter((s) => s.side === side)
    .map((s) => [s.from - 0.2, s.to + 0.2]);
  if (plan.door.side === side) {
    const half = plan.door.wide ? 0.9 : 0.42;
    spans.push([plan.door.at - half - 0.3, plan.door.at + half + 0.3]);
  }
  return spans;
}

/** The free spot on wall `side` nearest `want` for something `half` tiles either side. */
function freeSpot(plan: OfficePlan, side: WallSide, want: number, half: number): number | null {
  const length = side === 'left' ? plan.height : plan.width;
  const spans = busySpans(plan, side);
  for (let d = 0; d < length; d += 0.1) {
    for (const u of [want - d, want + d]) {
      if (u - half < 0.5 || u + half > length - 0.3) continue;
      if (spans.every(([a, b]) => u + half < a || u - half > b)) return u;
    }
  }
  return null;
}

/**
 * A window's glass as a polygon (flat x, y pairs) on the glass plane behind the wall,
 * `grow` pixels bigger all round (one by default, so no seam shows; negative is smaller):
 * what is outside is drawn there and the wall's holes show it.
 */
export function paneShape({ side, from, to }: WindowSpan, grow = 1): number[] {
  const g = (u: number, z: number) => project(...wallPoint(side, u, z, RECESS));
  const du = grow * P;
  const pts = [
    g(from - du, PANE_BOTTOM - grow),
    g(to + du, PANE_BOTTOM - grow),
    g(to + du, PANE_TOP + grow),
    g(from - du, PANE_TOP + grow),
  ];
  return pts.flat();
}

/** The glass of all the office's windows (see `paneShape`). */
export function paneShapes(plan: OfficePlan, grow = 1): number[][] {
  return plan.windows.map((span) => paneShape(span, grow));
}

/** The back walls with their windows, the door and what hangs on them. */
export function paintWalls(plan: OfficePlan, t: OfficeTheme = CLASSIC): PixelCanvas {
  const { width: w, height: h } = plan;
  const room = t.rooms[plan.style];
  const corners = [
    project(-WALL_T, h, 0),
    project(-WALL_T, -WALL_T, WALL_H),
    project(w, -WALL_T, 0),
    project(w, -WALL_T, WALL_H),
    project(-WALL_T, h, WALL_H),
    project(0, 0, 0),
  ];
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  const c = canvasFor(Math.min(...xs) - 3, Math.min(...ys) - 3, Math.max(...xs) + 3, Math.max(...ys) + 3);
  const styles = wallStyles(room);
  const frame = material(t.fit.frame, { spread: 0.5 });

  // The wall surfaces.
  for (const side of ['left', 'right'] as const) {
    const st = styles[side];
    const length = side === 'left' ? h : w;
    const tag = c.tag();
    wallFace(
      c,
      side,
      0,
      length,
      0,
      WALL_H,
      (u, z, px, py) => {
        if (st.lower) {
          const lower = st.lower(u, z, px, py);
          if (lower >= 0 && (st.full || z < 38)) return lower;
        }
        const m = st.plaster;
        let l = 3 + (m.grain ? m.grain(u, 0, z, side === 'left' ? 'right' : 'left', px, py) : 0);
        l += (z / WALL_H - 0.55) * 0.6;
        if (u < 0.45) l -= Math.pow(1 - u / 0.45, 1.5) * 0.9;
        if (z > WALL_H - 3) l -= 0.5;
        if (room.walls === 'plaster' && z > 7 && z < 9) l -= 1;
        return pick(m, l, px, py);
      },
      tag,
    );
  }
  // The cut tops and the two ends show the walls' thickness.
  const cap = material(room.wallTop, { spread: 0.45 });
  box(c, -WALL_T, -WALL_T, WALL_H, WALL_T, h + WALL_T, 0, cap, { faces: ['top'], rim: 0 });
  box(c, 0, -WALL_T, WALL_H, w, WALL_T, 0, cap, { faces: ['top'], rim: 0 });
  box(c, -WALL_T, h - 0.01, 0, WALL_T, 0.01, WALL_H, material(darken(room.wallLeft, 0.15), { spread: 0.4 }), {
    faces: ['left'],
    ao: false,
    gradient: 0.4,
  });
  box(
    c,
    w - 0.01,
    -WALL_T,
    0,
    0.01,
    WALL_T,
    WALL_H,
    material(darken(room.wallRight, 0.08), { spread: 0.4 }),
    {
      faces: ['right'],
      ao: false,
      gradient: 0.4,
    },
  );

  for (const span of plan.windows) paintWindow(c, span, plan, t, frame);
  paintDoor(c, plan, t, frame);
  paintBaseboards(c, plan, room);
  paintDecor(c, plan, t, frame);
  c.outline(PART, 0.8);
  // Neon goes on last: a glowing line gets no outline of its own.
  if (t.neon) paintNeon(c, plan, t);
  return c;
}

function paintWindow(
  c: PixelCanvas,
  span: WindowSpan,
  plan: OfficePlan,
  t: OfficeTheme,
  frame: Material,
): void {
  const { side, from: u0, to: u1 } = span;
  const z0 = PANE_BOTTOM;
  const z1 = PANE_TOP;
  const mid = (u0 + u1) / 2;
  const transom = z0 + (z1 - z0) * 0.68;
  const tag = c.tag(3);
  // Casing round the opening.
  wallFace(
    c,
    side,
    u0 - 3 * P,
    u1 + 3 * P,
    z0 - 3,
    z1 + 3,
    (u, z, px, py) => {
      const top = z > z1;
      return pick(frame, top ? 3.8 : u < u0 ? 2.6 : 3.2, px, py);
    },
    tag,
  );
  // The opening: the reveal and sill where the wall's depth shows, the sash, and glass.
  wallFace(
    c,
    side,
    u0,
    u1,
    z0,
    z1,
    (u, z, px, py) => {
      const gu = u - RECESS;
      const gz = z - RECESS * 32;
      if (gz < z0) return pick(frame, 4.2, px, py);
      if (gu < u0) return pick(frame, 1.9, px, py);
      const sash =
        gu - u0 < 2 * P ||
        u1 - gu < 2 * P ||
        gz - z0 < 2 ||
        z1 - gz < 2 ||
        Math.abs(gu - mid) < P ||
        Math.abs(gz - transom) < 1;
      if (sash) return pick(frame, gz - z0 < 2 ? 2.4 : 3.3, px, py);
      // Glass: a hole for the sky, with a faint reflection streak or two.
      c.clear(px, py);
      const band = (px * 0.5 + py + (side === 'left' ? 0 : 7)) % 38;
      if (band < 3) c.put(px, py, 0xffffff, 0.28, tag + 2);
      else if (band < 5) c.put(px, py, 0xffffff, 0.12, tag + 2);
      return -1;
    },
    tag + 1,
  );
  // A sill that stands out into the room.
  const sill =
    side === 'left'
      ? box(c, 0, u0 - 4 * P, z0 - 4, 0.09, u1 - u0 + 8 * P, 4, frame, { ao: false, rim: 0.4 })
      : box(c, u0 - 4 * P, 0, z0 - 4, u1 - u0 + 8 * P, 0.09, 4, frame, { ao: false, rim: 0.4 });
  void sill;
  // A pot of something on the sill of the first window in the office.
  if (plan.style !== 'garage' && span === plan.windows.find((s) => s.side === side)) {
    const along = mid + (u1 - u0) * 0.25;
    const [x, y] = side === 'left' ? [0.045, along] : [along, 0.045];
    const pot = material(t.fit.sillPot, { spread: 0.6 });
    box(c, x - 0.035, y - 0.035, z0, 0.07, 0.07, 6, pot, { ao: false, rim: 0.3 });
    const [lx, ly] = project(x, y, z0 + 6);
    const leaf = material(t.pal.plantLeaf, { spread: 0.6 });
    c.ellipse(lx, ly - 3, 4, 3.5, (px, py) =>
      pick(leaf, 3 + (py < ly - 4 ? 0.8 : -0.3) + (hash(px, py, 3) > 0.7 ? -0.6 : 0), px, py),
    );
  }
}

function paintDoor(c: PixelCanvas, plan: OfficePlan, t: OfficeTheme, frame: Material): void {
  const { side, at, wide } = plan.door;
  const half = wide ? 0.9 : 0.42;
  const height = wide ? 92 : 84;
  const u0 = at - half;
  const u1 = at + half;
  const tag = c.tag(2);
  const casing = material(wide ? t.fit.rollCasing : t.fit.doorCasing, {
    grain: wide || !t.pal.wood ? brushed(3) : woodGrain('x', 4, 0.6),
    spread: 0.5,
  });
  wallFace(
    c,
    side,
    u0 - 4 * P,
    u1 + 4 * P,
    0,
    height + 4,
    (u, z, px, py) => pick(casing, z > height ? 3.8 : u < u0 ? 2.4 : 3.1, px, py),
    tag,
  );
  if (wide) {
    // A roll-up door: horizontal slats, a handle at the bottom.
    const slat = material(t.fit.slats, { grain: brushed(5), spread: 0.55 });
    wallFace(
      c,
      side,
      u0,
      u1,
      0,
      height,
      (u, z, px, py) => {
        const gu = u - RECESS;
        const gz = z - RECESS * 32;
        if (gu < u0) return pick(casing, 1.6, px, py);
        if (gz < 0) return pick(casing, 1.2, px, py);
        const s = gz % 7;
        let l = 3 + (slat.grain ? slat.grain(u, 0, z, 'left', px, py) : 0);
        if (s < 1) l -= 1.4;
        else if (s > 5.6) l += 0.8;
        if (gz < 6 && Math.abs(gu - at) < 0.18 && gz > 2.5 && gz < 4.5) return t.fit.latch;
        return pick(slat, l, px, py);
      },
      tag + 1,
    );
    return;
  }
  const wood = material(t.fit.doorWood, {
    grain: t.pal.wood ? woodGrain(side === 'left' ? 'y' : 'x', 6, 0.5) : brushed(6, 0.5),
    spread: 0.55,
  });
  const glass = material(t.fit.doorGlass, { steps: 5, spread: 0.4 });
  wallFace(
    c,
    side,
    u0,
    u1,
    0,
    height,
    (u, z, px, py) => {
      const gu = u - RECESS;
      const gz = z - RECESS * 32;
      if (gu < u0) return pick(casing, 1.6, px, py);
      if (gz < 0) return pick(casing, 1.2, px, py);
      const fu = (gu - u0) / (u1 - u0);
      let l = 3 + (wood.grain ? wood.grain(u, u, z, side === 'left' ? 'right' : 'left', px, py) * 0.6 : 0);
      // Two panels: a raised edge lit on top and to one side, shaded on the others.
      const panel = (z0: number, z1: number) => fu > 0.18 && fu < 0.82 && gz > z0 && gz < z1;
      const inLower = panel(8, 36);
      const inUpper = panel(44, 76);
      if (inUpper && fu > 0.26 && fu < 0.74 && gz > 50 && gz < 72) {
        const band = (px * 0.5 + py) % 20;
        return pick(glass, 2.6 + (gz > 64 ? 0.6 : 0) + (band < 2 ? 1.2 : 0), px, py);
      }
      if (inLower || inUpper) {
        const zLow = inLower ? 8 : 44;
        const zHigh = inLower ? 36 : 76;
        if (gz > zHigh - 1.5) l -= 0.9;
        else if (gz < zLow + 1.5) l += 0.7;
        else if (fu < 0.21) l += 0.5;
        else if (fu > 0.79) l -= 0.7;
        else l -= 0.25;
      }
      // The handle, away from the hinges.
      if (Math.abs(fu - 0.86) < 0.035 && gz > 37 && gz < 41) return gz > 39 ? t.fit.knob[0] : t.fit.knob[1];
      return pick(wood, l, px, py);
    },
    tag + 1,
  );
  // A light switch beside the door.
  const s = u1 + 0.22;
  const sw = c.tag();
  wallFace(
    c,
    side,
    s - 2 * P,
    s + 2 * P,
    46,
    52,
    (_u, z, px, py) => pick(frame, z > 49 && z < 50 ? 2.2 : 3.6, px, py),
    sw,
  );
}

function paintBaseboards(c: PixelCanvas, plan: OfficePlan, room: RoomLook): void {
  const m = material(room.baseboard, {
    grain:
      room.walls === 'blocks'
        ? concrete(8, 0.5)
        : room.walls === 'panels'
          ? brushed(2, 0.5)
          : woodGrain('x', 2, 0.5),
    spread: 0.5,
  });
  const doorSide = plan.door.side;
  const half = plan.door.wide ? 0.9 : 0.42;
  for (const side of ['left', 'right'] as const) {
    const length = side === 'left' ? plan.height : plan.width;
    const pieces: [number, number][] =
      side === doorSide
        ? [
            [0, plan.door.at - half - 4 * P],
            [plan.door.at + half + 4 * P, length],
          ]
        : [[0, length]];
    for (const [a, b] of pieces) {
      if (b - a <= 0) continue;
      if (side === 'left') box(c, 0, a, 0, 0.06, b - a, 7, m, { rim: 0.45, gradient: 0 });
      else box(c, a, 0, 0, b - a, 0.06, 7, m, { rim: 0.45, gradient: 0 });
    }
  }
}

/** A framed picture, a clock and a couple of sockets: what makes a wall someone's wall. */
function paintDecor(c: PixelCanvas, plan: OfficePlan, t: OfficeTheme, frame: Material): void {
  // A poster: a little landscape at dusk in a dark frame (a neon sign takes its place in neon).
  const pu = freeSpot(plan, 'right', 1.85, 0.48);
  if (pu !== null && t.decor === 'classic') {
    const u0 = pu - 0.44;
    const u1 = pu + 0.44;
    const border = material(0x3d3340, { spread: 0.5 });
    const sky = material(0xf2a35e, { spread: 0.55 });
    const hill = material(0x5d4b7a, { spread: 0.5 });
    const field = material(0x5f9a6a, { spread: 0.55 });
    const tag = c.tag();
    wallFace(
      c,
      'right',
      u0,
      u1,
      58,
      100,
      (u, z, px, py) => {
        const fu = (u - u0) / (u1 - u0);
        const fz = (z - 58) / 42;
        if (fu < 0.04 || fu > 0.96 || fz < 0.05 || fz > 0.95)
          return pick(border, fz > 0.95 ? 4 : 2.6, px, py);
        if (fu < 0.1 || fu > 0.9 || fz < 0.12 || fz > 0.88) return 0xf4efe4;
        const fx = (fu - 0.1) / 0.8;
        const fy = (fz - 0.12) / 0.76;
        const sun = Math.hypot((fx - 0.62) * 1.3, fy - 0.55) < 0.14;
        const ridge = 0.38 + Math.abs(((fx * 2.2) % 1) - 0.5) * 0.5 - fx * 0.1;
        if (fy < 0.22) return pick(field, 2.6 + (hash(px, py, 1) > 0.8 ? 0.8 : 0), px, py);
        if (fy < ridge) return pick(hill, 2.4 + (fy > ridge - 0.05 ? 1 : 0), px, py);
        if (sun) return 0xfff1b0;
        return pick(sky, 2 + fy * 2.6, px, py);
      },
      tag,
    );
  }
  // A clock (a digital one in neon, its digits lit in `paintNeon`).
  const cu = freeSpot(plan, 'right', plan.width - 2.4, t.decor === 'neon' ? 0.36 : 0.25);
  if (cu !== null && t.decor === 'neon') {
    const bezel = material(0x101119, { spread: 0.4 });
    wallFace(
      c,
      'right',
      cu - DIGITAL.half,
      cu + DIGITAL.half,
      DIGITAL.z0,
      DIGITAL.z1,
      (_u, z, px, py) => pick(bezel, z > DIGITAL.z1 - 1 ? 4 : 2.2, px, py),
      c.tag(),
    );
  } else if (cu !== null) {
    const r = 0.22;
    const zc = 82;
    const ring = material(0x3a3d47, { spread: 0.5 });
    const tag = c.tag();
    wallFace(
      c,
      'right',
      cu - r,
      cu + r,
      zc - 13,
      zc + 13,
      (u, z, px, py) => {
        const du = (u - cu) / r;
        const dz = (z - zc) / 13;
        const d = Math.hypot(du, dz);
        if (d > 1) return -1;
        if (d > 0.82) return pick(ring, dz > 0 ? 3.8 : 2.4, px, py);
        const ang = Math.atan2(dz, du);
        // Twelve ticks round the edge.
        const tick = d > 0.62 && Math.abs(((((ang / (Math.PI / 6)) % 1) + 1) % 1) - 0.5) > 0.42;
        if (tick) return 0x3a3d47;
        // Hands at ten past ten.
        const hand = (a: number, len: number) => {
          const hx = Math.cos(a);
          const hz = Math.sin(a);
          const along = du * hx + dz * hz;
          const across = Math.abs(-du * hz + dz * hx);
          return along > -0.05 && along < len && across < 0.09;
        };
        if (hand(Math.PI / 2 + (Math.PI / 6) * 2, 0.45) || hand(Math.PI / 2 - (Math.PI / 6) * 2, 0.7))
          return 0x2a2a33;
        return d < 0.7 && dz > 0.3 && du < -0.1 ? 0xffffff : 0xf4f1ea;
      },
      tag,
    );
  }
  // Sockets low on the walls.
  for (const side of ['left', 'right'] as const) {
    const length = side === 'left' ? plan.height : plan.width;
    for (let want = 2.5; want < length - 1; want += 4) {
      const u = freeSpot(plan, side, want, 0.1);
      if (u === null || Math.abs(u - want) > 1) continue;
      const tag = c.tag();
      wallFace(
        c,
        side,
        u - 3 * P,
        u + 3 * P,
        12,
        18,
        (uu, z, px, py) => {
          const hole = Math.abs(z - 15) < 1 && Math.abs(uu - u) > P * 0.5 && Math.abs(uu - u) < P * 2;
          return hole ? t.fit.socketHole : pick(frame, 3.4, px, py);
        },
        tag,
      );
    }
  }
}

// ---------------------------------------------------------------- neon

/** The digital clock's face on the right wall (neon theme). */
const DIGITAL = { half: 0.36, z0: 74, z1: 87 };

/** Tiny digits, three pixels wide and five high, for the digital clock. */
const DIGITS: Record<string, string[]> = {
  '0': ['###', '#.#', '#.#', '#.#', '###'],
  '1': ['.#.', '##.', '.#.', '.#.', '###'],
  ':': ['.', '#', '.', '#', '.'],
};

/**
 * Paints `color` at room points along the wall plane, with a dimmer halo on the pixels
 * above and below: a neon tube seen edge on.
 */
function tube(
  c: PixelCanvas,
  color: number,
  side: WallSide,
  u0: number,
  u1: number,
  z: number,
  depth = 0,
): void {
  const tag = c.tag();
  const [ax, ay] = project(...wallPoint(side, u0, z, depth));
  const [bx, by] = project(...wallPoint(side, u1, z, depth));
  for (const [dy, alpha] of [
    [-1, 0.4],
    [1, 0.4],
    [0, 1],
  ] as const) {
    c.line(
      ax,
      ay + dy,
      bx,
      by + dy,
      (px, py) => (alpha >= 1 ? color : mix(c.colorAt(px, py), color, alpha)),
      tag,
    );
  }
}

/** The neon theme's light: tubes along the foot and the top of the walls, the sign, the clock's digits. */
function paintNeon(c: PixelCanvas, plan: OfficePlan, t: OfficeTheme): void {
  const neon = t.neon!;
  const doorSide = plan.door.side;
  const half = plan.door.wide ? 0.9 : 0.42;
  for (const side of ['left', 'right'] as const) {
    const color = side === 'left' ? neon.left : neon.right;
    const length = side === 'left' ? plan.height : plan.width;
    // Along the skirting's top, broken by the door.
    const pieces: [number, number][] =
      side === doorSide
        ? [
            [0.05, plan.door.at - half - 5 * P],
            [plan.door.at + half + 5 * P, length - 0.05],
          ]
        : [[0.05, length - 0.05]];
    for (const [a, b] of pieces) if (b - a > 0.1) tube(c, color, side, a, b, 7, -0.07);
    // A cove light just under the top of the wall.
    tube(c, color, side, 0.05, length - 0.05, WALL_H - 7);
  }
  // A neon sign where the classic poster hangs: a rounded frame and «</>».
  const pu = freeSpot(plan, 'right', 1.85, 0.48);
  if (pu !== null) {
    const u0 = pu - 0.44;
    const tag = c.tag();
    const z0 = 62;
    wallFace(
      c,
      'right',
      u0,
      pu + 0.44,
      z0,
      z0 + 34,
      (u, z, px, py) => {
        const U = (u - u0) / P;
        const Z = z - z0;
        const d = signStroke(U, Z);
        if (d.frame < 0.6) return neon.left;
        if (d.glyph < 0.6) return neon.right;
        const near = Math.min(d.frame, d.glyph);
        if (near < 1.6) return mix(c.colorAt(px, py), d.frame < d.glyph ? neon.left : neon.right, 0.35);
        return -1;
      },
      tag,
    );
  }
  // The digital clock's digits: ten past ten.
  const cu = freeSpot(plan, 'right', plan.width - 2.4, 0.36);
  if (cu !== null) {
    const text = '10:10';
    const widths = [...text].map((ch) => DIGITS[ch]![0]!.length);
    const total = widths.reduce((a, b) => a + b, 0) + text.length - 1;
    let x = Math.round((cu - DIGITAL.half) / P + (DIGITAL.half * 2) / P / 2 - total / 2);
    const tag = c.tag();
    const zTop = DIGITAL.z1 - 4;
    [...text].forEach((ch, k) => {
      const rows = DIGITS[ch]!;
      rows.forEach((row, r) => {
        for (let i = 0; i < row.length; i++) {
          if (row[i] !== '#') continue;
          const u = (x + i + 0.5) * P;
          const [px, py] = project(...wallPoint('right', u, zTop - r - 0.5));
          c.put(Math.floor(px), Math.floor(py), neon.right, 1, tag);
        }
      });
      x += widths[k]! + 1;
    });
  }
}

/**
 * How far wall pixel (U, Z) of the sign is from its frame and from its glyph, in pixels:
 * U across (0 to 28), Z up (0 to 34).
 */
function signStroke(U: number, Z: number): { frame: number; glyph: number } {
  // A rounded rectangle a pixel in from the sign's edge.
  const ex = Math.max(0, Math.abs(U - 14) - 11);
  const ez = Math.max(0, Math.abs(Z - 17) - 14);
  const corner = Math.hypot(ex, ez);
  const inside = Math.min(12.5 - Math.abs(U - 14), 15.5 - Math.abs(Z - 17));
  const frame = ex > 0 && ez > 0 ? Math.abs(corner - 1.5) : Math.abs(inside - 1.5);
  // «<», «/» and «>».
  const lt = U >= 5 && U <= 11 ? Math.abs(Math.abs(Z - 17) - (U - 5) * 1.15) : 99;
  const gt = U >= 17 && U <= 23 ? Math.abs(Math.abs(Z - 17) - (23 - U) * 1.15) : 99;
  const slash = Z >= 9 && Z <= 25 ? Math.abs(U - (12 + (Z - 9) / 4)) : 99;
  return { frame, glyph: Math.min(lt, gt, slash) };
}
