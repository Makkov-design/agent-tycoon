import { describe, expect, it } from 'vitest';
import {
  MAX_LOST_RUNS,
  RUN_LOST_FRESH,
  RUN_LOST_RESUME,
  attentionItems,
  createTask,
  createWorld,
  emptyUsage,
  lostOut,
  readSave,
  recoverRuns,
  retryTask,
} from '../src';
import type { Agent, GameEvent, Task, TaskRun, World } from '../src';

function realWorld(): World {
  return createWorld({
    seed: 7,
    settings: { mode: 'real', repoPath: '/tmp/repo', repoName: 'repo', runner: 'fake' },
  });
}

function running(agent: Agent, kind: TaskRun['kind'] = 'implement'): TaskRun {
  return {
    id: 'j1',
    kind,
    agentId: agent.id,
    status: 'running',
    startedAt: 1_000,
    endedAt: null,
    lastEventAt: 2_000,
    reason: null,
  };
}

/** A parent with one subtask that an agent was implementing when the save was made. */
function midRun(world: World): { parent: Task; child: Task; agent: Agent } {
  const parent = createTask(world, { title: 'Parent' });
  parent.status = 'in_progress';
  const child = createTask(world, { title: 'Child', parentId: parent.id });
  const agent = world.agents.find((a) => a.role === 'developer')!;
  child.status = 'in_progress';
  child.assigneeId = agent.id;
  agent.taskId = child.id;
  agent.activity = 'working';
  child.run = running(agent);
  child.session = { id: 's1', agentId: agent.id, charged: emptyUsage(), kept: 'stop' };
  return { parent, child, agent };
}

