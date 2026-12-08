/**
 * The people of the office, painted at one art pixel per scene unit (decision 46): the
 * same paper doll as before (legs, body, two arms, a head with eyes, mouth and hair), now
 * twice as fine and dressed from the wardrobe's slots (`Outfit`), so the founder and every
 * employee are drawn by the same parts. Each part is a small canvas with the figure's feet
 * at the origin; the scene bakes it into the atlas under a key naming everything it shows.
 *
 * The figure faces right, three quarters towards the viewer: its front is the right side,
 * its near arm and near leg are on the right. Feet stand on y 0, the legs reach y −8, the
 * body y −22, the head y −49.
 */
import type {
  Accessory,
  Bottom,
  Glasses,
  HairStyle,
  Headwear,
  Outfit,
  Shoes,
  Top,
} from '@agent-tycoon/shared';
import { PixelCanvas, SHADOW } from './canvas';
import { mix, shade } from './color';
import { Figure, figureRamp } from './figure';
import type { Brush, Form, Legend, Ramp } from './figure';
import { hash } from './noise';

// ---------------------------------------------------------------- materials

const SKIN = 0;
const HAIR = 1;
const TOP = 2;
const BOTTOM = 3;
const SHOE = 4;
const SOLE = 5;
const WHITE = 6;
const EYE = 7;
const MOUTH = 8;
const BLUSH = 9;
const INNER = 10;
const ACCENT = 11;
const METAL = 12;
const LENS = 13;
const BROW = 14;
const STRAP = 15;
const IRIS = 16;

/** A colour from `#rrggbb`. */
function rgb(css: string): number {
  const v = Number.parseInt(css.replace('#', ''), 16);
  return Number.isFinite(v) ? v : 0x888888;
}

const SHOE_COLORS: Record<Shoes, [upper: number, sole: number]> = {
  sneakers: [0xeeece6, 0xc9c4ba],
  shoes: [0x3a3038, 0x1c181e],
  boots: [0x7a5034, 0x2e231c],
};

/** The accent of an accessory: the tie, the lanyard, the scarf, the pin. */
function accentOf(o: Outfit): number {
  switch (o.accessory) {
    case 'tie':
      return o.top.style === 'suit' ? 0xb8433a : shade(rgb(o.top.color), -0.55);
    case 'badge':
      return 0xe08a2c;
    case 'scarf':
      return 0xd9a441;
    case 'pin':
      return 0xffd34d;
    default:
      return 0xb8433a;
  }
}

/** Ramps already worked out, by outfit: every part of a person is painted from the same ones. */
const rampCache = new WeakMap<Outfit, Ramp[]>();

/** The ramps a person is painted from, in material order. */
export function personRamps(o: Outfit): Ramp[] {
  let ramps = rampCache.get(o);
  if (!ramps) {
    ramps = makeRamps(o);
    rampCache.set(o, ramps);
  }
  return ramps;
}

function makeRamps(o: Outfit): Ramp[] {
  const skin = rgb(o.skin);
  const hair = rgb(o.hair.color);
  const [upper, sole] = SHOE_COLORS[o.shoes];
  return [
    figureRamp(skin, 0.5),
    figureRamp(hair, 0.62),
    figureRamp(rgb(o.top.color), 0.6),
    figureRamp(rgb(o.bottom.color), 0.6),
    figureRamp(upper, 0.6),
    figureRamp(sole, 0.5),
    figureRamp(0xf6f4ee, 0.3),
    figureRamp(0x2a2330, 0.5),
    figureRamp(mix(skin, 0x5a1e24, 0.62), 0.4),
    figureRamp(mix(skin, 0xf07a7a, 0.4), 0.2),
    figureRamp(0xeeeae2, 0.35),
    figureRamp(accentOf(o), 0.55),
    figureRamp(0xb8bec8, 0.6),
    figureRamp(0x8fb6d8, 0.5),
    figureRamp(shade(hair, -0.35), 0.4),
    figureRamp(0x2f2f3a, 0.5),
    figureRamp(0x5a3a2a, 0.5),
  ];
}

/** A brush: material, shape, level. */
const b = (mat: number, shape: number, level = 0, flat = false): Brush => ({ mat, shape, level, flat });

/** Light for the head: round, brighter at the front. */
const HEAD_FORM: Form = { back: -1.2, front: 0.8, top: 0.4, bottom: -0.4, round: 6 };
/** Limbs and the body: a cylinder lit from the front. */
const BODY_FORM: Form = { back: -1, front: 0.4, top: 0.6, bottom: -0.7 };
const HAIR_FORM: Form = { back: -1.1, front: 0.3, top: 1, bottom: -0.9 };

// ---------------------------------------------------------------- the head

/** The head's outline, row by row from the crown (y −49) to the chin: [left, right] x. */
const HEAD_SPANS: [number, number][] = [
  [-4, 3],
  [-7, 6],
  [-9, 8],
  [-10, 9],
  [-11, 10],
  [-12, 10],
  [-12, 11],
  [-13, 11],
  [-13, 11],
  [-13, 12],
  [-13, 12],
  [-13, 12],
  [-13, 12],
  [-13, 12],
  [-13, 12],
  [-13, 12],
  [-12, 12],
  [-12, 12],
  [-11, 12],
  [-11, 11],
  [-10, 11],
  [-9, 10],
  [-8, 10],
  [-7, 9],
  [-5, 8],
  [-3, 6],
];
const HEAD_TOP = -49;
export const HEAD_BOTTOM = HEAD_TOP + HEAD_SPANS.length;

/** Whether scene pixel (x, y) is on the head. */
export function onHead(x: number, y: number): boolean {
  const span = HEAD_SPANS[y - HEAD_TOP];
  return span !== undefined && x >= span[0] && x <= span[1];
}

/** The ear, on the back of the face, behind the cheek. */
const EAR = { x: -9, y: -35 };
const EAR_ROWS = ['.ss.', 'sSSs', 'sSss', 'sSss', '.ss.'];

/** The eyes: the far one narrower, both at the same height. */
const EYES_Y = -37;
const FAR_EYE_X = -3;
const NEAR_EYE_X = 4;

/** Paints the face: skin, ear, nose, cheeks (eyes, mouth and hair are their own parts). */
export function paintFace(o: Outfit): PixelCanvas {
  const f = new Figure(-14, HEAD_TOP - 1, 14, HEAD_BOTTOM + 1);
  const skin = b(SKIN, 1);
  HEAD_SPANS.forEach(([l, r], i) => {
    for (let x = l; x <= r; x++) f.put(x, HEAD_TOP + i, skin);
  });
  f.light(1, HEAD_FORM);
  // The jaw's underside and the cheek's turn into the back of the head.
  for (let x = -6; x <= 7; x++) f.nudge(x, HEAD_BOTTOM - 1, -0.3);
  f.draw(EAR_ROWS, EAR.x, EAR.y, { s: b(SKIN, 2, -0.6, true), S: b(SKIN, 2, -1.6, true) });
  // The nose: a lit tip with a touch of shade under it, turned to the right.
  f.nudge(10, -33, 0.8);
  f.nudge(10, -32, -0.6);
  // Rosy cheeks.
  const blush = b(BLUSH, 3, 0, true);
  for (const [x, y] of [
    [7, -31],
    [8, -31],
    [-5, -31],
  ] as const)
    f.put(x, y, blush);
  return f.resolve(personRamps(o), { skip: [2, 3] });
}

