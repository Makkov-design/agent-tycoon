/**
 * The furniture, painted pixel by pixel: each painter returns a canvas with the
 * furniture's tile at the origin (the tile's top corner at (0, 0), as `toScreen` puts
 * it), its contact shadow included. Painted once per kind and kept in the atlas.
 */
import { darken, lighten } from '../palette';
import { CLASSIC } from '../themes';
import type { OfficeTheme } from '../themes';
import { canvasFor } from './canvas';
import type { PixelCanvas } from './canvas';
import { shade } from './color';
import { brushed, concrete, plaster, weave, woodGrain } from './materials';
import { hash } from './noise';
import { box, boxBounds, cylinder, face, material, pick, project, shadow } from './solid';

/** A canvas for one tile's furniture reaching `height` scene units up. */
function tileCanvas(height: number): PixelCanvas {
  return canvasFor(-36, -height - 10, 36, 40);
}

const metal = (base: number) => material(base, { grain: brushed(), spread: 0.7 });

/** Wood with its grain, or a brushed panel where the theme has no wood. */
function timber(
  t: OfficeTheme,
  base: number,
  axis: 'x' | 'y',
  seed: number,
  o: { top?: number; depth?: number } = {},
) {
  const grain = t.pal.wood ? woodGrain(axis, seed, o.depth) : brushed(seed, (o.depth ?? 1) * 0.5);
  return material(base, { grain, ...(o.top === undefined ? {} : { top: o.top }) });
}

/** A glowing line along the iso edge from room point a to b, one pixel above the surface. */
function neonEdge(
  c: PixelCanvas,
  color: number,
  a: [number, number, number],
  b: [number, number, number],
): void {
  const tag = c.tag();
  const [ax, ay] = project(...a);
  const [bx, by] = project(...b);
  c.line(ax, ay, bx, by, color, tag);
}

// ---------------------------------------------------------------- desk

/** Where the monitor stands on a desk, and its screen: shared with the scene's screen sprite. */
export const MONITOR = { x: 0.3, y: 0.5 };
/** The screen rectangle relative to the monitor's foot, in scene units. */
export const SCREEN = { x: -12, y: -46, w: 24, h: 16 };
/** Height of a desk's top surface. */
export const DESK_TOP = 24;

/** The desk itself: top, legs, modesty panel and the monitor's body (the screen is separate). */
export function paintDesk(t: OfficeTheme = CLASSIC): PixelCanvas {
  const c = tileCanvas(60);
  shadow(c, 0.04, 0.04, 0.92, 0.92, 0.1, 0.28);
  const legs = metal(t.pal.metalDark);
  for (const [lx, ly] of [
    [0.08, 0.08],
    [0.84, 0.08],
    [0.08, 0.84],
    [0.84, 0.84],
  ] as const) {
    box(c, lx, ly, 0, 0.08, 0.08, 20, legs, { rim: 0.2 });
  }
  // A modesty panel along the far side, and a shelf for the computer under the top.
  box(c, 0.86, 0.14, 7, 0.04, 0.72, 13, timber(t, t.pal.deskSide, 'y', 2), { ao: false });
  const top = timber(t, t.pal.deskTop, 'y', 1, { top: 4 });
  box(c, 0.02, 0.02, 20, 0.96, 0.96, 4, top, { rim: 0.35, gradient: 0 });
  paintMonitor(c, t);
  c.outline();
  // A neon strip along the top's two front edges.
  if (t.neon) {
    neonEdge(c, t.neon.edge, [0.98, 0.03, 21], [0.98, 0.97, 21]);
    neonEdge(c, t.neon.edge, [0.03, 0.98, 21], [0.97, 0.98, 21]);
  }
  return c;
}

/**
 * The monitor seen from behind: its screen faces the person at the desk, who faces the viewer,
 * so the viewer sees the back cover and the stand rising to it (decision 52). What the screen
 * shows reaches the viewer only as its light (`desk-screen` and the scene's glow).
 */
