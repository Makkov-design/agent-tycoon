/**
 * A review dispute (decision 55): QA sent a subtask back `MAX_REVIEW_ROUNDS` times and still
 * objects. Rather than accepting the work in silence, the office puts it to the owner: accept
 * it as it is (QA's objections stay on the task), or give the author one more round, with a
 * word of their own if they like. Every round after that comes back to the owner the same way.
 */
import { BALANCE } from '../balance';
import { MAX_DISPUTE_NOTES, MAX_REWORK_NOTES } from '../types';
import type { Task, World } from '../types';
import { CommandError } from './commands';
import { completeRealTask } from './real';
import { OWNER_REWORK_PREFIX } from './report';
import type { StepResult } from './step';
import { pushAgentLog, pushEvent } from './world';

export type DisputeDecision = 'accept' | 'rework';

export interface SettleInput {
  decision: DisputeDecision;
  /** What the owner adds for the author (another round) or the record (accepted as is). */
  note?: string;
}

/** The log line of work the owner accepted over QA's objections; the UI translates it. */
export const ACCEPTED_AS_IS = 'accepted as is by the owner';

/** The task of `task`'s family whose dispute waits for the owner: itself or one of its subtasks. */
export function disputedTask(world: World, task: Task): Task | null {
  if (task.dispute && task.status !== 'done') return task;
  return world.tasks.find((t) => t.parentId === task.id && t.dispute && t.status !== 'done') ?? null;
}

/**
 * The owner settles a dispute: `taskId` is the subtask holding it or the top-level task it
 * belongs to. `accept` finishes the subtask with QA's objections kept on it; `rework` sends it
 * back to its author for another round, QA's notes and the owner's own word with it. Refusals:
 * `no_dispute` (nothing of that task waits for a decision).
 */
export function settleDispute(world: World, taskId: string, input: SettleInput, res: StepResult): Task {
  const own = world.tasks.find((t) => t.id === taskId);
  const task = own ? disputedTask(world, own) : null;
  if (!task?.dispute) throw new CommandError('no_dispute', 'No review dispute waits for a decision here');
  const dispute = task.dispute;
  const note = (input.note ?? '').trim().slice(0, MAX_DISPUTE_NOTES);
  task.dispute = null;
  task.waiting = null;
  if (input.decision === 'accept') {
    task.reviewNotes = dispute.notes || task.reviewNotes;
    pushAgentLog(world, {
      taskId: task.id,
      agentId: null,
      kind: 'review',
      text: `${ACCEPTED_AS_IS}${note ? `: ${note}` : ''}`.slice(0, 500),
    });
    pushEvent(
      world,
      { kind: 'dispute_settled', taskId: task.id, key: 'ev.dispute_accepted', params: { task: task.title } },
      res.events,
    );
    completeRealTask(world, task, res);
  } else {
    // Another round, as QA's rejection would have given: the author redoes it with every note.
    task.status = 'backlog';
    task.reworks += 1;
    task.progress = Math.round(task.effort * BALANCE.reworkProgressKept);
    task.reviewProgress = 0;
    task.reviewerId = null;
    task.reviewNotes =
      [dispute.notes, note ? `The owner adds: ${note}` : ''].filter(Boolean).join('\n') || task.reviewNotes;
    world.stats.reworks += 1;
    const author = world.agents.find((a) => a.id === task.assigneeId);
    if (author) {
      author.record.reworks += 1;
      const short = (note || dispute.notes).slice(0, 200);
      if (short) author.record.reworkNotes = [short, ...author.record.reworkNotes].slice(0, MAX_REWORK_NOTES);
    }
    // For the task's report: the owner sent it back, with QA's objections or their own word.
    pushAgentLog(world, {
      taskId: task.id,
      agentId: null,
      kind: 'review',
      text: `${OWNER_REWORK_PREFIX}${note || dispute.notes}`.slice(0, 500),
    });
    pushEvent(
      world,
      { kind: 'dispute_settled', taskId: task.id, key: 'ev.dispute_rework', params: { task: task.title } },
      res.events,
    );
  }
  const parent = world.tasks.find((t) => t.id === task.parentId);
  if (parent) {
    // Another round is the owner's round, as a review's «send back» is: the task's report counts
    // it as the owner's and not QA's (`taskReport`, which subtracts the owner-prefixed lines).
    if (input.decision === 'rework') parent.reworks += 1;
    const children = world.tasks.filter((t) => t.parentId === parent.id);
    const done = children.filter((c) => c.status === 'done').length;
    parent.progress = Math.round((parent.effort * done) / children.length);
  }
  return task;
}
