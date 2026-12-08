import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import type { World } from '@agent-tycoon/shared';
import { FakeAgentRunner, createPullRequest, git, isGitRepo } from '@agent-tycoon/core';
import type { AgentJob } from '@agent-tycoon/core';
import { GameHub } from '../src/hub';
import { Store } from '../src/store';

// The hubs here start the PM's plans and ship finished work by themselves (`autoApprovePlans`,
// `autoAccept`): plan approval and the owner's review have tests of their own in orchestrator.test.ts.

const exec = promisify(execFile);
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function tempRepo(): Promise<{ repo: string; dataDir: string; root: string }> {
  const root = await mkdtemp(join(tmpdir(), 'agent-tycoon-repro-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const repo = join(root, 'repo');
  await exec('git', ['init', '-q', '-b', 'main', repo]);
  await writeFile(join(repo, 'README.md'), '# Demo\n');
  await git(repo, 'add', '-A');
  await git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
  return { repo, dataDir: join(root, 'data'), root };
}

describe('regression: server bugs', () => {
  it('a world saved in a repository and started without one gets demo work again', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    cleanups.push(() => store.close());
    const real = new GameHub({
      store,
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner: new FakeAgentRunner({ stepMs: 0 }) },
    });
    real.world.settings.agents.autoApprovePlans = true;
    real.world.settings.agents.autoAccept = true;
    real.handle({ type: 'create_task', title: 'Real work' });
    await real.shutdown();
    // What index.ts does when the saved repository is gone or AGENT_TYCOON_MODE=sim.
    const sim = new GameHub({
      store,
      settings: { mode: 'sim', repoPath: null, repoName: null, runner: 'fake' },
    });
    sim.world.settings.agents.autoApprovePlans = true;
    sim.world.settings.agents.autoAccept = true;
    cleanups.push(() => sim.shutdown());
    expect(sim.world.settings).toMatchObject({ mode: 'sim', repoPath: null, autoProjects: true });
    const open = sim.world.tasks.filter((t) => t.projectId === sim.world.project.id && t.status !== 'done');
    expect(open.length).toBeGreaterThan(0);
  });

  it('cancelling every subtask removes the task they were split from', async () => {
    const { repo, dataDir } = await tempRepo();
    const hub = new GameHub({
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner: new FakeAgentRunner({ stepMs: 50 }) },
    });
    hub.world.settings.agents.autoApprovePlans = true;
    hub.world.settings.agents.autoAccept = true;
    cleanups.push(() => hub.shutdown());
    hub.handle({ type: 'create_task', title: 'Add a settings page' });
    const parent = hub.world.tasks.find((t) => t.source === 'user')!;
    let now = 1000;
    const deadline = Date.now() + 20_000;
    const children = () => hub.world.tasks.filter((t) => t.parentId === parent.id);
    while (children().length === 0 && Date.now() < deadline) {
      hub.tick((now += 1000));
      await new Promise((r) => setTimeout(r, 2));
    }
    expect(children().length).toBeGreaterThan(1);
    const [first, ...rest] = children();
    hub.handle({ type: 'cancel_task', taskId: first!.id });
    // Another subtask is left: the parent stays.
    expect(hub.world.tasks).toContain(parent);
    for (const child of rest) hub.handle({ type: 'cancel_task', taskId: child.id });
    // Nothing of it is left: the parent goes too, instead of staying in progress for good.
    expect(hub.world.tasks.some((t) => t.id === parent.id)).toBe(false);
    expect(
      hub.world.agents.every((a) => a.taskId === null || hub.world.tasks.some((t) => t.id === a.taskId)),
    ).toBe(true);
    await hub.orchestrator!.idle();
  });

  it('a user task the sim left in review is planned after switching to real mode', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    const sim = new GameHub({ store, seed: 5 });
    sim.world.settings.agents.autoApprovePlans = true;
    sim.world.settings.agents.autoAccept = true;
    sim.handle({ type: 'create_task', title: 'Half done in sim' });
    const t = sim.world.tasks.find((x) => x.source === 'user')!;
    // What the simulation does when the work part finishes: status review, waiting for QA.
    t.status = 'review';
    t.progress = t.effort;
    // ...and the only QA is in the middle of reviewing it.
    const qa = sim.world.agents.find((a) => a.role === 'qa')!;
    for (const other of sim.world.agents.filter((a) => a.role === 'qa' && a !== qa)) other.role = 'developer';
    t.reviewerId = qa.id;
    qa.taskId = t.id;
    qa.activity = 'reviewing';
    sim.save();

    const real = new GameHub({
      store,
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner: new FakeAgentRunner({ stepMs: 0 }) },
    });
    real.world.settings.agents.autoApprovePlans = true;
    real.world.settings.agents.autoAccept = true;
    cleanups.push(
      () => store.close(),
      () => real.shutdown(),
    );
    const task = real.world.tasks.find((x) => x.source === 'user')!;
    expect(task.reviewerId).toBeNull();
    expect(real.world.agents.find((a) => a.id === qa.id)!.activity).toBe('idle');
    // Ticks until the work is done: git and the agents run between ticks, so how many ticks
    // that takes depends on the machine's load (a fixed count was flaky under `pnpm check`).
    let now = 1000;
    const deadline = Date.now() + 20_000;
    while (task.status !== 'done' && Date.now() < deadline) {
      real.tick((now += 1000));
      await new Promise((r) => setTimeout(r, 2));
    }
    await real.orchestrator!.idle();
    // Expected: planned and executed (or completed). Observed: stays in 'review' forever, no subtasks.
    expect(task.status).toBe('done');
  });

  it('the demo office starts fresh when it first moves onto a repository', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    const sim = new GameHub({ store, seed: 6 });
    sim.world.settings.agents.autoApprovePlans = true;
    sim.world.settings.agents.autoAccept = true;
    for (let m = 1; m <= 400 && sim.world.company.releaseCount === 0; m++) sim.tick(m * 60_000);
    expect(sim.world.company.releaseCount).toBeGreaterThan(0);
    sim.world.agents[0]!.level = 3;
    const names = sim.world.agents.map((a) => a.name);
    sim.save();

    const real = new GameHub({
      store,
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner: new FakeAgentRunner({ stepMs: 0 }) },
    });
    real.world.settings.agents.autoApprovePlans = true;
    real.world.settings.agents.autoAccept = true;
    cleanups.push(
      () => store.close(),
      () => real.shutdown(),
    );
    expect(real.world.company).toMatchObject({ releaseCount: 0, releases: [] });
    expect(real.world.stats.tasksDone).toBe(0);
    expect(real.world.agents.map((a) => a.name)).toEqual(names);
    expect(real.world.agents.every((a) => a.level === 1)).toBe(true);
    // The repository's project is the first one.
    expect(real.world.project).toMatchObject({ number: 1, name: 'repo' });
  });

  it('the fake runner reports an aborted plan or review as cancelled', async () => {
    const { repo, dataDir } = await tempRepo();
    const runner = new FakeAgentRunner({ stepMs: 30 });
    const abort = new AbortController();
    const job: AgentJob = {
      id: 'j',
      taskId: 't1',
      kind: 'review',
      role: 'qa',
      cwd: repo,
      systemPrompt: '',
      prompt: '# x',
      maxTurns: 1,
    };
    const pending = runner.run(job, () => undefined, abort.signal);
    abort.abort();
    const res = await pending;
    void dataDir;
    // SdkAgentRunner returns error 'cancelled'; the fake returns ok:false with no error,
    // so the orchestrator counts a review failure (and after two, accepts unreviewed).
    expect(res.error).toBe('cancelled');
    const plan = await runner.run({ ...job, kind: 'plan', role: 'pm' }, () => undefined, abort.signal);
    expect(plan.error).toBe('cancelled');
  });

  it('a corrupt saved world does not stop the hub from starting', () => {
    const store = new Store(':memory:');
    cleanups.push(() => store.close());
    store.saveWorld({ version: 1, workspaceId: 'local' } as unknown as World);
    // simulate a truncated write
    (store as unknown as { db: { exec(s: string): void } }).db.exec(
      `UPDATE world SET json = '{"version":1,' WHERE workspace_id = 'local'`,
    );
    expect(() => new GameHub({ store, seed: 1 })).not.toThrow();
  });

  it('isGitRepo rejects a .git directory and a bare repository', async () => {
    const { repo, root } = await tempRepo();
    const bare = join(root, 'bare.git');
    await exec('git', ['init', '-q', '--bare', bare]);
    expect(await isGitRepo(join(repo, '.git'))).toBe(false);
    expect(await isGitRepo(bare)).toBe(false);
  });

  it('a failing gh pr create reports why instead of returning nothing', async () => {
    const { repo, root } = await tempRepo();
    // A stand-in gh that refuses at once: the real one may sit on the network (CI has no login),
    // and what is tested here is that its reason reaches the caller.
    const bin = join(root, 'bin');
    await mkdir(bin);
    await writeFile(
      join(bin, 'gh'),
      '#!/bin/sh\necho "To get started with GitHub CLI, please run: gh auth login" >&2\nexit 4\n',
    );
    await chmod(join(bin, 'gh'), 0o755);
    const path = process.env.PATH;
    process.env.PATH = `${bin}${delimiter}${path ?? ''}`;
    cleanups.push(() => {
      process.env.PATH = path;
    });
    await expect(createPullRequest(repo, 'Title', 'Body')).rejects.toThrow(
      /gh pr create failed: .*gh auth login/,
    );
  });
});
