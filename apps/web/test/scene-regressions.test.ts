import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CanvasTextMetrics, Rectangle } from 'pixi.js';
import type { Container, FederatedPointerEvent } from 'pixi.js';
import { createWorld } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import { OfficeScene } from '../src/scene/OfficeScene';
import { Effects, MAX_FLOATERS, MAX_PARTICLES } from '../src/scene/effects';
import { findPath, isBlocked, makePlan } from '../src/scene/iso';
import type { OfficePlan } from '../src/scene/iso';
import type { GridPoint } from '../src/scene/iso';
import { centreOn, clampPan } from '../src/scene/view';
import { quality } from '../src/scene/quality';
import { makePerfWorld } from '../src/perf/scenario';
import { prepaint } from '../src/scene/prepaint';

/** The private parts of the scene these tests drive directly (there is no WebGL in jsdom). */
interface Internals {
  camera: Container;
  objects: Container;
  overlay: Container;
  /** The view out of the windows and the sun on the floor stay; they are redrawn in place. */
  outside: Container;
  lighting: { sunlight: Container };
  dayMinutes: number;
  daylight: { lamps: number };
  effects: Effects;
  actors: Map<
    string,
    {
      char: Container & { anim: string };
      bubble: Container & {
        lift: number;
        size: { w: number; h: number };
        say(text: string, seconds?: number): void;
      };
      pos: GridPoint;
      path: GridPoint[];
      cheerUntil: number;
      leaving: boolean;
      enterAt: number;
      wander: { kind: string; spot: GridPoint } | null;
      idleFor: number;
      bubbleY: number;
    }
  >;
  /** The founder's figure (milestone 27), not one of `actors`. */
  founder: { char: Container; pos: GridPoint; enterAt: number } | null;
  plan: OfficePlan;
  fade: { visible: boolean; alpha: number };
  host: HTMLElement | null;
  time: number;
  cam: { targetZoom: number; userZoom: number };
  buildOffice(): void;
  update(dt: number): void;
  onWheel(e: Partial<WheelEvent>): void;
  onPointerDown(e: FederatedPointerEvent): void;
  onPointerMove(e: FederatedPointerEvent): void;
  onPixelRatioChange(): void;
  frame(ticker: { deltaMS: number }): void;
  wake(seconds?: number): void;
  clock: { activeUntil: number };
  stats: { frames: number; ticks: number; builtAt: number };
  ready: boolean;
}

const SCREEN = { width: 800, height: 600 };

/** jsdom has no canvas to measure text with; every label measures `width` × `height` here. */
function measureAs(width: number, height: number) {
  return (text: string | number) =>
    ({
      text: String(text),
      width,
      height,
      lines: [String(text)],
      lineWidths: [width],
      lineHeight: height,
      maxLineWidth: width,
      fontProperties: { ascent: 8, descent: 2, fontSize: 10 },
    }) as unknown as CanvasTextMetrics;
}

