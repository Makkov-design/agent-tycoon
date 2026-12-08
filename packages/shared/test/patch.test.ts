import { describe, expect, it } from 'vitest';
import { Rng, Simulator, applyPatch, createTask, createWorld, deepEqual, diff, hire } from '../src';
import type { Patch, World } from '../src';

/** JSON round trip, as the wire does it: `undefined` disappears, objects lose identity. */
const wire = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

describe('diff / applyPatch', () => {
  it('reports nothing for equal values', () => {
    expect(diff({ a: 1, b: [1, { c: 2 }] }, { a: 1, b: [1, { c: 2 }] })).toEqual([]);
    expect(diff(NaN, NaN)).toEqual([]);
  });

  it('sets, deletes and splices', () => {
    const prev = { a: 1, b: { c: 2, d: 3 }, list: [1, 2, 3] };
    const next = { a: 1, b: { c: 20 }, e: 'new', list: [1, 2, 3, 4] };
    const patch = diff(prev, next);
    expect(patch).toEqual<Patch>([
      { op: 'del', path: ['b', 'd'] },
      { op: 'set', path: ['b', 'c'], value: 20 },
      { op: 'set', path: ['e'], value: 'new' },
      { op: 'splice', path: ['list'], start: 3, remove: 0, items: [4] },
    ]);
    expect(applyPatch(prev, wire(patch))).toEqual(next);
  });

  it('aligns arrays of ids: a trimmed log is one splice, not a rewrite', () => {
    const prev = [
      { id: 1, text: 'a' },
      { id: 2, text: 'b' },
      { id: 3, text: 'c' },
    ];
    const next = [
      { id: 2, text: 'b' },
      { id: 3, text: 'c!' },
      { id: 4, text: 'd' },
    ];
    const patch = diff(prev, next);
    expect(patch).toEqual<Patch>([
      { op: 'splice', path: [], start: 0, remove: 1, items: [] },
      { op: 'set', path: [1, 'text'], value: 'c!' },
      { op: 'splice', path: [], start: 2, remove: 0, items: [{ id: 4, text: 'd' }] },
    ]);
    expect(applyPatch(prev, wire(patch))).toEqual(next);
  });

  it('handles an insertion in the middle of an id array', () => {
    const prev = [{ id: 'a' }, { id: 'c' }];
    const next = [{ id: 'a' }, { id: 'b' }, { id: 'c', x: 1 }];
    const patch = diff(prev, next);
    expect(applyPatch(prev, wire(patch))).toEqual(next);
  });

  it('replaces a value whose type changed', () => {
    expect(applyPatch({ a: [1] }, wire(diff({ a: [1] }, { a: null })))).toEqual({ a: null });
    expect(applyPatch({ a: 1 }, wire(diff({ a: 1 }, { a: { b: 1 } })))).toEqual({ a: { b: 1 } });
    expect(applyPatch(1, wire(diff(1, [1, 2])))).toEqual([1, 2]);
  });

  it('does not mutate the base and keeps untouched subtrees by reference', () => {
    const base = { agents: [{ id: 'a', mood: 1 }], company: { name: 'X' }, clock: { minutes: 1 } };
    const next = { ...base, clock: { minutes: 2 } };
    const patch = wire(diff(base, next));
    const out = applyPatch(base, patch);
    expect(out).toEqual(next);
    expect(out).not.toBe(base);
    expect(base.clock.minutes).toBe(1);
    expect(out.agents).toBe(base.agents);
    expect(out.company).toBe(base.company);
  });

  it('reconstructs a simulated world tick by tick', () => {
    const sim = new Simulator(createWorld({ seed: 11 }));
    let mirror: World = wire(sim.world);
    let sent = 0;
    const full = JSON.stringify(sim.world).length;
    for (let i = 0; i < 400; i++) {
      // Commands in between make the arrays shift as they do in a real office.
      if (i === 50) createTask(sim.world, { title: 'Ship it', description: '' });
      if (i === 120) hire(sim.world, { role: 'developer', name: 'Grace' });
      sim.advance(250 * 4);
      const patch = wire(diff(mirror, sim.world));
      sent += JSON.stringify(patch).length;
      mirror = applyPatch(mirror, patch);
      expect(deepEqual(mirror, wire(sim.world))).toBe(true);
    }
    expect(mirror).toEqual(wire(sim.world));
    // Ticks are a small fraction of the world; the log and the agent log churn the most.
    expect(sent / 400).toBeLessThan(full / 4);
  });

  it('survives random edits of nested data', () => {
    const rng = new Rng(3);
    let value: Record<string, unknown> = { list: [] as unknown[], map: {} as Record<string, unknown> };
    let mirror = wire(value);
    for (let round = 0; round < 200; round++) {
      value = JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
      const list = value.list as unknown[];
      const map = value.map as Record<string, unknown>;
      switch (rng.int(0, 5)) {
        case 0:
          list.push({ id: rng.int(0, 1e6), n: rng.int(0, 9) });
          break;
        case 1:
          if (list.length) list.splice(rng.int(0, list.length - 1), 1);
          break;
        case 2:
          if (list.length) (list[rng.int(0, list.length - 1)] as { n: number }).n = rng.int(0, 9);
          break;
        case 3:
          map[`k${rng.int(0, 5)}`] = rng.chance(0.5) ? rng.int(0, 9) : [rng.int(0, 9)];
          break;
        case 4:
          delete map[`k${rng.int(0, 5)}`];
          break;
        case 5:
          value.flag = rng.chance(0.5);
          break;
      }
      mirror = applyPatch(mirror, wire(diff(mirror, value)));
      expect(mirror).toEqual(wire(value));
    }
  });
});
