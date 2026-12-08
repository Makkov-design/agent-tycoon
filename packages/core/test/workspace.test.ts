import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  acceptWork,
  answerQuestion,
  attentionItems,
  createTask,
  createWorld,
  emptyResult,
  fire,
  hire,
  requestChanges,
  stepMinute,
} from '@agent-tycoon/shared';
import type { TaskCi, World } from '@agent-tycoon/shared';
import { FakeAgentRunner, LocalGitWorkspaces, Orchestrator } from '../src';
import type { AgentJob, AgentRunner, CheckRun, Workspace, WorkspaceChanges, WorkspaceProvider } from '../src';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

/**
 * Workspaces with no git at all: a directory per task and a commit counter. What a hosted
 * deployment would provide instead of local worktrees, reduced to what the contract needs.
 */
class MemoryWorkspaces implements WorkspaceProvider {
  readonly calls: string[] = [];
  readonly open_ = new Map<string, Workspace>();
  /** What the next looks at a pull request's checks will say. */
  readonly checkResults: (TaskCi | null)[] = [];
  private commits = new Map<string, number>();
  private repo: string | null = null;
  guard?: WorkspaceProvider['guard'];

  /** A read-only checkout of the repository, made on first use. */
  async repository(): Promise<string> {
    if (!this.repo) {
      this.repo = await mkdtemp(join(tmpdir(), 'agent-tycoon-repo-'));
      const repo = this.repo;
      cleanups.push(() => rm(repo, { recursive: true, force: true }));
    }
    this.calls.push('repository');
    return this.repo;
  }

  async open(taskId: string, title: string, branch: string | null): Promise<Workspace> {
    this.calls.push(`open ${taskId} ${branch ?? 'new'}`);
    const existing = this.open_.get(taskId);
    if (existing) return existing;
    const path = await mkdtemp(join(tmpdir(), 'agent-tycoon-mem-'));
    cleanups.push(() => rm(path, { recursive: true, force: true }));
    const workspace = { path, branch: branch ?? `memory/${taskId}-${title.length}` };
    this.open_.set(taskId, workspace);
    this.commits.set(path, 0);
    return workspace;
  }
  async remove(workspace: Workspace): Promise<void> {
    this.calls.push(`remove ${workspace.branch}`);
    for (const [id, w] of this.open_) if (w === workspace) this.open_.delete(id);
  }
  async removeBranch(branch: string): Promise<void> {
    this.calls.push(`removeBranch ${branch}`);
  }
  async clean(): Promise<void> {
    this.calls.push('clean');
  }
  async hasChanges(): Promise<boolean> {
    return false;
  }
  async head(workspace: Workspace): Promise<string> {
    return `commit-${this.commits.get(workspace.path) ?? 0}`;
  }
  async commit(workspace: Workspace, message: string): Promise<boolean> {
    this.calls.push(`commit ${message.split('\n')[0]}`);
    this.commits.set(workspace.path, (this.commits.get(workspace.path) ?? 0) + 1);
    return true;
  }
  /** The check command the workspaces suggest; null: none. */
  detected: string | null = null;
  /** What the next check runs end with (exit codes); 0 once these are used up. */
  readonly checkExits: number[] = [];
  async detectCheck(): Promise<string | null> {
    return this.detected;
  }
  /** While set, checks run until it resolves or they are aborted. */
  checkGate: Promise<void> | null = null;
  async runCheck(_workspace: Workspace, command: string, signal?: AbortSignal): Promise<CheckRun> {
    this.calls.push(`check ${command}`);
    if (this.checkGate) {
      const aborted = await Promise.race([
        this.checkGate.then(() => false),
        new Promise<boolean>((resolve) => signal?.addEventListener('abort', () => resolve(true))),
      ]);
      if (aborted) return { exitCode: null, output: '[stopped]', durationMs: 1, aborted: true };
    }
    const exitCode = this.checkExits.shift() ?? 0;
    return { exitCode, output: `exit ${exitCode}`, durationMs: 1, aborted: false };
  }
  async forkPoint(): Promise<string | null> {
    return 'commit-0';
  }
  async diffStat(workspace: Workspace, base: string): Promise<string> {
    return `${base}..${await this.head(workspace)}`;
  }
  /** Every commit adds a file of its own and touches the README. */
  async changes(workspace: Workspace, base: string): Promise<WorkspaceChanges> {
    this.calls.push(`changes ${base}`);
    const from = Number(base.replace('commit-', '')) || 0;
    const to = this.commits.get(workspace.path) ?? 0;
    const files: WorkspaceChanges['files'] = [];
    for (let n = from + 1; n <= to; n++)
      files.push({ path: `src/change-${n}.ts`, additions: n, deletions: 0, status: 'added' });
    files.push({ path: 'README.md', additions: to - from, deletions: to - from, status: 'modified' });
    return { files, diff: `diff --git a/README.md b/README.md\n@@ ${base}..commit-${to} @@\n` };
  }
  async checks(prUrl: string): Promise<TaskCi | null> {
    this.calls.push(`checks ${prUrl}`);
    return this.checkResults.shift() ?? null;
  }
  async push(workspace: Workspace): Promise<void> {
    this.calls.push(`push ${workspace.branch}`);
  }
  async openPullRequest(workspace: Workspace, title: string): Promise<string | null> {
    this.calls.push(`pr ${title}`);
    return `https://example.test/${workspace.branch}/pull/1`;
  }
  /** Every file of every branch says where it was read from. */
  async readFile(branch: string, path: string): Promise<Buffer | null> {
    return Buffer.from(`${branch}:${path}`);
  }
}

