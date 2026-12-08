import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AGENT_SETTINGS,
  BALANCE,
  ClientMessage,
  CommandError,
  assignRealTask,
  cancelTask,
  createTask,
  createWorld,
  emptyResult,
  failRealTask,
  finishRealReview,
  migrateWorld,
  noteRealProgress,
  pickIdleAgent,
  setSpeed,
  Simulator,
  spend,
  startRealReview,
  stepMinute,
  submitRealTask,
  WORLD_VERSION,
} from '../src';
import type { Agent, Role, Task, World } from '../src';

function realWorld(seed = 7): World {
  return createWorld({
    seed,
    settings: { mode: 'real', repoPath: '/tmp/repo', repoName: 'repo', runner: 'fake' },
  });
}

function agentOf(world: World, role: Role): Agent {
  const agent = world.agents.find((a) => a.role === role);
  if (!agent) throw new Error(`no ${role}`);
  agent.activity = 'idle';
  agent.taskId = null;
  return agent;
}

/** Drives one user task through implementation and an approving review, like the orchestrator does. */
function ship(world: World, task: Task): void {
  const res = emptyResult();
  const dev = agentOf(world, task.role);
  assignRealTask(world, task, dev, res);
  noteRealProgress(task, dev, 'Write src/a.ts');
  submitRealTask(world, task, dev, 'done', 0.5, res);
  const qa = agentOf(world, 'qa');
  startRealReview(world, task, qa, res);
  finishRealReview(world, task, qa, { approve: true, bugs: 0, notes: '', costUsd: 0.1 }, res);
}

