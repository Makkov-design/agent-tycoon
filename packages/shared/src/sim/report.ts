/**
 * Reports (milestone 17, «While you were away»): what happened since the owner's last visit,
 * and the story of one task. Both are read from what the office already records (the event
 * log, the agents' log, the tasks), so they cost no model call and change nothing.
 *
 * The visit is marked by an event id, not a time: ids only grow, while a paused office clock
 * can stamp a whole night of events with the same minute.
 */
import { BALANCE } from '../balance';
import type {
  Agent,
  AgentLogEntry,
  GameEvent,
  Role,
  Task,
  TaskCheck,
  TaskCi,
  TaskStatus,
  World,
} from '../types';
import { attentionItems } from './attention';
import type { AttentionItem } from './attention';

/** What the client remembers of the owner's last visit. */
export interface VisitMark {
  /** The id of the newest event the owner saw (`world.log.at(-1)?.id`); 0 for none. */
  eventId: number;
  /** `world.stats.costUsd` at that visit; null when unknown (nothing is said about money). */
  costUsd: number | null;
}

/** Event kinds that mean something went wrong or came back. */
const PROBLEM_KINDS = new Set<GameEvent['kind']>([
  'agent_error',
  'run_lost',
  'check_failed',
  'task_rework',
  'changes_requested',
  'agents_paused',
]);

export interface AwaySummary {
  /** Events since the visit. */
  events: number;
  /**
   * False when the log no longer reaches back to the visit (it keeps the newest
   * `BALANCE.maxLog` events): the summary then covers only the part it still has.
   */
  complete: boolean;
  /** Top-level tasks finished since the visit (still on the board), oldest first. */
  finished: { taskId: string; title: string; prUrl: string | null; ci: TaskCi | null }[];
  /** How many things went wrong or came back, by kind. */
  problems: {
    /** Agent errors, and runs the app's stop lost (decision 53). */
    errors: number;
    checksFailed: number;
    reworks: number;
    changesRequested: number;
    paused: number;
  };
  /** Those events, oldest first, for the feed-like list (at most 50, the newest). */
  problemEvents: GameEvent[];
  /** What waits for the owner now, as on the needs-you list. */
  waiting: AttentionItem[];
  /** Estimated spend since the visit; null when the visit's figure is unknown. */
  spentUsd: number | null;
}

/** What happened since the owner's last visit. */
export function awaySummary(world: World, since: VisitMark): AwaySummary {
  const fresh = world.log.filter((e) => e.id > since.eventId);
  const oldest = world.log[0];
  const complete = !oldest || oldest.id <= since.eventId + 1 || world.log.length < BALANCE.maxLog;
  const finished: AwaySummary['finished'] = [];
  for (const event of fresh) {
    if (event.kind !== 'task_done') continue;
    const task = world.tasks.find((t) => t.id === event.taskId);
    if (task && task.parentId === null && task.status === 'done')
      finished.push({ taskId: task.id, title: task.title, prUrl: task.prUrl, ci: task.ci });
  }
  const problemEvents = fresh.filter((e) => PROBLEM_KINDS.has(e.kind));
  const count = (kind: GameEvent['kind']): number => problemEvents.filter((e) => e.kind === kind).length;
  const spent = since.costUsd === null ? null : world.stats.costUsd - since.costUsd;
  return {
    events: fresh.length,
    complete,
    finished,
    problems: {
      errors: count('agent_error') + count('run_lost'),
      checksFailed: count('check_failed'),
      reworks: count('task_rework'),
      changesRequested: count('changes_requested'),
      paused: count('agents_paused'),
    },
    problemEvents: problemEvents.slice(-50),
    waiting: attentionItems(world),
    spentUsd: spent === null || !Number.isFinite(spent) ? null : Math.max(0, spent),
  };
}

/** Why work came back, as the agents' log recorded it. */
export interface ReworkReason {
  taskId: string;
  /** `qa`: the QA agent sent it back; `owner`: the owner did. */
  by: 'qa' | 'owner';
  text: string;
  /** Office minute it was recorded at. */
  at: number;
}

export interface SubtaskReport {
  taskId: string;
  title: string;
  role: Role;
  status: TaskStatus;
  /** Who wrote it (the last agent on it); null when nobody took it yet. */
  authorId: string | null;
  authorName: string | null;
  reworks: number;
  /** The last check on its work; null when none ran. */
  check: TaskCheck | null;
  costUsd: number;
  files: number;
  additions: number;
  deletions: number;
}

