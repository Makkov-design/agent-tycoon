import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CURSOR_INKS,
  CURSOR_KINDS,
  CURSOR_PX,
  PIXEL_CURSORS,
  applyCursor,
  cursorPng,
} from '../src/ui/cursors';
import { UI_KEY, useUi } from '../src/state/ui';

/** Reads back a palette PNG: its size and one palette index per pixel. */
function decode(png: Uint8Array): { width: number; height: number; pixel: (x: number, y: number) => number } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let at = 8;
  let width = 0;
  let height = 0;
  const idat: Uint8Array[] = [];
  while (at < png.length) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    const data = png.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      expect([...data.subarray(8)]).toEqual([8, 3, 0, 0, 0]);
    }
    if (type === 'IDAT') idat.push(data);
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  expect(raw.length).toBe((width + 1) * height);
  return { width, height, pixel: (x, y) => raw[y * (width + 1) + 1 + x]! };
}

afterEach(() => {
  localStorage.removeItem(UI_KEY);
  useUi.getState().setPixelCursor(true);
});

describe('pixel cursors', () => {
  it('are clean drawings in the office palette with the hot spot on the picture', () => {
    for (const kind of CURSOR_KINDS) {
      const { rows, hot } = PIXEL_CURSORS[kind];
      const width = rows[0]!.length;
      expect(
        rows.every((row) => row.length === width),
        kind,
      ).toBe(true);
      expect(
        rows
          .join('')
          .replace(/[.]/g, '')
          .split('')
          .every((key) => key in CURSOR_INKS),
        kind,
      ).toBe(true);
      expect(hot[0], kind).toBeLessThan(width * CURSOR_PX);
      expect(hot[1], kind).toBeLessThan(rows.length * CURSOR_PX);
    }
    // The arrow clicks with its tip.
    expect(PIXEL_CURSORS.default.rows[0]![0]).toBe('o');
    expect(PIXEL_CURSORS.default.hot).toEqual([0, 0]);
  });

  it('become sharp PNGs: every art pixel a block of screen pixels', () => {
    const rows = PIXEL_CURSORS.pointer.rows;
    const keys = Object.keys(CURSOR_INKS);
    for (const scale of [CURSOR_PX, CURSOR_PX * 2]) {
      const png = decode(cursorPng(rows, scale));
      expect(png.width).toBe(rows[0]!.length * scale);
      expect(png.height).toBe(rows.length * scale);
      rows.forEach((row, y) => {
        [...row].forEach((key, x) => {
          const want = key === '.' ? 0 : keys.indexOf(key) + 1;
          expect(png.pixel(x * scale, y * scale)).toBe(want);
          expect(png.pixel(x * scale + scale - 1, y * scale + scale - 1)).toBe(want);
        });
      });
    }
  });

  it('are on by default and switch off to the system cursors, remembered in this browser', () => {
    const root = document.documentElement;
    expect(useUi.getState().pixelCursor).toBe(true);
    expect(root.dataset.cursor).toBe('pixel');
    expect(root.style.getPropertyValue('--cursor-pointer')).toMatch(
      /^image-set\(url\("data:image\/png;base64,.+\) 8 1, pointer$/,
    );
    expect(root.style.getPropertyValue('--cursor-auto')).toBe(
      root.style.getPropertyValue('--cursor-default'),
    );

    useUi.getState().setPixelCursor(false);
    expect(root.dataset.cursor).toBe('system');
    expect(root.style.getPropertyValue('--cursor-pointer')).toBe('');
    expect(root.style.getPropertyValue('--cursor-auto')).toBe('');
    expect(JSON.parse(localStorage.getItem(UI_KEY) ?? '{}').pixelCursor).toBe(false);

    applyCursor(true);
    expect(root.style.getPropertyValue('--cursor-ns-resize')).toContain('ns-resize');
  });
});

describe('the stylesheets', () => {
  const sheets = ['../src/styles.css', '../src/styles/koala.css'].map((path) =>
    readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''),
  );

  it('take every cursor from the --cursor-* properties, so the pixel cursors reach it', () => {
    const declarations = sheets.flatMap((css) =>
      [...css.matchAll(/(?<![\w-])cursor:\s*([^;]+);/g)].map((m) => m[1]),
    );
    expect(declarations.length).toBeGreaterThan(10);
    // Text fields are the one exception: they keep the system text cursor. (A drag pins its
    // resize cursor everywhere with !important.)
    expect(
      declarations.filter(
        (value) => !/^var\(--cursor-[\w-]+\)( !important)?$/.test(value!) && value !== 'text',
      ),
    ).toEqual([]);
  });

  it("override the browser's own arrow on labels, selects, checkboxes and the like", () => {
    // The browser's stylesheet gives these `cursor: default`, so they would not inherit the pixel arrow.
    const rule = sheets[0]!.match(/:where\(([^{]*)\)\s*\{\s*cursor: var\(--cursor-default\);/);
    expect(rule?.[1]).toMatch(/label[\s\S]*select[\s\S]*checkbox[\s\S]*radio/);
  });

  it('give each cursor property its system value', () => {
    const root = sheets[0]!.match(/:root \{([^}]*)\}/)![1]!;
    const defined = [...root.matchAll(/--cursor-([\w-]+): ([\w-]+);/g)].map((m) => [m[1], m[2]]);
    expect(defined).toEqual([['auto', 'auto'], ...CURSOR_KINDS.map((kind) => [kind, kind])]);
    const used = sheets.flatMap((css) => [...css.matchAll(/var\(--cursor-([\w-]+)\)/g)].map((m) => m[1]));
    expect(used.filter((kind) => !defined.some(([name]) => name === kind))).toEqual([]);
  });
});
