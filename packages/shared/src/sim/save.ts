import { officeLevelFor } from '../balance';
import { Rng } from '../rng';
import type {
  AgentRecord,
  FounderAddress,
  FounderBrain,
  FounderManner,
  GameEvent,
  ProjectPhase,
  Role,
  SessionKept,
  TaskAttempts,
  TaskRunKind,
  TaskRunStatus,
  TaskStatus,
  World,
} from '../types';
import {
  FOUNDER_ADDRESSES,
  FOUNDER_BRAINS,
  FOUNDER_MANNERS,
  MAX_PLAN_STEPS,
  PROJECT_PHASES,
  ROLES,
  TASK_STATUSES,
  WORLD_VERSION,
} from '../types';
import { isOutfit } from '../wardrobe';
import { CommandError } from './commands';
import { WorldVersionError, isWorldLike, migrateWorld } from './migrations';
import { stepMinute } from './step';
import type { StepResult } from './step';
import { usageDay } from './usage';
import { emptyAttempts, emptyRecord, makeSkills, startGeneratedProject } from './world';

/** A deep copy of plain JSON data (`structuredClone` is not in this package's library). */
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** A suggested file name for an exported save, by the day it is made (UTC). */
export function saveFileName(nowMs: number): string {
  return `agent-tycoon-${usageDay(nowMs)}.json`;
}

/**
 * Reads a save file's world: any earlier version comes up to this one through the save
 * migrations. Returns a copy; `raw` is never changed. Refusals: `save_invalid` (not a world,
 * or one no migration can read), `save_too_new` (made by a newer version).
 */
