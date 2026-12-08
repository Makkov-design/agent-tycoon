import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { en } from '../src/i18n/en';
import { ru } from '../src/i18n/ru';

/** Every component's source, as Vite reads it. */
const SOURCES = import.meta.glob<string>('../src/**/*.tsx', {
  query: '?raw',
  import: 'default',
  eager: true,
});

/** Words shown as they are in both languages: names, and terms Russian keeps in Latin letters. */
const SAME_IN_BOTH = new Set([
  'AT',
  'Agent Tycoon',
  // The interface style is named after the Koala UI design system.
  'Koala',
  'Claude',
  'PR',
  'CI',
  'Ctrl',
  'Git',
  'git',
  'Tab',
  'Esc',
  // Each language is named in itself on the language switch.
  'Русский',
  'English',
]);

/** Attributes a person reads (or a screen reader says aloud). */
const READ_ATTRIBUTES = new Set(['title', 'placeholder', 'aria-label', 'alt', 'label']);

const hasWords = (text: string) => /\p{L}{2,}/u.test(text);

const COMPARISONS = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
]);

/**
 * The string literals an expression in the markup can show: `{'Hello'}`, `` {`Hello`} ``,
 * either side of `{ok ? 'Yes' : 'No'}`, `{name || 'Nobody'}`. Not the arguments of a call
 * (`t('key')` and the like), not what a value is compared with, and not nested markup,
 * which is checked on its own.
 */
function shownLiterals(node: ts.Node, out: ts.Node[]): void {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) out.push(node);
  else if (ts.isTemplateExpression(node)) {
    out.push(node.head);
    for (const span of node.templateSpans) {
      out.push(span.literal);
      shownLiterals(span.expression, out);
    }
  } else if (ts.isBinaryExpression(node) && COMPARISONS.has(node.operatorToken.kind)) return;
  else if (ts.isConditionalExpression(node)) {
    shownLiterals(node.whenTrue, out);
    shownLiterals(node.whenFalse, out);
  } else if (
    ts.isParenthesizedExpression(node) ||
    ts.isBinaryExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isJsxExpression(node)
  )
    ts.forEachChild(node, (child) => shownLiterals(child, out));
}

/**
 * Text written straight into the markup instead of coming from the translations. Only `.tsx`
 * markup is read: text the scene draws from `.ts` files and `confirm()` prompts are outside
 * this test and are checked by review.
 */
function untranslated(file: string, source: string): string[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const report = (node: ts.Node, text: string) => {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!hasWords(clean) || SAME_IN_BOTH.has(clean)) return;
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
    found.push(`${file.replace('../src/', '')}:${line + 1} ${JSON.stringify(clean)}`);
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) report(node, node.text);
    // An expression among an element's children is shown as text.
    if (ts.isJsxExpression(node) && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) {
      const literals: ts.Node[] = [];
      shownLiterals(node, literals);
      for (const literal of literals) report(literal, (literal as ts.LiteralLikeNode).text);
    }
    if (ts.isJsxAttribute(node) && READ_ATTRIBUTES.has(node.name.getText(sf)) && node.initializer) {
      const literals: ts.Node[] = [];
      shownLiterals(node.initializer, literals);
      for (const literal of literals) report(literal, (literal as ts.LiteralLikeNode).text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/** Strings the Russian translation leaves exactly as in English. */
function sameAsEnglish(a: unknown, b: unknown, path = ''): string[] {
  if (typeof a === 'string') {
    const words = a.replace(/\{\{\w+\}\}/g, '').replace(/\p{L}+/gu, (w) => (SAME_IN_BOTH.has(w) ? '' : w));
    return a === b && hasWords(words) ? [path] : [];
  }
  if (!a || typeof a !== 'object') return [];
  return Object.entries(a).flatMap(([key, value]) =>
    sameAsEnglish(value, (b as Record<string, unknown> | undefined)?.[key], path ? `${path}.${key}` : key),
  );
}

describe('translations cover the interface', () => {
  it('reads every component', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(20);
  });

  it('notices text and read attributes written into the markup', () => {
    const sample =
      'export const A = () => <b title="Hello" className="x">World {name} <i aria-label="PR">AT</i></b>;';
    expect(untranslated('../src/sample.tsx', sample)).toEqual([
      'sample.tsx:1 "Hello"',
      'sample.tsx:1 "World"',
    ]);
  });

  it('notices literals written as expressions in the markup', () => {
    const sample = [
      'export const A = () => (',
      "  <b title={'Hint'} className={ok ? 'on' : 'off'}>",
      "    {'Hello'}",
      '    {`Plain`}',
      "    {ok ? 'Yes' : t('no')}",
      "    {name || 'Nobody'}",
      '    {`Hi ${name}`}',
      "    {t('key')}",
      "    {status === 'done' && <i>{t('done')}</i>}",
      "    <i aria-label={`Close ${t('x')}`} />",
      '  </b>',
      ');',
    ].join('\n');
    expect(untranslated('../src/sample.tsx', sample)).toEqual([
      'sample.tsx:2 "Hint"',
      'sample.tsx:3 "Hello"',
      'sample.tsx:4 "Plain"',
      'sample.tsx:5 "Yes"',
      'sample.tsx:6 "Nobody"',
      'sample.tsx:7 "Hi"',
      'sample.tsx:10 "Close"',
    ]);
  });

  it('has no text written into the markup instead of a translation key', () => {
    const found = Object.entries(SOURCES).flatMap(([file, source]) => untranslated(file, source));
    expect(found).toEqual([]);
  });

  it('translates every Russian string that is not a name or a code', () => {
    // Reviewed: names (the founder's two brains are Claude models), a path example, a git
    // command an agent says, and "Pull request", which Russian developers say in English.
    const allowed = new Set([
      'app.title',
      'hud.runner.sdk',
      'tasks.pr',
      'settings.repoPlaceholder',
      'say.dev.commit',
      'readiness.github.title',
      'persona.brains.haiku.title',
      'persona.brains.sonnet.title',
    ]);
    expect(sameAsEnglish(en, ru).filter((key) => !allowed.has(key))).toEqual([]);
  });
});
