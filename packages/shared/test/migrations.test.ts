import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WORKSPACE_ID,
  WORLD_MIGRATIONS,
  WORLD_VERSION,
  WorldVersionError,
  createTask,
  createWorld,
  isWorldLike,
  migrateWorld,
  stepMinute,
} from '../src';
import type { World } from '../src';

/** A save written by the version-1 code: no workspace, no version-2 fields. */
function v1Save(seed = 2): World {
  const world = createWorld({ seed });
  const old = JSON.parse(JSON.stringify(world)) as Partial<World>;
  old.version = 1;
  delete old.workspaceId;
  delete old.ownerId;
  // Version 1 had a candidate market; version 8 drops it without drawing a new one.
  Object.assign(old, { candidates: [{ id: 'c9', name: 'Ken', role: 'qa' }] });
  return old as World;
}

/**
 * A world as the migration to version 20 leaves any older save: the same office, plus the founder's
 * one line offering to dress up (said «before the clock», at 0, with the next id).
 */
function offeredDressUp(world: World): World {
  const { messages } = world.founder.conversation;
  const line = {
    id: world.nextId,
    at: 0,
    from: 'founder' as const,
    text: null,
    line: { key: 'founder.dress_up' },
    via: 'announce' as const,
    taskId: null,
  };
  return {
    ...world,
    nextId: world.nextId + 1,
    founder: {
      ...world.founder,
      conversation: { ...world.founder.conversation, messages: [...messages, line] },
    },
  };
}

