import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeAgentRunner, LocalGitWorkspaces, git } from '@agent-tycoon/core';
import { budgetReached, emptyUsage, nextUtcMidnight, usageDay } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import type { AgentEventSink, AgentJob, AgentResult, AgentRunner, Workspace } from '@agent-tycoon/core';
import { GameHub, freshSeed } from '../src/hub';
import type { HubOptions } from '../src/hub';
import { Store } from '../src/store';

// The hubs here start the PM's plans and ship finished work by themselves (`autoApprovePlans`,
// `autoAccept`): plan approval and the owner's review have tests of their own in orchestrator.test.ts.

const exec = promisify(execFile);
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function tempRepo(): Promise<{ repo: string; dataDir: string }> {
  const root = await mkdtemp(join(tmpdir(), 'agent-tycoon-settings-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const repo = join(root, 'repo');
  await exec('git', ['init', '-q', '-b', 'main', repo]);
  await writeFile(join(repo, 'README.md'), '# Demo\n');
  await git(repo, 'add', '-A');
  await git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
  return { repo, dataDir: join(root, 'data') };
}

/** A fake runner whose implementations fail while `failing` is set. */
class FlakyRunner implements AgentRunner {
  readonly kind = 'fake';
  failing = true;
  private inner = new FakeAgentRunner({ stepMs: 0 });
  run(job: AgentJob, sink: AgentEventSink, signal: AbortSignal): Promise<AgentResult> {
    if (job.kind === 'implement' && this.failing)
      return Promise.resolve({ ok: false, summary: '', costUsd: 0.01, turns: 1, error: 'boom' });
    return this.inner.run(job, sink, signal);
  }
}

function makeHub(dataDir: string, runner: () => AgentRunner, store = new Store(':memory:')): GameHub {
  const options: HubOptions = {
    store,
    seed: 11,
    agentFactory: (settings) => ({
      repoPath: settings.repoPath!,
      dataDir,
      runner: runner(),
      maxParallel: settings.agents.maxParallel,
      push: settings.agents.push,
      openPr: settings.agents.openPr,
    }),
  };
  const hub = new GameHub(options);
  hub.world.settings.agents.autoApprovePlans = true;
  hub.world.settings.agents.autoAccept = true;
  cleanups.push(
    () => store.close(),
    () => hub.shutdown(),
  );
  return hub;
}

/** Same as makeHub but on an existing store, as after a server restart (the store stays open). */
function reopen(store: Store, dataDir: string, runner: AgentRunner): GameHub {
  const hub = new GameHub({
    store,
    agentFactory: (settings) => ({ repoPath: settings.repoPath!, dataDir, runner }),
  });
  hub.world.settings.agents.autoApprovePlans = true;
  hub.world.settings.agents.autoAccept = true;
  cleanups.push(() => hub.shutdown());
  return hub;
}

async function drive(hub: GameHub, pred: () => boolean, ms = 10_000): Promise<void> {
  const start = Date.now();
  let now = 1000;
  while (!pred()) {
    if (Date.now() - start > ms) throw new Error('timed out');
    hub.tick((now += 1000));
    await new Promise((r) => setTimeout(r, 2));
  }
}

describe('settings from the UI', () => {
  it('remembers a runner picked before the repository', async () => {
    const { repo, dataDir } = await tempRepo();
    const hub = makeHub(dataDir, () => new FakeAgentRunner({ stepMs: 0 }));
    expect(await hub.configure({ type: 'configure', runner: 'fake' })).toBeNull();
    expect(hub.world.settings).toMatchObject({ mode: 'sim', runner: 'fake' });
    expect(hub.handle({ type: 'speed', speed: 4 })).toBeNull();
    expect(await hub.configure({ type: 'configure', repoPath: repo })).toBeNull();
    expect(hub.world.settings).toMatchObject({ mode: 'real', runner: 'fake' });
    // The demo's ×4 does not come along: a repository runs in real time.
    expect(hub.world.clock.speed).toBe(1);
  });

  it('releases nothing when a repository task finishes or the repository changes', async () => {
    const first = await tempRepo();
    const second = await tempRepo();
    const hub = makeHub(first.dataDir, () => new FakeAgentRunner({ stepMs: 0 }));
    await hub.configure({ type: 'configure', repoPath: first.repo, runner: 'fake' });
    hub.handle({ type: 'create_task', title: 'Add a changelog' });
    const task = hub.world.tasks.find((t) => t.source === 'user' && t.parentId === null)!;
    await drive(hub, () => task.status === 'done' && hub.world.project.phase === 'planning');
    const shipped = hub.world.company.releases.length;
    expect(shipped).toBe(0);

    await hub.configure({ type: 'configure', repoPath: second.repo });
    for (let i = 0; i < 5; i++) hub.tick(100_000 + i * 1000);
    expect(hub.world.company.releases).toHaveLength(shipped);
    expect(hub.world.project.phase).toBe('planning');
  });

  it('gives the simulation fresh work when leaving an empty repository', async () => {
    const { repo, dataDir } = await tempRepo();
    const hub = makeHub(dataDir, () => new FakeAgentRunner({ stepMs: 0 }));
    await hub.configure({ type: 'configure', repoPath: repo, runner: 'fake' });
    const repoProject = hub.world.project.id;
    await hub.configure({ type: 'configure', repoPath: null });
    expect(hub.world.project.id).not.toBe(repoProject);
    expect(hub.world.tasks.some((t) => t.projectId === hub.world.project.id && t.status !== 'done')).toBe(
      true,
    );
  });

  it('delivers what the old agents logged while they were stopping', async () => {
    const { repo, dataDir } = await tempRepo();
    const hub = makeHub(dataDir, () => new FakeAgentRunner({ stepMs: 0 }));
    await hub.configure({ type: 'configure', repoPath: repo, runner: 'fake' });
    const late = { ...hub.world.log.at(-1)!, key: 'test.late' };
    // As if a finalizer finished during stop(): its events sit in the old orchestrator.
    (hub.orchestrator as unknown as { pending: { events: unknown[] } }).pending.events.push(late);
    await hub.configure({ type: 'configure', runner: 'sdk' });
    const seen: string[] = [];
    hub.subscribe((data) => {
      const message = JSON.parse(data) as { type: string; events?: { key: string }[] };
      if (message.type === 'tick') seen.push(...message.events!.map((e) => e.key));
    });
    hub.tick(5000);
    expect(seen).toContain('test.late');
  });

  it('refuses a second configuration while the first is still checking the repository', async () => {
    const { repo, dataDir } = await tempRepo();
    const hub = makeHub(dataDir, () => new FakeAgentRunner({ stepMs: 0 }));
    const first = hub.configure({ type: 'configure', repoPath: repo, runner: 'fake' });
    expect(await hub.configure({ type: 'configure', repoPath: repo, runner: 'sdk' })).toBe('busy');
    expect(await first).toBeNull();
    expect(hub.world.settings.runner).toBe('fake');
  });

  it('switches a running office to a repository and back without a restart', async () => {
    const { repo, dataDir } = await tempRepo();
    const hub = makeHub(dataDir, () => new FakeAgentRunner({ stepMs: 0 }));
    expect(hub.world.settings.mode).toBe('sim');
    expect(hub.orchestrator).toBeNull();

    expect(await hub.configure({ type: 'configure', repoPath: join(repo, 'nope') })).toBe('repo_invalid');
    expect(hub.world.settings.mode).toBe('sim');

    expect(await hub.configure({ type: 'configure', repoPath: repo, runner: 'fake' })).toBeNull();
    expect(hub.world.settings).toMatchObject({
      mode: 'real',
      repoPath: repo,
      repoName: 'repo',
      runner: 'fake',
    });
    expect(hub.world.tasks.every((t) => t.source === 'user')).toBe(true);
    const orchestrator = hub.orchestrator;
    expect(orchestrator).not.toBeNull();

    hub.handle({ type: 'create_task', title: 'Add a changelog' });
    const task = hub.world.tasks.find((t) => t.source === 'user' && t.parentId === null)!;
    await drive(hub, () => task.status === 'done');
    expect(task.branch).toMatch(/^agent-tycoon\//);

    // Agent options apply in place: the same agents keep running.
    await hub.configure({ type: 'configure', push: true, maxParallel: 3, model: 'claude-sonnet-5-5' });
    expect(hub.orchestrator).toBe(orchestrator);
    expect(hub.world.settings.agents).toMatchObject({
      push: true,
      maxParallel: 3,
      model: 'claude-sonnet-5-5',
    });

    expect(await hub.configure({ type: 'configure', repoPath: null })).toBeNull();
    expect(hub.world.settings).toMatchObject({ mode: 'sim', repoPath: null, autoProjects: true });
    expect(hub.orchestrator).toBeNull();
  });

  it('starts a new company in the same repository with the same settings', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    // The first company's agents work slowly enough to be caught mid-run; the second's are quick.
    let runners = 0;
    const hub = makeHub(dataDir, () => new FakeAgentRunner({ stepMs: runners++ === 0 ? 60 : 0 }), store);
    await hub.configure({ type: 'configure', repoPath: repo, runner: 'fake', push: false, maxParallel: 3 });
    hub.handle({ type: 'rename_company', name: 'First Co' });
    hub.handle({ type: 'create_task', title: 'Add a changelog' });
    const task = hub.world.tasks.find((t) => t.source === 'user' && t.parentId === null)!;
    // Caught while a subtask runs in the task's worktree (planning alone opens no branch).
    await drive(hub, () => task.branch !== null && hub.orchestrator!.activeJobs > 0);
    hub.save();
    const saved = store.countEvents(hub.workspaceId);
    expect(saved).toBeGreaterThan(0);
    const messages: string[] = [];
    hub.subscribe((m) => messages.push(m));
    const before = { world: hub.world, orchestrator: hub.orchestrator, rev: JSON.parse(messages[0]!).rev };

    const replacing = hub.newGame({ type: 'new_game', companyName: 'Second Co' });
    // Until the new world is in place, commands are refused rather than applied to the old one.
    expect(hub.handle({ type: 'pause' })).toBe('busy');
    expect(await replacing).toBeNull();
    expect(hub.world.clock.paused).toBe(false);
    // A fresh world: new company, no old tasks, no agent busy; the office settings carried over.
    expect(hub.world).not.toBe(before.world);
    expect(hub.world.seed).not.toBe(before.world.seed);
    expect(hub.world.company.name).toBe('Second Co');
    expect(hub.world.workspaceId).toBe(before.world.workspaceId);
    expect(hub.world.tasks.some((t) => t.source === 'user')).toBe(false);
    expect(hub.world.agents.every((a) => a.taskId === null)).toBe(true);
    expect(hub.world.settings).toMatchObject({
      mode: 'real',
      repoPath: repo,
      repoName: 'repo',
      runner: 'fake',
    });
    expect(hub.world.settings.agents).toMatchObject({ push: false, maxParallel: 3 });
    expect(hub.orchestrator).not.toBeNull();
    expect(hub.orchestrator).not.toBe(before.orchestrator);
    expect(before.orchestrator!.activeJobs).toBe(0);
    // The old agents' worktree is gone (the branch stays); clients got a snapshot of the new world.
    expect((await git(repo, 'worktree', 'list')).split('\n')).toHaveLength(1);
    expect((await git(repo, 'branch', '--list', 'agent-tycoon/*')).trim()).not.toBe('');
    const last = JSON.parse(messages.at(-1)!);
    expect(last.type).toBe('snapshot');
    expect(last.rev).toBeGreaterThan(before.rev);
    expect(last.world.company.name).toBe('Second Co');
    expect(hub.handle({ type: 'pause' })).toBeNull();
    expect(hub.handle({ type: 'resume' })).toBeNull();
    // The new company works: the new agents take the task off the backlog (a fake run can be
    // over between two ticks, so "running right now" is not something to wait for).
    hub.handle({ type: 'create_task', title: 'Add a README' });
    const next = hub.world.tasks.find((t) => t.source === 'user' && t.parentId === null)!;
    await drive(hub, () => next.status !== 'backlog');
    expect(next.assigneeId ?? next.status).toBeTruthy();
    // Its events reach the history: their ids carry on after the old company's rows.
    expect(hub.world.nextId).toBeGreaterThan(before.world.nextId);
    hub.save();
    expect(store.countEvents(hub.workspaceId)).toBeGreaterThan(saved);
  }, 15_000);

  it('loads a save into a running office: agents stopped, the repository and settings kept', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    const hub = makeHub(dataDir, () => new FakeAgentRunner({ stepMs: 60 }), store);
    await hub.configure({ type: 'configure', repoPath: repo, runner: 'fake', maxParallel: 2 });
    hub.handle({ type: 'create_task', title: 'Add a changelog' });
    const task = hub.world.tasks.find((t) => t.source === 'user' && t.parentId === null)!;
    await drive(hub, () => task.branch !== null && hub.orchestrator!.activeJobs > 0);
    const before = { world: hub.world, orchestrator: hub.orchestrator };

    // A demo office from another computer, with unfinished work of its own.
    const other = new GameHub({ seed: 3 });
    other.world.settings.agents.autoApprovePlans = true;
    other.world.settings.agents.autoAccept = true;
    other.handle({ type: 'rename_company', name: 'Elsewhere' });
    other.handle({ type: 'create_task', title: 'Carried over' });
    const loading = hub.importSave(JSON.parse(JSON.stringify(other.world)));
    expect(hub.handle({ type: 'pause' })).toBe('busy');
    expect(await loading).toBeNull();

    expect(hub.world.company.name).toBe('Elsewhere');
    expect(hub.world.settings).toMatchObject({
      mode: 'real',
      repoPath: repo,
      runner: 'fake',
      autoProjects: false,
    });
    expect(hub.world.settings.agents.maxParallel).toBe(2);
    // The demo's generated work stays behind; the user's own task moves to this repository.
    expect(hub.world.tasks.every((t) => t.source === 'user')).toBe(true);
    expect(hub.world.tasks.find((t) => t.title === 'Carried over')).toMatchObject({
      status: 'backlog',
      projectId: hub.world.project.id,
    });
    expect(before.orchestrator!.activeJobs).toBe(0);
    expect(hub.orchestrator).not.toBeNull();
    expect(hub.orchestrator).not.toBe(before.orchestrator);
    expect((await git(repo, 'worktree', 'list')).split('\n')).toHaveLength(1);
    expect(hub.world.nextId).toBeGreaterThanOrEqual(before.world.nextId);
    expect(store.countBackups(hub.workspaceId)).toBe(1);
    // The loaded office works.
    const next = hub.world.tasks.find((t) => t.title === 'Carried over')!;
    await drive(hub, () => next.status !== 'backlog');
  }, 15_000);

  it('keeps the office and restarts its agents when moving a save in fails after they stopped', async () => {
    const { repo, dataDir } = await tempRepo();
    const errors: unknown[] = [];
    const store = new Store(':memory:');
    const hub = new GameHub({
      store,
      seed: 11,
      onError: (e) => errors.push(e),
      agentFactory: (settings) => ({
        repoPath: settings.repoPath!,
        dataDir,
        runner: new FakeAgentRunner({ stepMs: 0 }),
      }),
    });
    hub.world.settings.agents.autoApprovePlans = true;
    hub.world.settings.agents.autoAccept = true;
    cleanups.push(
      () => store.close(),
      () => hub.shutdown(),
    );
    await hub.configure({ type: 'configure', repoPath: repo, runner: 'fake' });
    const before = { world: hub.world, orchestrator: hub.orchestrator };
    // The dry run passes; the real move, after the agents stopped, fails.
    const inner = hub as unknown as {
      moveIn: (old: World, saved: World) => { world: World; events: World['log'] };
    };
    const moveIn = inner.moveIn.bind(hub);
    let calls = 0;
    inner.moveIn = (old, saved) => {
      if (++calls === 2) throw new Error('boom');
      return moveIn(old, saved);
    };
    expect(await hub.importSave(JSON.parse(JSON.stringify(new GameHub({ seed: 3 }).world)))).toBe(
      'save_failed',
    );
    expect(hub.world).toBe(before.world);
    expect(errors).toHaveLength(1);
    expect(hub.orchestrator).not.toBeNull();
    expect(hub.orchestrator).not.toBe(before.orchestrator);
    expect(hub.handle({ type: 'pause' })).toBeNull();
    hub.handle({ type: 'resume' });
    hub.handle({ type: 'create_task', title: 'Still working' });
    const task = hub.world.tasks.find((t) => t.title === 'Still working')!;
    await drive(hub, () => task.status !== 'backlog');
  }, 15_000);

  it('loads a save with a run the other app lost: said once, by the new office, to its history and founder', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    const hub = makeHub(dataDir, () => new FakeAgentRunner({ stepMs: 60 }), store);
    await hub.configure({ type: 'configure', repoPath: repo, runner: 'fake' });
    hub.handle({ type: 'create_task', title: 'Add a changelog' });
    await drive(hub, () => hub.world.tasks.some((t) => t.run?.status === 'running'));
    // The save another app's crash left behind: a run still going in it.
    const crashed = structuredClone(hub.world);
    crashed.founder.persona.reportAll = true;
    hub.save();
    const lostRuns = () =>
      (store['db'].prepare("SELECT kind FROM events WHERE kind = 'run_lost'").all() as unknown[]).length;
    expect(lostRuns()).toBe(0);

    expect(await hub.importSave(JSON.parse(JSON.stringify(crashed)))).toBeNull();
    const lost = hub.world.tasks.find((t) => t.run?.status === 'lost')!;
    expect(lost.attempts.lost).toBe(1);
    // Once in the history (the dry run's copy left nothing), and the founder reports it.
    expect(hub.world.log.filter((e) => e.kind === 'run_lost')).toHaveLength(1);
    expect(lostRuns()).toBe(1);
    await drive(hub, () =>
      hub.world.founder.conversation.messages.some((m) => m.line?.key === 'founder_report.run_lost'),
    );
    hub.save();
    expect(lostRuns()).toBe(1);
  }, 15_000);

  it('takes back its own export in a real office without starting the work over', async () => {
    const { repo, dataDir } = await tempRepo();
    const hub = makeHub(dataDir, () => new FakeAgentRunner({ stepMs: 0 }));
    await hub.configure({ type: 'configure', repoPath: repo, runner: 'fake' });
    hub.handle({ type: 'create_task', title: 'Add a changelog' });
    const task = hub.world.tasks.find((t) => t.source === 'user' && t.parentId === null)!;
    await drive(hub, () => task.status === 'done');
    const exported = JSON.parse(JSON.stringify(hub.world)) as World;
    expect(await hub.importSave(exported)).toBeNull();
    expect(hub.world.tasks.find((t) => t.id === task.id)).toMatchObject({
      status: 'done',
      branch: task.branch,
    });
    expect(hub.world.project.id).toBe(exported.project.id);
  }, 15_000);

  it('hands a tool switch to the runner for the next runs', async () => {
    const { repo, dataDir } = await tempRepo();
    const fake = new FakeAgentRunner({ stepMs: 0 });
    const configure = vi.fn();
    const hub = makeHub(dataDir, () => ({ kind: 'fake', run: fake.run.bind(fake), configure }));
    await hub.configure({ type: 'configure', repoPath: repo, runner: 'fake' });
    expect(hub.handle({ type: 'research', tool: 'webSearch', enabled: false })).toBeNull();
    expect(hub.world.settings.agents.tools).toEqual({ webSearch: false, webFetch: true });
    expect(configure).toHaveBeenLastCalledWith(
      expect.objectContaining({ tools: { webSearch: false, webFetch: true } }),
    );
  });

  it('keeps fixed agent options and the daily budget across a new game', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    const hub = new GameHub({
      store,
      seed: 12,
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner: new FakeAgentRunner({ stepMs: 0 }) },
    });
    hub.world.settings.agents.autoApprovePlans = true;
    hub.world.settings.agents.autoAccept = true;
    cleanups.push(
      () => store.close(),
      () => hub.shutdown(),
    );
    expect(hub.orchestrator).not.toBeNull();
    expect(hub.handle({ type: 'set_budget', dailyUsd: 5, dailyTokens: 200_000 })).toBeNull();
    expect(await hub.newGame({ type: 'new_game' })).toBeNull();
    expect(hub.orchestrator).not.toBeNull();
    // The daily budget is the office's setting and survives starting over.
    expect(hub.world.budget).toEqual({ dailyUsd: 5, dailyTokens: 200_000 });
    hub.handle({ type: 'create_task', title: 'Add a README' });
    const task = hub.world.tasks.find((t) => t.source === 'user' && t.parentId === null)!;
    await drive(hub, () => task.status === 'done');
  });

  it("carries today's spend and a budget pause into a new game, so the limit still holds", async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    const hub = new GameHub({
      store,
      seed: 12,
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner: new FakeAgentRunner({ stepMs: 0 }) },
    });
    hub.world.settings.agents.autoApprovePlans = true;
    hub.world.settings.agents.autoAccept = true;
    cleanups.push(
      () => store.close(),
      () => hub.shutdown(),
    );
    hub.world.settings.agents.auth = 'apiKey';
    expect(hub.handle({ type: 'set_budget', dailyUsd: 5 })).toBeNull();
    const now = Date.now();
    const today = { day: usageDay(now), usage: { ...emptyUsage(), costUsd: 6 } };
    const yesterday = { day: usageDay(now - 86_400_000), usage: { ...emptyUsage(), costUsd: 9 } };
    hub.world.stats.daily = [yesterday, today];
    const pause = {
      kind: 'budget' as const,
      resumeAt: nextUtcMidnight(now),
      exact: true,
      since: now,
      detail: null,
    };
    hub.world.agentPause = pause;
    expect(await hub.newGame({ type: 'new_game' })).toBeNull();
    expect(hub.world.stats.daily).toEqual([today]);
    expect(hub.world.stats.costUsd).toBe(6);
    expect(hub.world.stats.usage).toEqual(today.usage);
    expect(hub.world.agentPause).toEqual(pause);
    expect(budgetReached(hub.world, Date.now())).toBe('usd');
    // The new company's first task waits for tomorrow like the old one's would have.
    hub.handle({ type: 'create_task', title: 'Add a README' });
    for (let i = 0, at = 1000; i < 20; i++) {
      hub.tick((at += 1000));
      await new Promise((r) => setTimeout(r, 2));
    }
    const task = hub.world.tasks.find((t) => t.source === 'user' && t.parentId === null)!;
    expect(task.status).toBe('backlog');
  });

  it('marks a subtask the agents gave up on and retries it on request', async () => {
    const { repo, dataDir } = await tempRepo();
    const runner = new FlakyRunner();
    const hub = makeHub(dataDir, () => runner);
    await hub.configure({ type: 'configure', repoPath: repo, runner: 'fake' });
    hub.handle({ type: 'create_task', title: 'Fix the login page' });
    const parent = hub.world.tasks.find((t) => t.source === 'user' && t.parentId === null)!;
    const children = () => hub.world.tasks.filter((t) => t.parentId === parent.id);
    await drive(hub, () => children().some((c) => c.blocked));
    expect(parent.status).not.toBe('done');

    runner.failing = false;
    hub.handle({ type: 'retry_task', taskId: parent.id });
    expect(children().some((c) => c.blocked)).toBe(false);
    await drive(hub, () => parent.status === 'done');
  });

  it('keeps a stuck subtask stuck across a restart', async () => {
    const { repo, dataDir } = await tempRepo();
    const runner = new FlakyRunner();
    const store = new Store(':memory:');
    const hub = makeHub(dataDir, () => runner, store);
    await hub.configure({ type: 'configure', repoPath: repo, runner: 'fake' });
    hub.handle({ type: 'create_task', title: 'Fix the login page' });
    const parentId = hub.world.tasks.find((t) => t.source === 'user')!.id;
    await drive(hub, () => hub.world.tasks.some((t) => t.parentId === parentId && t.blocked));
    await hub.shutdown();

    runner.failing = false;
    const restarted = reopen(store, dataDir, runner);
    expect(restarted.orchestrator).not.toBeNull();
    let now = 0;
    for (let i = 0; i < 20; i++) restarted.tick((now += 1000));
    await restarted.orchestrator!.idle();
    const stuck = restarted.world.tasks.filter((t) => t.parentId === parentId && t.blocked);
    expect(stuck).toHaveLength(1);
    expect(stuck[0]?.status).toBe('backlog');
  });

  it('keeps a PM who asked the owner waiting across a restart', async () => {
    const { repo, dataDir } = await tempRepo();
    const runner = new FakeAgentRunner({ stepMs: 0 });
    const store = new Store(':memory:');
    const hub = makeHub(dataDir, () => runner, store);
    await hub.configure({ type: 'configure', repoPath: repo, runner: 'fake' });
    hub.handle({ type: 'create_task', title: 'Which login?' });
    const task = hub.world.tasks.find((t) => t.title === 'Which login?')!;
    const pm = hub.world.agents.find((a) => a.role === 'pm')!;
    // The PM asked while planning, and the server stopped before the owner answered.
    task.status = 'in_progress';
    task.assigneeId = pm.id;
    task.question = { text: 'Email or phone?', options: [], agentId: pm.id, since: 1, answer: null };
    task.waiting = { since: 1, agentId: pm.id };
    pm.taskId = task.id;
    pm.activity = 'waiting';
    await hub.shutdown();

    // Started the way the server starts, with its settings, so running work is recovered.
    const restarted = new GameHub({
      store,
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agentFactory: (settings) => ({ repoPath: settings.repoPath!, dataDir, runner }),
    });
    cleanups.push(() => restarted.shutdown());
    expect(restarted.world.tasks.find((t) => t.id === task.id)).toMatchObject({ assigneeId: null });
    const again = restarted.world.agents.find((a) => a.id === pm.id)!;
    expect(again).toMatchObject({ taskId: task.id, activity: 'waiting' });
    expect(restarted.handle({ type: 'answer_question', taskId: task.id, answer: 'Email' })).toBeNull();
    expect(again).toMatchObject({ taskId: null, activity: 'idle' });
  });

  it('starts unfinished work over when the repository changes', async () => {
    const first = await tempRepo();
    const second = await tempRepo();
    const runner = new FlakyRunner();
    const hub = makeHub(first.dataDir, () => runner);
    await hub.configure({ type: 'configure', repoPath: first.repo, runner: 'fake' });
    hub.handle({ type: 'create_task', title: 'Fix the login page' });
    const parent = hub.world.tasks.find((t) => t.source === 'user')!;
    await drive(hub, () => hub.world.tasks.some((t) => t.parentId === parent.id && t.blocked));
    expect(parent.branch).not.toBeNull();

    await hub.configure({ type: 'configure', repoPath: second.repo });
    expect(hub.world.tasks.filter((t) => t.parentId === parent.id)).toHaveLength(0);
    expect(parent).toMatchObject({ status: 'backlog', branch: null, progress: 0, blocked: false });
    expect(hub.world.agents.every((a) => a.taskId === null)).toBe(true);
    // The old worktree is gone, so coming back to the first repository works again.
    expect((await git(first.repo, 'worktree', 'list')).split('\n')).toHaveLength(1);
    runner.failing = false;
    await hub.configure({ type: 'configure', repoPath: first.repo });
    await drive(hub, () => parent.status === 'done');
  });
});

