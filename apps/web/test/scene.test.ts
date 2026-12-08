import { describe, expect, it } from 'vitest';
import { MAX_ZOOM, MIN_ZOOM, clampZoom, lineKey, wheelZoomFactor } from '../src/scene/view';

describe('wheelZoomFactor', () => {
  it('zooms in on scroll up and out on scroll down by about 10% a notch', () => {
    expect(wheelZoomFactor(-100)).toBeGreaterThan(1.09);
    expect(wheelZoomFactor(-100)).toBeLessThan(1.12);
    expect(wheelZoomFactor(100)).toBeGreaterThan(0.89);
    expect(wheelZoomFactor(100)).toBeLessThan(0.91);
    expect(wheelZoomFactor(0)).toBe(1);
  });

  it('follows the scroll distance, so small touchpad deltas zoom a little', () => {
    const small = wheelZoomFactor(4);
    expect(small).toBeLessThan(1);
    expect(small).toBeGreaterThan(0.99);
    // Two half-steps make one full step.
    expect(wheelZoomFactor(50) ** 2).toBeCloseTo(wheelZoomFactor(100), 10);
  });

  it('normalises line and page delta modes to pixels', () => {
    expect(wheelZoomFactor(3, 1)).toBeCloseTo(wheelZoomFactor(48, 0), 10);
    expect(wheelZoomFactor(-1, 2)).toBe(wheelZoomFactor(-800, 0));
  });

  it('caps a single huge event and ignores garbage', () => {
    expect(wheelZoomFactor(1e6)).toBe(0.5);
    expect(wheelZoomFactor(-1e6)).toBe(2);
    expect(wheelZoomFactor(Number.NaN)).toBe(1);
  });
});

describe('clampZoom', () => {
  it('keeps zoom within the allowed range', () => {
    expect(clampZoom(0.1)).toBe(MIN_ZOOM);
    expect(clampZoom(10)).toBe(MAX_ZOOM);
    expect(clampZoom(1.3)).toBe(1.3);
  });
});

describe('lineKey', () => {
  it('is empty for no line', () => {
    expect(lineKey(null)).toBe('');
    expect(lineKey(undefined)).toBe('');
  });

  it('identifies a line by key and params, regardless of object identity or param order', () => {
    const a = { key: 'say.dev.writing', params: { file: 'a.ts', n: 2 } };
    const b = { key: 'say.dev.writing', params: { n: 2, file: 'a.ts' } };
    expect(lineKey(a)).toBe(lineKey(b));
    expect(lineKey(structuredClone(a))).toBe(lineKey(a));
    expect(lineKey({ key: 'say.dev.writing', params: { file: 'b.ts', n: 2 } })).not.toBe(lineKey(a));
    expect(lineKey({ key: 'say.idle' })).toBe('say.idle');
    expect(lineKey({ key: 'say.idle' })).not.toBe(lineKey({ key: 'say.think' }));
  });
});