export type EyeState = 'open' | 'closed' | 'happy';

/** Eyes and brows. */
export function paintEyes(o: Outfit, state: EyeState, mood: Mood = 'neutral'): PixelCanvas {
  const f = new Figure(-6, EYES_Y - 4, 9, EYES_Y + 5);
  const legend: Legend = {
    e: b(EYE, 1, -0.5, true),
    i: b(IRIS, 1, -0.4, true),
    I: b(IRIS, 1, 0.9, true),
    W: b(WHITE, 1, 2, true),
  };
  if (state === 'open') {
    f.draw(['ee', 'iW', 'iI', 'I.'], FAR_EYE_X - 1, EYES_Y, legend);
    f.draw(['eee', 'eiW', 'iiI', '.I.'], NEAR_EYE_X, EYES_Y, legend);
  } else if (state === 'happy') {
    f.draw(['.e', 'e.'], FAR_EYE_X - 1, EYES_Y + 1, legend);
    f.draw(['.e.', 'e.e'], NEAR_EYE_X, EYES_Y + 1, legend);
  } else {
    f.draw(['ee'], FAR_EYE_X - 1, EYES_Y + 2, legend);
    f.draw(['eee'], NEAR_EYE_X, EYES_Y + 2, legend);
  }
  // Brows tell the mood: level, raised in the middle when worried.
  const brow = b(BROW, 2, 0, true);
  const by = EYES_Y - 2;
  if (mood === 'sad') {
    f.draw(['.bb', 'b..'], FAR_EYE_X - 2, by - 1, { b: brow });
    f.draw(['bb..', '..bb'], NEAR_EYE_X - 1, by - 1, { b: brow });
  } else {
    f.draw(['bbb'], FAR_EYE_X - 2, by, { b: brow });
    f.draw(['bbbb'], NEAR_EYE_X - 1, by, { b: brow });
  }
  return f.resolve(personRamps(o), { skip: [1, 2] });
}

export type Mood = 'happy' | 'neutral' | 'sad';

const MOUTH_ROWS: Record<Mood, string[]> = {
  happy: ['m...m', '.mrm.'],
  neutral: ['.....', '.mmm.'],
  sad: ['.mmm.', 'm...m'],
};

/** The mouth for a mood. */
export function paintMouth(o: Outfit, mood: Mood): PixelCanvas {
  const f = new Figure(0, -30, 6, -26);
  f.draw(MOUTH_ROWS[mood], 1, -29, { m: b(MOUTH, 1, 0, true), r: b(BLUSH, 1, -1, true) });
  return f.resolve(personRamps(o), { skip: [1] });
}

// ---------------------------------------------------------------- hair

/**
 * A hair style: its front part (over the head, around the face) as rows from x −14 and
 * `y0`, and for long styles a back part that hangs behind the body. `h` is hair, `H` hair
 * in shade, `j` a lit strand.
 */
interface HairArt {
  y0: number;
  front: string[];
  /** Behind the body, from `backX` (−14 unless given) and `backY`. */
  back?: string[];
  backY?: number;
  backX?: number;
  /** Rows hidden under a hat are cut; these styles keep what shows below its rim. */
  ears: boolean;
}

const CROWN = [
  '.........hhhhhhhhhh.........',
  '......hhhhhhhhhhhhhhhh......',
  '....hhhhhhhhhhhhhhhhhhhh....',
  '...hhhhhhhhhhhhhhhhhhhhhh...',
  '..hhhhhhhhhhhhhhhhhhhhhhhh..',
  '.hhhhhhhhhhhhhhhhhhhhhhhhhh.',
  '.hhhhhhhhhhhhhhhhhhhhhhhhhh.',
  'hhhhhhhhhhhhhhhhhhhhhhhhhhhh',
  'hhhhhhhhhhhhhhhhhhhhhhhhhhhh',
];

