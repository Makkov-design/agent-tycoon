import { Rng } from '../rng';
import { START_MINUTE } from '../time';
import { BALANCE, ROLE_SKILL, KIND_ROLE, officeLevelFor } from '../balance';
import type {
  Agent,
  AgentLogEntry,
  AgentRecord,
  AgentLook,
  Effect,
  GameEvent,
  Project,
  Role,
  Skills,
  Stats,
  Task,
  TaskAttempts,
  TaskKind,
  TaskSource,
  World,
  WorldSettings,
} from '../types';
import {
  DEFAULT_AGENT_SETTINGS,
  DEFAULT_FOUNDER_PERSONA,
  DEFAULT_WORKSPACE_ID,
  WORLD_VERSION,
} from '../types';
import { startingOutfit } from '../wardrobe';
import { emptyUsage } from './usage';

export const ROLE_COLORS: Record<Role, string> = {
  pm: '#8e6bd8',
  architect: '#2fa39a',
  developer: '#3d7fd9',
  qa: '#e08a2c',
  designer: '#d9568f',
};

const SKIN = ['#f3d2b3', '#e8b98f', '#c98e62', '#a46a43', '#7a4b2e', '#f6dcc4'];
const HAIR = ['#2b1d14', '#5a3a22', '#a0662b', '#d8b25a', '#1c1c24', '#b8432f', '#8f8f99', '#3b2a4d'];
const PANTS = ['#2f3542', '#3b4a63', '#4a3b2f', '#222831', '#5b6170'];

/** Names of computing pioneers, used for the starting team. */
const FOUNDERS: { name: string; role: Role }[] = [
  { name: 'Ada', role: 'pm' },
  { name: 'Alan', role: 'architect' },
  { name: 'Linus', role: 'developer' },
  { name: 'Grace', role: 'developer' },
  { name: 'Margaret', role: 'qa' },
  { name: 'Susan', role: 'designer' },
];

export function makeLook(rng: Rng, role: Role): AgentLook {
  return {
    skin: rng.pick(SKIN),
    hair: rng.pick(HAIR),
    hairStyle: rng.int(0, 3),
    shirt: ROLE_COLORS[role],
    pants: rng.pick(PANTS),
    glasses: rng.chance(0.35),
  };
}

export function makeSkills(rng: Rng, role: Role, level = 1): Skills {
  const skills: Skills = { planning: 1, architecture: 1, coding: 1, testing: 1, design: 1 };
  for (const key of Object.keys(skills) as (keyof Skills)[]) skills[key] = rng.int(1, 2);
  skills[ROLE_SKILL[role]] = Math.min(BALANCE.maxSkill, rng.int(3, 4) + level - 1);
  return skills;
}

/** Names for new hires, more computing pioneers. */
export const HIRE_NAMES = [
  'Barbara',
  'Dennis',
  'Ken',
  'Edsger',
  'Donald',
  'Radia',
  'Frances',
  'Bjarne',
  'Anders',
  'Guido',
  'Yukihiro',
  'Katherine',
  'Hedy',
  'Tim',
  'Vint',
  'Brendan',
  'Leslie',
  'Jean',
  'Niklaus',
  'Sophie',
  'Mary',
  'Evelyn',
  'Jerry',
  'Carol',
];

