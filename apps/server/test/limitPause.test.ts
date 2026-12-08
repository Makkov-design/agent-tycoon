import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createTask,
  createWorld,
  migrateWorld,
  recordUsage,
  stepMinute,
  usageDay,
} from '@agent-tycoon/shared';
import type { Task, World } from '@agent-tycoon/shared';
import { FakeAgentRunner, Orchestrator, RESET_MARGIN_MS, RETRY_AFTER_MS, git } from '@agent-tycoon/core';
import type { AgentEventSink, AgentJob, AgentLimit, AgentResult, AgentRunner } from '@agent-tycoon/core';
import { GameHub } from '../src/hub';
import { Store } from '../src/store';

const exec = promisify(execFile);
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function tempRepo(): Promise<{ repo: string; dataDir: string }> {
  const root = await mkdtemp(join(tmpdir(), 'agent-tycoon-limit-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const repo = join(root, 'repo');
  await exec('git', ['init', '-q', '-b', 'main', repo]);
  await writeFile(join(repo, 'README.md'), '# Demo\n');
  await git(repo, 'add', '-A');
  await git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
  return { repo, dataDir: join(root, 'data') };
}

function realWorld(repo: string): World {
  const world = createWorld({
    seed: 7,
    settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
  });
  // These tests follow the work after planning; plan approval has tests of its own.
  world.settings.agents.autoApprovePlans = true;
  world.settings.agents.autoAccept = true;
  return world;
}

async function until(orc: Orchestrator, world: World, pred: () => boolean, ms = 10_000): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > ms) throw new Error('timed out waiting for orchestrator');
    stepMinute(world);
    orc.tick();
    await new Promise((r) => setTimeout(r, 2));
  }
}

/** Ticks for a while and checks nothing started. */
async function idleTicks(orc: Orchestrator, world: World, n = 30): Promise<void> {
  for (let i = 0; i < n; i++) {
    stepMinute(world);
    orc.tick();
    expect(orc.activeJobs).toBe(0);
    await new Promise((r) => setTimeout(r, 1));
  }
}

/** The fake runner, recording every job it was given. */
class Recorder implements AgentRunner {
  readonly kind = 'fake';
  jobs: AgentJob[] = [];
  constructor(private inner: AgentRunner) {}
  run(job: AgentJob, sink: AgentEventSink, signal: AbortSignal): Promise<AgentResult> {
    this.jobs.push(job);
    return this.inner.run(job, sink, signal);
  }
}

const T0 = Date.UTC(2026, 9, 7, 10, 0, 0);