const HAIRS: Record<HairStyle, HairArt> = {
  short: {
    y0: -51,
    ears: true,
    front: [
      ...CROWN,
      'hhhhhhhhhhhhhhhhhhhhhhhhhhhh',
      'hhhhhhhhhhhhhh..hhh...hhh...',
      'hhhhhhhhh........h.....h....',
      'hhhhhhh.....................',
      'hhhhhh......................',
      'hhhhh.......................',
      '.hhhh.......................',
      '.hhhh.......................',
      '.hhhh.......................',
      '.hhh........................',
      '..hh........................',
    ],
  },
  long: {
    y0: -51,
    ears: false,
    front: [
      ...CROWN,
      'hhhhhhhhhhhhhhhhhhhhhhhhhhhh',
      'hhhhhhhhhhhhhhhhh....hhhhhhh',
      'hhhhhhhhhhhhh.........hhhhhh',
      'hhhhhhhhhh.............hhhhh',
      'hhhhhhhhh...............hhhh',
      'hhhhhhhh................hhhh',
      'hhhhhhhh.................hhh',
      'hhhhhhhh.................hhh',
      'hhhhhhh..................hhh',
      'hhhhhhh..................hhh',
      'hhhhhhh..................hhh',
      '.hhhhhh..................hhh',
      '.hhhhh...................hh.',
      '.hhhhh...................hh.',
      '..hhhh...................h..',
    ],
    backY: -32,
    back: [
      '..hhhhhhhhhhhh..............',
      '.hhhhhhhhhhhhhhh............',
      '.hhhhhhhhhhhhhhh............',
      '.hhhhhhhhhhhhhhh............',
      '.hhhhhhhhhhhhhhh............',
      '.hhhhhhhhhhhhhhh............',
      '.hhhhhhhhhhhhhhh............',
      '.hhhhhhhhhhhhhh.............',
      '..hhhhhhhhhhhhh.............',
      '..hhhhhhhhhhhh..............',
      '..hhhhhhhhhhhh..............',
      '...hhhhhhhhhh...............',
      '...hhh.hhh.hh...............',
      '....h...h...................',
    ],
  },
  bun: {
    y0: -56,
    ears: true,
    front: [
      '.......hhhhhh...............',
      '......hhhhhhhh..............',
      '......hhhhhhhh..............',
      '......hhhhhhhh..............',
      '.......hHhhhh...............',
      ...CROWN,
      'hhhhhhhhhhhhhhhhhhhhhhhhhhhh',
      'hhhhhhhhhhhhhhhhhhhhh.......',
      'hhhhhhhhhhhh................',
      'hhhhhhh.....................',
      'hhhhhh......................',
      'hhhhh.......................',
      '.hhhh.......................',
      '.hhhh.......................',
      '.hhh........................',
    ],
  },
  side: {
    y0: -51,
    ears: true,
    front: [
      ...CROWN,
      'hhhhhhhhhhhhhhhhhhhhhhhhhhhh',
      'hhhhhhhhhhhhhhhhhhhhhhhhhhh.',
      'hhhhhhhhh.....hhhhhhhhhhhh..',
      'hhhhhhh.........hhhhhhhhh...',
      'hhhhhh...............hhh....',
      'hhhhh.......................',
      '.hhhh.......................',
      '.hhhh.......................',
      '.hhhh.......................',
      '.hhh........................',
      '..hh........................',
    ],
  },
  curly: {
    y0: -54,
    ears: false,
    front: [
      '.......hh.hhhh.hhh..........',
      '....hhhhhhhhhhhhhhhhhh......',
      '..hhhhhhhhhhhhhhhhhhhhhh....',
      '.hhhhhhhhhhhhhhhhhhhhhhhhh..',
      '.hhhhhhhhhhhhhhhhhhhhhhhhhh.',
      'hhhhhhhhhhhhhhhhhhhhhhhhhhh.',
      'hhhhhhhhhhhhhhhhhhhhhhhhhhhh',
      'hhhhhhhhhhhhhhhhhhhhhhhhhhhh',
      'hhhhhhhhhhhhhhhhhhhhhhhhhhhh',
      'hhhhhhhhhhhhhhhhhhhhhhhhhhhh',
      'hhhhhhhhhhhhhhhhhhhhhhhhhhhh',
      'hhhhhhhhhhhhhhhhhhhhhhhhhhhh',
      'hhhhhhhhhhhhh.hhh..hhh.hhhhh',
      'hhhhhhhhhhh..............hhh',
      'hhhhhhhhh.................hh',
      'hhhhhhhh..................hh',
      'hhhhhhhh..................hh',
      'hhhhhhhh...................h',
      '.hhhhhhh....................',
      '.hhhhhh.....................',
      '.hhhhhh.....................',
      '..hhhh......................',
      '...hh.......................',
    ],
  },
  buzz: {
    y0: -50,
    ears: true,
    front: [
      '..........hhhhhhhh..........',
      '.......hhhhhhhhhhhhhh.......',
      '.....hhhhhhhhhhhhhhhhhh.....',
      '....hhhhhhhhhhhhhhhhhhhh....',
      '...hhhhhhhhhhhhhhhhhhhhhh...',
      '..hhhhhhhhhhhhhhhhhhhhhhhh..',
      '..hhhhhhhhhhhhhhhhhhhhhhhh..',
      '.hhhhhhhhhhhhhhhhhhhhhhhhhh.',
      '.hhhhhhhhhhhhh..............',
      '.hhhhhhh....................',
      '.hhhhh......................',
      '.hhhh.......................',
      '.hhhh.......................',
      '..hhh.......................',
      '..hhh.......................',
      '..hh........................',
    ],
  },
  ponytail: {
    y0: -51,
    ears: true,
    front: [
      ...CROWN,
      'hhhhhhhhhhhhhhhhhhhhhhhhhhhh',
      'hhhhhhhhhhhhhhhhhhhhhh......',
      'hhhhhhhhhhh.....hhhh........',
      'hhhhhhh.....................',
      'hhhhhh......................',
      'hhhhh.......................',
      '.hhhh.......................',
      '.hhhh.......................',
      '.hhhh.......................',
      '.hhh........................',
      '..hh........................',
    ],
    backY: -46,
    back: [
      '......HHH...................',
      '....hhhhhh..................',
      '...hhhhhhh..................',
      '..hhhhhhh...................',
      '..hhhhhh....................',
      '.hhhhhh.....................',
      '.hhhhh......................',
      '.hhhhh......................',
      '.hhhhh......................',
      '..hhhh......................',
      '..hhhh......................',
      '..hhhh......................',
      '...hhh......................',
      '...hhh......................',
      '...hh.......................',
      '....h.......................',
    ],
    backX: -18,
  },
  afro: {
    y0: -57,
    ears: false,
    front: [
      '.........hhhhhhhhh..........',
      '......hhhhhhhhhhhhhhh.......',
      '....hhhhhhhhhhhhhhhhhhh.....',
      '...hhhhhhhhhhhhhhhhhhhhh....',
      '..hhhhhhhhhhhhhhhhhhhhhhh...',
      '.hhhhhhhhhhhhhhhhhhhhhhhhh..',
      '.hhhhhhhhhhhhhhhhhhhhhhhhhh.',
      'hhhhhhhhhhhhhhhhhhhhhhhhhhh.',
      'hhhhhhhhhhhhhhhhhhhhhhhhhhhh',
      'hhhhhhhhhhhhhhhhhhhhhhhhhhhh',
      'hhhhhhhhhhhhhhhhhhhhhhhhhhhh',
      'hhhhhhhhhhhhhhhhhhhhhhhhhhhh',
      'hhhhhhhhhhhhhhhhhhhhhhhhhhhh',
      'hhhhhhhhhhhhhhhhhhhhhhhhhhhh',
      'hhhhhhhhhhhhhhhhhhhhhhhhhhhh',
      'hhhhhhhhhhhhhhh.hhh..hhhhhhh',
      'hhhhhhhhhhh..............hhh',
      'hhhhhhhhh.................hh',
      'hhhhhhhh..................hh',
      'hhhhhhhh...................h',
      'hhhhhhhh....................',
      '.hhhhhhh....................',
      '.hhhhhh.....................',
      '..hhhh......................',
      '...hh.......................',
    ],
  },
};

/** How a style's hair is textured: tight curls, or strands with a band of shine. */
function hairTexture(style: HairStyle, x: number, y: number): number {
  if (style === 'curly' || style === 'afro') {
    const cell = hash(Math.floor((x + 40) / 3), Math.floor((y + 80) / 3), 41);
    const inCell = ((x + 40) % 3) + ((y + 80) % 3);
    return (inCell === 0 ? 0.6 : inCell >= 3 ? -0.5 : 0) + (cell - 0.5) * 0.5;
  }
  if (style === 'buzz') return hash(x + 40, y + 80, 43) > 0.6 ? -0.5 : 0;
  // Strands run down and slightly forward; a band of shine crosses the crown.
  const strand = hash(Math.floor((x + 40 + Math.floor((y + 80) / 4)) / 2), 0, 47);
  let v = (strand - 0.5) * 0.7;
  const shine = Math.abs(y + 46 - (x + 2) * 0.25);
  if (shine < 1.2 && x > -8 && x < 9) v += 0.9;
  return v;
}

/** What a hat leaves of the hair: rows above `cut` are hidden under it. */
function hatCut(headwear: Headwear): number {
  switch (headwear) {
    case 'cap':
      return -42;
    case 'beanie':
      return -41;
    case 'beret':
      return -46;
    default:
      return -99;
  }
}

/** Whether a person's hair hangs behind the body (long hair, a ponytail). */
export function hasHairBack(o: Outfit): boolean {
  return HAIRS[o.hair.style].back !== undefined;
}

/** The hair over the head (`part` front), or the part hanging behind the body (`back`). */
export function paintHair(o: Outfit, part: 'front' | 'back'): PixelCanvas | null {
  const art = HAIRS[o.hair.style];
  const rows = part === 'front' ? art.front : art.back;
  if (!rows) return null;
  const y0 = part === 'front' ? art.y0 : art.backY!;
  const f = new Figure(-20, y0 - 1, 16, y0 + rows.length + 1);
  const cut = part === 'front' ? hatCut(o.headwear) : -99;
  // Under headphones the hair keeps its shape; the band sits on top.
  for (let y = 0; y < rows.length; y++) {
    for (let x = 0; x < rows[y]!.length; x++) {
      const ch = rows[y]![x]!;
      if (ch === '.' || y0 + y < cut) continue;
      const px = x + (part === 'back' ? (art.backX ?? -14) : -14);
      const py = y0 + y;
      const level = (ch === 'H' ? -1 : ch === 'j' ? 1 : 0) + hairTexture(o.hair.style, px, py);
      f.put(px, py, b(HAIR, 1, level));
    }
  }
  if (part === 'front' && art.ears) {
    // Short styles show the ear.
    for (let y = 0; y < EAR_ROWS.length; y++)
      for (let x = 0; x < 4; x++) if (EAR_ROWS[y]![x] !== '.') f.erase(EAR.x + x, EAR.y + y);
  }
  f.light(1, part === 'back' ? { ...HAIR_FORM, back: -1.4, front: -0.6 } : HAIR_FORM);
  const c = f.resolve(personRamps(o));
  if (part === 'front') castShadow(c, (x, y) => onHead(x, y));
  return c;
}

