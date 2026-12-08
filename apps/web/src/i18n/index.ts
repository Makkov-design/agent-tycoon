import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import type { FounderPersona, Line, Task, World } from '@agent-tycoon/shared';
import { ru } from './ru';
import { en } from './en';

export const LOCALES = ['ru', 'en'] as const;
export type Locale = (typeof LOCALES)[number];

const STORAGE_KEY = 'agent-tycoon.locale';

function initialLocale(): Locale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'ru' || saved === 'en') return saved;
  } catch {
    /* storage may be unavailable */
  }
  return 'ru';
}

export const i18n = i18next.createInstance();

void i18n.use(initReactI18next).init({
  resources: { ru: { translation: ru }, en: { translation: en } },
  lng: initialLocale(),
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});
document.documentElement.lang = i18n.language;

export function setLocale(locale: Locale): void {
  void i18n.changeLanguage(locale);
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    /* ignore */
  }
  document.documentElement.lang = locale;
}

const AGENT_LOG_EXACT: Record<string, string> = {
  planning: 'planning',
  start: 'start',
  rework: 'rework',
  committed: 'committed',
  'no changes': 'noChanges',
  'no new changes': 'noNewChanges',
  'no changes were made': 'noChangesMade',
  review: 'review',
  'empty plan': 'emptyPlan',
  failed: 'failed',
  'fallback: one subtask': 'fallback',
  'accepted without review: no QA on the team': 'noQa',
  'accepted without review after repeated failures': 'reviewGaveUp',
  'stopped with the app; goes on in the same conversation next time': 'stopped',
  'run lost: the app stopped while the agent worked; it goes on in the same conversation': 'runLostResume',
  'run lost: the app stopped while the agent worked; the next run starts afresh': 'runLostFresh',
  'accepted as is by the owner': 'acceptedAsIs',
};

const AGENT_LOG_PREFIX: [string, string][] = [
  ['approved: ', 'approved'],
  ['rework: ', 'reworkNotes'],
  ['accepted as is by the owner: ', 'acceptedAsIsNote'],
  ['owner: ', 'owner'],
  ['pushed ', 'pushed'],
  ['PR: ', 'pr'],
  ['finalize failed: ', 'finalizeFailed'],
  ['commit failed: ', 'commitFailed'],
  ['review failed: ', 'reviewFailed'],
  ['paused: ', 'paused'],
];

/** The server logs what agents do in English; the fixed phrases are shown in the chosen language. */
export function tAgentLog(text: string): string {
  const exact = AGENT_LOG_EXACT[text];
  if (exact) return i18n.t(`agentLog.${exact}`);
  const gaveUp = /^gave up after (\d+) failed attempts$/.exec(text);
  if (gaveUp) return i18n.t('agentLog.gaveUp', { count: Number(gaveUp[1]) });
  const lost = /^gave up after (\d+) lost runs$/.exec(text);
  if (lost) return i18n.t('agentLog.gaveUpLost', { count: Number(lost[1]) });
  for (const [prefix, key] of AGENT_LOG_PREFIX) {
    if (text.startsWith(prefix)) return i18n.t(`agentLog.${key}`, { rest: text.slice(prefix.length) });
  }
  return text;
}

type Params = Record<string, string | number>;

/**
 * The simulation reports found bugs as `bugs`; i18next picks plural forms by
 * `count`, so a bug number doubles as the count when none is given.
 */
function withCount(params: Params | undefined): Params {
  if (!params) return {};
  if (params.count === undefined && typeof params.bugs === 'number') return { ...params, count: params.bugs };
  return params;
}

/** Translates a localisable line produced by the simulation. */
export function tLine(line: Line): string {
  return i18n.t(line.key, withCount(line.params));
}

/**
 * A line as the founder says it (milestone 26): the wording of its manner when the manner has
 * one for this key (`founder_manner.<manner>.<key>`), else the wording of its address
 * (`founder_address.<address>.<key>`), else the plain line.
 */
export function tFounderLine(line: Line, persona: FounderPersona): string {
  return i18n.t(
    [
      `founder_manner.${persona.manner}.${line.key}`,
      `founder_address.${persona.address}.${line.key}`,
      line.key,
    ],
    withCount(line.params),
  );
}

/** A refused command as text: codes the client does not know get a generic message, never raw server text. */
export function tError(code: string): string {
  // `nsSeparator: false`: a ':' in unknown text must not be read as a namespace.
  return i18n.exists(`error.${code}`, { nsSeparator: false })
    ? i18n.t(`error.${code}`, { nsSeparator: false })
    : i18n.t('error.unknown');
}

export function taskTitle(task: Task): string {
  return task.titleKey ? i18n.t(task.titleKey, task.titleParams ?? {}) : task.title;
}

/** The number a task goes by (`t12` is 12): what the assistant's «задача 12» refers to. */
export function taskNumber(task: Task): number {
  return Number(task.id.replace(/^\D+/, '')) || 0;
}

export function projectName(project: World['project']): string {
  return project.nameKey ? i18n.t(project.nameKey) : project.name;
}

/** Translates a logged event, resolving agent and task ids to names. */
export function tEvent(
  world: World,
  event: { key: string; params?: Params; agentId?: string; taskId?: string },
): string {
  const agent = event.agentId ? world.agents.find((a) => a.id === event.agentId) : undefined;
  const task = event.taskId ? world.tasks.find((t) => t.id === event.taskId) : undefined;
  const params = withCount(event.params);
  // A task or person that is gone (cancelled, fired) is still named by the event's own params.
  return i18n.t(event.key, {
    ...params,
    agent: agent?.name ?? params.agent ?? '?',
    task: task ? taskTitle(task) : (params.task ?? '…'),
  });
}