function paintMonitor(c: PixelCanvas, t: OfficeTheme): void {
  const [fx, fy] = project(MONITOR.x, MONITOR.y, 0);
  const mx = Math.round(fx);
  const my = Math.round(fy);
  const body = material(t.pal.monitor, { spread: 0.75 });
  const foot = material(t.pal.metalDark, { grain: brushed() });
  // Foot: a small oval on the desk.
  cylinder(c, MONITOR.x, MONITOR.y, DESK_TOP, 0.11, 2, foot, { ao: false });
  const { sx, sy, w, h } = monitorCase(mx, my);
  const tag = c.tag(3);
  // The case's depth shows as a sliver to the right, going back in the isometric way.
  c.fill(
    [sx + w, sy, sx + w + 4, sy - 2, sx + w + 4, sy + h - 3, sx + w, sy + h - 1],
    (px, py) => pick(body, 1.6 + ((py - sy) / h) * 0.5, px, py),
    tag + 1,
  );
  // The back cover: a raised middle panel with a few vents across its top.
  const panel = { x: sx + 3, y: sy + 3, w: w - 6, h: h - 6 };
  c.rect(
    sx,
    sy,
    w,
    h,
    (px, py) => {
      if (py === sy) return body.ramp[4]!;
      if (px === sx) return body.ramp[3]!;
      const inPanel = px >= panel.x && px < panel.x + panel.w && py >= panel.y && py < panel.y + panel.h;
      if (!inPanel) return pick(body, 2.4, px, py);
      if (py === panel.y) return body.ramp[4]!;
      const vent = py >= panel.y + 2 && py <= panel.y + 5 && (py - panel.y) % 2 === 0;
      if (vent && px >= panel.x + 3 && px < panel.x + panel.w - 3) return body.ramp[1]!;
      return pick(body, 3, px, py);
    },
    tag,
  );
  // The stand rises from the foot to a round mount on the middle of the cover.
  const neckTop = sy + Math.round(h / 2);
  const neck = c.tag();
  c.rect(
    mx - 2,
    neckTop,
    4,
    my - DESK_TOP - neckTop,
    (px, py) => pick(foot, px < mx - 1 ? 1.6 : px < mx + 1 ? 3 : 2.4, px, py),
    neck,
  );
  c.rect(mx - 3, neckTop - 2, 6, 4, (px, py) => pick(foot, py === neckTop - 2 ? 3.4 : 2.2, px, py), neck);
}

/** The monitor's case around the screen, in the art's pixels, for a monitor whose foot is at (mx, my). */
function monitorCase(mx: number, my: number): { sx: number; sy: number; w: number; h: number } {
  return { sx: mx + SCREEN.x - 2, sy: my + SCREEN.y - 2, w: SCREEN.w + 4, h: SCREEN.h + 5 };
}

/**
 * The light of the screen where it shows from behind: along the cover's top and down its
 * sides, brightest at the top. It is drawn white; the scene tints it with the colour of what
 * the screen shows, or dark while the desk is empty.
 */
export function paintScreen(_t: OfficeTheme = CLASSIC): PixelCanvas {
  const [fx, fy] = project(MONITOR.x, MONITOR.y, 0);
  const { sx, sy, w, h } = monitorCase(Math.round(fx), Math.round(fy));
  const c = canvasFor(sx - 1, sy - 1, sx + w + 1, sy + h);
  const lit = material(0xffffff, { steps: 5, spread: 0.3 });
  const side = Math.round(h * 0.6);
  // A line of light over the top edge and down the left side, fading; the right side is the
  // case's own depth.
  c.rect(sx, sy - 1, w, 1, (px, py) => pick(lit, 3.4, px, py));
  c.rect(sx - 1, sy, 1, side, (px, py) => pick(lit, 3.2 - ((py - sy) / side) * 1.6, px, py));
  return c;
}

