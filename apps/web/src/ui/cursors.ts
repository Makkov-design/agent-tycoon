/**
 * Pixel cursors in the office's style. Each cursor is a drawing in art pixels, the way the
 * scene draws its furniture (`scene/pixel.ts`), in the scene's own ink and cream. It is
 * turned into a small PNG here, at 2 screen pixels per art pixel and a 2x copy for sharp
 * screens, and handed to CSS through the `--cursor-*` custom properties that every `cursor:`
 * in the stylesheets reads. Text fields keep the system text cursor so typing stays clear.
 *
 * On or off is a client setting (`pixelCursor` in state/ui.ts), never part of the World.
 */
import { PAL } from '../scene/palette';
import { chunk, dataUrl, pngFile, u32, zlibStored } from './png';

/** The cursors the interface uses; each is a `--cursor-<kind>` custom property. */
export const CURSOR_KINDS = ['default', 'pointer', 'help', 'not-allowed', 'ew-resize', 'ns-resize'] as const;
export type CursorKind = (typeof CURSOR_KINDS)[number];

/** Palette keys to colours: the scene's outline ink, the window-frame cream, a wall shade, the bug red. */
export const CURSOR_INKS: Record<string, number> = {
  o: PAL.outline,
  w: PAL.windowFrame,
  s: PAL.wallTop,
  r: PAL.bug,
};

/** Screen pixels per art pixel at 1x. */
export const CURSOR_PX = 2;

export interface PixelCursor {
  /** Rows of palette keys; `.` is clear. */
  rows: readonly string[];
  /** The point that clicks, in CSS pixels from the top-left corner. */
  hot: readonly [number, number];
  /** The system cursor shown if the image cannot be used. */
  fallback: string;
}

const ARROW = [
  'o.......',
  'oo......',
  'owo.....',
  'owwo....',
  'owwwo...',
  'owwwwo..',
  'owwwwwo.',
  'owwwwwwo',
  'owwwoooo',
  'owoowo..',
  'oo.owo..',
  'o...owo.',
  '....owo.',
  '.....o..',
];

const EW = [
  '...o.....o...',
  '..oo.....oo..',
  '.owooooooowo.',
  'owwwwwwwwwwwo',
  '.owooooooowo.',
  '..oo.....oo..',
  '...o.....o...',
];

export const PIXEL_CURSORS: Record<CursorKind, PixelCursor> = {
  default: { rows: ARROW, hot: [0, 0], fallback: 'default' },
  pointer: {
    rows: [
      '...oo......',
      '..owwo.....',
      '..owwo.....',
      '..owwooo...',
      '..owwowwoo.',
      'ooowwowwowo',
      'owowwwwwwwo',
      'owwwwwwwwwo',
      '.owwwwwwwso',
      '.owwwwwwwso',
      '..owwwwwso.',
      '..ooooooo..',
    ],
    hot: [8, 1],
    fallback: 'pointer',
  },
  help: {
    rows: [
      'o.............',
      'oo............',
      'owo...........',
      'owwo..........',
      'owwwo.........',
      'owwwwo........',
      'owwwwwo..wwww.',
      'owwwwwwowwooww',
      'owwwoooowowwow',
      'owoowo..wwwoww',
      'oo.owo...woww.',
      'o...owo..www..',
      '....owo..wow..',
      '.....o...www..',
    ],
    hot: [0, 0],
    fallback: 'help',
  },
  'not-allowed': {
    rows: [
      '...oooo...',
      '.oorrrroo.',
      '.orwwwwro.',
      'orwrwwwwro',
      'orwwrwwwro',
      'orwwwrwwro',
      'orwwwwrwro',
      '.orwwwwro.',
      '.oorrrroo.',
      '...oooo...',
    ],
    hot: [10, 10],
    fallback: 'not-allowed',
  },
  'ew-resize': { rows: EW, hot: [13, 7], fallback: 'ew-resize' },
  // The same double arrow stood upright.
  'ns-resize': {
    rows: EW[0]!.split('').map((_, x) => EW.map((row) => row[x]).join('')),
    hot: [7, 13],
    fallback: 'ns-resize',
  },
};

/**
 * A palette PNG of `rows` at `scale` image pixels per art pixel. The pixel data is stored,
 * not compressed: a cursor is a couple of kilobytes either way, and this needs no canvas.
 */
export function cursorPng(rows: readonly string[], scale: number): Uint8Array {
  const keys = Object.keys(CURSOR_INKS);
  const width = Math.max(...rows.map((row) => row.length)) * scale;
  const height = rows.length * scale;
  // One filter byte, then one palette index per pixel; index 0 is clear.
  const raw = new Uint8Array((width + 1) * height);
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const index = keys.indexOf(row[x]!) + 1;
      if (index === 0) continue;
      for (let dy = 0; dy < scale; dy++) {
        const line = (y * scale + dy) * (width + 1) + 1;
        raw.fill(index, line + x * scale, line + (x + 1) * scale);
      }
    }
  });
  const palette = [
    0,
    0,
    0,
    ...keys.flatMap((key) => [
      (CURSOR_INKS[key]! >> 16) & 0xff,
      (CURSOR_INKS[key]! >> 8) & 0xff,
      CURSOR_INKS[key]! & 0xff,
    ]),
  ];
  const alpha = [0, ...keys.map(() => 255)];
  return pngFile(
    [...u32(width), ...u32(height), 8, 3, 0, 0, 0],
    [chunk('PLTE', palette), chunk('tRNS', alpha)],
    zlibStored(raw),
  );
}

/** The CSS `cursor` value for a pixel cursor: a 1x and a 2x image, the hot spot and a fallback. */
export function cursorCss(cursor: PixelCursor): string {
  const one = dataUrl(cursorPng(cursor.rows, CURSOR_PX));
  const two = dataUrl(cursorPng(cursor.rows, CURSOR_PX * 2));
  return `image-set(url("${one}") 1x, url("${two}") 2x) ${cursor.hot[0]} ${cursor.hot[1]}, ${cursor.fallback}`;
}

let built: Record<CursorKind, string> | null = null;

/**
 * Turns the pixel cursors on or off for the whole page: `data-cursor` on <html> and the
 * `--cursor-*` properties the stylesheets read (their system values sit in styles.css).
 */
export function applyCursor(pixel: boolean): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.cursor = pixel ? 'pixel' : 'system';
  if (pixel) {
    built ??= Object.fromEntries(
      CURSOR_KINDS.map((kind) => [kind, cursorCss(PIXEL_CURSORS[kind])]),
    ) as Record<CursorKind, string>;
    for (const kind of CURSOR_KINDS) root.style.setProperty(`--cursor-${kind}`, built[kind]);
    // Plain page areas (`auto`) get the arrow as well; text fields keep the system text cursor.
    root.style.setProperty('--cursor-auto', built.default);
  } else {
    for (const kind of CURSOR_KINDS) root.style.removeProperty(`--cursor-${kind}`);
    root.style.removeProperty('--cursor-auto');
  }
}
