import { describe, expect, it } from 'vitest';
import { PROPS, floorKey, propKey, roomDrawings, wallsKey } from '../src/scene/art/registry';
import { paintOutside } from '../src/scene/art/outside';
import { channels } from '../src/scene/art/color';
import { daylightAt } from '../src/scene/daylight';
import { makePlan } from '../src/scene/plans';
import { neonGlows, roomLamps } from '../src/scene/lights';
import { neonStrength, themedAmbient } from '../src/scene/lighting';
import { CLASSIC, NEON, OFFICE_THEMES, isOfficeTheme, themeOf } from '../src/scene/themes';
import type { PixelCanvas } from '../src/scene/art/canvas';

/** How many pixels of a drawing are drawn at all. */
function filled(c: PixelCanvas): number {
  const rgba = c.rgba();
  let n = 0;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i]! > 0) n++;
  return n;
}

/** The mean brightness of a drawing's drawn pixels, 0 to 255. */
function brightness(c: PixelCanvas): number {
  const rgba = c.rgba();
  let sum = 0;
  let n = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] === 0) continue;
    sum += (rgba[i]! + rgba[i + 1]! + rgba[i + 2]!) / 3;
    n++;
  }
  return sum / Math.max(1, n);
}

describe('office themes', () => {
  it('are named, and every name has a theme', () => {
    expect(OFFICE_THEMES).toEqual(['classic', 'neon']);
    for (const id of OFFICE_THEMES) expect(themeOf(id).id).toBe(id);
    expect(isOfficeTheme('neon')).toBe(true);
    expect(isOfficeTheme('space')).toBe(false);
    expect(isOfficeTheme(undefined)).toBe(false);
  });

  it('paint every piece of furniture, every office and the view outside in every theme', () => {
    for (const theme of [CLASSIC, NEON]) {
      for (const [name, paint] of Object.entries(PROPS))
        expect(filled(paint(theme)), `${name}@${theme.id}`).toBeGreaterThan(20);
      for (const level of [1, 2, 3]) {
        const plan = makePlan(level, 8);
        for (const [key, paint] of roomDrawings(plan, theme))
          expect(filled(paint()), key).toBeGreaterThan(1000);
        const view = paintOutside(plan, plan.windows[0]!, daylightAt(22 * 60), 22 * 60, theme);
        expect(filled(view)).toBeGreaterThan(100);
      }
    }
  });

  it('give each theme drawings of its own name, and a look of its own', () => {
    const plan = makePlan(2, 8);
    expect(floorKey(plan, NEON)).not.toBe(floorKey(plan, CLASSIC));
    expect(wallsKey(plan, NEON)).not.toBe(wallsKey(plan, CLASSIC));
    expect(propKey('desk', NEON)).not.toBe(propKey('desk', CLASSIC));
    // Neon is a night office: darker walls and furniture than the classic one.
    const [walls] = roomDrawings(plan, NEON).filter(([key]) => key.startsWith('walls'));
    const [classicWalls] = roomDrawings(plan, CLASSIC).filter(([key]) => key.startsWith('walls'));
    expect(brightness(walls![1]())).toBeLessThan(brightness(classicWalls![1]()) - 40);
    expect(brightness(PROPS.desk!(NEON))).toBeLessThan(brightness(PROPS.desk!(CLASSIC)));
  });

  it('light neon tubes in the neon theme only, brighter at night', () => {
    const plan = makePlan(2, 8);
    expect(neonGlows(plan, CLASSIC)).toEqual([]);
    const glows = neonGlows(plan, NEON);
    expect(glows.length).toBeGreaterThan(4);
    expect(new Set(glows.map((g) => g.color))).toEqual(new Set([NEON.neon!.left, NEON.neon!.right]));
    expect(neonStrength(NEON, 1)).toBeGreaterThan(neonStrength(NEON, 0));
    expect(neonStrength(CLASSIC, 1)).toBe(0);
    // The coffee corner glows in the theme's colour.
    const coffee = (t: typeof CLASSIC) => roomLamps(plan, t).find((l) => l.radius === 90)?.color;
    expect(coffee(NEON)).toBe(NEON.light.coffee);
  });

  it('keep the hour light as it is in the classic theme and tint it in neon', () => {
    for (const ambient of [0xffffff, 0x8890c0, 0x3a3f6a]) {
      expect(themedAmbient(ambient, CLASSIC)).toBe(ambient);
      const [r, g, b] = channels(themedAmbient(ambient, NEON));
      const [r0, g0, b0] = channels(ambient);
      expect(r + g + b).toBeLessThan(r0 + g0 + b0);
    }
  });
});