/** A soft shadow the hair (or a hat) casts on the face just below it. */
function castShadow(c: PixelCanvas, onFace: (x: number, y: number) => boolean): void {
  const marks: [number, number][] = [];
  for (let y = c.top; y < c.top + c.height; y++) {
    for (let x = c.left; x < c.left + c.width; x++) {
      if (c.alphaAt(x, y) > 0 || !onFace(x, y)) continue;
      if (c.alphaAt(x, y - 1) > 0 || c.alphaAt(x - 1, y - 1) > 0) marks.push([x, y]);
    }
  }
  for (const [x, y] of marks) c.put(x, y, 0x3a2030, 0.22, SHADOW);
}

// ---------------------------------------------------------------- hats and glasses

interface HatArt {
  x0: number;
  y0: number;
  rows: string[];
}

/** `c` the hat's cloth, `C` in shade, `r` a rim or band, `m` metal, `k` a dark pad. */
const HATS: Partial<Record<Headwear, HatArt>> = {
  cap: {
    x0: -14,
    y0: -53,
    rows: [
      '.........cccccccc...............',
      '......cccccccccccccc............',
      '....cccccccccccccccccc..........',
      '...cccccccccccccccccccc.........',
      '..cccccccccccccccccccccc........',
      '.ccccccccccccccccccccccc........',
      '.cccccccccccccccccccccccc.......',
      '.ccccccccccccccccccccccccc......',
      '.CCCCCCCCCCCCCCCCCrrrrrrrrrrr...',
      '.CCCCCCCCCCCCCCCCrrrrrrrrrrrrr..',
      '..................rrrrrrrrrrr...',
    ],
  },
  beanie: {
    x0: -14,
    y0: -55,
    rows: [
      '...........cccccc...........',
      '........cccccccccccc........',
      '......cccccccccccccccc......',
      '....cccccccccccccccccccc....',
      '...cccccccccccccccccccccc...',
      '..cccccccccccccccccccccccc..',
      '..cccccccccccccccccccccccc..',
      '.cccccccccccccccccccccccccc.',
      '.cccccccccccccccccccccccccc.',
      '.cccccccccccccccccccccccccc.',
      'rrrrrrrrrrrrrrrrrrrrrrrrrrrr',
      'rrrrrrrrrrrrrrrrrrrrrrrrrrrr',
      'rrrrrrrrrrrrrrrrrrrrrrrrrrrr',
      '.rrrrrrrrrrrrrrrrrrrrrrrrrr.',
    ],
  },
  beret: {
    x0: -15,
    y0: -54,
    rows: [
      '............cc..............',
      '.......ccccccccccccc........',
      '...ccccccccccccccccccccc....',
      '.ccccccccccccccccccccccccc..',
      'ccccccccccccccccccccccccccc.',
      'cccccccccccccccccccccccccccc',
      '.CCCCCCCCCCCCCCCCCCCCCCCCCC.',
      '...CCCCCCCCCCCCCCCCCCCCCC...',
    ],
  },
};

const HAT_COLORS: Partial<Record<Headwear, number>> = {
  cap: 0x2f5d9a,
  beanie: 0xd9a441,
  beret: 0xd9568f,
  headphones: 0x34343e,
};

/** A hat or headphones, or null for none. */
export function paintHeadwear(o: Outfit): PixelCanvas | null {
  if (o.headwear === 'headphones') return paintHeadphones();
  const art = HATS[o.headwear];
  if (!art) return null;
  const base = HAT_COLORS[o.headwear]!;
  const f = new Figure(art.x0 - 1, art.y0 - 1, art.x0 + 34, art.y0 + art.rows.length + 1);
  f.draw(art.rows, art.x0, art.y0, {
    c: b(0, 1, 0),
    C: b(0, 1, -1),
    r: b(0, 2, o.headwear === 'cap' ? -0.3 : 0.4),
  });
  f.light(1, HAIR_FORM);
  f.light(2, { back: -0.6, front: 0.3, top: 0.6, bottom: -0.8 });
  if (o.headwear === 'beanie') {
    // Ribbing on the cuff.
    for (let y = art.y0 + 10; y < art.y0 + 14; y++)
      for (let x = art.x0; x < art.x0 + 28; x += 2) f.nudge(x, y, -0.6);
  }
  const c = f.resolve([figureRamp(base, 0.6)]);
  castShadow(c, (x, y) => onHead(x, y));
  return c;
}

/** Headphones: a band over the crown down to the cup over the ear. */
function paintHeadphones(): PixelCanvas {
  const f = new Figure(-15, -55, 14, -27);
  const band = b(0, 1, 0.3);
  // The band: an arc over the hair from the cup to the far temple, two pixels thick.
  const cx = -1;
  const cy = -38;
  for (let a = 200; a <= 335; a += 1.5) {
    const t = (a * Math.PI) / 180;
    for (const r of [13.5, 14.5]) {
      const x = Math.round(cx + Math.cos(t) * r * 0.92);
      const y = Math.round(cy + Math.sin(t) * r);
      f.put(x, y, r > 14 ? band : b(0, 1, -0.6));
    }
  }
  // The cup over the ear, with its cushion and a light.
  f.draw(
    [
      '..kkkk..',
      '.kkkkkk.',
      'kkkkkkkk',
      'kkkkkkkk',
      'kkkkkkkk',
      'kkkkkkkk',
      'kkkkkkkk',
      'kkkkkkkk',
      '.kkkkkk.',
      '..kkkk..',
    ],
    -13,
    -38,
    { k: b(1, 2, 0) },
  );
  for (let y = -37; y <= -30; y++) f.nudge(-6, y, -0.9);
  f.put(-10, -35, b(2, 3, 0, true));
  f.put(-10, -34, b(2, 3, -0.5, true));
  f.light(1, HAIR_FORM);
  f.light(2, BODY_FORM);
  return f.resolve([figureRamp(0x4a4c58, 0.7), figureRamp(0x34343e, 0.6), figureRamp(0x7ee0c0, 0.3)]);
}

