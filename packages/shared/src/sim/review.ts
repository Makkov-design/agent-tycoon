/**
 * The owner's review (milestone 14, «Check and rework»): on a repository a task whose subtasks
 * are all done (QA approved, the check green) waits for the owner before it ships. The owner
 * accepts it (the branch is then pushed and the pull request opened, as the settings say) or
 * sends it back with comments on lines of the diff: the subtasks that changed those files go
 * back to the agents who wrote them, every comment for one agent in one message.
 * `autoAccept` ships work without asking instead.
 */
import { BALANCE } from '../balance';
import { MAX_REWORK_NOTES } from '../types';
import type { Task, World } from '../types';
import { CommandError } from './commands';
import type { StepResult } from './step';
import { OWNER_REWORK_PREFIX } from './report';
import { pushAgentLog, pushEvent } from './world';

/** One comment of the owner on the diff. */
export interface ReviewComment {
  /** The file, as in `task.files`. */
  path: string;
  /** A line of the file's new version (the right side of the diff); null for the whole file. */
  line: number | null;
  text: string;
}

export interface ChangesInput {
  comments?: readonly ReviewComment[];
  /** What the owner says about the work as a whole. */
  note?: string;
}

export const MAX_REVIEW_COMMENTS = 50;
export const MAX_REVIEW_TEXT = 2000;

/**
 * Every subtask of `task` is done: its whole branch waits for the owner's review, on the
 * needs-you list as a `review` item. `agentId`: whose work it mostly is (the last author).
 */
export function enterOwnerReview(
  world: World,
  task: Task,
  agentId: string | null,
  now: number,
  res: StepResult,
): void {
  task.status = 'review';
  task.ownerReview = 'waiting';
  task.reviewerId = null;
  task.waiting = { since: now, agentId };
  pushEvent(
    world,
    {
      kind: 'work_ready',
      ...(agentId ? { agentId } : {}),
      taskId: task.id,
      key: 'ev.work_ready',
      params: { task: task.title },
    },
    res.events,
  );
}

/**
 * The owner accepts a task waiting for their review: it ships (push and pull request as the
 * settings say) and is done. Refusal: `no_review` (nothing of that task waits for a review).
 */
export function acceptWork(world: World, taskId: string, res: StepResult): Task {
  const task = waitingReview(world, taskId);
  task.ownerReview = 'accepted';
  task.waiting = null;
  pushEvent(
    world,
    { kind: 'work_accepted', taskId: task.id, key: 'ev.work_accepted', params: { task: task.title } },
    res.events,
  );
  return task;
}

/**
 * The owner sends a task waiting for their review back. Each comment goes to the subtask that
 * last changed its file (the last subtask when none did); the note goes with every message,
 * and alone to the last subtask. Those subtasks return to the board for the agents who wrote
 * them, which counts as a rework in their records. Refusals: `no_review`, `empty_review`
 * (neither a comment nor a note).
 */
export function requestChanges(world: World, taskId: string, input: ChangesInput, res: StepResult): Task {
  const task = waitingReview(world, taskId);
  const note = (input.note ?? '').trim().slice(0, MAX_REVIEW_TEXT);
  const comments = (input.comments ?? [])
    .slice(0, MAX_REVIEW_COMMENTS)
    .map((c) => ({
      path: c.path.trim().slice(0, 500),
      line: typeof c.line === 'number' && Number.isInteger(c.line) && c.line > 0 ? c.line : null,
      text: c.text.trim().slice(0, MAX_REVIEW_TEXT),
    }))
    .filter((c) => c.text !== '');
  if (comments.length === 0 && !note) throw new CommandError('empty_review', 'Say what to change');
  const children = world.tasks.filter((t) => t.parentId === task.id);
  const last = children.at(-1);
  if (!last) throw new CommandError('no_review', 'Nothing of this task waits for a review');
  // Each file to the subtask that changed it last: the one finished last (a reworked subtask
  // finishes after the others), plan order when that does not tell.
  const latest = [...children].reverse().sort((a, b) => (b.completedAt ?? -1) - (a.completedAt ?? -1));
  const owner = (path: string): Task => latest.find((c) => c.files.some((f) => f.path === path)) ?? last;
  const byChild = new Map<Task, typeof comments>();
  for (const comment of comments) {
    const child = owner(comment.path);
    byChild.set(child, [...(byChild.get(child) ?? []), comment]);
  }
  if (byChild.size === 0) byChild.set(last, []);
  for (const [child, own] of byChild)
    // The reason kept for the record and the report: the note and this subtask's own comments.
    reopen(
      world,
      child,
      changesMessage(own, note),
      [note, ...own.map((c) => c.text)].filter(Boolean).join('; '),
    );
  task.status = 'in_progress';
  task.ownerReview = null;
  task.waiting = null;
  task.reworks += 1;
  const done = children.filter((c) => c.status === 'done').length;
  task.progress = Math.round((task.effort * done) / children.length);
  pushEvent(
    world,
    {
      kind: 'changes_requested',
      taskId: task.id,
      key: 'ev.changes_requested',
      params: { task: task.title, count: comments.length },
    },
    res.events,
  );
  return task;
}

/** The message an agent gets: every comment on its work, then the owner's note. */
export function changesMessage(comments: readonly ReviewComment[], note: string): string {
  const lines = comments.map((c) => `- ${c.path}${c.line !== null ? `:${c.line}` : ''}: ${c.text}`);
  const parts = ['The owner reviewed the whole branch and sent it back.'];
  if (lines.length > 0) parts.push(`Comments on the diff:\n${lines.join('\n')}`);
  if (note) parts.push(`The owner's note:\n${note}`);
  return parts.join('\n\n');
}

/**
 * A finished subtask goes back to its author. The work counted as accepted when QA approved
 * it; now it was not, so that count is taken back (and the first-time one with it).
 */
function reopen(world: World, child: Task, message: string, short: string): void {
  const author = world.agents.find((a) => a.id === child.assigneeId);
  if (author) {
    if (child.status === 'done') {
      author.record.accepted = Math.max(0, author.record.accepted - 1);
      if (child.reworks === 0) author.record.firstTime = Math.max(0, author.record.firstTime - 1);
    }
    author.record.reworks += 1;
    author.record.reworkNotes = [short.slice(0, 200), ...author.record.reworkNotes].slice(
      0,
      MAX_REWORK_NOTES,
    );
  }
  if (child.status === 'done') world.stats.tasksDone = Math.max(0, world.stats.tasksDone - 1);
  child.status = 'backlog';
  child.completedAt = null;
  child.reworks += 1;
  child.progress = Math.round(child.effort * BALANCE.reworkProgressKept);
  child.reviewProgress = 0;
  child.reviewerId = null;
  child.reviewNotes = message;
  child.blocked = false;
  child.waiting = null;
  world.stats.reworks += 1;
  // For the task's report: why it came back.
  pushAgentLog(world, {
    taskId: child.id,
    agentId: null,
    kind: 'review',
    text: `${OWNER_REWORK_PREFIX}${short}`.slice(0, 500),
  });
}

function waitingReview(world: World, taskId: string): Task {
  const task = world.tasks.find((t) => t.id === taskId);
  if (!task || task.parentId !== null || task.ownerReview !== 'waiting' || task.status === 'done')
    throw new CommandError('no_review', 'Nothing of this task waits for a review');
  return task;
}
