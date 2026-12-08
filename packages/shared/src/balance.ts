import type { Role, SkillKey, TaskKind } from './types';

/** All tuning knobs of the simulation in one place. */
export const BALANCE = {
  /** Work units an average agent produces per game minute. */
  baseWorkRate: 0.25,
  /** Each skill point adds this share of baseWorkRate. */
  skillWorkBonus: 0.06,
  /** Idle agents now and then go for a coffee (office life, no effect on work). */
  idleCoffeeChancePerMinute: 0.01,
  coffeeMinutes: [18, 35] as const,
  thinkingChancePerMinute: 0.012,
  thinkingMinutes: [8, 25] as const,
  lineEveryMinutes: [25, 60] as const,
  pointChancePerMinute: 0.11,
  bugChanceBase: 0.22,
  reviewEffortShare: 0.35,
  reworkChanceBase: 0.45,
  reworkProgressKept: 0.65,
  xpPerEffort: 0.5,
  reviewerXpShare: 0.4,
  idleWanderChancePerMinute: 0.004,
  maxLog: 200,
  maxDoneTasks: 60,
  maxAgentLog: 400,
  /** The largest team the office takes; a sanity cap, not a game rule (desks are only for the scene). */
  maxAgents: 30,
  /** Longest profile notes, in characters. */
  maxProfileNotes: 2000,
  /** Knowledge notes per agent, and the longest title and text of one. */
  maxKnowledgeNotes: 10,
  maxKnowledgeTitle: 80,
  maxKnowledgeText: 2000,
  maxSkill: 10,
  maxWeeklyStats: 52,
  /** Days kept in the per-day usage ledger. */
  maxDailyUsage: 92,
  /** Release records kept in the world (older ones are dropped; `company.releaseCount` keeps the total). */
  maxReleases: 100,
} as const;

export interface OfficeLevel {
  level: number;
  desks: number;
  /** Tasks the studio must have finished for the office to grow to this level by itself. */
  tasksDone: number;
}

/**
 * The office grows in three steps; each adds a row of desks and better furniture. Nobody buys
 * a level: the office grows when the team needs the desks or the finished tasks reach the mark.
 */
export const OFFICE_LEVELS: readonly OfficeLevel[] = [
  { level: 1, desks: 9, tasksDone: 0 },
  { level: 2, desks: 12, tasksDone: 40 },
  { level: 3, desks: 15, tasksDone: 150 },
];

export function officeLevel(level: number): OfficeLevel {
  return OFFICE_LEVELS[Math.max(0, Math.min(OFFICE_LEVELS.length, level) - 1)]!;
}

/** The level the office should have for a team of `team` people with `tasksDone` finished tasks. */
export function officeLevelFor(team: number, tasksDone: number): number {
  let level = 1;
  for (const office of OFFICE_LEVELS)
    if (tasksDone >= office.tasksDone) level = Math.max(level, office.level);
  const seats = OFFICE_LEVELS.find((office) => office.desks >= team) ?? OFFICE_LEVELS.at(-1)!;
  return Math.max(level, seats.level);
}

/** Which skill drives which role. */
export const ROLE_SKILL: Record<Role, SkillKey> = {
  pm: 'planning',
  architect: 'architecture',
  developer: 'coding',
  qa: 'testing',
  designer: 'design',
};

export const KIND_ROLE: Record<TaskKind, Role> = {
  planning: 'pm',
  architecture: 'architect',
  design: 'designer',
  feature: 'developer',
  bugfix: 'developer',
  testing: 'qa',
};

export const ROLE_KIND: Record<Role, TaskKind> = {
  pm: 'planning',
  architect: 'architecture',
  designer: 'design',
  developer: 'feature',
  qa: 'testing',
};

/** Share of produced points that are "design" (the rest is "tech"), per role. */
export const ROLE_DESIGN_SHARE: Record<Role, number> = {
  pm: 0.6,
  architect: 0.25,
  developer: 0.2,
  qa: 0.3,
  designer: 0.9,
};

/** Task kinds that do not need a QA review. */
export const SELF_REVIEWED_KINDS: readonly TaskKind[] = ['planning', 'testing'];

/** Roles that can pick up a task of the given role when its owner is busy or missing. */
export const ROLE_FALLBACK: Record<Role, readonly Role[]> = {
  pm: ['architect'],
  architect: ['developer'],
  developer: ['architect'],
  qa: ['developer'],
  designer: ['pm'],
};

export function xpForLevel(level: number): number {
  return Math.round(100 * Math.pow(level, 1.5));
}