/** Glasses over the eyes, or null for none. */
export function paintGlasses(o: Outfit): PixelCanvas | null {
  if (o.glasses === 'none') return null;
  const f = new Figure(-10, EYES_Y - 4, 10, EYES_Y + 5);
  const frame = b(METAL, 1, o.glasses === 'square' ? -1.6 : -0.6, true);
  const dark = b(EYE, 2, 0.4, true);
  const glint = b(LENS, 2, 1.5, true);
  const y = EYES_Y - 1;
  if (o.glasses === 'round') {
    f.draw(['.ff.', 'f..f', 'f..f', 'f..f', '.ff.'], FAR_EYE_X - 2, y, { f: frame });
    f.draw(['.fff.', 'f...f', 'f...f', 'f...f', '.fff.'], NEAR_EYE_X - 1, y, { f: frame });
  } else {
    const lens = o.glasses === 'dark' ? dark : undefined;
    const inside: Legend = lens ? { l: lens, g: glint } : {};
    f.draw(['ffff', 'fllf', 'flgf', 'fglf', 'ffff'], FAR_EYE_X - 2, y, { f: frame, ...inside });
    f.draw(['fffff', 'flllf', 'fllgf', 'flglf', 'fffff'], NEAR_EYE_X - 1, y, { f: frame, ...inside });
  }
  // The bridge, and the arm going back to the ear.
  f.put(FAR_EYE_X + 2, y + 1, frame);
  f.put(FAR_EYE_X + 3, y + 1, frame);
  for (let x = EAR.x + 2; x < FAR_EYE_X - 2; x++) f.put(x, y + 1, frame);
  return f.resolve(personRamps(o), { skip: [1, 2] });
}

// ---------------------------------------------------------------- the body

/**
 * The body from the neck to the hips. `n` neck, `c` the top, `w` the waistband (the
 * bottom's colour), `k` the belt.
 */
const BODY_ROWS = [
  '........nnnnnn........',
  '........nnnnnn........',
  '.....cccnnnnnnccc.....',
  '..cccccccnnnnccccccc..',
  '.cccccccccccccccccccc.',
  '.cccccccccccccccccccc.',
  '.cccccccccccccccccccc.',
  '.cccccccccccccccccccc.',
  '.cccccccccccccccccccc.',
  '.cccccccccccccccccccc.',
  '.cccccccccccccccccccc.',
  '.cccccccccccccccccccc.',
  '.cccccccccccccccccccc.',
  '.cccccccccccccccccccc.',
  '.cccccccccccccccccccc.',
  '.wwwwwwwwwwwwwwwwwwww.',
  '..wwwwwwwwwwwwwwwwww..',
  '..wwwwwwwwwwwwwwwwww..',
];
const BODY_X = -11;
const BODY_Y = -26;
/** The first row of the chest below the chin. */
const NECK_Y = -23;
const HEM_Y = -12;

/** The body, dressed: neck, the top, the waist of the bottom, and what hangs on the chest. */
export function paintBody(o: Outfit): PixelCanvas {
  const f = new Figure(-13, -27, 12, -8);
  const top = b(TOP, 2);
  const waist = b(BOTTOM, 1);
  f.draw(BODY_ROWS, BODY_X, BODY_Y, { n: b(SKIN, 3, -0.8), c: top, w: waist });
  f.light(2, BODY_FORM);
  f.light(1, { back: -1.2, front: 0, top: -0.3, bottom: -0.6 });
  // The neck sits in the head's shadow.
  dressTop(f, o.top.style);
  dressWaist(f, o.bottom.style);
  dressChest(f, o);
  return f.resolve(personRamps(o), { skip: [3] });
}

/** The cut of the top: neckline, collar, placket, hood, lapels, hem. */
function dressTop(f: Figure, style: Top): void {
  const skin = b(SKIN, 3, -1);
  const inner = b(INNER, 4, 0.3);
  const innerShade = b(INNER, 4, -0.8);
  const light = (x: number, y: number, by: number) => f.nudge(x, y, by);
  // The hem: a darker line where the top ends over the waistband.
  for (let x = -10; x <= 9; x++) light(x, HEM_Y + 1, -0.7);
  switch (style) {
    case 'tshirt':
      // A round neckline: skin dips into the top, its rim catches the light.
      f.draw(['nnnnnn', '.nnnn.'], -3, NECK_Y, { n: skin });
      for (const x of [-4, 3]) light(x, NECK_Y, 0.8);
      for (let x = -3; x <= 2; x++) light(x, NECK_Y + 2, 0.6);
      // Short sleeves end on the arms; the body shows a fold under the chest.
      for (let x = -6; x <= 4; x++) if (x % 3 === 0) light(x, -16, -0.5);
      break;
    case 'hoodie': {
      // The hood bunched behind the neck, the strings, the pouch pocket.
      const hood = b(TOP, 4, -0.4);
      f.draw(['..hhhhhh..', '.hhhhhhhhh', 'hhhhhhhhhh', 'hhh....hhh'], -7, NECK_Y - 2, { h: hood });
      f.light(4, { back: -0.8, front: 0.2, top: 0.8, bottom: -1 });
      const string = b(INNER, 5, 0.2, true);
      for (let y = NECK_Y + 1; y <= -16; y++) {
        f.put(0, y, string);
        if (y < -17) f.put(3, y, string);
      }
      f.put(3, -17, string);
      for (let x = -5; x <= 6; x++) light(x, -16, -0.9);
      for (let y = -15; y <= HEM_Y; y++) {
        light(-5, y, -0.7);
        light(6, y, -0.7);
      }
      break;
    }
    case 'shirt':
      // Collar points, and a placket with buttons down the front.
      f.draw(['nnnnnn', '.nnnn.'], -3, NECK_Y, { n: skin });
      f.draw(['cc....cc', '.cc..cc.', '..c..c..'], -4, NECK_Y - 1, { c: b(TOP, 4, 1.2) });
      for (let y = NECK_Y + 2; y <= HEM_Y; y++) light(1, y, -0.6);
      for (const y of [-18, -15, HEM_Y]) f.put(2, y, b(WHITE, 5, 0, true));
      break;
    case 'blazer':
    case 'suit': {
      // Lapels open on a shirt; two buttons; pockets.
      f.draw(['.iiiiii.', '..iiii..', '..iiii..', '...ii...', '...ii...', '....i...'], -3, NECK_Y, {
        i: inner,
      });
      f.draw(['ii....ii', '.ii..ii.'], -4, NECK_Y - 1, { i: innerShade });
      const lapel = b(TOP, 4, 0.9);
      f.draw(['l......l', 'll....ll', '.ll..ll.', '..l..l..', '...ll...'], -4, NECK_Y, { l: lapel });
      for (const y of [-15, -13]) f.put(1, y, b(METAL, 5, -1.5, true));
      for (let x = -8; x <= -5; x++) light(x, -14, -0.8);
      for (let x = 4; x <= 7; x++) light(x, -14, -0.8);
      if (style === 'suit') for (let y = NECK_Y + 2; y <= HEM_Y + 1; y++) light(1, y, -0.3);
      break;
    }
  }
}

/** The waistband of the bottom: a belt on trousers, rivets on jeans, the top of a skirt. */
function dressWaist(f: Figure, style: Bottom): void {
  const belt = b(STRAP, 1, -0.5);
  if (style === 'trousers' || style === 'jeans' || style === 'shorts') {
    for (let x = -10; x <= 9; x++) f.put(x, -11, belt);
    f.put(1, -11, b(METAL, 6, 0.8, true));
    f.put(2, -11, b(METAL, 6, 0.2, true));
  }
  if (style === 'jeans') {
    for (const x of [-7, 6]) f.put(x, -10, b(METAL, 6, 1, true));
  }
}

