/**
 * A scripted office for the performance budget: a studio-sized room with many
 * agents, driven through an "idle" phase (everyone at their desk, only the clock
 * moves), a "working" phase (the same, with one task's progress going up every tick,
 * as in most ticks of a real session, so the task panels re-render) and a "busy"
 * phase (half the office walking, points and confetti flying). It is
 * deterministic, so two runs measure the same frames.
 */
import { Rng, TICK_MS, createWorld, makeAgent, ROLES } from '@agent-tycoon/shared';
import type { Agent, AgentActivity, Effect, World } from '@agent-tycoon/shared';

export type PerfPhase = 'idle' | 'working' | 'busy';

const NAMES = [
  'Ada',
  'Linus',
  'Grace',
  'Alan',
  'Barbara',
  'Dennis',
  'Margaret',
  'Ken',
  'Radia',
  'Bjarne',
  'Frances',
  'Guido',
  'Hedy',
  'James',
  'Katherine',
  'Tim',
  'Mary',
  'Vint',
  'Sophie',
  'Brendan',
  'Yukihiro',
  'Anders',
  'Jade',
  'Rasmus',
];

/** An office of `level` (the studio by default) with `count` agents, all working at their desks. */
export function makePerfWorld(count = 20, seed = 42, level = 3): World {
  const world = createWorld({ seed });
  const rng = new Rng(seed);
  world.company.officeLevel = level;
  world.agents = [];
  for (let i = 0; i < count; i++) {
    const agent = makeAgent(world, rng, NAMES[i % NAMES.length] ?? `Agent ${i}`, ROLES[i % ROLES.length]!);
    agent.deskIndex = i;
    agent.activity = 'working';
    agent.taskId = 't1';
    world.agents.push(agent);
  }
  return world;
}

/**
 * The office `seconds` into a phase. Returns a fresh world object (as a tick from the
 * server would) with the agents' activities set for that moment, and the effects to play.
 */
export function stepPerfWorld(
  world: World,
  phase: PerfPhase,
  seconds: number,
): { world: World; effects: Effect[] } {
  const effects: Effect[] = [];
  const agents = world.agents.map((agent, i): Agent => {
    if (phase !== 'busy') return agent.activity === 'working' ? agent : { ...agent, activity: 'working' };
    // Busy: every other agent cycles coffee → meeting → desk every few seconds; the rest keep typing.
    const activity: AgentActivity =
      i % 2 === 0
        ? (['coffee', 'meeting', 'working'] as const)[Math.floor(seconds / 3 + i / 2) % 3]!
        : 'working';
    return activity === agent.activity ? agent : { ...agent, activity };
  });
  if (phase === 'busy') {
    const tick = Math.floor(seconds * 2);
    const agent = agents[tick % agents.length];
    if (agent) effects.push({ kind: 'points', agentId: agent.id, points: { tech: 1, design: 1 } });
    if (tick === 2) effects.push({ kind: 'release', projectId: world.project.id });
  }
  // Working: the first task is in progress with the first agent, and its progress goes up
  // a point every tick (wrapping at 100); only that task is a new object, as in a patch.
  let tasks = world.tasks;
  const first = tasks[0];
  const lead = agents[0];
  if (phase === 'working' && first && lead) {
    const progress = Math.floor(seconds * (1000 / TICK_MS) + 1e-6) % 100;
    if (progress !== first.progress || first.status !== 'in_progress') {
      tasks = [{ ...first, status: 'in_progress', assigneeId: lead.id, progress }, ...tasks.slice(1)];
    }
  }
  // Night falls through the phase so the lamps and tint get exercised too. Agents nobody moved
  // keep their array, as a tick's patch keeps the parts it did not touch.
  const minutes = world.clock.minutes + 10;
  const moved = agents.some((agent, i) => agent !== world.agents[i]);
  return {
    world: { ...world, agents: moved ? agents : world.agents, tasks, clock: { ...world.clock, minutes } },
    effects,
  };
}
