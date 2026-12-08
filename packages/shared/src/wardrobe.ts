/**
 * The wardrobe: one set of slots every person in the office is dressed from (founder plan
 * §6). The founder picks them in the wardrobe window; an employee's look and role map onto
 * them with nothing lost (`outfitOf`), so the same drawings serve everyone. Plain data:
 * the scene draws every variant listed here, the windows list them by id (their names are
 * the windows' own translations), the server checks and picks them.
 *
 * A new variant goes at the end of its list, with its drawing in the scene: an id is never
 * renamed or reused, because saves keep it.
 */
import { Rng } from './rng';
import type { AgentLook, Role } from './types';

/** Hair styles. The first four are the agents' `hairStyle` 0 to 3, in that order. */
export const HAIR_STYLES = ['short', 'long', 'bun', 'side', 'curly', 'buzz', 'ponytail', 'afro'] as const;
export type HairStyle = (typeof HAIR_STYLES)[number];

export const TOPS = ['tshirt', 'hoodie', 'shirt', 'blazer', 'suit'] as const;
export type Top = (typeof TOPS)[number];

export const BOTTOMS = ['trousers', 'jeans', 'skirt', 'shorts'] as const;
export type Bottom = (typeof BOTTOMS)[number];

export const SHOES = ['sneakers', 'shoes', 'boots'] as const;
export type Shoes = (typeof SHOES)[number];

export const GLASSES = ['none', 'round', 'square', 'dark'] as const;
export type Glasses = (typeof GLASSES)[number];

export const HEADWEAR = ['none', 'cap', 'beanie', 'beret', 'headphones'] as const;
export type Headwear = (typeof HEADWEAR)[number];

export const ACCESSORIES = ['none', 'watch', 'badge', 'scarf', 'pin', 'tie', 'pen'] as const;
export type Accessory = (typeof ACCESSORIES)[number];

/** What a person wears. Colours are `#rrggbb`; any colour is allowed, the swatches are a start. */
export interface Outfit {
  skin: string;
  hair: { style: HairStyle; color: string };
  top: { style: Top; color: string };
  bottom: { style: Bottom; color: string };
  shoes: Shoes;
  glasses: Glasses;
  headwear: Headwear;
  accessory: Accessory;
}

/** The slots and their variants, in the order a wardrobe window shows them. */
export const WARDROBE = {
  hair: HAIR_STYLES,
  top: TOPS,
  bottom: BOTTOMS,
  shoes: SHOES,
  glasses: GLASSES,
  headwear: HEADWEAR,
  accessory: ACCESSORIES,
} as const;

/** Colours the windows offer for each coloured slot. */
export const SWATCHES = {
  skin: ['#f6dcc4', '#f3d2b3', '#e8b98f', '#c98e62', '#a46a43', '#7a4b2e', '#5c3a24', '#f1c9a5'],
  hair: ['#1c1c24', '#2b1d14', '#5a3a22', '#a0662b', '#d8b25a', '#b8432f', '#8f8f99', '#3b2a4d'],
  cloth: [
    '#3d7fd9',
    '#2fa39a',
    '#8e6bd8',
    '#e08a2c',
    '#d9568f',
    '#c0504d',
    '#4f9a4a',
    '#e9c46a',
    '#f2f2f2',
    '#8a8f9c',
    '#2f3542',
    '#1e1f26',
    '#3b4a63',
    '#4a3b2f',
    '#7a5a3a',
    '#22d3ee',
  ],
} as const;

/** What a role wears besides its shirt colour: the badge, the headphones, the beret. */
const ROLE_WEAR: Record<Role, { top: Top; headwear: Headwear; accessory: Accessory }> = {
  pm: { top: 'shirt', headwear: 'none', accessory: 'tie' },
  architect: { top: 'shirt', headwear: 'none', accessory: 'pen' },
  developer: { top: 'hoodie', headwear: 'headphones', accessory: 'none' },
  qa: { top: 'tshirt', headwear: 'none', accessory: 'badge' },
  designer: { top: 'tshirt', headwear: 'beret', accessory: 'none' },
};

