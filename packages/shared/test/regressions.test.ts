import { describe, expect, it } from 'vitest';
import {
  BALANCE,
  Simulator,
  createTask,
  createWorld,
  emptyResult,
  assignRealTask,
  cancelTask,
  pickIdleAgent,
  finishRealReview,
  fire,
  guessRole,
  grantXp,
  migrateWorld,
  startRealReview,
  stepMinute,
  submitRealTask,
  MINUTES_PER_DAY,
} from '../src';
import type { World } from '../src';

function run(world: World, minutes: number) {
  for (let i = 0; i < minutes; i++) stepMinute(world);
}

describe('regression: level-up raises the main skill above maxSkill', () => {
  it('caps at BALANCE.maxSkill', () => {
    const world = createWorld({ seed: 2 });
    const dev = world.agents.find((a) => a.role === 'developer')!;
    dev.skills.coding = BALANCE.maxSkill;
    grantXp(world, dev, 100000, emptyResult());
    expect(dev.level).toBeGreaterThan(1);
    expect(dev.skills.coding).toBeLessThanOrEqual(BALANCE.maxSkill);
  });
});

describe('regression: firing the PM and architect softlocks the generated project', () => {
  it('planning work is still picked up by someone', () => {
    const world = createWorld({ seed: 3 });
    for (const a of [...world.agents]) if (a.role === 'pm' || a.role === 'architect') fire(world, a.id);
    run(world, 10 * MINUTES_PER_DAY);
    const plan = world.tasks.find((t) => t.kind === 'planning' && t.projectId === world.project.id)!;
    expect(plan.status).not.toBe('backlog');
  });
});

describe('regression: Simulator.advance with bad realMs', () => {
  it('a single NaN elapsed time must not freeze the simulation forever', () => {
    const world = createWorld({ seed: 4 });
    const sim = new Simulator(world);
    sim.advance(NaN);
    const t0 = world.clock.minutes;
    sim.advance(1000);
    expect(world.clock.minutes).toBe(t0 + 10);
  });
});

describe('regression: migrateWorld consumes rng without advancing rngState', () => {
  it('advances rngState when it draws the old candidate market', () => {
    const world = createWorld({ seed: 5 });
    const saved = JSON.parse(JSON.stringify(world)) as World;
    saved.version = 1;
    const before = saved.rngState;
    migrateWorld(saved);
    expect(saved).not.toHaveProperty('candidates');
    expect(saved.rngState).not.toBe(before);
  });
});

describe('regression: guessRole matches whole words, not substrings', () => {
  it('does not route by letters hidden inside other words', () => {
    expect(guessRole('Fix the build script')).toBe('developer'); // "build" contains "ui"
    expect(guessRole('Show the latest version')).toBe('developer'); // "latest" contains "test"
    expect(guessRole('Write an explanation of the cache')).toBe('developer'); // "explanation" contains "plan"
    expect(guessRole('Polish the UI of settings')).toBe('designer');
    expect(guessRole('Добавить тесты для логина')).toBe('qa');
    expect(guessRole('Нарисовать макет главной')).toBe('designer');
  });
});

describe('regression: real-mode work is counted once, on acceptance', () => {
  it('a task rejected twice and then approved counts one accepted task and no XP (decision 22)', () => {
    const world = createWorld({ seed: 6, settings: { mode: 'real', repoName: 'repo' } });
    const dev = world.agents.find((a) => a.role === 'developer')!;
    const qa = world.agents.find((a) => a.role === 'qa')!;
    const task = createTask(world, { title: 'Add login', role: 'developer', effort: 200 });
    const before = [dev.level, dev.xp];
    for (let round = 0; round < 3; round++) {
      assignRealTask(world, task, dev, emptyResult());
      submitRealTask(world, task, dev, 'done', 0, emptyResult());
      startRealReview(world, task, qa, emptyResult());
      const approve = round === 2;
      finishRealReview(
        world,
        task,
        qa,
        { approve, bugs: approve ? 0 : 1, notes: '', costUsd: 0 },
        emptyResult(),
      );
    }
    expect(task.status).toBe('done');
    expect(dev.record).toMatchObject({ accepted: 1, firstTime: 0, reworks: 2 });
    expect(qa.record.reviews).toBe(3);
    expect([dev.level, dev.xp]).toEqual(before);
  });
});

describe('regression: M11 review', () => {
  const realWorld = () =>
    createWorld({ seed: 4, settings: { mode: 'real', repoPath: '/r', repoName: 'r', runner: 'fake' } });

  it('a real task whose role and its stand-ins were fired is still picked up', () => {
    const world = realWorld();
    world.agents = world.agents.filter((a) => a.role !== 'pm' && a.role !== 'architect');
    // Planning is the PM's; with neither PM nor architect someone else plans instead of nobody.
    const planner = pickIdleAgent(world, 'pm');
    expect(planner).toBeDefined();
    // Someone with the role is busy: the task waits for them rather than borrowing.
    const dev = world.agents.find((a) => a.role === 'developer')!;
    for (const other of world.agents.filter((a) => a.role === 'developer' && a !== dev)) other.role = 'qa';
    dev.activity = 'working';
    expect(pickIdleAgent(world, 'developer')).toBeUndefined();
  });

  it('cancelling a task takes the points it earned out of the project', () => {
    const world = createWorld({ seed: 9 });
    const task = createTask(world, { title: 'Write the API', role: 'developer' });
    for (let i = 0; i < 400 && task.points.tech + task.points.design + task.points.bugs === 0; i++)
      stepMinute(world);
    const earned = { ...task.points };
    expect(earned.tech + earned.design + earned.bugs).toBeGreaterThan(0);
    const before = { ...world.project.points };
    cancelTask(world, task.id);
    expect(world.project.points).toEqual({
      design: before.design - earned.design,
      tech: before.tech - earned.tech,
      bugs: before.bugs - earned.bugs,
    });
  });

  it('keeps the finished subtasks of a task still open when old tasks are trimmed', () => {
    const world = realWorld();
    const parent = createTask(world, { title: 'Long task' });
    parent.status = 'in_progress';
    const c1 = createTask(world, { title: 'Part 1', parentId: parent.id });
    const c2 = createTask(world, { title: 'Part 2', parentId: parent.id });
    c1.status = 'done';
    c2.blocked = true;
    const old = createTask(world, { title: 'Old' });
    const oldChild = createTask(world, { title: 'Old part', parentId: old.id });
    old.status = 'done';
    oldChild.status = 'done';
    for (let i = 0; i < 60; i++) createTask(world, { title: `Other ${i}` }).status = 'done';
    stepMinute(world);
    expect(world.tasks.filter((t) => t.parentId === parent.id).map((c) => c.id)).toEqual([c1.id, c2.id]);
    // The oldest finished task goes with its subtasks, never leaving them behind.
    expect(world.tasks.some((t) => t.id === old.id || t.id === oldChild.id)).toBe(false);
    expect(world.tasks.filter((t) => t.status === 'done').length).toBeLessThanOrEqual(BALANCE.maxDoneTasks);
  });
});
