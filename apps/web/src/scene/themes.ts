/**
 * Office themes (decision 48): the same rooms and furniture in another look, chosen by the
 * player in the settings. A theme is plain data: every colour of the room and the
 * furniture by what it is, how the floors and walls are made, what hangs on the walls,
 * how the theme lights the room and what the windows look out on. The painters in `art/`
 * take a theme and paint from it, so a new theme is a new entry here, and later any one
 * of these colours can become the player's own.
 *
 * «Classic» is the office as it always was. «Neon» is a night-city office: dark panels and
 * glossy floors with glowing seams, neon tubes along the walls and on the desks' edges,
 * screens and keys in cyan and pink, and a city of towers and signs outside.
 */
import type { OfficeStyle } from './plans';
import { PAL, ROOM_FLOORS, ROOM_PAL } from './palette';
import type { RoomColors } from './palette';
import type { OfficeThemeId } from './themeIds';

export { OFFICE_THEMES, isOfficeTheme } from './themeIds';
export type { OfficeThemeId } from './themeIds';

/** The colours of the furniture and what stands on it. */
export interface Furnishings {
  deskTop: number;
  deskSide: number;
  /** Desk and table legs, the monitor's foot. */
  metalDark: number;
  monitor: number;
  screen: number;
  powerLed: number;
  paper: number;
  paperLines: number;
  keyboard: number;
  /** Lit keys (a gaming keyboard), or none: the keys are a shade darker than the board. */
  keyGlow: readonly number[] | null;
  mouse: number;
  mug: number;
  coffee: number;
  chair: number;
  chairDark: number;
  /** The chair's gas lift. */
  chrome: number;
  rack: number;
  rackLights: readonly [number, number];
  tableBook: number;
  cabinet: number;
  handle: number;
  stone: number;
  machine: number;
  tray: number;
  cup: number;
  machineLed: readonly [number, number];
  dial: number;
  boardFrame: number;
  board: number;
  inks: readonly number[];
  chart: readonly [number, number, number];
  notes: readonly [number, number, number, number];
  plantPot: number;
  soil: readonly [number, number];
  stem: number;
  plantLeaf: number;
  shelf: number;
  shelfBox: number;
  books: readonly number[];
  cooler: number;
  coolerWater: number;
  taps: readonly [number, number];
  sofa: number;
  sofaDark: number;
  pillow: number;
  innerWall: number;
  innerCap: number;
  skirting: number;
  /** The lines of code running across a busy screen. */
  code: readonly number[];
  /** Whether desks, tables and shelves are wood (grain) or brushed panels. */
  wood: boolean;
}

/** Windows, the door, sockets: what is built into the walls. */
export interface Fittings {
  frame: number;
  sillPot: number;
  doorCasing: number;
  /** The garage's roll-up door: its casing and slats. */
  rollCasing: number;
  slats: number;
  doorWood: number;
  doorGlass: number;
  knob: readonly [number, number];
  latch: number;
  socketHole: number;
}

export type FloorKind = 'concrete' | 'planksX' | 'planksY' | 'grid';
export type WallKind = 'blocks' | 'beadboard' | 'plaster' | 'panels';

/** One office's floor and walls. */
export interface RoomLook extends RoomColors {
  floor: FloorKind;
  walls: WallKind;
}

/** Glowing tubes: along the foot and the top of each back wall, and on the desks' edges. */
export interface NeonTrim {
  left: number;
  right: number;
  edge: number;
}

/** How a theme lights the room (see `lighting.ts`). */
export interface ThemeLight {
  /** The hour's ambient light is mixed towards `tint` by `tintBy` and scaled by `level`. */
  tint: number;
  tintBy: number;
  level: number;
  /** The pool of a desk lamp at night, its bloom over the desk, the glow of a screen. */
  lamp: number;
  bloom: number;
  screen: number;
  /** The coffee corner's light at night. */
  coffee: number;
  /** How much the neon tubes light the room by day and at night. */
  neonDay: number;
  neonNight: number;
}

