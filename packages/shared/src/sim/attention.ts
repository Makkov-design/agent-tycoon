import type { Line, Task, World } from '../types';
import { awaitsAnswer } from './question';
import { lostOut } from './recovery';

/**
 * What waits for the owner: `blocked`, `pr`, `pause`, `plan` (a plan waits for approval,
 * milestone 13), `review` (finished work waits for the owner's review, milestone 14),
 * `question` (an agent asked something, milestone 15) and `dispute` (QA sent a subtask back
 * `MAX_REVIEW_ROUNDS` times and still objects, decision 55).
 */
export type AttentionKind = 'blocked' | 'pr' | 'pause' | 'plan' | 'review' | 'question' | 'dispute';

/**
 * How the office shows an item. `answer`: someone waits for the owner's answer or decision
 * (the scene draws "?" over the agent). `stuck`: work stopped and needs the owner (the scene
 * draws "!"). `look`: something is ready to look at when the owner has time; it never
 * interrupts.
 */
export type AttentionUrgency = 'answer' | 'stuck' | 'look';

export const ATTENTION_URGENCY: Record<AttentionKind, AttentionUrgency> = {
  question: 'answer',
  dispute: 'answer',
  plan: 'answer',
  review: 'answer',
  pause: 'stuck',
  blocked: 'stuck',
  pr: 'look',
};

export interface AttentionItem {
  /** Stable while the item lasts: `<kind>:<task id>`, or `pause`. */
  id: string;
  kind: AttentionKind;
  urgency: AttentionUrgency;
  /** The top-level task the item is about; null for a pause. */
  taskId: string | null;
  /** The agent whose work waits, when there is one; the scene draws its badge over them. */
  agentId: string | null;
  /** Wall-clock ms since the epoch when the waiting began; null when unknown (older saves). */
  since: number | null;
  /** Why it waits, as an i18n key under `attention.` with its params. */
  reason: Line;
  /**
   * What takes it off the list (decision 55): the owner's answer, approval, retry, a look at the
   * PR, the limit's reset. As an i18n key under `attention.until.` with its params.
   */
  until: Line;
}

const URGENCY_ORDER: AttentionUrgency[] = ['answer', 'stuck', 'look'];

/**
 * The needs-you list, in the order the owner should handle it: a pause first (nothing moves
 * until it ends), then the items someone waits an answer for, then stuck work, then work to
 * look at; inside each group the longest waiting first. Real mode only: the demo returns an
 * empty list, since nothing in it waits for a person.
 */
export function attentionItems(world: World): AttentionItem[] {
  if (world.settings.mode !== 'real') return [];
  const items: AttentionItem[] = [];
  const children = new Map<string, Task[]>();
  for (const task of world.tasks) {
    if (task.parentId === null) continue;
    const list = children.get(task.parentId);
    if (list) list.push(task);
    else children.set(task.parentId, [task]);
  }
  for (const task of world.tasks) {
    if (task.parentId !== null) continue;
    const asking =
      task.status === 'done' ? undefined : [task, ...(children.get(task.id) ?? [])].find(awaitsAnswer);
    if (asking?.question) {
      items.push({
        id: `question:${task.id}`,
        kind: 'question',
        urgency: ATTENTION_URGENCY.question,
        taskId: task.id,
        agentId: asking.question.agentId,
        since: asking.question.since,
        reason: { key: 'attention.question', params: { question: asking.question.text.slice(0, 140) } },
        until: { key: 'attention.until.question' },
      });
      continue;
    }
    const disputed =
      task.status === 'done' ? undefined : [task, ...(children.get(task.id) ?? [])].find((t) => t.dispute);
    if (disputed?.dispute) {
      const dispute = disputed.dispute;
      items.push({
        id: `dispute:${task.id}`,
        kind: 'dispute',
        urgency: ATTENTION_URGENCY.dispute,
        taskId: task.id,
        agentId: dispute.reviewerId,
        since: dispute.since,
        reason: {
          key: 'attention.dispute',
          params: {
            notes: dispute.notes.slice(0, 140),
            rounds: dispute.rounds,
            bugs: dispute.bugs,
            count: dispute.rounds,
          },
        },
        until: { key: 'attention.until.dispute' },
      });
    } else if (task.plan && task.status !== 'done') {
      items.push({
        id: `plan:${task.id}`,
        kind: 'plan',
        urgency: ATTENTION_URGENCY.plan,
        taskId: task.id,
        agentId: task.plan.agentId,
        since: task.waiting?.since ?? null,
        reason: { key: 'attention.plan', params: { steps: task.plan.steps.length } },
        until: { key: 'attention.until.plan' },
      });
    } else if (task.ownerReview === 'waiting' && task.status !== 'done') {
      items.push({
        id: `review:${task.id}`,
        kind: 'review',
        urgency: ATTENTION_URGENCY.review,
        taskId: task.id,
        agentId: task.waiting?.agentId ?? null,
        since: task.waiting?.since ?? null,
        // Says the check passed only when one did: none may have run (checks off, none found).
        reason: {
          key: task.check?.state === 'passed' ? 'attention.review' : 'attention.review_unchecked',
          params: { files: task.files.length, check: task.check?.state ?? 'none' },
        },
        until: { key: 'attention.until.review' },
      });
    } else if (task.status !== 'done') {
      const stuck = [task, ...(children.get(task.id) ?? [])].filter((t) => t.blocked);
      if (stuck.length === 0) continue;
      const first = stuck.reduce((a, b) => (sinceOf(b) < sinceOf(a) ? b : a));
      items.push({
        id: `blocked:${task.id}`,
        kind: 'blocked',
        urgency: ATTENTION_URGENCY.blocked,
        taskId: task.id,
        agentId: first.waiting?.agentId ?? null,
        since: first.waiting?.since ?? null,
        // Stuck because the app closed under the work (decision 53), or because the agents failed.
        reason: {
          key: lostOut(first) ? 'attention.blocked_lost' : 'attention.blocked',
          params: { subtasks: stuck.length },
        },
        until: { key: 'attention.until.blocked' },
      });
    } else if (task.prUrl && task.waiting) {
      items.push({
        id: `pr:${task.id}`,
        kind: 'pr',
        urgency: ATTENTION_URGENCY.pr,
        taskId: task.id,
        agentId: task.waiting.agentId,
        since: task.waiting.since,
        reason: { key: 'attention.pr', params: { ci: task.ci?.state ?? 'none' } },
        until: { key: 'attention.until.pr' },
      });
    }
  }
  items.sort(
    (a, b) =>
      URGENCY_ORDER.indexOf(a.urgency) - URGENCY_ORDER.indexOf(b.urgency) ||
      compare(a.since ?? -Infinity, b.since ?? -Infinity),
  );
  const pause = world.agentPause;
  if (pause)
    items.unshift({
      id: 'pause',
      kind: 'pause',
      urgency: ATTENTION_URGENCY.pause,
      taskId: null,
      agentId: null,
      since: pause.since,
      reason: { key: 'attention.pause', params: { limit: pause.kind } },
      // A login pause ends with the login, the budget's with the day or a raised budget, a
      // subscription limit's with its reset (the UI puts the time next to it).
      until: {
        key:
          pause.kind === 'auth'
            ? 'attention.until.pause_auth'
            : pause.kind === 'budget'
              ? 'attention.until.pause_budget'
              : 'attention.until.pause',
      },
    });
  return items;
}

function compare(a: number, b: number): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Unknown start times count as the oldest. */
function sinceOf(task: Task): number {
  return task.waiting?.since ?? -Infinity;
}