/** The keyboard, mouse, mug and a few papers: drawn over the screen layers. */
export function paintDeskTop(t: OfficeTheme = CLASSIC): PixelCanvas {
  const c = tileCanvas(40);
  const p = t.pal;
  // Papers under the keyboard's corner.
  const paper = material(p.paper, { steps: 5, spread: 0.3 });
  box(c, 0.66, 0.6, DESK_TOP, 0.22, 0.28, 1, paper, { rim: 0, ao: false });
  box(c, 0.7, 0.63, DESK_TOP + 1, 0.2, 0.26, 1, paper, { rim: 0, ao: false });
  const lines = c.tag();
  for (let i = 0; i < 4; i++) {
    const [lx, ly] = project(0.74 + i * 0.035, 0.67, DESK_TOP + 2);
    c.isoLine(Math.round(lx), Math.round(ly), 8, 1, p.paperLines, lines);
  }
  // Keyboard: a low pale slab with rows of keys.
  const kb = material(p.keyboard, { steps: 7, spread: 0.55 });
  const k = box(c, 0.52, 0.22, DESK_TOP, 0.16, 0.56, 2, kb, { rim: 0.25, ao: false });
  for (let row = 0; row < 3; row++) {
    for (let key = 0; key < 9; key++) {
      const [kx, ky] = project(0.55 + row * 0.04, 0.26 + key * 0.055, DESK_TOP + 2);
      const glow = p.keyGlow ? p.keyGlow[(row + key) % p.keyGlow.length]! : null;
      c.recolor(Math.round(kx), Math.round(ky), glow ?? shade(kb.ramp[2]!, -0.1));
    }
  }
  void k;
  // Mouse.
  const mouse = material(p.mouse);
  box(c, 0.6, 0.84, DESK_TOP, 0.07, 0.05, 2, mouse, { rim: 0.4, ao: false });
  // Mug with a handle and coffee in it.
  const mug = material(p.mug, { steps: 7, spread: 0.5 });
  const m = cylinder(c, 0.8, 0.2, DESK_TOP, 0.07, 9, mug, { ao: false });
  const [cx, cy] = project(0.8, 0.2, DESK_TOP + 9);
  c.ellipse(cx, cy, 3.2, 1.6, p.coffee, m.top);
  const [hx, hy] = project(0.8, 0.2, DESK_TOP + 6);
  c.rect(Math.round(hx) + 5, Math.round(hy) - 2, 2, 1, mug.ramp[3]!, m.side);
  c.rect(Math.round(hx) + 6, Math.round(hy) - 1, 1, 3, mug.ramp[2]!, m.side);
  c.rect(Math.round(hx) + 5, Math.round(hy) + 2, 2, 1, mug.ramp[2]!, m.side);
  c.outline();
  return c;
}

// ---------------------------------------------------------------- chair

/** An office chair: five-star base on casters, gas lift, cushioned seat and backrest. */
export function paintChair(t: OfficeTheme = CLASSIC): PixelCanvas {
  const c = tileCanvas(52);
  shadow(c, 0.24, 0.24, 0.52, 0.52, 0.14, 0.3);
  const dark = metal(t.pal.chairDark);
  const fabric = material(t.pal.chair, { grain: weave(4), spread: 0.66 });
  // Spokes and casters.
  const spokes = c.tag();
  const [bx, by] = project(0.5, 0.5, 4);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.3;
    const [ex, ey] = project(0.5 + Math.cos(a) * 0.26, 0.5 + Math.sin(a) * 0.26, 2);
    c.line(bx, by, ex, ey, dark.ramp[2]!, spokes);
    c.line(bx, by + 1, ex, ey + 1, dark.ramp[1]!, spokes);
    c.rect(Math.round(ex) - 1, Math.round(ey) + 1, 3, 2, dark.ramp[0]!, spokes);
  }
  cylinder(c, 0.5, 0.5, 4, 0.035, 10, metal(t.pal.chrome), { ao: false });
  // Seat cushion, slightly rounded by a lighter rim.
  box(c, 0.26, 0.26, 14, 0.5, 0.5, 6, fabric, { rim: 0.35, ao: false });
  // Backrest on the far (-x) side: the sitter leans on its +x face.
  cylinder(c, 0.22, 0.5, 16, 0.03, 10, dark, { ao: false, top: false });
  const back = box(c, 0.17, 0.27, 24, 0.07, 0.46, 24, fabric, { rim: 0.35, ao: false, gradient: 0.7 });
  c.seam(back.left, back.right, 0.15, boxBounds(0.17, 0.27, 24, 0.07, 0.46, 24));
  // Stitching across the backrest at the small of the back.
  const [lx, ly] = project(0.24, 0.29, 33);
  c.isoLine(
    Math.round(lx),
    Math.round(ly),
    26,
    1,
    (px, py) => (c.tagAt(px, py) === back.right ? fabric.ramp[1]! : -1),
    back.right,
  );
  c.outline();
  return c;
}

// ---------------------------------------------------------------- furniture

