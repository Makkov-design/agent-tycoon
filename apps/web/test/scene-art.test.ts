import { describe, expect, it } from 'vitest';
import { EMPTY, PART, PixelCanvas, SHADOW } from '../src/scene/art/canvas';
import { ramp, toHsl } from '../src/scene/art/color';
import { bayer, hash, periodicNoise, tileNoise } from '../src/scene/art/noise';
import { planks, woodGrain } from '../src/scene/art/materials';
import { box, material, pick, project, shadow } from '../src/scene/art/solid';
import {
  MONITOR,
  SCREEN,
  paintBoard,
  paintChair,
  paintCoffee,
  paintCooler,
  paintDesk,
  paintDeskTop,
  paintInnerWall,
  paintPlant,
  paintRack,
  paintScreen,
  paintShelf,
  paintSofa,
  paintTable,
} from '../src/scene/art/props';
import { CELL, PANE_BOTTOM, PANE_TOP, paintFloor, paintWalls, paneShapes } from '../src/scene/art/room';
import { makePlan, toScreen } from '../src/scene/iso';

const opaque = (c: PixelCanvas) => {
  let n = 0;
  for (let i = 0; i < c.alpha.length; i++) if (c.alpha[i]! >= 1) n++;
  return n;
};

describe('pixel canvas', () => {
  it('fills by pixel centres, so shapes sharing an edge neither overlap nor leave a gap', () => {
    const c = new PixelCanvas(0, 0, 40, 40);
    // Two triangles making a square, split along its diagonal.
    c.fill([0, 0, 32, 0, 0, 32], 0xff0000, PART);
    c.fill([32, 0, 32, 32, 0, 32], 0x00ff00, PART + 1);
    let red = 0;
    let green = 0;
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const t = c.tagAt(x, y);
        expect(t, `${x},${y}`).not.toBe(EMPTY);
        if (t === PART) red++;
        else green++;
      }
    }
    expect(red + green).toBe(32 * 32);
    expect(c.tagAt(33, 5)).toBe(EMPTY);
  });

  it('draws isometric edges as clean two-pixel steps', () => {
    const c = new PixelCanvas(-40, -2, 80, 40);
    const [ax, ay] = project(0, 0);
    const [bx, by] = project(1, 0);
    const [cx, cy] = project(1, 1);
    const [dx, dy] = project(0, 1);
    c.fill([ax, ay, bx, by, cx, cy, dx, dy], 0xffffff);
    // Walking down the top-right edge: the first painted pixel of each row moves two right.
    const firstRight = (y: number) => {
      for (let x = 39; x >= -40; x--) if (c.tagAt(x, y) !== EMPTY) return x;
      return null;
    };
    const steps = new Set<number>();
    for (let y = 2; y < 14; y++) steps.add(firstRight(y + 1)! - firstRight(y)!);
    expect(steps).toEqual(new Set([2]));
  });

  it('blends see-through paint and keeps the first tag under it', () => {
    const c = new PixelCanvas(0, 0, 2, 1);
    c.put(0, 0, 0x000000, 0.5, SHADOW);
    expect(c.alphaAt(0, 0)).toBeCloseTo(0.5);
    expect(c.tagAt(0, 0)).toBe(SHADOW);
    c.put(0, 0, 0xffffff, 1, PART);
    expect(c.alphaAt(0, 0)).toBe(1);
    expect(c.colorAt(0, 0)).toBe(0xffffff);
    c.clear(0, 0);
    expect(c.alphaAt(0, 0)).toBe(0);
    expect(c.tagAt(0, 0)).toBe(EMPTY);
  });

  it('outlines the silhouette darker and leaves the inside and shadows alone', () => {
    const c = new PixelCanvas(0, 0, 10, 10);
    c.rect(1, 1, 6, 6, 0xc0c0c0);
    c.put(8, 8, 0x000000, 0.3, SHADOW);
    c.outline();
    expect(c.colorAt(3, 3)).toBe(0xc0c0c0);
    expect(c.colorAt(1, 3)).not.toBe(0xc0c0c0);
    expect(c.colorAt(3, 1)).not.toBe(0xc0c0c0);
    expect(c.colorAt(8, 8)).toBe(0x000000);
  });

  it('uploads premultiplied bytes', () => {
    const c = new PixelCanvas(0, 0, 2, 1);
    c.put(0, 0, 0xff8000, 1);
    c.put(1, 0, 0xff0000, 0.5);
    expect([...c.rgba()]).toEqual([255, 128, 0, 255, 128, 0, 0, 128]);
  });
});

