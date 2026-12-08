import { describe, expect, it } from 'vitest';
import { resultContentType, resultPage, resultUrl } from '../src';
import type { TaskFile } from '../src';

const file = (path: string, status: TaskFile['status'] = 'added'): TaskFile => ({
  path,
  status,
  additions: 1,
  deletions: 0,
});

describe("a task's result", () => {
  it('opens the index page nearest the top, else the page nearest the top', () => {
    expect(resultPage({ files: [file('README.md'), file('src/app.ts')] })).toBeNull();
    expect(resultPage({ files: [file('docs/a/b.html'), file('site/about.html'), file('style.css')] })).toBe(
      'site/about.html',
    );
    expect(
      resultPage({ files: [file('about.html'), file('site/index.html'), file('site/deep/index.html')] }),
    ).toBe('site/index.html');
    expect(resultPage({ files: [file('index.html', 'deleted'), file('old.htm', 'modified')] })).toBe(
      'old.htm',
    );
  });

  it('escapes every part of the address on its own', () => {
    expect(resultUrl('t12', 'site/index.html')).toBe('/result/t12/site/index.html');
    expect(resultUrl('t12', 'моя страница/#1?.html')).toBe(
      '/result/t12/%D0%BC%D0%BE%D1%8F%20%D1%81%D1%82%D1%80%D0%B0%D0%BD%D0%B8%D1%86%D0%B0/%231%3F.html',
    );
  });

  it('names the type of what a page pulls in, and plain bytes for the rest', () => {
    expect(resultContentType('a/INDEX.HTML')).toBe('text/html; charset=utf-8');
    expect(resultContentType('app.js')).toBe('text/javascript; charset=utf-8');
    expect(resultContentType('logo.svg')).toBe('image/svg+xml');
    expect(resultContentType('Makefile')).toBe('application/octet-stream');
  });
});