/** A server rack: dark cabinet, a column of units with vents and status lights, vented side. */
export function paintRack(t: OfficeTheme = CLASSIC): PixelCanvas {
  const c = tileCanvas(80);
  shadow(c, 0.15, 0.15, 0.7, 0.7, 0.12, 0.34);
  const body = metal(t.pal.rack);
  box(c, 0.15, 0.15, 0, 0.7, 0.7, 68, body, { rim: 0.3, gradient: 0.2 });
  // Units on the front (+x face): a lighter plate each, a dark vent row, two lights.
  const plate = c.tag();
  for (let i = 0; i < 7; i++) {
    const z0 = 6 + i * 8.5;
    face(
      c,
      [0.85, 0.2, z0],
      [0, 0.6, 0],
      [0, 0, 7],
      (u, v, px, py) => {
        let l = 3.3;
        if (v > 0.84) l += 0.9;
        if (v < 0.15) l -= 1.2;
        // Vent slots across the middle of the plate.
        if (v > 0.35 && v < 0.62 && u > 0.36 && u < 0.92 && (px & 1) === 0) l -= 1.6;
        return pick(body, l, px, py);
      },
      plate,
    );
    const lit = (k: number) => t.pal.rackLights[hash(i, k, 11) > 0.35 ? 0 : 1];
    for (let k = 0; k < 2; k++) {
      const [lx, ly] = project(0.85, 0.26 + k * 0.06, z0 + 4);
      c.put(Math.round(lx), Math.round(ly), lit(k), 1, plate);
      c.put(Math.round(lx) + 1, Math.round(ly), shade(lit(k), 0.3), 1, plate);
    }
  }
  // Vertical vent slits down the side (+y face).
  const side = c.tag();
  for (let k = 0; k < 6; k++) {
    for (let z = 14; z < 58; z++) {
      const [sx, sy] = project(0.25 + k * 0.1, 0.85, z);
      if ((z & 3) !== 0) c.recolor(Math.round(sx), Math.round(sy), body.ramp[0]!);
    }
  }
  void side;
  c.outline();
  return c;
}

/** A meeting table with a cup, a notebook and a pen. */
export function paintTable(t: OfficeTheme = CLASSIC): PixelCanvas {
  const c = tileCanvas(46);
  const p = t.pal;
  shadow(c, 0.06, 0.06, 0.88, 0.88, 0.1, 0.26);
  const legs = metal(p.metalDark);
  for (const [lx, ly] of [
    [0.12, 0.12],
    [0.8, 0.12],
    [0.12, 0.8],
    [0.8, 0.8],
  ] as const) {
    box(c, lx, ly, 0, 0.08, 0.08, 20, legs, { rim: 0.2 });
  }
  const top = timber(t, lighten(p.deskTop, 0.1), 'x', 5, { top: 4 });
  box(c, 0.03, 0.03, 20, 0.94, 0.94, 4, top, { rim: 0.35, gradient: 0 });
  const book = material(p.tableBook);
  box(c, 0.22, 0.52, 24, 0.28, 0.2, 2, book, { rim: 0.3, ao: false });
  const paper = material(p.paper, { steps: 5, spread: 0.3 });
  box(c, 0.23, 0.53, 26, 0.25, 0.17, 0, paper, { rim: 0, ao: false, faces: ['top'] });
  const mug = material(p.mug, { spread: 0.5 });
  const m = cylinder(c, 0.62, 0.38, 24, 0.07, 9, mug, { ao: false });
  const [cx, cy] = project(0.62, 0.38, 33);
  c.ellipse(cx, cy, 3.2, 1.6, p.coffee, m.top);
  c.outline();
  if (t.neon) {
    neonEdge(c, t.neon.edge, [0.97, 0.04, 21], [0.97, 0.96, 21]);
    neonEdge(c, t.neon.edge, [0.04, 0.97, 21], [0.96, 0.97, 21]);
  }
  return c;
}