export interface TaskReport {
  taskId: string;
  title: string;
  status: TaskStatus;
  /** Office minutes: when it was created and finished, and how long it took (so far). */
  createdAt: number;
  completedAt: number | null;
  officeMinutes: number;
  /** Estimated price of every run on it, its subtasks' included. */
  costUsd: number;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
  runs: number;
  subtasks: SubtaskReport[];
  /**
   * Times the owner sent the whole task back, and times QA sent a subtask back. `qa` is null
   * when the agents' log no longer shows every subtask the owner's rounds reopened (trimmed, or
   * written by an older build), so the two cannot be told apart.
   */
  reworks: { qa: number | null; owner: number };
  /** The reasons the log still has, oldest first. */
  reasons: ReworkReason[];
  /** Checks run on its work, as far as the log reaches. */
  checks: { passed: number; failed: number };
  files: number;
  additions: number;
  deletions: number;
  branch: string | null;
  prUrl: string | null;
  ci: TaskCi | null;
}

/** The story of one top-level task (a subtask's id gives its top-level task's); null when gone. */
export function taskReport(world: World, taskId: string): TaskReport | null {
  const own = world.tasks.find((t) => t.id === taskId);
  const task = own?.parentId ? world.tasks.find((t) => t.id === own.parentId) : own;
  if (!task) return null;
  const children = world.tasks.filter((t) => t.parentId === task.id);
  const ids = new Set([task.id, ...children.map((c) => c.id)]);
  const log = world.agentLog.filter((e) => ids.has(e.taskId));
  const agents = new Map<string, Agent>(world.agents.map((a) => [a.id, a]));
  const all = [task, ...children];
  // A finished parent already carries its children's cost; before that, add them up.
  const costUsd = task.status === 'done' ? task.costUsd : all.reduce((sum, t) => sum + t.costUsd, 0);
  const sum = (pick: (t: Task) => number): number => all.reduce((s, t) => s + pick(t), 0);
  const files = task.files.length > 0 ? task.files : children.flatMap((c) => c.files);
  const paths = new Set(files.map((f) => f.path));
  return {
    taskId: task.id,
    title: task.title,
    status: task.status,
    createdAt: task.createdAt,
    completedAt: task.completedAt,
    officeMinutes: Math.max(0, (task.completedAt ?? world.clock.minutes) - task.createdAt),
    costUsd,
    tokens: {
      input: sum((t) => t.usage.inputTokens),
      output: sum((t) => t.usage.outputTokens),
      cacheRead: sum((t) => t.usage.cacheReadTokens),
      cacheWrite: sum((t) => t.usage.cacheWriteTokens),
    },
    runs: sum((t) => t.usage.runs),
    subtasks: children.map((c) => ({
      taskId: c.id,
      title: c.title,
      role: c.role,
      status: c.status,
      authorId: c.assigneeId,
      authorName: (c.assigneeId && agents.get(c.assigneeId)?.name) || null,
      reworks: c.reworks,
      check: c.check,
      costUsd: c.costUsd,
      files: c.files.length,
      additions: c.files.reduce((s, f) => s + f.additions, 0),
      deletions: c.files.reduce((s, f) => s + f.deletions, 0),
    })),
    reworks: {
      // Every subtask rework but the owner's rounds, which reopen subtasks too.
      qa: ownerRoundsLogged(world, task, log)
        ? Math.max(0, sum((t) => (t === task ? 0 : t.reworks)) - ownerReopens(log))
        : null,
      owner: task.reworks,
    },
    reasons: log.flatMap((e) => reason(e)),
    checks: {
      passed: log.filter((e) => e.kind === 'result' && e.text.startsWith('check passed')).length,
      failed: log.filter((e) => e.kind === 'error' && e.text.startsWith('check failed')).length,
    },
    files: paths.size,
    additions: files.reduce((s, f) => s + f.additions, 0),
    deletions: files.reduce((s, f) => s + f.deletions, 0),
    branch: task.branch,
    prUrl: task.prUrl,
    ci: task.ci,
  };
}

/** The agents'-log line the owner's review leaves on each subtask it reopens. */
export const OWNER_REWORK_PREFIX = 'owner: ';
const QA_REWORK_PREFIX = 'rework: ';

function ownerReopens(log: readonly AgentLogEntry[]): number {
  return log.filter((e) => e.kind === 'review' && e.text.startsWith(OWNER_REWORK_PREFIX)).length;
}

/**
 * Whether the log still shows every subtask the owner's rounds reopened: none were, or the log
 * reaches back to the task's creation and holds at least a line per round (each round reopens one
 * subtask or more).
 */
function ownerRoundsLogged(world: World, task: Task, log: readonly AgentLogEntry[]): boolean {
  if (task.reworks === 0) return true;
  const reachesBack =
    world.agentLog.length < BALANCE.maxAgentLog || (world.agentLog[0]?.at ?? 0) <= task.createdAt;
  return reachesBack && ownerReopens(log) >= task.reworks;
}

function reason(entry: AgentLogEntry): ReworkReason[] {
  if (entry.kind !== 'review') return [];
  for (const [prefix, by] of [
    [QA_REWORK_PREFIX, 'qa'],
    [OWNER_REWORK_PREFIX, 'owner'],
  ] as const) {
    if (entry.text.startsWith(prefix))
      return [{ taskId: entry.taskId, by, text: entry.text.slice(prefix.length), at: entry.at }];
  }
  return [];
}