describe('save migrations', () => {
  it('runs the migration list in order up to the current version', () => {
    expect(WORLD_MIGRATIONS.at(-1)?.to).toBe(WORLD_VERSION);
    for (let i = 1; i < WORLD_MIGRATIONS.length; i++)
      expect(WORLD_MIGRATIONS[i]!.from).toBe(WORLD_MIGRATIONS[i - 1]!.to);
  });

  it('migrates a version-1 save to the current version with the local workspace', () => {
    const world = createWorld({ seed: 2 });
    const migrated = migrateWorld(v1Save(2));
    expect(migrated.version).toBe(WORLD_VERSION);
    expect(migrated.workspaceId).toBe(DEFAULT_WORKSPACE_ID);
    expect(migrated.ownerId).toBeNull();
    // Nothing but the workspace fields changed: the save loads exactly as before.
    expect(migrated).toEqual(offeredDressUp(world));
    expect(() => stepMinute(migrated)).not.toThrow();
  });

  it('is idempotent: a current world comes back unchanged', () => {
    const world = createWorld({ seed: 3, workspaceId: 'team-a', ownerId: 'u1' });
    const copy = JSON.parse(JSON.stringify(world)) as World;
    expect(migrateWorld(copy)).toBe(copy);
    expect(copy).toEqual(world);
    expect(copy.workspaceId).toBe('team-a');
    expect(copy.ownerId).toBe('u1');
  });

  it('refuses a save from a newer version without touching it', () => {
    const world = createWorld({ seed: 4 });
    const future = { ...JSON.parse(JSON.stringify(world)), version: WORLD_VERSION + 1 } as World;
    const snapshot = JSON.stringify(future);
    expect(() => migrateWorld(future)).toThrow(WorldVersionError);
    expect(() => migrateWorld(future)).toThrow(`version ${WORLD_VERSION + 1}`);
    expect(JSON.stringify(future)).toBe(snapshot);
    expect(() => migrateWorld({ ...future, version: 0 })).toThrow(WorldVersionError);
  });

  it('migrates a version-3 save: tasks get empty files, no diff and no checks', () => {
    const world = createWorld({ seed: 5 });
    const task = createTask(world, { title: 'Old task' });
    task.prUrl = 'https://example.test/pull/1';
    const save = JSON.parse(JSON.stringify(world)) as Record<string, unknown>;
    save.version = 3;
    for (const t of save.tasks as Record<string, unknown>[]) {
      delete t.files;
      delete t.diff;
      delete t.ci;
    }
    const migrated = migrateWorld(save as unknown as World);
    expect(migrated.version).toBe(WORLD_VERSION);
    const old = migrated.tasks.find((t) => t.id === task.id)!;
    expect(old).toMatchObject({ files: [], diff: null, ci: null, prUrl: 'https://example.test/pull/1' });
    expect(migrated).toEqual(offeredDressUp(world));
  });

  it('migrates a version-4 save: no daily budget set', () => {
    const world = createWorld({ seed: 6 });
    const save = JSON.parse(JSON.stringify(world)) as Record<string, unknown>;
    save.version = 4;
    delete save.budget;
    const migrated = migrateWorld(save as unknown as World);
    expect(migrated.version).toBe(WORLD_VERSION);
    expect(migrated.budget).toEqual({ dailyUsd: null, dailyTokens: null });
    expect(migrated).toEqual(offeredDressUp(world));
  });

  it('migrates a version-5 save: random-event modifiers and agent energy are dropped', () => {
    const world = createWorld({ seed: 7 });
    const save = JSON.parse(JSON.stringify(world)) as Record<string, unknown>;
    save.version = 5;
    save.modifiers = [{ kind: 'pizza_day', startedAt: 0, until: 1440 }];
    for (const agent of save.agents as Record<string, unknown>[]) agent.energy = 42;
    const log = save.log as Record<string, unknown>[];
    log.push(
      { id: 900, at: 0, kind: 'payday', key: 'ev.payday', params: { amount: 100 } },
      { id: 901, at: 0, kind: 'random_event', key: 'ev.random.pizza_day' },
    );
    const migrated = migrateWorld(save as unknown as World);
    expect(migrated.version).toBe(WORLD_VERSION);
    expect(migrated).not.toHaveProperty('modifiers');
    expect(migrated.log.map((e) => e.kind as string)).not.toContain('payday');
    expect(migrated.log.map((e) => e.kind as string)).not.toContain('random_event');
    for (const agent of migrated.agents) expect(agent).not.toHaveProperty('energy');
    expect(migrated).toEqual(offeredDressUp(world));
    expect(() => stepMinute(migrated)).not.toThrow();
  });

  it('migrates a version-6 save: money, research, reputation and their traces are dropped', () => {
    const world = createWorld({ seed: 7 });
    const save = JSON.parse(JSON.stringify(world)) as World;
    const old = save as unknown as Record<string, Record<string, unknown>>;
    save.version = 6;
    Object.assign(old.company!, { funds: 25000, research: 12, reputation: 40 });
    Object.assign(save, { candidates: [{ id: 'c1', name: 'Ken', bonus: 1200 }] });
    save.company.releases.push({
      projectId: 'p0',
      name: 'Old',
      reviews: [5, 5, 5, 5],
      score: 5,
      releasedAt: 0,
    });
    Object.assign(save.company.releases[0]!, { revenue: 9000 });
    save.stats.weekly.push({ at: 0, tasksDone: 50, bugs: 1, costUsd: 0 });
    Object.assign(save.stats.weekly[0]!, { funds: 30000 });
    save.stats.tasksDone = 50;
    save.log.push({ id: 900, at: 0, kind: 'trained' as never, key: 'ev.trained' });
    const migrated = migrateWorld(save);
    expect(migrated.version).toBe(WORLD_VERSION);
    expect(migrated.company).not.toHaveProperty('funds');
    expect(migrated.company).not.toHaveProperty('research');
    expect(migrated.company).not.toHaveProperty('reputation');
    expect(migrated).not.toHaveProperty('candidates');
    expect(migrated.company.releases[0]).not.toHaveProperty('revenue');
    expect(migrated.stats.weekly[0]).not.toHaveProperty('funds');
    expect(migrated.log.map((e) => e.kind as string)).not.toContain('trained');
    // 50 finished tasks are past the second level's mark: the office is set there quietly.
    expect(migrated.company.officeLevel).toBe(2);
    expect(stepMinute(migrated).events.map((e) => e.kind)).not.toContain('office_upgraded');
  });

  it('keeps a bought office level when migrating a version-6 save', () => {
    const save = JSON.parse(JSON.stringify(createWorld({ seed: 7 }))) as World;
    save.version = 6;
    save.company.officeLevel = 3;
    expect(migrateWorld(save).company.officeLevel).toBe(3);
  });

  it('migrates a version-7 save: the candidate market goes, every agent gets an empty profile', () => {
    const save = JSON.parse(JSON.stringify(createWorld({ seed: 7 }))) as World;
    save.version = 7;
    Object.assign(save, { candidates: [{ id: 'c1', name: 'Ken', role: 'qa' }] });
    for (const agent of save.agents) delete (agent as Partial<typeof agent>).profile;
    save.agents[0]!.say = { key: 'say.trained' };
    save.log.push({ id: 900, at: 0, kind: 'candidates_refreshed' as never, key: 'ev.candidates_refreshed' });
    const migrated = migrateWorld(save);
    expect(migrated.version).toBe(WORLD_VERSION);
    expect(migrated).not.toHaveProperty('candidates');
    expect(migrated.log.map((e) => e.kind as string)).not.toContain('candidates_refreshed');
    for (const agent of migrated.agents)
      expect(agent.profile).toEqual({ model: null, effort: null, notes: '' });
    expect(migrated.agents[0]!.say).toBeNull();
  });

  it('migrates a version-8 save: every agent starts with no knowledge', () => {
    const save = JSON.parse(JSON.stringify(createWorld({ seed: 7 }))) as World;
    save.version = 8;
    for (const agent of save.agents) delete (agent as Partial<typeof agent>).knowledge;
    const migrated = migrateWorld(save);
    expect(migrated.version).toBe(WORLD_VERSION);
    for (const agent of migrated.agents) expect(agent.knowledge).toEqual([]);
  });

  it('migrates a version-9 save: the web tools stay on, as they always were', () => {
    const save = JSON.parse(JSON.stringify(createWorld({ seed: 7 }))) as World;
    save.version = 9;
    delete (save.settings.agents as Partial<typeof save.settings.agents>).tools;
    const migrated = migrateWorld(save);
    expect(migrated.version).toBe(WORLD_VERSION);
    expect(migrated.settings.agents.tools).toEqual({ webSearch: true, webFetch: true });
  });

  it('migrates a version-17 save: a pause it carries has no words from Claude', () => {
    const save = JSON.parse(JSON.stringify(createWorld({ seed: 7 }))) as World;
    save.version = 17;
    save.agentPause = { kind: 'auth', resumeAt: 0, exact: false, since: 0 } as World['agentPause'];
    const migrated = migrateWorld(save);
    expect(migrated.version).toBe(WORLD_VERSION);
    expect(migrated.agentPause).toEqual({ kind: 'auth', resumeAt: 0, exact: false, since: 0, detail: null });
  });

  it('creates worlds for a workspace and an owner', () => {
    expect(createWorld({ seed: 1 })).toMatchObject({
      version: WORLD_VERSION,
      workspaceId: DEFAULT_WORKSPACE_ID,
      ownerId: null,
    });
    expect(createWorld({ seed: 1, workspaceId: 'ws-9', ownerId: 'owner' })).toMatchObject({
      workspaceId: 'ws-9',
      ownerId: 'owner',
    });
  });
});