describe('real mode helpers', () => {
  it('tracks API spend and ignores invalid amounts', () => {
    const world = realWorld();
    spend(world, 1.25);
    expect(world.stats.costUsd).toBeCloseTo(1.25);
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -3, 0]) spend(world, bad);
    expect(world.stats.costUsd).toBeCloseTo(1.25);
    // The save stays valid JSON numbers.
    const saved = JSON.parse(JSON.stringify(world)) as World;
    expect(saved.stats.costUsd).toBeCloseTo(1.25);
    expect(saved.company).not.toHaveProperty('funds');
  });

  it('picks the best idle agent of a role, borrowing only when the role is missing', () => {
    const world = realWorld();
    const devs = world.agents.filter((a) => a.role === 'developer');
    devs[0]!.skills.coding = 9;
    devs[1]!.skills.coding = 2;
    expect(pickIdleAgent(world, 'developer')).toBe(devs[0]);
    devs[0]!.activity = 'working';
    expect(pickIdleAgent(world, 'developer')).toBe(devs[1]);
    devs[1]!.activity = 'coffee';
    // Developers exist but are busy: nobody else is borrowed.
    expect(pickIdleAgent(world, 'developer')).toBeUndefined();
    // No QA at all: a related role steps in.
    world.agents = world.agents.filter((a) => a.role !== 'qa');
    devs[1]!.activity = 'idle';
    expect(pickIdleAgent(world, 'qa')).toBe(devs[1]);
  });

  it('notes progress from what the agent did, and no points (decision 22)', () => {
    const world = realWorld();
    const task = createTask(world, { title: 'Fix login', effort: 240 });
    const dev = agentOf(world, 'developer');
    noteRealProgress(task, dev, 'Read src/app.ts');
    expect(task.progress).toBe(10);
    expect(dev.say).toEqual({ key: 'agent.raw', params: { text: 'Read src/app.ts' } });
    noteRealProgress(task, dev, 'Write src/app.ts');
    expect(task.points).toEqual({ design: 0, tech: 0, bugs: 0 });
    expect(world.project.points).toEqual({ design: 0, tech: 0, bugs: 0 });
    // Progress never reaches 100% on its own: only submitting finishes the work.
    for (let i = 0; i < 100; i++) noteRealProgress(task, dev, 'x');
    expect(task.progress).toBeCloseTo(task.effort * 0.95);
  });

  it('submits finished work for review', () => {
    const world = realWorld();
    const task = createTask(world, { title: 'Fix login' });
    const dev = agentOf(world, 'developer');
    const res = emptyResult();
    assignRealTask(world, task, dev, res);
    expect(task.status).toBe('in_progress');
    expect(dev.taskId).toBe(task.id);
    submitRealTask(world, task, dev, 'Fixed it', 0.4, res);
    expect(task.status).toBe('review');
    expect(task.progress).toBe(task.effort);
    expect(task.summary).toBe('Fixed it');
    expect(task.costUsd).toBeCloseTo(0.4);
    expect(world.stats.costUsd).toBeCloseTo(0.4);
    expect(dev).toMatchObject({ taskId: null, activity: 'idle', tasksDone: 1, say: { key: 'say.done' } });
    expect(res.events.map((e) => e.kind)).toContain('task_submitted');
  });

  it('approves a review: the task is done and old notes are cleared', () => {
    const world = realWorld();
    const task = createTask(world, { title: 'Fix login' });
    task.reviewNotes = 'old notes';
    const dev = agentOf(world, 'developer');
    const before = { level: dev.level, xp: dev.xp, mood: dev.mood };
    ship(world, task);
    expect(task.status).toBe('done');
    expect(task.reviewNotes).toBeNull();
    expect(task.costUsd).toBeCloseTo(0.6);
    expect(world.stats.tasksDone).toBe(1);
    expect(agentOf(world, 'qa').tasksDone).toBe(1);
    // A track record instead of XP and mood.
    expect(dev).toMatchObject(before);
    expect(dev.record).toMatchObject({ accepted: 1, firstTime: 1, reworks: 0 });
    expect(agentOf(world, 'qa').record.reviews).toBe(1);
  });

  it('sends work back twice, then puts the third rejection to the owner (decision 55)', () => {
    const world = realWorld();
    const task = createTask(world, { title: 'Fix login' });
    const qa = agentOf(world, 'qa');
    const dev = agentOf(world, 'developer');
    const reject = (notes: string) => {
      const res = emptyResult();
      assignRealTask(world, task, dev, res);
      noteRealProgress(task, dev, 'Write');
      submitRealTask(world, task, dev, 'try', 0, res);
      startRealReview(world, task, qa, res);
      finishRealReview(world, task, qa, { approve: false, bugs: 2, notes, costUsd: 0 }, res);
      return res;
    };
    const first = reject('null check missing');
    expect(task.status).toBe('backlog');
    expect(task.reworks).toBe(1);
    expect(task.reviewNotes).toBe('null check missing');
    expect(task.progress).toBe(Math.round(task.effort * BALANCE.reworkProgressKept));
    expect(world.stats).toMatchObject({ reworks: 1, bugsCaught: 2 });
    expect(dev.record).toMatchObject({ reworks: 1, reworkNotes: ['null check missing'] });
    expect(qa.say).toEqual({ key: 'say.qa.found', params: { bugs: 2 } });
    expect(first.events.map((e) => e.kind)).toContain('task_rework');

    reject('still no null check');
    expect(task.status).toBe('backlog');
    expect(task.reworks).toBe(2);

    const third = reject('');
    // Out of rounds and QA still objects: nothing is accepted in silence, the owner decides. The
    // subtask waits in review with no reviewer; QA's last objections stand when it says nothing new.
    expect(task).toMatchObject({
      status: 'review',
      reworks: 2,
      reviewerId: null,
      reviewNotes: 'still no null check',
    });
    expect(task.dispute).toMatchObject({
      notes: 'still no null check',
      bugs: 2,
      reviewerId: qa.id,
      rounds: 2,
    });
    expect(task.waiting).toMatchObject({ agentId: qa.id });
    expect(qa).toMatchObject({
      taskId: null,
      activity: 'idle',
      say: { key: 'say.qa.found', params: { bugs: 2 } },
    });
    expect(third.events.map((e) => e.kind)).toContain('dispute_opened');
    expect(third.events.map((e) => e.kind)).not.toContain('task_done');
    // Nothing accepted yet; an empty note is not kept.
    expect(dev.record).toMatchObject({
      accepted: 0,
      firstTime: 0,
      reworks: 2,
      reworkNotes: ['still no null check', 'null check missing'],
    });
  });

  it('returns a failed task to the backlog', () => {
    const world = realWorld();
    const task = createTask(world, { title: 'Fix login' });
    const dev = agentOf(world, 'developer');
    const res = emptyResult();
    assignRealTask(world, task, dev, res);
    const mood = dev.mood;
    failRealTask(world, task, dev, 'x'.repeat(300), res);
    expect(task).toMatchObject({ status: 'backlog', assigneeId: null, reviewerId: null });
    expect(dev).toMatchObject({ taskId: null, activity: 'idle', mood });
    // The orchestrator counts the failed run itself: a worktree that never opened is not one.
    expect(dev.record.failures).toBe(0);
    const ev = res.events.at(-1)!;
    expect(ev).toMatchObject({ kind: 'agent_error', agentId: dev.id, taskId: task.id });
    expect(String(ev.params?.error)).toHaveLength(120);
    failRealTask(world, task, null, 'gone', res);
    expect(res.events.at(-1)!.agentId).toBeUndefined();
  });
});

