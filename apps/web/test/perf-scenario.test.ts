import { describe, expect, it } from 'vitest';
import { TICK_MS } from '@agent-tycoon/shared';
import { makePerfWorld, stepPerfWorld } from '../src/perf/scenario';

describe('perf scenario', () => {
  it('keeps everything but the clock in the quiet phase', () => {
    const world = makePerfWorld(30);
    const next = stepPerfWorld(world, 'idle', 1).world;
    expect(next.agents).toBe(world.agents);
    expect(next.tasks).toBe(world.tasks);
    expect(next.clock.minutes).toBeGreaterThan(world.clock.minutes);
  });

  it('moves one task a point every tick while work goes on, and nothing else', () => {
    let world = stepPerfWorld(makePerfWorld(30), 'idle', 0).world;
    const seen: number[] = [];
    for (let tick = 1; tick <= 5; tick++) {
      const prev = world;
      world = stepPerfWorld(world, 'working', (tick * TICK_MS) / 1000).world;
      expect(world.agents).toBe(prev.agents);
      expect(world.tasks).not.toBe(prev.tasks);
      expect(world.tasks.slice(1)).toEqual(prev.tasks.slice(1));
      expect(world.tasks[0]).toMatchObject({ status: 'in_progress', assigneeId: world.agents[0]!.id });
      seen.push(world.tasks[0]!.progress);
    }
    expect(seen).toEqual([1, 2, 3, 4, 5]);
  });
});
