// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { en } from '../src/i18n/en';
import { ru } from '../src/i18n/ru';

/** Emoji, pictographs and the arrows, ticks and crosses that once stood for icons in the markup. */
const PICTOGRAPH =
  /[\u{1F000}-\u{1FFFF}\u{2190}-\u{21FF}\u{2300}-\u{23FF}\u{25A0}-\u{27BF}\u{2B00}-\u{2BFF}]/u;

const dir = new URL('../src/ui/', import.meta.url);
const sources = [
  // The interface kit (ui/kit) included.
  ...readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.tsx') || f.endsWith('.ts'))
    .map((f) => ({ name: `ui/${f}`, url: new URL(f, dir) })),
  { name: 'state/notify.ts', url: new URL('../src/state/notify.ts', import.meta.url) },
];

/** Code without its comments, which may name a key or a character. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/** Every dictionary string with its key, but the scene's speech bubbles (`say.*`, drawn in the office). */
function strings(node: unknown, path = ''): [string, string][] {
  if (typeof node === 'string') return [[path, node]];
  if (Array.isArray(node)) return node.flatMap((v, i) => strings(v, `${path}.${i}`));
  if (node && typeof node === 'object')
    return Object.entries(node).flatMap(([k, v]) =>
      path === '' && k === 'say' ? [] : strings(v, path ? `${path}.${k}` : k),
    );
  return [];
}

describe('the interface icons', () => {
  it('come from Tabler: no emoji, arrow or tick is typed into a component', () => {
    const found = sources.flatMap(({ name, url }) =>
      code(readFileSync(url, 'utf8'))
        .split('\n')
        .map((line, i) => [name, i + 1, line] as const)
        .filter(([, , line]) => PICTOGRAPH.test(line) && !line.includes("split('⚙')"))
        .map(([file, n, line]) => `${file}:${n}: ${line.trim()}`),
    );
    expect(found).toEqual([]);
  });

  it('are not text in the dictionaries either, but for the settings mark the prose draws as the icon', () => {
    const all = [...strings(en), ...strings(ru)];
    const found = all
      .filter(([, text]) => PICTOGRAPH.test(text.replaceAll('⚙', '').replaceAll('→', '')))
      .map(([key]) => key);
    expect(found).toEqual([]);
    // An arrow at either end of a string is a button's arrow: it belongs to the icon set.
    const arrows = all.filter(([, text]) => /^[←→↑↓↗]|[←→↑↓↗]$/.test(text.trim())).map(([key]) => key);
    expect(arrows).toEqual([]);
  });

  it('keep the Tabler license notice the MIT license asks for', () => {
    const notice = readFileSync(new URL('../../../THIRD_PARTY_NOTICES.md', import.meta.url), 'utf8');
    expect(notice).toContain('## Tabler Icons');
    expect(notice).toContain('Copyright (c) 2020-2026 Paweł Kuna');
    expect(notice).toContain('Permission is hereby granted, free of charge');
  });
});