export function readSave(raw: unknown): World {
  if (!isWorldLike(raw)) throw new CommandError('save_invalid');
  const world = clone(raw);
  try {
    migrateWorld(world);
    if (!isPlayable(world)) throw new Error('not playable');
    dryRun(world);
  } catch (err) {
    if (err instanceof WorldVersionError && world.version > WORLD_VERSION)
      throw new CommandError('save_too_new');
    // No migration path, a save that breaks a migration, a part of the world the office
    // cannot work with, or a world that fails in the dry run.
    throw new CommandError('save_invalid');
  }
  return world;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isString = (v: unknown): v is string => typeof v === 'string';
const isId = (v: unknown): boolean => v === null || isString(v);
/** A waiting plan the owner can approve as it is: every step one the office can start. */
function isPlan(plan: unknown): boolean {
  if (!isObject(plan) || !(plan.summary === null || isString(plan.summary)) || !isId(plan.agentId))
    return false;
  const steps = plan.steps;
  if (!Array.isArray(steps) || steps.length === 0 || steps.length > MAX_PLAN_STEPS) return false;
  return steps.every(
    (s: unknown) =>
      isObject(s) &&
      isString(s.title) &&
      s.title.trim() !== '' &&
      isString(s.description) &&
      ROLES.includes(s.role as Role) &&
      s.role !== 'pm' &&
      isNumber(s.effort) &&
      (s.estimateUsd === null || isNumber(s.estimateUsd)),
  );
}

/** A check result the task card can show. */
function isCheck(check: unknown): boolean {
  return (
    isObject(check) &&
    isString(check.command) &&
    (check.state === 'passed' || check.state === 'failed') &&
    (check.exitCode === null || isNumber(check.exitCode)) &&
    isString(check.output) &&
    isNumber(check.at) &&
    isNumber(check.durationMs)
  );
}

/** A question the queue can show and answer. */
const RUN_KINDS: TaskRunKind[] = ['plan', 'implement', 'review'];
const RUN_STATUSES: TaskRunStatus[] = [
  'running',
  'succeeded',
  'failed',
  'paused',
  'asked',
  'cancelled',
  'lost',
];
const SESSION_KEPT: SessionKept[] = ['limit', 'question', 'stop'];
const ATTEMPT_COUNTERS = Object.keys(emptyAttempts()) as (keyof TaskAttempts)[];

/** A run the office can settle or go on from (decision 53); a wrong one would be lost twice. */
function isRun(run: unknown): boolean {
  return (
    isObject(run) &&
    isString(run.id) &&
    RUN_KINDS.includes(run.kind as TaskRunKind) &&
    isString(run.agentId) &&
    RUN_STATUSES.includes(run.status as TaskRunStatus) &&
    isNumber(run.startedAt) &&
    (run.endedAt === null || isNumber(run.endedAt)) &&
    isNumber(run.lastEventAt) &&
    (run.reason === null || isString(run.reason))
  );
}

/** A conversation the office can resume: whose it is, what was booked for it, why it waits. */
function isSession(session: unknown): boolean {
  return (
    isObject(session) &&
    isString(session.id) &&
    isString(session.agentId) &&
    isObject(session.charged) &&
    SESSION_KEPT.includes(session.kept as SessionKept)
  );
}

/** Every counter of the attempts is added to; a missing one would turn into NaN. */
function isAttempts(attempts: unknown): boolean {
  return isObject(attempts) && ATTEMPT_COUNTERS.every((k) => isNumber(attempts[k]));
}

/** A dispute the owner can settle (decision 55): QA's objections and the rounds so far. */
function isDispute(dispute: unknown): boolean {
  return (
    isObject(dispute) &&
    isString(dispute.notes) &&
    isNumber(dispute.bugs) &&
    isId(dispute.reviewerId) &&
    isNumber(dispute.since) &&
    isNumber(dispute.rounds)
  );
}

function isQuestion(question: unknown): boolean {
  return (
    isObject(question) &&
    isString(question.text) &&
    Array.isArray(question.options) &&
    question.options.every(isString) &&
    isId(question.agentId) &&
    isNumber(question.since) &&
    (question.answer === null || isString(question.answer))
  );
}

/** A line of the founder's conversation the window can show. */
function isFounderMessage(message: unknown): boolean {
  return (
    isObject(message) &&
    isNumber(message.id) &&
    isNumber(message.at) &&
    (message.from === 'owner' || message.from === 'founder') &&
    (message.text === null || isString(message.text)) &&
    (message.line === null || (isObject(message.line) && isString(message.line.key))) &&
    (message.via === null ||
      message.via === 'quick' ||
      message.via === 'model' ||
      message.via === 'announce') &&
    isId(message.taskId)
  );
}

/** A founder the office can speak for: a persona of known values and a conversation the window can show. */
function isFounder(founder: unknown): boolean {
  if (!isObject(founder) || !(founder.name === null || isString(founder.name))) return false;
  const persona = founder.persona;
  if (
    !isObject(persona) ||
    !FOUNDER_MANNERS.includes(persona.manner as FounderManner) ||
    !isString(persona.custom) ||
    !FOUNDER_ADDRESSES.includes(persona.address as FounderAddress) ||
    typeof persona.reportAll !== 'boolean' ||
    typeof persona.remind !== 'boolean' ||
    !FOUNDER_BRAINS.includes(persona.brain as FounderBrain)
  )
    return false;
  if (!isOutfit(founder.look)) return false;
  const conversation = founder.conversation;
  return (
    isObject(conversation) &&
    typeof conversation.busy === 'boolean' &&
    Array.isArray(conversation.messages) &&
    conversation.messages.every(isFounderMessage)
  );
}

const RECORD_COUNTERS = (Object.keys(emptyRecord()) as (keyof AgentRecord)[]).filter(
  (k) => k !== 'reworkNotes',
);

/**
 * Whether a migrated save has every part the office reads, of the right kind. The file is
 * untrusted: `isWorldLike` only says it looks like a world, and a world the office cannot
 * run would fail on every tick, after a restart too, once it is saved.
 */
function isPlayable(world: World): boolean {
  const w = world as unknown as Record<string, unknown>;
  if (!Number.isSafeInteger(w.nextId) || (w.nextId as number) < 0) return false;
  if (!isNumber(w.seed) || !isNumber(w.rngState)) return false;
  for (const key of ['clock', 'company', 'project', 'stats', 'settings', 'budget'])
    if (!isObject(w[key])) return false;
  if (!Array.isArray(w.log) || !Array.isArray(w.agentLog)) return false;
  const clock = world.clock as unknown as Record<string, unknown>;
  if (!isNumber(clock.minutes) || !isNumber(clock.speed)) return false;
  if (!Array.isArray(world.stats.daily) || !isObject(world.settings.agents)) return false;
  const agents = world.settings.agents;
  if (typeof agents.autoApprovePlans !== 'boolean' || typeof agents.autoAccept !== 'boolean') return false;
  if (!(agents.checkCommand === null || isString(agents.checkCommand))) return false;
  if (!isObject(world.stats.founder) || !isFounder(w.founder)) return false;
  const key = world.settings.apiKeySource as unknown;
  if (!(key === null || key === 'env' || key === 'saved')) return false;
  if (!world.stats.daily.every((d: unknown) => isObject(d) && isString(d.day) && isObject(d.usage)))
    return false;
  const company = world.company as unknown as Record<string, unknown>;
  if (!isString(company.name) || !isNumber(company.officeLevel) || !isNumber(company.releaseCount))
    return false;
  if (!Array.isArray(company.releases) || !company.releases.every(isObject)) return false;
  const project = world.project as unknown as Record<string, unknown>;
  if (!isString(project.id) || !isString(project.name) || !isNumber(project.number)) return false;
  if (!PROJECT_PHASES.includes(project.phase as ProjectPhase) || !isNumber(project.startedAt)) return false;
  if (!isObject(project.points) || !Object.values(project.points).every(isNumber)) return false;
  for (const a of world.agents as unknown[]) {
    if (!isObject(a) || !isString(a.id) || !isString(a.name) || !ROLES.includes(a.role as Role)) return false;
    if (![a.level, a.xp, a.mood, a.deskIndex, a.activityUntil, a.nextLineAt].every(isNumber)) return false;
    if (!isObject(a.skills) || !Object.values(a.skills).every(isNumber)) return false;
    if (!isObject(a.look) || !isObject(a.usage) || !isObject(a.profile) || !isId(a.taskId)) return false;
    if (!Array.isArray(a.knowledge)) return false;
    if (!a.knowledge.every((n: unknown) => isObject(n) && isString(n.title) && isString(n.text)))
      return false;
    // Every counter of the track record is added to; a missing one would turn into NaN.
    const record = a.record;
    if (!isObject(record) || !RECORD_COUNTERS.every((k) => isNumber(record[k]))) return false;
    if (!Array.isArray(record.reworkNotes) || !record.reworkNotes.every(isString)) return false;
  }
  for (const t of world.tasks as unknown[]) {
    if (!isObject(t) || !isString(t.id) || !isString(t.title) || !isString(t.projectId)) return false;
    if (!TASK_STATUSES.includes(t.status as TaskStatus) || !ROLES.includes(t.role as Role)) return false;
    if (![t.progress, t.effort, t.reviewProgress, t.createdAt].every(isNumber)) return false;
    if (![t.assigneeId, t.reviewerId, t.parentId].every(isId) || !isObject(t.usage)) return false;
    if (!(t.plan === null || isPlan(t.plan)) || !(t.planFeedback === null || isString(t.planFeedback)))
      return false;
    if (!(t.check === null || isCheck(t.check))) return false;
    if (!(t.question === null || isQuestion(t.question))) return false;
    if (!(t.ownerReview === null || t.ownerReview === 'waiting' || t.ownerReview === 'accepted'))
      return false;
    // The run fields (decision 53): a save of the current version skips the migration that
    // defaults them, so a missing or malformed one is refused here, not met at the first run.
    if (!(t.run === null || isRun(t.run)) || !(t.session === null || isSession(t.session))) return false;
    if (!isAttempts(t.attempts) || !isId(t.submitted) || !isId(t.base)) return false;
    if (!(t.dispute === null || isDispute(t.dispute))) return false;
  }
  return true;
}

/** Runs a copy of the world for two game hours: what would fail on the first ticks fails here. */
function dryRun(world: World): void {
  const copy = clone(world);
  copy.clock.paused = false;
  const res: StepResult = { events: [], effects: [] };
  for (let i = 0; i < 120; i++) stepMinute(copy, res);
}

/**
 * Makes a world read from a save file (`readSave`) the one to run in place of `current`, and
 * returns it. The file may come from another computer, so what belongs to this installation
 * stays as it is in `current`: the workspace and owner, the settings (the mode and repository
 * excepted, which the caller moves the world to: see `leaveRepository`), the daily limits,
 * today's spend, a pause in force and the last subscription usage. Ids carry on past both
 * worlds' so the workspace's event history never sees one twice.
 */
export function adoptSave(current: World, saved: World, nowMs: number): World {
  const world = saved;
  world.workspaceId = current.workspaceId;
  world.ownerId = current.ownerId;
  const { mode, repoPath, repoName, autoProjects } = world.settings;
  world.settings = { ...clone(current.settings), mode, repoPath, repoName, autoProjects };
  world.nextId = Math.max(world.nextId, current.nextId);
  world.budget = clone(current.budget);
  world.agentPause = clone(current.agentPause);
  world.agentQuota = clone(current.agentQuota);
  // The save's own history stays; today's spend is this computer's, as the budget counts it.
  const day = usageDay(nowMs);
  const today = current.stats.daily.find((e) => e.day === day);
  world.stats.daily = world.stats.daily.filter((e) => e.day !== day);
  if (today) world.stats.daily.push(clone(today));
  return world;
}

/**
 * Unfinished user tasks lose their plan, branch and progress: their commits live in the
 * repository being left, so they start over from the backlog in the next one.
 */
export function resetOpenWork(world: World): void {
  const open = world.tasks.filter((t) => t.source === 'user' && t.parentId === null && t.status !== 'done');
  const ids = new Set(open.map((t) => t.id));
  world.tasks = world.tasks.filter((t) => t.parentId === null || !ids.has(t.parentId));
  for (const task of open) {
    Object.assign(task, {
      status: 'backlog',
      assigneeId: null,
      reviewerId: null,
      progress: 0,
      reviewProgress: 0,
      branch: null,
      summary: null,
      reviewNotes: null,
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
    });
  }
  for (const agent of world.agents) {
    if (agent.taskId && !world.tasks.some((t) => t.id === agent.taskId && t.status !== 'backlog')) {
      agent.taskId = null;
      agent.activity = 'idle';
    }
  }
}

/** Feed events of what `startFresh` resets: they would announce progress that no longer exists. */
const DEMO_ACHIEVEMENTS = new Set<GameEvent['kind']>([
  'project_released',
  'level_up',
  'hired',
  'office_upgraded',
  // The demo's own projects: the repository project that follows announces itself.
  'project_started',
  'phase_changed',
]);

/**
 * Whether real agents have ever worked in this world. Saves from before v3 counted no runs, so
 * what only real work leaves behind counts too: the agents' log, and a branch or a pull request
 * on a task (a finished one keeps them after the office leaves its repository).
 */
function hadRealWork(world: World): boolean {
  return (
    world.stats.usage.runs > 0 ||
    world.agentLog.length > 0 ||
    world.tasks.some((t) => t.branch !== null || t.prUrl !== null)
  );
}

/**
 * Clears what the simulation earned before real agents start on a repository for the first
 * time (decision 18): finished demo work, the counters, releases and agent levels and skills
 * would otherwise pass for real achievements. Names, roles, looks, profiles, knowledge, open
 * user tasks and real spending stay. A world that has had real runs keeps everything.
 */
export function startFresh(world: World): void {
  if (hadRealWork(world)) return;
  const doneRoots = new Set(
    world.tasks.filter((t) => t.parentId === null && t.status === 'done').map((t) => t.id),
  );
  world.tasks = world.tasks.filter(
    (t) => t.status !== 'done' && (t.parentId === null || !doneRoots.has(t.parentId)),
  );
  // The feed forgets the reset achievements and the work that is gone, keeping the rest.
  const kept = new Set(world.tasks.map((t) => t.id));
  world.log = world.log.filter(
    (e) => !DEMO_ACHIEVEMENTS.has(e.kind) && (e.taskId === undefined || kept.has(e.taskId)),
  );
  Object.assign(world.stats, { tasksDone: 0, reworks: 0, bugsCaught: 0, hired: 0, weekly: [] });
  Object.assign(world.company, { releases: [], releaseCount: 0 });
  // The only time the office gets smaller: back to what the team needs.
  world.company.officeLevel = officeLevelFor(world.agents.length, 0);
  const rng = new Rng(world.rngState);
  for (const agent of world.agents) {
    Object.assign(agent, {
      level: 1,
      xp: 0,
      mood: 70,
      tasksDone: 0,
      skills: makeSkills(rng, agent.role),
      record: emptyRecord(),
    });
    if (agent.taskId && !world.tasks.some((t) => t.id === agent.taskId)) {
      agent.taskId = null;
      agent.activity = 'idle';
    }
  }
  world.rngState = rng.state;
}

/**
 * Moves a world off its repository into the simulation: open work starts over, the office
 * makes up its own projects again, and when nothing is left to do a new one starts at once
 * (an empty or shipped repository project would otherwise leave the board empty for good).
 */
export function leaveRepository(world: World, out: GameEvent[]): void {
  resetOpenWork(world);
  Object.assign(world.settings, {
    mode: 'sim',
    repoPath: null,
    repoName: null,
    autoProjects: true,
    checkDetected: null,
  });
  const project = world.project;
  const tasks = world.tasks.filter((t) => t.projectId === project.id);
  // A finished repository project never ships, so it must not ship as a game here either.
  if (tasks.every((t) => t.status === 'done')) {
    const rng = new Rng(world.rngState);
    startGeneratedProject(world, rng, out);
    world.rngState = rng.state;
  }
}