describe('isWorldLike', () => {
  it('accepts current and version-1 saves', () => {
    expect(isWorldLike(createWorld({ seed: 1 }))).toBe(true);
    expect(isWorldLike(v1Save())).toBe(true);
    expect(isWorldLike(JSON.parse(JSON.stringify(createWorld({ seed: 1 }))))).toBe(true);
    // The earliest saves have no settings; the migration fills them in.
    const { settings: _settings, ...noSettings } = v1Save() as World;
    expect(isWorldLike(noSettings)).toBe(true);
    expect(migrateWorld(noSettings as World).settings.mode).toBe('sim');
    // A later version without settings is broken: no migration would fill them in.
    const { settings: _current, ...current } = createWorld({ seed: 2 });
    expect(isWorldLike(current)).toBe(false);
  });

  it('rejects anything without the core of a world', () => {
    const world = createWorld({ seed: 1 });
    const { project: _project, ...noProject } = world;
    const broken: unknown[] = [
      null,
      42,
      'world',
      {},
      [],
      { ...world, version: '2' },
      { ...world, agents: 'no' },
      { ...world, tasks: null },
      { ...world, clock: {} },
      { ...world, company: { funds: 'rich' } },
      { ...world, project: { id: 7 } },
      { ...world, settings: null },
      noProject,
    ];
    for (const value of broken) expect(isWorldLike(value), JSON.stringify(value)).toBe(false);
  });
});
