import { describe, expect, it, vi } from 'vitest';
import type { Renderer } from 'pixi.js';
import { channels } from '../src/scene/art/color';
import { paintOutside } from '../src/scene/art/outside';
import { daylightAt, localMinutes } from '../src/scene/daylight';
import { makePlan } from '../src/scene/iso';
import { clipToRect, panesOf, sunPatches, windowGlows, roomLamps } from '../src/scene/lights';
import { Lighting, roomOutline } from '../src/scene/lighting';
import { toScreen, WALL_H } from '../src/scene/iso';

const brightness = (c: number) => channels(c).reduce((a, b) => a + b, 0) / 3;
const hour = 60;

describe('the light of the hour', () => {
  it('reads the time of day off a date', () => {
    expect(localMinutes(new Date(2026, 9, 12, 18, 45, 30))).toBe(18 * 60 + 45.5);
    expect(localMinutes(new Date(2026, 9, 12, 0, 0, 0))).toBe(0);
  });

  it('is bright with the sun up by day and lamp-lit with stars at night', () => {
    const noon = daylightAt(12.5 * hour);
    const night = daylightAt(23 * hour);
    expect(brightness(noon.ambient)).toBeGreaterThan(220);
    expect(noon.sun).toBe(1);
    expect(noon.lamps).toBe(0);
    expect(noon.stars).toBe(0);
    expect(brightness(night.ambient)).toBeLessThan(160);
    expect(night.sun).toBe(0);
    expect(night.lamps).toBe(1);
    expect(night.stars).toBe(1);
    // Night is blue, the golden hour warm.
    const [r, , b] = channels(night.ambient);
    expect(b).toBeGreaterThan(r);
    const [gr, , gb] = channels(daylightAt(18 * hour).ambient);
    expect(gr).toBeGreaterThan(gb);
  });

  it('brings the sun in through the left wall in the morning and the right wall in the evening', () => {
    expect(daylightAt(7 * hour).azimuth).toBeLessThan(0.15);
    expect(daylightAt(19 * hour).azimuth).toBeGreaterThan(0.85);
    expect(daylightAt(12.9 * hour).azimuth).toBeCloseTo(0.5, 1);
  });

  it('changes smoothly from minute to minute and wraps round midnight', () => {
    for (let m = 0; m < 24 * hour; m++) {
      const a = daylightAt(m);
      const b = daylightAt(m + 1);
      for (const k of ['ambient', 'zenith', 'horizon'] as const) {
        const ca = channels(a[k]);
        const cb = channels(b[k]);
        for (let i = 0; i < 3; i++) expect(Math.abs(ca[i]! - cb[i]!), `${k} at ${m}`).toBeLessThanOrEqual(4);
      }
      expect(Math.abs(a.sun - b.sun)).toBeLessThan(0.02);
      expect(Math.abs(a.lamps - b.lamps)).toBeLessThan(0.02);
    }
    expect(daylightAt(-60)).toEqual(daylightAt(23 * hour));
    expect(daylightAt(24 * hour + 5)).toEqual(daylightAt(5));
  });
});

/** Scene (screen) units back to floor tiles. */
const toFloor = (sx: number, sy: number): [number, number] => [sx / 64 + sy / 32, sy / 32 - sx / 64];

describe('sunlight through the windows', () => {
  const studio = makePlan(3, 30);

  it('splits each window into its four panes, inside the window', () => {
    for (const span of studio.windows) {
      const panes = panesOf(span);
      expect(panes).toHaveLength(4);
      for (const [u0, u1, z0, z1] of panes) {
        expect(u0).toBeGreaterThan(span.from);
        expect(u1).toBeLessThan(span.to);
        expect(z1).toBeGreaterThan(z0);
      }
    }
  });

  it('throws no patches at night and keeps every patch on the floor', () => {
    expect(sunPatches(studio, daylightAt(23 * hour))).toEqual([]);
    for (const h of [7, 9, 12.5, 16, 18.5]) {
      const patches = sunPatches(studio, daylightAt(h * hour));
      expect(patches.length, `${h}:00`).toBeGreaterThan(0);
      for (const p of patches) {
        for (let i = 0; i < p.points.length; i += 2) {
          const [x, y] = toFloor(p.points[i]!, p.points[i + 1]!);
          expect(x).toBeGreaterThanOrEqual(-1e-6);
          expect(y).toBeGreaterThanOrEqual(-1e-6);
          expect(x).toBeLessThanOrEqual(studio.width + 1e-6);
          expect(y).toBeLessThanOrEqual(studio.height + 1e-6);
        }
      }
    }
  });

  it('comes in through the wall the sun is behind, longer the lower the sun', () => {
    const garage = makePlan(1);
    // The garage has one window, on the left wall: lit in the morning, dark by evening.
    expect(sunPatches(garage, daylightAt(8 * hour)).length).toBeGreaterThan(0);
    expect(sunPatches(garage, daylightAt(19 * hour))).toEqual([]);
    const reach = (h: number) => {
      let far = 0;
      for (const p of sunPatches(studio, daylightAt(h * hour))) {
        for (let i = 0; i < p.points.length; i += 2) {
          const [x, y] = toFloor(p.points[i]!, p.points[i + 1]!);
          far = Math.max(far, Math.min(x, y));
        }
      }
      return far;
    };
    expect(reach(18.5)).toBeGreaterThan(reach(12.5));
  });

  it('cuts a polygon to the room', () => {
    const square = clipToRect(
      [
        [-1, -1],
        [2, -1],
        [2, 2],
        [-1, 2],
      ],
      1,
      1,
    );
    expect(square.map(([x, y]) => `${x + 0},${y + 0}`).sort()).toEqual(['0,0', '0,1', '1,0', '1,1']);
    expect(
      clipToRect(
        [
          [5, 5],
          [6, 5],
          [6, 6],
        ],
        1,
        1,
      ),
    ).toEqual([]);
  });

  it('glows in front of every window and lights the coffee corner and the door at night', () => {
    expect(windowGlows(studio)).toHaveLength(studio.windows.length);
    const lamps = roomLamps(makePlan(1));
    expect(lamps.length).toBe(2);
  });
});

