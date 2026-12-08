/**
 * Milestone 27 «Создайте себя» in the office: the founder's figure, dressed from
 * `world.founder.look`, at a desk of its own on every level, by the agent whose work waits
 * for the owner (`founderFocus`), and a click on it opens «Dress up».
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { CanvasTextMetrics, Point, Rectangle } from 'pixi.js';
import type { FederatedPointerEvent } from 'pixi.js';
import { createTask, createWorld, randomOutfit, Rng, sameOutfit } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import { OfficeScene } from '../src/scene/OfficeScene';
import type { SceneCallbacks } from '../src/scene/OfficeScene';
import { besideOf } from '../src/scene/life';
import type { Actor } from '../src/scene/life';
import { findPath, isBlocked, makePlan } from '../src/scene/iso';
import type { GridPoint, OfficePlan } from '../src/scene/iso';
import type { DeskVisual } from '../src/scene/furniture';
import { quality } from '../src/scene/quality';
import type { QualityProfile } from '../src/scene/quality';
import { SCREEN_INK } from '../src/scene/screens';

beforeAll(() => {
  vi.spyOn(CanvasTextMetrics, 'measureText').mockImplementation(
    (text: string | number) =>
      ({
        text: String(text),
        width: 40,
        height: 10,
        lines: [String(text)],
        lineWidths: [40],
        lineHeight: 10,
        maxLineWidth: 40,
        fontProperties: { ascent: 8, descent: 2, fontSize: 10 },
      }) as unknown as CanvasTextMetrics,
  );
});

interface Internals {
  host: HTMLElement | null;
  buildOffice(): void;
  update(dt: number): void;
  onPointerUp(e: FederatedPointerEvent): void;
  cam: { pointerUp(): boolean };
  camera: { toLocal(p: Point): Point };
  actors: Map<string, Actor>;
  founder: Actor | null;
  desks: Map<number, DeskVisual>;
  plan: OfficePlan;
  time: number;
  ready: boolean;
  applyQuality(profile: QualityProfile, rebuild?: boolean): void;
}

const key = (p: GridPoint) => `${p.x},${p.y}`;
const tile = (a: Actor) => ({ x: Math.round(a.pos.x), y: Math.round(a.pos.y) });

function makeScene(world: World, callbacks: Partial<SceneCallbacks> = {}) {
  const scene = new OfficeScene({
    onSelect: () => {},
    translateLine: (line) => (line.key === 'founder.default_name' ? 'Фаундер' : ''),
    ...callbacks,
  });
  const s = scene as unknown as Internals;
  Object.assign(scene.app, {
    renderer: {
      background: {},
      resolution: 1,
      screen: new Rectangle(0, 0, 800, 600),
      resize: vi.fn(),
      render: vi.fn(),
    },
  });
  s.host = document.createElement('div');
  s.buildOffice();
  scene.setWorld(world);
  return { scene, s };
}

function run(s: Internals, seconds: number): void {
  for (let t = 0; t < seconds; t += 1 / 60) s.update(1 / 60);
}

/** A repository's office where everyone sits at their desk typing. */
function realWorld(seed = 7): World {
  const world = createWorld({
    seed,
    settings: { mode: 'real', repoPath: '/tmp/repo', repoName: 'repo', runner: 'fake' },
  });
  for (const agent of world.agents) {
    agent.activity = 'working';
    agent.taskId = 'busy';
    agent.say = null;
  }
  return world;
}

/** `agentId`'s task is stuck and waits for the owner: the first needs-you item. */
function stuckOn(world: World, agentId: string): void {
  const task = createTask(world, { title: `Stuck for ${agentId}` });
  task.blocked = true;
  task.waiting = { since: 1_000, agentId };
}