beforeAll(() => {
  vi.spyOn(CanvasTextMetrics, 'measureText').mockImplementation(measureAs(10, 10));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A scene with a stand-in renderer, its room built as `init` would. */
function makeScene(world: World = createWorld({ seed: 7 })) {
  const scene = new OfficeScene({ onSelect: () => {}, translateLine: () => '' });
  const s = scene as unknown as Internals;
  const renderer = {
    background: {},
    resolution: 1,
    screen: new Rectangle(0, 0, SCREEN.width, SCREEN.height),
    resize: vi.fn(),
    render: vi.fn(),
  };
  Object.assign(scene.app, { renderer });
  s.host = document.createElement('div');
  s.buildOffice();
  scene.setWorld(world);
  return { scene, s, world, renderer };
}

/** What the camera keeps across a rebuild: the layers that are redrawn in place. */
function kept(s: Internals): Container[] {
  return [s.objects, s.overlay, s.outside, s.lighting.sunlight];
}

function run(s: Internals, seconds: number): void {
  for (let t = 0; t < seconds; t += 1 / 60) s.update(1 / 60);
}

const key = (p: GridPoint) => `${p.x},${p.y}`;

describe('scene pathing', () => {
  it('walkers never route through other people’s seats', () => {
    const offenders: string[] = [];
    for (const level of [1, 2, 3]) {
      const plan = makePlan(level);
      const seats = new Set(plan.desks.map((d) => key(d.seat)));
      for (const d of plan.desks) {
        for (const goal of [...plan.coffeeSpots, ...plan.boardSpots, ...plan.loungeSpots]) {
          const path = findPath(plan, d.seat, goal);
          expect(path.at(-1)).toEqual(goal);
          const through = path.slice(0, -1).filter((p) => seats.has(key(p)));
          if (through.length) offenders.push(`L${level} ${key(d.seat)}->${key(goal)}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('still reaches every seat and never crosses furniture', () => {
    for (const level of [1, 2, 3]) {
      const plan = makePlan(level);
      const goals = [
        ...plan.coffeeSpots,
        ...plan.boardSpots,
        ...plan.loungeSpots,
        ...plan.desks.map((x) => x.seat),
      ];
      for (const d of plan.desks) {
        for (const goal of goals) {
          const path = findPath(plan, d.seat, goal);
          expect(path.filter((p) => isBlocked(plan, p.x, p.y))).toEqual([]);
          // A real route, not the "unreachable: jump there" fallback.
          if (key(d.seat) !== key(goal)) {
            const last = path.at(-2) ?? d.seat;
            expect(Math.abs(last.x - goal.x) + Math.abs(last.y - goal.y)).toBe(1);
          }
        }
      }
    }
  });
});

describe('scene lifecycle', () => {
  it('keeps people where they are, and what they do, when a desk row is added', () => {
    const { scene, s, world } = makeScene();
    const agent = world.agents[0]!;
    agent.activity = 'coffee';
    agent.taskId = null;
    run(s, 1);
    const actor = s.actors.get(agent.id)!;
    const char = actor.char;
    const pos = { ...actor.pos };
    const desks = s.plan.desks.length;
    const oldRoom = s.camera.children.filter((c) => !kept(s).includes(c));
    const founder = s.founder!.char;
    const chars = new Set<Container>([...[...s.actors.values()].map((a) => a.char), founder]);
    const oldFurniture = s.objects.children.filter((c) => !chars.has(c));

    // The team outgrows the garage's desks: a row is added, the room is rebuilt in place.
    const next = structuredClone(world);
    next.agents.push({ ...structuredClone(agent), id: 'late', name: 'Late', deskIndex: desks + 1 });
    scene.setWorld(next);

    expect(s.plan.desks.length).toBeGreaterThan(desks);
    const after = s.actors.get(agent.id)!;
    expect(after.char).toBe(char);
    expect(after.pos).toEqual(pos);
    expect(after.char.destroyed).toBe(false);
    expect(s.objects.children).toContain(char);
    // The founder stays too.
    expect(s.founder!.char).toBe(founder);
    expect(s.objects.children).toContain(founder);
    // The old room is freed, not just detached.
    expect(oldRoom.length).toBeGreaterThan(0);
    expect(oldRoom.every((c) => c.destroyed)).toBe(true);
    expect(oldFurniture.length).toBeGreaterThan(0);
    expect(oldFurniture.every((c) => c.destroyed)).toBe(true);
  });

  it('replaces the cast at once when another world arrives (a new game)', () => {
    const { scene, s } = makeScene();
    run(s, 1);
    const old = [...s.actors.values()].map((a) => a.char);
    expect(old.length).toBeGreaterThan(0);

    // A new game reuses the same ids from the start: nothing walks in or out, the fade stays down.
    const fresh = createWorld({ seed: 11 });
    fresh.company.officeLevel = 2;
    scene.setWorld(fresh);
    run(s, 1 / 60);

    expect(old.every((c) => c.destroyed)).toBe(true);
    expect(s.fade.visible).toBe(false);
    expect(s.actors.size).toBe(fresh.agents.length);
    for (const [, actor] of s.actors) {
      expect(actor.enterAt).toBe(0);
      expect(actor.leaving).toBe(false);
      expect(actor.char.visible).toBe(true);
      expect(actor.pos).not.toEqual(s.plan.door.tile);
    }
    expect(s.plan.style).toBe('office');
  });

  describe('a room rebuilt in place, painted by the worker', () => {
    /** The worker stands in: every room is on its way until the test lets it arrive. */
    const spies: { mockRestore(): void }[] = [];
    function worker(s: Internals) {
      s.ready = true;
      const arrivals: (() => void)[] = [];
      spies.push(vi.spyOn(prepaint, 'request').mockReturnValue(true));
      spies.push(
        vi
          .spyOn(prepaint, 'settle')
          .mockImplementation(() => new Promise<void>((resolve) => arrivals.push(resolve))),
      );
      return async (i: number) => {
        arrivals[i]!();
        await Promise.resolve();
      };
    }
    afterEach(() => {
      for (const spy of spies.splice(0)) spy.mockRestore();
    });

    it('shows nothing of the old world while the new office is painted, the cast getting ready', async () => {
      const { scene, s } = makeScene();
      run(s, 1);
      const arrive = worker(s);
      const fresh = createWorld({ seed: 11 });
      fresh.company.officeLevel = 3;
      scene.setWorld(fresh);
      expect(s.plan.style).toBe('studio');
      expect(scene.roomPending).toBe(true);
      expect(s.camera.visible).toBe(false);
      run(s, 1 / 60);
      expect(s.actors.size).toBe(fresh.agents.length);

      // Another world before the first room arrived: only the newest room is built.
      const other = createWorld({ seed: 12 });
      other.company.officeLevel = 2;
      scene.setWorld(other);
      s.stats.builtAt = 0;
      await arrive(0);
      expect(scene.roomPending).toBe(true);
      expect(s.stats.builtAt).toBe(0);
      await arrive(1);
      expect(scene.roomPending).toBe(false);
      expect(s.camera.visible).toBe(true);
      expect(s.plan.style).toBe('office');
      expect(s.stats.builtAt).toBeGreaterThan(0);
      run(s, 1 / 60);
      for (const [, actor] of s.actors) expect(s.objects.children).toContain(actor.char);
    });

    it('lets a growing team carry on in the old room while the bigger one is painted', async () => {
      const { scene, s, world } = makeScene();
      run(s, 1);
      const arrive = worker(s);
      const desks = s.plan.desks.length;
      const agent = world.agents[0]!;
      const char = s.actors.get(agent.id)!.char;
      const next = structuredClone(world);
      next.agents.push({ ...structuredClone(agent), id: 'late', name: 'Late', deskIndex: desks + 1 });
      scene.setWorld(next);
      expect(scene.roomPending).toBe(true);
      expect(s.plan.desks.length).toBeGreaterThan(desks);
      expect(s.camera.visible).toBe(true);
      run(s, 1 / 60);
      await arrive(0);
      expect(scene.roomPending).toBe(false);
      expect(s.actors.get(agent.id)!.char).toBe(char);
      expect(s.objects.children).toContain(char);
    });

    it('hides the old room when another world comes while a grown room is still being painted', async () => {
      const { scene, s, world } = makeScene();
      run(s, 1);
      const arrive = worker(s);
      const desks = s.plan.desks.length;
      const agent = world.agents[0]!;
      const grown = structuredClone(world);
      grown.agents.push({ ...structuredClone(agent), id: 'late', name: 'Late', deskIndex: desks + 1 });
      scene.setWorld(grown);
      expect(s.camera.visible).toBe(true);
      // Another workspace with an office of the same size: the plan stands, the room is not its own yet.
      const other = structuredClone(grown);
      other.workspaceId = 'elsewhere';
      scene.setWorld(other);
      expect(scene.roomPending).toBe(true);
      expect(s.camera.visible).toBe(false);
      await arrive(0);
      expect(scene.roomPending).toBe(false);
      expect(s.camera.visible).toBe(true);
    });
  });

  it('moves the whole team into a new office through its door', () => {
    const { scene, s, world } = makeScene();
    run(s, 1);
    const actor = s.actors.get(world.agents[0]!.id)!;
    const char = actor.char;
    const oldRoom = s.camera.children.filter((c) => !kept(s).includes(c));

    const next = structuredClone(world);
    next.company.officeLevel = 2;
    scene.setWorld(next);
    scene.play([{ kind: 'office_upgrade', level: 2 }]);
    for (const a of s.actors.values()) expect(a.cheerUntil).toBeGreaterThan(s.time);

    // Lights out first: the old room is still there while the screen fades.
    run(s, 0.1);
    expect(s.fade.visible).toBe(true);
    expect(s.plan.style).toBe('garage');
    expect(oldRoom.every((c) => !c.destroyed)).toBe(true);
    // In the dark the office is rebuilt and everyone waits outside the door.
    run(s, 0.6);
    expect(s.plan.style).toBe('office');
    expect(oldRoom.every((c) => c.destroyed)).toBe(true);
    const door = s.plan.door.tile;
    for (const a of s.actors.values()) expect(a.pos).toEqual(door);
    expect([...s.actors.values()].some((a) => !a.char.visible)).toBe(true);
    // Then they come in one after another, the same characters, and go to their desks.
    run(s, 8);
    expect(s.actors.get(world.agents[0]!.id)!.char).toBe(char);
    expect(s.fade.visible).toBe(false);
    for (const a of s.actors.values()) {
      expect(a.char.visible).toBe(true);
      expect(a.pos).not.toEqual(door);
    }
  });

  it('moves the team into a smaller office when the level goes down', () => {
    // A studio with people at desks, in the coffee queue and wandering, far from the
    // garage's few tiles; then the level drops (the first move onto a repository can do that).
    const world = makePerfWorld(12, 7, 3);
    world.agents.forEach((agent, i) => {
      if (i % 3 === 1) agent.activity = 'coffee';
    });
    const { scene, s } = makeScene(world);
    run(s, 4);
    expect(s.plan.style).toBe('studio');
    expect([...s.actors.values()].some((a) => a.pos.x >= 10 || a.pos.y >= 10)).toBe(true);

    const next = structuredClone(world);
    next.company.officeLevel = 1;
    next.agents.forEach((agent) => (agent.activity = 'working'));
    scene.setWorld(next);
    run(s, 1);
    expect(s.plan.style).toBe('garage');
    expect(s.plan.desks.length).toBeGreaterThanOrEqual(next.agents.length);
    run(s, 15);
    expect(s.fade.visible).toBe(false);
    // Everyone ends at their own desk in the new room, inside its walls.
    for (const agent of next.agents) {
      const actor = s.actors.get(agent.id)!;
      expect(actor.pos).toEqual(s.plan.desks[agent.deskIndex]!.seat);
      expect(actor.path).toEqual([]);
    }
    // Walkers that stood on tiles the garage does not have took a real path to it.
    for (const actor of s.actors.values()) {
      expect(actor.pos.x).toBeLessThan(s.plan.width);
      expect(actor.pos.y).toBeLessThan(s.plan.height);
    }
  });

  it('walks a leaving character out through the door, then destroys it with its children', () => {
    const { scene, s, world } = makeScene();
    run(s, 0.1);
    const gone = world.agents[1]!;
    const actor = s.actors.get(gone.id)!;
    const parts = [...actor.char.children, ...actor.bubble.children];
    expect(parts.length).toBeGreaterThan(0);
    scene.setWorld({ ...world, agents: world.agents.filter((a) => a.id !== gone.id) });
    run(s, 0.1);
    // On the way out: still on stage, heading for the door.
    expect(actor.leaving).toBe(true);
    expect(actor.char.destroyed).toBe(false);
    expect(actor.path.at(-1) ?? actor.pos).toEqual(s.plan.door.tile);
    run(s, 10);
    expect(s.actors.has(gone.id)).toBe(false);
    expect(actor.char.destroyed).toBe(true);
    expect(parts.every((c) => c.destroyed)).toBe(true);
  });

  it('naps at the desk late at night, and finds something to do by day', () => {
    const idleWorld = (minutes: number) => {
      const world = createWorld({ seed: 7 });
      for (const a of world.agents) {
        a.activity = 'idle';
        a.taskId = null;
      }
      world.clock.minutes = minutes;
      return world;
    };
    // The light, and so the naps, follow the time of day on the computer (decision 44).
    const night = idleWorld(0);
    const day = idleWorld(0);
    const { scene: late, s } = makeScene(night);
    const { scene: noon, s: byDay } = makeScene(day);
    late.setDaytime(23 * 60);
    noon.setDaytime(12 * 60);
    run(s, 0.05);
    run(byDay, 0.05);
    for (const a of s.actors.values()) a.idleFor = 100;
    for (const a of byDay.actors.values()) a.idleFor = 100;
    run(s, 0.1);
    run(byDay, 0.1);
    const tired = s.actors.get(night.agents[0]!.id)!;
    const rested = byDay.actors.get(day.agents[0]!.id)!;
    expect(tired.wander?.kind).toBe('nap');
    expect(tired.wander?.spot).toEqual(s.plan.desks[night.agents[0]!.deskIndex]!.seat);
    expect(rested.wander).not.toBeNull();
    expect(rested.wander?.kind).not.toBe('nap');
    // The "z"s over a sleeper come and go (one every 1.6 s, each living 1.4 s); they are
    // ambient, so at no point do they keep the office at full rate.
    let zs = 0;
    let keptAwake = false;
    for (let t = 0; t < 3; t += 1 / 60) {
      s.update(1 / 60);
      zs = Math.max(zs, s.effects.counts.floaters);
      keptAwake ||= s.effects.alive;
    }
    expect(tired.char.anim).toBe('nap');
    expect(zs).toBeGreaterThan(0);
    expect(keptAwake).toBe(false);
  });

  it('lifts a speech bubble off the one in front of it', () => {
    const world = createWorld({ seed: 7 });
    const [a, b] = world.agents as [(typeof world.agents)[0], (typeof world.agents)[0]];
    // Two neighbours one desk row apart, both saying a mouthful. Both are at work, so
    // neither gets up for a pastime and leaves the desk mid-test.
    a.deskIndex = 0;
    b.deskIndex = 2;
    for (const agent of [a, b]) {
      agent.activity = 'working';
      agent.taskId = 'busy';
    }
    const { s } = makeScene(world);
    run(s, 0.2);
    const first = s.actors.get(a.id)!;
    const second = s.actors.get(b.id)!;
    const measure = vi.mocked(CanvasTextMetrics.measureText);
    measure.mockImplementation(measureAs(110, 30));
    try {
      first.bubble.say('a line long enough to wrap onto a second row of the bubble', 10);
      second.bubble.say('another line long enough to wrap onto a second row as well', 10);
      run(s, 1 / 60);
    } finally {
      measure.mockImplementation(measureAs(10, 10));
    }
    expect(first.bubble.visible && second.bubble.visible).toBe(true);
    const [front, back] = first.bubbleY > second.bubbleY ? [first, second] : [second, first];
    // Close enough that, without a lift, the two bubbles would cover each other.
    expect(Math.abs(front.bubbleY - back.bubbleY)).toBeLessThan(front.bubble.size.h);
    // The front bubble may rise off the name of the person behind; the back one clears it.
    expect(back.bubble.lift).toBeGreaterThan(front.bubble.lift);
    expect(back.bubble.position.y).toBeLessThanOrEqual(front.bubble.position.y - front.bubble.size.h);
    expect(back.bubble.position.y).toBeLessThan(front.bubble.position.y - 30);
  });

  it('shows each game event once, over its agent or the whiteboard', () => {
    const { scene, s, world } = makeScene();
    run(s, 0.1);
    const id = world.agents[0]!.id;
    // Steam over the coffee machine is a floater too: keep it out of the count.
    (s as unknown as { steamAt: number }).steamAt = 1e9;
    const before = s.effects.counts.floaters;
    scene.showEvents([
      { id: 1, at: 0, kind: 'task_assigned', agentId: id, key: 'ev.task_assigned' },
      { id: 2, at: 0, kind: 'task_done', key: 'ev.task_done' },
      { id: 3, at: 0, kind: 'company_founded', key: 'ev.company_founded' },
    ]);
    // Chips are placed on the next frame, once the tick's bubbles are laid out.
    expect(s.effects.counts.floaters - before).toBe(0);
    s.update(0);
    expect(s.effects.counts.floaters - before).toBe(2);
    scene.showEvents([
      { id: 2, at: 0, kind: 'task_done', key: 'ev.task_done' },
      { id: 4, at: 0, kind: 'agent_error', agentId: id, key: 'ev.agent_error' },
    ]);
    s.update(0);
    expect(s.effects.counts.floaters - before).toBe(3);
  });

  it('brings a new hire in through the door', () => {
    const { scene, s, world } = makeScene();
    run(s, 0.5);
    const next = structuredClone(world);
    next.agents.push({
      ...structuredClone(world.agents[0]!),
      id: 'new',
      name: 'New',
      deskIndex: 3,
      activity: 'working',
      taskId: 'busy',
    });
    scene.setWorld(next);
    run(s, 0.05);
    const hire = s.actors.get('new')!;
    expect({ x: Math.round(hire.pos.x), y: Math.round(hire.pos.y) }).toEqual(s.plan.door.tile);
    expect(hire.path.length).toBeGreaterThan(0);
    run(s, 10);
    expect(hire.path).toEqual([]);
    expect(hire.pos).toEqual(s.plan.desks[3]!.seat);
  });
});

describe('scene effects', () => {
  it('caps floaters and particles, destroying the oldest', () => {
    const fx = new Effects();
    fx.float(0, 0, '+1', 0xffffff);
    const first = fx.children[0]!;
    const firstLabel = first.children[1]!;
    for (let i = 0; i < 200; i++) fx.float(0, 0, '+1', 0xffffff);
    for (let i = 0; i < 20; i++) fx.confetti(0, 100, 0);
    expect(fx.counts.floaters).toBe(MAX_FLOATERS);
    expect(fx.counts.particles).toBe(MAX_PARTICLES);
    expect(fx.children.length).toBe(MAX_FLOATERS + MAX_PARTICLES);
    expect(first.destroyed).toBe(true);
    expect(firstLabel.destroyed).toBe(true);
  });

  it('destroys a faded chip with its children', () => {
    const fx = new Effects();
    fx.float(0, 0, '+1', 0xffffff);
    const chip = fx.children[0]!;
    const parts = [...chip.children];
    fx.update(5);
    expect(fx.children.length).toBe(0);
    expect(parts.every((c) => c.destroyed)).toBe(true);
  });

  it('does not queue effects while the tab is hidden', () => {
    const { scene, s } = makeScene();
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    scene.play([{ kind: 'release', projectId: 'p1' }]);
    expect(s.effects.children.length).toBe(0);
    hidden.mockReturnValue(false);
    scene.play([{ kind: 'release', projectId: 'p1' }]);
    expect(s.effects.children.length).toBeGreaterThan(0);
    hidden.mockRestore();
  });
});

describe('scene camera', () => {
  it('ignores sideways wheel swipes', () => {
    const { s } = makeScene();
    for (let i = 0; i < 5; i++) {
      s.onWheel({ deltaX: 60, deltaY: 0, offsetX: 400, offsetY: 300, preventDefault: () => {} });
    }
    expect(s.cam.targetZoom).toBe(1);
  });

  it('centres the agent when focusing during a zoom', () => {
    const { scene, s, world } = makeScene();
    for (const a of world.agents) a.activity = 'working';
    run(s, 0.5);
    const id = world.agents.at(-1)!.id;
    scene.zoomBy(1.2);
    scene.zoomBy(1.2);
    scene.zoomBy(1.2);
    scene.focusOn(id);
    run(s, 2);
    const char = s.actors.get(id)!.char;
    const scale = s.camera.scale.x;
    expect(scale).toBeGreaterThan(1.2);
    const x = s.camera.position.x + char.position.x * scale;
    const y = s.camera.position.y + (char.position.y - 30) * scale;
    expect(Math.abs(x - SCREEN.width / 2)).toBeLessThan(1);
    expect(Math.abs(y - SCREEN.height / 2)).toBeLessThan(1);
    expect(centreOn({ x: 10, y: 20 }, 2, SCREEN)).toEqual({ x: 380, y: 260 });
  });

  it('keeps the office on screen while panning', () => {
    // An office-sized room; the garage is small enough that half of its box leaves less than
    // a third of the furniture visible, which clampPan allows on purpose.
    const world = createWorld({ seed: 7 });
    world.company.officeLevel = 2;
    const { s } = makeScene(world);
    const ev = (x: number, y: number) => ({ global: { x, y } }) as unknown as FederatedPointerEvent;
    s.onPointerDown(ev(400, 300));
    for (let i = 1; i <= 20; i++) s.onPointerMove(ev(400 + i * 200, 300 + i * 200));
    const bounds = s.objects.getBounds();
    const visibleW = Math.min(bounds.maxX, SCREEN.width) - Math.max(bounds.minX, 0);
    const visibleH = Math.min(bounds.maxY, SCREEN.height) - Math.max(bounds.minY, 0);
    expect(visibleW).toBeGreaterThan(bounds.width / 3);
    expect(visibleH).toBeGreaterThan(bounds.height / 3);

    const box = { left: -100, right: 100, top: -50, bottom: 50 };
    const screen = { width: 800, height: 600 };
    // Smaller than the screen: at least half of the office stays in view.
    const far = clampPan({ x: 10_000, y: 10_000 }, box, 1, screen);
    expect(far).toEqual({ x: screen.width, y: screen.height });
    // Zoomed in past the screen size: the office still covers half of the screen.
    const near = clampPan({ x: -10_000, y: -10_000 }, box, 10, screen);
    expect(near.x + box.right * 10).toBe(screen.width / 2);
    expect(near.y + box.bottom * 10).toBe(screen.height / 2);
    // A position that already shows the office is left alone.
    expect(clampPan({ x: 400, y: 300 }, box, 1, screen)).toEqual({ x: 400, y: 300 });
  });

  it('wakes the scene when the view is reset, so culling catches up with the camera', () => {
    const { scene, s } = makeScene();
    run(s, 2);
    s.clock.activeUntil = 0; // quiet: the display loop is idle, objects were culled for the old camera
    scene.resetView();
    expect(s.clock.activeUntil).toBeGreaterThan(performance.now());
  });

  it('follows devicePixelRatio changes, capped by the quality tier', () => {
    const { s, renderer } = makeScene();
    vi.stubGlobal('devicePixelRatio', 2);
    quality.set('high');
    s.onPixelRatioChange();
    expect(renderer.resize).toHaveBeenCalledWith(SCREEN.width, SCREEN.height, 2);
    renderer.resolution = 2;
    quality.set('low');
    s.onPixelRatioChange();
    expect(renderer.resize).toHaveBeenLastCalledWith(SCREEN.width, SCREEN.height, 1);
    quality.set('auto');
  });
});

describe('display loop', () => {
  /** Runs the loop for `seconds` at 60 Hz with `performance.now` following along. */
  function tick(s: Internals, seconds: number): void {
    const start = clock;
    while (clock < start + seconds * 1000) {
      clock += 1000 / 60;
      s.frame({ deltaMS: 1000 / 60 });
    }
  }
  let clock = 0;

  /** An office where everyone is already typing at their desk: nothing walks, nothing talks. */
  function quietWorld(): World {
    const world = createWorld({ seed: 7 });
    for (const agent of world.agents) {
      agent.activity = 'working';
      agent.say = null;
    }
    return world;
  }

  it('draws every frame while something moves and only a few per second when the office is quiet', () => {
    quality.set('medium');
    const { s } = makeScene(quietWorld());
    clock = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    // Building the room woke the scene on the real clock; start from quiet on the fake one.
    s.clock.activeUntil = 0;
    // The cast appears on the first frame, which is worth a moment at full rate; measure after it.
    tick(s, 1);
    s.stats.frames = 0;
    s.stats.ticks = 0;
    tick(s, 2);
    // Everyone sits at their desk: 15 fps at the medium tier, with a frame of slack.
    expect(s.stats.frames).toBeGreaterThanOrEqual(28);
    expect(s.stats.frames).toBeLessThanOrEqual(32);
    expect(s.stats.ticks).toBeGreaterThanOrEqual(119);
    expect(s.stats.ticks).toBeLessThanOrEqual(121);

    s.stats.frames = 0;
    s.stats.ticks = 0;
    s.wake(2);
    tick(s, 2);
    // The window ends on a tick boundary, which may fall just outside it.
    expect(s.stats.frames).toBeGreaterThanOrEqual(s.stats.ticks - 1);
    quality.set('auto');
  });

  it('keeps full rate while people walk and drops back once they sit down', () => {
    quality.set('medium');
    const { s, world } = makeScene(quietWorld());
    clock = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    world.agents[0]!.activity = 'coffee';
    s.clock.activeUntil = 0;
    tick(s, 0.5);
    s.stats.frames = 0;
    tick(s, 1);
    expect(s.stats.frames).toBeGreaterThanOrEqual(59);
    // Walking there takes a few seconds; once arrived, drinking coffee is a quiet activity.
    tick(s, 8);
    s.stats.frames = 0;
    tick(s, 1);
    expect(s.stats.frames).toBeLessThanOrEqual(17);
    quality.set('auto');
  });

  it('does not treat steam as motion', () => {
    quality.set('high');
    const { s } = makeScene(quietWorld());
    clock = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    s.clock.activeUntil = 0;
    tick(s, 3);
    s.stats.frames = 0;
    tick(s, 1);
    expect(s.effects.counts.floaters).toBeGreaterThan(0);
    expect(s.stats.frames).toBeLessThanOrEqual(22);
    quality.set('auto');
  });

  it('never fast-forwards after a long pause', () => {
    const { s } = makeScene();
    clock = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    s.wake(10);
    const before = s.time;
    s.frame({ deltaMS: 60_000 });
    expect(s.time - before).toBeLessThanOrEqual(0.1);
  });
});

describe('the light of the hour', () => {
  it('follows the time of day, not the game clock, and can be pinned and let go', () => {
    const world = createWorld({ seed: 7 });
    world.clock.minutes = 23 * 60;
    const { scene, s } = makeScene(world);
    run(s, 0.05);
    // The tests' clock says noon (test/setup.ts); the game clock is ignored.
    expect(s.dayMinutes).toBe(12 * 60);
    expect(s.daylight.lamps).toBe(0);
    expect(s.outside.children).toHaveLength(s.plan.windows.length);
    scene.setDaytime(23 * 60 + 30);
    run(s, 0.05);
    expect(s.dayMinutes).toBe(23 * 60 + 30);
    expect(s.daylight.lamps).toBe(1);
    scene.setDaytime(null);
    run(s, 0.05);
    expect(s.dayMinutes).toBe(12 * 60);
  });
});
