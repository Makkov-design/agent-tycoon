import { describe, expect, it } from 'vitest';
import {
  adoptSave,
  CommandError,
  createTask,
  createWorld,
  emptyUsage,
  leaveRepository,
  nextUtcMidnight,
  readSave,
  saveFileName,
  startFresh,
  startRepoProject,
  stepMinute,
  train,
  usageDay,
  WORLD_VERSION,
} from '../src';
import type { World } from '../src';

function refusal(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (err) {
    return err instanceof CommandError ? err.code : 'threw';
  }
}

/** A world as a file carries it: plain JSON. */
function asFile(world: World): unknown {
  return JSON.parse(JSON.stringify(world));
}

describe('save files', () => {
  it('names the file by the day', () => {
    expect(saveFileName(Date.UTC(2026, 9, 8, 23, 59))).toBe('agent-tycoon-2026-10-08.json');
  });

  it('reads a save of this version without changing the file', () => {
    const world = createWorld({ seed: 1 });
    createTask(world, { title: 'Kept' });
    train(world, world.agents[0]!.id, { title: 'Stack', text: 'pnpm' });
    const file = asFile(world);
    const before = JSON.stringify(file);
    const read = readSave(file);
    expect(read).toEqual(world);
    expect(read).not.toBe(file);
    expect(JSON.stringify(file)).toBe(before);
  });

  it('brings an old save up to this version', () => {
    const old = asFile(createWorld({ seed: 2 })) as Record<string, unknown>;
    old.version = 1;
    delete old.workspaceId;
    delete old.ownerId;
    delete old.budget;
    const read = readSave({ ...old, candidates: [] });
    expect(read.version).toBe(WORLD_VERSION);
    expect(read.budget).toEqual({ dailyUsd: null, dailyTokens: null });
    expect(read.settings.agents.tools).toEqual({ webSearch: true, webFetch: true });
  });

  it('refuses what is not a world, and a save from a newer version', () => {
    const world = createWorld({ seed: 3 });
    for (const bad of [null, 'text', 42, [], {}, { ...asFile(world)!, agents: 'no' }])
      expect(refusal(() => readSave(bad))).toBe('save_invalid');
    // No migration path from a version that never existed.
    expect(refusal(() => readSave({ ...asFile(world)!, version: 0 }))).toBe('save_invalid');
    expect(refusal(() => readSave({ ...asFile(world)!, version: WORLD_VERSION + 1 }))).toBe('save_too_new');
  });

  it('refuses a world of this version the office could not run', () => {
    const file = asFile(createWorld({ seed: 8 })) as Record<string, unknown>;
    const agents = file.agents as Record<string, unknown>[];
    const tasks = file.tasks as Record<string, unknown>[];
    const { log: _log, ...noLog } = file;
    const broken: unknown[] = [
      { ...file, agents: [{}] },
      { ...file, agents: [{ ...agents[0], skills: null }] },
      { ...file, agents: [{ ...agents[0], role: 'boss' }] },
      { ...file, agents: [{ ...agents[0], knowledge: [null] }] },
      { ...file, agents: [{ ...agents[0], record: undefined }] },
      { ...file, agents: [{ ...agents[0], record: { ...(agents[0]!.record as object), reworks: 'two' } }] },
      { ...file, agents: [{ ...agents[0], record: { ...(agents[0]!.record as object), reworkNotes: [1] } }] },
      { ...file, tasks: [null] },
      { ...file, tasks: [{ ...tasks[0], status: 'lost' }] },
      { ...file, tasks: [{ ...tasks[0], progress: 'half' }] },
      noLog,
      { ...file, nextId: 'zzz' },
      { ...file, nextId: 1.5 },
      { ...file, stats: undefined },
      { ...file, clock: { ...(file.clock as object), speed: null } },
      { ...file, company: { name: 'Bare' } },
      { ...file, company: { ...(file.company as object), releases: [null] } },
      { ...file, project: { id: 'p1' } },
      { ...file, project: { ...(file.project as object), phase: 'shipped' } },
      { ...file, stats: { ...(file.stats as object), daily: [null] } },
    ];
    for (const bad of broken) expect(refusal(() => readSave(bad))).toBe('save_invalid');
  });

  it("keeps this installation's workspace, settings, limits and today's spend", () => {
    const now = Date.UTC(2026, 9, 8, 12);
    const today = usageDay(now);
    const current = createWorld({ seed: 4, workspaceId: 'team', ownerId: 'alice' });
    current.nextId = 500;
    current.settings.agents.model = 'here';
    current.settings.agents.tools = { webSearch: false, webFetch: true };
    current.budget = { dailyUsd: 2, dailyTokens: null };
    current.stats.daily = [{ day: today, usage: { ...emptyUsage(), costUsd: 1.5 } }];
    current.agentPause = {
      kind: 'budget',
      resumeAt: nextUtcMidnight(now),
      exact: true,
      since: now,
      detail: null,
    };

    const other = createWorld({ seed: 5, companyName: 'Elsewhere' });
    other.settings.agents.model = 'there';
    other.budget = { dailyUsd: 100, dailyTokens: 5 };
    other.stats.daily = [
      { day: '2026-10-01', usage: { ...emptyUsage(), costUsd: 7 } },
      { day: today, usage: { ...emptyUsage(), costUsd: 0.25 } },
    ];
    const world = adoptSave(current, readSave(asFile(other)), now);
    expect(world.company.name).toBe('Elsewhere');
    expect(world.agents.map((a) => a.name)).toEqual(other.agents.map((a) => a.name));
    expect(world).toMatchObject({ workspaceId: 'team', ownerId: 'alice', nextId: 500 });
    expect(world.settings.agents).toEqual(current.settings.agents);
    expect(world.settings.agents).not.toBe(current.settings.agents);
    expect(world.budget).toEqual(current.budget);
    expect(world.agentPause).toEqual(current.agentPause);
    expect(world.stats.daily).toEqual([
      { day: '2026-10-01', usage: { ...emptyUsage(), costUsd: 7 } },
      { day: today, usage: { ...emptyUsage(), costUsd: 1.5 } },
    ]);
  });

  it('keeps where the save worked for the caller to move it, and can move it off a repository', () => {
    const real = createWorld({ seed: 6, settings: { mode: 'real', repoPath: '/elsewhere', repoName: 'x' } });
    real.settings.autoProjects = false;
    startRepoProject(real);
    const open = createTask(real, { title: 'Half done' });
    Object.assign(open, { status: 'in_progress', branch: 'agent/t1', progress: 40 });
    const world = adoptSave(createWorld({ seed: 7 }), readSave(asFile(real)), Date.now());
    expect(world.settings).toMatchObject({ mode: 'real', repoPath: '/elsewhere', autoProjects: false });
    const events: World['log'] = [];
    leaveRepository(world, events);
    expect(world.settings).toMatchObject({ mode: 'sim', repoPath: null, repoName: null, autoProjects: true });
    expect(world.tasks.find((t) => t.id === open.id)).toMatchObject({
      status: 'backlog',
      branch: null,
      progress: 0,
    });
  });

  it('does not ship a finished repository project as a game when moving off the repository', () => {
    const world = createWorld({ seed: 6, settings: { mode: 'real', repoPath: '/r', repoName: 'r' } });
    world.settings.autoProjects = false;
    startRepoProject(world);
    const repoProject = world.project.id;
    Object.assign(createTask(world, { title: 'Fix login' }), {
      status: 'done',
      points: { design: 30, tech: 30, bugs: 0 },
    });
    world.project.points = { design: 30, tech: 30, bugs: 0 };
    leaveRepository(world, []);
    expect(world.project.id).not.toBe(repoProject);
    for (let i = 0; i < 3000; i++) stepMinute(world);
    expect(world.company.releases.some((r) => r.projectId === repoProject)).toBe(false);
  });

  it('starts fresh from the demo, keeping who the agents are and the open user work', () => {
    const world = createWorld({ seed: 31 });
    createTask(world, { title: 'Still to do' });
    for (let i = 0; i < 20_000 && world.company.releaseCount < 2; i++) stepMinute(world);
    createTask(world, { title: 'Posted later' });
    expect(world.company.releaseCount).toBeGreaterThan(0);
    expect(world.stats.tasksDone).toBeGreaterThan(0);
    expect(world.log.some((e) => e.kind === 'project_released')).toBe(true);
    const agent = world.agents[0]!;
    Object.assign(agent, { level: 4, xp: 30, tasksDone: 12 });
    agent.profile.notes = 'Keep it short';
    world.stats.costUsd = 1.5;
    const names = world.agents.map((a) => [a.id, a.name, a.role]);

    startFresh(world);
    expect(world.company).toMatchObject({ releases: [], releaseCount: 0, officeLevel: 1 });
    expect(world.stats).toMatchObject({ tasksDone: 0, reworks: 0, bugsCaught: 0, hired: 0, weekly: [] });
    // Real spending is real: it stays.
    expect(world.stats.costUsd).toBe(1.5);
    expect(world.agents.map((a) => [a.id, a.name, a.role])).toEqual(names);
    for (const a of world.agents) expect(a).toMatchObject({ level: 1, xp: 0, tasksDone: 0, mood: 70 });
    expect(world.agents[0]!.profile.notes).toBe('Keep it short');
    expect(world.tasks.some((t) => t.status === 'done')).toBe(false);
    expect(world.tasks.some((t) => t.title === 'Posted later')).toBe(true);
    for (const a of world.agents) if (a.taskId) expect(world.tasks.some((t) => t.id === a.taskId)).toBe(true);
    // The feed no longer announces releases, levels, hires or upgrades, nor work that is gone.
    expect(
      world.log.some((e) =>
        [
          'project_released',
          'level_up',
          'hired',
          'office_upgraded',
          'project_started',
          'phase_changed',
        ].includes(e.kind),
      ),
    ).toBe(false);
    for (const e of world.log) if (e.taskId) expect(world.tasks.some((t) => t.id === e.taskId)).toBe(true);
    expect(world.log.some((e) => e.kind === 'task_created')).toBe(true);
  });

  it('starts fresh again on every move from the demo until the first real run', () => {
    const world = createWorld({ seed: 35 });
    startFresh(world);
    // Back in the demo without a real run: what it earns there is demo progress too.
    for (let i = 0; i < 20_000 && world.company.releaseCount < 1; i++) stepMinute(world);
    expect(world.company.releaseCount).toBeGreaterThan(0);
    world.agents[0]!.level = 4;
    startFresh(world);
    expect(world.company.releaseCount).toBe(0);
    expect(world.agents[0]!.level).toBe(1);
  });

  it('keeps an office that has already had real runs as it is', () => {
    const world = createWorld({ seed: 32 });
    for (let i = 0; i < 3000; i++) stepMinute(world);
    world.stats.usage.runs = 3;
    world.agents[0]!.level = 3;
    const before = JSON.stringify(world);
    startFresh(world);
    expect(JSON.stringify(world)).toBe(before);
  });

  it('keeps an office from an old save that did real work before runs were counted', () => {
    // Saves before v3 have no run count: a migrated one says 0 runs whatever happened.
    const branch = createWorld({ seed: 33 });
    for (let i = 0; i < 3000; i++) stepMinute(branch);
    const done = branch.tasks.find((t) => t.status === 'done')!;
    done.branch = 'agent-tycoon/t1-old-work';
    const logged = createWorld({ seed: 34 });
    for (let i = 0; i < 3000; i++) stepMinute(logged);
    logged.agentLog.push({ id: 1, at: 0, taskId: 't1', agentId: null, kind: 'result', text: 'pushed' });
    for (const world of [branch, logged]) {
      expect(world.stats.usage.runs).toBe(0);
      const before = JSON.stringify(world);
      startFresh(world);
      expect(JSON.stringify(world)).toBe(before);
    }
  });
});
