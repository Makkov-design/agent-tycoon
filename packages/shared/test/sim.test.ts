import { describe, expect, it } from 'vitest';
import {
  BALANCE,
  CommandError,
  DEFAULT_AGENT_SETTINGS,
  Rng,
  Simulator,
  createTask,
  createWorld,
  fire,
  forget,
  guessRole,
  hire,
  migrateWorld,
  officeLevel,
  research,
  reviewScores,
  setProfile,
  stepMinute,
  toGameDate,
  train,
  xpForLevel,
  MINUTES_PER_DAY,
  MINUTES_PER_WEEK,
  START_MINUTE,
} from '../src';
import type { World } from '../src';

function run(world: World, minutes: number) {
  const events = [];
  for (let i = 0; i < minutes; i++) events.push(...stepMinute(world).events);
  return events;
}

describe('Rng', () => {
  it('is deterministic for a seed', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    expect(Array.from({ length: 5 }, () => a.next())).toEqual(Array.from({ length: 5 }, () => b.next()));
  });

  it('keeps ints in range', () => {
    const rng = new Rng(1);
    for (let i = 0; i < 1000; i++) {
      const v = rng.int(3, 5);
      expect(v).toBeGreaterThanOrEqual(3);
      expect(v).toBeLessThanOrEqual(5);
    }
  });
});

describe('createWorld', () => {
  it('founds a company with a team and a first project', () => {
    const world = createWorld({ seed: 7 });
    expect(world.agents.map((a) => a.role)).toEqual([
      'pm',
      'architect',
      'developer',
      'developer',
      'qa',
      'designer',
    ]);
    expect(world.tasks.length).toBeGreaterThan(0);
    expect(world.tasks.every((t) => t.status === 'backlog')).toBe(true);
    expect(world.clock.minutes).toBe(START_MINUTE);
    expect(world.log.map((e) => e.kind)).toEqual(['company_founded', 'project_started']);
  });

  it('is serialisable', () => {
    const world = createWorld({ seed: 7 });
    expect(JSON.parse(JSON.stringify(world))).toEqual(world);
  });
});

describe('simulation', () => {
  it('is deterministic for the same seed', () => {
    const a = createWorld({ seed: 99 });
    const b = createWorld({ seed: 99 });
    run(a, 2000);
    run(b, 2000);
    expect(a).toEqual(b);
  });

  it('plans before building: only planning work starts first', () => {
    const world = createWorld({ seed: 3 });
    stepMinute(world);
    const started = world.tasks.filter((t) => t.status !== 'backlog');
    expect(started.length).toBe(1);
    expect(started[0]?.kind).toBe('planning');
    expect(world.agents.find((a) => a.role === 'pm')?.activity).toBe('working');
  });

  it('eventually releases a project and starts the next one', () => {
    const world = createWorld({ seed: 11 });
    const events = run(world, MINUTES_PER_DAY * 6);
    const kinds = new Set(events.map((e) => e.kind));
    expect(kinds.has('task_done')).toBe(true);
    expect(kinds.has('project_released')).toBe(true);
    expect(world.company.releases.length).toBeGreaterThan(0);
    const release = world.company.releases[0]!;
    expect(release.reviews).toHaveLength(4);
    release.reviews.forEach((r) => expect(r).toBeGreaterThanOrEqual(1));
    expect(world.project.number).toBeGreaterThan(1);
  });

  it('grows agents with real work', () => {
    const world = createWorld({ seed: 5 });
    run(world, MINUTES_PER_DAY * 4);
    expect(world.agents.some((a) => a.level > 1)).toBe(true);
    expect(world.agents.reduce((s, a) => s + a.tasksDone, 0)).toBeGreaterThan(5);
  });

  it('sends idle agents for coffee and never takes anyone off a task for it', () => {
    const world = createWorld({ seed: 8 });
    const events: ReturnType<typeof run> = [];
    for (let i = 0; i < MINUTES_PER_DAY * 3; i++) {
      const working = new Set(world.agents.filter((a) => a.activity === 'working').map((a) => a.id));
      const step = stepMinute(world).events;
      // Coffee is office life between tasks: an agent who was working is never sent away.
      for (const e of step) if (e.kind === 'coffee_break') expect(working.has(e.agentId!)).toBe(false);
      events.push(...step);
    }
    expect(events.some((e) => e.kind === 'coffee_break')).toBe(true);
    for (const a of world.agents) expect(a).not.toHaveProperty('energy');
  });

  it('never assigns one agent to two tasks', () => {
    const world = createWorld({ seed: 21 });
    for (let i = 0; i < 3000; i++) {
      stepMinute(world);
      const active = world.tasks.filter((t) => t.status === 'in_progress').map((t) => t.assigneeId);
      expect(new Set(active).size).toBe(active.length);
    }
  });

  it('trims the log', () => {
    const world = createWorld({ seed: 2 });
    run(world, MINUTES_PER_DAY * 10);
    expect(world.log.length).toBeLessThanOrEqual(200);
  });
});