function realWorld(): World {
  const world = createWorld({
    seed: 7,
    settings: { mode: 'real', repoPath: '/nowhere', repoName: 'nowhere', runner: 'fake' },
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

describe('workspace provider contract', () => {
  it('drives a task through planning, work, review, push and PR without git', async () => {
    const world = realWorld();
    const workspaces = new MemoryWorkspaces();
    const fake = new FakeAgentRunner({ stepMs: 0 });
    const jobs: AgentJob[] = [];
    const runner: AgentRunner = {
      kind: 'fake',
      run: (job, sink, signal) => {
        jobs.push(job);
        return fake.run(job, sink, signal);
      },
    };
    let now = Date.UTC(2026, 9, 7, 12, 0);
    const orc = new Orchestrator(world, {
      repoPath: '/nowhere',
      dataDir: '/nowhere/data',
      runner,
      workspaces,
      push: true,
      openPr: true,
      now: () => now,
    });
    cleanups.push(() => orc.stop());
    // The PM has a profile of their own; everyone else works with the office's settings.
    const pm = world.agents.find((a) => a.role === 'pm')!;
    pm.profile = { model: 'pm-model', effort: 'low', notes: 'Plan in two steps.' };
    pm.knowledge = [{ id: 'k1', title: 'Our stack', text: 'React and Fastify.' }];
    const task = createTask(world, { title: 'Add a settings page', description: 'With a theme switch' });

    await until(orc, world, () => task.status === 'done');
    await orc.idle();

    const children = world.tasks.filter((t) => t.parentId === task.id);
    expect(children).toHaveLength(2);
    expect(children.every((t) => t.status === 'done')).toBe(true);
    expect(task.branch).toMatch(/^memory\//);
    // The result is read from the top-level task's branch, from the task or any of its subtasks.
    expect(String(await orc.readResult(children[0]!.id, 'site/index.html'))).toBe(
      `${task.branch}:site/index.html`,
    );
    expect(String(await orc.readResult(task.id, 'a.css'))).toBe(`${task.branch}:a.css`);
    expect(await orc.readResult('no-such-task', 'index.html')).toBeNull();
    expect(task.prUrl).toBe(`https://example.test/${task.branch}/pull/1`);
    // A pull request waits for the owner to look at it from the moment it opens.
    expect(task.waiting).toEqual({ since: now, agentId: null });
    // One workspace for the whole task, opened once, committed per subtask, removed at the end.
    expect(workspaces.calls.filter((c) => c.startsWith('open '))).toEqual([`open ${task.id} new`]);
    expect(workspaces.calls.filter((c) => c.startsWith('commit '))).toHaveLength(2);
    expect(workspaces.calls.slice(-3)).toEqual([
      `push ${task.branch}`,
      `pr ${task.title}`,
      `remove ${task.branch}`,
    ]);
    expect(workspaces.open_.size).toBe(0);
    expect(world.agents.every((a) => a.taskId === null)).toBe(true);
    // Every run is on the books: tokens on the subtasks and the agents, totals and today's ledger.
    expect(children.every((t) => t.usage.inputTokens > 0 && t.usage.runs >= 2)).toBe(true);
    expect(task.usage.runs).toBe(1); // the plan; children's runs are not added to the parent
    expect(world.stats.usage.runs).toBe(1 + children.reduce((n, t) => n + t.usage.runs, 0));
    expect(world.stats.usage.outputTokens).toBe(
      task.usage.outputTokens + children.reduce((n, t) => n + t.usage.outputTokens, 0),
    );
    expect(world.agents.reduce((n, a) => n + a.usage.runs, 0)).toBe(world.stats.usage.runs);
    expect(world.stats.daily).toHaveLength(1);
    expect(world.stats.daily[0]!.usage).toEqual(world.stats.usage);
    expect(world.stats.usage.costUsd).toBeCloseTo(world.stats.costUsd);
    // What changed is on each subtask (its own commit) and, added up, on the parent (the whole branch).
    expect(children.map((t) => t.files.map((f) => f.path))).toEqual([
      ['src/change-1.ts', 'README.md'],
      ['src/change-2.ts', 'README.md'],
    ]);
    expect(children.every((t) => t.diff?.startsWith('diff --git'))).toBe(true);
    expect(task.files).toEqual([
      { path: 'src/change-1.ts', additions: 1, deletions: 0, status: 'added' },
      { path: 'README.md', additions: 2, deletions: 2, status: 'modified' },
      { path: 'src/change-2.ts', additions: 2, deletions: 0, status: 'added' },
    ]);
    expect(task.diff).toContain('commit-0..commit-2');
    // The checks of the PR are looked at once it exists, then two, four, eight… minutes apart
    // until they settle.
    expect(task.ci).toBeNull();
    workspaces.checkResults.push(
      null,
      { state: 'pending', url: 'https://example.test/checks' },
      { state: 'success', url: 'https://example.test/checks' },
    );
    const looks = () => workspaces.calls.filter((c) => c === `checks ${task.prUrl}`).length;
    orc.tick();
    await orc.idle();
    expect(task.ci).toBeNull(); // nothing reported yet
    orc.tick();
    await orc.idle();
    expect(looks()).toBe(1); // too soon for another look
    now += 2 * 60_000;
    orc.tick();
    await orc.idle();
    expect(task.ci?.state).toBe('pending');
    // CI keeps running while the office is paused, so the checks are still followed.
    world.clock.paused = true;
    now += 2 * 60_000;
    orc.tick();
    await orc.idle();
    expect(looks()).toBe(2); // the next look is four minutes after the last
    now += 2 * 60_000;
    orc.tick();
    await orc.idle();
    expect(task.ci).toEqual({ state: 'success', url: 'https://example.test/checks' });
    world.clock.paused = false;
    now += 2 * 60_000;
    orc.tick();
    await orc.idle();
    expect(looks()).toBe(3); // settled: no more looks
    // A repository without CI never reports anything: the looks thin out and stop after a day.
    task.ci = null;
    const before = looks();
    for (let hour = 0; hour < 48; hour++) {
      now += 60 * 60_000;
      orc.tick();
      await orc.idle();
    }
    expect(looks() - before).toBeLessThanOrEqual(26);
    // No job ever ran in `repoPath`: planning reads the provider's checkout, the rest its workspace.
    const repo = await workspaces.repository();
    expect(jobs.find((j) => j.kind === 'plan')?.cwd).toBe(repo);
    const paths = new Set(jobs.filter((j) => j.kind !== 'plan').map((j) => j.cwd));
    expect(paths.size).toBe(1);
    expect(paths.has(repo) || paths.has('/nowhere')).toBe(false);
    const plan = jobs.find((j) => j.kind === 'plan')!;
    expect(plan).toMatchObject({ model: 'pm-model', effort: 'low' });
    expect(plan.systemPrompt).toContain('Plan in two steps.');
    expect(plan.systemPrompt).toMatch(/What you already know:\n## Our stack\nReact and Fastify\.$/);
    for (const j of jobs.filter((j) => j.kind !== 'plan')) {
      expect(j.model).toBeUndefined();
      expect(j.systemPrompt).not.toContain('Plan in two steps.');
      expect(j.systemPrompt).not.toContain('What you already know');
    }
  });

  it('fails the plan, not the process, when the provider has no repository', async () => {
    const world = realWorld();
    const workspaces = new MemoryWorkspaces();
    workspaces.repository = () => Promise.reject(new Error('checkout unavailable'));
    const errors: unknown[] = [];
    const orc = new Orchestrator(world, {
      repoPath: '/nowhere',
      dataDir: '/nowhere/data',
      runner: new FakeAgentRunner({ stepMs: 0 }),
      workspaces,
      onError: (e) => errors.push(e),
    });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'No repo' });
    // Two failed plans, then the usual fallback to one subtask, which runs in its own workspace.
    await until(orc, world, () => task.status === 'done');
    await orc.idle();
    const failed = world.agentLog.filter(
      (l) => l.kind === 'error' && l.text.includes('checkout unavailable'),
    );
    expect(failed).toHaveLength(2);
    expect(world.agentLog.some((l) => l.text === 'fallback: one subtask')).toBe(true);
    expect(errors).toEqual([]);
    // The two failed setups were never agent runs: only the fallback subtask's runs are on the books.
    expect(task.usage.runs).toBe(0);
    const child = world.tasks.find((t) => t.parentId === task.id)!;
    expect(child.usage.runs).toBeGreaterThanOrEqual(2);
    expect(world.stats.usage.runs).toBe(child.usage.runs);
    expect(world.agents.every((a) => a.taskId === null)).toBe(true);
    // Nor do they count against the PM's track record.
    expect(world.agents.every((a) => a.record.failures === 0)).toBe(true);
  });

  it('reopens the recorded branch after a restart and removes it on detach', async () => {
    const world = realWorld();
    const workspaces = new MemoryWorkspaces();
    const task = createTask(world, { title: 'Resume me' });
    task.branch = 'memory/kept';
    task.status = 'in_progress';
    const orc = new Orchestrator(world, {
      repoPath: '/nowhere',
      dataDir: '/nowhere/data',
      runner: new FakeAgentRunner({ stepMs: 0 }),
      workspaces,
    });
    await orc.stop();
    await orc.detach();
    expect(workspaces.calls).toEqual(['removeBranch memory/kept']);
  });

  it("checks the repository's settings around every agent run and says when it put them back", async () => {
    const world = realWorld();
    const workspaces = new MemoryWorkspaces();
    const guarded: string[] = [];
    let changed = true;
    workspaces.guard = {
      enter: () => {
        guarded.push('enter');
        return Promise.resolve();
      },
      leave: () => {
        guarded.push('leave');
        const restored = changed ? 'git config core.hookspath' : null;
        changed = false;
        return Promise.resolve(restored);
      },
      check: () => {
        guarded.push('check');
        return Promise.resolve(null);
      },
    };
    const orc = new Orchestrator(world, {
      repoPath: '/nowhere',
      dataDir: '/nowhere/data',
      runner: new FakeAgentRunner({ stepMs: 0 }),
      workspaces,
    });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Guarded' });
    await until(orc, world, () => task.status === 'done');
    await orc.idle();
    const runs = world.stats.usage.runs;
    expect(guarded.filter((g) => g === 'enter')).toHaveLength(runs);
    expect(guarded.filter((g) => g === 'leave')).toHaveLength(runs);
    // And before each of the server's own commits and the final push.
    expect(guarded.filter((g) => g === 'check').length).toBeGreaterThanOrEqual(3);
    const notes = world.agentLog.filter((l) => l.text.startsWith('repository settings changed by an agent'));
    expect(notes).toHaveLength(1);
    expect(notes[0]!.kind).toBe('error');
  });

  it('never counts a review without a verdict as approval', async () => {
    const world = realWorld();
    const fake = new FakeAgentRunner({ stepMs: 0 });
    const runner: AgentRunner = {
      kind: 'fake',
      run: async (job, sink, signal) => {
        const result = await fake.run(job, sink, signal);
        return job.kind === 'review' ? { ...result, structured: undefined, summary: 'Looks fine' } : result;
      },
    };
    const orc = new Orchestrator(world, {
      repoPath: '/nowhere',
      dataDir: '/nowhere/data',
      runner,
      workspaces: new MemoryWorkspaces(),
    });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Unreviewed' });
    await until(orc, world, () => task.status === 'done');
    await orc.idle();
    const reviews = world.agentLog.filter((l) => l.kind === 'review' || l.text.startsWith('review failed'));
    expect(reviews.some((l) => l.text.startsWith('approved:'))).toBe(false);
    expect(reviews.some((l) => l.text === 'review failed: no verdict')).toBe(true);
    const children = world.tasks.filter((t) => t.parentId === task.id);
    expect(children.every((t) => t.reviewNotes === 'QA review failed: no verdict')).toBe(true);
    // Each review that ended without a verdict is a failed run in the reviewer's record.
    const failedReviews = world.agentLog.filter((l) => l.text === 'review failed: no verdict').length;
    const qa = world.agents.filter((a) => a.role === 'qa');
    expect(qa.reduce((sum, a) => sum + a.record.failures, 0)).toBe(failedReviews);
    expect(qa.reduce((sum, a) => sum + a.record.reviews, 0)).toBe(0);
  });

  it("shows what the finished subtasks changed on the task's own card while the rest still run", async () => {
    const world = realWorld();
    const fake = new FakeAgentRunner({ stepMs: 0 });
    const seen: number[] = [];
    const runner: AgentRunner = {
      kind: 'fake',
      run: (job, sink, signal) => {
        const parent = world.tasks.find((t) => t.source === 'user' && t.parentId === null);
        if (job.kind === 'implement' && parent) seen.push(parent.files.length);
        return fake.run(job, sink, signal);
      },
    };
    const orc = new Orchestrator(world, {
      repoPath: '/nowhere',
      dataDir: '/nowhere/data',
      runner,
      workspaces: new MemoryWorkspaces(),
    });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Two parts' });
    await until(orc, world, () => task.status === 'done');
    await orc.idle();
    // Nothing yet when the first subtask starts; the first one's files when the second starts.
    expect(seen).toEqual([0, 2]);
  });

  it('sends red checks back to the author and ships only what the owner accepted', async () => {
    const world = realWorld();
    world.settings.agents.autoAccept = false;
    const workspaces = new MemoryWorkspaces();
    workspaces.detected = 'memory check';
    workspaces.checkExits.push(1);
    const orc = new Orchestrator(world, {
      repoPath: '/nowhere',
      dataDir: '/nowhere/data',
      runner: new FakeAgentRunner({ stepMs: 0 }),
      workspaces,
      push: true,
      openPr: true,
      now: () => Date.UTC(2026, 9, 10, 12, 0),
    });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Add a settings page', description: 'With a theme switch' });

    await until(orc, world, () => task.ownerReview === 'waiting');
    await orc.idle();
    expect(world.settings.checkDetected).toBe('memory check');
    const [first, second] = world.tasks.filter((t) => t.parentId === task.id);
    // The first attempt's check was red: the same agent fixed it, and only then QA looked.
    const author = world.agents.find((a) => a.id === first!.assigneeId)!;
    expect(world.log.filter((e) => e.kind === 'check_failed')).toHaveLength(1);
    expect(author.record.checksRed).toBe(1);
    expect(first!.check).toMatchObject({ command: 'memory check', state: 'passed', exitCode: 0 });
    expect(second!.check?.state).toBe('passed');
    const fixes = world.agentLog.filter((e) => e.taskId === first!.id && e.text === 'start');
    expect(fixes.map((e) => e.agentId)).toEqual([author.id, author.id]);
    // Nothing ships before the owner's review; the whole branch is there to look at.
    expect(task.status).toBe('review');
    expect(task.check?.state).toBe('passed');
    expect(task.diff).not.toBeNull();
    expect(attentionItems(world).map((i) => i.kind)).toEqual(['review']);
    expect(workspaces.calls.some((c) => c.startsWith('push '))).toBe(false);

    // A comment on the first subtask's file sends that subtask back to its author.
    const file = first!.files.find((f) => f.path !== 'README.md')!;
    requestChanges(
      world,
      task.id,
      { comments: [{ path: file.path, line: 3, text: 'Rename this' }] },
      emptyResult(),
    );
    expect(first!.status).toBe('backlog');
    expect(first!.reviewNotes).toContain(`${file.path}:3: Rename this`);
    expect(second!.status).toBe('done');
    expect(author.record.reworkNotes[0]).toBe('Rename this');
    await until(orc, world, () => task.ownerReview === 'waiting');
    await orc.idle();
    const reworks = world.agentLog.filter((e) => e.taskId === first!.id && e.text === 'rework');
    expect(reworks.map((e) => e.agentId)).toEqual([author.id]);
    // The rework touched other files, and the first ones are still its work.
    expect(first!.files.map((f) => f.path)).toContain(file.path);
    expect(task.files.map((f) => f.path)).toContain(file.path);

    // Checks turned off: no earlier result speaks for the reworked code.
    world.settings.agents.checkCommand = '';
    requestChanges(world, task.id, { note: 'One more thing' }, emptyResult());
    await until(orc, world, () => task.ownerReview === 'waiting');
    await orc.idle();
    expect(second!.check).toBeNull();
    expect(task.check).toBeNull();

    acceptWork(world, task.id, emptyResult());
    await until(orc, world, () => task.status === 'done');
    await orc.idle();
    expect(workspaces.calls).toContain(`push ${task.branch}`);
    expect(task.prUrl).not.toBeNull();
    expect(task.ownerReview).toBe('accepted');
  });

  it('ships work that waited for the owner once they turn on accepting it themselves', async () => {
    const world = realWorld();
    world.settings.agents.autoAccept = false;
    const orc = new Orchestrator(world, {
      repoPath: '/nowhere',
      dataDir: '/nowhere/data',
      runner: new FakeAgentRunner({ stepMs: 0 }),
      workspaces: new MemoryWorkspaces(),
    });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Add a settings page' });
    await until(orc, world, () => task.ownerReview === 'waiting');
    world.settings.agents.autoAccept = true;
    await until(orc, world, () => task.status === 'done');
    await orc.idle();
    expect(task).toMatchObject({ ownerReview: 'accepted', waiting: null });
    expect(attentionItems(world)).toEqual([]);
  });

  it('stops the check of an agent who is let go, and starts nothing in the worktree meanwhile', async () => {
    const world = realWorld();
    const workspaces = new MemoryWorkspaces();
    workspaces.detected = 'memory check';
    let open!: () => void;
    workspaces.checkGate = new Promise<void>((resolve) => (open = resolve));
    const orc = new Orchestrator(world, {
      repoPath: '/nowhere',
      dataDir: '/nowhere/data',
      runner: new FakeAgentRunner({ stepMs: 0 }),
      workspaces,
    });
    cleanups.push(() => orc.stop());
    // A spare for every role and a free slot: only the settling guard keeps a second run out.
    for (const role of ['designer', 'architect', 'developer'] as const)
      hire(world, { role, name: `Spare ${role}` });
    const task = createTask(world, { title: 'Add a settings page' });
    await until(orc, world, () => workspaces.calls.includes('check memory check'));
    const sub = world.tasks.find((t) => t.parentId === task.id && t.assigneeId !== null)!;
    const author = world.agents.find((a) => a.id === sub.assigneeId)!;
    // Let go while the check runs: the subtask is back on the board, but its check is still settling.
    fire(world, author.id, emptyResult());
    orc.abortAgent(author.id);
    for (let i = 0; i < 5; i++) orc.tick();
    await orc.idle();
    expect(author.record.checksGreen + author.record.checksRed).toBe(0);
    expect(sub.check).toBeNull();
    const starts = world.agentLog.filter((e) => e.taskId === sub.id && e.text === 'start');
    expect(starts.map((e) => e.agentId)).toEqual([author.id]);
    // Afterwards a spare picks it up and its check runs to the end.
    workspaces.checkGate = null;
    open();
    await until(orc, world, () => task.status === 'done');
    expect(world.agentLog.filter((e) => e.taskId === sub.id && e.text === 'start')).toHaveLength(2);
  });

  it('holds a subtask while its agent waits for the answer, then goes on in the same session', async () => {
    const world = realWorld();
    const workspaces = new MemoryWorkspaces();
    const jobs: AgentJob[] = [];
    const fake = new FakeAgentRunner({
      stepMs: 0,
      ask: (job) =>
        job.kind === 'implement' && !jobs.some((j) => j.kind === 'implement' && j !== job)
          ? { text: 'Dark or light by default?', options: ['Dark', 'Light'] }
          : null,
    });
    const runner: AgentRunner = {
      kind: 'fake',
      run: (job, sink, signal) => {
        jobs.push(job);
        return fake.run(job, sink, signal);
      },
    };
    const orc = new Orchestrator(world, {
      repoPath: '/nowhere',
      dataDir: '/nowhere/data',
      runner,
      workspaces,
      now: () => Date.UTC(2026, 9, 10, 12, 0),
    });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Add a settings page', description: 'With a theme switch' });

    await until(orc, world, () => attentionItems(world).some((i) => i.kind === 'question'));
    await orc.idle();
    const [first] = world.tasks.filter((t) => t.parentId === task.id);
    const author = world.agents.find((a) => a.id === first!.question!.agentId)!;
    expect(author).toMatchObject({ activity: 'waiting', taskId: first!.id });
    expect(first).toMatchObject({ status: 'backlog', assigneeId: author.id, blocked: false });
    // Nothing more runs for the task while the question waits, however long.
    const before = jobs.length;
    for (let i = 0; i < 20; i++) {
      stepMinute(world);
      orc.tick();
    }
    await orc.idle();
    expect(jobs.length).toBe(before);

    answerQuestion(world, task.id, 'Dark', emptyResult());
    await until(orc, world, () => task.status === 'done');
    await orc.idle();
    const resumed = jobs.filter((j) => j.taskId === first!.id && j.kind === 'implement')[1]!;
    expect(resumed.resume).toBe(`fake-${jobs.find((j) => j.taskId === first!.id)!.id}`);
    expect(resumed.prompt).toContain('The owner answered: Dark');
    expect(first!.question).toBeNull();
    expect(author.record.failures).toBe(0);
  });

  it("still gives the owner's answer to a fresh run when the session cannot be resumed", async () => {
    const world = realWorld();
    const jobs: AgentJob[] = [];
    const fake = new FakeAgentRunner({
      stepMs: 0,
      ask: (job) =>
        job.kind === 'implement' && !jobs.some((j) => j.kind === 'implement' && j !== job)
          ? { text: 'Dark or light by default?', options: ['Dark', 'Light'] }
          : null,
    });
    const runner: AgentRunner = {
      kind: 'fake',
      run: (job, sink, signal) => {
        jobs.push(job);
        // The session is gone: resuming fails before any turn.
        if (job.resume)
          return Promise.resolve({ ok: false, summary: '', costUsd: 0, turns: 0, error: 'gone' });
        return fake.run(job, sink, signal);
      },
    };
    const orc = new Orchestrator(world, {
      repoPath: '/nowhere',
      dataDir: '/nowhere/data',
      runner,
      workspaces: new MemoryWorkspaces(),
    });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Add a settings page' });
    await until(orc, world, () => attentionItems(world).some((i) => i.kind === 'question'));
    await orc.idle();
    answerQuestion(world, task.id, 'Dark', emptyResult());
    await until(orc, world, () => task.status === 'done');
    await orc.idle();
    const [first] = world.tasks.filter((t) => t.parentId === task.id);
    const runs = jobs.filter((j) => j.taskId === first!.id && j.kind === 'implement');
    expect(runs.map((j) => Boolean(j.resume))).toEqual([false, true, false]);
    expect(runs[2]!.prompt).toContain('The owner answered: Dark');
    expect(first!.question).toBeNull();
  });

  it("keeps the owner's answer for the next attempt when the resumed run fails", async () => {
    const world = realWorld();
    const jobs: AgentJob[] = [];
    const fake = new FakeAgentRunner({
      stepMs: 0,
      ask: (job) =>
        job.kind === 'implement' && !jobs.some((j) => j.kind === 'implement' && j !== job)
          ? { text: 'Dark or light by default?', options: ['Dark', 'Light'] }
          : null,
    });
    const runner: AgentRunner = {
      kind: 'fake',
      run: (job, sink, signal) => {
        jobs.push(job);
        // The resumed session works a few turns, then runs out of its budget.
        if (job.resume)
          return Promise.resolve({
            ok: false,
            summary: '',
            costUsd: 0.1,
            turns: 5,
            error: 'error_max_budget_usd',
          });
        return fake.run(job, sink, signal);
      },
    };
    const orc = new Orchestrator(world, {
      repoPath: '/nowhere',
      dataDir: '/nowhere/data',
      runner,
      workspaces: new MemoryWorkspaces(),
    });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Add a settings page' });
    await until(orc, world, () => attentionItems(world).some((i) => i.kind === 'question'));
    await orc.idle();
    answerQuestion(world, task.id, 'Dark', emptyResult());
    await until(orc, world, () => task.status === 'done');
    await orc.idle();
    const [first] = world.tasks.filter((t) => t.parentId === task.id);
    const runs = jobs.filter((j) => j.taskId === first!.id && j.kind === 'implement');
    expect(runs.map((j) => Boolean(j.resume))).toEqual([false, true, false]);
    expect(runs[2]!.prompt).toContain('The owner answered: Dark');
    expect(first!.question).toBeNull();
  });

  it('starts a plan that waited for the owner once they turn on starting plans themselves', async () => {
    const world = realWorld();
    world.settings.agents.autoApprovePlans = false;
    const orc = new Orchestrator(world, {
      repoPath: '/nowhere',
      dataDir: '/nowhere/data',
      runner: new FakeAgentRunner({ stepMs: 0 }),
      workspaces: new MemoryWorkspaces(),
    });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Add a settings page' });
    await until(orc, world, () => task.plan !== null);
    world.settings.agents.autoApprovePlans = true;
    await until(orc, world, () => task.status === 'done');
    await orc.idle();
    expect(task.plan).toBeNull();
    expect(world.tasks.some((t) => t.parentId === task.id)).toBe(true);
    expect(attentionItems(world)).toEqual([]);
  });

  it('lets the reviewer who asked go on with the answer, not a better one hired meanwhile', async () => {
    const world = realWorld();
    const jobs: AgentJob[] = [];
    const fake = new FakeAgentRunner({
      stepMs: 0,
      ask: (job) =>
        job.kind === 'review' && !jobs.some((j) => j.kind === 'review' && j !== job)
          ? { text: 'Is the old theme still needed?', options: ['Yes', 'No'] }
          : null,
    });
    const runner: AgentRunner = {
      kind: 'fake',
      run: (job, sink, signal) => {
        jobs.push(job);
        return fake.run(job, sink, signal);
      },
    };
    const orc = new Orchestrator(world, {
      repoPath: '/nowhere',
      dataDir: '/nowhere/data',
      runner,
      workspaces: new MemoryWorkspaces(),
    });
    cleanups.push(() => orc.stop());
    const task = createTask(world, { title: 'Add a settings page' });
    await until(orc, world, () => attentionItems(world).some((i) => i.kind === 'question'));
    await orc.idle();
    const asked = world.tasks.find((t) => t.question)!;
    const asker = asked.question!.agentId;
    // A stronger QA joins while the question waits; the asker's conversation is still theirs.
    const star = hire(world, { role: 'qa', name: 'Star' });
    for (const key of Object.keys(star.skills) as (keyof typeof star.skills)[]) star.skills[key] = 100;
    answerQuestion(world, task.id, 'No', emptyResult());
    // Free right after the answer (before any coffee break): the asker takes it back.
    orc.tick();
    await until(orc, world, () => task.status === 'done');
    await orc.idle();
    const reviews = world.agentLog.filter((e) => e.taskId === asked.id && e.text === 'review');
    expect(reviews.map((e) => e.agentId)).toEqual([asker, asker]);
    const resumed = jobs.filter((j) => j.taskId === asked.id && j.kind === 'review')[1]!;
    expect(resumed.resume).toBeDefined();
    expect(resumed.prompt).toContain('The owner answered: No');
  });

  it('uses local git worktrees unless told otherwise', () => {
    const local = new LocalGitWorkspaces('/repo', '/repo/.data');
    expect(local.repoPath).toBe('/repo');
    expect(local.dataDir).toBe('/repo/.data');
  });
});
