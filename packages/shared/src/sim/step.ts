import { Rng } from '../rng';
import {
  BALANCE,
  ROLE_DESIGN_SHARE,
  ROLE_FALLBACK,
  ROLE_SKILL,
  SELF_REVIEWED_KINDS,
  xpForLevel,
} from '../balance';
import { GAME_MINUTES_PER_REAL_SECOND, MINUTES_PER_WEEK } from '../time';
import type { Agent, Effect, GameEvent, Line, ProjectPhase, Role, Task, World } from '../types';
import { growOffice, pushEvent, startGeneratedProject } from './world';

export interface StepResult {
  events: GameEvent[];
  effects: Effect[];
}

const FILES = [
  'src/api/routes.ts',
  'src/app.tsx',
  'src/db/schema.sql',
  'src/auth/session.ts',
  'src/ui/Button.tsx',
  'src/store.ts',
  'README.md',
  'package.json',
  'tests/e2e.spec.ts',
  'src/utils/date.ts',
];

/** Lines an agent may say while working, per role. Keys live in the web app's locales. */
const ROLE_LINES: Record<Role, string[]> = {
  pm: ['say.pm.split', 'say.pm.priorities', 'say.pm.estimate', 'say.pm.sync'],
  architect: ['say.arch.diagram', 'say.arch.modules', 'say.arch.api', 'say.arch.reading'],
  developer: ['say.dev.reading', 'say.dev.writing', 'say.dev.tests', 'say.dev.refactor', 'say.dev.commit'],
  qa: ['say.qa.cases', 'say.qa.running', 'say.qa.bug', 'say.qa.edge'],
  designer: ['say.design.palette', 'say.design.mockup', 'say.design.icons', 'say.design.flow'],
};

const THINKING_LINES = ['say.think.hmm', 'say.think.idea', 'say.think.docs'];

function line(rng: Rng, key: string): Line {
  return { key, params: { file: rng.pick(FILES) } };
}

function workRate(agent: Agent, task: Task): number {
  const skill = agent.skills[ROLE_SKILL[task.role]];
  const moodFactor = 0.75 + agent.mood / 400;
  return BALANCE.baseWorkRate * (1 + skill * BALANCE.skillWorkBonus) * moodFactor;
}

function findTask(world: World, id: string | null): Task | undefined {
  return id ? world.tasks.find((t) => t.id === id) : undefined;
}

export function grantXp(world: World, agent: Agent, amount: number, res: StepResult): void {
  agent.xp += Math.round(amount);
  while (agent.xp >= xpForLevel(agent.level)) {
    agent.xp -= xpForLevel(agent.level);
    agent.level += 1;
    const main = ROLE_SKILL[agent.role];
    agent.skills[main] = Math.min(BALANCE.maxSkill, agent.skills[main] + 1);
    agent.mood = Math.min(100, agent.mood + 10);
    pushEvent(
      world,
      { kind: 'level_up', agentId: agent.id, key: 'ev.level_up', params: { level: agent.level } },
      res.events,
    );
    res.effects.push({ kind: 'level_up', agentId: agent.id });
  }
}

function sendForCoffee(world: World, rng: Rng, agent: Agent, res: StepResult): void {
  agent.activity = 'coffee';
  agent.activityUntil = world.clock.minutes + rng.int(BALANCE.coffeeMinutes[0], BALANCE.coffeeMinutes[1]);
  agent.say = { key: 'say.coffee' };
  pushEvent(world, { kind: 'coffee_break', agentId: agent.id, key: 'ev.coffee_break' }, res.events);
}

/** Resume whatever the agent was doing before a break. */
function resume(agent: Agent, world: World): void {
  const task = findTask(world, agent.taskId);
  if (!task) {
    agent.activity = 'idle';
    agent.taskId = null;
    return;
  }
  agent.activity = task.status === 'review' ? 'reviewing' : 'working';
}

