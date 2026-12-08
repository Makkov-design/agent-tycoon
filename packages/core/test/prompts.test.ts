import { describe, expect, it } from 'vitest';
import { CHECK_ONLY, checkOnlyReport } from '../src/prompts';

describe('checkOnlyReport', () => {
  it('returns the report without its check-only line', () => {
    expect(checkOnlyReport(`Checked the page: no defects.\n\n${CHECK_ONLY}\n`)).toBe(
      'Checked the page: no defects.',
    );
  });

  it('accepts the line in code or bold, in any case', () => {
    expect(checkOnlyReport('All good.\n`Agent Tycoon: check only`')).toBe('All good.');
    expect(checkOnlyReport('All good.\n**agent tycoon: CHECK ONLY**')).toBe('All good.');
  });

  it('is null without the line as the last one, or with nothing else to report', () => {
    expect(checkOnlyReport('Found two defects in index.html.')).toBeNull();
    expect(checkOnlyReport(`${CHECK_ONLY}\nBut index.html has a typo.`)).toBeNull();
    expect(checkOnlyReport(CHECK_ONLY)).toBeNull();
  });
});
