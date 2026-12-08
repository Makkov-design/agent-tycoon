/**
 * The light of a busy desk's screen (after Claw3D's desk monitors). The monitor's screen faces
 * the person at the desk, who faces the viewer, so the viewer sees only its back (decision 52):
 * what the screen shows reaches the office as the colour and the flicker of its light, on the
 * monitor's edges and on the person's face. Code being typed glows in the theme's code
 * colours, a page being read or a web page glows white, a terminal dim green, tests green with
 * a red flash now and then, a review amber, thought a slow soft pulse, and a wait for the
 * owner blinks amber. The mode comes from what the agent actually does (`state/screen.ts`);
 * the light is a pure function of the mode, the time and the agent's seed, so it is cheap to
 * work out every frame and easy to test.
 */
import type { ScreenMode } from '../state/screen';

/** Colours of the light that do not come from the theme. */
export const SCREEN_INK = {
  page: 0xe6eeff,
  green: 0x5fd38a,
  red: 0xe0605a,
  amber: 0xf2b134,
  soft: 0xb8c4d6,
} as const;

/** What a screen sends out at a moment: its colour and how strongly it lights its surroundings. */
export interface ScreenLight {
  color: number;
  /** 0 (dark) to 1. */
  alpha: number;
}

function frac(x: number): number {
  return x - Math.floor(x);
}

/** A steady pseudo-random number in [0, 1) for a seed and a slot. */
function rnd(seed: number, slot: number): number {
  return frac(Math.sin(seed * 12.9898 + slot * 78.233) * 43758.5453);
}

/**
 * The light of a screen showing `mode` at `time` seconds. `seed` keeps one agent's flicker its
 * own; `code` is the theme's colours for lines of code.
 */
export function screenLight(
  mode: ScreenMode,
  time: number,
  seed: number,
  code: readonly number[],
): ScreenLight {
  const blink = Math.floor(time * 2.5) % 2 === 0;
  // A small restless flicker, as a screen's picture changes.
  const flicker = (rnd(seed, Math.floor(time * 6)) - 0.5) * 0.08;
  switch (mode) {
    case 'code': {
      // The colour of the line being typed, a new one every couple of seconds.
      const line = Math.floor(time / 2.2);
      return { color: code[Math.floor(rnd(seed + line, 3) * code.length)]!, alpha: 0.5 + flicker };
    }
    case 'read':
      return { color: SCREEN_INK.page, alpha: 0.46 + Math.sin(time * 1.2 + seed) * 0.03 };
    case 'web': {
      // A page with pictures: white, now and then the colour of a picture scrolling by.
      const scroll = Math.floor(time * 0.8);
      const picture = rnd(seed + scroll, 2) > 0.6;
      return {
        color: picture ? code[Math.floor(rnd(seed + scroll, 4) * code.length)]! : SCREEN_INK.page,
        alpha: 0.48,
      };
    }
    case 'terminal':
      return { color: SCREEN_INK.green, alpha: 0.32 + flicker };
    case 'tests': {
      // Results coming in green, a red one flashing now and then.
      const run = Math.floor(time / 6);
      const red =
        rnd(seed, 9) > 0.5 &&
        frac(time / 6) > rnd(seed + run, 1) &&
        frac(time / 6) < rnd(seed + run, 1) + 0.08;
      return { color: red ? SCREEN_INK.red : SCREEN_INK.green, alpha: (blink ? 0.52 : 0.44) + flicker };
    }
    case 'plan':
      return { color: SCREEN_INK.soft, alpha: 0.42 + (frac(time / 2) < 0.1 ? 0.08 : 0) };
    case 'review':
      return { color: SCREEN_INK.amber, alpha: 0.36 + Math.sin(time * 1.3) * 0.04 };
    case 'think':
      return { color: SCREEN_INK.soft, alpha: 0.24 + Math.sin(time * 1.6 + seed) * 0.1 };
    case 'design': {
      // Coloured blocks moved about: the colour changes with each move.
      const step = Math.floor(time / 2.5);
      return {
        color: code[(Math.floor(rnd(seed + step, 1) * code.length) + step) % code.length]!,
        alpha: 0.5,
      };
    }
    case 'waiting':
      // Waiting for the owner: amber, blinking.
      return { color: SCREEN_INK.amber, alpha: blink ? 0.6 : 0.18 };
  }
}