describe('colour and noise', () => {
  it('makes ramps darkest first with the base colour in the middle, shadows cooler', () => {
    const r = ramp(0xc38a52, 7);
    expect(r).toHaveLength(7);
    expect(r[3]).toBe(0xc38a52);
    const light = r.map((c) => toHsl(c)[2]);
    for (let i = 1; i < light.length; i++) expect(light[i]!).toBeGreaterThan(light[i - 1]!);
    // An orange's shadow turns towards red-violet, its light towards yellow.
    expect(toHsl(r[0]!)[0]).toBeLessThan(toHsl(r[3]!)[0]);
    expect(toHsl(r[6]!)[0]).toBeGreaterThan(toHsl(r[3]!)[0]);
  });

  it('is deterministic, so the office looks the same on every start', () => {
    expect(hash(3, 4, 1)).toBe(hash(3, 4, 1));
    expect(hash(3, 4, 1)).not.toBe(hash(4, 3, 1));
    const thresholds = new Set<number>();
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) thresholds.add(bayer(x, y));
    expect(thresholds.size).toBe(16);
    // Periodic noise meets itself at the wrap.
    expect(periodicNoise(0.3, 2.7, 5)).toBeCloseTo(periodicNoise(5.3, 7.7, 5));
    expect(tileNoise(0.3, 2.7, 5, 3)).toBeCloseTo(tileNoise(5.3, 5.7, 5, 3));
  });

  it('makes floor grain that repeats every cell, so a floor can be painted one cell at a time', () => {
    const office = planks('x', 0.25, 1.6, 3, CELL);
    const studio = planks('y', 0.2, 2, 5, CELL);
    for (const [x, y] of [
      [1.3, 2.7],
      [0.05, 7.9],
      [5.55, 3.21],
    ] as const) {
      for (const g of [office, studio]) {
        const here = g(x, y, 0, 'top', 0, 0);
        expect(g(x + CELL, y, 0, 'top', 0, 0)).toBeCloseTo(here, 9);
        expect(g(x, y + CELL, 0, 'top', 0, 0)).toBeCloseTo(here, 9);
      }
    }
    // The wood itself joins up end to end.
    const wood = woodGrain('x');
    expect(wood(0.5 + CELL, 0.3, 0, 'top', 0, 0)).toBeCloseTo(wood(0.5, 0.3, 0, 'top', 0, 0), 9);
  });

  it('picks pure shades near a level and dithers only between', () => {
    const m = material(0x808080);
    const shades = new Set<number>();
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) shades.add(pick(m, 3.1, x, y));
    expect(shades).toEqual(new Set([m.ramp[3]]));
    shades.clear();
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) shades.add(pick(m, 3.5, x, y));
    expect(shades).toEqual(new Set([m.ramp[3], m.ramp[4]]));
  });
});

describe('solids', () => {
  it('paints a box with a light top, a mid right side and a dark left side', () => {
    const c = new PixelCanvas(-40, -60, 80, 100);
    const m = material(0x7799bb);
    const tags = box(c, 0, 0, 0, 1, 1, 20, m, { rim: 0, gradient: 0, ao: false });
    const at = (x: number, y: number, z: number) => {
      const [px, py] = project(x, y, z);
      return [Math.floor(px), Math.floor(py)] as const;
    };
    const top = at(0.5, 0.5, 20);
    const left = at(0.5, 1, 10);
    const right = at(1, 0.5, 10);
    expect(c.tagAt(...top)).toBe(tags.top);
    expect(c.tagAt(left[0], left[1] - 1)).toBe(tags.left);
    expect(c.tagAt(right[0], right[1] - 1)).toBe(tags.right);
    const l = (p: readonly [number, number]) => toHsl(c.colorAt(p[0], p[1]))[2];
    expect(l(top)).toBeGreaterThan(l([right[0], right[1] - 1]));
    expect(l([right[0], right[1] - 1])).toBeGreaterThan(l([left[0], left[1] - 1]));
  });

  it('casts a soft contact shadow that fades out', () => {
    const c = new PixelCanvas(-60, -10, 120, 60);
    shadow(c, 0.25, 0.25, 0.5, 0.5, 0.2, 0.3);
    const [cx, cy] = project(0.5, 0.5);
    expect(c.tagAt(cx, cy)).toBe(SHADOW);
    expect(c.alphaAt(cx, cy)).toBeCloseTo(0.3);
    const [ex, ey] = project(0.5, 0.94);
    expect(c.alphaAt(ex, ey)).toBeLessThan(0.3);
  });
});

