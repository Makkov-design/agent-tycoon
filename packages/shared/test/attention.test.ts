import { describe, expect, it } from 'vitest';
import { attentionItems, cancelTask, createTask, createWorld, dismissAttention, migrateWorld } from '../src';
import type { Task, World } from '../src';

function realWorld(): World {
  return createWorld({
    seed: 7,
    settings: { mode: 'real', repoPath: '/tmp/repo', repoName: 'repo', runner: 'fake' },
  });
}

function shipped(world: World, title: string, since: number): Task {
  const task = createTask(world, { title });
  task.status = 'done';
  task.prUrl = `https://example.test/pull/${task.id}`;
  task.waiting = { since, agentId: null };
  return task;
}

describe('the needs-you list', () => {
  it('is empty in the demo, where nothing waits for a person', () => {
    const world = createWorld({ seed: 7 });
    const task = createTask(world, { title: 'Stuck' });
    task.blocked = true;
    expect(attentionItems(world)).toEqual([]);
  });

  it('puts a pause first, then stuck work, then pull requests, the longest waiting first', () => {
    const world = realWorld();
    const late = shipped(world, 'Late PR', 3_000);
    const early = shipped(world, 'Early PR', 1_000);
    const parent = createTask(world, { title: 'Parent' });
    const child = createTask(world, { title: 'Child', parentId: parent.id });
    child.blocked = true;
    child.waiting = { since: 5_000, agentId: 'a1' };
    world.agentPause = { kind: 'auth', resumeAt: 9_000, exact: false, since: 8_000, detail: null };

    const items = attentionItems(world);
    expect(items.map((i) => i.id)).toEqual([
      'pause',
      `blocked:${parent.id}`,
      `pr:${early.id}`,
      `pr:${late.id}`,
    ]);
    expect(items[0]).toMatchObject({ urgency: 'stuck', since: 8_000, reason: { params: { limit: 'auth' } } });
    // A stuck subtask is reported on the task the owner created, with the agent who failed it.
    expect(items[1]).toMatchObject({
      kind: 'blocked',
      urgency: 'stuck',
      taskId: parent.id,
      agentId: 'a1',
      since: 5_000,
    });
    expect(items[2]).toMatchObject({
      kind: 'pr',
      urgency: 'look',
      reason: { key: 'attention.pr', params: { ci: 'none' } },
    });
    // Each says what takes it off the list (decision 55): a login pause ends with the login.
    expect(items.map((i) => i.until.key)).toEqual([
      'attention.until.pause_auth',
      'attention.until.blocked',
      'attention.until.pr',
      'attention.until.pr',
    ]);
  });

  it('says how a pause ends: with the login, the budget, or the limit itself', () => {
    const world = realWorld();
    const pause = { resumeAt: 9_000, exact: true, since: 8_000, detail: null };
    world.agentPause = { ...pause, kind: 'budget' };
    expect(attentionItems(world)[0]?.until).toEqual({ key: 'attention.until.pause_budget' });
    world.agentPause = { ...pause, kind: 'five_hour' };
    expect(attentionItems(world)[0]?.until).toEqual({ key: 'attention.until.pause' });
  });

  it('drops a pull request once the owner has seen it, and stuck work only when it is retried', () => {
    const world = realWorld();
    const done = shipped(world, 'PR', 1_000);
    const stuck = createTask(world, { title: 'Stuck' });
    stuck.blocked = true;
    stuck.waiting = { since: 2_000, agentId: null };

    dismissAttention(world, done.id);
    dismissAttention(world, stuck.id);
    expect(attentionItems(world).map((i) => i.id)).toEqual([`blocked:${stuck.id}`]);
    cancelTask(world, stuck.id);
    expect(attentionItems(world)).toEqual([]);
  });

  it('keeps what an older save showed, with no known start time', () => {
    const world = realWorld();
    const done = shipped(world, 'PR', 1_000);
    const stuck = createTask(world, { title: 'Stuck' });
    stuck.blocked = true;
    const quiet = createTask(world, { title: 'Quiet' });
    const old = JSON.parse(JSON.stringify(world)) as World;
    old.version = 10;
    for (const task of old.tasks) delete (task as Partial<Task>).waiting;

    const migrated = migrateWorld(old);
    const byId = (id: string) => migrated.tasks.find((t) => t.id === id)!;
    expect(byId(done.id).waiting).toEqual({ since: null, agentId: null });
    expect(byId(stuck.id).waiting).toEqual({ since: null, agentId: null });
    expect(byId(quiet.id).waiting).toBeNull();
    expect(attentionItems(migrated).map((i) => [i.kind, i.since])).toEqual([
      ['blocked', null],
      ['pr', null],
    ]);
  });
});