/** A coffee corner: a wooden cabinet, a stone counter and an espresso machine with a cup. */
export function paintCoffee(t: OfficeTheme = CLASSIC): PixelCanvas {
  const c = tileCanvas(66);
  const p = t.pal;
  shadow(c, 0.06, 0.06, 0.88, 0.88, 0.1, 0.3);
  const wood = timber(t, p.cabinet, 'y', 7);
  const cab = box(c, 0.08, 0.08, 0, 0.84, 0.84, 22, wood, { rim: 0, gradient: 0.2 });
  // Cabinet doors: seams and handles on both visible sides.
  for (const u of [0.5]) {
    for (let z = 3; z < 21; z++) {
      const [ax, ay] = project(0.08 + u * 0.84, 0.92, z);
      c.recolor(Math.round(ax), Math.round(ay), wood.ramp[0]!);
      const [bx, by] = project(0.92, 0.08 + u * 0.84, z);
      c.recolor(Math.round(bx), Math.round(by), wood.ramp[1]!);
    }
    const [hx, hy] = project(0.08 + u * 0.84 - 0.05, 0.92, 16);
    c.rect(hx, hy, 2, 1, p.handle, cab.left);
    const [gx, gy] = project(0.92, 0.08 + u * 0.84 + 0.05, 16);
    c.rect(gx, gy, 2, 1, p.handle, cab.right);
  }
  const stone = material(p.stone, { grain: concrete(3, 0.35), spread: 0.5, top: 4 });
  box(c, 0.05, 0.05, 22, 0.9, 0.9, 3, stone, { rim: 0.4, ao: false, gradient: 0 });
  // The machine.
  const steel = material(p.machine, { grain: brushed(2), spread: 0.6 });
  const mach = box(c, 0.28, 0.24, 25, 0.44, 0.52, 28, steel, { rim: 0.35, ao: false, gradient: 0.3 });
  c.seam(mach.left, mach.right, 0.12, boxBounds(0.28, 0.24, 25, 0.44, 0.52, 28));
  // A dark recess where the cup goes, on the front (+x) face.
  const recess = c.tag();
  face(
    c,
    [0.72, 0.36, 28],
    [0, 0.28, 0],
    [0, 0, 14],
    (_u, v, px, py) => pick(steel, 0.6 + v * 0.8, px, py),
    recess,
  );
  // Group head and drip tray.
  const [gx, gy] = project(0.72, 0.5, 42);
  c.rect(gx - 3, gy - 1, 6, 3, steel.ramp[1]!, recess);
  c.rect(gx + 2, gy, 5, 2, 0x2b2f3a, recess);
  const tray = material(p.tray, { grain: brushed() });
  box(c, 0.7, 0.36, 25, 0.06, 0.28, 2, tray, { rim: 0.3, ao: false });
  // A cup under the spout, a red light and a pressure dial on top of the front.
  const cup = material(p.cup, { spread: 0.45 });
  const cu = cylinder(c, 0.76, 0.5, 27, 0.05, 6, cup, { ao: false });
  const [ux, uy] = project(0.76, 0.5, 33);
  c.ellipse(ux, uy, 2.3, 1.2, p.coffee, cu.top);
  const [rx, ry] = project(0.72, 0.66, 48);
  c.put(Math.round(rx), Math.round(ry), p.machineLed[0], 1, mach.right);
  c.put(Math.round(rx) + 1, Math.round(ry), p.machineLed[1], 1, mach.right);
  const [dx, dy] = project(0.72, 0.3, 47);
  c.ellipse(dx, dy, 2, 2, p.dial, mach.right);
  c.put(Math.round(dx), Math.round(dy) - 1, 0x3a3f4a, 1, mach.right);
  // Two clean cups on top, warming.
  for (const [ox, oy] of [
    [0.38, 0.36],
    [0.38, 0.52],
  ] as const) {
    const top = cylinder(c, ox, oy, 53, 0.045, 4, cup, { ao: false });
    const [tx, ty] = project(ox, oy, 57);
    c.ellipse(tx, ty, 1.8, 0.9, cup.ramp[2]!, top.top);
  }
  c.outline();
  return c;
}

/** Wall point (along `y` tiles, `z` up) on the plane x = 0 of a tile: where the board hangs. */
function onLeftWall(y: number, z: number, x = 0): [number, number] {
  return project(x, y, z);
}

