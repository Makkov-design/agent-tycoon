import { BALANCE, MINUTES_PER_WEEK, ROLES, addUsage, emptyUsage, usageDay } from '@agent-tycoon/shared';
import type { DailyUsage, Role, Task, TaskStatus, Usage, WeeklyStat, World } from '@agent-tycoon/shared';
import { subtaskFiles, taskCost } from './details';

/**
 * What the statistics dialog shows, worked out from the world. Nothing here is a game number in a
 * repository's office (decision 22): tasks, pull requests, money and tokens, checks and the
 * team's track record are counted from what really happened.
 */

/**
 * Tasks finished in each week. The snapshots hold running totals, so each week is the step from
 * the one before; once old weeks were trimmed the first snapshot has no predecessor and is left out.
 */
export function doneEachWeek(weekly: WeeklyStat[]): number[] {
  return weeks(weekly).map((w) => w.done);
}

/** One closed week: its number since the company was founded, what it added and the totals then. */
export interface WeekPoint {
  week: number;
  done: number;
  total: number;
  bugs: number;
}

/** The closed weeks, oldest first (see `doneEachWeek` for the first one). */
export function weeks(weekly: WeeklyStat[]): WeekPoint[] {
  const points = weekly.map((w, i) => {
    const before = i > 0 ? weekly[i - 1]! : null;
    return {
      week: Math.max(1, Math.round(w.at / MINUTES_PER_WEEK)),
      done: w.tasksDone - (before?.tasksDone ?? 0),
      total: w.tasksDone,
      bugs: w.bugs - (before?.bugs ?? 0),
    };
  });
  return weekly.length >= BALANCE.maxWeeklyStats ? points.slice(1) : points;
}