function produce(world: World, rng: Rng, agent: Agent, task: Task, res: StepResult): void {
  if (!rng.chance(BALANCE.pointChancePerMinute)) return;
  const skill = agent.skills[ROLE_SKILL[task.role]];
  const bugChance = BALANCE.bugChanceBase / (1 + skill * 0.35);
  const points: { design?: number; tech?: number; bugs?: number } = {};
  if (rng.chance(bugChance)) {
    points.bugs = 1;
    task.points.bugs += 1;
    world.project.points.bugs += 1;
  } else if (rng.chance(ROLE_DESIGN_SHARE[agent.role])) {
    points.design = 1;
    task.points.design += 1;
    world.project.points.design += 1;
  } else {
    points.tech = 1;
    task.points.tech += 1;
    world.project.points.tech += 1;
  }
  res.effects.push({ kind: 'points', agentId: agent.id, points });
}

function finishWork(world: World, agent: Agent, task: Task, res: StepResult): void {
  agent.taskId = null;
  agent.activity = 'idle';
  agent.say = { key: 'say.done' };
  agent.tasksDone += 1;
  agent.mood = Math.min(100, agent.mood + 4);
  grantXp(world, agent, Math.round(task.effort * BALANCE.xpPerEffort), res);
  if (SELF_REVIEWED_KINDS.includes(task.kind)) {
    completeTask(world, task, res);
    return;
  }
  task.status = 'review';
  task.reviewProgress = 0;
  pushEvent(
    world,
    { kind: 'task_submitted', agentId: agent.id, taskId: task.id, key: 'ev.task_submitted' },
    res.events,
  );
}

export function completeTask(world: World, task: Task, res: StepResult): void {
  task.status = 'done';
  task.completedAt = world.clock.minutes;
  task.reviewerId = null;
  world.stats.tasksDone += 1;
  pushEvent(world, { kind: 'task_done', taskId: task.id, key: 'ev.task_done' }, res.events);
}

function finishReview(world: World, rng: Rng, reviewer: Agent, task: Task, res: StepResult): void {
  reviewer.taskId = null;
  reviewer.activity = 'idle';
  reviewer.tasksDone += 1;
  grantXp(world, reviewer, Math.round(task.effort * BALANCE.xpPerEffort * BALANCE.reviewerXpShare), res);
  const bugs = task.points.bugs;
  const rework = bugs > 0 && task.reworks < 2 && rng.chance((BALANCE.reworkChanceBase * bugs) / (bugs + 2));
  if (rework) {
    task.status = 'backlog';
    task.reworks += 1;
    world.stats.reworks += 1;
    world.stats.bugsCaught += bugs;
    task.progress = Math.round(task.effort * BALANCE.reworkProgressKept);
    task.reviewerId = null;
    // The reviewer catches the bugs: they are removed from the project total.
    world.project.points.bugs = Math.max(0, world.project.points.bugs - bugs);
    task.points.bugs = 0;
    reviewer.say = { key: 'say.qa.found', params: { bugs } };
    const author = world.agents.find((a) => a.id === task.assigneeId);
    if (author) author.mood = Math.max(0, author.mood - 6);
    pushEvent(
      world,
      { kind: 'task_rework', agentId: reviewer.id, taskId: task.id, key: 'ev.task_rework', params: { bugs } },
      res.events,
    );
    return;
  }
  reviewer.say = { key: 'say.qa.approved' };
  completeTask(world, task, res);
}