describe('subscription limits', () => {
  it('waits for the reset, then resumes the interrupted subtask where it stopped', async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    let now = T0;
    const resetsAt = T0 + 3 * 3600_000;
    let limited = 0;
    const runner = new Recorder(
      new FakeAgentRunner({
        stepMs: 0,
        limit: (job) => {
          if (job.kind !== 'implement' || job.resume || limited > 0) return null;
          limited += 1;
          // Half-done work the agent leaves behind when the limit hits.
          writeFileSync(join(job.cwd, 'half-done.txt'), 'started before the limit\n');
          return { kind: 'five_hour', resetsAt };
        },
      }),
    );
    const orc = new Orchestrator(world, { repoPath: repo, dataDir, runner, now: () => now });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Добавить экспорт', description: 'CSV' });

    await until(orc, world, () => world.agentPause !== null);
    await orc.idle();
    expect(world.agentPause).toMatchObject({
      kind: 'five_hour',
      resumeAt: resetsAt + RESET_MARGIN_MS,
      exact: true,
    });
    expect(world.log.some((e) => e.kind === 'agents_paused')).toBe(true);
    const sub = world.tasks.find((t) => t.parentId === task.id && t.status === 'backlog')!;
    // Back on the board, not counted as a failure, not stuck.
    expect(sub.blocked).toBe(false);
    expect(world.agents.every((a) => a.taskId === null)).toBe(true);
    expect(world.agentLog.some((e) => e.taskId === sub.id && e.text === 'paused: five_hour')).toBe(true);

    // Before the reset nothing starts, however long the office runs.
    now = resetsAt;
    await idleTicks(orc, world);
    expect(world.agentPause).not.toBeNull();

    now = resetsAt + RESET_MARGIN_MS;
    await until(orc, world, () => task.status === 'done');
    await orc.idle();
    expect(world.agentPause).toBeNull();
    expect(world.log.some((e) => e.kind === 'agents_resumed')).toBe(true);

    // The next run of that subtask resumed the cut-short session with the continue prompt.
    const runs = runner.jobs.filter((j) => j.taskId === sub.id && j.kind === 'implement');
    expect(runs).toHaveLength(2);
    expect(runs[1]!.resume).toBe(`fake-${runs[0]!.id}`);
    expect(runs[1]!.prompt).toMatch(/usage limit has reset/);
    // The edits made before the limit were kept and committed with the rest.
    const files = await git(repo, 'ls-tree', '-r', '--name-only', task.branch!);
    expect(files.split('\n')).toContain('half-done.txt');
  });

  it('pauses the agents until the next day once the daily budget is spent, then goes on', async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    let now = T0;
    // Planning costs 0.002 and the first subtask 0.01 (the fake runner's prices): the cap falls between
    // the first subtask and the review that would follow it.
    world.budget.dailyUsd = 0.011;
    world.settings.agents.auth = 'apiKey';
    const runner = new Recorder(new FakeAgentRunner({ stepMs: 0 }));
    const orc = new Orchestrator(world, { repoPath: repo, dataDir, runner, now: () => now });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Budgeted work', description: 'two subtasks' });
    await until(orc, world, () => world.agentPause !== null);
    await orc.idle();
    expect(world.agentPause).toMatchObject({ kind: 'budget', exact: true, since: now, detail: null });
    expect(world.agentPause!.resumeAt).toBe(Date.UTC(2026, 9, 8) + RESET_MARGIN_MS);
    expect(world.stats.usage.costUsd).toBeGreaterThanOrEqual(0.011);
    expect(world.log.at(-1)).toMatchObject({ kind: 'agents_paused', params: { limit: 'budget' } });
    const started = runner.jobs.length;
    // Nothing more starts today, however long the office ticks.
    now += 6 * 60 * 60_000;
    await idleTicks(orc, world);
    expect(runner.jobs.length).toBe(started);
    expect(task.status).not.toBe('done');
    // A new day: the pause lifts by itself and today's ledger starts empty. With the cap raised
    // (the rest of the work costs more than yesterday's cap) the task goes on to the end.
    now = world.agentPause!.resumeAt;
    world.budget.dailyUsd = 1;
    await until(orc, world, () => task.status === 'done');
    await orc.idle();
    expect(world.agentPause).toBeNull();
    expect(world.stats.daily.map((d) => d.day)).toEqual(['2026-10-07', '2026-10-08']);
    expect(world.log.some((l) => l.kind === 'agents_resumed')).toBe(true);
  });

  it('lifts a dollar budget pause that the subscription no longer backs', async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    const now = T0;
    // Saved by an older version: the dollar cap paused the agents on the subscription.
    world.budget.dailyUsd = 0.01;
    world.stats.daily = [{ day: '2026-10-07', usage: { ...world.stats.usage, costUsd: 0.05 } }];
    world.agentPause = {
      kind: 'budget',
      resumeAt: Date.UTC(2026, 9, 8),
      exact: true,
      since: now,
      detail: null,
    };
    const runner = new Recorder(new FakeAgentRunner({ stepMs: 0 }));
    const orc = new Orchestrator(world, { repoPath: repo, dataDir, runner, now: () => now });
    cleanups.push(() => orc.stop());
    createTask(world, { title: 'Work on the subscription' });
    await until(orc, world, () => runner.jobs.length > 0);
    await orc.idle();
    expect(world.agentPause).toBeNull();
    expect(world.log.some((l) => l.kind === 'agents_resumed')).toBe(true);
  });

  it('checks the budget the moment another pause runs out', async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    const now = T0;
    // Today is already over the cap (say, a parallel run finished during the pause).
    world.budget.dailyUsd = 0.01;
    world.settings.agents.auth = 'apiKey';
    recordUsage(world, { day: usageDay(now) }, { costUsd: 0.02, runs: 1 });
    world.agentPause = {
      kind: 'five_hour',
      resumeAt: now - 1,
      exact: true,
      since: now - 60_000,
      detail: null,
    };
    const runner = new Recorder(new FakeAgentRunner({ stepMs: 0 }));
    const orc = new Orchestrator(world, { repoPath: repo, dataDir, runner, now: () => now });
    cleanups.push(() => orc.stop());
    createTask(world, { title: 'Budgeted work' });
    orc.tick();
    await orc.idle();
    // The subscription pause ended, the budget pause took its place, and nothing started.
    expect(world.agentPause).toMatchObject({ kind: 'budget', exact: true });
    expect(runner.jobs).toHaveLength(0);
    expect(world.log.map((l) => l.kind).slice(-2)).toEqual(['agents_resumed', 'agents_paused']);
  });

  it('never marks a task stuck however often the limit hits', async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    let now = T0;
    let hits = 0;
    const orc = new Orchestrator(world, {
      repoPath: repo,
      dataDir,
      now: () => now,
      runner: new FakeAgentRunner({
        stepMs: 0,
        limit: (job) => (job.kind === 'implement' && hits++ < 4 ? { kind: 'unknown', resetsAt: null } : null),
      }),
    });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Fix the build' });
    for (let round = 0; round < 4; round++) {
      await until(orc, world, () => world.agentPause !== null && world.agentPause.since >= now);
      await orc.idle();
      // Claude did not say when: try again after our own wait.
      expect(world.agentPause!.exact).toBe(false);
      expect(world.agentPause!.resumeAt).toBe(now + RETRY_AFTER_MS.unknown);
      expect(world.tasks.some((t) => t.blocked)).toBe(false);
      now = world.agentPause!.resumeAt;
    }
    await until(orc, world, () => task.status === 'done');
    // Four runs cut short, then both planned subtasks went through.
    expect(hits).toBe(6);
  });

  it('pauses on a planning or review run too, and keeps the later reset', async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    let now = T0;
    const limits: Record<string, AgentLimit> = {
      plan: { kind: 'five_hour', resetsAt: T0 + 3600_000 },
      review: { kind: 'seven_day', resetsAt: T0 + 3 * 86_400_000 },
    };
    const orc = new Orchestrator(world, {
      repoPath: repo,
      dataDir,
      now: () => now,
      runner: new FakeAgentRunner({
        stepMs: 0,
        limit: (job) => {
          const hit = job.resume ? undefined : limits[job.kind];
          if (hit) delete limits[job.kind];
          return hit ?? null;
        },
      }),
    });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Ship the page' });

    await until(orc, world, () => world.agentPause !== null);
    await orc.idle();
    expect(task.status).toBe('backlog');
    expect(world.agentPause!.kind).toBe('five_hour');
    now = world.agentPause!.resumeAt;
    await until(orc, world, () => world.agentPause?.kind === 'seven_day');
    await orc.idle();
    const reviewed = world.tasks.find((t) => t.parentId === task.id && t.status === 'review')!;
    expect(reviewed.reviewerId).toBeNull();
    expect(world.agents.find((a) => a.role === 'qa')!.taskId).toBeNull();

    // A shorter limit reported meanwhile does not cut the weekly wait short.
    const weekly = world.agentPause!.resumeAt;
    (orc as unknown as { pauseFor(l: AgentLimit): void }).pauseFor({
      kind: 'five_hour',
      resetsAt: T0 + 7200_000,
    });
    expect(world.agentPause!.resumeAt).toBe(weekly);

    now = weekly;
    await until(orc, world, () => task.status === 'done');
  });

  it("keeps Claude's words with a sign-in pause, and fills them in on the same pause", async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    const said = 'Failed to authenticate: OAuth session expired and could not be refreshed';
    let limit: AgentLimit | null = { kind: 'auth', resetsAt: null };
    const orc = new Orchestrator(world, {
      repoPath: repo,
      dataDir,
      now: () => T0,
      runner: new FakeAgentRunner({
        stepMs: 0,
        limit: () => {
          const hit = limit;
          limit = null;
          return hit;
        },
      }),
    });
    cleanups.push(() => orc.stop());
    createTask(world, { title: 'Ship the page' });
    await until(orc, world, () => world.agentPause !== null);
    await orc.idle();
    // Claude gave no words this time: the pause has none.
    expect(world.agentPause).toMatchObject({ kind: 'auth', detail: null });
    expect(world.agentLog.at(-1)?.text).toBe('paused: auth');

    // The same sign-in pause reported again, now with Claude's words, keeps them.
    const pauseFor = (l: AgentLimit) => (orc as unknown as { pauseFor(l: AgentLimit): void }).pauseFor(l);
    pauseFor({ kind: 'auth', resetsAt: null, detail: said });
    expect(world.agentPause).toMatchObject({ kind: 'auth', since: T0, detail: said });
    // Another kind of limit that ends within the same wait does not take them over.
    pauseFor({ kind: 'five_hour', resetsAt: T0 + 1000, detail: 'You have hit your limit' });
    expect(world.agentPause).toMatchObject({ kind: 'auth', detail: said });
    // A later report of the same kind without words keeps them; another kind brings its own.
    pauseFor({ kind: 'auth', resetsAt: T0 + 3600_000 });
    expect(world.agentPause).toMatchObject({
      kind: 'auth',
      resumeAt: T0 + 3600_000 + RESET_MARGIN_MS,
      detail: said,
    });
    pauseFor({ kind: 'seven_day', resetsAt: T0 + 86_400_000 });
    expect(world.agentPause).toMatchObject({ kind: 'seven_day', detail: null });
  });

  it("logs Claude's words when a run meets the limit", async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    const said = 'Failed to authenticate: OAuth session expired and could not be refreshed';
    let limit: AgentLimit | null = { kind: 'auth', resetsAt: null, detail: said };
    const orc = new Orchestrator(world, {
      repoPath: repo,
      dataDir,
      now: () => T0,
      runner: new FakeAgentRunner({
        stepMs: 0,
        limit: () => {
          const hit = limit;
          limit = null;
          return hit;
        },
      }),
    });
    cleanups.push(() => orc.stop());
    createTask(world, { title: 'Ship the page' });
    await until(orc, world, () => world.agentPause !== null);
    await orc.idle();
    expect(world.agentPause).toMatchObject({ kind: 'auth', exact: false, detail: said });
    expect(world.agentLog.some((l) => l.text === `paused: auth (${said})`)).toBe(true);
  });

  it('starts afresh, without losing an attempt, when a session cannot be resumed', async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    let now = T0;
    const inner = new FakeAgentRunner({
      stepMs: 0,
      limit: (job) =>
        job.kind === 'plan' && !job.resume && now === T0 ? { kind: 'auth', resetsAt: null } : null,
    });
    const jobs: AgentJob[] = [];
    const runner: AgentRunner = {
      kind: 'fake',
      run: (job, sink, signal) => {
        jobs.push(job);
        // The kept session is gone (e.g. its transcript was deleted): fails before any turn.
        if (job.resume)
          return Promise.resolve({
            ok: false,
            summary: '',
            costUsd: 0,
            turns: 0,
            error: 'No conversation found',
          });
        return inner.run(job, sink, signal);
      },
    };
    const orc = new Orchestrator(world, { repoPath: repo, dataDir, runner, now: () => now });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Plan me' });
    await until(orc, world, () => world.agentPause !== null);
    await orc.idle();
    expect(world.agentPause!.kind).toBe('auth');
    expect(world.agents.find((a) => a.role === 'pm')!.say?.key).toBe('agent.needLogin');

    now = world.agentPause!.resumeAt;
    await until(orc, world, () => task.status === 'done');
    const plans = jobs.filter((j) => j.kind === 'plan');
    expect(plans.map((j) => Boolean(j.resume))).toEqual([false, true, false]);
  });

  /** A task cut short by a limit mid-edit, then the orchestrator stopped as a restart would. */
  async function cutShort(): Promise<{
    repo: string;
    dataDir: string;
    world: World;
    task: Task;
    now: number;
  }> {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    const now = T0;
    const first = new Orchestrator(world, {
      repoPath: repo,
      dataDir,
      now: () => now,
      runner: new FakeAgentRunner({
        stepMs: 0,
        limit: (job) => {
          if (job.kind !== 'implement') return null;
          writeFileSync(join(job.cwd, 'half-done.txt'), 'x\n');
          return { kind: 'five_hour', resetsAt: null };
        },
      }),
    });
    const task = createTask(world, { title: 'Survive a restart' });
    await until(first, world, () => world.agentPause !== null);
    await first.stop();
    return { repo, dataDir, world, task, now: world.agentPause!.resumeAt };
  }

  it('after a restart, goes on in the session the save kept (decision 53)', async () => {
    const { repo, dataDir, world, task, now } = await cutShort();
    // The session is on the task, so the server that comes back still has it.
    const child = world.tasks.find((t) => t.parentId === task.id && t.session)!;
    expect(child.session).toMatchObject({ kept: 'limit', id: expect.any(String) });
    const sessionId = child.session!.id;
    const runner = new Recorder(new FakeAgentRunner({ stepMs: 0 }));
    const second = new Orchestrator(world, { repoPath: repo, dataDir, runner, now: () => now });
    cleanups.push(() => second.stop());
    await until(second, world, () => task.status === 'done');
    const firstRun = runner.jobs.find((j) => j.kind === 'implement')!;
    expect(firstRun.resume).toBe(sessionId);
    expect(firstRun.prompt).toMatch(/usage limit has reset/);
    // Served: the finished run leaves no session behind.
    expect(child.session).toBeNull();
    const files = await git(repo, 'ls-tree', '-r', '--name-only', task.branch!);
    expect(files.split('\n')).toContain('half-done.txt');
  });

  it('after a restart without the session (an older save), builds on the half-done edits', async () => {
    const { repo, dataDir, world, task, now } = await cutShort();
    for (const t of world.tasks) t.session = null;
    const runner = new Recorder(new FakeAgentRunner({ stepMs: 0 }));
    const second = new Orchestrator(world, { repoPath: repo, dataDir, runner, now: () => now });
    cleanups.push(() => second.stop());
    await until(second, world, () => task.status === 'done');
    const firstRun = runner.jobs.find((j) => j.kind === 'implement')!;
    expect(firstRun.resume).toBeUndefined();
    expect(firstRun.prompt).toMatch(/interrupted/);
    const files = await git(repo, 'ls-tree', '-r', '--name-only', task.branch!);
    expect(files.split('\n')).toContain('half-done.txt');
  });

  it('wake ends the pause at once', async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    const orc = new Orchestrator(world, {
      repoPath: repo,
      dataDir,
      runner: new FakeAgentRunner({ stepMs: 0 }),
    });
    world.agentPause = {
      kind: 'auth',
      resumeAt: Date.now() + 3600_000,
      exact: false,
      since: Date.now(),
      detail: null,
    };
    const task = createTask(world, { title: 'Go' });
    await idleTicks(orc, world, 5);
    orc.wake();
    expect(world.agentPause).toBeNull();
    expect(world.log.at(-1)).toMatchObject({ kind: 'agents_resumed', params: { limit: 'auth' } });
    await until(orc, world, () => task.status === 'done');
    await orc.stop();
  });

  it('counts the cost of a resumed session once', async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    let now = T0;
    let planRuns = 0;
    const runner: AgentRunner = {
      kind: 'fake',
      run: async (job, sink, signal) => {
        if (job.kind !== 'plan') return new FakeAgentRunner({ stepMs: 0 }).run(job, sink, signal);
        planRuns += 1;
        // A resumed session reports what the whole session cost: 0.3 before the limit + 0.2 after.
        if (planRuns === 1)
          return {
            ok: false,
            summary: '',
            costUsd: 0.3,
            turns: 2,
            error: 'limit: five_hour',
            limit: { kind: 'five_hour', resetsAt: null },
            sessionId: 's1',
          };
        return {
          ok: true,
          summary: 'plan',
          structured: { subtasks: [{ title: 'Do it', description: '', role: 'developer', effort: 60 }] },
          costUsd: 0.5,
          turns: 3,
          sessionId: 's1',
        };
      },
    };
    const orc = new Orchestrator(world, { repoPath: repo, dataDir, runner, now: () => now });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Costly' });
    await until(orc, world, () => world.agentPause !== null);
    await orc.idle();
    now = world.agentPause!.resumeAt;
    await until(orc, world, () => world.tasks.some((t) => t.parentId === task.id));
    await orc.idle();
    expect(task.costUsd).toBeCloseTo(0.5);
    expect(world.stats.costUsd).toBeCloseTo(0.5);
  });

  it('keeps reporting the latest usage from the agents', async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    const quota = {
      window: 'five_hour',
      utilization: 81,
      resetsAt: T0,
      status: 'allowed_warning' as const,
      at: T0,
    };
    const runner: AgentRunner = {
      kind: 'fake',
      run: (job, sink, signal) => {
        sink({ type: 'quota', quota });
        return new FakeAgentRunner({ stepMs: 0 }).run(job, sink, signal);
      },
    };
    const orc = new Orchestrator(world, { repoPath: repo, dataDir, runner });
    cleanups.push(() => orc.stop());
    createTask(world, { title: 'Watch usage' });
    await until(orc, world, () => world.agentQuota !== null);
    expect(world.agentQuota).toEqual(quota);
  });
});