describe('the founder in the office', () => {
  it('sits at a desk of its own, dressed and named as the world says, at work', () => {
    const world = realWorld();
    const { s } = makeScene(world);
    run(s, 0.5);
    const founder = s.founder!;
    expect(founder).not.toBeNull();
    expect(s.actors.has(founder.id)).toBe(false);
    expect(sameOutfit(founder.char.outfit, world.founder.look)).toBe(true);
    expect(key(tile(founder))).toBe(key(s.plan.founder.seat));
    expect(['type', 'sit']).toContain(founder.char.anim);
    // Its desk is drawn and its screen is on while it sits there: lit the colour of a page.
    const desk = s.desks.get(-1)!;
    expect(desk).toBeDefined();
    expect(desk.screen.tint).toBe(SCREEN_INK.page);
    // No name of its own: the default one, in the interface's language.
    expect(world.founder.name).toBeNull();
    expect((founder.char as unknown as { nameTag: unknown }).nameTag).toBeDefined();
  });

  it('dresses anew where it stands when the owner changes the look or the name', () => {
    const world = realWorld();
    const { scene, s } = makeScene(world);
    run(s, 0.2);
    const before = s.founder!.char;
    const pos = { ...s.founder!.pos };

    const dressed = structuredClone(world);
    dressed.founder.look = randomOutfit(new Rng(99));
    scene.setWorld(dressed);
    run(s, 0.1);
    expect(before.destroyed).toBe(true);
    expect(sameOutfit(s.founder!.char.outfit, dressed.founder.look)).toBe(true);
    expect(s.founder!.pos).toEqual(pos);

    // The same look again (a fresh copy in every tick) keeps the figure.
    const same = s.founder!.char;
    scene.setWorld(structuredClone(dressed));
    run(s, 0.1);
    expect(s.founder!.char).toBe(same);

    const renamed = structuredClone(dressed);
    renamed.founder.name = 'Макс';
    scene.setWorld(renamed);
    run(s, 0.1);
    expect(same.destroyed).toBe(true);
    expect(s.founder!.char.destroyed).toBe(false);
  });

  it('walks to the agent whose work waits for the owner, stands behind them, and goes back', () => {
    const world = realWorld();
    const agent = world.agents[0]!;
    const { scene, s } = makeScene(world);
    run(s, 0.2);

    const waiting = structuredClone(world);
    stuckOn(waiting, agent.id);
    scene.setWorld(waiting);
    run(s, 12);
    const founder = s.founder!;
    const seat = s.actors.get(agent.id)!.target;
    const by = besideOf(s.plan, seat)!;
    expect(key(tile(founder))).toBe(key(by.tile));
    expect(founder.path).toEqual([]);
    expect(['idle', 'point']).toContain(founder.char.anim);
    // Away from its desk: the screen goes dark.
    expect(s.desks.get(-1)!.screen.tint).not.toBe(0xffffff);

    // The owner dealt with it (a world going back to an older `nextId` would be another one).
    const answered = structuredClone(waiting);
    answered.tasks = answered.tasks.filter((t) => !t.blocked);
    scene.setWorld(answered);
    expect(s.founder).toBe(founder);
    run(s, 12);
    expect(key(tile(founder))).toBe(key(s.plan.founder.seat));
    expect(['type', 'sit']).toContain(founder.char.anim);
  });

  it('thinks at its desk while it answers the owner', () => {
    const world = realWorld();
    world.founder.conversation.busy = true;
    const { s } = makeScene(world);
    run(s, 0.2);
    expect(key(tile(s.founder!))).toBe(key(s.plan.founder.seat));
    expect(s.founder!.char.anim).toBe('think');
  });

  it('opens «Dress up» when clicked, and selects nobody', () => {
    const onFounder = vi.fn();
    const onSelect = vi.fn();
    const world = realWorld();
    const { s } = makeScene(world, { onFounder, onSelect });
    run(s, 0.2);
    const at = s.founder!.char.position;
    s.cam.pointerUp = () => true;
    s.camera.toLocal = () => new Point(at.x, at.y - 25);
    s.onPointerUp({ global: new Point(0, 0) } as FederatedPointerEvent);
    expect(onFounder).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();

    // Anyone else is still picked as before.
    const other = s.actors.get(world.agents[0]!.id)!.char.position;
    s.camera.toLocal = () => new Point(other.x, other.y - 25);
    s.onPointerUp({ global: new Point(0, 0) } as FederatedPointerEvent);
    expect(onSelect).toHaveBeenCalledWith(world.agents[0]!.id);
    expect(onFounder).toHaveBeenCalledTimes(1);
  });

  it('comes in first through the door on a move, then sits at its new desk', () => {
    const world = realWorld();
    const { scene, s } = makeScene(world);
    run(s, 0.2);
    const moved = structuredClone(world);
    moved.company.officeLevel = 2;
    scene.setWorld(moved);
    run(s, 1.2);
    expect(s.plan.style).toBe('office');
    const founder = s.founder!;
    const first = Math.min(...[...s.actors.values()].map((a) => a.enterAt));
    expect(founder.enterAt).toBeLessThan(first);
    run(s, 20);
    expect(key(tile(founder))).toBe(key(s.plan.founder.seat));
  });

  it('is painted again with everyone when the quality tier bakes the drawings anew', () => {
    quality.set('high');
    try {
      const { s } = makeScene(realWorld());
      s.ready = true;
      run(s, 0.2);
      const old = s.founder!;
      quality.set('low');
      s.applyQuality(quality.profile, true);
      expect(old.char.destroyed).toBe(true);
      run(s, 0.1);
      expect(s.founder).not.toBe(old);
      expect(s.founder!.char.destroyed).toBe(false);
      expect(key(tile(s.founder!))).toBe(key(s.plan.founder.seat));
    } finally {
      quality.set('auto');
    }
  });

  it('is made again for another world, already at its desk', () => {
    const world = realWorld();
    const { scene, s } = makeScene(world);
    run(s, 0.2);
    const old = s.founder!;
    scene.setWorld(realWorld(8));
    run(s, 0.2);
    expect(s.founder).not.toBe(old);
    expect(old.char.destroyed).toBe(true);
    expect(key(tile(s.founder!))).toBe(key(s.plan.founder.seat));
  });
});