describe('real mode releases', () => {
  it('never turns a finished task in a repository into a scored release', () => {
    const world = realWorld();
    const project = world.project;
    const a = createTask(world, { title: 'Fix login' });
    ship(world, a);
    stepMinute(world);
    expect(world.company.releases).toHaveLength(0);
    expect(world.company.releaseCount).toBe(0);
    expect(world.log.some((e) => e.kind === 'project_released')).toBe(false);
    // The project waits for the next task, and the next task joins it.
    expect(world.project.phase).toBe('planning');
    const b = createTask(world, { title: 'Add logout' });
    expect(world.project).toBe(project);
    expect(b.projectId).toBe(project.id);
    ship(world, b);
    for (let i = 0; i < 2000; i++) stepMinute(world);
    expect(world.company.releases).toHaveLength(0);
  });

  it('starts the next project after a repository project an earlier version released', () => {
    const world = realWorld();
    const first = world.project;
    createTask(world, { title: 'Fix login' }).status = 'done';
    world.project.phase = 'release';
    world.company.releases.push({
      projectId: first.id,
      name: first.name,
      reviews: [3, 3, 3, 3],
      score: 3,
      releasedAt: 0,
    });
    world.company.releaseCount = 1;
    // Loading the save runs the office before anyone adds a task.
    stepMinute(world);
    expect(world.project.phase).toBe('release');
    const task = createTask(world, { title: 'Add logout' });
    expect(world.project.id).not.toBe(first.id);
    expect(world.project.number).toBe(first.number + 1);
    expect(task.projectId).toBe(world.project.id);
  });

  it('keeps only the latest releases while counting all of them', () => {
    const world = createWorld({ seed: 3 });
    world.company.releases = Array.from({ length: BALANCE.maxReleases }, (_, i) => ({
      projectId: `old${i}`,
      name: 'old',
      reviews: [5, 5, 5, 5],
      score: 5,
      revenue: 1,
      releasedAt: 0,
    }));
    world.company.releaseCount = 250;
    const project = world.project;
    for (let i = 0; i < 20000 && world.company.releaseCount === 250; i++) stepMinute(world);
    expect(world.company.releaseCount).toBe(251);
    expect(world.company.releases).toHaveLength(BALANCE.maxReleases);
    expect(world.company.releases.at(-1)!.projectId).toBe(project.id);
    expect(world.company.releases[0]!.projectId).toBe('old1');
    expect(world.project.number).toBe(252);
  });
});

