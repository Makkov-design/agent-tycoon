import { Rng, randomOutfit } from '@agent-tycoon/shared';
import type { Outfit } from '@agent-tycoon/shared';

/**
 * The windows' side of the wardrobe (milestone 27): the ready-made outfits, a random one, and
 * the sections the «Dress up» window and the «Look» step are laid out in. The slots and their
 * variants come from the shared contract (`WARDROBE`, `SWATCHES`); nothing here knows how a
 * person is drawn.
 */

export const WARDROBE_TABS = ['body', 'hair', 'clothes', 'extras'] as const;
export type WardrobeTab = (typeof WARDROBE_TABS)[number];

/** The ready-made outfits: a whole set of clothes in one tap; skin and hair style stay the owner's. */
export const PRESETS = ['garage', 'corporate', 'cyberpunk'] as const;
export type Preset = (typeof PRESETS)[number];

export function presetOutfit(preset: Preset, base: Outfit): Outfit {
  switch (preset) {
    case 'garage':
      return {
        ...base,
        hair: { ...base.hair },
        top: { style: 'hoodie', color: '#2f3542' },
        bottom: { style: 'jeans', color: '#3b4a63' },
        shoes: 'sneakers',
        glasses: 'none',
        headwear: 'headphones',
        accessory: 'none',
      };
    case 'corporate':
      return {
        ...base,
        hair: { ...base.hair },
        top: { style: 'suit', color: '#1e1f26' },
        bottom: { style: 'trousers', color: '#1e1f26' },
        shoes: 'shoes',
        glasses: 'square',
        headwear: 'none',
        accessory: 'tie',
      };
    case 'cyberpunk':
      return {
        ...base,
        hair: { style: base.hair.style, color: '#22d3ee' },
        top: { style: 'hoodie', color: '#1e1f26' },
        bottom: { style: 'trousers', color: '#2f3542' },
        shoes: 'boots',
        glasses: 'dark',
        headwear: 'beanie',
        accessory: 'pin',
      };
  }
}

/** Someone new from the wardrobe, by the throw of a die (not the office's own). */
export function randomLook(): Outfit {
  return randomOutfit(new Rng((Math.random() * 0x100000000) >>> 0));
}

/** A colour as the wardrobe keeps it: `#rrggbb`, lower case; null for anything else. */
export function cleanColor(value: string): string | null {
  const v = value.trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(v) ? v : null;
}
