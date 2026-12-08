// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('drop-downs of the interface', () => {
  it('are all the kit’s Select (decision 36): no native <select> is left to draw the browser’s list', () => {
    const dir = new URL('../src/', import.meta.url);
    const found = readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.tsx'))
      .filter((f) => /<select[\s>]/.test(readFileSync(new URL(f, dir), 'utf8')))
      .map((f) => `src/${f}`);
    expect(found).toEqual([]);
  });
});