/** A whiteboard on the left wall: aluminium frame, notes, scribbles and a marker tray. */
export function paintBoard(t: OfficeTheme = CLASSIC): PixelCanvas {
  const c = canvasFor(-40, -110, 8, 30);
  const p = t.pal;
  const frame = material(p.boardFrame, { grain: brushed(4), spread: 0.55 });
  const white = material(p.board, { steps: 5, spread: 0.25 });
  const f = c.tag();
  face(
    c,
    [0.02, 0.04, 28],
    [0, 0.92, 0],
    [0, 0, 54],
    (u, v, px, py) => {
      const edge = u < 0.04 || u > 0.96 || v < 0.06 || v > 0.94;
      if (edge) return pick(frame, v > 0.94 ? 4.4 : u < 0.04 ? 3.6 : 2.6, px, py);
      // The surface catches a soft sheen across its upper part.
      const sheen = Math.abs(u * 0.6 + (1 - v) - 0.9) < 0.08 ? 0.7 : 0;
      return pick(white, 2.3 + v * 0.8 + sheen, px, py);
    },
    f,
  );
  // Scribbles: a few rows of marker strokes in blue, red and dark grey.
  const inks = p.inks;
  for (let row = 0; row < 5; row++) {
    const z = 70 - row * 7;
    const from = 0.12 + hash(row, 1, 3) * 0.12;
    const to = from + 0.18 + hash(row, 2, 3) * 0.3;
    const ink = inks[row % inks.length]!;
    for (let y = from; y < to; y += 1 / 64) {
      const [sx, sy] = onLeftWall(y, z + Math.round(Math.sin(y * 70 + row) * 1.2), 0.02);
      if (hash(Math.round(y * 64), row, 8) > 0.12) c.put(Math.round(sx), Math.round(sy), ink, 1, f);
    }
  }
  // A small chart: three bars.
  for (let k = 0; k < 3; k++) {
    for (let z = 36; z < 44 + k * 4; z++) {
      for (let w = 0; w < 3; w++) {
        const [sx, sy] = onLeftWall(0.16 + k * 0.08 + w / 64, z, 0.02);
        c.put(Math.round(sx), Math.round(sy), p.chart[k]!, 1, f);
      }
    }
  }
  // Sticky notes, each a small tilted square with two lines of writing.
  const notes: [number, number, number][] = [
    [0.62, 70, p.notes[0]],
    [0.76, 66, p.notes[1]],
    [0.66, 52, p.notes[2]],
    [0.8, 48, p.notes[3]],
  ];
  for (const [u, z, color] of notes) {
    const paper = material(color, { steps: 5, spread: 0.35 });
    const n = c.tag();
    face(
      c,
      [0.03, u, z - 9],
      [0, 0.13, 0],
      [0, 0, 10],
      (_u, v, px, py) => pick(paper, v > 0.85 ? 3 : 2, px, py),
      n,
    );
    for (const dz of [3, 6]) {
      const [lx, ly] = onLeftWall(u + 0.025, z - 9 + dz, 0.03);
      c.isoLine(lx, ly - 4, 5, -1, shade(color, -0.55), n);
    }
  }
  // Marker tray along the bottom, with two markers.
  const tray = box(c, 0.02, 0.06, 26, 0.07, 0.88, 3, frame, { rim: 0.4, ao: false });
  void tray;
  for (const [u, ink] of [
    [0.3, p.inks[0]!],
    [0.42, p.inks[1]!],
  ] as const) {
    const [mx, my] = onLeftWall(u, 29, 0.06);
    c.isoLine(mx, my - 3, 6, -1, ink, f);
  }
  c.outline();
  return c;
}

/** A leafy potted plant: a terracotta pot with a rim and soil, a fan of broad leaves. */
export function paintPlant(t: OfficeTheme = CLASSIC): PixelCanvas {
  const c = tileCanvas(80);
  const p = t.pal;
  shadow(c, 0.3, 0.3, 0.4, 0.4, 0.12, 0.3);
  const pot = material(p.plantPot, { spread: 0.6 });
  cylinder(c, 0.5, 0.5, 0, 0.15, 13, pot);
  cylinder(c, 0.5, 0.5, 12, 0.175, 4, pot, { ao: false });
  const [sx, sy] = project(0.5, 0.5, 16);
  c.ellipse(sx, sy, 6.5, 3, (px, py) => (hash(px, py, 2) > 0.7 ? p.soil[0] : p.soil[1]));
  // Stems.
  const stem = c.tag();
  for (const [dx, h] of [
    [-1, 30],
    [1, 38],
    [0, 46],
  ] as const) {
    c.line(sx + dx, sy, sx + dx * 4, sy - h, p.stem, stem);
  }
  // Leaves in a dome, back to front: broad pointed ovals, lit from above and the right,
  // the lower and back ones in shade, a darker midrib on each.
  const leaf = material(p.plantLeaf, { spread: 0.7 });
  const leaves: [number, number, number, number, number][] = [];
  const COUNT = 22;
  for (let i = 0; i < COUNT; i++) {
    const a = i * 2.39996 + 0.4;
    const rf = Math.sqrt((i + 0.5) / COUNT);
    const lx = sx + Math.cos(a) * rf * 15;
    const ly = sy - 40 + rf * rf * 12 + Math.sin(a) * rf * 7;
    const droop = rf * 0.9;
    leaves.push([lx, ly, Math.cos(a), Math.sin(a) * 0.5 + droop, i]);
  }
  leaves.sort((p, q) => p[1] - q[1]);
  for (const [lx, ly, ux, uy, i] of leaves) {
    const nrm = Math.hypot(ux, uy) || 1;
    const dx = ux / nrm;
    const dy = uy / nrm;
    const len = 6.5 + hash(i, 4, 21) * 2.5;
    const wid = 3.4 + hash(i, 5, 21) * 0.8;
    const cxl = lx + dx * len * 0.6;
    const cyl = ly + dy * len * 0.6;
    const tag = c.tag();
    const tone = (hash(i, 6, 21) - 0.5) * 0.6 + (sy - 40 - ly) * 0.04 + (lx - sx) * 0.03;
    for (let py = Math.floor(cyl - len - 1); py <= Math.ceil(cyl + len + 1); py++) {
      for (let px = Math.floor(cxl - len - 1); px <= Math.ceil(cxl + len + 1); px++) {
        const ox = px + 0.5 - cxl;
        const oy = py + 0.5 - cyl;
        const along = ox * dx + oy * dy;
        const across = -ox * dy + oy * dx;
        const k = along / len;
        if (k < -1 || k > 1) continue;
        // Round at the stalk, pointed at the tip.
        const half = wid * Math.sqrt(Math.max(0, 1 - k * k)) * (k > 0 ? 1 - k * 0.35 : 1);
        if (Math.abs(across) > half) continue;
        let l = 3.1 + tone + (across < 0 ? 0.55 : -0.35);
        if (Math.abs(across) < 0.55 && k > -0.85 && k < 0.8) l -= 1;
        c.put(px, py, pick(leaf, l, px, py), 1, tag);
      }
    }
  }
  c.outline();
  return c;
}