function tickAgent(world: World, rng: Rng, agent: Agent, res: StepResult): void {
  const now = world.clock.minutes;
  switch (agent.activity) {
    case 'coffee':
    case 'meeting':
      if (now >= agent.activityUntil) resume(agent, world);
      return;
    case 'idle':
      // Office life between tasks; nothing here slows the work down.
      if (rng.chance(BALANCE.idleCoffeeChancePerMinute)) sendForCoffee(world, rng, agent, res);
      else if (rng.chance(BALANCE.idleWanderChancePerMinute)) {
        agent.activity = 'meeting';
        agent.activityUntil = now + rng.int(10, 20);
        agent.say = { key: 'say.idle.board' };
      }
      return;
    case 'thinking':
      if (now >= agent.activityUntil) resume(agent, world);
      return;
    case 'waiting':
      // Held by the orchestrator until the owner answers; only a vanished task frees the agent.
      if (!findTask(world, agent.taskId)) {
        agent.activity = 'idle';
        agent.taskId = null;
      }
      return;
    case 'working':
    case 'reviewing': {
      const task = findTask(world, agent.taskId);
      if (!task) {
        agent.activity = 'idle';
        agent.taskId = null;
        return;
      }
      if (rng.chance(BALANCE.thinkingChancePerMinute)) {
        agent.activity = 'thinking';
        agent.activityUntil = now + rng.int(BALANCE.thinkingMinutes[0], BALANCE.thinkingMinutes[1]);
        agent.say = { key: rng.pick(THINKING_LINES) };
        return;
      }
      // Real tasks are driven by the orchestrator: it sets progress, points and speech
      // from what the agent actually does, so the simulation only keeps the body alive.
      if (task.source === 'user' && world.settings.mode === 'real') return;
      if (now >= agent.nextLineAt) {
        const lines = agent.activity === 'reviewing' ? ROLE_LINES.qa : ROLE_LINES[agent.role];
        agent.say = line(rng, rng.pick(lines));
        agent.nextLineAt = now + rng.int(BALANCE.lineEveryMinutes[0], BALANCE.lineEveryMinutes[1]);
      }
      const rate = workRate(agent, task);
      if (agent.activity === 'reviewing') {
        task.reviewProgress += rate;
        if (task.reviewProgress >= task.effort * BALANCE.reviewEffortShare)
          finishReview(world, rng, agent, task, res);
        return;
      }
      task.progress = Math.min(task.effort, task.progress + rate);
      produce(world, rng, agent, task, res);
      if (task.progress >= task.effort) finishWork(world, agent, task, res);
      return;
    }
    default: {
      // A save from a newer or broken build: recover instead of freezing the agent.
      const unknown: never = agent.activity;
      void unknown;
      // Hand its work back the way firing does, so neither the agent nor the task stays stuck.
      for (const t of world.tasks) {
        if (t.assigneeId === agent.id && t.status === 'in_progress') {
          t.status = 'backlog';
          t.assigneeId = null;
        }
        if (t.reviewerId === agent.id) t.reviewerId = null;
      }
      agent.taskId = null;
      agent.activity = 'idle';
      return;
    }
  }
}

/** Who may take work of `role` now: the demo's assignment and the real orchestrator's share it. */
export function candidatesFor(world: World, role: Role): Agent[] {
  const idle = world.agents.filter((a) => a.activity === 'idle' && a.taskId === null);
  const own = idle.filter((a) => a.role === role);
  if (own.length > 0) return own;
  // Only borrow another role when nobody with the right role exists in the team at all.
  if (world.agents.some((a) => a.role === role)) return [];
  const fallback = idle.filter((a) => ROLE_FALLBACK[role].includes(a.role));
  if (fallback.length > 0) return fallback;
  if (world.agents.some((a) => ROLE_FALLBACK[role].includes(a.role))) return [];
  // Neither the role nor its fallback is on the team: anyone may pick it up, otherwise the
  // project would softlock (e.g. after firing both the PM and the architect).
  return idle;
}

export function bestSkilled(agents: Agent[], role: Role): Agent | undefined {
  const skill = ROLE_SKILL[role];
  return [...agents].sort((a, b) => b.skills[skill] - a.skills[skill])[0];
}

/** The PM's brain for now: greedy assignment of backlog and review queues. */
function assign(world: World, res: StepResult): void {
  const pm = world.agents.find((a) => a.role === 'pm');
  const real = world.settings.mode === 'real';
  const backlog = world.tasks
    .filter(
      (t) =>
        t.status === 'backlog' &&
        t.projectId === world.project.id &&
        // In real mode user tasks are assigned by the orchestrator, never by the simulation.
        !(real && t.source === 'user') &&
        isUnblocked(world, t),
    )
    .sort((a, b) => a.createdAt - b.createdAt);
  for (const task of backlog) {
    const agent = bestSkilled(candidatesFor(world, task.role), task.role);
    if (!agent) continue;
    task.status = 'in_progress';
    task.assigneeId = agent.id;
    agent.taskId = task.id;
    agent.activity = 'working';
    agent.nextLineAt = world.clock.minutes + 3;
    agent.say = { key: 'say.start' };
    if (pm && pm !== agent) pm.say = { key: 'say.pm.assign', params: { name: agent.name } };
    pushEvent(
      world,
      { kind: 'task_assigned', agentId: agent.id, taskId: task.id, key: 'ev.task_assigned' },
      res.events,
    );
  }
  const reviews = world.tasks.filter(
    (t) => t.status === 'review' && t.reviewerId === null && !(real && t.source === 'user'),
  );
  const hasQa = world.agents.some((a) => a.role === 'qa');
  for (const task of reviews) {
    if (!hasQa) {
      completeTask(world, task, res);
      continue;
    }
    const reviewer = bestSkilled(
      world.agents.filter((a) => a.role === 'qa' && a.activity === 'idle' && a.taskId === null),
      'qa',
    );
    if (!reviewer) continue;
    task.reviewerId = reviewer.id;
    reviewer.taskId = task.id;
    reviewer.activity = 'reviewing';
    reviewer.nextLineAt = world.clock.minutes + 2;
    reviewer.say = { key: 'say.qa.start' };
    pushEvent(
      world,
      { kind: 'review_started', agentId: reviewer.id, taskId: task.id, key: 'ev.review_started' },
      res.events,
    );
  }
}