describe('limit pause through the hub', () => {
  it('survives a restart and ends with wake_agents or a change of sign-in', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    cleanups.push(() => store.close());
    const options = {
      store,
      seed: 3,
      settings: { mode: 'real' as const, repoPath: repo, repoName: 'repo', runner: 'fake' as const },
      agents: { repoPath: repo, dataDir, runner: new FakeAgentRunner({ stepMs: 0 }) },
    };
    const first = new GameHub(options);
    first.world.agentPause = {
      kind: 'seven_day',
      resumeAt: Date.now() + 86_400_000,
      exact: true,
      since: Date.now(),
      detail: null,
    };
    await first.shutdown();

    const hub = new GameHub(options);
    cleanups.push(() => hub.shutdown());
    expect(hub.world.agentPause?.kind).toBe('seven_day');
    expect(hub.handle({ type: 'wake_agents' })).toBeNull();
    expect(hub.world.agentPause).toBeNull();

    hub.world.agentPause = {
      kind: 'auth',
      resumeAt: Date.now() + 60_000,
      exact: false,
      since: Date.now(),
      detail: null,
    };
    hub.world.agentQuota = { window: 'five_hour', utilization: 50, resetsAt: null, status: 'allowed', at: 1 };
    expect(await hub.configure({ type: 'configure', auth: 'apiKey' })).toBeNull();
    expect(hub.world.settings.agents.auth).toBe('apiKey');
    expect(hub.world.agentPause).toBeNull();
    expect(hub.world.agentQuota).toBeNull();
  });

  it('ends a budget pause as soon as the cap no longer covers today', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    cleanups.push(() => store.close());
    const hub = new GameHub({
      store,
      seed: 3,
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner: new FakeAgentRunner({ stepMs: 0 }) },
    });
    cleanups.push(() => hub.shutdown());
    const now = Date.now();
    recordUsage(hub.world, { day: usageDay(now) }, { costUsd: 0.5, runs: 1 });
    hub.world.budget.dailyUsd = 0.4;
    hub.world.settings.agents.auth = 'apiKey';
    hub.world.agentPause = {
      kind: 'budget',
      resumeAt: now + 3600_000,
      exact: true,
      since: now,
      detail: null,
    };
    // Still over the new cap: the pause stays.
    expect(hub.handle({ type: 'set_budget', dailyUsd: 0.45 })).toBeNull();
    expect(hub.world.agentPause?.kind).toBe('budget');
    // Room again: the pause ends now, not at midnight.
    expect(hub.handle({ type: 'set_budget', dailyUsd: 1 })).toBeNull();
    expect(hub.world.agentPause).toBeNull();
    expect(hub.world.log.at(-1)).toMatchObject({ kind: 'agents_resumed', params: { limit: 'budget' } });
    // A subscription pause is not the budget's to lift.
    hub.world.agentPause = {
      kind: 'five_hour',
      resumeAt: now + 3600_000,
      exact: true,
      since: now,
      detail: null,
    };
    expect(hub.handle({ type: 'set_budget', dailyUsd: null })).toBeNull();
    expect(hub.world.agentPause?.kind).toBe('five_hour');
  });

  it('lets the demo agents work when a Claude limit was pending', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    cleanups.push(() => store.close());
    const hub = new GameHub({
      store,
      seed: 3,
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'sdk' },
      agentFactory: () => ({ repoPath: repo, dataDir, runner: new FakeAgentRunner({ stepMs: 0 }) }),
    });
    cleanups.push(() => hub.shutdown());
    hub.world.agentPause = {
      kind: 'five_hour',
      resumeAt: Date.now() + 3600_000,
      exact: true,
      since: Date.now(),
      detail: null,
    };
    expect(await hub.configure({ type: 'configure', runner: 'fake' })).toBeNull();
    expect(hub.world.settings.runner).toBe('fake');
    expect(hub.world.agentPause).toBeNull();
  });

  it('gives old saves the subscription and no pause', () => {
    const world = createWorld({ seed: 1 }) as Partial<World> & World;
    world.version = 1;
    delete (world as Partial<World>).agentPause;
    delete (world as Partial<World>).agentQuota;
    delete (world.settings.agents as Partial<World['settings']['agents']>).auth;
    const migrated = migrateWorld(JSON.parse(JSON.stringify(world)) as World);
    expect(migrated.agentPause).toBeNull();
    expect(migrated.agentQuota).toBeNull();
    expect(migrated.settings.agents.auth).toBe('subscription');
  });
});