/** What hangs on the chest: a tie, a lanyard and badge, a scarf, a pin, a pen in the pocket. */
function dressChest(f: Figure, o: Outfit): void {
  const accent = (level = 0) => b(ACCENT, 7, level);
  const style = o.accessory;
  const tie = style === 'tie' || o.top.style === 'suit';
  if (tie) {
    f.draw(['aa', 'aa', 'Aa', 'aA', 'aa', 'Aa', 'aa', 'aa', '.A'], 0, NECK_Y + 1, {
      a: accent(0),
      A: accent(-1),
    });
    f.put(0, NECK_Y, accent(0.6));
    f.put(1, NECK_Y, accent(0.6));
  }
  switch (style) {
    case 'badge':
      for (let i = 0; i < 6; i++) {
        f.put(-3 + Math.floor(i / 2), NECK_Y + 1 + i, accent(0));
        f.put(4 - Math.floor(i / 3), NECK_Y + 1 + i, accent(-0.5));
      }
      f.draw(['cccc', 'cbbc', 'cccc', 'cbbc'], -1, -16, {
        c: b(WHITE, 8, 0.4, true),
        b: b(METAL, 8, -2, true),
      });
      break;
    case 'scarf':
      f.draw(
        [
          '.ssssssssss.',
          'ssssssssssss',
          'SSSSSSSSssSS',
          '......sss...',
          '......sss...',
          '......SsS...',
          '......sss...',
          '......s.s...',
        ],
        -6,
        NECK_Y - 2,
        { s: accent(0), S: accent(-0.9) },
      );
      f.light(7, { back: -0.8, front: 0.3, top: 0.6, bottom: -0.6 });
      break;
    case 'pin':
      f.draw(['.pp.', 'pppp', 'pppp', '.pp.'], 3, -21, { p: accent(0.3) });
      f.put(4, -20, accent(1.8));
      break;
    case 'pen':
      // A pocket with a pen clipped in it.
      f.draw(['kkkkk', 'ccccc', 'ccccc', 'ccccc'], 2, -19, { k: b(TOP, 9, -1.4), c: b(TOP, 9, -0.6) });
      f.draw(['m.', 'pm', 'p.', 'p.'], 4, -22, { p: b(STRAP, 10, 1, true), m: b(METAL, 10, 2, true) });
      break;
  }
}

// ---------------------------------------------------------------- arms

export type ArmPose = 'down' | 'forward' | 'up' | 'chin' | 'ear' | 'point' | 'swingF' | 'swingB';

/**
 * An arm, drawn for the near (right) side from the shoulder: `a` upper arm, `f` forearm,
 * `c` the cuff, `h` the hand.
 */
interface ArmArt {
  x0: number;
  y0: number;
  rows: string[];
}

const ARMS: Record<ArmPose, ArmArt> = {
  down: {
    x0: 5,
    y0: -23,
    rows: [
      '.aaa.',
      'aaaaa',
      'aaaaa',
      'aaaa.',
      'aaaa.',
      'aaaa.',
      'ffff.',
      'ffff.',
      'ffff.',
      'cccc.',
      'hhhh.',
      'hhhh.',
      '.hh..',
    ],
  },
  forward: {
    x0: 5,
    y0: -23,
    rows: [
      '.aaa...........',
      'aaaaa..........',
      'aaaaa..........',
      'aaaa...........',
      'aaaa...........',
      'aaaa...........',
      'aaaafffffffchh.',
      'aaaafffffffchhh',
      '.aaafffffffchhh',
      '..ffffffffffhh.',
    ],
  },
  up: {
    x0: 6,
    y0: -41,
    rows: [
      '.........hh.',
      '........hhhh',
      '........hhhh',
      '........hhhh',
      '........cccc',
      '.......ffff.',
      '.......ffff.',
      '......ffff..',
      '......ffff..',
      '.....ffff...',
      '.....aaaa...',
      '....aaaa....',
      '....aaaa....',
      '...aaaa.....',
      '..aaaa......',
      '.aaaa.......',
      'aaaaa.......',
      'aaaa........',
      '.aaa........',
    ],
  },
  chin: {
    x0: 1,
    y0: -29,
    rows: [
      '.hhh.....',
      'hhhhh....',
      'hhhhh....',
      '.hhhh....',
      '..cccc...',
      '..ffff...',
      '...ffff..',
      '...fffaaa',
      '....ffaaa',
      '....ffaaa',
      '.....aaaa',
      '.....aaaa',
      '.....aaaa',
      '......aaa',
    ],
  },
  ear: {
    x0: 6,
    y0: -40,
    rows: [
      '.kkk.',
      'kkkkk',
      'khhhk',
      'hhhhk',
      'hhhh.',
      'hhhh.',
      'cccc.',
      'ffff.',
      'ffff.',
      'ffff.',
      'ffff.',
      'aaaa.',
      'aaaa.',
      'aaaaa',
      'aaaaa',
      'aaaaa',
      '.aaaa',
    ],
  },
  point: {
    x0: 5,
    y0: -23,
    rows: [
      '.aaa...............',
      'aaaaaafffffffchh...',
      'aaaaaafffffffchhhhh',
      'aaaaaafffffffchhh..',
      'aaaa...............',
      '.aa................',
    ],
  },
  swingF: {
    x0: 5,
    y0: -23,
    rows: [
      '.aaa....',
      'aaaaa...',
      'aaaaa...',
      '.aaaa...',
      '.aaaaa..',
      '..aaaa..',
      '..ffff..',
      '...ffff.',
      '...ffff.',
      '...cccc.',
      '....hhhh',
      '....hhhh',
      '.....hh.',
    ],
  },
  swingB: {
    x0: 2,
    y0: -23,
    rows: [
      '....aaa.',
      '...aaaaa',
      '...aaaaa',
      '...aaaa.',
      '..aaaa..',
      '..aaaa..',
      '.ffff...',
      '.ffff...',
      'ffff....',
      'cccc....',
      'hhhh....',
      'hhhh....',
      '.hh.....',
    ],
  },
};

/** How far down the arm the sleeve reaches, by the cut of the top. */
function sleeve(top: Top): 'short' | 'long' | 'shirt' {
  if (top === 'tshirt') return 'short';
  if (top === 'hoodie') return 'long';
  return 'shirt';
}

/**
 * An arm in a pose. The far arm is the near arm's drawing placed behind the body (and,
 * hanging or raised, on its back side), in the body's shade.
 */