describe('commands', () => {
  it('creates a user task and routes it to a role', () => {
    const world = createWorld({ seed: 1 });
    const task = createTask(world, { title: 'Написать тесты для API' });
    expect(task.role).toBe('qa');
    expect(world.log.at(-1)?.kind).toBe('task_created');
  });

  it('rejects empty titles', () => {
    expect(() => createTask(createWorld(), { title: '   ' })).toThrow();
  });

  it('guesses roles', () => {
    expect(guessRole('Нарисовать макет главной')).toBe('designer');
    expect(guessRole('Plan the roadmap')).toBe('pm');
    expect(guessRole('Fix login redirect')).toBe('developer');
  });
});

describe('Simulator', () => {
  it('honours speed and pause', () => {
    const sim = new Simulator(createWorld());
    const t0 = sim.world.clock.minutes;
    sim.advance(1000);
    expect(sim.world.clock.minutes - t0).toBe(10);
    sim.world.clock.speed = 4;
    sim.advance(1000);
    expect(sim.world.clock.minutes - t0).toBe(50);
    sim.world.clock.paused = true;
    sim.advance(1000);
    expect(sim.world.clock.minutes - t0).toBe(50);
  });
});

describe('calendar', () => {
  it('formats dates', () => {
    expect(toGameDate(START_MINUTE)).toMatchObject({ year: 1, month: 1, week: 1, day: 1, hour: 9 });
    expect(toGameDate(MINUTES_PER_DAY * 7 * 4 * 12)).toMatchObject({ year: 2, month: 1 });
  });

  it('has a growing xp curve', () => {
    expect(xpForLevel(2)).toBeGreaterThan(xpForLevel(1));
  });
});