describe('the view out of the windows', () => {
  const pixels = (plan = makePlan(3, 30), minutes = 12 * hour) => {
    const c = paintOutside(plan, plan.windows[0]!, daylightAt(minutes), minutes);
    const colors: number[] = [];
    for (let i = 0; i < c.color.length; i++) if (c.alpha[i]! > 0) colors.push(c.color[i]!);
    return colors;
  };

  it('fills the glass and paints the same view for the same hour', () => {
    const day = pixels();
    expect(day.length).toBeGreaterThan(2000);
    expect(pixels()).toEqual(day);
  });

  it('is light by day and dark at night, with lit windows in the city', () => {
    const avg = (cs: number[]) => cs.reduce((a, c) => a + brightness(c), 0) / cs.length;
    const day = pixels();
    const night = pixels(makePlan(3, 30), 23 * hour);
    expect(avg(day)).toBeGreaterThan(avg(night) + 60);
    expect(night.filter((c) => c === 0xffd486 || c === 0xcfe6ff).length).toBeGreaterThan(10);
    expect(day.filter((c) => c === 0xffd486).length).toBe(0);
  });

  it('looks out on something different from each kind of office', () => {
    const night = (level: number) => pixels(makePlan(level), 23 * hour);
    expect(night(1)).not.toEqual(night(2));
    expect(night(2)).not.toEqual(night(3));
  });
});

describe('Lighting', () => {
  it('covers the whole room, walls and slab included, with its outline', () => {
    for (const level of [1, 2, 3]) {
      const plan = makePlan(level, 30);
      const outline = roomOutline(plan, 10);
      const inside = (x: number, y: number) => {
        // Convex, listed clockwise on screen: every point is on the inner side of every edge.
        for (let i = 0; i < outline.length; i += 2) {
          const j = (i + 2) % outline.length;
          const [ax, ay, bx, by] = [outline[i]!, outline[i + 1]!, outline[j]!, outline[j + 1]!];
          if ((bx - ax) * (y - ay) - (by - ay) * (x - ax) < 0) return false;
        }
        return true;
      };
      for (const [gx, gy] of [
        [0, 0],
        [plan.width, 0],
        [0, plan.height],
        [plan.width, plan.height],
      ]) {
        const p = toScreen(gx!, gy!);
        expect(inside(p.sx, p.sy), `floor corner ${gx},${gy}`).toBe(true);
        expect(inside(p.sx, p.sy + 12)).toBe(true);
        if (gx === 0 || gy === 0) expect(inside(p.sx, p.sy - WALL_H + 2)).toBe(true);
      }
    }
  });

  it('draws nothing without a renderer that can draw into textures', () => {
    const lighting = new Lighting();
    lighting.layout(makePlan(1), { render: vi.fn() } as unknown as Renderer);
    lighting.update({ light: daylightAt(23 * hour), screens: [] });
    expect(lighting.draws).toBe(0);
    expect(lighting.shade.children).toHaveLength(0);
  });

  it('lays the sun on the floor by day and takes it away at night', () => {
    const lighting = new Lighting();
    lighting.layout(makePlan(2), null);
    lighting.update({ light: daylightAt(9 * hour), screens: [] });
    expect(lighting.sunlight.context.instructions.length).toBeGreaterThan(0);
    lighting.update({ light: daylightAt(23 * hour), screens: [] });
    expect(lighting.sunlight.context.instructions.length).toBe(0);
  });
});
