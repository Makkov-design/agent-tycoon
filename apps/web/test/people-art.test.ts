import { describe, expect, it } from 'vitest';
import {
  ACCESSORIES,
  BOTTOMS,
  GLASSES,
  HAIR_STYLES,
  HEADWEAR,
  Rng,
  SHOES,
  TOPS,
  outfitOf,
  randomOutfit,
} from '@agent-tycoon/shared';
import type { Outfit } from '@agent-tycoon/shared';
import type { PixelCanvas } from '../src/scene/art/canvas';
import {
  HEAD_BOTTOM,
  PEOPLE_ART,
  paintArm,
  paintBody,
  paintEyes,
  paintFace,
  paintGlasses,
  paintHair,
  paintHeadwear,
  paintLegs,
  paintMouth,
  paintPerson,
  paintProp,
  partKey,
} from '../src/scene/art/people';
import type { ArmPose, LegsFrame, PersonPose } from '../src/scene/art/people';

const BASE: Outfit = outfitOf(
  { skin: '#f1c9a5', hair: '#2b1d14', shirt: '#3d7fd9', pants: '#2f3542', hairStyle: 0, glasses: false },
  'developer',
);
const ARM_POSES = Object.keys(PEOPLE_ART.ARMS) as ArmPose[];
const LEG_FRAMES = Object.keys(PEOPLE_ART.LEGS) as LegsFrame[];

/** The opaque pixels of a canvas, as "x,y" in scene units. */
function opaque(c: PixelCanvas): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < c.alpha.length; i++) {
    if (c.alpha[i]! > 0.5) out.add(`${c.left + (i % c.width)},${c.top + Math.floor(i / c.width)}`);
  }
  return out;
}

/** How many separate pieces the opaque pixels make (touching sides join). */
function pieces(c: PixelCanvas): number {
  const left = opaque(c);
  let count = 0;
  for (const start of left) {
    if (!left.has(start)) continue;
    count++;
    const stack = [start];
    left.delete(start);
    while (stack.length) {
      const [x, y] = stack.pop()!.split(',').map(Number) as [number, number];
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const k = `${x + dx},${y + dy}`;
        if (left.delete(k)) stack.push(k);
      }
    }
  }
  return count;
}

const same = (a: PixelCanvas | null, b: PixelCanvas | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.left === b.left &&
    a.top === b.top &&
    a.width === b.width &&
    Buffer.from(a.rgba()).equals(Buffer.from(b.rgba())));