/** One calendar day (UTC) of what the agents used. */
export interface DayPoint {
  day: string;
  usage: Usage;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The last `days` calendar days (UTC) up to today, a quiet day with zeros, so the columns stand
 * evenly in time. A young office starts at its first day in the ledger, but never shows fewer
 * than a week.
 */
export function lastDays(daily: DailyUsage[], days: number, nowMs: number): DayPoint[] {
  const byDay = new Map(daily.map((d) => [d.day, d.usage]));
  const today = Date.parse(`${usageDay(nowMs)}T00:00:00Z`);
  const first = daily[0] ? Date.parse(`${daily[0].day}T00:00:00Z`) : today;
  const span = Math.round((today - first) / DAY_MS) + 1;
  const count = Math.max(7, Math.min(days, Number.isFinite(span) ? span : days));
  return Array.from({ length: count }, (_, i) => {
    const day = usageDay(today - (count - 1 - i) * DAY_MS);
    return { day, usage: byDay.get(day) ?? emptyUsage() };
  });
}

/**
 * The money spent on an average calendar day over the last `days` days, counted from the first
 * day in the ledger (a young office is not averaged over days before it existed).
 */
export function averageDay(
  daily: DailyUsage[],
  days: number,
  nowMs: number,
): { costUsd: number; days: number } {
  if (daily.length === 0) return { costUsd: 0, days: 0 };
  const today = Date.parse(`${usageDay(nowMs)}T00:00:00Z`);
  const first = Date.parse(`${daily[0]!.day}T00:00:00Z`);
  const span = Math.min(days, Math.max(1, Math.round((today - first) / DAY_MS) + 1));
  const from = usageDay(today - (span - 1) * DAY_MS);
  const spent = daily.filter((d) => d.day >= from).reduce((sum, d) => sum + d.usage.costUsd, 0);
  return { costUsd: spent / span, days: span };
}

/**
 * The agents' own runs and turns: the office's totals hold the founder's conversations too, and
 * the founder has its own line.
 */
export function ownRuns(world: World): { runs: number; turns: number } {
  const { usage, founder } = world.stats;
  return {
    runs: Math.max(0, usage.runs - founder.runs),
    turns: Math.max(0, usage.turns - founder.turns),
  };
}

/** The owner's tasks in the current project, by where they stand, as the Tasks dock shows them. */
export function pipeline(world: World): Record<TaskStatus, number> {
  const counts: Record<TaskStatus, number> = { backlog: 0, in_progress: 0, review: 0, done: 0 };
  for (const task of world.tasks)
    if (task.projectId === world.project.id && !task.parentId) counts[task.status] += 1;
  return counts;
}

/** What the current team did per role: tasks finished and reviews done, and how many people. */
export function workByRole(world: World): { role: Role; done: number; people: number }[] {
  return ROLES.map((role) => {
    const team = world.agents.filter((a) => a.role === role);
    return { role, done: team.reduce((n, a) => n + a.tasksDone, 0), people: team.length };
  }).filter((r) => r.people > 0 || r.done > 0);
}

/** What the agents of each role spent, over their careers in this office. */
export function usageByRole(world: World): { role: Role; usage: Usage; people: number }[] {
  return ROLES.map((role) => {
    const team = world.agents.filter((a) => a.role === role);
    const usage = emptyUsage();
    for (const agent of team) addUsage(usage, agent.usage);
    return { role, usage, people: team.length };
  }).filter((r) => r.people > 0 || r.usage.costUsd > 0);
}

/**
 * The money that is no current agent's nor the founder's: agents who were let go, and runs
 * booked on no agent. What makes the parts add up to the total.
 */
export function otherCost(world: World): number {
  const agents = world.agents.reduce((n, a) => n + a.usage.costUsd, 0);
  const rest = world.stats.costUsd - agents - world.stats.founder.costUsd;
  return rest > 0.005 ? rest : 0;
}

/** The owner's tasks that cost the most, dearest first, with what each cost. */
export function costliestTasks(world: World, limit = 5): { task: Task; costUsd: number }[] {
  return world.tasks
    .filter((task) => task.source === 'user' && !task.parentId)
    .map((task) => ({
      task,
      costUsd: taskCost(
        task,
        world.tasks.filter((c) => c.parentId === task.id),
      ),
    }))
    .filter((r) => r.costUsd > 0)
    .sort((a, b) => b.costUsd - a.costUsd)
    .slice(0, limit);
}

/**
 * The lines of code the agents changed in the owner's tasks the office still keeps (it keeps
 * the last `BALANCE.maxDoneTasks` finished ones): added, removed, and the files touched.
 */
export function codeChanges(world: World): {
  additions: number;
  deletions: number;
  files: number;
  tasks: number;
} {
  let additions = 0;
  let deletions = 0;
  let files = 0;
  let tasks = 0;
  for (const task of world.tasks) {
    if (task.source !== 'user' || task.parentId) continue;
    const own =
      task.files.length > 0 ? task.files : subtaskFiles(world.tasks.filter((c) => c.parentId === task.id));
    if (own.length === 0) continue;
    tasks += 1;
    files += own.length;
    for (const file of own) {
      additions += file.additions;
      deletions += file.deletions;
    }
  }
  return { additions, deletions, files, tasks };
}

/** The whole team's track record added up (decision 22: one team, no ranking). */
export function teamRecord(world: World) {
  const sum = (pick: (a: World['agents'][number]) => number) => world.agents.reduce((n, a) => n + pick(a), 0);
  return {
    accepted: sum((a) => a.record.accepted),
    firstTime: sum((a) => a.record.firstTime),
    reworks: sum((a) => a.record.reworks),
    failures: sum((a) => a.record.failures),
    reviews: sum((a) => a.record.reviews),
    checksGreen: sum((a) => a.record.checksGreen),
    checksRed: sum((a) => a.record.checksRed),
  };
}

/**
 * The pull requests the agents opened, newest first: the real mode's results (it has no
 * releases). The order is that of the «PR: <url>» lines in the agent log; a PR whose line was
 * trimmed from the log counts as older than the rest, in task order.
 */
export function pullRequests(world: World): Task[] {
  const opened = new Map<string, number>();
  for (const entry of world.agentLog)
    if (entry.kind === 'result' && entry.text.startsWith('PR: ')) opened.set(entry.taskId, entry.id);
  return world.tasks
    .filter((task) => task.source === 'user' && !task.parentId && task.prUrl)
    .map((task, index) => ({ task, index, at: opened.get(task.id) ?? -1 }))
    .sort((a, b) => b.at - a.at || b.index - a.index)
    .map(({ task }) => task);
}
