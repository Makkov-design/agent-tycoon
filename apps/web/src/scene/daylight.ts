/**
 * The light of the hour: how the office looks at each moment of the real day (decision 44).
 * The scene follows the computer's own clock, so a morning at the office is a morning
 * outside. Kept free of Pixi so it can be unit-tested; `lighting.ts` turns it into light.
 */
import { mix } from './art/color';

/** Minutes since local midnight, with the seconds as a fraction. */
export function localMinutes(date: Date): number {
  return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
}

/** Where the scene reads the time of day: the computer's clock (the tests fix it at noon). */
export const dayClock = { minutes: (): number => localMinutes(new Date()) };

export interface Daylight {
  /** The room's light where no lamp or window reaches; multiplied over everything. */
  ambient: number;
  /** The sky high up and at the horizon, seen through the windows. */
  zenith: number;
  horizon: number;
  /** Sunlight falling through the windows, 0 to 1, and its colour. */
  sun: number;
  sunColor: number;
  /** The sun's height over the horizon in degrees (negative below it). */
  elevation: number;
  /**
   * Where the sun shines from: 0 straight through the windows of the left wall (the
   * morning), 1 straight through those of the right wall (the evening).
   */
  azimuth: number;
  /** Soft light through the windows from the sky itself, 0 to 1. */
  skylight: number;
  /** How much the lamps and the screens light the room: 0 by day, 1 at night. */
  lamps: number;
  /** Stars in the sky and lit windows in the town outside, 0 to 1. */
  stars: number;
  city: number;
}

type Key = [hour: number, light: Omit<Daylight, 'azimuth'>];

const NIGHT: Key[1] = {
  ambient: 0x7880b0,
  zenith: 0x0b1026,
  horizon: 0x1f2a50,
  sun: 0,
  sunColor: 0xffd9a0,
  elevation: -24,
  skylight: 0.15,
  lamps: 1,
  stars: 1,
  city: 1,
};

/**
 * The day in keyframes: deep night, dawn, sunrise, morning, noon, afternoon, golden hour,
 * sunset, blue hour, night. Between two keys everything changes smoothly.
 */
const KEYS: Key[] = [
  [0, NIGHT],
  [4.5, NIGHT],
  [
    5.5,
    {
      ambient: 0x7478a6,
      zenith: 0x1b2350,
      horizon: 0x6d5f96,
      sun: 0,
      sunColor: 0xffb070,
      elevation: -6,
      skylight: 0.3,
      lamps: 0.85,
      stars: 0.5,
      city: 0.85,
    },
  ],
  [
    6.5,
    {
      ambient: 0xa898b4,
      zenith: 0x3a5a9a,
      horizon: 0xf2a482,
      sun: 0.4,
      sunColor: 0xffb070,
      elevation: 3,
      skylight: 0.55,
      lamps: 0.4,
      stars: 0,
      city: 0.4,
    },
  ],
  [
    8,
    {
      ambient: 0xdcdfe8,
      zenith: 0x5f9fe2,
      horizon: 0xcfe6f5,
      sun: 0.85,
      sunColor: 0xfff0d0,
      elevation: 22,
      skylight: 0.9,
      lamps: 0,
      stars: 0,
      city: 0,
    },
  ],
  [
    12.5,
    {
      ambient: 0xe8e8e8,
      zenith: 0x4f97e8,
      horizon: 0xc4e2f6,
      sun: 1,
      sunColor: 0xfff6e0,
      elevation: 52,
      skylight: 1,
      lamps: 0,
      stars: 0,
      city: 0,
    },
  ],
  [
    16,
    {
      ambient: 0xe6e2dc,
      zenith: 0x5a9ce4,
      horizon: 0xd6e6ee,
      sun: 0.95,
      sunColor: 0xffe8c0,
      elevation: 32,
      skylight: 0.95,
      lamps: 0,
      stars: 0,
      city: 0,
    },
  ],
  [
    18,
    {
      ambient: 0xf0d4b4,
      zenith: 0x5a7ec0,
      horizon: 0xf6c088,
      sun: 0.9,
      sunColor: 0xffb060,
      elevation: 11,
      skylight: 0.8,
      lamps: 0.15,
      stars: 0,
      city: 0.1,
    },
  ],
  [
    19.3,
    {
      ambient: 0xbc9c9e,
      zenith: 0x3c4a8a,
      horizon: 0xec8a5c,
      sun: 0.4,
      sunColor: 0xff7a44,
      elevation: 2,
      skylight: 0.5,
      lamps: 0.55,
      stars: 0.1,
      city: 0.45,
    },
  ],
  [
    20.3,
    {
      ambient: 0x848ab6,
      zenith: 0x1e2a5e,
      horizon: 0x5d4b7a,
      sun: 0,
      sunColor: 0xff7a44,
      elevation: -7,
      skylight: 0.3,
      lamps: 0.9,
      stars: 0.55,
      city: 0.85,
    },
  ],
  [21.5, NIGHT],
  [24, NIGHT],
];

/** The sun rises behind the left wall's windows and sets behind the right wall's. */
const SUNRISE = 6.5;
const SUNSET = 19.3;

const COLORS = ['ambient', 'zenith', 'horizon', 'sunColor'] as const;
const NUMBERS = ['sun', 'elevation', 'skylight', 'lamps', 'stars', 'city'] as const;

/** The light at a minute of the day (any number; wraps round midnight). */
export function daylightAt(minutes: number): Daylight {
  const hour = ((((minutes % 1440) + 1440) % 1440) / 60) % 24;
  let i = 1;
  while (i < KEYS.length - 1 && hour > KEYS[i]![0]) i++;
  const [h0, a] = KEYS[i - 1]!;
  const [h1, b] = KEYS[i]!;
  const linear = h1 === h0 ? 0 : Math.min(1, Math.max(0, (hour - h0) / (h1 - h0)));
  const t = linear * linear * (3 - 2 * linear);
  const out = { azimuth: Math.min(1, Math.max(0, (hour - SUNRISE) / (SUNSET - SUNRISE))) } as Daylight;
  for (const k of COLORS) out[k] = mix(a[k], b[k], t);
  for (const k of NUMBERS) out[k] = a[k] + (b[k] - a[k]) * t;
  return out;
}
