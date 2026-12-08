import { describe, expect, it } from 'vitest';
import {
  acceptWork,
  agentStatus,
  attentionItems,
  changesMessage,
  createTask,
  createWorld,
  emptyResult,
  enterOwnerReview,
  migrateWorld,
  readSave,
  requestChanges,
} from '../src';
import type { Task, World } from '../src';

function realWorld(): World {
  return createWorld({
    seed: 7,
    settings: { mode: 'real', repoPath: '/tmp/repo', repoName: 'repo', runner: 'fake' },
  });
}

function code(run: () => unknown): string | undefined {
  try {
    run();
  } catch (err) {
    return (err as { code?: string }).code;
  }
  return undefined;
}

/** A task with two finished subtasks by two developers, waiting for the owner's review. */
function finished(world: World): { task: Task; first: Task; second: Task } {
  const task = createTask(world, { title: 'Settings page' });
  const first = createTask(world, { title: 'Form', role: 'developer', parentId: task.id });
  const second = createTask(world, { title: 'Wiring', role: 'developer', parentId: task.id });
  const [a, b] = world.agents;
  first.assigneeId = a!.id;
  second.assigneeId = b!.id;
  first.files = [{ path: 'src/form.ts', additions: 10, deletions: 0, status: 'added' }];
  second.files = [
    { path: 'src/form.ts', additions: 2, deletions: 1, status: 'modified' },
    { path: 'src/api.ts', additions: 5, deletions: 0, status: 'added' },
  ];
  for (const child of [first, second]) {
    child.status = 'done';
    a!.record.accepted += child === first ? 1 : 0;
    a!.record.firstTime += child === first ? 1 : 0;
    b!.record.accepted += child === second ? 1 : 0;
    b!.record.firstTime += child === second ? 1 : 0;
  }
  world.stats.tasksDone = 2;
  task.status = 'in_progress';
  task.files = [...first.files, ...second.files];
  enterOwnerReview(world, task, b!.id, 1_000, emptyResult());
  return { task, first, second };
}

describe("the owner's review", () => {
  it('puts finished work on the needs-you list as a review item', () => {
    const world = realWorld();
    const { task } = finished(world);
    expect(task).toMatchObject({ status: 'review', ownerReview: 'waiting' });
    expect(attentionItems(world)).toEqual([
      {
        id: `review:${task.id}`,
        kind: 'review',
        urgency: 'answer',
        taskId: task.id,
        agentId: world.agents[1]!.id,
        since: 1_000,
        reason: { key: 'attention.review_unchecked', params: { files: 3, check: 'none' } },
        until: { key: 'attention.until.review' },
      },
    ]);
    expect(world.log.at(-1)).toMatchObject({ kind: 'work_ready', taskId: task.id });
    // It says the check passed only when one did.
    task.check = { command: 'npm test', state: 'passed', exitCode: 0, output: '', at: 1, durationMs: 1 };
    expect(attentionItems(world)[0]!.reason).toEqual({
      key: 'attention.review',
      params: { files: 3, check: 'passed' },
    });
  });

  it('accepts it once, and refuses what does not wait for a review', () => {
    const world = realWorld();
    const { task, first } = finished(world);
    expect(code(() => acceptWork(world, first.id, emptyResult()))).toBe('no_review');
    acceptWork(world, task.id, emptyResult());
    expect(task).toMatchObject({ ownerReview: 'accepted', waiting: null });
    expect(attentionItems(world)).toEqual([]);
    expect(code(() => acceptWork(world, task.id, emptyResult()))).toBe('no_review');
    expect(code(() => requestChanges(world, task.id, { note: 'x' }, emptyResult()))).toBe('no_review');
  });

  it('sends each comment to the subtask that changed the file last, and the note with them', () => {
    const world = realWorld();
    const { task, first, second } = finished(world);
    const [a, b] = world.agents;
    expect(code(() => requestChanges(world, task.id, { comments: [], note: '  ' }, emptyResult()))).toBe(
      'empty_review',
    );
    requestChanges(
      world,
      task.id,
      {
        comments: [
          { path: 'src/api.ts', line: 4, text: 'Handle the 404' },
          { path: 'src/form.ts', line: null, text: 'Too long' },
        ],
        note: 'Almost there',
      },
      emptyResult(),
    );
    // Both files were last changed by the second subtask; the first stays done.
    expect(first.status).toBe('done');
    expect(second).toMatchObject({ status: 'backlog', reworks: 1, assigneeId: b!.id, completedAt: null });
    expect(second.reviewNotes).toBe(
      changesMessage(
        [
          { path: 'src/api.ts', line: 4, text: 'Handle the 404' },
          { path: 'src/form.ts', line: null, text: 'Too long' },
        ],
        'Almost there',
      ),
    );
    expect(second.reviewNotes).toContain('- src/api.ts:4: Handle the 404');
    expect(second.reviewNotes).toContain('- src/form.ts: Too long');
    // The work no longer counts as accepted, let alone the first time.
    expect(b!.record).toMatchObject({
      accepted: 0,
      firstTime: 0,
      reworks: 1,
      reworkNotes: ['Almost there; Handle the 404; Too long'],
    });
    expect(a!.record).toMatchObject({ accepted: 1, firstTime: 1, reworks: 0 });
    expect(world.stats.tasksDone).toBe(1);
    expect(task).toMatchObject({ status: 'in_progress', ownerReview: null, waiting: null, reworks: 1 });
    expect(attentionItems(world)).toEqual([]);
    expect(world.log.at(-1)).toMatchObject({ kind: 'changes_requested', params: { count: 2 } });
  });

  it('sends a comment on a file both changed to the one that finished last', () => {
    const world = realWorld();
    const { task, first, second } = finished(world);
    // The first subtask was reworked after the second one: its edit of the file is the latest.
    first.completedAt = 20;
    second.completedAt = 10;
    requestChanges(
      world,
      task.id,
      { comments: [{ path: 'src/form.ts', line: 1, text: 'Again' }] },
      emptyResult(),
    );
    expect(first.status).toBe('backlog');
    expect(second.status).toBe('done');
  });

  it('sends a note alone, or comments on unknown files, to the last subtask', () => {
    const world = realWorld();
    const { task, first, second } = finished(world);
    requestChanges(
      world,
      task.id,
      { comments: [{ path: 'docs/nowhere.md', line: 1, text: 'Add docs' }] },
      emptyResult(),
    );
    expect(first.status).toBe('done');
    expect(second.status).toBe('backlog');
    expect(second.reviewNotes).not.toContain("The owner's note");
  });
});

