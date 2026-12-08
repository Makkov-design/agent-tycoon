import { describe, expect, it } from 'vitest';
import {
  addUsage,
  BALANCE,
  budgetReached,
  usdLimitApplies,
  createTask,
  createWorld,
  emptyUsage,
  migrateWorld,
  nextUtcMidnight,
  recordUsage,
  setBudget,
  totalTokens,
  usageDay,
  usageToday,
  WORLD_VERSION,
} from '../src';
import type { World } from '../src';

describe('usage accounting', () => {
  it('adds only finite, positive numbers', () => {
    const into = addUsage(emptyUsage(), { inputTokens: 10, outputTokens: NaN, costUsd: -1, turns: Infinity });
    expect(into).toMatchObject({ inputTokens: 10, outputTokens: 0, costUsd: 0, turns: 0 });
  });

  it('books a run on the task, the agent, the company and the day', () => {
    const world = createWorld({ seed: 1 });
    const task = createTask(world, { title: 'Ship it' });
    const agent = world.agents[0]!;
    const run = { inputTokens: 1000, outputTokens: 200, costUsd: 0.05, turns: 4, runs: 1 };
    recordUsage(world, { task, agent, day: '2026-10-07' }, run);
    recordUsage(world, { task, agent: null, day: '2026-10-07' }, run);
    recordUsage(world, { task: null, agent, day: '2026-10-08' }, run);
    expect(task.usage).toMatchObject({
      inputTokens: 2000,
      outputTokens: 400,
      costUsd: 0.1,
      turns: 8,
      runs: 2,
    });
    expect(agent.usage.runs).toBe(2);
    expect(world.stats.usage).toMatchObject({ inputTokens: 3000, runs: 3 });
    expect(world.stats.daily.map((d) => [d.day, d.usage.runs])).toEqual([
      ['2026-10-07', 2],
      ['2026-10-08', 1],
    ]);
    // Money is not booked here: `spend` does that from the same number.
    expect(world.stats.costUsd).toBe(0);
  });

  it('keeps the ledger ordered and trimmed, and ignores empty runs', () => {
    const world = createWorld({ seed: 1 });
    recordUsage(world, { day: '2026-10-09' }, { runs: 1 });
    recordUsage(world, { day: '2026-10-08' }, { runs: 1 });
    recordUsage(world, { day: '2026-10-09' }, { inputTokens: 0 });
    expect(world.stats.daily.map((d) => d.day)).toEqual(['2026-10-08', '2026-10-09']);
    for (let i = 0; i < BALANCE.maxDailyUsage + 5; i++)
      recordUsage(world, { day: `2027-01-${String(10 + (i % 20)).padStart(2, '0')}x${i}` }, { runs: 1 });
    expect(world.stats.daily.length).toBe(BALANCE.maxDailyUsage);
    expect(usageDay(Date.UTC(2026, 9, 7, 23, 59))).toBe('2026-10-07');
    expect(usageDay(Date.UTC(2026, 9, 8, 0, 0))).toBe('2026-10-08');
  });

  it('migrates a version-2 save: the money already spent becomes the usage cost', () => {
    const world = createWorld({ seed: 3 });
    const task = createTask(world, { title: 'Old task' });
    task.costUsd = 1.5;
    // A finished parent whose costUsd already includes its two children (0.5 of its own).
    const parent = createTask(world, { title: 'Parent' });
    const kids = [1, 2].map((n) => createTask(world, { title: `Child ${n}`, parentId: parent.id }));
    kids[0]!.costUsd = 1;
    kids[1]!.costUsd = 2;
    parent.costUsd = 3.5;
    world.stats.costUsd = 2.5;
    const save = JSON.parse(JSON.stringify(world)) as Record<string, unknown>;
    save.version = 2;
    for (const t of save.tasks as Record<string, unknown>[]) delete t.usage;
    for (const a of save.agents as Record<string, unknown>[]) delete a.usage;
    const stats = save.stats as Record<string, unknown>;
    delete stats.usage;
    delete stats.daily;
    const migrated = migrateWorld(save as unknown as World);
    expect(migrated.version).toBe(WORLD_VERSION);
    expect(migrated.tasks.find((t) => t.id === task.id)?.usage).toEqual({ ...emptyUsage(), costUsd: 1.5 });
    expect(migrated.tasks.find((t) => t.id === parent.id)?.usage.costUsd).toBeCloseTo(0.5);
    expect(migrated.tasks.find((t) => t.id === kids[1]!.id)?.usage.costUsd).toBe(2);
    expect(migrated.tasks.find((t) => t.id === parent.id)?.costUsd).toBe(3.5);
    expect(migrated.agents.every((a) => a.usage.runs === 0)).toBe(true);
    expect(migrated.stats.usage).toEqual({ ...emptyUsage(), costUsd: 2.5 });
    expect(migrated.stats.daily).toEqual([]);
  });
});

