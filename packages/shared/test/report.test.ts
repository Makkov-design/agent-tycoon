import { describe, expect, it } from 'vitest';
import {
  awaySummary,
  BALANCE,
  completeRealTask,
  createTask,
  createWorld,
  emptyResult,
  enterOwnerReview,
  logReal,
  pushEvent,
  requestChanges,
  spend,
  taskReport,
} from '../src';
import type { World } from '../src';

function realWorld(): World {
  return createWorld({
    seed: 7,
    settings: { mode: 'real', repoPath: '/tmp/repo', repoName: 'repo', runner: 'fake' },
  });
}

function mark(world: World): { eventId: number; costUsd: number } {
  return { eventId: world.log.at(-1)?.id ?? 0, costUsd: world.stats.costUsd };
}

describe('while you were away', () => {
  it('says nothing happened when nothing did', () => {
    const world = realWorld();
    expect(awaySummary(world, mark(world))).toEqual({
      events: 0,
      complete: true,
      finished: [],
      problems: { errors: 0, checksFailed: 0, reworks: 0, changesRequested: 0, paused: 0 },
      problemEvents: [],
      waiting: [],
      spentUsd: 0,
    });
  });

  it('lists what finished, what went wrong, what waits and what it cost since the visit', () => {
    const world = realWorld();
    const before = createTask(world, { title: 'Before the visit' });
    completeRealTask(world, before, emptyResult());
    const visit = mark(world);
    // Overnight: one task ships, another breaks twice and gets stuck.
    const shipped = createTask(world, { title: 'Dark theme' });
    const child = createTask(world, { title: 'Colours', role: 'developer', parentId: shipped.id });
    completeRealTask(world, child, emptyResult());
    shipped.prUrl = 'https://example.test/pr/1';
    completeRealTask(world, shipped, emptyResult());
    const broken = createTask(world, { title: 'Login' });
    pushEvent(world, { kind: 'check_failed', taskId: broken.id, key: 'ev.check_failed' });
    pushEvent(world, { kind: 'agent_error', taskId: broken.id, key: 'ev.agent_error' });
    broken.blocked = true;
    broken.waiting = { since: 5, agentId: null };
    spend(world, 1.25);
    const summary = awaySummary(world, visit);
    expect(summary.finished).toEqual([
      { taskId: shipped.id, title: 'Dark theme', prUrl: 'https://example.test/pr/1', ci: null },
    ]);
    expect(summary.problems).toMatchObject({ errors: 1, checksFailed: 1 });
    expect(summary.problemEvents.map((e) => e.kind)).toEqual(['check_failed', 'agent_error']);
    expect(summary.waiting.map((i) => [i.kind, i.taskId])).toEqual([['blocked', broken.id]]);
    expect(summary.spentUsd).toBeCloseTo(1.25);
    expect(summary.complete).toBe(true);
    // Without the visit's spend nothing is said about money.
    expect(awaySummary(world, { ...visit, costUsd: null }).spentUsd).toBeNull();
  });

  it('says so when the log no longer reaches back to the visit', () => {
    const world = realWorld();
    const visit = mark(world);
    for (let i = 0; i < BALANCE.maxLog + 5; i++)
      pushEvent(world, { kind: 'task_created', key: 'ev.task_created' });
    world.log.splice(0, world.log.length - BALANCE.maxLog);
    expect(awaySummary(world, visit)).toMatchObject({ complete: false, events: BALANCE.maxLog });
    expect(awaySummary(world, mark(world)).complete).toBe(true);
  });
});

describe('the report of a task', () => {
  it('tells its story: subtasks, reworks and why, checks, cost and links', () => {
    const world = realWorld();
    const [dev, qa] = [
      world.agents.find((a) => a.role === 'developer')!,
      world.agents.find((a) => a.role === 'qa') ?? null,
    ];
    const task = createTask(world, { title: 'Settings page' });
    const form = createTask(world, { title: 'Form', role: 'developer', parentId: task.id });
    form.assigneeId = dev.id;
    form.costUsd = 0.4;
    form.usage = { ...form.usage, inputTokens: 100, outputTokens: 20, runs: 3 };
    form.files = [{ path: 'src/form.ts', additions: 12, deletions: 2, status: 'modified' }];
    form.check = { command: 'npm test', state: 'passed', exitCode: 0, output: '', at: 1, durationMs: 1 };
    task.costUsd = 0.1;
    task.usage = { ...task.usage, inputTokens: 10, outputTokens: 5, runs: 1 };
    logReal(world, form, dev, 'error', 'check failed (exit 1):\nboom');
    logReal(world, form, qa, 'review', 'rework: handle empty input');
    form.reworks = 1;
    logReal(world, form, dev, 'result', 'check passed in 3 s');
    form.status = 'done';
    enterOwnerReview(world, task, dev.id, 0, emptyResult());
    requestChanges(world, task.id, { note: 'Use the shared button' }, emptyResult());
    const report = taskReport(world, form.id)!;
    expect(report).toMatchObject({
      taskId: task.id,
      title: 'Settings page',
      status: 'in_progress',
      costUsd: 0.5,
      tokens: { input: 110, output: 25 },
      runs: 4,
      reworks: { qa: 1, owner: 1 },
      checks: { passed: 1, failed: 1 },
      files: 1,
      additions: 12,
      deletions: 2,
      prUrl: null,
    });
    expect(report.subtasks).toEqual([
      expect.objectContaining({
        taskId: form.id,
        authorId: dev.id,
        authorName: dev.name,
        reworks: 2,
        files: 1,
        additions: 12,
      }),
    ]);
    expect(report.reasons.map((r) => [r.by, r.text])).toEqual([
      ['qa', 'handle empty input'],
      ['owner', 'Use the shared button'],
    ]);
    // A note with line comments keeps both as the reason.
    task.status = 'done';
    form.status = 'done';
    enterOwnerReview(world, task, dev.id, 0, emptyResult());
    requestChanges(
      world,
      task.id,
      { note: 'See the comments', comments: [{ path: 'src/form.ts', line: 3, text: 'Trim the input' }] },
      emptyResult(),
    );
    expect(taskReport(world, task.id)!.reasons.at(-1)).toMatchObject({
      by: 'owner',
      text: 'See the comments; Trim the input',
    });
    world.agentLog = world.agentLog.filter((e) => !e.text.startsWith('owner: '));
    task.reworks = 1;
    // Without the owner's line (trimmed, or from an older build) QA's share is unknown, not guessed.
    world.agentLog = world.agentLog.filter((e) => !e.text.startsWith('owner: '));
    expect(taskReport(world, task.id)!.reworks).toEqual({ qa: null, owner: 1 });
  });

  it('counts a finished task once, and knows nothing of a task that is gone', () => {
    const world = realWorld();
    const task = createTask(world, { title: 'Docs' });
    const child = createTask(world, { title: 'Write', role: 'developer', parentId: task.id });
    child.costUsd = 0.3;
    completeRealTask(world, child, emptyResult());
    task.costUsd = 0.3 + 0.05; // finalize adds the children's cost into the parent
    completeRealTask(world, task, emptyResult());
    expect(taskReport(world, task.id)).toMatchObject({ status: 'done', costUsd: 0.35 });
    expect(taskReport(world, 'nope')).toBeNull();
  });
});
