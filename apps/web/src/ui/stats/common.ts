import { useTranslation } from 'react-i18next';
import type { Role } from '@agent-tycoon/shared';

/**
 * The colour of each kind of number on the statistics screen, the same on every tab and in its
 * icon, so tasks, money and tokens read apart at a glance. The `--viz-*` steps are checked for
 * colour-blind separation and contrast in both themes (tokens.css).
 */
export const VIZ = {
  tasks: 'var(--viz-1)',
  runs: 'var(--viz-1)',
  tokens: 'var(--viz-2)',
  bugs: 'var(--viz-2)',
  money: 'var(--viz-3)',
  score: 'var(--viz-4)',
  ok: 'var(--ok)',
  warn: 'var(--warn)',
  bad: 'var(--danger)',
  quiet: 'var(--faint)',
} as const;

/** The four kinds of tokens, in a fixed order and colour wherever they appear. */
export const TOKEN_KINDS = [
  { id: 'input', key: 'inputTokens', color: 'var(--viz-1)' },
  { id: 'output', key: 'outputTokens', color: 'var(--viz-2)' },
  { id: 'cacheRead', key: 'cacheReadTokens', color: 'var(--viz-3)' },
  { id: 'cacheWrite', key: 'cacheWriteTokens', color: 'var(--viz-4)' },
] as const;

/** A role's own colour, the one its name has everywhere in the office. */
export const roleColor = (role: Role) => `var(--${role})`;

/** The interface's language, for numbers and dates. */
export function useLang(): string {
  return useTranslation().i18n.language;
}

/** A calendar day (`YYYY-MM-DD`, UTC) as the language writes it: «11 окт.», «11 Oct». */
export function dayLabel(day: string, lang: string, long = false): string {
  const at = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(at.getTime())) return day;
  return new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'ru-RU', {
    day: 'numeric',
    month: long ? 'long' : 'short',
    ...(long ? { weekday: 'short' as const } : {}),
    timeZone: 'UTC',
  }).format(at);
}
