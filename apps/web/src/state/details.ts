import { MAX_TASK_DIFF_BYTES, addUsage, emptyUsage, usageDay } from '@agent-tycoon/shared';
import type { Task, TaskCi, TaskFile, Usage, World } from '@agent-tycoon/shared';

/**
 * What the task card shows beyond the task's own fields: changed files, a diff, CI and usage.
 *
 * Real tasks carry all of it from the server (`task.files`, `task.diff`, `task.ci`,
 * `task.usage`, with the subtasks folded in here). Demo tasks get a deterministic stand-in
 * once work started, labelled as such, so the card shows what the real thing will.
 */
export interface TaskDetails {
  files: TaskFile[];
  /** Unified diff of the agent's branch, or null when there is none yet. */
  diff: string | null;
  /** The PR's checks; null until a PR exists and its checks were looked at. */
  ci: TaskCi | null;
  /** What the runs on this task and its subtasks consumed; null when nothing ran yet. */
  usage: Usage | null;
  /** True when the files, the diff and the usage are a demo stand-in, not real work. */
  sample: boolean;
}

/** The last line the server appends to a diff it cut at `MAX_TASK_DIFF_BYTES`. */
export const DIFF_CUT_LINE = /^\.\.\. diff cut at /;

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

const SAMPLE_FILES: Record<Task['kind'], string[]> = {
  planning: ['docs/plan.md', 'docs/tasks.md'],
  architecture: ['src/core/schema.ts', 'src/core/store.ts', 'docs/architecture.md'],
  design: ['src/ui/theme.css', 'assets/icons.svg', 'src/ui/Button.tsx'],
  feature: ['src/features/index.ts', 'src/ui/Screen.tsx', 'test/screen.test.ts'],
  testing: ['test/e2e.test.ts', 'test/fixtures.ts'],
  bugfix: ['src/ui/Screen.tsx', 'test/regression.test.ts'],
};

function sampleDiff(file: TaskFile, task: Task): string {
  const name = file.path.split('/').at(-1) ?? file.path;
  return [
    `--- a/${file.path}`,
    `+++ b/${file.path}`,
    `@@ -1,4 +1,${4 + Math.min(file.additions, 6)} @@`,
    ` // ${name}`,
    `-export const version = 1;`,
    `+export const version = 2;`,
    `+// ${task.title}`,
    ...Array.from({ length: Math.min(file.additions, 5) }, (_, i) => `+  step${i + 1}();`),
    ` export {};`,
  ].join('\n');
}

/** Demo tasks get plausible files once work started, so the card shows what the real thing will. */
function sampleDetails(task: Task): TaskDetails {
  const started = task.status !== 'backlog' && task.progress > 0;
  if (!started) return { files: [], diff: null, ci: null, usage: null, sample: true };
  const seed = hash(task.id);
  const names = SAMPLE_FILES[task.kind];
  const share = task.status === 'done' ? 1 : Math.min(1, task.progress / task.effort);
  const count = Math.max(1, Math.round(names.length * share));
  const files: TaskFile[] = names.slice(0, count).map((path, i) => {
    const n = (seed >> (i * 5)) & 127;
    return {
      path,
      additions: 8 + (n % 90),
      deletions: i === 0 ? 0 : n % 23,
      status: i === 0 && task.kind !== 'bugfix' ? 'added' : 'modified',
    };
  });
  const ci: TaskCi | null =
    task.status === 'review'
      ? { state: 'pending', url: null }
      : task.status === 'done'
        ? { state: 'success', url: null }
        : null;
  const usage = addUsage(emptyUsage(), {
    inputTokens: 1200 + (seed % 9000),
    outputTokens: 300 + (seed % 2500),
    costUsd: task.costUsd,
    turns: 3 + (seed % 7),
    runs: 1 + Math.round(share),
  });
  const diff = files.length ? files.map((file) => sampleDiff(file, task)).join('\n') : null;
  return { files, diff, ci, usage, sample: true };
}

/**
 * What a task cost: a finished task's own cost already holds its subtasks' (it is rolled up when
 * it is done), an open one's does not yet. The same rule as `taskReport`.
 */
export function taskCost(task: Task, children: readonly Task[]): number {
  return task.status === 'done'
    ? task.costUsd
    : task.costUsd + children.reduce((sum, c) => sum + c.costUsd, 0);
}

/** The usage of a task's own runs and its subtasks' put together; null when nothing ran. */
export function taskUsage(task: Task, world: World): Usage | null {
  const total = addUsage(emptyUsage(), task.usage);
  for (const child of world.tasks) if (child.parentId === task.id) addUsage(total, child.usage);
  return total.runs > 0 || total.inputTokens > 0 || total.outputTokens > 0 ? total : null;
}

/**
 * The files the subtasks changed so far, folded per path as the server folds them into the
 * parent (`mergeFiles` in packages/core/src/orchestrator.ts): a file one subtask created stays
 * "added", a deleted one is gone.
 */
export function subtaskFiles(children: Task[]): TaskFile[] {
  const merged = new Map<string, TaskFile>();
  for (const file of children.flatMap((c) => c.files)) {
    const seen = merged.get(file.path);
    if (!seen) {
      merged.set(file.path, { ...file });
      continue;
    }
    seen.additions += file.additions;
    seen.deletions += file.deletions;
    seen.status = file.status === 'deleted' ? 'deleted' : seen.status === 'added' ? 'added' : file.status;
  }
  return [...merged.values()];
}

/**
 * Cuts a diff longer than `limit` bytes at a line end and says so on a last line, as the server
 * does for one task's diff (`cutDiff` in packages/core/src/git.ts).
 */
export function cutDiff(text: string, limit = MAX_TASK_DIFF_BYTES): string {
  // UTF-8 takes at most three bytes per UTF-16 unit: a short text needs no encoding.
  if (text.length * 3 <= limit) return text;
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= limit) return text;
  const head = new TextDecoder().decode(bytes.subarray(0, limit));
  const whole = head.slice(0, head.lastIndexOf('\n') + 1) || head;
  return `${whole}... diff cut at ${Math.round(limit / 1024)} KB (${bytes.length} bytes in all)\n`;
}

export function taskDetails(task: Task, world: World): TaskDetails {
  const real = world.settings.mode === 'real' && task.source === 'user';
  if (!real) return sampleDetails(task);
  const usage = taskUsage(task, world);
  const own: TaskDetails = { files: task.files, diff: task.diff, ci: task.ci, usage, sample: false };
  if (task.diff || task.status === 'done') return own;
  // Until the task ends, the commits are on its subtasks: show what they changed so far. The
  // server may fill the parent's file list as each subtask lands, but its diff only at the end.
  const children = world.tasks.filter((c) => c.parentId === task.id && c.files.length > 0);
  if (children.length === 0) return own;
  const diffs = children.map((c) => c.diff).filter((d): d is string => Boolean(d));
  return {
    files: task.files.length > 0 ? task.files : subtaskFiles(children),
    // Each subtask's diff is already cut at the limit; together they are held to it as well.
    diff: diffs.length > 0 ? cutDiff(diffs.join('\n')) : null,
    ci: task.ci,
    usage,
    sample: false,
  };
}

/** Money spent on agents over the whole project (USD, the server's estimate at API prices). */
export function costSpent(world: World): number {
  return world.stats.costUsd;
}

/** Money spent on agents today (UTC), from the company's per-day ledger. */
export function costToday(world: World, nowMs = Date.now()): number {
  const day = usageDay(nowMs);
  return world.stats.daily.find((e) => e.day === day)?.usage.costUsd ?? 0;
}