/** Generated projects follow a simple pipeline: plan before building, build before testing. */
function isUnblocked(world: World, task: Task): boolean {
  if (task.source !== 'generated') return true;
  const siblings = world.tasks.filter((t) => t.projectId === task.projectId && t.source === 'generated');
  const pending = (kinds: Task['kind'][]) =>
    siblings.some((t) => kinds.includes(t.kind) && t.status !== 'done');
  switch (task.kind) {
    case 'planning':
      return true;
    case 'architecture':
    case 'design':
      return !pending(['planning']);
    case 'feature':
    case 'bugfix':
      return !pending(['planning', 'architecture']);
    case 'testing':
      return !pending(['planning', 'architecture', 'feature', 'design']);
  }
}

function currentPhase(world: World): ProjectPhase {
  const tasks = world.tasks.filter((t) => t.projectId === world.project.id);
  const open = tasks.filter((t) => t.status !== 'done');
  // A repository project with nothing done yet is just waiting for work.
  if (tasks.length === 0) return world.project.phase === 'release' ? 'release' : 'planning';
  // A repository project with everything done waits for the next task; only the demo ships,
  // and a project an earlier version shipped stays shipped so the next task starts a new one.
  if (open.length === 0) return world.settings.mode === 'real' && !isReleased(world) ? 'planning' : 'release';
  if (open.some((t) => t.kind === 'planning' || t.kind === 'architecture')) return 'planning';
  if (open.some((t) => t.status !== 'review' && t.kind !== 'testing')) return 'development';
  return 'review';
}

/**
 * The release review, from what the project actually produced: four reviewers, each scoring
 * one side of it (quality: points against bugs; scope: how much was done; balance: design
 * against tech; overall: the three together). No luck and no audience.
 */
export function reviewScores(world: World): number[] {
  const { design, tech, bugs } = world.project.points;
  const total = design + tech;
  const balance = total === 0 ? 0 : 1 - Math.abs(design - tech) / total;
  const quality = total / (total + bugs * 4 + 1);
  const volume = Math.min(1, total / 90);
  const overall = 0.5 * quality + 0.3 * volume + 0.2 * balance;
  return [quality, volume, balance, overall].map((share) =>
    Math.max(1, Math.min(10, Math.round(1 + 9 * share))),
  );
}

function release(world: World, res: StepResult): void {
  const reviews = reviewScores(world);
  const score = reviews.reduce((a, b) => a + b, 0) / reviews.length;
  world.company.releases.push({
    projectId: world.project.id,
    name: world.project.name,
    ...(world.project.nameKey ? { nameKey: world.project.nameKey } : {}),
    reviews,
    score,
    releasedAt: world.clock.minutes,
  });
  world.company.releaseCount += 1;
  if (world.company.releases.length > BALANCE.maxReleases)
    world.company.releases.splice(0, world.company.releases.length - BALANCE.maxReleases);
  pushEvent(
    world,
    {
      kind: 'project_released',
      key: 'ev.project_released',
      params: { score: score.toFixed(1), project: world.project.nameKey ?? world.project.name },
    },
    res.events,
  );
  res.effects.push({ kind: 'release', projectId: world.project.id });
  for (const agent of world.agents) {
    agent.mood = Math.min(100, agent.mood + Math.round(score));
    if (agent.activity === 'idle') agent.say = { key: 'say.release' };
  }
}