describe('office management', () => {
  it('hires an agent with the profile the person chose, for free', () => {
    const world = createWorld({ seed: 4 });
    expect(world).not.toHaveProperty('candidates');
    const agent = hire(world, {
      role: 'designer',
      name: '  Ada  ',
      model: 'claude-sonnet-5-5',
      effort: 'low',
      notes: ' Pixel art only. ',
    });
    expect(agent).toMatchObject({ name: 'Ada', role: 'designer', level: 1, deskIndex: 6 });
    expect(agent.profile).toEqual({ model: 'claude-sonnet-5-5', effort: 'low', notes: 'Pixel art only.' });
    expect(world.company).not.toHaveProperty('funds');
    expect(world.log.at(-1)?.kind).toBe('hired');
    expect(world.stats.hired).toBe(1);
    // No name: a free one from the list, never one already in the office.
    const named = hire(world, { role: 'qa' });
    expect(named.name.length).toBeGreaterThan(0);
    expect(world.agents.filter((a) => a.name === named.name)).toHaveLength(1);
    expect(named.profile).toEqual({ model: null, effort: null, notes: '' });
  });

  it('refuses an unknown role or effort and trims long notes', () => {
    const world = createWorld({ seed: 4 });
    expect(() => hire(world, { role: 'cto' as never })).toThrowError(/no_role/);
    expect(() => hire(world, { role: 'qa', effort: 'huge' as never })).toThrowError(/bad_effort/);
    expect(world.agents).toHaveLength(6);
    const agent = hire(world, { role: 'qa', notes: 'x'.repeat(5000) });
    expect(agent.profile.notes).toHaveLength(2000);
  });

  it('changes a profile field by field, null returning to the office setting', () => {
    const world = createWorld({ seed: 4 });
    const agent = world.agents[0]!;
    expect(agent.profile).toEqual({ model: null, effort: null, notes: '' });
    setProfile(world, agent.id, { model: 'claude-opus-5-5', effort: 'high' });
    setProfile(world, agent.id, { notes: 'Write tests first.' });
    expect(agent.profile).toEqual({ model: 'claude-opus-5-5', effort: 'high', notes: 'Write tests first.' });
    setProfile(world, agent.id, { model: null });
    expect(agent.profile).toEqual({ model: null, effort: 'high', notes: 'Write tests first.' });
    expect(() => setProfile(world, 'nobody', {})).toThrow(CommandError);
  });

  it('teaches an agent notes they read before every run, and forgets one on request', () => {
    const world = createWorld({ seed: 4 });
    const agent = world.agents[0]!;
    expect(agent.knowledge).toEqual([]);
    const res = { events: [], effects: [] } as ReturnType<typeof stepMinute>;
    const note = train(world, agent.id, { title: '  Our   stack ', text: ' React, Fastify, pnpm. ' }, res);
    expect(note).toMatchObject({ title: 'Our stack', text: 'React, Fastify, pnpm.' });
    expect(agent.knowledge).toEqual([note]);
    expect(res.events.map((e) => [e.kind, e.params?.title])).toEqual([['knowledge_added', 'Our stack']]);
    // Knowledge is not a skill purchase: the numbers grow only with experience.
    expect(agent.skills).toEqual(createWorld({ seed: 4 }).agents[0]!.skills);
    expect(() => train(world, agent.id, { title: ' ', text: 'x' })).toThrowError(/empty_title/);
    expect(() => train(world, agent.id, { title: 'x', text: ' ' })).toThrowError(/empty_text/);
    expect(() => train(world, 'nobody', { title: 'x', text: 'y' })).toThrowError(/no_agent/);
    expect(train(world, agent.id, { title: 'Long', text: 'x'.repeat(5000) }).text).toHaveLength(2000);
    while (agent.knowledge.length < BALANCE.maxKnowledgeNotes)
      train(world, agent.id, { title: 't', text: 'x' });
    expect(() => train(world, agent.id, { title: 'one more', text: 'x' })).toThrowError(/knowledge_full/);
    forget(world, agent.id, note.id);
    expect(agent.knowledge.some((n) => n.id === note.id)).toBe(false);
    expect(() => forget(world, agent.id, note.id)).toThrowError(/no_note/);
  });

  it('switches the tools the agents may use, never touching other worlds', () => {
    const world = createWorld({ seed: 4 });
    const other = createWorld({ seed: 5 });
    expect(world.settings.agents.tools).toEqual({ webSearch: true, webFetch: true });
    research(world, 'webSearch', false);
    expect(world.settings.agents.tools).toEqual({ webSearch: false, webFetch: true });
    expect(other.settings.agents.tools).toEqual({ webSearch: true, webFetch: true });
    expect(DEFAULT_AGENT_SETTINGS.tools).toEqual({ webSearch: true, webFetch: true });
    expect(() => research(world, 'teleport' as never, true)).toThrowError(/no_tool/);
  });

  it('grows the office to seat new people and caps the team', () => {
    const world = createWorld({ seed: 4 });
    for (let i = 0; i < 3; i++) hire(world, { role: 'developer' });
    expect(world.agents).toHaveLength(9);
    expect(world.company.officeLevel).toBe(1);
    const res = { events: [], effects: [] } as ReturnType<typeof stepMinute>;
    hire(world, { role: 'developer' }, res);
    expect(world.company.officeLevel).toBe(2);
    expect(res.events.map((e) => e.kind)).toEqual(['hired', 'office_upgraded']);
    expect(res.effects).toContainEqual({ kind: 'office_upgrade', level: 2 });
    while (world.agents.length < BALANCE.maxAgents) hire(world, { role: 'qa' });
    expect(world.company.officeLevel).toBe(3);
    expect(new Set(world.agents.map((a) => a.name)).size).toBe(world.agents.length);
    expect(() => hire(world, { role: 'qa' })).toThrowError(/team_full/);
    // More people than desks: the scene seats them by wrapping desk indexes.
    expect(world.agents.at(-1)!.deskIndex).toBeGreaterThanOrEqual(officeLevel(3).desks);
  });

  it('fires an agent and returns their task to the backlog', () => {
    const world = createWorld({ seed: 4 });
    stepMinute(world);
    const pm = world.agents.find((a) => a.role === 'pm')!;
    const task = world.tasks.find((t) => t.assigneeId === pm.id)!;
    fire(world, pm.id);
    expect(world.agents.some((a) => a.id === pm.id)).toBe(false);
    expect(task.status).toBe('backlog');
    expect(task.assigneeId).toBeNull();
  });

  it('grows the office by itself as tasks get done, never for money', () => {
    const world = createWorld({ seed: 4 });
    world.stats.tasksDone = officeLevel(2).tasksDone - 1;
    expect(stepMinute(world).events.map((e) => e.kind)).not.toContain('office_upgraded');
    world.stats.tasksDone = officeLevel(3).tasksDone;
    const res = stepMinute(world);
    expect(world.company.officeLevel).toBe(3);
    expect(res.events.filter((e) => e.kind === 'office_upgraded').map((e) => e.params?.level)).toEqual([
      2, 3,
    ]);
    expect(officeLevel(3).desks).toBe(15);
    expect(world.company).not.toHaveProperty('funds');
    expect(world.company).not.toHaveProperty('research');
    expect(world.company).not.toHaveProperty('reputation');
  });

  it('scores a release from what the project produced, the same every time', () => {
    const clean = createWorld({ seed: 4 });
    clean.project.points = { design: 40, tech: 50, bugs: 0 };
    const buggy = createWorld({ seed: 9 });
    buggy.project.points = { design: 40, tech: 50, bugs: 30 };
    expect(reviewScores(clean)).toEqual(reviewScores(clean));
    expect(reviewScores(clean)[0]).toBeGreaterThan(reviewScores(buggy)[0]!);
    expect(reviewScores(clean)[3]).toBeGreaterThan(reviewScores(buggy)[3]!);
  });

  it('keeps weekly statistics, with no salaries and no office events', () => {
    const world = createWorld({ seed: 2 });
    const events = run(world, MINUTES_PER_WEEK * 2 + 10);
    expect(events.map((e) => e.kind)).not.toContain('payday');
    expect(events.map((e) => e.kind)).not.toContain('random_event');
    expect(world).not.toHaveProperty('modifiers');
    expect(world.stats.weekly.length).toBe(2);
    expect(world.stats.weekly[1]!.tasksDone).toBeGreaterThanOrEqual(world.stats.weekly[0]!.tasksDone);
    expect(world.log.map((e) => e.kind)).not.toContain('candidates_refreshed');
    expect(world.stats.tasksDone).toBeGreaterThan(0);
  });

  it('migrates old saves', () => {
    const world = createWorld({ seed: 2 });
    const old = JSON.parse(JSON.stringify(world)) as Partial<World>;
    old.version = 1;
    delete old.stats;
    const migrated = migrateWorld(old as World);
    expect(migrated).not.toHaveProperty('candidates');
    expect(migrated.agents.every((a) => a.profile.notes === '')).toBe(true);
    expect(migrated).not.toHaveProperty('modifiers');
    expect(migrated.stats.tasksDone).toBe(0);
  });
});

describe('company', () => {
  it('renames the company with a trimmed, bounded name', async () => {
    const { renameCompany, CommandError } = await import('../src/sim/commands');
    const world = createWorld({ seed: 2 });
    expect(renameCompany(world, '  Tiny   Studio  ')).toBe('Tiny Studio');
    expect(world.company.name).toBe('Tiny Studio');
    expect(renameCompany(world, 'x'.repeat(80))).toHaveLength(40);
    expect(() => renameCompany(world, '   ')).toThrow(CommandError);
  });
});