/** A bookcase against the wall: an open case with three shelves of books and a small box. */
export function paintShelf(t: OfficeTheme = CLASSIC): PixelCanvas {
  const c = canvasFor(-24, -96, 48, 40);
  const p = t.pal;
  shadow(c, 0, 0, 1, 0.45, 0.08, 0.3);
  const wood = timber(t, p.shelf, 'x', 9);
  const inside = timber(t, darken(p.shelf, 0.35), 'x', 10, { depth: 0.6 });
  // Back panel and the sides.
  box(c, 0, 0, 0, 1, 0.04, 66, inside, { rim: 0, faces: ['left'], ao: false });
  box(c, 0, 0, 0, 0.05, 0.45, 66, wood, { rim: 0.2 });
  // Shelves and the books on them.
  for (let row = 0; row < 3; row++) {
    const z = row * 21;
    box(c, 0.05, 0.04, z, 0.9, 0.41, 3, wood, { rim: 0.3, ao: row === 0 });
    let u = 0.08;
    let i = 0;
    while (u < 0.88) {
      const k = hash(row, i, 13);
      if (k > 0.9 && u < 0.7) {
        // A gap with a small box in it.
        const b = material(p.shelfBox, { steps: 5 });
        box(c, u, 0.14, z + 3, 0.12, 0.22, 7, b, { rim: 0.3, ao: false });
        u += 0.15;
        i += 1;
        continue;
      }
      const w = 0.05 + hash(row, i, 14) * 0.04;
      const h = 11 + Math.floor(hash(row, i, 15) * 6);
      const color = p.books[Math.floor(hash(row, i, 16) * p.books.length)] ?? p.books[0]!;
      const m = material(color, { spread: 0.6 });
      box(c, u, 0.08, z + 3, w, 0.33, h, m, { rim: 0.25, ao: false, gradient: 0.15 });
      // Bands on the spine (the +y face).
      for (const dz of [2, h - 3]) {
        const [bx, by] = project(u, 0.41, z + 3 + dz);
        const span = Math.max(1, Math.round(w * 32));
        for (let p = 0; p < span; p++) {
          c.recolor(Math.round(bx) + p, Math.round(by) + Math.floor(p / 2), shade(color, 0.35));
        }
      }
      u += w + 0.008;
      i += 1;
    }
  }
  box(c, 0, 0, 63, 1, 0.45, 3, wood, { rim: 0.35, ao: false });
  box(c, 0.95, 0, 0, 0.05, 0.45, 66, wood, { rim: 0.2 });
  c.outline();
  return c;
}