/** A name for a new hire: a free one from the list, else a numbered one. */
export function freeName(world: World, rng: Rng): string {
  const used = new Set(world.agents.map((a) => a.name));
  const free = HIRE_NAMES.filter((n) => !used.has(n));
  if (free.length > 0) return rng.pick(free);
  // Every name is taken: a numbered one, counting up until it is free too.
  const base = rng.pick(HIRE_NAMES);
  let n = rng.int(2, 9);
  while (used.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

export function emptyStats(): Stats {
  return {
    tasksDone: 0,
    reworks: 0,
    bugsCaught: 0,
    costUsd: 0,
    hired: 0,
    weekly: [],
    usage: emptyUsage(),
    founder: emptyUsage(),
    daily: [],
  };
}

export function makeAgent(world: World, rng: Rng, name: string, role: Role): Agent {
  return {
    id: `a${world.nextId++}`,
    name,
    role,
    level: 1,
    xp: 0,
    skills: makeSkills(rng, role),
    mood: 70,
    activity: 'idle',
    activityUntil: 0,
    deskIndex: world.agents.length,
    taskId: null,
    say: null,
    nextLineAt: 0,
    tasksDone: 0,
    usage: emptyUsage(),
    look: makeLook(rng, role),
    profile: { model: null, effort: null, notes: '' },
    knowledge: [],
    record: emptyRecord(),
  };
}

export function emptyRecord(): AgentRecord {
  return {
    accepted: 0,
    firstTime: 0,
    reworks: 0,
    failures: 0,
    reviews: 0,
    reworkNotes: [],
    checksGreen: 0,
    checksRed: 0,
  };
}

/** Product ideas used for generated demo projects. */
export const PROJECT_IDEAS = [
  'messenger',
  'shop',
  'tracker',
  'platformer',
  'weather',
  'crm',
  'music',
  'fitness',
] as const;

interface TaskTemplate {
  kind: TaskKind;
  key: string;
  effort: [number, number];
}

const PROJECT_TASKS: TaskTemplate[] = [
  { kind: 'planning', key: 'plan', effort: [50, 80] },
  { kind: 'architecture', key: 'arch', effort: [70, 110] },
  { kind: 'design', key: 'mockups', effort: [80, 120] },
  { kind: 'feature', key: 'backend', effort: [110, 160] },
  { kind: 'feature', key: 'frontend', effort: [110, 160] },
  { kind: 'design', key: 'polish', effort: [60, 90] },
  { kind: 'feature', key: 'integration', effort: [80, 120] },
  { kind: 'testing', key: 'e2e', effort: [60, 100] },
];

export function addTask(
  world: World,
  input: {
    title: string;
    titleKey?: string;
    titleParams?: Record<string, string | number>;
    description?: string;
    kind: TaskKind;
    role?: Role;
    effort: number;
    source?: TaskSource;
    parentId?: string | null;
  },
): Task {
  const task: Task = {
    id: `t${world.nextId++}`,
    projectId: world.project.id,
    title: input.title,
    ...(input.titleKey ? { titleKey: input.titleKey } : {}),
    ...(input.titleParams ? { titleParams: input.titleParams } : {}),
    description: input.description ?? '',
    kind: input.kind,
    role: input.role ?? KIND_ROLE[input.kind],
    status: 'backlog',
    assigneeId: null,
    reviewerId: null,
    progress: 0,
    effort: input.effort,
    reviewProgress: 0,
    points: { design: 0, tech: 0, bugs: 0 },
    reworks: 0,
    createdAt: world.clock.minutes,
    completedAt: null,
    source: input.source ?? 'generated',
    parentId: input.parentId ?? null,
    branch: null,
    summary: null,
    reviewNotes: null,
    costUsd: 0,
    usage: emptyUsage(),
    prUrl: null,
    files: [],
    diff: null,
    ci: null,
    blocked: false,
    waiting: null,
    plan: null,
    planFeedback: null,
    check: null,
    ownerReview: null,
    question: null,
    run: null,
    session: null,
    attempts: emptyAttempts(),
    submitted: null,
    dispute: null,
    base: null,
  };
  world.tasks.push(task);
  return task;
}

/** No runs spent on a task yet (decision 53). */
export function emptyAttempts(): TaskAttempts {
  return { failed: 0, reviewFailed: 0, lost: 0 };
}

export function pushEvent(world: World, event: Omit<GameEvent, 'id' | 'at'>, out?: GameEvent[]): GameEvent {
  const full: GameEvent = { id: world.nextId++, at: world.clock.minutes, ...event };
  world.log.push(full);
  out?.push(full);
  return full;
}

/**
 * The office grows by itself when the team needs more desks or the finished tasks reach the
 * next level's mark (`OFFICE_LEVELS`); it never shrinks and nobody pays for it.
 */
export function growOffice(world: World, res?: { events: GameEvent[]; effects: Effect[] }): void {
  const target = officeLevelFor(world.agents.length, world.stats.tasksDone);
  while (world.company.officeLevel < target) {
    world.company.officeLevel += 1;
    const level = world.company.officeLevel;
    pushEvent(world, { kind: 'office_upgraded', key: 'ev.office_upgraded', params: { level } }, res?.events);
    res?.effects.push({ kind: 'office_upgrade', level });
  }
}

export function pushAgentLog(world: World, entry: Omit<AgentLogEntry, 'id' | 'at'>): AgentLogEntry {
  const full: AgentLogEntry = { id: world.nextId++, at: world.clock.minutes, ...entry };
  world.agentLog.push(full);
  return full;
}

/** Number for the next project: one past the releases shipped so far. */
function nextProjectNumber(world: World): number {
  return world.company.releaseCount + 1;
}

/** Starts a fresh generated project with a standard backlog. */
export function startGeneratedProject(world: World, rng: Rng, out?: GameEvent[]): Project {
  const number = nextProjectNumber(world);
  const idea = rng.pick(PROJECT_IDEAS);
  const project: Project = {
    id: `p${world.nextId++}`,
    number,
    name: `Project ${number}`,
    nameKey: `idea.${idea}`,
    phase: 'planning',
    startedAt: world.clock.minutes,
    points: { design: 0, tech: 0, bugs: 0 },
  };
  world.project = project;
  for (const tpl of PROJECT_TASKS) {
    addTask(world, {
      title: tpl.key,
      titleKey: `gen.${tpl.key}`,
      titleParams: { idea },
      kind: tpl.kind,
      effort: rng.int(tpl.effort[0], tpl.effort[1]),
    });
  }
  pushEvent(world, { kind: 'project_started', key: 'ev.project_started', params: { idea, number } }, out);
  return project;
}

/** In real mode the "project" is the repository the agents work on. */
export function startRepoProject(world: World, out?: GameEvent[]): Project {
  const number = nextProjectNumber(world);
  const project: Project = {
    id: `p${world.nextId++}`,
    number,
    name: world.settings.repoName ?? 'repo',
    phase: 'planning',
    startedAt: world.clock.minutes,
    points: { design: 0, tech: 0, bugs: 0 },
  };
  world.project = project;
  pushEvent(
    world,
    { kind: 'project_started', key: 'ev.repo_project_started', params: { repo: project.name, number } },
    out,
  );
  return project;
}

export interface CreateWorldOptions {
  seed?: number;
  companyName?: string;
  settings?: Partial<WorldSettings>;
  /** Defaults to `DEFAULT_WORKSPACE_ID`, the local single-user workspace. */
  workspaceId?: string;
  /** Defaults to null: a local single user. */
  ownerId?: string | null;
}

export function createWorld(options: CreateWorldOptions = {}): World {
  const seed = (options.seed ?? 20261006) >>> 0;
  const rng = new Rng(seed);
  const world: World = {
    version: WORLD_VERSION,
    workspaceId: options.workspaceId ?? DEFAULT_WORKSPACE_ID,
    ownerId: options.ownerId ?? null,
    seed,
    rngState: 0,
    nextId: 1,
    clock: { minutes: START_MINUTE, speed: 1, paused: false },
    company: {
      name: options.companyName ?? 'Agent Tycoon',
      officeLevel: 1,
      releases: [],
      releaseCount: 0,
    },
    agents: [],
    tasks: [],
    project: {
      id: 'p0',
      number: 0,
      name: '',
      phase: 'planning',
      startedAt: START_MINUTE,
      points: { design: 0, tech: 0, bugs: 0 },
    },
    log: [],
    agentLog: [],
    stats: emptyStats(),
    settings: {
      mode: 'sim',
      autoProjects: true,
      repoPath: null,
      repoName: null,
      runner: null,
      checkDetected: null,
      apiKeySource: null,
      ...options.settings,
      agents: { ...DEFAULT_AGENT_SETTINGS, ...options.settings?.agents },
    },
    agentPause: null,
    budget: { dailyUsd: null, dailyTokens: null },
    agentQuota: null,
    founder: {
      name: null,
      persona: { ...DEFAULT_FOUNDER_PERSONA },
      look: startingOutfit(seed),
      conversation: { messages: [], busy: false },
    },
  };
  if (world.settings.mode === 'real') world.settings.autoProjects = false;
  for (const founder of FOUNDERS) world.agents.push(makeAgent(world, rng, founder.name, founder.role));
  pushEvent(world, {
    kind: 'company_founded',
    key: 'ev.company_founded',
    params: { company: world.company.name },
  });
  if (world.settings.mode === 'real') startRepoProject(world);
  else startGeneratedProject(world, rng);
  world.rngState = rng.state;
  return world;
}