export function paintArm(o: Outfit, pose: ArmPose, far: boolean): PixelCanvas {
  const art = farArt(pose, far);
  const f = new Figure(
    art.x0 - 2,
    art.y0 - 2,
    art.x0 + art.rows[0]!.length + 2,
    art.y0 + art.rows.length + 2,
  );
  const cut = sleeve(o.top.style);
  const cloth = b(TOP, 1, far ? -1 : 0);
  const skin = b(SKIN, 1, far ? -0.8 : 0);
  const legend: Legend = {
    a: cloth,
    f: cut === 'short' ? skin : cloth,
    c:
      cut === 'short'
        ? skin
        : cut === 'shirt' && o.top.style !== 'shirt'
          ? b(INNER, 1, far ? -1 : 0)
          : b(TOP, 1, (far ? -1 : 0) - 0.6),
    // A bare forearm and its hand are one shape: no line at the wrist.
    h: b(SKIN, cut === 'short' ? 1 : 2, far ? -0.8 : 0),
    k: b(STRAP, 3, 0),
  };
  f.draw(art.rows, art.x0, art.y0, legend);
  f.light(1, BODY_FORM);
  f.light(2, { back: -0.6, front: 0.5, top: 0.6, bottom: -0.6 });
  f.light(3, BODY_FORM);
  if (cut === 'short') {
    // The sleeve's hem across the upper arm.
    for (let x = art.x0; x < art.x0 + art.rows[0]!.length; x++) f.nudge(x, sleeveHem(art), -0.6);
  }
  if (o.accessory === 'watch' && !far) {
    // On the wrist, just above the hand.
    const at = wrist(art);
    if (at)
      for (let x = at[0]; x < at[0] + at[2]; x++) f.put(x, at[1], b(METAL, 4, x === at[0] ? 1 : 0, true));
  }
  return f.resolve(personRamps(o), { skip: [4] });
}

/** The far arm's drawing for a pose. */
function farArt(pose: ArmPose, far: boolean): ArmArt {
  const art = ARMS[pose];
  if (!far) return art;
  if (pose === 'forward') return { ...art, x0: art.x0 - 3, y0: art.y0 + 1 };
  // Behind the back: the near arm's drawing mirrored to the other shoulder.
  const mirrored = art.rows.map((r) => [...r].reverse().join(''));
  const shown = pose === 'up' ? 'up' : pose === 'swingF' ? 'swingB' : pose === 'swingB' ? 'swingF' : 'down';
  const src =
    shown === pose
      ? { ...art, rows: mirrored }
      : { ...ARMS[shown], rows: ARMS[shown].rows.map((r) => [...r].reverse().join('')) };
  const width = src.rows[0]!.length;
  // Hanging, it shows behind the back; raised, it is clear of the head already.
  const back = shown === 'up' ? 0 : 3;
  return { x0: -src.x0 - width - 1 - back, y0: src.y0, rows: src.rows };
}

/** The row where a short sleeve ends: the upper arm's last row, nearest the hand. */
function sleeveHem(art: ArmArt): number {
  const first = art.rows.findIndex((r) => r.includes('f'));
  const lastA = art.rows.map((r) => r.includes('a')).lastIndexOf(true);
  const row = art.rows[0]!.includes('h') ? first : Math.min(first, lastA);
  return art.y0 + Math.max(0, row);
}

/** Where a watch goes: the cuff row (x, y, width), when the arm hangs or reaches forward. */
function wrist(art: ArmArt): [number, number, number] | null {
  const row = art.rows.findIndex((r) => r.includes('c'));
  if (row < 0) return null;
  const r = art.rows[row]!;
  const start = r.indexOf('c');
  const count = r.split('').filter((ch) => ch === 'c').length;
  if (count < 2) return [art.x0 + start, art.y0 + row, 1];
  return [art.x0 + start, art.y0 + row, count];
}

// ---------------------------------------------------------------- legs

export type LegsFrame = 'stand' | 'walk1' | 'walk2' | 'walk3' | 'walk4' | 'sit';

/**
 * Legs from the hips (y −8) to the soles, near leg in lower case, far leg in capitals:
 * `u` thigh, `l` shin, `f` the shoe, `s` its sole.
 */
const LEGS: Record<LegsFrame, { x0: number; rows: string[] }> = {
  stand: {
    x0: -9,
    rows: [
      '.UUUUUUUuuuuuuuu...',
      '.UUUUUU..uuuuuuu...',
      '.UUUUUU..uuuuuuu...',
      '.LLLLLL..lllllll...',
      '.LLLLLL..lllllll...',
      '.FFFFFF..fffffff...',
      'FFFFFFF..ffffffff..',
      'SSSSSSS..ssssssss..',
    ],
  },
  walk1: {
    x0: -11,
    rows: [
      '...UUUUUUuuuuuuuu.....',
      '..UUUUUU..uuuuuuuu....',
      '.UUUUUU....uuuuuuu....',
      '.LLLLL......lllllll...',
      'LLLLL........llllll...',
      'FFFF.........fffffff..',
      'FFFF.........ffffffff.',
      'SSSS.........ssssssss.',
    ],
  },
  walk2: {
    x0: -9,
    rows: [
      '.UUUUUUUuuuuuuuu...',
      '..UUUUUU.uuuuuuu...',
      '..UUUUUU.uuuuuuu...',
      '..LLLLLLL.llllll...',
      '...FFFFFFFllllll...',
      '...SSSSSSSffffffff.',
      '.........fffffffff.',
      '.........sssssssss.',
    ],
  },
  walk3: {
    x0: -11,
    rows: [
      '...uuuuuuUUUUUUUU.....',
      '..uuuuuu..UUUUUUUU....',
      '.uuuuuu....UUUUUUU....',
      '.lllll......LLLLLLL...',
      'lllll........LLLLLL...',
      'ffff.........FFFFFFF..',
      'ffff.........FFFFFFFF.',
      'ssss.........SSSSSSSS.',
    ],
  },
  walk4: {
    x0: -9,
    rows: [
      '.UUUUUUUuuuuuuuu...',
      '.UUUUUU..uuuuuuu...',
      '.UUUUUU..lllllll...',
      '.LLLLLL...ffffffff.',
      '.LLLLLL...ssssssss.',
      '.FFFFFF............',
      'FFFFFFFF...........',
      'SSSSSSSS...........',
    ],
  },
  sit: {
    x0: -9,
    rows: [
      '.UUUUUUUuuuuuuuuuuuuu..',
      '.UUUUUUUuuuuuuuuuuuuuu.',
      '..UUUUUUuuuuuuuuuuuuuu.',
      '.........LLLL.lllllll..',
      '.........LLLL.lllllll..',
      '.........FFFF.ffffffff.',
      '........FFFFF.fffffffff',
      '........SSSSS.sssssssss',
    ],
  },
};

/** The legs in a frame, dressed: trousers, jeans, a skirt or shorts, and the shoes. */
export function paintLegs(o: Outfit, frame: LegsFrame): PixelCanvas {
  const art = LEGS[frame];
  const f = new Figure(art.x0 - 2, -11, art.x0 + art.rows[0]!.length + 2, 1);
  const style = o.bottom.style;
  const bare = style === 'shorts' || style === 'skirt';
  const boots = o.shoes === 'boots';
  const near = (level = 0) => ({
    u: b(style === 'skirt' ? SKIN : BOTTOM, 2, level),
    l: boots && level === 0 ? b(SHOE, 2, 0) : b(bare ? SKIN : BOTTOM, 2, level),
    f: b(SHOE, 4, level),
    s: b(SOLE, 4, level - 0.5),
  });
  const n = near(0);
  const fa = near(-1);
  const legend: Legend = {
    u: n.u,
    l: n.l,
    f: n.f,
    s: n.s,
    U: { ...fa.u, shape: 1 },
    L: { ...(boots ? b(SHOE, 1, -1) : fa.l), shape: 1 },
    F: { ...fa.f, shape: 3 },
    S: { ...fa.s, shape: 3 },
  };
  f.draw(art.rows, art.x0, -8, legend);
  if (boots) {
    // Boots reach up the shin.
    for (let i = 0; i < f.mat.length; i++)
      if (f.mat[i] === BOTTOM + 1 && rowOf(f, i) >= -5) f.mat[i] = SHOE + 1;
  }
  f.light(1, BODY_FORM);
  f.light(2, BODY_FORM);
  f.light(3, { back: -0.6, front: 0.5, top: 0.8, bottom: -0.4 });
  f.light(4, { back: -0.6, front: 0.5, top: 0.8, bottom: -0.4 });
  if (style === 'jeans') {
    // Denim: a faint twill and a lighter seam down the front of each leg.
    for (let i = 0; i < f.mat.length; i++) {
      if (f.mat[i] !== BOTTOM + 1) continue;
      const x = (i % f.width) + f.left;
      const y = rowOf(f, i);
      if ((x + y) % 3 === 0) f.level[i]! -= 0.25;
    }
  }
  if (o.shoes === 'sneakers') {
    // A stripe on the side of each sneaker.
    for (let i = 0; i < f.mat.length; i++) {
      if (f.mat[i] !== SHOE + 1 || rowOf(f, i) !== -2) continue;
      const x = (i % f.width) + f.left;
      if (x % 3 === 0) f.mat[i] = TOP + 1;
    }
  }
  if (style === 'skirt') paintSkirt(f, frame);
  return f.resolve(personRamps(o));
}