/** An employee dressed from their look and role: the same person they have always been. */
export function outfitOf(look: AgentLook, role: Role): Outfit {
  const wear = ROLE_WEAR[role];
  const styles = 4;
  return {
    skin: look.skin,
    hair: { style: HAIR_STYLES[((look.hairStyle % styles) + styles) % styles]!, color: look.hair },
    top: { style: wear.top, color: look.shirt },
    bottom: { style: 'trousers', color: look.pants },
    shoes: 'shoes',
    glasses: look.glasses ? 'square' : 'none',
    headwear: wear.headwear,
    accessory: wear.accessory,
  };
}

/** Someone new, dressed at random from the swatches. */
export function randomOutfit(rng: Rng): Outfit {
  return {
    skin: rng.pick(SWATCHES.skin),
    hair: { style: rng.pick(HAIR_STYLES), color: rng.pick(SWATCHES.hair) },
    top: { style: rng.pick(TOPS), color: rng.pick(SWATCHES.cloth) },
    bottom: { style: rng.pick(BOTTOMS), color: rng.pick(SWATCHES.cloth) },
    shoes: rng.pick(SHOES),
    glasses: rng.chance(0.3) ? rng.pick(GLASSES.slice(1)) : 'none',
    headwear: rng.chance(0.3) ? rng.pick(HEADWEAR.slice(1)) : 'none',
    accessory: rng.chance(0.4) ? rng.pick(ACCESSORIES.slice(1)) : 'none',
  };
}

/**
 * The founder's first outfit in a world (milestone 27): random, but the same for the same seed,
 * from a die of its own so the office's own randomness stays as it was. A new office gets it at
 * creation, an old save's founder in the migration to version 20.
 */
export function startingOutfit(seed: number): Outfit {
  return randomOutfit(new Rng((seed ^ 0x5eedf00d) >>> 0));
}

/** A copy of an outfit that shares nothing with the original (what a client sent is kept as a copy). */
export function copyOutfit(o: Outfit): Outfit {
  return { ...o, hair: { ...o.hair }, top: { ...o.top }, bottom: { ...o.bottom } };
}

/** Whether two outfits are the same, slot for slot. */
export function sameOutfit(a: Outfit, b: Outfit): boolean {
  return (
    a.skin === b.skin &&
    a.hair.style === b.hair.style &&
    a.hair.color === b.hair.color &&
    a.top.style === b.top.style &&
    a.top.color === b.top.color &&
    a.bottom.style === b.bottom.style &&
    a.bottom.color === b.bottom.color &&
    a.shoes === b.shoes &&
    a.glasses === b.glasses &&
    a.headwear === b.headwear &&
    a.accessory === b.accessory
  );
}

const COLOR = /^#[0-9a-f]{6}$/i;

/** Whether `value` is a whole outfit with known variants and proper colours (for what a client sends). */
export function isOutfit(value: unknown): value is Outfit {
  if (!value || typeof value !== 'object') return false;
  const o = value as Record<string, unknown>;
  const colored = (slot: unknown, list: readonly string[]) => {
    if (!slot || typeof slot !== 'object') return false;
    const s = slot as Record<string, unknown>;
    return list.includes(s.style as string) && typeof s.color === 'string' && COLOR.test(s.color);
  };
  return (
    typeof o.skin === 'string' &&
    COLOR.test(o.skin) &&
    colored(o.hair, HAIR_STYLES) &&
    colored(o.top, TOPS) &&
    colored(o.bottom, BOTTOMS) &&
    (SHOES as readonly unknown[]).includes(o.shoes) &&
    (GLASSES as readonly unknown[]).includes(o.glasses) &&
    (HEADWEAR as readonly unknown[]).includes(o.headwear) &&
    (ACCESSORIES as readonly unknown[]).includes(o.accessory)
  );
}
