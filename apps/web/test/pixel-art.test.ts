import { beforeAll, describe, expect, it, vi } from 'vitest';
import { CanvasTextMetrics, Graphics } from 'pixi.js';
import { PX, drawPixels, ellipseRows, mirror, panelRows, snap, widthOf } from '../src/scene/pixel';
import { Effects } from '../src/scene/effects';
import { SpeechBubble } from '../src/scene/bubble';

describe('pixel helpers', () => {
  it('draws one rectangle per run of the same ink, on the art-pixel grid', () => {
    const g = new Graphics();
    const rects: number[][] = [];
    const rect = g.rect.bind(g);
    g.rect = (x: number, y: number, w: number, h: number) => {
      rects.push([x, y, w, h]);
      return rect(x, y, w, h);
    };
    drawPixels(g, ['aab.', '.bbb'], { a: 0xff0000, b: 0x00ff00 }, -2, -1);
    expect(rects).toEqual([
      [-2 * PX, -1 * PX, 2 * PX, PX],
      [0, -1 * PX, PX, PX],
      [-1 * PX, 0, 3 * PX, PX],
    ]);
  });

  it('skips keys the palette does not know', () => {
    const g = new Graphics();
    let count = 0;
    const rect = g.rect.bind(g);
    g.rect = (...a: [number, number, number, number]) => {
      count++;
      return rect(...a);
    };
    drawPixels(g, ['xyx'], { y: 0 });
    expect(count).toBe(1);
  });

  it('mirrors, measures and snaps', () => {
    expect(mirror(['ab.', 'c'])).toEqual(['.ba', 'c']);
    expect(widthOf(['ab', 'abcd', ''])).toBe(4);
    expect(snap(3.1)).toBe(4);
    expect(snap(-2.9)).toBe(-2);
  });

  it('makes a symmetric ellipse with its edge on the outside', () => {
    const rows = ellipseRows(7, 3, 'f', 'e');
    expect(rows).toHaveLength(6);
    expect(rows.every((r) => r.length === 14)).toBe(true);
    expect(mirror(rows)).toEqual(rows);
    expect([...rows].reverse()).toEqual(rows);
    // The middle row reaches both ends with an edge pixel; the inside is filled.
    expect(rows[3]![0]).toBe('e');
    expect(rows[3]![7]).toBe('f');
  });
});

describe('pixel boxes', () => {
  it('cuts the corners of a box in a staircase', () => {
    expect(panelRows(6, 4, 'f', 'e')).toEqual(['.eeee.', 'effffe', 'effffe', '.eeee.']);
    expect(panelRows(7, 5, 'f', 'e', 2)).toEqual(['..eee..', '.efffe.', 'efffffe', '.efffe.', '..eee..']);
    // A box too small for its cut keeps at least its middle column.
    expect(panelRows(2, 2, 'f', 'e', 3).every((row) => row.includes('e'))).toBe(true);
  });
});

describe('pixel effects', () => {
  beforeAll(() => {
    // jsdom has no canvas to measure text with: every label is an awkward 37×15 here.
    vi.spyOn(CanvasTextMetrics, 'measureText').mockImplementation(
      (text: string | number) =>
        ({
          text: String(text),
          width: 37,
          height: 15,
          lines: [String(text)],
          lineWidths: [37],
          lineHeight: 15,
          maxLineWidth: 37,
          fontProperties: { ascent: 12, descent: 3, fontSize: 12 },
        }) as unknown as CanvasTextMetrics,
    );
  });

  const onGrid = (v: number) => Math.abs(v / PX - Math.round(v / PX)) < 1e-9;

  it('keeps chips, steam, sparks and confetti on the art-pixel grid as they move', () => {
    const fx = new Effects();
    fx.float(13.3, 41.7, '+1', 0xf2b134);
    fx.steam(7.1, 3.3);
    fx.levelUp(11.5, 20.9);
    fx.confetti(0, 99, 5, 30);
    for (let t = 0; t < 1; t += 0.07) {
      fx.update(0.07);
      for (const node of fx.children) {
        expect(onGrid(node.position.x) && onGrid(node.position.y)).toBe(true);
        expect(node.rotation).toBe(0);
      }
    }
  });

  it('makes particles whole art pixels, confetti flipping to edge-on and back', () => {
    const fx = new Effects();
    fx.confetti(0, 99, 5, 30);
    const widths = new Set<number>();
    for (let t = 0; t < 1; t += 0.03) {
      fx.update(0.03);
      for (const node of fx.children) {
        expect(onGrid(node.width) && onGrid(node.height)).toBe(true);
        widths.add(node.width);
      }
    }
    expect(widths.has(PX)).toBe(true);
    expect(widths.has(3 * PX)).toBe(true);
  });

  it('sizes speech and thought bubbles in whole art pixels', () => {
    const bubble = new SpeechBubble();
    bubble.say('Hello there, office');
    expect(onGrid(bubble.size.w) && onGrid(bubble.size.h)).toBe(true);
    bubble.say('', 3, true);
    expect(bubble.size).toEqual({ w: 20 * PX, h: 21 * PX });
  });
});