function rowOf(f: Figure, i: number): number {
  return Math.floor(i / f.width) + f.top;
}

/** A skirt from the waist flaring to above the knee, over the thighs. */
function paintSkirt(f: Figure, frame: LegsFrame): void {
  const cloth = b(BOTTOM, 5, 0);
  if (frame === 'sit') {
    f.draw(['ssssssssssssssssssss', 'sssssssssssssssssssss', '.ssssssssssssssssssss'], -9, -8, { s: cloth });
  } else {
    f.draw(
      ['.ssssssssssssssssss.', 'ssssssssssssssssssss', 'ssssssssssssssssssss', 'sssssssssssssssssssss'],
      -10,
      -8,
      { s: cloth },
    );
    // Pleats.
    for (let x = -8; x <= 9; x += 3) {
      f.nudge(x, -6, -0.8);
      f.nudge(x, -5, -0.8);
    }
  }
  f.light(5, BODY_FORM);
}

// ---------------------------------------------------------------- what the hands hold

export type Prop = 'cupHeld' | 'cupSip' | 'book';

const PROPS: Record<Prop, { x0: number; y0: number; rows: string[] }> = {
  cupHeld: { x0: 15, y0: -15, rows: ['wwww.', 'wwwww', 'wwwwh', 'wwwwh', '.ww..'] },
  cupSip: { x0: 3, y0: -31, rows: ['wwww.', 'wwwww', 'wwwwh', 'wwwwh', '.ww..'] },
  book: { x0: 14, y0: -18, rows: ['cccccccc', 'cppppppc', 'cppppppc', 'cccccccc', 'kkkkkkkk'] },
};

/** A cup or a book, in the hands. */
export function paintProp(prop: Prop): PixelCanvas {
  const art = PROPS[prop];
  const f = new Figure(
    art.x0 - 1,
    art.y0 - 1,
    art.x0 + art.rows[0]!.length + 1,
    art.y0 + art.rows.length + 1,
  );
  f.draw(art.rows, art.x0, art.y0, {
    w: b(0, 1, 0.5),
    h: b(0, 1, -0.5),
    c: b(1, 2, 0),
    p: b(2, 3, 0.8, true),
    k: b(1, 2, -1.5),
  });
  f.light(1, BODY_FORM);
  f.light(2, BODY_FORM);
  return f.resolve([figureRamp(0xf2efe8, 0.4), figureRamp(0xc0504d, 0.6), figureRamp(0xf6f2e6, 0.3)]);
}

// ---------------------------------------------------------------- the whole person

/** How a whole person stands for `paintPerson`. */
export interface PersonPose {
  legs?: LegsFrame;
  near?: ArmPose;
  far?: ArmPose;
  eyes?: EyeState;
  mood?: Mood;
  prop?: Prop | null;
  /** How far the head is bowed, in pixels. */
  headDrop?: number;
}

/**
 * A whole person on one canvas, the parts stacked as the scene stacks them: for windows
 * that show someone (a wardrobe, a portrait) without an office around them.
 */
export function paintPerson(o: Outfit, pose: PersonPose = {}): PixelCanvas {
  const mood = pose.mood ?? 'neutral';
  const drop = pose.headDrop ?? 0;
  const layers: [PixelCanvas | null, number][] = [
    [paintHair(o, 'back'), drop],
    [paintArm(o, pose.far ?? 'down', true), 0],
    [paintLegs(o, pose.legs ?? 'stand'), 0],
    [paintBody(o), 0],
    [paintFace(o), drop],
    [paintEyes(o, pose.eyes ?? 'open', mood), drop],
    [paintMouth(o, mood), drop],
    [paintHair(o, 'front'), drop],
    [paintGlasses(o), drop],
    [paintHeadwear(o), drop],
    [paintArm(o, pose.near ?? 'down', false), 0],
    [pose.prop ? paintProp(pose.prop) : null, 0],
  ];
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [c, dy] of layers) {
    if (!c) continue;
    x0 = Math.min(x0, c.left);
    y0 = Math.min(y0, c.top + dy);
    x1 = Math.max(x1, c.left + c.width);
    y1 = Math.max(y1, c.top + dy + c.height);
  }
  const out = new PixelCanvas(x0, y0, x1 - x0, y1 - y0);
  for (const [c, dy] of layers) {
    if (!c) continue;
    for (let y = 0; y < c.height; y++) {
      for (let x = 0; x < c.width; x++) {
        const i = y * c.width + x;
        out.put(c.left + x, c.top + y + dy, c.color[i]!, c.alpha[i]!);
      }
    }
  }
  return out;
}

/** Every part a person is painted from, for the tests. */
export const PEOPLE_ART = { HEAD_SPANS, HAIRS, HATS, ARMS, LEGS, PROPS, BODY_ROWS };

/** The slots each part depends on, so a bake key names everything a drawing shows. */
export function partKey(
  o: Outfit,
  part: 'face' | 'eyes' | 'mouth' | 'hair' | 'hairBack' | 'hat' | 'glasses' | 'body' | 'arm' | 'legs',
): string {
  switch (part) {
    case 'face':
      return o.skin;
    case 'eyes':
      return o.hair.color;
    case 'mouth':
      return o.skin;
    case 'hair':
      return `${o.hair.style}:${o.hair.color}:${hatCut(o.headwear)}`;
    case 'hairBack':
      return `${o.hair.style}:${o.hair.color}`;
    case 'hat':
      return o.headwear;
    case 'glasses':
      return o.glasses;
    case 'body':
      return `${o.skin}:${o.top.style}:${o.top.color}:${o.bottom.style}:${o.bottom.color}:${o.accessory}`;
    case 'arm':
      return `${o.skin}:${sleeve(o.top.style)}:${o.top.style}:${o.top.color}:${o.accessory === 'watch'}`;
    case 'legs':
      return `${o.skin}:${o.bottom.style}:${o.bottom.color}:${o.shoes}:${o.shoes === 'sneakers' ? o.top.color : ''}`;
  }
}

export type { Accessory, Bottom, Glasses, Headwear, Shoes, Top };
