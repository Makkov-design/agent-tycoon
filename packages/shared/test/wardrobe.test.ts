import { describe, expect, it } from 'vitest';
import {
  ACCESSORIES,
  BOTTOMS,
  GLASSES,
  HAIR_STYLES,
  HEADWEAR,
  ROLES,
  Rng,
  SHOES,
  SWATCHES,
  TOPS,
  WARDROBE,
  copyOutfit,
  isOutfit,
  makeLook,
  outfitOf,
  randomOutfit,
  sameOutfit,
  startingOutfit,
} from '../src';
import type { Outfit } from '../src';

describe('wardrobe', () => {
  it('dresses an employee from their look with nothing lost', () => {
    const rng = new Rng(3);
    for (const role of ROLES) {
      for (let n = 0; n < 20; n++) {
        const look = makeLook(rng, role);
        const o = outfitOf(look, role);
        expect(o.skin).toBe(look.skin);
        expect(o.hair.color).toBe(look.hair);
        expect(o.hair.style).toBe(HAIR_STYLES[look.hairStyle]);
        expect(o.top.color).toBe(look.shirt);
        expect(o.bottom.color).toBe(look.pants);
        expect(o.glasses !== 'none').toBe(look.glasses);
        expect(isOutfit(o)).toBe(true);
      }
    }
  });

  it('keeps the four old hair styles first, in their order', () => {
    expect(HAIR_STYLES.slice(0, 4)).toEqual(['short', 'long', 'bun', 'side']);
    const look = {
      skin: '#f1c9a5',
      hair: '#2b1d14',
      hairStyle: 6,
      shirt: '#3d7fd9',
      pants: '#2f3542',
      glasses: false,
    };
    // An index past the old four (or below zero) still lands on one of them.
    expect(outfitOf(look, 'pm').hair.style).toBe('bun');
    expect(outfitOf({ ...look, hairStyle: -1 }, 'pm').hair.style).toBe('side');
  });

  it('dresses each role in what it is known by', () => {
    const look = {
      skin: '#f1c9a5',
      hair: '#2b1d14',
      hairStyle: 0,
      shirt: '#3d7fd9',
      pants: '#2f3542',
      glasses: false,
    };
    expect(outfitOf(look, 'pm')).toMatchObject({ top: { style: 'shirt' }, accessory: 'tie' });
    expect(outfitOf(look, 'developer')).toMatchObject({ top: { style: 'hoodie' }, headwear: 'headphones' });
    expect(outfitOf(look, 'qa')).toMatchObject({ accessory: 'badge' });
    expect(outfitOf(look, 'designer')).toMatchObject({ headwear: 'beret' });
  });

  it('dresses someone new from the lists and the swatches, the same way for the same seed', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    for (let n = 0; n < 50; n++) {
      const o = randomOutfit(a);
      expect(randomOutfit(b)).toEqual(o);
      expect(isOutfit(o)).toBe(true);
      expect(SWATCHES.skin).toContain(o.skin);
      expect(SWATCHES.hair).toContain(o.hair.color);
      expect(SWATCHES.cloth).toContain(o.top.color);
    }
  });

  it('lists every slot once, with no variant named twice', () => {
    expect(WARDROBE).toEqual({
      hair: HAIR_STYLES,
      top: TOPS,
      bottom: BOTTOMS,
      shoes: SHOES,
      glasses: GLASSES,
      headwear: HEADWEAR,
      accessory: ACCESSORIES,
    });
    for (const list of Object.values(WARDROBE)) expect(new Set(list).size).toBe(list.length);
    for (const list of [GLASSES, HEADWEAR, ACCESSORIES]) expect(list[0]).toBe('none');
  });

  it('turns away an outfit with an unknown variant, a bad colour or a missing slot', () => {
    const good: Outfit = randomOutfit(new Rng(1));
    expect(isOutfit(good)).toBe(true);
    const bad: unknown[] = [
      null,
      'outfit',
      { ...good, skin: 'red' },
      { ...good, skin: '#ff00' },
      { ...good, hair: { style: 'mohawk', color: '#000000' } },
      { ...good, hair: { style: 'short' } },
      { ...good, top: { style: 'cape', color: '#000000' } },
      { ...good, bottom: null },
      { ...good, shoes: 'slippers' },
      { ...good, glasses: true },
      { ...good, headwear: 'crown' },
      { ...good, accessory: undefined },
    ];
    for (const value of bad) expect(isOutfit(value), JSON.stringify(value)).toBe(false);
  });

  it("dresses a world's founder by its seed, from a die of its own", () => {
    const a = startingOutfit(20261008);
    expect(isOutfit(a)).toBe(true);
    expect(startingOutfit(20261008)).toEqual(a);
    expect(startingOutfit(20261009)).not.toEqual(a);
    // Not the first outfit the office's own die would give: that one stays with the office.
    expect(a).not.toEqual(randomOutfit(new Rng(20261008)));
  });

  it('copies and compares outfits slot for slot', () => {
    const a = randomOutfit(new Rng(3));
    const b = copyOutfit(a);
    expect(b).toEqual(a);
    expect(b).not.toBe(a);
    expect(b.hair).not.toBe(a.hair);
    expect(sameOutfit(a, b)).toBe(true);
    b.top.color = b.top.color === '#f2f2f2' ? '#1e1f26' : '#f2f2f2';
    expect(sameOutfit(a, b)).toBe(false);
    expect(sameOutfit(a, { ...a, shoes: a.shoes === 'boots' ? 'shoes' : 'boots' })).toBe(false);
  });
});