describe('check status', () => {
  it('shows a red check under the agent fixing it, until it is stuck', () => {
    const world = realWorld();
    const task = createTask(world, { title: 'Form', role: 'developer' });
    const agent = world.agents.find((a) => a.role === 'developer')!;
    task.assigneeId = agent.id;
    task.check = { command: 'npm test', state: 'failed', exitCode: 1, output: 'x', at: 0, durationMs: 5 };
    expect(agentStatus(world, agent, 0)).toEqual([
      { key: 'status.check_red', params: { task: 'Form' }, tone: 'warn' },
    ]);
    task.blocked = true;
    task.waiting = { since: 0, agentId: agent.id };
    expect(agentStatus(world, agent, 0).map((l) => l.key)).toEqual(['status.stuck']);
  });
});

describe('saves of version 14', () => {
  it('migrates a version-13 world with no checks and no owner review', () => {
    const world = realWorld();
    const old = JSON.parse(JSON.stringify(world)) as Record<string, unknown> & World;
    old.version = 13;
    for (const t of old.tasks as unknown as Record<string, unknown>[]) {
      delete t.check;
      delete t.ownerReview;
    }
    const agents = old.settings.agents as unknown as Record<string, unknown>;
    delete agents.checkCommand;
    delete agents.autoAccept;
    delete (old.settings as unknown as Record<string, unknown>).checkDetected;
    const migrated = migrateWorld(old);
    expect(migrated.settings.agents).toMatchObject({ checkCommand: null, autoAccept: false });
    expect(migrated.settings.checkDetected).toBeNull();
    expect(migrated.tasks.every((t) => t.check === null && t.ownerReview === null)).toBe(true);
  });

  it('refuses a save whose check or review state the office cannot show', () => {
    const world = realWorld();
    const task = createTask(world, { title: 'Form' });
    task.check = { command: 'npm test', state: 'passed', exitCode: 0, output: '', at: 1, durationMs: 1 };
    expect(readSave(JSON.parse(JSON.stringify(world))).tasks.at(-1)!.check?.state).toBe('passed');
    const bad = JSON.parse(JSON.stringify(world)) as World;
    (bad.tasks.at(-1)!.check as unknown as Record<string, unknown>).state = 'green';
    expect(code(() => readSave(bad))).toBe('save_invalid');
    const review = JSON.parse(JSON.stringify(world)) as World;
    (review.tasks.at(-1) as unknown as Record<string, unknown>).ownerReview = 'maybe';
    expect(code(() => readSave(review))).toBe('save_invalid');
  });
});
