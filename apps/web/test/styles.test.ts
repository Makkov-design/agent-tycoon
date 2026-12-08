// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const koala = readFileSync(new URL('../src/styles/koala.css', import.meta.url), 'utf8');

describe('the stylesheet', () => {
  it('defines each component root class once', () => {
    // Two `.review { … }` blocks once laid the owner's review card out as a row of narrow columns.
    const roots = [...css.matchAll(/^\.([a-zA-Z][\w-]*) \{/gm)].map((m) => m[1]);
    expect(roots.length).toBeGreaterThan(100);
    const twice = roots.filter((name, i) => roots.indexOf(name) !== i);
    expect(twice).toEqual([]);
  });
});

/** Every style rule's selectors, with the at-rules they sit in (font faces are not style rules). */
function selectors(source: string): string[] {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const out: string[] = [];
  const stack: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '{') {
      const prelude = text.slice(start, i).trim();
      stack.push(prelude);
      const inFace = stack.some((p) => p.startsWith('@font-face') || p.startsWith('@keyframes'));
      if (!prelude.startsWith('@') && !inFace) {
        // Commas inside :is(…) or :not(…) do not start a new selector.
        let depth = 0;
        let from = 0;
        for (let j = 0; j <= prelude.length; j++) {
          const c = prelude[j];
          if (c === '(') depth++;
          else if (c === ')') depth--;
          else if ((c === ',' && depth === 0) || j === prelude.length) {
            out.push(prelude.slice(from, j).trim());
            from = j + 1;
          }
        }
      }
      start = i + 1;
    } else if (ch === '}') {
      stack.pop();
      start = i + 1;
    } else if (ch === ';') {
      start = i + 1;
    }
  }
  return out;
}

describe('the Koala stylesheet', () => {
  it('only applies while the Koala style is on, so the classic look stays as it was', () => {
    const all = selectors(koala);
    expect(all.length).toBeGreaterThan(200);
    const loose = all.filter((s) => !/^(:root)?\[data-ui='koala'\]/.test(s));
    expect(loose).toEqual([]);
  });

  it("keeps Koala UI's copyright and license notice, as its license asks", () => {
    expect(koala).toContain('Koala UI is © 2026 Koala UI');
    expect(koala).toContain('github.com/jespinosa19/koala-ui');
  });
});