describe('painted furniture', () => {
  const painters = {
    desk: paintDesk,
    deskTop: paintDeskTop,
    chair: paintChair,
    rack: paintRack,
    table: paintTable,
    coffee: paintCoffee,
    board: paintBoard,
    plant: paintPlant,
    shelf: paintShelf,
    cooler: paintCooler,
    sofa: paintSofa,
    wallX: () => paintInnerWall('x'),
    wallY: () => paintInnerWall('y'),
  };

  it('paints every kind, with something solid near its tile', () => {
    for (const [name, paint] of Object.entries(painters)) {
      const c = paint();
      expect(opaque(c), name).toBeGreaterThan(60);
      // Furniture stands on its tile: the canvas reaches below the tile's top corner.
      expect(c.top + c.height, name).toBeGreaterThan(0);
    }
  });

  it('is the same drawing every time', () => {
    expect([...paintPlant().rgba()]).toEqual([...paintPlant().rgba()]);
  });

  it('lights the edge of the monitor seen from behind', () => {
    const light = paintScreen();
    const [mx, my] = project(MONITOR.x, MONITOR.y);
    // The case is the screen with its bezel; its back faces the viewer (decision 52).
    const caseLeft = Math.round(mx) + SCREEN.x - 2;
    const caseTop = Math.round(my) + SCREEN.y - 2;
    const caseWidth = SCREEN.w + 4;
    // The light runs along the case's top and down its left side, just outside it.
    expect(light.left).toBe(caseLeft - 1);
    expect(light.top).toBe(caseTop - 1);
    expect(light.alphaAt(caseLeft, caseTop - 1)).toBe(1);
    expect(light.alphaAt(caseLeft + caseWidth - 1, caseTop - 1)).toBe(1);
    expect(light.alphaAt(caseLeft - 1, caseTop + 2)).toBe(1);
    // Nothing of it covers the back of the case itself.
    expect(light.alphaAt(caseLeft + 4, caseTop + 4)).toBe(0);
    const desk = paintDesk();
    expect(desk.alphaAt(caseLeft + 4, caseTop + 4)).toBe(1);
    expect(desk.alphaAt(caseLeft, caseTop)).toBe(1);
  });
});

describe('painted room', () => {
  it('covers every tile of the floor, for every office', () => {
    for (const level of [1, 2, 3]) {
      const plan = makePlan(level);
      const floor = paintFloor(plan);
      for (let y = 0; y < plan.height; y++) {
        for (let x = 0; x < plan.width; x++) {
          const t = toScreen(x + 0.5, y + 0.5);
          expect(floor.alphaAt(Math.floor(t.sx), Math.floor(t.sy)), `${level}: ${x},${y}`).toBe(1);
        }
      }
    }
  });

  it('repeats a big floor cell by cell, away from the walls and the side rooms', () => {
    const plan = makePlan(3, 30);
    const floor = paintFloor(plan);
    for (const [x, y] of [
      [6.3, 6.6],
      [7.9, 5.1],
      [9.45, 4.5],
    ] as const) {
      const a = toScreen(x, y);
      const b = toScreen(x, y + CELL);
      expect(floor.colorAt(Math.floor(b.sx), Math.floor(b.sy))).toBe(
        floor.colorAt(Math.floor(a.sx), Math.floor(a.sy)),
      );
    }
  });

  it('leaves a hole in the wall for each pane, and only there', () => {
    for (const level of [1, 2, 3]) {
      const plan = makePlan(level);
      const walls = paintWalls(plan);
      const panes = paneShapes(plan);
      expect(panes).toHaveLength(plan.windows.length);
      for (const w of plan.windows) {
        // A spot inside the glass, clear of the mullion and the transom.
        const along = w.from + (w.to - w.from) * 0.3;
        const z = PANE_BOTTOM + (PANE_TOP - PANE_BOTTOM) * 0.4;
        const t = w.side === 'left' ? toScreen(-0.1, along) : toScreen(along, -0.1);
        expect(
          walls.alphaAt(Math.floor(t.sx), Math.floor(t.sy - z)),
          `${level} ${w.side} ${w.from}`,
        ).toBeLessThan(1);
      }
      // A plain stretch of wall far from every window is solid.
      const solid = toScreen(0, 0.3);
      expect(walls.alphaAt(Math.floor(solid.sx) - 2, Math.floor(solid.sy) - 20)).toBe(1);
    }
  });
});