describe('commands', () => {
  it('refuses an empty title with a command error', () => {
    const world = realWorld();
    expect(() => createTask(world, { title: '   ' })).toThrow(CommandError);
    try {
      createTask(world, { title: '' });
    } catch (err) {
      expect((err as CommandError).code).toBe('empty_title');
    }
  });

  it('cancels a task with all its descendants and leaves breaks alone', () => {
    const world = realWorld();
    const root = createTask(world, { title: 'Big feature' });
    const child = createTask(world, { title: 'Step', parentId: root.id });
    const grandchild = createTask(world, { title: 'Sub-step', parentId: child.id });
    const other = createTask(world, { title: 'Unrelated' });
    const [dev1, dev2] = world.agents.filter((a) => a.role === 'developer');
    dev1!.taskId = grandchild.id;
    dev1!.activity = 'working';
    dev2!.taskId = child.id;
    dev2!.activity = 'coffee';
    dev2!.say = { key: 'say.coffee' };
    expect(cancelTask(world, root.id)).toBe(root);
    expect(world.tasks.map((t) => t.id)).toEqual([other.id]);
    expect(dev1).toMatchObject({ taskId: null, activity: 'idle', say: null });
    expect(dev2).toMatchObject({ taskId: null, activity: 'coffee', say: { key: 'say.coffee' } });
    expect(cancelTask(world, 'missing')).toBeNull();
  });

  it("refuses a speed change on a repository, where it would lift the owner's pause", () => {
    const world = realWorld();
    world.clock.paused = true;
    expect(() => setSpeed(world, 4)).toThrow(CommandError);
    expect(world.clock).toMatchObject({ paused: true, speed: 1 });
    const demo = createWorld({ seed: 7 });
    demo.clock.paused = true;
    setSpeed(demo, 4);
    expect(demo.clock).toMatchObject({ paused: false, speed: 4 });
  });

  it("runs a repository's clock at ×1 even when a demo or a save left it faster", () => {
    const world = realWorld();
    world.clock.speed = 4;
    const start = world.clock.minutes;
    new Simulator(world).advance(10_000);
    const demo = createWorld({ seed: 7 });
    demo.clock.speed = 1;
    const demoStart = demo.clock.minutes;
    new Simulator(demo).advance(10_000);
    expect(world.clock.minutes - start).toBe(demo.clock.minutes - demoStart);
  });

  it('validates protocol ids and speeds', () => {
    const look = {
      skin: '#f6dcc4',
      hair: { style: 'bun', color: '#1c1c24' },
      top: { style: 'suit', color: '#2f3542' },
      bottom: { style: 'trousers', color: '#1e1f26' },
      shoes: 'shoes',
      glasses: 'none',
      headwear: 'none',
      accessory: 'tie',
    };
    expect(ClientMessage.safeParse({ type: 'set_founder', look }).success).toBe(true);
    expect(ClientMessage.safeParse({ type: 'set_founder', name: 'Вега', look }).success).toBe(true);
    expect(ClientMessage.safeParse({ type: 'set_founder', look: { ...look, skin: 'peach' } }).success).toBe(
      false,
    );
    expect(ClientMessage.safeParse({ type: 'set_founder', look: { ...look, shoes: 'skates' } }).success).toBe(
      false,
    );
    expect(ClientMessage.safeParse({ type: 'set_founder', look: null }).success).toBe(false);
    expect(ClientMessage.safeParse({ type: 'speed', speed: 4 }).success).toBe(true);
    expect(ClientMessage.safeParse({ type: 'speed', speed: 3 }).success).toBe(false);
    expect(ClientMessage.safeParse({ type: 'hire', role: 'qa' }).success).toBe(true);
    expect(ClientMessage.safeParse({ type: 'hire', role: 'qa', model: null, effort: 'max' }).success).toBe(
      true,
    );
    expect(ClientMessage.safeParse({ type: 'hire', role: 'cto' }).success).toBe(false);
    expect(ClientMessage.safeParse({ type: 'hire', role: 'qa', effort: 'huge' }).success).toBe(false);
    expect(ClientMessage.safeParse({ type: 'hire', role: 'qa', notes: 'x'.repeat(2001) }).success).toBe(
      false,
    );
    expect(ClientMessage.safeParse({ type: 'set_profile', agentId: 'a3', notes: 'Be brief.' }).success).toBe(
      true,
    );
    expect(ClientMessage.safeParse({ type: 'set_profile', agentId: 'a'.repeat(65) }).success).toBe(false);
    expect(
      ClientMessage.safeParse({ type: 'train', agentId: 'a3', title: 'Stack', text: 'pnpm' }).success,
    ).toBe(true);
    expect(ClientMessage.safeParse({ type: 'train', agentId: 'a3', title: ' ', text: 'pnpm' }).success).toBe(
      false,
    );
    expect(
      ClientMessage.safeParse({ type: 'train', agentId: 'a3', title: 'x', text: 'y'.repeat(2001) }).success,
    ).toBe(false);
    expect(ClientMessage.safeParse({ type: 'forget', agentId: 'a3', noteId: 'k9' }).success).toBe(true);
    expect(ClientMessage.safeParse({ type: 'research', tool: 'webFetch', enabled: false }).success).toBe(
      true,
    );
    expect(ClientMessage.safeParse({ type: 'research', tool: 'shell', enabled: true }).success).toBe(false);
  });
});