/** Whether the current project has already shipped. */
export function isReleased(world: World): boolean {
  return world.company.releases.at(-1)?.projectId === world.project.id;
}

function updateProject(world: World, rng: Rng, res: StepResult): void {
  const phase = currentPhase(world);
  if (phase !== world.project.phase) {
    world.project.phase = phase;
    pushEvent(world, { kind: 'phase_changed', key: 'ev.phase_changed', params: { phase } }, res.events);
    // A project ships once. A repository project never "ships" in the game: its work leaves as
    // branches and pull requests, and a finished task is not a release to score on a game scale.
    if (phase === 'release' && !isReleased(world) && world.settings.mode !== 'real') {
      release(world, res);
      if (world.settings.autoProjects) startGeneratedProject(world, rng, res.events);
    }
  }
}

/** The week closes with a stats snapshot. */
function closeWeek(world: World): void {
  if (world.clock.minutes % MINUTES_PER_WEEK !== 0) return;
  world.stats.weekly.push({
    at: world.clock.minutes,
    tasksDone: world.stats.tasksDone,
    bugs: world.stats.bugsCaught,
    costUsd: Math.round(world.stats.costUsd * 100) / 100,
  });
  if (world.stats.weekly.length > BALANCE.maxWeeklyStats) world.stats.weekly.shift();
}

function trim(world: World): void {
  if (world.log.length > BALANCE.maxLog) world.log.splice(0, world.log.length - BALANCE.maxLog);
  if (world.agentLog.length > BALANCE.maxAgentLog)
    world.agentLog.splice(0, world.agentLog.length - BALANCE.maxAgentLog);
  const done = world.tasks.filter((t) => t.status === 'done');
  if (done.length > BALANCE.maxDoneTasks) {
    // Oldest first, a task together with its subtasks; a finished subtask of a task still
    // open stays, since it is part of what that task will deliver.
    const open = new Set(world.tasks.filter((t) => t.status !== 'done').map((t) => t.id));
    const excess = done.length - BALANCE.maxDoneTasks;
    const drop = new Set<string>();
    for (const task of done) {
      if (drop.size >= excess) break;
      if (task.parentId !== null && open.has(task.parentId)) continue;
      drop.add(task.id);
      for (const child of world.tasks) if (child.parentId === task.id) drop.add(child.id);
    }
    world.tasks = world.tasks.filter((t) => !drop.has(t.id));
  }
}

/** Advances the world by exactly one game minute. Mutates `world`. */
export function stepMinute(world: World, res: StepResult = { events: [], effects: [] }): StepResult {
  const rng = new Rng(world.rngState);
  world.clock.minutes += 1;
  assign(world, res);
  for (const agent of world.agents) tickAgent(world, rng, agent, res);
  updateProject(world, rng, res);
  closeWeek(world);
  growOffice(world, res);
  trim(world);
  world.rngState = rng.state;
  return res;
}

/**
 * Advances the world by `realMs` of wall-clock time, honouring pause and speed. A repository's
 * office always runs at ×1, whatever speed a demo or an imported save left in the clock.
 * `carry` keeps the fractional minute between calls so the clock never drifts.
 */
export class Simulator {
  private carry = 0;

  constructor(public world: World) {}

  advance(realMs: number): StepResult {
    const res: StepResult = { events: [], effects: [] };
    // One bad timestamp (NaN, a clock going backwards) must not poison `carry` for good.
    if (this.world.clock.paused || !Number.isFinite(realMs) || realMs <= 0) return res;
    const speed = this.world.settings.mode === 'real' ? 1 : this.world.clock.speed;
    this.carry += (realMs / 1000) * GAME_MINUTES_PER_REAL_SECOND * speed;
    // Guard against huge catch-ups after the tab was asleep.
    const minutes = Math.min(Math.floor(this.carry), 600);
    this.carry -= Math.floor(this.carry);
    for (let i = 0; i < minutes; i++) stepMinute(this.world, res);
    return res;
  }
}