describe('daily budget', () => {
  const noon = Date.UTC(2026, 9, 7, 12, 0);

  it('reads today from the ledger and knows when the next day starts', () => {
    const world = createWorld({ seed: 3 });
    expect(usageToday(world, noon)).toEqual(emptyUsage());
    recordUsage(world, { day: '2026-10-06' }, { costUsd: 9, inputTokens: 9 });
    recordUsage(world, { day: '2026-10-07' }, { costUsd: 1.5, inputTokens: 100, cacheReadTokens: 50 });
    expect(usageToday(world, noon).costUsd).toBe(1.5);
    expect(totalTokens(usageToday(world, noon))).toBe(150);
    expect(nextUtcMidnight(noon)).toBe(Date.UTC(2026, 9, 8));
    expect(nextUtcMidnight(Date.UTC(2026, 11, 31, 23, 59))).toBe(Date.UTC(2027, 0, 1));
  });

  it('tells which limit today reached; none set means none reached', () => {
    const world = createWorld({ seed: 3 });
    world.settings.agents.auth = 'apiKey';
    recordUsage(world, { day: '2026-10-07' }, { costUsd: 2, inputTokens: 1000, outputTokens: 200 });
    expect(budgetReached(world, noon)).toBeNull();
    setBudget(world, { dailyUsd: 2.5 });
    expect(budgetReached(world, noon)).toBeNull();
    setBudget(world, { dailyUsd: 2 });
    expect(budgetReached(world, noon)).toBe('usd');
    setBudget(world, { dailyUsd: null, dailyTokens: 1200 });
    expect(budgetReached(world, noon)).toBe('tokens');
    expect(budgetReached(world, noon + 24 * 60 * 60_000)).toBeNull(); // a new day
    setBudget(world, { dailyUsd: 1, dailyTokens: 1200 });
    expect(budgetReached(world, noon)).toBe('usd');
  });

  it('on the subscription only the token limit counts: no money is charged there', () => {
    const world = createWorld({ seed: 3 });
    expect(world.settings.agents.auth).toBe('subscription');
    recordUsage(world, { day: '2026-10-07' }, { costUsd: 2, inputTokens: 1000, outputTokens: 200 });
    setBudget(world, { dailyUsd: 1 });
    expect(usdLimitApplies(world)).toBe(false);
    expect(budgetReached(world, noon)).toBeNull();
    setBudget(world, { dailyTokens: 1200 });
    expect(budgetReached(world, noon)).toBe('tokens');
    // The dollar limit is kept, and holds again once the office signs in with a key.
    world.settings.agents.auth = 'apiKey';
    expect(budgetReached(world, noon)).toBe('usd');
  });

  it('keeps only finite positive limits, whole tokens, and leaves out what was not given', () => {
    const world = createWorld({ seed: 3 });
    expect(setBudget(world, { dailyUsd: 3, dailyTokens: 1000.7 })).toEqual({
      dailyUsd: 3,
      dailyTokens: 1000,
    });
    expect(setBudget(world, { dailyTokens: null })).toEqual({ dailyUsd: 3, dailyTokens: null });
    expect(setBudget(world, { dailyUsd: -1 })).toEqual({ dailyUsd: null, dailyTokens: null });
    expect(setBudget(world, { dailyUsd: Number.NaN, dailyTokens: Number.POSITIVE_INFINITY })).toEqual({
      dailyUsd: null,
      dailyTokens: null,
    });
    expect(setBudget(world, {})).toEqual({ dailyUsd: null, dailyTokens: null });
  });
});
