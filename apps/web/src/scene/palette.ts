import type { Role } from '@agent-tycoon/shared';
import type { OfficeStyle } from './plans';

/** Font stack for every label drawn inside the scene. */
export const FONT = 'Nunito Variable, Nunito, sans-serif';

/** Clear colour behind the office, in the dark interface theme. */
export const SCENE_BG = 0x1b1a24;
/** The same in the light theme: a shade below the interface's background, so the room stands out. */
export const SCENE_BG_LIGHT = 0xd6d2c8;

/** In the Koala interface style the office sits in its sheet: near-black in the dark theme, */
export const SCENE_BG_KOALA = 0x0a0a0a;
/** and Koala's muted grey in the light one, a step off the white sheet so the room stands out. */
export const SCENE_BG_KOALA_LIGHT = 0xf0f0f0;

export type SceneTheme = 'light' | 'dark';
/** The interface style the scene sits in (`UiStyle` in state/ui.ts). */
export type SceneStyle = 'koala' | 'classic';

export function sceneBackground(theme: SceneTheme, style: SceneStyle = 'classic'): number {
  if (style === 'koala') return theme === 'light' ? SCENE_BG_KOALA_LIGHT : SCENE_BG_KOALA;
  return theme === 'light' ? SCENE_BG_LIGHT : SCENE_BG;
}

/** Scene colours. Warm, slightly desaturated, in the spirit of a cosy tycoon office. */
export const PAL = {
  floorA: 0xd9c3a3,
  floorB: 0xcfb793,
  floorEdge: 0xb89f7c,
  wallLeft: 0xe9e1d2,
  wallRight: 0xf3ece0,
  wallTop: 0xcdbfae,
  baseboard: 0x9f8a6c,
  window: 0x9ed1f2,
  windowNight: 0x2b3a67,
  windowFrame: 0xf7f3ea,
  deskTop: 0xc38a52,
  deskSide: 0x9b6a3a,
  deskFront: 0xa9743f,
  monitor: 0x2b2f3a,
  screen: 0x6fd1ff,
  screenOff: 0x3a4454,
  chair: 0x3f4756,
  chairDark: 0x2c323e,
  shadow: 0x000000,
  outline: 0x2a1f16,
  coffee: 0x5b3a2b,
  coffeeBody: 0xe4e4e4,
  board: 0xf8f8f4,
  boardFrame: 0x8e7b63,
  plantPot: 0xb55d3a,
  plantLeaf: 0x4f9a5b,
  plantLeafDark: 0x3a7a46,
  shelf: 0x8c6a46,
  book: [0xd9534f, 0x4a90d9, 0xf2b134, 0x5bb36a, 0x8e6bd8],
  cooler: 0xd7e9f5,
  coolerWater: 0x77c1ee,
  sofa: 0x5a7fb3,
  sofaDark: 0x46679a,
  bubble: 0xffffff,
  bubbleText: 0x2a2a33,
  design: 0xf2b134,
  tech: 0x4aa3ff,
  bug: 0xe5484d,
  levelUp: 0xffd700,
  nameTag: 0x2a2a33,
} as const;

/** Floor and wall colours per office style: a concrete garage, a warm office, an airy studio. */
export interface RoomColors {
  floorA: number;
  floorB: number;
  floorEdge: number;
  wallLeft: number;
  wallRight: number;
  wallTop: number;
  baseboard: number;
}

export const ROOM_PAL: Record<OfficeStyle, RoomColors> = {
  garage: {
    floorA: 0xa9a49c,
    floorB: 0xa09b93,
    floorEdge: 0x7d7870,
    wallLeft: 0xc7bfb0,
    wallRight: 0xd5cdbe,
    wallTop: 0xa39b8c,
    baseboard: 0x6e675c,
  },
  office: {
    floorA: PAL.floorA,
    floorB: PAL.floorB,
    floorEdge: PAL.floorEdge,
    wallLeft: PAL.wallLeft,
    wallRight: PAL.wallRight,
    wallTop: PAL.wallTop,
    baseboard: PAL.baseboard,
  },
  studio: {
    floorA: 0xe4d8c6,
    floorB: 0xdbccb7,
    floorEdge: 0xbfab8e,
    wallLeft: 0xf0ebe3,
    wallRight: 0xf8f4ee,
    wallTop: 0xd4cabb,
    baseboard: 0x8f8678,
  },
};

/** Floor colours of the studio's rooms (a pair for the checker). */
export const ROOM_FLOORS: Record<'meeting' | 'lab' | 'kitchen', [number, number]> = {
  meeting: [0xb7c3d6, 0xaeb9cc],
  lab: [0xcfd5db, 0xc5ccd3],
  kitchen: [0xece7df, 0xe2ddd4],
};

export const ROLE_COLORS: Record<Role, number> = {
  pm: 0x8e6bd8,
  architect: 0x2fa39a,
  developer: 0x3d7fd9,
  qa: 0xe08a2c,
  designer: 0xd9568f,
};

/** The dot on the founder's name tag: gold, unlike any role's. */
export const FOUNDER_COLOR = 0xf2c230;

export function hex(css: string): number {
  return parseInt(css.replace('#', ''), 16);
}

/** Darkens a 0xRRGGBB colour by `amount` in [0, 1]. */
export function darken(color: number, amount: number): number {
  const r = (color >> 16) & 0xff;
  const g = (color >> 8) & 0xff;
  const b = color & 0xff;
  const f = 1 - amount;
  return (Math.round(r * f) << 16) | (Math.round(g * f) << 8) | Math.round(b * f);
}

export function lighten(color: number, amount: number): number {
  const r = (color >> 16) & 0xff;
  const g = (color >> 8) & 0xff;
  const b = color & 0xff;
  const mix = (c: number) => Math.round(c + (255 - c) * amount);
  return (mix(r) << 16) | (mix(g) << 8) | mix(b);
}