describe('the founder’s place', () => {
  it('has a desk of its own on every level, reachable from the door, whatever the team', () => {
    const problems: string[] = [];
    for (let level = 1; level <= 3; level++) {
      for (let desks = 0; desks <= 30; desks++) {
        const plan = makePlan(level, desks);
        const where = `L${level}/${desks}`;
        const { seat, desk } = plan.founder;
        if (!isBlocked(plan, desk.x, desk.y)) problems.push(`${where}: desk not furniture`);
        if (desk.x !== seat.x + 1 || desk.y !== seat.y) problems.push(`${where}: desk not before the seat`);
        if (isBlocked(plan, seat.x, seat.y)) problems.push(`${where}: seat on furniture`);
        if (plan.desks.some((d) => key(d.seat) === key(seat) || key(d.desk) === key(desk)))
          problems.push(`${where}: an agent's desk`);
        if (findPath(plan, plan.door.tile, seat).at(-1)?.x !== seat.x) problems.push(`${where}: unreachable`);
        const spots = [
          plan.door.tile,
          ...plan.coffeeSpots,
          ...plan.boardSpots,
          ...plan.loungeSpots,
          ...plan.idleSpots.map((i) => i.tile),
        ];
        if (spots.some((p) => key(p) === key(seat))) problems.push(`${where}: a spot on the seat`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('finds a place to stand by every seat, which the founder can walk to', () => {
    const problems: string[] = [];
    for (let level = 1; level <= 3; level++) {
      for (const desks of [0, 9, 15, 30]) {
        const plan = makePlan(level, desks);
        for (const d of plan.desks) {
          const by = besideOf(plan, d.seat);
          const where = `L${level}/${desks} ${key(d.seat)}`;
          if (!by) {
            problems.push(`${where}: nowhere`);
            continue;
          }
          const path = findPath(plan, plan.founder.seat, by.tile);
          if (key(path.at(-1) ?? plan.founder.seat) !== key(by.tile)) problems.push(`${where}: unreachable`);
          // Facing them: the agent is on the side the founder looks towards.
          const towards = d.seat.x - by.tile.x - (d.seat.y - by.tile.y);
          if (towards !== 0 && Math.sign(towards) !== by.face) problems.push(`${where}: faces away`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('never walks through anyone’s seat, its own included', () => {
    const plan = makePlan(2);
    const seats = new Set([...plan.desks, plan.founder].map((d) => key(d.seat)));
    for (const goal of [...plan.coffeeSpots, ...plan.loungeSpots, plan.door.tile]) {
      const path = findPath(plan, plan.founder.seat, goal);
      expect(path.at(-1)).toEqual(goal);
      expect(path.slice(0, -1).filter((p) => seats.has(key(p)))).toEqual([]);
    }
  });
});
