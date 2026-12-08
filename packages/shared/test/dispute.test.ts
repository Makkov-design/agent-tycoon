import { describe, expect, it } from 'vitest';
import {
  ACCEPTED_AS_IS,
  BALANCE,
  CommandError,
  MAX_REVIEW_ROUNDS,
  OWNER_REWORK_PREFIX,
  WORLD_VERSION,
  assignRealTask,
  attentionItems,
  createTask,
  createWorld,
  disputedTask,
  emptyResult,
  finishRealReview,
  migrateWorld,
  noteRealProgress,
  readSave,
  settleDispute,
  startRealReview,
  submitRealTask,
  taskReport,
} from '../src';
import type { Agent, Role, StepResult, Task, World } from '../src';

function realWorld(): World {
  return createWorld({
    seed: 7,
    settings: { mode: 'real', repoPath: '/tmp/repo', repoName: 'repo', runner: 'fake' },
  });
}

function agentOf(world: World, role: Role): Agent {
  const agent = world.agents.find((a) => a.role === role)!;
  agent.activity = 'idle';
  agent.taskId = null;
  return agent;
}

function codeOf(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (e) {
    return e instanceof CommandError ? e.code : String(e);
  }
}

/** A subtask QA sent back `MAX_REVIEW_ROUNDS` times and, at 5 s, rejected once more. */
function disputed(world: World): { parent: Task; child: Task; qa: Agent; dev: Agent; opened: StepResult } {
  const parent = createTask(world, { title: 'Fix login' });
  parent.status = 'in_progress';
  const child = createTask(world, { title: 'Null check', parentId: parent.id });
  const qa = agentOf(world, 'qa');
  const dev = agentOf(world, 'developer');
  const reject = (notes: string, now: number) => {
    const res = emptyResult();
    assignRealTask(world, child, dev, res);
    noteRealProgress(child, dev, 'Write');
    submitRealTask(world, child, dev, 'try', 0, res);
    startRealReview(world, child, qa, res);
    finishRealReview(world, child, qa, { approve: false, bugs: 2, notes, costUsd: 0 }, res, now);
    return res;
  };
  for (let round = 1; round <= MAX_REVIEW_ROUNDS; round++)
    reject(`round ${round}: no null check`, round * 1_000);
  expect(child).toMatchObject({ status: 'backlog', reworks: MAX_REVIEW_ROUNDS, dispute: null });
  const opened = reject('still no null check', 5_000);
  return { parent, child, qa, dev, opened };
}