describe('freshSeed', () => {
  it('differs from the previous seed even in the same millisecond past 2^32', () => {
    // Date.now() is far above 2^32; the world keeps only the low 32 bits of it.
    const now = 1_760_000_000_123;
    const spy = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      const previous = now >>> 0;
      // What createWorld stores is the seed's low 32 bits: those must differ.
      expect(freshSeed(previous) >>> 0).not.toBe(previous);
      expect(freshSeed(previous + 7)).toBe(previous);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('replacing the office', () => {
  it('keeps the company a new game replaces in the backups, and refuses when it cannot', async () => {
    const store = new Store(':memory:');
    const hub = new GameHub({ store, seed: 21 });
    hub.world.settings.agents.autoApprovePlans = true;
    hub.world.settings.agents.autoAccept = true;
    cleanups.push(
      () => store.close(),
      () => hub.shutdown(),
    );
    const kept: World[] = [];
    const backup = vi.spyOn(store, 'backupWorld').mockImplementation((world) => void kept.push(world));
    const old = hub.world;
    expect(await hub.newGame({ type: 'new_game' })).toBeNull();
    expect(kept).toEqual([old]);
    // Without the copy nothing is replaced.
    backup.mockImplementation(() => {
      throw new Error('disk full');
    });
    const current = hub.world;
    expect(await hub.newGame({ type: 'new_game' })).toBe('backup_failed');
    expect(hub.world).toBe(current);
    expect(hub.handle({ type: 'speed', speed: 2 })).toBeNull();
  });

  it('does not wait for agents that will not stop', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    let started = false;
    // An agent run that ignores the stop, like a hung push or SDK call.
    const stuck: AgentRunner = {
      kind: 'fake',
      run: () => {
        started = true;
        return new Promise<AgentResult>(() => {});
      },
    };
    const errors: unknown[] = [];
    const hub = new GameHub({
      store,
      seed: 22,
      stopTimeoutMs: 50,
      onError: (err) => errors.push(err),
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner: stuck },
    });
    hub.world.settings.agents.autoApprovePlans = true;
    hub.world.settings.agents.autoAccept = true;
    cleanups.push(() => store.close());
    hub.handle({ type: 'create_task', title: 'Never ends' });
    await drive(hub, () => started);
    // Moving to another repository goes on without the stuck agents, and their late work
    // lands in a world nobody uses any more.
    const { repo: other } = await tempRepo();
    const before = hub.world;
    expect(await hub.configure({ type: 'configure', repoPath: other })).toBeNull();
    expect(String(errors.at(-1))).toMatch(/did not stop in time/);
    expect(hub.world).not.toBe(before);
    before.stats.tasksDone += 5;
    before.tasks.length = 0;
    expect(hub.world.stats.tasksDone).toBe(0);
    expect(hub.world.tasks.some((t) => t.title === 'Never ends')).toBe(true);
    // Leaving the repository for another runner while they hang again: the runner is kept
    // in the office's world, not in the one left behind.
    started = false;
    await drive(hub, () => started);
    expect(await hub.configure({ type: 'configure', repoPath: '', runner: 'sdk' })).toBeNull();
    expect(hub.world.settings).toMatchObject({ mode: 'sim', runner: 'sdk' });
    expect(await hub.newGame({ type: 'new_game' })).toBeNull();
    hub.stop();
  });

  it('leaves the worktree to the next agents when a push outlives the stop', async () => {
    const { repo, dataDir } = await tempRepo();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let pushing = false;
    const removed: string[] = [];
    // A push that hangs until the test lets it go; removals are only counted.
    class SlowPush extends LocalGitWorkspaces {
      override async push(): Promise<void> {
        pushing = true;
        await gate;
      }
      override remove(workspace: Workspace): Promise<void> {
        removed.push(workspace.path);
        return super.remove(workspace);
      }
    }
    const errors: unknown[] = [];
    const hub = new GameHub({
      seed: 23,
      stopTimeoutMs: 50,
      onError: (err) => errors.push(err),
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: {
        repoPath: repo,
        dataDir,
        runner: new FakeAgentRunner({ stepMs: 0 }),
        workspaces: new SlowPush(repo, dataDir),
        push: true,
      },
    });
    hub.world.settings.agents.autoApprovePlans = true;
    hub.world.settings.agents.autoAccept = true;
    hub.handle({ type: 'create_task', title: 'Pushed late' });
    await drive(hub, () => pushing);
    // Another runner in the same repository: the next agents take the task's worktree over.
    expect(await hub.configure({ type: 'configure', runner: 'sdk' })).toBeNull();
    expect(String(errors.at(-1))).toMatch(/did not stop in time/);
    release();
    const task = hub.world.tasks.find((t) => t.title === 'Pushed late')!;
    await drive(hub, () => task.status === 'done');
    await hub.orchestrator!.idle();
    // Only the agents that finished the task removed its worktree, the stopped ones never.
    expect(removed).toHaveLength(1);
    hub.stop();
  });

  it('lets an agent that outlives the stop change no worktree', async () => {
    const { repo, dataDir } = await tempRepo();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let hung = false;
    let released = false;
    const late: string[] = [];
    const fake = new FakeAgentRunner({ stepMs: 0 });
    // The first implementation ignores the stop and reports success only when let go.
    const runner: AgentRunner = {
      kind: 'fake',
      run: async (job, sink, signal) => {
        if (job.kind !== 'implement' || hung) return fake.run(job, sink, signal);
        hung = true;
        await gate;
        return { ok: true, summary: 'late', costUsd: 0, turns: 1 };
      },
    };
    // Counts what reaches the worktrees once the hung run is let go.
    class Watched extends LocalGitWorkspaces {
      override commit(workspace: Workspace, message: string): Promise<boolean> {
        if (released) late.push(`commit ${message.split('\n')[0]}`);
        return super.commit(workspace, message);
      }
      override clean(workspace: Workspace): Promise<void> {
        if (released) late.push('clean');
        return super.clean(workspace);
      }
    }
    const hub = new GameHub({
      seed: 24,
      stopTimeoutMs: 50,
      onError: () => undefined,
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner, workspaces: new Watched(repo, dataDir) },
    });
    hub.world.settings.agents.autoApprovePlans = true;
    hub.world.settings.agents.autoAccept = true;
    hub.handle({ type: 'create_task', title: 'Finished late' });
    await drive(hub, () => hung);
    expect(await hub.configure({ type: 'configure', runner: 'sdk' })).toBeNull();
    const task = hub.world.tasks.find((t) => t.title === 'Finished late')!;
    await drive(hub, () => task.status === 'done');
    await hub.orchestrator!.idle();
    released = true;
    release();
    await new Promise((r) => setTimeout(r, 200));
    // The stopped agent's result neither committed nor cleaned anything.
    expect(late).toEqual([]);
    hub.stop();
  });
});