export interface OfficeTheme {
  id: OfficeThemeId;
  pal: Furnishings;
  fit: Fittings;
  rooms: Record<OfficeStyle, RoomLook>;
  /** The studio's own rooms: a pair of colours each (the kitchen's checker). */
  roomFloors: Record<'meeting' | 'lab' | 'kitchen', readonly [number, number]>;
  /** What hangs on the walls: a poster and a clock, or a neon sign and a digital clock. */
  decor: 'classic' | 'neon';
  neon: NeonTrim | null;
  light: ThemeLight;
  /** The view out of the windows: the town that suits the office, or a neon city. */
  view: 'town' | 'neon';
}

export const CLASSIC: OfficeTheme = {
  id: 'classic',
  pal: {
    deskTop: PAL.deskTop,
    deskSide: PAL.deskSide,
    metalDark: 0x3b3f4a,
    monitor: PAL.monitor,
    screen: PAL.screen,
    powerLed: 0x8ee0a1,
    paper: 0xf4efe4,
    paperLines: 0xb9b2a4,
    keyboard: 0xd9dbe2,
    keyGlow: null,
    mouse: 0x2f333d,
    mug: 0xf2efe9,
    coffee: PAL.coffee,
    chair: PAL.chair,
    chairDark: PAL.chairDark,
    chrome: 0x8a8f99,
    rack: 0x3a3f4a,
    rackLights: [0x5bdc7a, 0xf2b134],
    tableBook: 0x4a6fb3,
    cabinet: 0x7c5a3c,
    handle: 0xd9c08a,
    stone: 0xe2ddd3,
    machine: PAL.coffeeBody,
    tray: 0x5d6270,
    cup: 0xffffff,
    machineLed: [0xff4b4b, 0xff9a8a],
    dial: 0xf6f2e8,
    boardFrame: 0xb9bec8,
    board: PAL.board,
    inks: [0x3f63c6, 0xcf4b4b, 0x3a3d47],
    chart: [0x8ee0a1, 0x9ec5ff, 0xf2b134],
    notes: [0xf7d774, 0xf49ac1, 0x9ad0f5, 0xb9e59a],
    plantPot: PAL.plantPot,
    soil: [0x4a3526, 0x3a281c],
    stem: 0x5a4a2a,
    plantLeaf: PAL.plantLeaf,
    shelf: PAL.shelf,
    shelfBox: 0xd8c7a6,
    books: PAL.book,
    cooler: PAL.cooler,
    coolerWater: PAL.coolerWater,
    taps: [0x3f7fd9, 0xd94a4a],
    sofa: PAL.sofa,
    sofaDark: PAL.sofaDark,
    pillow: 0xf2b134,
    innerWall: 0xe6dfd3,
    innerCap: 0xb9ad9b,
    skirting: 0x9f8a6c,
    code: [0xffffff, 0xf2b134, 0x8ee0a1, 0x9ec5ff],
    wood: true,
  },
  fit: {
    frame: PAL.windowFrame,
    sillPot: 0xd98a5f,
    doorCasing: 0x6b5440,
    rollCasing: 0x5d6270,
    slats: 0x8d939b,
    doorWood: 0x8b6b4a,
    doorGlass: 0xb8d6ea,
    knob: [0xf2d16b, 0xc59a3b],
    latch: 0x3a3f4a,
    socketHole: 0x6e6a63,
  },
  rooms: {
    garage: { ...ROOM_PAL.garage, floor: 'concrete', walls: 'blocks' },
    office: { ...ROOM_PAL.office, floor: 'planksX', walls: 'beadboard' },
    studio: { ...ROOM_PAL.studio, floor: 'planksY', walls: 'plaster' },
  },
  roomFloors: ROOM_FLOORS,
  decor: 'classic',
  neon: null,
  light: {
    tint: 0xffffff,
    tintBy: 0,
    level: 1,
    lamp: 0xffc070,
    bloom: 0xffc46b,
    screen: 0x9cc4ff,
    coffee: 0xffb468,
    neonDay: 0,
    neonNight: 0,
  },
  view: 'town',
};

const PINK = 0xff3fd2;
const CYAN = 0x2ee6ff;
const VIOLET = 0x9b5cff;
const MINT = 0x3dffb0;
const AMBER = 0xffc23d;