describe('people art', () => {
  it('paints every variant of every slot', () => {
    for (const style of HAIR_STYLES) {
      const o = { ...BASE, hair: { ...BASE.hair, style } };
      expect(opaque(paintHair(o, 'front')!).size, style).toBeGreaterThan(60);
    }
    for (const style of TOPS)
      expect(opaque(paintBody({ ...BASE, top: { ...BASE.top, style } })).size).toBeGreaterThan(200);
    for (const style of BOTTOMS) {
      expect(opaque(paintLegs({ ...BASE, bottom: { ...BASE.bottom, style } }, 'stand')).size).toBeGreaterThan(
        40,
      );
    }
    for (const shoes of SHOES)
      expect(opaque(paintLegs({ ...BASE, shoes }, 'stand')).size).toBeGreaterThan(40);
    for (const glasses of GLASSES) {
      const c = paintGlasses({ ...BASE, glasses });
      if (glasses === 'none') expect(c).toBeNull();
      else expect(opaque(c!).size, glasses).toBeGreaterThan(8);
    }
    for (const headwear of HEADWEAR) {
      const c = paintHeadwear({ ...BASE, headwear });
      if (headwear === 'none') expect(c).toBeNull();
      else expect(opaque(c!).size, headwear).toBeGreaterThan(20);
    }
    // Every accessory shows: on the chest, or on the wrist of the near arm.
    const plain = { ...BASE, accessory: 'none' as const };
    for (const accessory of ACCESSORIES.slice(1)) {
      const o = { ...BASE, accessory };
      const changed =
        !same(paintBody(o), paintBody(plain)) ||
        !same(paintArm(o, 'down', false), paintArm(plain, 'down', false));
      expect(changed, accessory).toBe(true);
    }
  });

  it('gives every hair style a look of its own', () => {
    const drawn = HAIR_STYLES.map((style) => {
      const o = { ...BASE, hair: { ...BASE.hair, style } };
      return [paintHair(o, 'front'), paintHair(o, 'back')] as const;
    });
    for (let i = 0; i < drawn.length; i++) {
      for (let j = i + 1; j < drawn.length; j++) {
        const alike = same(drawn[i]![0], drawn[j]![0]) && same(drawn[i]![1], drawn[j]![1]);
        expect(alike, `${HAIR_STYLES[i]} and ${HAIR_STYLES[j]}`).toBe(false);
      }
    }
  });

  it('shades a face with light and shadow, not one flat colour', () => {
    const face = paintFace(BASE);
    const colors = new Set<number>();
    for (let i = 0; i < face.color.length; i++) if (face.alpha[i]! > 0) colors.add(face.color[i]!);
    expect(colors.size).toBeGreaterThanOrEqual(5);
  });

  it('holds together: head on the neck, arms on the shoulders, hats on the head', () => {
    const poses: PersonPose[] = [
      {},
      ...ARM_POSES.map((near) => ({ near })),
      ...ARM_POSES.map((far) => ({ far })),
      ...LEG_FRAMES.map((legs) => ({ legs })),
      { near: 'forward', far: 'down', prop: 'cupHeld' },
      { near: 'chin', prop: 'cupSip', eyes: 'closed' },
      { near: 'forward', far: 'forward', prop: 'book', headDrop: 2 },
      { legs: 'sit', near: 'forward', far: 'forward', headDrop: 4, eyes: 'closed' },
    ];
    const rng = new Rng(7);
    const outfits = [BASE, ...Array.from({ length: 24 }, () => randomOutfit(rng))];
    for (const headwear of HEADWEAR) outfits.push({ ...BASE, headwear });
    for (const style of HAIR_STYLES) outfits.push({ ...BASE, hair: { ...BASE.hair, style } });
    // The check itself: a head lifted off the neck is a second piece.
    expect(pieces(paintPerson(BASE, { headDrop: -12 }))).toBeGreaterThan(1);
    for (const o of outfits) {
      for (const pose of poses) {
        expect(pieces(paintPerson(o, pose)), JSON.stringify({ o, pose })).toBe(1);
      }
    }
  });

  it('stands on its feet with the head above the body', () => {
    const person = paintPerson(BASE);
    expect(person.top + person.height).toBe(1);
    const legs = paintLegs(BASE, 'stand');
    expect(legs.top + legs.height).toBe(1);
    expect(HEAD_BOTTOM).toBeLessThan(-20);
    expect(paintFace(BASE).top).toBeGreaterThan(-60);
  });

  it('names in each bake key everything that drawing shows', () => {
    // Two people whose key for a part matches get the very same drawing for it.
    const rng = new Rng(11);
    const parts: [Parameters<typeof partKey>[1], (o: Outfit) => PixelCanvas | null][] = [
      ['face', paintFace],
      ['eyes', (o) => paintEyes(o, 'open', 'happy')],
      ['mouth', (o) => paintMouth(o, 'sad')],
      ['hair', (o) => paintHair(o, 'front')],
      ['hairBack', (o) => paintHair(o, 'back')],
      ['hat', paintHeadwear],
      ['glasses', paintGlasses],
      ['body', paintBody],
      ['arm', (o) => paintArm(o, 'forward', false)],
      ['legs', (o) => paintLegs(o, 'walk1')],
    ];
    for (let n = 0; n < 40; n++) {
      const a = randomOutfit(rng);
      const b = randomOutfit(rng);
      // One slot of `b` at a time onto `a`: the parts whose key holds must not change.
      const swaps: Outfit[] = [
        { ...a, skin: b.skin },
        { ...a, hair: b.hair },
        { ...a, top: b.top },
        { ...a, bottom: b.bottom },
        { ...a, shoes: b.shoes },
        { ...a, glasses: b.glasses },
        { ...a, headwear: b.headwear },
        { ...a, accessory: b.accessory },
      ];
      for (const c of swaps) {
        for (const [part, paint] of parts) {
          if (partKey(a, part) !== partKey(c, part)) continue;
          expect(same(paint(a), paint(c)), `${part}: ${JSON.stringify(a)} vs ${JSON.stringify(c)}`).toBe(
            true,
          );
        }
      }
    }
  });

  it('paints the things people hold', () => {
    for (const prop of ['cupHeld', 'cupSip', 'book'] as const)
      expect(opaque(paintProp(prop)).size).toBeGreaterThan(12);
  });
});