describe('simulation robustness', () => {
  it('recovers an agent with an unknown activity', () => {
    const world = createWorld({ seed: 4 });
    const agent = world.agents[0]!;
    (agent as { activity: string }).activity = 'dancing';
    stepMinute(world);
    expect(agent.activity).not.toBe('dancing');
  });

  it('hands the work of a recovered agent back to the board', () => {
    const world = createWorld({ seed: 4 });
    const task = createTask(world, { title: 'Ship it' });
    const agent = world.agents[0]!;
    task.status = 'in_progress';
    task.assigneeId = agent.id;
    agent.taskId = task.id;
    (agent as { activity: string }).activity = 'dancing';
    stepMinute(world);
    expect(agent.activity).not.toBe('dancing');
    // Not left idle while still holding the task: that pair can never be scheduled again.
    expect(agent.activity === 'idle' && agent.taskId !== null).toBe(false);
    expect(task.status === 'in_progress' && task.assigneeId === agent.id && agent.taskId !== task.id).toBe(
      false,
    );
  });

  it('never gates user tasks behind the generated pipeline', () => {
    const world = createWorld({ seed: 5 });
    const task = createTask(world, { title: 'Run e2e tests', role: 'qa' });
    expect(task.kind).toBe('testing');
    for (let i = 0; i < 5 && task.status === 'backlog'; i++) stepMinute(world);
    expect(task.status).not.toBe('backlog');
  });

  it('continues identically after a save and load mid-run', () => {
    const world = createWorld({ seed: 99 });
    for (let i = 0; i < 3000; i++) stepMinute(world);
    const loaded = migrateWorld(JSON.parse(JSON.stringify(world)) as World);
    expect(loaded).toEqual(world);
    for (let i = 0; i < 3000; i++) {
      stepMinute(world);
      stepMinute(loaded);
    }
    expect(loaded).toEqual(world);
  });

  it('migrates a milestone-1 save and does not replay random numbers', () => {
    const world = createWorld({ seed: 2 });
    const old = JSON.parse(JSON.stringify(world)) as Record<string, unknown> & World;
    old.version = 1;
    delete (old as Partial<World>).workspaceId;
    delete (old as Partial<World>).ownerId;
    old.settings = { autoProjects: true } as World['settings'];
    delete (old as Partial<World>).agentLog;
    delete (old.company as Partial<World['company']>).releaseCount;
    for (const agent of old.agents) {
      const a = agent as Partial<Agent>;
      delete a.nextLineAt;
      delete a.tasksDone;
      delete a.look;
    }
    const before = old.rngState;
    const migrated = migrateWorld(old);
    expect(migrated.settings).toEqual({
      mode: 'sim',
      autoProjects: true,
      repoPath: null,
      repoName: null,
      runner: null,
      agents: DEFAULT_AGENT_SETTINGS,
      checkDetected: null,
      apiKeySource: null,
    });
    expect(migrated.agentLog).toEqual([]);
    expect(migrated.company.releaseCount).toBe(0);
    expect(migrated).toMatchObject({ version: WORLD_VERSION, workspaceId: 'local', ownerId: null });
    for (const agent of migrated.agents) {
      expect(agent.nextLineAt).toBe(0);
      expect(agent.tasksDone).toBe(0);
      expect(agent.look.shirt).toMatch(/^#/);
    }
    expect(migrated).not.toHaveProperty('candidates');
    // The draws for looks and the old candidate market advanced the stored generator.
    expect(migrated.rngState).not.toBe(before);
    stepMinute(migrated);
  });
});
