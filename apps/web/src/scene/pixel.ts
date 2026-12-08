/**
 * Pixel-art helpers. The room and the furniture are painted in art pixels of `TEXEL`
 * scene units (see `art/`); the people, bubbles and effects are still drawn in coarser
 * art pixels of `PX` units: a drawing is a list of rows of characters, each character a
 * palette key (`.` is empty). Both land on the texel grid of the atlas's pixel pages.
 */
import type { Graphics } from 'pixi.js';

/** Scene units per art pixel of the painted room and furniture. */
export const TEXEL = 1;

/** Scene units per art pixel of the people, bubbles and effects. */
export const PX = 2;

/** A colour, or a colour with its own opacity. */
export type Ink = number | { color: number; alpha: number };

/** Palette keys to inks; keys missing from it (and `.`) are left empty. */
export type Palette = Record<string, Ink>;

/**
 * Draws `rows` with the top-left art pixel at (`x0`, `y0`) art pixels from the origin.
 * Runs of the same key on a row become one rectangle.
 */
export function drawPixels(g: Graphics, rows: readonly string[], palette: Palette, x0 = 0, y0 = 0): Graphics {
  rows.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      const key = row[x]!;
      let end = x + 1;
      while (end < row.length && row[end] === key) end++;
      const ink = palette[key];
      if (key !== '.' && ink !== undefined) {
        g.rect((x0 + x) * PX, (y0 + y) * PX, (end - x) * PX, PX);
        g.fill(ink);
      }
      x = end;
    }
  });
  return g;
}

/** The drawing flipped left to right. */
export function mirror(rows: readonly string[]): string[] {
  return rows.map((row) => [...row].reverse().join(''));
}

/** The width of a drawing in art pixels (its longest row). */
export function widthOf(rows: readonly string[]): number {
  return rows.reduce((w, row) => Math.max(w, row.length), 0);
}

/**
 * Rows of an ellipse `rx`×`ry` art pixels across its half-axes: `fill` inside, `edge` on
 * the pixels that touch the outside. Pass '.' for either to leave it empty.
 */
export function ellipseRows(rx: number, ry: number, fill: string, edge: string): string[] {
  const inside = (x: number, y: number) => ((x + 0.5) / rx) ** 2 + ((y + 0.5) / ry) ** 2 <= 1;
  const rows: string[] = [];
  for (let y = -ry; y < ry; y++) {
    let row = '';
    for (let x = -rx; x < rx; x++) {
      if (!inside(x, y)) row += '.';
      else if (!inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1)) row += edge;
      else row += fill;
    }
    rows.push(row);
  }
  return rows;
}

/**
 * Rows of a box `w`×`h` art pixels: `fill` inside, a one-pixel `edge` round it, and each
 * corner cut by `cut` pixels in a staircase, the pixel-art way of rounding a corner.
 */
export function panelRows(w: number, h: number, fill: string, edge: string, cut = 1): string[] {
  const rows: string[] = [];
  for (let y = 0; y < h; y++) {
    const d = Math.min(y, h - 1 - y);
    const inset = Math.max(0, Math.min(cut - d, Math.floor((w - 1) / 2)));
    const span = w - inset * 2;
    const middle = d === 0 || span < 2 ? edge.repeat(span) : edge + fill.repeat(span - 2) + edge;
    rows.push('.'.repeat(inset) + middle + '.'.repeat(inset));
  }
  return rows;
}

/** Rounds a scene coordinate to the art-pixel grid. */
export function snap(v: number): number {
  return Math.round(v / PX) * PX;
}
