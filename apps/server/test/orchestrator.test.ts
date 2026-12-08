import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MAX_REVIEW_ROUNDS,
  attentionItems,
  createTask,
  createWorld,
  retryTask,
  stepMinute,
} from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import {
  CHECK_ONLY,
  FakeAgentRunner,
  Orchestrator,
  commitAll,
  git,
  openWorktree,
  slugify,
} from '@agent-tycoon/core';
import type { AgentJob, AgentResult, AgentRunner } from '@agent-tycoon/core';
import { GameHub } from '../src/hub';
import { Store } from '../src/store';

const exec = promisify(execFile);
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function tempRepo(): Promise<{ repo: string; dataDir: string }> {
  const root = await mkdtemp(join(tmpdir(), 'agent-tycoon-'));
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

/** Runs orchestrator ticks (and a game minute each) until the predicate holds or time runs out. */
async function until(orc: Orchestrator, world: World, pred: () => boolean, ms = 10_000): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > ms) throw new Error('timed out waiting for orchestrator');
    stepMinute(world);
    orc.tick();
    await new Promise((r) => setTimeout(r, 2));
  }
}

describe('orchestrator', () => {
  it('plans, implements, reviews and commits a user task on a branch', async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    const orc = new Orchestrator(world, {
      repoPath: repo,
      dataDir,
      runner: new FakeAgentRunner({ stepMs: 0 }),
    });
    cleanups.push(() => orc.stop());
    const task = createTask(world, {
      title: 'Добавить страницу настроек',
      description: 'С переключателем темы',
    });

    await until(orc, world, () => task.status === 'done');
    await orc.idle();

    const children = world.tasks.filter((t) => t.parentId === task.id);
    expect(children).toHaveLength(2);
    expect(children.map((t) => t.role)).toEqual(['designer', 'developer']);
    expect(children.every((t) => t.status === 'done')).toBe(true);
    expect(task.branch).toMatch(/^agent-tycoon\//);
    expect(task.summary).toContain('agent-tycoon/');
    expect(task.costUsd).toBeGreaterThan(0);

    // Two commits by two agents on the branch, the main checkout untouched.
    const log = await git(repo, 'log', '--format=%s', task.branch!);
    expect(log.split('\n')).toHaveLength(3);
    expect(await git(repo, 'status', '--porcelain')).toBe('');
    expect(await git(repo, 'worktree', 'list')).not.toContain('worktrees');
    const files = await git(repo, 'ls-tree', '-r', '--name-only', task.branch!);
    expect(files).toContain(`agent-tycoon/${children[0]!.id}.md`);

    // The office saw it: log lines, events and XP for the people involved.
    expect(world.agentLog.some((l) => l.kind === 'plan')).toBe(true);
    expect(world.agentLog.some((l) => l.kind === 'tool' && l.text.startsWith('Write'))).toBe(true);
    const kinds = world.log.map((e) => e.kind);
    expect(kinds).toEqual(
      expect.arrayContaining([
        'task_planned',
        'task_assigned',
        'task_submitted',
        'review_started',
        'task_done',
      ]),
    );
    expect(world.agents.every((a) => a.taskId === null)).toBe(true);
    expect(world.agents.filter((a) => a.tasksDone > 0).length).toBeGreaterThanOrEqual(3);
    stepMinute(world);
    // A finished task in a repository is not a game release: the project waits for more work.
    expect(world.project.phase).toBe('planning');
    expect(world.company.releases).toHaveLength(0);
  });

  it('sends work back when QA asks for rework, then approves', async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    const runner = new FakeAgentRunner({ stepMs: 0, reworkFirst: true });
    const orc = new Orchestrator(world, { repoPath: repo, dataDir, runner });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Fix login' });

    await until(orc, world, () => task.status === 'done');
    const children = world.tasks.filter((t) => t.parentId === task.id);
    expect(children.every((t) => t.reworks === 1)).toBe(true);
    expect(world.log.filter((e) => e.kind === 'task_rework')).toHaveLength(2);
    const notes = world.agentLog.filter((l) => l.kind === 'review' && l.text.startsWith('rework'));
    expect(notes.length).toBe(2);
    // Real verdicts feed the company statistics like simulated ones do.
    expect(world.stats.reworks).toBe(2);
    expect(world.stats.bugsCaught).toBe(2);
  });

  it('cancels a running task and cleans the worktree', async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    const orc = new Orchestrator(world, {
      repoPath: repo,
      dataDir,
      runner: new FakeAgentRunner({ stepMs: 50 }),
    });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Long job' });
    await until(orc, world, () =>
      world.tasks.some((t) => t.parentId === task.id && t.status === 'in_progress'),
    );

    orc.cancel(task.id);
    await orc.idle();
    expect(orc.activeJobs).toBe(0);
    const list = await git(repo, 'worktree', 'list');
    expect(list.split('\n')).toHaveLength(1);
  });

  it('waits for the owner to approve the plan, and plans again with the reason when it is sent back', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    const fake = new FakeAgentRunner({ stepMs: 0 });
    const jobs: AgentJob[] = [];
    const runner: AgentRunner = {
      kind: 'fake',
      run: (job, sink, signal) => {
        jobs.push(job);
        return fake.run(job, sink, signal);
      },
    };
    const hub = new GameHub({
      store,
      seed: 3,
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner },
    });
    cleanups.push(
      () => store.close(),
      () => hub.shutdown(),
    );
    let at = 0;
    const settle = async () => {
      for (let i = 0; i < 3; i++) {
        hub.tick((at += 1000));
        await new Promise((r) => setTimeout(r, 20));
        await hub.orchestrator!.idle();
      }
    };
    const kinds = () => jobs.map((j) => j.kind);

    hub.handle({ type: 'create_task', title: 'Ship it' });
    const task = hub.world.tasks.find((t) => t.source === 'user')!;
    await settle();
    // The plan waits: no subtask, no work run, and the owner is asked.
    expect(task.plan?.steps).toHaveLength(2);
    expect(task.plan?.summary).toBe('Design first, then the implementation.');
    expect(task.status).toBe('backlog');
    expect(hub.world.tasks.filter((t) => t.parentId === task.id)).toEqual([]);
    expect(kinds()).toEqual(['plan']);
    expect(attentionItems(hub.world).map((i) => [i.id, i.urgency])).toEqual([[`plan:${task.id}`, 'answer']]);
    expect(hub.world.agents.find((a) => a.id === task.plan!.agentId)?.taskId).toBeNull();

    expect(hub.handle({ type: 'reject_plan', taskId: task.id, reason: 'Tests first' })).toBeNull();
    await settle();
    expect(kinds()).toEqual(['plan', 'plan']);
    expect(jobs[1]!.prompt).toContain('Tests first');
    expect(task.plan).not.toBeNull();

    expect(
      hub.handle({
        type: 'approve_plan',
        taskId: task.id,
        steps: [{ title: 'Only this', role: 'developer', effort: 60 }],
      }),
    ).toBeNull();
    expect(hub.handle({ type: 'approve_plan', taskId: task.id })).toBe('no_plan');
    expect(hub.world.tasks.filter((t) => t.parentId === task.id).map((t) => t.title)).toEqual(['Only this']);
    await until(hub.orchestrator!, hub.world, () => task.ownerReview === 'waiting');
    expect(kinds().slice(2)).toEqual(['implement', 'review']);
    expect(hub.handle({ type: 'accept_work', taskId: task.id })).toBeNull();
    await until(hub.orchestrator!, hub.world, () => task.status === 'done');
  });

  it("runs the repository's check, sends red work back, and ships what the owner accepts", async () => {
    const { repo, dataDir } = await tempRepo();
    const counter = join(dataDir, '..', 'check-runs');
    const store = new Store(':memory:');
    const hub = new GameHub({
      store,
      seed: 3,
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner: new FakeAgentRunner({ stepMs: 0 }) },
    });
    hub.world.settings.agents.autoApprovePlans = true;
    cleanups.push(
      () => store.close(),
      () => hub.shutdown(),
    );
    // Red on its first run, green after: counts its runs in a file outside the repository.
    const script = `const fs=require('fs');const p=${JSON.stringify(counter)};const n=fs.existsSync(p)?Number(fs.readFileSync(p,'utf8')):0;fs.writeFileSync(p,String(n+1));console.log('run '+n);process.exit(n===0?1:0)`;
    const checkCommand = `node -e "${script.replace(/"/g, '\\"')}"`;
    expect(await hub.configure({ type: 'configure', checkCommand })).toBeNull();
    expect(hub.world.settings.agents.checkCommand).toBe(checkCommand);

    hub.handle({ type: 'create_task', title: 'Ship it' });
    const task = hub.world.tasks.find((t) => t.source === 'user')!;
    await until(hub.orchestrator!, hub.world, () => task.ownerReview === 'waiting', 20_000);
    await hub.orchestrator!.idle();
    const children = hub.world.tasks.filter((t) => t.parentId === task.id);
    expect(hub.world.log.filter((e) => e.kind === 'check_failed')).toHaveLength(1);
    expect(children.every((c) => c.check?.state === 'passed')).toBe(true);
    expect(task.check?.output).toContain('run ');
    expect(task.diff).toContain('diff --git');
    expect(attentionItems(hub.world).map((i) => i.kind)).toEqual(['review']);

    expect(hub.handle({ type: 'request_changes', taskId: task.id })).toBe('empty_review');
    expect(hub.handle({ type: 'answer_question', taskId: task.id, answer: 'Yes' })).toBe('no_question');
    expect(hub.handle({ type: 'request_changes', taskId: task.id, note: 'Name it better' })).toBeNull();
    expect(children.at(-1)!.status).toBe('backlog');
    await until(hub.orchestrator!, hub.world, () => task.ownerReview === 'waiting', 20_000);
    expect(hub.handle({ type: 'accept_work', taskId: task.id })).toBeNull();
    expect(hub.handle({ type: 'accept_work', taskId: task.id })).toBe('no_review');
    await until(hub.orchestrator!, hub.world, () => task.status === 'done');
    expect(attentionItems(hub.world)).toEqual([]);
  });

  it('puts QA’s third rejection to the owner, who settles it from the queue (decision 55)', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    const hub = new GameHub({
      store,
      seed: 3,
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner: new FakeAgentRunner({ stepMs: 0, reworkAlways: true }) },
    });
    hub.world.settings.agents.autoApprovePlans = true;
    cleanups.push(
      () => store.close(),
      () => hub.shutdown(),
    );
    const idle = async () => {
      hub.tick(1000);
      await new Promise((r) => setTimeout(r, 20));
      await hub.orchestrator!.idle();
    };
    const count = (kind: string) => hub.world.log.filter((e) => e.kind === kind).length;

    hub.handle({ type: 'create_task', title: 'Ship it' });
    const task = hub.world.tasks.find((t) => t.source === 'user')!;
    const disputed = () => hub.world.tasks.find((t) => t.parentId === task.id && t.dispute !== null);
    await until(hub.orchestrator!, hub.world, () => disputed() !== undefined, 20_000);
    await hub.orchestrator!.idle();
    const first = disputed()!;
    // Two rounds, then the owner: the subtask waits in review with no reviewer, QA is free, and
    // nothing of the task starts while they decide.
    expect(first).toMatchObject({ status: 'review', reviewerId: null, reworks: MAX_REVIEW_ROUNDS });
    expect(first.dispute).toMatchObject({
      notes: 'Add a unit test for the new behaviour.',
      bugs: 1,
      rounds: 2,
    });
    expect(hub.world.agents.every((a) => a.taskId === null)).toBe(true);
    expect(attentionItems(hub.world).map((i) => [i.kind, i.urgency])).toEqual([['dispute', 'answer']]);
    expect([count('review_started'), count('dispute_opened')]).toEqual([3, 1]);
    const started = [count('task_assigned'), count('review_started')];
    await idle();
    await idle();
    expect([count('task_assigned'), count('review_started')]).toEqual(started);

    // Another round, with a word for the author; QA objects again and it comes back.
    expect(
      hub.handle({ type: 'settle_dispute', taskId: task.id, decision: 'rework', note: 'Write the test' }),
    ).toBeNull();
    expect(first).toMatchObject({ status: 'backlog', reworks: 3, dispute: null });
    expect(first.reviewNotes).toContain('The owner adds: Write the test');
    await until(hub.orchestrator!, hub.world, () => first.dispute !== null, 20_000);
    expect(first.dispute).toMatchObject({ rounds: 3 });
    expect(hub.world.agentLog.some((l) => l.taskId === first.id && l.text === 'owner: Write the test')).toBe(
      true,
    );

    // Accepted as it is: done with QA's objections on it; the next subtask starts, and gets its own.
    expect(hub.handle({ type: 'settle_dispute', taskId: first.id, decision: 'accept' })).toBeNull();
    expect(hub.handle({ type: 'settle_dispute', taskId: task.id, decision: 'accept' })).toBe('no_dispute');
    expect(first).toMatchObject({
      status: 'done',
      dispute: null,
      reviewNotes: 'Add a unit test for the new behaviour.',
    });
    await until(hub.orchestrator!, hub.world, () => disputed() !== undefined, 20_000);
    const second = disputed()!;
    expect(second).not.toBe(first);
    expect(
      hub.handle({ type: 'settle_dispute', taskId: task.id, decision: 'accept', note: 'Fine for now' }),
    ).toBeNull();
    await until(hub.orchestrator!, hub.world, () => task.ownerReview === 'waiting', 20_000);
    expect(
      hub.world.agentLog.filter((l) => l.text.startsWith('accepted as is by the owner')).map((l) => l.text),
    ).toEqual(['accepted as is by the owner', 'accepted as is by the owner: Fine for now']);
    expect(count('dispute_settled')).toBe(3);
    expect(hub.handle({ type: 'accept_work', taskId: task.id })).toBeNull();
    await until(hub.orchestrator!, hub.world, () => task.status === 'done');
    expect(attentionItems(hub.world)).toEqual([]);
  });

  it('plans again after the owner rejects the fallback plan of a PM that failed twice', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    const fake = new FakeAgentRunner({ stepMs: 0 });
    const jobs: AgentJob[] = [];
    const runner: AgentRunner = {
      kind: 'fake',
      run: (job, sink, signal) => {
        jobs.push(job);
        if (job.kind === 'plan' && jobs.length <= 2)
          return Promise.resolve({ ok: false, summary: '', costUsd: 0, turns: 1, error: 'boom' });
        return fake.run(job, sink, signal);
      },
    };
    const hub = new GameHub({
      store,
      seed: 3,
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner },
    });
    cleanups.push(
      () => store.close(),
      () => hub.shutdown(),
    );
    let at = 0;
    const settle = async () => {
      for (let i = 0; i < 3; i++) {
        hub.tick((at += 1000));
        await new Promise((r) => setTimeout(r, 20));
        await hub.orchestrator!.idle();
      }
    };
    hub.handle({ type: 'create_task', title: 'Ship it' });
    const task = hub.world.tasks.find((t) => t.source === 'user')!;
    await settle();
    // Two failed tries: the fallback plan (one subtask) waits for the owner.
    expect(jobs.map((j) => j.kind)).toEqual(['plan', 'plan']);
    expect(task.plan?.steps).toHaveLength(1);

    expect(hub.handle({ type: 'reject_plan', taskId: task.id, reason: 'Split it up' })).toBeNull();
    await settle();
    expect(jobs.map((j) => j.kind)).toEqual(['plan', 'plan', 'plan']);
    expect(jobs[2]!.prompt).toContain('Split it up');
    expect(task.plan?.steps).toHaveLength(2);
  });

  it('runs through the hub: cancel_task frees the agents and emits an event', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    const hub = new GameHub({
      store,
      seed: 3,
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
    expect(hub.world.project.name).toBe('repo');

    hub.handle({ type: 'create_task', title: 'Ship it' });
    const task = hub.world.tasks.find((t) => t.source === 'user')!;
    hub.tick(1000);
    await new Promise((r) => setTimeout(r, 20));
    hub.tick(2000);
    await hub.orchestrator!.idle();
    hub.tick(3000);
    expect(hub.world.tasks.filter((t) => t.parentId === task.id).length).toBe(2);

    hub.handle({ type: 'cancel_task', taskId: task.id });
    expect(hub.world.tasks.filter((t) => t.source === 'user')).toHaveLength(0);
    expect(hub.world.agents.every((a) => a.taskId === null)).toBe(true);
    expect(hub.world.log.at(-1)?.kind).toBe('task_cancelled');
  });

  it('restores a saved world into the configured mode', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    const sim = new GameHub({ store, seed: 5 });
    sim.world.settings.agents.autoApprovePlans = true;
    sim.world.settings.agents.autoAccept = true;
    sim.handle({ type: 'create_task', title: 'Keep me' });
    sim.save();
    const generated = sim.world.tasks.filter((t) => t.source === 'generated').length;
    expect(generated).toBeGreaterThan(0);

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
    expect(real.world.tasks.every((t) => t.source === 'user')).toBe(true);
    expect(real.world.tasks[0]?.title).toBe('Keep me');
    expect(real.world.project.name).toBe('repo');
    expect(real.world.agents.every((a) => a.taskId === null && a.activity === 'idle')).toBe(true);
  });

  it('writes the fake runner output into the worktree, not the repo', async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    const orc = new Orchestrator(world, {
      repoPath: repo,
      dataDir,
      runner: new FakeAgentRunner({ stepMs: 0 }),
    });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Docs' });
    await until(orc, world, () => task.status === 'done');
    await expect(readFile(join(repo, 'README.md'), 'utf8')).resolves.toBe('# Demo\n');
    expect(slugify('Добавить страницу')).toBe('dobavit-stranicu');
  });

  it('resumes a parent after a restart without losing earlier commits', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    const settings = { mode: 'real' as const, repoPath: repo, repoName: 'repo', runner: 'fake' as const };
    const first = new GameHub({
      store,
      seed: 3,
      settings,
      agents: { repoPath: repo, dataDir, runner: new FakeAgentRunner({ stepMs: 60 }) },
    });
    first.world.settings.agents.autoApprovePlans = true;
    first.world.settings.agents.autoAccept = true;
    cleanups.push(() => store.close());
    first.handle({ type: 'create_task', title: 'Two steps' });
    const parentId = first.world.tasks.find((t) => t.source === 'user')!.id;
    let now = 1000;
    const started = Date.now();
    // Run until the first subtask is done and the second one is being implemented.
    while (Date.now() - started < 10_000) {
      first.tick((now += 1000));
      const children = first.world.tasks.filter((t) => t.parentId === parentId);
      if (children[0]?.status === 'done' && children[1]?.status === 'in_progress') break;
      await new Promise((r) => setTimeout(r, 10));
    }
    // Shutting down aborts the running agent and persists a resumable world: the interrupted
    // subtask is back in the backlog and nobody is left assigned to it.
    await first.shutdown();
    const interrupted = first.world.tasks.filter((t) => t.parentId === parentId)[1]!;
    expect(interrupted.status).toBe('backlog');
    expect(interrupted.assigneeId).toBeNull();
    expect(first.world.agents.every((a) => a.taskId === null)).toBe(true);
    expect(store.loadWorld()?.tasks.find((t) => t.id === interrupted.id)?.status).toBe('backlog');
    const branch = first.world.tasks.find((t) => t.id === parentId)!.branch!;
    expect((await git(repo, 'log', '--format=%s', branch)).split('\n')).toHaveLength(2);

    const second = new GameHub({
      store,
      settings,
      agents: { repoPath: repo, dataDir, runner: new FakeAgentRunner({ stepMs: 0 }) },
    });
    second.world.settings.agents.autoApprovePlans = true;
    second.world.settings.agents.autoAccept = true;
    cleanups.push(() => second.shutdown());
    const parent = second.world.tasks.find((t) => t.id === parentId)!;
    const children = second.world.tasks.filter((t) => t.parentId === parentId);
    expect(children[1]?.status).toBe('backlog');
    expect(second.world.agents.every((a) => a.taskId === null)).toBe(true);
    const again = Date.now();
    while (parent.status !== 'done' && Date.now() - again < 10_000) {
      second.tick((now += 1000));
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(parent.status).toBe('done');
    // init + first child (before restart) + second child (after): nothing was lost.
    expect((await git(repo, 'log', '--format=%s', branch)).split('\n')).toHaveLength(3);
    expect((await git(repo, 'worktree', 'list')).split('\n')).toHaveLength(1);
  });

  /**
   * A runner whose first implement run names its session, then holds until it is aborted and
   * reports the cancel with that session (as the SDK does); every later run is recorded and
   * delegated to the fake runner.
   */
  function holdingRunner(): { runner: AgentRunner; later: AgentJob[] } {
    const fake = new FakeAgentRunner({ stepMs: 0 });
    const later: AgentJob[] = [];
    let held = false;
    const runner: AgentRunner = {
      kind: 'fake',
      run: (job, sink, signal) => {
        if (job.kind !== 'implement') return fake.run(job, sink, signal);
        if (held) {
          later.push(job);
          return fake.run(job, sink, signal);
        }
        held = true;
        sink({ type: 'session', id: 'sess-held' });
        return new Promise<AgentResult>((resolve) => {
          signal.addEventListener('abort', () =>
            resolve({
              ok: false,
              summary: '',
              costUsd: 0.5,
              turns: 2,
              error: 'cancelled',
              sessionId: 'sess-held',
            }),
          );
        });
      },
    };
    return { runner, later };
  }

  /** Ticks a hub until the predicate holds. */
  async function hubUntil(hub: GameHub, pred: () => boolean, from: number): Promise<number> {
    let now = from;
    const started = Date.now();
    while (!pred()) {
      if (Date.now() - started > 10_000) throw new Error('timed out waiting for the hub');
      hub.tick((now += 1000));
      await new Promise((r) => setTimeout(r, 5));
    }
    return now;
  }

  it('keeps the session over a stop, and the same agent goes on in it after the restart', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    cleanups.push(() => store.close());
    const settings = { mode: 'real' as const, repoPath: repo, repoName: 'repo', runner: 'fake' as const };
    const { runner, later } = holdingRunner();
    const first = new GameHub({ store, seed: 3, settings, agents: { repoPath: repo, dataDir, runner } });
    first.world.settings.agents.autoApprovePlans = true;
    first.world.settings.agents.autoAccept = true;
    first.handle({ type: 'create_task', title: 'Held work' });
    const parentId = first.world.tasks.find((t) => t.source === 'user')!.id;
    const child = () => first.world.tasks.find((t) => t.parentId === parentId)!;
    let now = await hubUntil(first, () => child()?.session?.id === 'sess-held', 1000);
    const agentId = child().assigneeId!;
    expect(child().run).toMatchObject({ kind: 'implement', agentId, status: 'running' });
    expect(child().session).toMatchObject({ id: 'sess-held', agentId, kept: 'stop' });

    // The stop ends the run as cancelled; the session, its cost and the agent's edits stay for
    // the run that continues it, and the log says so.
    await first.shutdown();
    expect(child().run).toMatchObject({
      status: 'cancelled',
      reason: 'cancelled',
      endedAt: expect.any(Number),
    });
    expect(child().session).toMatchObject({
      id: 'sess-held',
      agentId,
      kept: 'stop',
      charged: { costUsd: 0.5 },
    });
    expect(child().status).toBe('backlog');
    expect(child().costUsd).toBeCloseTo(0.5);
    expect(
      first.world.agentLog.some((l) => l.taskId === child().id && l.text.startsWith('stopped with the app')),
    ).toBe(true);
    expect(store.loadWorld()?.tasks.find((t) => t.parentId === parentId)?.session?.id).toBe('sess-held');

    const second = new GameHub({ store, settings, agents: { repoPath: repo, dataDir, runner } });
    second.world.settings.agents.autoApprovePlans = true;
    second.world.settings.agents.autoAccept = true;
    cleanups.push(() => second.shutdown());
    const parent = second.world.tasks.find((t) => t.id === parentId)!;
    // Nothing was lost: the stop reached the save.
    expect(second.world.log.some((e) => e.kind === 'run_lost')).toBe(false);
    expect(parent.base).toEqual(expect.any(String));
    const resumed = second.world.tasks.find((t) => t.parentId === parentId)!;
    expect(resumed.attempts).toEqual({ failed: 0, reviewFailed: 0, lost: 0 });
    now = await hubUntil(second, () => resumed.assigneeId !== null, now);
    // The agent whose conversation it is takes it up again, in that conversation.
    expect(resumed.assigneeId).toBe(agentId);
    await hubUntil(second, () => parent.status === 'done', now);
    expect(later[0]).toMatchObject({ taskId: resumed.id, resume: 'sess-held' });
    expect(later[0]!.prompt).toMatch(/started again/);
    expect(resumed.run).toMatchObject({ status: 'succeeded', reason: null });
    expect(resumed.session).toBeNull();
    expect(resumed.base).toBeNull();
  });

  it('a stop under the check: the committed work is checked and submitted by the next run, not failed', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    cleanups.push(() => store.close());
    const settings = { mode: 'real' as const, repoPath: repo, repoName: 'repo', runner: 'fake' as const };
    const fake = new FakeAgentRunner({ stepMs: 0 });
    // After the restart the first implement run finds the work done and touches nothing.
    let idle = false;
    const runner: AgentRunner = {
      kind: 'fake',
      run: (job, sink, signal) => {
        if (job.kind !== 'implement' || !idle) return fake.run(job, sink, signal);
        idle = false;
        return Promise.resolve({
          ok: true,
          summary: 'Already done, nothing to add.',
          costUsd: 0.01,
          turns: 1,
        });
      },
    };
    const first = new GameHub({ store, seed: 3, settings, agents: { repoPath: repo, dataDir, runner } });
    first.world.settings.agents.autoApprovePlans = true;
    first.world.settings.agents.autoAccept = true;
    // A check that takes its time: the stop comes while it runs, after the agent's commit.
    expect(
      await first.configure({ type: 'configure', checkCommand: 'node -e "setTimeout(() => {}, 4000)"' }),
    ).toBeNull();
    first.handle({ type: 'create_task', title: 'Checked work' });
    const parentId = first.world.tasks.find((t) => t.source === 'user')!.id;
    const child = () => first.world.tasks.find((t) => t.parentId === parentId)!;
    const checking = () =>
      first.world.agentLog.some((l) => l.taskId === child()?.id && l.text.startsWith('check: '));
    let now = await hubUntil(first, checking, 1000);
    expect(child().run?.status).toBe('succeeded');
    await first.shutdown();
    const branch = child().branch!;
    // Committed, never checked or submitted: back on the board with its commit on the branch.
    expect(child()).toMatchObject({ status: 'backlog', submitted: null, assigneeId: null });
    expect(child().attempts.failed).toBe(0);
    expect((await git(repo, 'log', '--format=%s', branch)).split('\n')).toHaveLength(2);

    idle = true;
    const second = new GameHub({ store, settings, agents: { repoPath: repo, dataDir, runner } });
    second.world.settings.agents.autoApprovePlans = true;
    second.world.settings.agents.autoAccept = true;
    second.world.settings.agents.checkCommand = 'node -e "process.exit(0)"';
    cleanups.push(() => second.shutdown());
    const parent = second.world.tasks.find((t) => t.id === parentId)!;
    const resumed = second.world.tasks.find((t) => t.parentId === parentId)!;
    now = await hubUntil(second, () => resumed.status === 'review' || resumed.status === 'done', now);
    // The attempt that found the work complete gets it checked and submitted: no failure, no
    // «no changes were made», and the submission is the commit the stop had left.
    expect(resumed.attempts.failed).toBe(0);
    expect(
      second.world.agentLog.some((l) => l.taskId === resumed.id && l.text === 'no changes were made'),
    ).toBe(false);
    expect(resumed.check?.state).toBe('passed');
    expect(resumed.submitted).toBe((await git(repo, 'rev-parse', branch)).trim());
    expect(resumed.files.length).toBeGreaterThan(0);
    await hubUntil(second, () => parent.status === 'done', now);
    // init + first child (before the stop) + second child (after): nothing was lost or redone.
    expect((await git(repo, 'log', '--format=%s', branch)).split('\n')).toHaveLength(3);
  });

  it('settles a run the app lost: the author goes on in its conversation, and after two losses the task waits', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    cleanups.push(() => store.close());
    const settings = { mode: 'real' as const, repoPath: repo, repoName: 'repo', runner: 'fake' as const };
    const { runner, later } = holdingRunner();
    const first = new GameHub({ store, seed: 3, settings, agents: { repoPath: repo, dataDir, runner } });
    first.world.settings.agents.autoApprovePlans = true;
    first.world.settings.agents.autoAccept = true;
    first.handle({ type: 'create_task', title: 'Lost work' });
    const parentId = first.world.tasks.find((t) => t.source === 'user')!.id;
    let now = await hubUntil(
      first,
      () => first.world.tasks.find((t) => t.parentId === parentId)?.session?.id === 'sess-held',
      1000,
    );
    // The save a crash leaves behind: the run still going, the agent still at work.
    const crashed = structuredClone(first.world);
    await first.shutdown();
    const saved = crashed.tasks.find((t) => t.parentId === parentId)!;
    const agentId = saved.assigneeId!;
    expect(saved.run?.status).toBe('running');

    const second = new GameHub({
      store,
      saved: structuredClone(crashed),
      settings,
      agents: { repoPath: repo, dataDir, runner },
    });
    second.world.settings.agents.autoApprovePlans = true;
    second.world.settings.agents.autoAccept = true;
    // The founder that reports everything says so too, and the event reaches the history.
    second.world.founder.persona.reportAll = true;
    const parent = second.world.tasks.find((t) => t.id === parentId)!;
    const lost = second.world.tasks.find((t) => t.parentId === parentId)!;
    expect(lost.run).toMatchObject({ status: 'lost', reason: expect.stringContaining('stopped') });
    expect(lost.attempts).toEqual({ failed: 0, reviewFailed: 0, lost: 1 });
    expect(lost.session).toMatchObject({ id: 'sess-held', agentId, kept: 'stop' });
    expect(lost.blocked).toBe(false);
    expect(second.world.log.filter((e) => e.kind === 'run_lost')).toHaveLength(1);
    expect(second.world.agentLog.some((l) => l.text.startsWith('run lost'))).toBe(true);
    expect(second.world.agents.every((a) => a.taskId === null)).toBe(true);
    now = await hubUntil(second, () => lost.assigneeId !== null, now);
    expect(second.world.founder.conversation.messages.map((m) => m.line?.key)).toContain(
      'founder_report.run_lost',
    );
    const stored = store['db'].prepare("SELECT kind FROM events WHERE kind = 'run_lost'").all();
    expect(stored).toHaveLength(1);
    expect(lost.assigneeId).toBe(agentId);
    await hubUntil(second, () => parent.status === 'done', now);
    await second.shutdown();
    expect(later[0]).toMatchObject({ taskId: lost.id, resume: 'sess-held' });
    expect(later[0]!.prompt).toMatch(/started again/);

    // The same crash again: a run that takes the app down twice waits for the owner's retry.
    const twice = structuredClone(crashed);
    twice.tasks.find((t) => t.parentId === parentId)!.attempts.lost = 1;
    const third = new GameHub({ store, saved: twice, settings, agents: { repoPath: repo, dataDir, runner } });
    third.world.settings.agents.autoApprovePlans = true;
    third.world.settings.agents.autoAccept = true;
    cleanups.push(() => third.shutdown());
    const stuck = third.world.tasks.find((t) => t.parentId === parentId)!;
    expect(stuck.attempts.lost).toBe(2);
    expect(stuck.blocked).toBe(true);
    expect(stuck.waiting).toMatchObject({ agentId });
    expect(attentionItems(third.world)).toEqual([
      expect.objectContaining({
        id: `blocked:${parentId}`,
        reason: { key: 'attention.blocked_lost', params: { subtasks: 1 } },
      }),
    ]);
    // Nothing starts until the owner presses retry; then the work goes on in the kept conversation.
    now = 1000;
    for (let i = 0; i < 5; i++) third.tick((now += 1000));
    expect(stuck.assigneeId).toBeNull();
    const before = later.length;
    expect(third.handle({ type: 'retry_task', taskId: parentId })).toBeNull();
    expect(stuck.blocked).toBe(false);
    expect(attentionItems(third.world)).toEqual([]);
    const done = third.world.tasks.find((t) => t.id === parentId)!;
    await hubUntil(third, () => done.status === 'done', now);
    expect(later[before]).toMatchObject({ taskId: stuck.id, resume: 'sess-held' });
  });

  it('never approves when the reviewer itself fails', async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    const fake = new FakeAgentRunner({ stepMs: 0 });
    const runner: AgentRunner = {
      kind: 'fake',
      run: (job: AgentJob, sink, signal): Promise<AgentResult> =>
        job.kind === 'review'
          ? Promise.resolve({ ok: false, summary: '', costUsd: 0, turns: 0, error: 'authentication_failed' })
          : fake.run(job, sink, signal),
    };
    const orc = new Orchestrator(world, { repoPath: repo, dataDir, runner });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Needs QA' });
    await until(orc, world, () => task.status === 'done');
    const children = world.tasks.filter((t) => t.parentId === task.id);
    expect(children.every((c) => c.reviewNotes?.startsWith('QA review failed'))).toBe(true);
    expect(world.log.filter((e) => e.kind === 'agent_error').length).toBeGreaterThanOrEqual(2);
    expect(world.agentLog.some((l) => l.text.includes('accepted without review'))).toBe(true);
    expect(world.agents.every((a) => a.taskId === null)).toBe(true);
  });

  it('keeps the review retry budget apart from the implementation one', async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    const fake = new FakeAgentRunner({ stepMs: 0 });
    const crashed = { implement: 0, review: 0 };
    // The first implementation and the first review each crash once; both must be retried.
    const runner: AgentRunner = {
      kind: 'fake',
      run: (job: AgentJob, sink, signal): Promise<AgentResult> => {
        if ((job.kind === 'implement' || job.kind === 'review') && crashed[job.kind] === 0) {
          crashed[job.kind] += 1;
          return Promise.resolve({ ok: false, summary: '', costUsd: 0, turns: 0, error: 'sdk crashed' });
        }
        return fake.run(job, sink, signal);
      },
    };
    const orc = new Orchestrator(world, { repoPath: repo, dataDir, runner });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Flaky day' });
    await until(orc, world, () => task.status === 'done');
    const children = world.tasks.filter((t) => t.parentId === task.id);
    expect(children.every((c) => c.status === 'done' && c.reviewNotes === null)).toBe(true);
    expect(world.agentLog.filter((l) => l.text.startsWith('approved:'))).toHaveLength(2);
    expect(world.agentLog.some((l) => l.text.includes('accepted without review'))).toBe(false);
  });

  it('stops the running job when its agent is fired, and the task resumes with another', async () => {
    const { repo, dataDir } = await tempRepo();
    const hub = new GameHub({
      seed: 11,
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner: new FakeAgentRunner({ stepMs: 40 }) },
    });
    hub.world.settings.agents.autoApprovePlans = true;
    hub.world.settings.agents.autoAccept = true;
    cleanups.push(() => hub.shutdown());
    hub.handle({ type: 'create_task', title: 'Handover' });
    const parent = hub.world.tasks.find((t) => t.source === 'user')!;
    let now = 1000;
    const started = Date.now();
    const busyChild = () =>
      hub.world.tasks.find((t) => t.parentId === parent.id && t.status === 'in_progress' && t.assigneeId);
    // The job is registered once the worktree is open, a moment after the task is assigned.
    while (!(busyChild() && hub.orchestrator!.activeJobs === 1) && Date.now() - started < 10_000) {
      hub.tick((now += 1000));
      await new Promise((r) => setTimeout(r, 5));
    }
    const child = busyChild()!;
    const firedId = child.assigneeId!;
    expect(hub.orchestrator!.activeJobs).toBe(1);

    expect(hub.handle({ type: 'fire', agentId: firedId })).toBeNull();
    expect(hub.world.agents.some((a) => a.id === firedId)).toBe(false);
    expect(child.status).toBe('backlog');
    expect(child.assigneeId).toBeNull();
    await hub.orchestrator!.idle();
    // The aborted run never reported a result for the fired agent.
    expect(hub.world.agentLog.some((l) => l.taskId === child.id && l.kind === 'result')).toBe(false);

    const again = Date.now();
    while (parent.status !== 'done' && Date.now() - again < 10_000) {
      hub.tick((now += 1000));
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(parent.status).toBe('done');
    expect(child.assigneeId).not.toBe(firedId);
    expect(hub.world.agents.every((a) => a.taskId === null)).toBe(true);
  });

  it('pushes and cleans up a finished task whose worktree was opened before a restart', async () => {
    const { repo, dataDir } = await tempRepo();
    const remote = join(repo, '..', 'remote.git');
    await exec('git', ['init', '-q', '--bare', remote]);
    await git(repo, 'remote', 'add', 'origin', remote);
    const world = realWorld(repo);
    const parent = createTask(world, { title: 'Shipped before restart' });
    const child = createTask(world, { title: 'Step', parentId: parent.id });
    // Work committed by a previous process: only the branch name survives in the saved world.
    const wt = await openWorktree(repo, dataDir, parent.id, parent.title, null);
    await writeFile(join(wt.path, 'feature.md'), '# feature\n');
    await commitAll(wt.path, 'Step');
    parent.branch = wt.branch;
    parent.status = 'in_progress';
    child.branch = wt.branch;
    child.status = 'done';

    const orc = new Orchestrator(world, {
      repoPath: repo,
      dataDir,
      runner: new FakeAgentRunner({ stepMs: 0 }),
      push: true,
    });
    cleanups.push(() => orc.stop());
    await until(orc, world, () => parent.status === 'done');
    await orc.idle();
    expect(await git(remote, 'branch', '--list', wt.branch)).toContain(wt.branch);
    expect(world.agentLog.some((l) => l.text === `pushed ${wt.branch}`)).toBe(true);
    expect((await git(repo, 'worktree', 'list')).split('\n')).toHaveLength(1);
  });

  it('falls back to a single subtask when planning fails twice', async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    const fake = new FakeAgentRunner({ stepMs: 0 });
    const runner: AgentRunner = {
      kind: 'fake',
      run: (job: AgentJob, sink, signal): Promise<AgentResult> =>
        job.kind === 'plan'
          ? Promise.resolve({ ok: false, summary: '', costUsd: 0, turns: 0, error: 'budget exceeded' })
          : fake.run(job, sink, signal),
    };
    const orc = new Orchestrator(world, { repoPath: repo, dataDir, runner });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Нарисовать иконку', role: 'designer' });
    await until(orc, world, () => task.status === 'done');
    const children = world.tasks.filter((t) => t.parentId === task.id);
    expect(children).toHaveLength(1);
    expect(children[0]?.role).toBe('designer');
    // The first failure returns the task to the backlog; the second plans the fallback instead.
    expect(world.log.filter((e) => e.kind === 'agent_error')).toHaveLength(1);
    expect(world.agentLog.filter((l) => l.kind === 'error')).toHaveLength(2);
    expect(world.agentLog.some((l) => l.text.startsWith('fallback'))).toBe(true);
  });

  it('never runs more jobs than maxParallel, even while worktrees are opening', async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    const fake = new FakeAgentRunner({ stepMs: 5 });
    let active = 0;
    let peak = 0;
    const runner: AgentRunner = {
      kind: 'fake',
      run: async (job, sink, signal) => {
        peak = Math.max(peak, ++active);
        try {
          return await fake.run(job, sink, signal);
        } finally {
          active -= 1;
        }
      },
    };
    const orc = new Orchestrator(world, { repoPath: repo, dataDir, runner, maxParallel: 1 });
    cleanups.push(() => orc.stop());
    // Two planned parents whose next subtasks need different people, so both could start at once.
    const parents = ['Look', 'Code'].map((title) => {
      const parent = createTask(world, { title });
      parent.status = 'in_progress';
      return parent;
    });
    createTask(world, { title: 'Draw', role: 'designer', parentId: parents[0]!.id });
    createTask(world, { title: 'Build', role: 'developer', parentId: parents[1]!.id });
    await until(orc, world, () => parents.every((p) => p.status === 'done'));
    await orc.idle();
    expect(peak).toBe(1);
  });

  it('gives up on a subtask that keeps failing, charges its runs, and holds the parent', async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    const fake = new FakeAgentRunner({ stepMs: 0 });
    const parent = createTask(world, { title: 'Half broken' });
    parent.status = 'in_progress';
    const broken = createTask(world, { title: 'Broken', role: 'developer', parentId: parent.id });
    const fine = createTask(world, { title: 'Fine', role: 'designer', parentId: parent.id });
    const runner: AgentRunner = {
      kind: 'fake',
      run: (job, sink, signal) =>
        job.taskId === broken.id && job.kind === 'implement'
          ? Promise.resolve({ ok: false, summary: '', costUsd: 0.25, turns: 3, error: 'max turns' })
          : fake.run(job, sink, signal),
    };
    const orc = new Orchestrator(world, { repoPath: repo, dataDir, runner });
    cleanups.push(() => orc.stop());
    const spentBefore = world.stats.costUsd;
    await until(orc, world, () => broken.blocked);
    await orc.idle();
    // Shipping the parent without this subtask would be a branch with work missing.
    expect(broken.status).toBe('backlog');
    expect(parent.status).not.toBe('done');
    expect(broken.costUsd).toBeCloseTo(0.5);
    expect(world.stats.costUsd - spentBefore).toBeGreaterThanOrEqual(0.5);
    expect(world.log.filter((e) => e.kind === 'agent_error' && e.taskId === broken.id)).toHaveLength(2);
    expect(world.agentLog.some((l) => l.taskId === broken.id && l.text.startsWith('gave up'))).toBe(true);
    // The owner sees it on the needs-you list, with the agent whose attempt failed last.
    expect(broken.waiting?.since).toEqual(expect.any(Number));
    expect(world.agents.find((a) => a.id === broken.waiting?.agentId)?.role).toBe('developer');
    expect(attentionItems(world).map((i) => i.id)).toEqual([`blocked:${parent.id}`]);
    // Both failed runs are in the developers' track records.
    const devs = world.agents.filter((a) => a.role === 'developer');
    expect(devs.reduce((sum, a) => sum + a.record.failures, 0)).toBe(2);
    retryTask(world, parent.id);
    expect(broken.waiting).toBeNull();
    expect(fine.status).toBe('backlog');
    expect(world.agents.every((a) => a.taskId === null)).toBe(true);
  });

  it('keeps leftovers of failed runs and reviews out of commits, and reviews from the base', async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    const fake = new FakeAgentRunner({ stepMs: 0 });
    let crashed = false;
    const reviews: AgentJob[] = [];
    const runner: AgentRunner = {
      kind: 'fake',
      run: async (job, sink, signal) => {
        if (job.kind === 'implement' && !crashed) {
          crashed = true;
          await writeFile(join(job.cwd, 'half-done.txt'), 'oops\n');
          return { ok: false, summary: '', costUsd: 0, turns: 1, error: 'crashed' };
        }
        if (job.kind === 'review') {
          reviews.push(job);
          await writeFile(join(job.cwd, 'qa-scratch.txt'), 'notes\n');
        }
        return fake.run(job, sink, signal);
      },
    };
    const orc = new Orchestrator(world, { repoPath: repo, dataDir, runner });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Clean commits' });
    await until(orc, world, () => task.status === 'done');
    await orc.idle();
    const files = (await git(repo, 'ls-tree', '-r', '--name-only', task.branch!)).split('\n');
    expect(files).not.toContain('half-done.txt');
    expect(files).not.toContain('qa-scratch.txt');

    const children = world.tasks.filter((t) => t.parentId === task.id);
    expect(reviews).toHaveLength(2);
    // The second review sees its own subtask's work, measured from where that subtask started.
    expect(reviews[1]!.prompt).toContain(`${children[1]!.id}.md`);
    expect(reviews[1]!.prompt).not.toContain(`${children[0]!.id}.md`);
    expect(reviews[1]!.prompt).toMatch(/git diff [0-9a-f]{40} HEAD/);
  });

  it('does not send an implementation without changes to review', async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    const fake = new FakeAgentRunner({ stepMs: 0 });
    let idle = false;
    const kinds: string[] = [];
    const runner: AgentRunner = {
      kind: 'fake',
      run: (job, sink, signal) => {
        kinds.push(job.kind);
        if (job.kind === 'implement' && !idle) {
          idle = true;
          return Promise.resolve({ ok: true, summary: 'Looked around.', costUsd: 0, turns: 1 });
        }
        return fake.run(job, sink, signal);
      },
    };
    const orc = new Orchestrator(world, { repoPath: repo, dataDir, runner });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Lazy start' });
    await until(orc, world, () => task.status === 'done');
    expect(world.agentLog.some((l) => l.kind === 'error' && l.text === 'no changes were made')).toBe(true);
    expect(kinds.filter((k) => k === 'implement')).toHaveLength(3);
    expect(kinds.filter((k) => k === 'review')).toHaveLength(2);
  });

  it("never shows the plan's JSON as the PM's summary", async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    const fake = new FakeAgentRunner({ stepMs: 0 });
    const subtasks = [{ title: 'Make the page', description: 'index.html', role: 'developer', effort: 30 }];
    const plans = [
      // A run whose text is the JSON answer itself, and a "summary" that is JSON too.
      { summary: JSON.stringify({ subtasks }), structured: { summary: JSON.stringify(subtasks), subtasks } },
      { summary: '', structured: { summary: '  One page, one step.  ', subtasks } },
    ];
    const runner: AgentRunner = {
      kind: 'fake',
      run: (job, sink, signal) => {
        const plan = job.kind === 'plan' ? plans.shift() : undefined;
        if (plan) return Promise.resolve({ ok: true, costUsd: 0, turns: 1, ...plan });
        return fake.run(job, sink, signal);
      },
    };
    world.settings.agents.autoApprovePlans = false;
    const orc = new Orchestrator(world, { repoPath: repo, dataDir, runner });
    cleanups.push(() => orc.stop());
    const first = createTask(world, { title: 'A landing page' });
    await until(orc, world, () => first.plan !== null);
    expect(first.plan?.summary).toBeNull();

    world.settings.agents.autoApprovePlans = true;
    const second = createTask(world, { title: 'An about page' });
    await until(orc, world, () => world.tasks.some((t) => t.parentId === second.id));
    expect(second.summary).toBe('One page, one step.');
    await orc.idle();
  });

  it("takes a tester's report as the work of a check-only subtask that changed nothing", async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    const fake = new FakeAgentRunner({ stepMs: 0 });
    const jobs: AgentJob[] = [];
    const runner: AgentRunner = {
      kind: 'fake',
      run: (job, sink, signal) => {
        jobs.push(job);
        if (job.kind === 'plan')
          return Promise.resolve({
            ok: true,
            summary: 'Two steps.',
            costUsd: 0,
            turns: 1,
            structured: {
              subtasks: [
                { title: 'Make the page', description: 'index.html', role: 'developer', effort: 30 },
                { title: 'Check the page', description: 'Open it and report', role: 'qa', effort: 30 },
              ],
            },
          });
        if (job.kind === 'implement' && job.role === 'qa')
          return Promise.resolve({
            ok: true,
            summary: 'Checked: no defects.\n\n`Agent Tycoon: check only`',
            costUsd: 0,
            turns: 1,
          });
        return fake.run(job, sink, signal);
      },
    };
    const orc = new Orchestrator(world, { repoPath: repo, dataDir, runner });
    cleanups.push(() => orc.stop());
    const base = await git(repo, 'rev-parse', 'HEAD');
    const task = createTask(world, { title: 'A landing page' });
    await until(orc, world, () => task.status === 'done');
    await orc.idle();

    const check = world.tasks.find((t) => t.parentId === task.id && t.role === 'qa')!;
    expect(check.status).toBe('done');
    expect(check.summary).toBe('Checked: no defects.');
    expect(task.summary).toContain('Checked: no defects.');
    expect(world.agentLog.some((l) => l.text === 'no changes were made')).toBe(false);
    // One run for the check, and no review of a subtask that has no change of its own.
    const qaRuns = jobs.filter((j) => j.taskId === check.id);
    expect(qaRuns.map((j) => j.kind)).toEqual(['implement']);
    // The tester is told where the team's work starts instead of guessing a main branch.
    expect(qaRuns[0]?.prompt).toContain(`git diff ${base} HEAD`);
    expect(qaRuns[0]?.prompt).toContain('you do not have to change any files');
    expect(qaRuns[0]?.prompt).toContain(CHECK_ONLY);
  });

  it('still fails a tester who changed nothing without saying the task was only a check', async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    const runner: AgentRunner = {
      kind: 'fake',
      run: (job) =>
        Promise.resolve(
          job.kind === 'plan'
            ? {
                ok: true,
                summary: '',
                costUsd: 0,
                turns: 1,
                structured: {
                  subtasks: [
                    { title: 'Write regression tests', description: 'Tests', role: 'qa', effort: 30 },
                  ],
                },
              }
            : { ok: true, summary: 'Wrote the tests.', costUsd: 0, turns: 1 },
        ),
    };
    const orc = new Orchestrator(world, { repoPath: repo, dataDir, runner });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Cover the parser' });
    await until(orc, world, () => world.tasks.some((t) => t.parentId === task.id && t.blocked));
    await orc.idle();
    expect(world.agentLog.filter((l) => l.text === 'no changes were made')).toHaveLength(2);
  });

  it('still fails a developer subtask that changed nothing', async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    const runner: AgentRunner = {
      kind: 'fake',
      run: (job) =>
        Promise.resolve(
          job.kind === 'plan'
            ? {
                ok: true,
                summary: '',
                costUsd: 0,
                turns: 1,
                structured: {
                  subtasks: [{ title: 'Make it', description: 'Code', role: 'developer', effort: 30 }],
                },
              }
            : { ok: true, summary: 'Looked around.', costUsd: 0, turns: 1 },
        ),
    };
    const orc = new Orchestrator(world, { repoPath: repo, dataDir, runner });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Lazy work' });
    await until(orc, world, () => world.tasks.some((t) => t.parentId === task.id && t.blocked));
    await orc.idle();
    expect(world.agentLog.filter((l) => l.text === 'no changes were made')).toHaveLength(2);
  });

  it('reports a crash in its own bookkeeping instead of leaving a rejection unhandled', async () => {
    const { repo, dataDir } = await tempRepo();
    const world = realWorld(repo);
    const errors: unknown[] = [];
    const runner: AgentRunner = {
      kind: 'fake',
      run: async () => ({
        ok: true,
        summary: '',
        costUsd: 0,
        turns: 1,
        get structured(): unknown {
          throw new Error('malformed plan');
        },
      }),
    };
    const orc = new Orchestrator(world, { repoPath: repo, dataDir, runner, onError: (e) => errors.push(e) });
    cleanups.push(() => orc.stop());
    createTask(world, { title: 'Plan me' });
    await until(orc, world, () => errors.length > 0);
    await orc.idle();
    expect(String(errors[0])).toContain('malformed plan');
  });
});