describe('recovery after a restart', () => {
  it('ends a run the app lost, keeps its session for the same agent and says so', () => {
    const world = realWorld();
    const { child, agent } = midRun(world);
    const out: GameEvent[] = [];
    const lost = recoverRuns(world, 10_000, out);
    expect(lost).toEqual([{ task: child, resumed: true }]);
    expect(child.run).toMatchObject({ status: 'lost', endedAt: 10_000, reason: expect.any(String) });
    expect(child.attempts).toEqual({ failed: 0, reviewFailed: 0, lost: 1 });
    expect(child.session).toMatchObject({ id: 's1', agentId: agent.id, kept: 'stop' });
    expect(child.blocked).toBe(false);
    // The subtask is picked up from the board again; the agent is free to pick it up.
    expect(child.status).toBe('backlog');
    expect(child.assigneeId).toBeNull();
    expect(agent).toMatchObject({ taskId: null, activity: 'idle' });
    expect(world.agentLog.map((l) => [l.taskId, l.agentId, l.kind, l.text])).toEqual([
      [child.id, agent.id, 'error', RUN_LOST_RESUME],
    ]);
    expect(out).toEqual([
      expect.objectContaining({
        kind: 'run_lost',
        agentId: agent.id,
        taskId: child.id,
        key: 'ev.run_lost',
        params: { task: 'Child' },
      }),
    ]);
    expect(world.log.at(-1)).toEqual(out[0]);
  });

  it('drops the session when its agent is gone: the next run starts afresh', () => {
    const world = realWorld();
    const { child, agent } = midRun(world);
    world.agents = world.agents.filter((a) => a !== agent);
    expect(recoverRuns(world, 10_000)).toEqual([{ task: child, resumed: false }]);
    expect(child.session).toBeNull();
    expect(world.agentLog.map((l) => l.text)).toEqual([RUN_LOST_FRESH]);
    expect(world.log.at(-1)).toMatchObject({ kind: 'run_lost', key: 'ev.run_lost_fresh' });
  });

  it('stops the task after the last allowed lost run, until the owner retries', () => {
    const world = realWorld();
    const { parent, child, agent } = midRun(world);
    child.attempts.lost = MAX_LOST_RUNS - 1;
    recoverRuns(world, 10_000);
    expect(child.attempts.lost).toBe(MAX_LOST_RUNS);
    expect(child.blocked).toBe(true);
    expect(child.waiting).toEqual({ since: 10_000, agentId: agent.id });
    expect(lostOut(child)).toBe(true);
    expect(world.agentLog.map((l) => l.text)).toEqual([
      RUN_LOST_RESUME,
      `gave up after ${MAX_LOST_RUNS} lost runs`,
    ]);
    // The needs-you list says why: not the agents' failure, the app's.
    expect(attentionItems(world)).toEqual([
      expect.objectContaining({
        id: `blocked:${parent.id}`,
        agentId: agent.id,
        reason: { key: 'attention.blocked_lost', params: { subtasks: 1 } },
      }),
    ]);
    // The retry button: a fresh set of attempts, the session still there to go on in.
    expect(retryTask(world, parent.id)).toBe(parent);
    expect(child.blocked).toBe(false);
    expect(child.waiting).toBeNull();
    expect(child.attempts).toEqual({ failed: 0, reviewFailed: 0, lost: 0 });
    expect(lostOut(child)).toBe(false);
    expect(child.session?.id).toBe('s1');
    expect(attentionItems(world)).toEqual([]);
    expect(retryTask(world, 'nope')).toBeNull();
  });

  it('counts a failed attempt and a lost run apart, with one reason on the list', () => {
    const world = realWorld();
    const { parent, child } = midRun(world);
    child.attempts.failed = 2;
    child.blocked = true;
    child.waiting = { since: 5_000, agentId: null };
    recoverRuns(world, 10_000);
    expect(child.attempts).toEqual({ failed: 2, reviewFailed: 0, lost: 1 });
    expect(lostOut(child)).toBe(false);
    expect(attentionItems(world)[0]).toMatchObject({
      id: `blocked:${parent.id}`,
      reason: { key: 'attention.blocked', params: { subtasks: 1 } },
    });
  });

  it('leaves runs that ended alone, and a finished task as it is', () => {
    const world = realWorld();
    const { child, agent } = midRun(world);
    child.run!.status = 'cancelled';
    child.status = 'backlog';
    child.assigneeId = null;
    agent.taskId = null;
    agent.activity = 'idle';
    const done = createTask(world, { title: 'Done' });
    done.status = 'done';
    done.run = running(agent, 'plan');
    expect(recoverRuns(world, 10_000)).toEqual([]);
    expect(child.run?.status).toBe('cancelled');
    expect(child.attempts.lost).toBe(0);
    expect(child.session?.id).toBe('s1');
    // A run on a finished task is closed for the record, but the task spends nothing on it.
    expect(done.run).toMatchObject({ status: 'lost', endedAt: 10_000 });
    expect(done.attempts.lost).toBe(0);
    expect(world.log.some((e) => e.kind === 'run_lost')).toBe(false);
  });

  it('settles a review and a plan the same way, for their own agents', () => {
    const world = realWorld();
    const qa = world.agents.find((a) => a.role === 'qa')!;
    const pm = world.agents.find((a) => a.role === 'pm')!;
    const parent = createTask(world, { title: 'Reviewed' });
    parent.status = 'in_progress';
    const child = createTask(world, { title: 'Child', parentId: parent.id });
    child.status = 'review';
    child.reviewerId = qa.id;
    qa.taskId = child.id;
    qa.activity = 'reviewing';
    child.run = running(qa, 'review');
    child.session = { id: 'qa-session', agentId: qa.id, charged: emptyUsage(), kept: 'stop' };
    const planned = createTask(world, { title: 'Planned' });
    planned.status = 'in_progress';
    planned.assigneeId = pm.id;
    pm.taskId = planned.id;
    pm.activity = 'thinking';
    planned.run = running(pm, 'plan');
    planned.session = { id: 'pm-session', agentId: pm.id, charged: emptyUsage(), kept: 'stop' };

    expect(recoverRuns(world, 10_000).map((l) => l.task.id)).toEqual([child.id, planned.id]);
    // The review waits for a reviewer again; QA, free now, goes on in its own conversation.
    expect(child).toMatchObject({ status: 'review', reviewerId: null, session: { id: 'qa-session' } });
    expect(qa).toMatchObject({ taskId: null, activity: 'idle' });
    expect(planned).toMatchObject({ status: 'backlog', assigneeId: null, session: { id: 'pm-session' } });
    expect(pm).toMatchObject({ taskId: null, activity: 'idle' });
  });

  it('leaves an agent who waits for the answer to its question', () => {
    const world = realWorld();
    const pm = world.agents.find((a) => a.role === 'pm')!;
    const task = createTask(world, { title: 'Asked' });
    task.question = { text: 'Which?', options: [], agentId: pm.id, since: 1_000, answer: null };
    task.waiting = { since: 1_000, agentId: pm.id };
    pm.taskId = task.id;
    pm.activity = 'waiting';
    expect(recoverRuns(world, 10_000)).toEqual([]);
    expect(pm).toMatchObject({ taskId: task.id, activity: 'waiting' });
  });

  it('does nothing in the demo', () => {
    const world = createWorld({ seed: 7 });
    const task = createTask(world, { title: 'Demo' });
    task.run = running(world.agents[0]!);
    expect(recoverRuns(world, 10_000)).toEqual([]);
    expect(task.run.status).toBe('running');
  });

  it('reads a save with the run fields, and refuses one whose run fields the office could not use', () => {
    const world = realWorld();
    const task = createTask(world, { title: 'Kept' });
    const agent = world.agents[0]!;
    task.run = { ...running(agent), status: 'lost', endedAt: 2000, reason: 'stopped' };
    task.session = { id: 's1', agentId: agent.id, charged: emptyUsage(), kept: 'stop' };
    task.attempts = { failed: 1, reviewFailed: 0, lost: 1 };
    task.submitted = 'abc123';
    task.base = 'abc000';
    const file = JSON.parse(JSON.stringify(world)) as World;
    expect(readSave(file).tasks.find((t) => t.id === task.id)).toMatchObject({
      run: { status: 'lost' },
      session: { id: 's1', kept: 'stop' },
      attempts: { failed: 1, lost: 1 },
      submitted: 'abc123',
      base: 'abc000',
    });
    const code = (run: () => unknown): string | undefined => {
      try {
        run();
      } catch (err) {
        return (err as { code?: string }).code;
      }
      return undefined;
    };
    const broken = (change: (t: Record<string, unknown>) => void) => {
      const copy = JSON.parse(JSON.stringify(file)) as World;
      change(copy.tasks.find((t) => t.id === task.id) as unknown as Record<string, unknown>);
      return code(() => readSave(copy));
    };
    // A save of the current version skips the migration that defaults these fields.
    expect(broken((t) => delete t.attempts)).toBe('save_invalid');
    expect(broken((t) => (t.attempts = { failed: 1, reviewFailed: 0 }))).toBe('save_invalid');
    expect(broken((t) => (t.attempts = { failed: '1', reviewFailed: 0, lost: 0 }))).toBe('save_invalid');
    expect(broken((t) => ((t.run as Record<string, unknown>).status = 'flying'))).toBe('save_invalid');
    expect(broken((t) => delete (t.run as Record<string, unknown>).lastEventAt)).toBe('save_invalid');
    expect(broken((t) => ((t.session as Record<string, unknown>).kept = 'forever'))).toBe('save_invalid');
    expect(broken((t) => delete (t.session as Record<string, unknown>).charged)).toBe('save_invalid');
    expect(broken((t) => (t.submitted = 3))).toBe('save_invalid');
    expect(broken((t) => delete t.base)).toBe('save_invalid');
    expect(broken((t) => ((t.run = null), (t.session = null)))).toBeUndefined();
  });
});