export const NEON: OfficeTheme = {
  id: 'neon',
  pal: {
    deskTop: 0x2a2f48,
    deskSide: 0x1d2134,
    metalDark: 0x1a1c26,
    monitor: 0x101119,
    screen: 0x45e0ff,
    powerLed: PINK,
    paper: 0x262b40,
    paperLines: CYAN,
    keyboard: 0x23273a,
    keyGlow: [PINK, VIOLET, CYAN],
    mouse: 0x14151d,
    mug: 0x23263a,
    coffee: PAL.coffee,
    chair: 0x2c2346,
    chairDark: 0x14121c,
    chrome: 0x5d6377,
    rack: 0x161822,
    rackLights: [CYAN, PINK],
    tableBook: VIOLET,
    cabinet: 0x22263a,
    handle: CYAN,
    stone: 0x2b2f44,
    machine: 0x8890a8,
    tray: 0x3a3f55,
    cup: 0xe8e8f0,
    machineLed: [PINK, 0xff9ae8],
    dial: 0xd8dcef,
    boardFrame: 0x3a3f58,
    board: 0x171a28,
    inks: [CYAN, PINK, VIOLET],
    chart: [MINT, CYAN, AMBER],
    notes: [PINK, CYAN, VIOLET, MINT],
    plantPot: 0x23263a,
    soil: [0x2a2430, 0x1d1922],
    stem: 0x2b4a3a,
    plantLeaf: 0x1fb58f,
    shelf: 0x23263a,
    shelfBox: 0x3a3f58,
    books: [PINK, CYAN, VIOLET, MINT, AMBER],
    cooler: 0x6d7896,
    coolerWater: CYAN,
    taps: [CYAN, PINK],
    sofa: 0x4a2a7c,
    sofaDark: 0x33205a,
    pillow: CYAN,
    innerWall: 0x272c45,
    innerCap: 0x181b29,
    skirting: 0x1a1d2e,
    code: [PINK, CYAN, MINT, 0xb48cff],
    wood: false,
  },
  fit: {
    frame: 0x3a3f58,
    sillPot: 0x23263a,
    doorCasing: 0x2a2e44,
    rollCasing: 0x2a2e44,
    slats: 0x4a5068,
    doorWood: 0x30364f,
    doorGlass: CYAN,
    knob: [CYAN, 0x1a8fa8],
    latch: 0x14151d,
    socketHole: 0x14151d,
  },
  rooms: {
    garage: {
      floorA: 0x262833,
      floorB: 0x262833,
      floorEdge: 0x16171f,
      wallLeft: 0x2a2c38,
      wallRight: 0x30333f,
      wallTop: 0x1b1c24,
      baseboard: 0x1a1b22,
      floor: 'grid',
      walls: 'panels',
    },
    office: {
      floorA: 0x1f2338,
      floorB: 0x1f2338,
      floorEdge: 0x14172a,
      wallLeft: 0x252a42,
      wallRight: 0x2b304b,
      wallTop: 0x191c2c,
      baseboard: 0x171a28,
      floor: 'grid',
      walls: 'panels',
    },
    studio: {
      floorA: 0x231f3a,
      floorB: 0x231f3a,
      floorEdge: 0x17142a,
      wallLeft: 0x2a2547,
      wallRight: 0x302a50,
      wallTop: 0x1c1830,
      baseboard: 0x18152a,
      floor: 'grid',
      walls: 'panels',
    },
  },
  roomFloors: {
    meeting: [0x2c1f45, 0x271b3e],
    lab: [0x18262e, 0x1b2b33],
    kitchen: [0x262838, 0x1d1f2c],
  },
  decor: 'neon',
  neon: { left: PINK, right: CYAN, edge: CYAN },
  light: {
    tint: 0x6f5cc8,
    tintBy: 0.35,
    level: 0.78,
    lamp: 0xff5fd8,
    bloom: 0xff7ad9,
    screen: 0x5ef2ff,
    coffee: 0xff7ad9,
    neonDay: 0.25,
    neonNight: 0.6,
  },
  view: 'neon',
};

const THEMES: Record<OfficeThemeId, OfficeTheme> = { classic: CLASSIC, neon: NEON };

/** The theme named `id`. */
export function themeOf(id: OfficeThemeId): OfficeTheme {
  return THEMES[id];
}
