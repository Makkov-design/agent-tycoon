import { describe, expect, it } from 'vitest';
import {
  ASLEEP_AFTER_MS,
  QUIET_AFTER_MS,
  agentStatus,
  createTask,
  createWorld,
  emptyRecord,
  migrateWorld,
  runSilence,
  silenceKind,
} from '../src';
import type { Agent, World } from '../src';

function realWorld(): World {
  return createWorld({
    seed: 7,
    settings: { mode: 'real', repoPath: '/tmp/repo', repoName: 'repo', runner: 'fake' },
  });
}

describe('an agent status', () => {
  it('is empty in the demo, which shows mood instead', () => {
    const world = createWorld({ seed: 7 });
    const agent = world.agents[0]!;
    agent.activity = 'waiting';
    expect(agentStatus(world, agent, 0)).toEqual([]);
  });

  it('is empty when nothing is wrong', () => {
    const world = realWorld();
    expect(agentStatus(world, world.agents[0]!, 0)).toEqual([]);
  });

  it('names what stops the work first, then what slows it, with how long it has waited', () => {
    const world = realWorld();
    const agent = world.agents[0]!;
    const task = createTask(world, { title: 'Login page' });
    task.assigneeId = agent.id;
    task.reworks = 2;
    task.waiting = { since: 60_000, agentId: agent.id };
    agent.taskId = task.id;
    agent.activity = 'waiting';
    const failed = createTask(world, { title: 'Search' });
    failed.blocked = true;
    failed.waiting = { since: null, agentId: agent.id };

    expect(agentStatus(world, agent, 60_000 * 12 + 30_000)).toEqual([
      { key: 'status.waiting', params: { minutes: 11 }, tone: 'bad' },
      { key: 'status.stuck', params: { task: 'Search' }, tone: 'bad' },
      { key: 'status.rework', params: { n: 2 }, tone: 'warn' },
    ]);
    // Another agent's stuck work is not this agent's status.
    expect(agentStatus(world, world.agents[1]!, 0)).toEqual([]);
  });

  it('says when a run has gone quiet, and when it looks asleep (decision 57)', () => {
    const world = realWorld();
    const agent = world.agents[0]!;
    const task = createTask(world, { title: 'Login page' });
    task.assigneeId = agent.id;
    agent.taskId = task.id;
    agent.activity = 'working';
    task.run = {
      id: 'j1',
      kind: 'implement',
      agentId: agent.id,
      status: 'running',
      startedAt: 0,
      endedAt: null,
      lastEventAt: 60_000,
      reason: null,
    };
    // Ordinary silence is nothing to say.
    expect(runSilence(world, agent, 60_000 + QUIET_AFTER_MS - 1)).toEqual({ task, ms: QUIET_AFTER_MS - 1 });
    expect(silenceKind(QUIET_AFTER_MS - 1)).toBeNull();
    expect(agentStatus(world, agent, 60_000 + QUIET_AFTER_MS - 1)).toEqual([]);
    expect(agentStatus(world, agent, 60_000 + QUIET_AFTER_MS)).toEqual([
      { key: 'status.quiet', params: { task: 'Login page', minutes: 3 }, tone: 'warn' },
    ]);
    // Asleep stops the work as far as anyone can see: it comes before what only slows it.
    task.reworks = 1;
    expect(agentStatus(world, agent, 60_000 + ASLEEP_AFTER_MS + 90_000)).toEqual([
      { key: 'status.asleep', params: { task: 'Login page', minutes: 11 }, tone: 'bad' },
      { key: 'status.rework', params: { n: 1 }, tone: 'warn' },
    ]);
    // A run that ended, or another agent's, is not this agent's silence.
    expect(runSilence(world, world.agents[1]!, 60_000 + ASLEEP_AFTER_MS)).toBeNull();
    task.run.status = 'succeeded';
    expect(runSilence(world, agent, 60_000 + ASLEEP_AFTER_MS)).toBeNull();
    expect(agentStatus(world, agent, 60_000 + ASLEEP_AFTER_MS)).toEqual([
      { key: 'status.rework', params: { n: 1 }, tone: 'warn' },
    ]);
  });
});

describe('a track record', () => {
  it('starts empty for every agent of a version 11 save, keeping levels and mood for the demo', () => {
    const world = realWorld();
    const old = JSON.parse(JSON.stringify(world)) as World;
    old.version = 11;
    for (const agent of old.agents) delete (agent as Partial<Agent>).record;

    const migrated = migrateWorld(old);
    for (const [i, agent] of migrated.agents.entries()) {
      expect(agent.record).toEqual(emptyRecord());
      expect([agent.level, agent.xp, agent.mood]).toEqual([
        world.agents[i]!.level,
        world.agents[i]!.xp,
        world.agents[i]!.mood,
      ]);
    }
  });
});