/** A water cooler: a plastic stand with two taps and a big blue bottle on top. */
export function paintCooler(t: OfficeTheme = CLASSIC): PixelCanvas {
  const c = tileCanvas(70);
  const p = t.pal;
  shadow(c, 0.3, 0.3, 0.4, 0.4, 0.12, 0.3);
  const body = material(p.cooler, { spread: 0.5 });
  const stand = box(c, 0.3, 0.3, 0, 0.4, 0.4, 34, body, { rim: 0.35, gradient: 0.3 });
  c.seam(stand.left, stand.right, 0.12, boxBounds(0.3, 0.3, 0, 0.4, 0.4, 34));
  // Drip tray recess and two taps on the front (+x face).
  const tray = c.tag();
  face(c, [0.7, 0.36, 12], [0, 0.28, 0], [0, 0, 10], (_u, v, px, py) => pick(body, 1 + v, px, py), tray);
  for (const [u, color] of [
    [0.42, p.taps[0]],
    [0.58, p.taps[1]],
  ] as const) {
    const [tx, ty] = project(0.7, u, 25);
    c.rect(tx, ty, 2, 3, color, tray);
    c.put(Math.round(tx), Math.round(ty), shade(color, 0.4), 1, tray);
  }
  // The bottle: translucent blue with a water line and a highlight.
  const water = material(p.coolerWater, { spread: 0.55 });
  const bottle = cylinder(c, 0.5, 0.5, 34, 0.13, 20, water, { ao: false });
  cylinder(c, 0.5, 0.5, 54, 0.06, 4, water, { ao: false });
  void bottle;
  const [bx, by] = project(0.5, 0.5, 34);
  for (let z = 4; z < 18; z++)
    c.recolor(Math.round(bx) - 4, Math.round(by) - z - 3, shade(p.coolerWater, 0.6));
  c.outline();
  return c;
}

/** A corner sofa: a fabric base, two seat cushions, backs along the two far sides, a pillow. */
export function paintSofa(t: OfficeTheme = CLASSIC): PixelCanvas {
  const c = tileCanvas(50);
  shadow(c, 0.05, 0.05, 0.9, 0.9, 0.1, 0.3);
  const dark = material(t.pal.sofaDark, { grain: weave(7) });
  const seat = material(t.pal.sofa, { grain: weave(8) });
  box(c, 0.05, 0.05, 0, 0.9, 0.9, 10, dark, { rim: 0.25 });
  // Feet show as dark corners under the base.
  box(c, 0.05, 0.25, 10, 0.25, 0.7, 20, dark, { rim: 0.35, ao: false, gradient: 0.6 });
  box(c, 0.05, 0.05, 10, 0.9, 0.2, 20, dark, { rim: 0.35, ao: false, gradient: 0.6 });
  box(c, 0.3, 0.25, 10, 0.65, 0.34, 8, seat, { rim: 0.4, ao: false });
  box(c, 0.3, 0.59, 10, 0.65, 0.36, 8, seat, { rim: 0.4, ao: false });
  const pillow = material(t.pal.pillow, { grain: weave(9) });
  box(c, 0.32, 0.27, 18, 0.12, 0.22, 10, pillow, { rim: 0.4, ao: false });
  c.outline();
  return c;
}

/** Height of an inner wall: tall enough to read as a wall, low enough to see over. */
export const INNER_WALL_H = 72;

/** A segment of inner wall along `dir`: plaster with a skirting board and a cut top. */
export function paintInnerWall(dir: 'x' | 'y', t: OfficeTheme = CLASSIC): PixelCanvas {
  const c = tileCanvas(INNER_WALL_H + 4);
  const wall = material(t.pal.innerWall, { grain: plaster(12, 0.5), spread: 0.45 });
  const cap = material(t.pal.innerCap, { spread: 0.4 });
  const skirt = timber(t, t.pal.skirting, dir, 3);
  const [x, y, w, d] = dir === 'x' ? [0, 0.38, 1, 0.24] : [0.38, 0, 0.24, 1];
  shadow(c, x, y, w, d, 0.1, 0.25);
  box(c, x, y, 0, w, d, INNER_WALL_H, wall, { rim: 0, gradient: 0.3 });
  const e = 0.015;
  box(
    c,
    x - (dir === 'y' ? e : 0),
    y - (dir === 'x' ? e : 0),
    0,
    w + (dir === 'y' ? 2 * e : 0),
    d + (dir === 'x' ? 2 * e : 0),
    5,
    skirt,
    {
      rim: 0.3,
    },
  );
  box(c, x, y, INNER_WALL_H, w, d, 0, cap, { rim: 0, faces: ['top'] });
  c.outline();
  // A neon tube along the skirting's top, on both faces that show.
  if (t.neon) {
    const tube = dir === 'x' ? t.neon.right : t.neon.left;
    if (dir === 'x') neonEdge(c, tube, [0, y + d + e, 5], [1, y + d + e, 5]);
    else neonEdge(c, tube, [x + w + e, 0, 5], [x + w + e, 1, 5]);
  }
  return c;
}