describe('a review dispute (decision 55)', () => {
  it('opens when QA still objects after the rounds allowed, instead of accepting in silence', () => {
    const world = realWorld();
    const { parent, child, qa, opened } = disputed(world);
    expect(child).toMatchObject({
      status: 'review',
      reviewerId: null,
      reworks: 2,
      reviewNotes: 'still no null check',
    });
    expect(child.dispute).toEqual({
      notes: 'still no null check',
      bugs: 2,
      reviewerId: qa.id,
      since: 5_000,
      rounds: 2,
    });
    expect(child.waiting).toEqual({ since: 5_000, agentId: qa.id });
    // QA is free, its finding counted, and the feed says the decision is the owner's.
    expect(qa).toMatchObject({
      taskId: null,
      activity: 'idle',
      say: { key: 'say.qa.found', params: { bugs: 2 } },
    });
    expect(world.stats.bugsCaught).toBe(6);
    expect(opened.events.at(-1)).toMatchObject({
      kind: 'dispute_opened',
      agentId: qa.id,
      taskId: child.id,
      key: 'ev.dispute_opened',
      params: { task: 'Null check', bugs: 2 },
    });
    expect(disputedTask(world, parent)).toBe(child);
    expect(disputedTask(world, child)).toBe(child);
    // On the needs-you list as something to answer, with QA's objections and the way off the list.
    expect(attentionItems(world)).toEqual([
      {
        id: `dispute:${parent.id}`,
        kind: 'dispute',
        urgency: 'answer',
        taskId: parent.id,
        agentId: qa.id,
        since: 5_000,
        reason: {
          key: 'attention.dispute',
          params: { notes: 'still no null check', rounds: 2, bugs: 2, count: 2 },
        },
        until: { key: 'attention.until.dispute' },
      },
    ]);
  });

  it('accepted as it is: the subtask is done, QA’s objections stay on it, the owner’s word in the log', () => {
    const world = realWorld();
    const { parent, child, dev } = disputed(world);
    const res = emptyResult();
    expect(settleDispute(world, parent.id, { decision: 'accept', note: '  Ship it  ' }, res)).toBe(child);
    expect(child).toMatchObject({
      status: 'done',
      dispute: null,
      waiting: null,
      reviewNotes: 'still no null check',
    });
    expect(world.agentLog.at(-1)).toMatchObject({
      taskId: child.id,
      agentId: null,
      kind: 'review',
      text: `${ACCEPTED_AS_IS}: Ship it`,
    });
    expect(res.events.map((e) => e.kind)).toEqual(['dispute_settled', 'task_done']);
    expect(res.events[0]).toMatchObject({ key: 'ev.dispute_accepted', params: { task: 'Null check' } });
    // Accepted after two rounds: not first time; the parent moves on.
    expect(dev.record).toMatchObject({ accepted: 1, firstTime: 0, reworks: 2 });
    expect(parent.progress).toBe(parent.effort);
    expect(attentionItems(world)).toEqual([]);
    expect(codeOf(() => settleDispute(world, parent.id, { decision: 'accept' }, emptyResult()))).toBe(
      'no_dispute',
    );
    expect(codeOf(() => settleDispute(world, 'nope', { decision: 'accept' }, emptyResult()))).toBe(
      'no_dispute',
    );
  });

  it('another round: back to the author with QA’s notes and the owner’s word, and the next rejection comes back', () => {
    const world = realWorld();
    const { parent, child, qa, dev } = disputed(world);
    const res = emptyResult();
    expect(settleDispute(world, child.id, { decision: 'rework', note: 'Mind the null case' }, res)).toBe(
      child,
    );
    expect(child).toMatchObject({
      status: 'backlog',
      reworks: 3,
      progress: Math.round(child.effort * BALANCE.reworkProgressKept),
      reviewProgress: 0,
      reviewerId: null,
      dispute: null,
      waiting: null,
      reviewNotes: 'still no null check\nThe owner adds: Mind the null case',
    });
    expect(world.stats.reworks).toBe(3);
    // The dispute itself was no rework of the author's; the owner's round is one.
    expect(dev.record).toMatchObject({
      reworks: 3,
      reworkNotes: ['Mind the null case', 'round 2: no null check', 'round 1: no null check'],
    });
    expect(world.agentLog.at(-1)).toMatchObject({
      kind: 'review',
      text: `${OWNER_REWORK_PREFIX}Mind the null case`,
    });
    expect(res.events.map((e) => e.kind)).toEqual(['dispute_settled']);
    expect(res.events[0]).toMatchObject({ key: 'ev.dispute_rework' });
    expect(parent.progress).toBe(0);
    expect(attentionItems(world)).toEqual([]);
    // The task's report counts the round as the owner's, not QA's.
    expect(parent.reworks).toBe(1);
    expect(taskReport(world, parent.id)?.reworks).toEqual({ qa: 2, owner: 1 });

    // QA rejects once more: the owner decides again, with the rounds so far.
    const again = emptyResult();
    assignRealTask(world, child, dev, again);
    noteRealProgress(child, dev, 'Write');
    submitRealTask(world, child, dev, 'try', 0, again);
    startRealReview(world, child, qa, again);
    finishRealReview(
      world,
      child,
      qa,
      { approve: false, bugs: 1, notes: 'nearly', costUsd: 0 },
      again,
      9_000,
    );
    expect(child.dispute).toMatchObject({ notes: 'nearly', bugs: 1, since: 9_000, rounds: 3 });
    // A round without a word of the owner's carries QA's objections as they are.
    settleDispute(world, parent.id, { decision: 'rework' }, emptyResult());
    expect(child.reviewNotes).toBe('nearly');
    expect(world.agentLog.at(-1)).toMatchObject({ text: `${OWNER_REWORK_PREFIX}nearly` });
    expect(dev.record.reworkNotes[0]).toBe('nearly');
    expect(taskReport(world, parent.id)?.reworks).toEqual({ qa: 2, owner: 2 });
  });

  it('an older save has no dispute waiting', () => {
    const world = realWorld();
    const task = createTask(world, { title: 'Old' });
    const old = JSON.parse(JSON.stringify(world)) as World;
    old.version = 21;
    for (const t of old.tasks) delete (t as Partial<Task>).dispute;
    const migrated = migrateWorld(old);
    expect(migrated.version).toBe(WORLD_VERSION);
    expect(migrated.tasks.find((t) => t.id === task.id)?.dispute).toBeNull();
  });

  it('reads a save with a dispute waiting, and refuses one the owner could not settle', () => {
    const world = realWorld();
    const task = createTask(world, { title: 'Disputed' });
    task.dispute = { notes: 'no null check', bugs: 1, reviewerId: null, since: 9_000, rounds: 3 };
    const file = JSON.parse(JSON.stringify(world)) as World;
    expect(readSave(file).tasks.find((t) => t.id === task.id)?.dispute).toEqual(task.dispute);
    const broken = (change: (t: Record<string, unknown>) => void) => {
      const copy = JSON.parse(JSON.stringify(file)) as World;
      change(copy.tasks.find((t) => t.id === task.id) as unknown as Record<string, unknown>);
      try {
        readSave(copy);
      } catch (err) {
        return (err as { code?: string }).code;
      }
      return undefined;
    };
    expect(broken((t) => delete t.dispute)).toBe('save_invalid');
    expect(broken((t) => (t.dispute = { notes: 'x', bugs: 1 }))).toBe('save_invalid');
    expect(broken((t) => ((t.dispute as Record<string, unknown>).rounds = '3'))).toBe('save_invalid');
    expect(broken((t) => (t.dispute = null))).toBeUndefined();
  });
});
