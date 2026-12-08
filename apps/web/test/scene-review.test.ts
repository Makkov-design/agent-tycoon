/**
 * Scene fixes from the M11 product review: every standing spot reachable from the door,
 * people waiting for coffee or the whiteboard on spots of their own, long names cut on the
 * tag, the office plan made only when it can change, and bubbles following the language.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { CanvasTextMetrics, Rectangle } from 'pixi.js';
import type { Container, Text } from 'pixi.js';
import { createWorld } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import * as iso from '../src/scene/iso';
import { OfficeScene } from '../src/scene/OfficeScene';
import { NAME_TAG_MAX, NAME_TAG_MAX_SCALE, tagScaleFor, tagText } from '../src/scene/character';
import { chipAt, spreadBubbles } from '../src/scene/life';
import type { Actor } from '../src/scene/life';
import { SCENE_BG, SCENE_BG_KOALA, SCENE_BG_KOALA_LIGHT, SCENE_BG_LIGHT } from '../src/scene/palette';
import type { GridPoint } from '../src/scene/iso';

vi.mock('../src/scene/iso', async (importActual) => {
  const actual = await importActual<typeof iso>();
  return { ...actual, makePlan: vi.fn(actual.makePlan) };
});

const { canReach, findPath, isBlocked, makePlan } = iso;
const key = (p: GridPoint) => `${p.x},${p.y}`;

beforeAll(() => {
  vi.spyOn(CanvasTextMetrics, 'measureText').mockImplementation(
    (text: string | number) =>
      ({
        text: String(text),
        width: 10,
        height: 10,
        lines: [String(text)],
        lineWidths: [10],
        lineHeight: 10,
        maxLineWidth: 10,
        fontProperties: { ascent: 8, descent: 2, fontSize: 10 },
      }) as unknown as CanvasTextMetrics,
  );
});

describe('office plans', () => {
  it('puts every seat and standing spot where someone from the door can walk, for 0..30 desks', () => {
    const problems: string[] = [];
    for (let level = 1; level <= 3; level++) {
      for (let desks = 0; desks <= 30; desks++) {
        const plan = makePlan(level, desks);
        const door = plan.door.tile;
        const spots = [
          ...plan.desks.map((d) => ['seat', d.seat] as const),
          ...plan.coffeeSpots.map((p) => ['coffee', p] as const),
          ...plan.boardSpots.map((p) => ['board', p] as const),
          ...plan.loungeSpots.map((p) => ['lounge', p] as const),
          ...plan.idleSpots.map((s) => [`idle:${s.kind}`, s.tile] as const),
        ];
        for (const [kind, p] of spots) {
          const where = `L${level}/${desks}: ${kind} ${key(p)}`;
          if (isBlocked(plan, p.x, p.y)) problems.push(`${where} on furniture`);
          if (!canReach(plan, door, p)) problems.push(`${where} unreachable`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('gives people waiting for coffee or the whiteboard spots of their own', () => {
    for (let level = 1; level <= 3; level++) {
      for (const desks of [0, 9, 15, 30]) {
        const plan = makePlan(level, desks);
        // At least a third of the team fits in each queue.
        const wanted = Math.max(6, Math.ceil(plan.desks.length / 3));
        expect(plan.coffeeSpots.length).toBeGreaterThanOrEqual(wanted);
        expect(plan.boardSpots.length).toBeGreaterThanOrEqual(wanted);
        const used = [
          ...plan.coffeeSpots,
          ...plan.boardSpots,
          ...plan.loungeSpots,
          ...plan.idleSpots.map((s) => s.tile),
          plan.door.tile,
        ].map(key);
        expect(new Set(used).size).toBe(used.length);
        const seats = new Set(plan.desks.map((d) => key(d.seat)));
        expect(used.filter((k) => seats.has(k))).toEqual([]);
      }
    }
  });

  it('leaves a walker where they are when there is no way to the goal', () => {
    const plan = makePlan(3);
    // Boxed in by the lab's plant, a lab desk, a server rack and a chair.
    const boxed = { x: 12, y: 0 };
    expect(findPath(plan, plan.door.tile, boxed)).toEqual([]);
    expect(canReach(plan, plan.door.tile, boxed)).toBe(false);
    expect(plan.idleSpots.map((s) => key(s.tile))).not.toContain(key(boxed));
  });
});

describe('name tags', () => {
  it('cuts a long name with an ellipsis and leaves a short one alone', () => {
    expect(tagText('Ada')).toBe('Ada');
    expect(tagText('Exactly sixteen!')).toBe('Exactly sixteen!');
    const cut = tagText('Maximilian Alexander von Habsburg-Lothringen');
    expect([...cut]).toHaveLength(NAME_TAG_MAX);
    expect(cut.endsWith('…')).toBe(true);
    expect(tagText('Alexandra Pavlovna')).toBe('Alexandra Pavlo…');
  });
});

interface Internals {
  host: HTMLElement | null;
  plan: iso.OfficePlan;
  buildOffice(): void;
  update(dt: number): void;
  actors: Map<string, { bubble: { visible: boolean; text: Text } }>;
}

function makeScene(world: World, translateLine: (line: { key: string }) => string = () => '') {
  const scene = new OfficeScene({ onSelect: () => {}, translateLine });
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

describe('scene upkeep', () => {
  it('makes the office plan only when the level or the desks needed change', () => {
    const world = createWorld({ seed: 7 });
    const { scene, s } = makeScene(world);
    s.update(1 / 60);
    const plans = vi.mocked(makePlan);
    plans.mockClear();
    for (let i = 0; i < 120; i++) s.update(1 / 60);
    expect(plans).not.toHaveBeenCalled();
    // A team bigger than the office's desks: one new plan, with a desk row added.
    const before = s.plan.desks.length;
    const next = structuredClone(world);
    next.agents[0]!.deskIndex = before + 2;
    scene.setWorld(next);
    for (let i = 0; i < 10; i++) s.update(1 / 60);
    expect(plans).toHaveBeenCalledTimes(1);
    expect(s.plan.desks.length).toBeGreaterThan(before);
  });

  it('puts the lines on show into the new language', () => {
    const world = createWorld({ seed: 7 });
    const agent = world.agents[0]!;
    agent.activity = 'working';
    agent.taskId = 'busy';
    agent.say = { key: 'say.test' };
    let language = 'ru';
    const { scene, s } = makeScene(world, () => (language === 'ru' ? 'Гляну доску' : 'Checking the board'));
    s.update(1 / 60);
    const bubble = s.actors.get(agent.id)!.bubble;
    expect(bubble.visible).toBe(true);
    expect(bubble.text.text).toBe('Гляну доску');
    language = 'en';
    scene.relabel();
    expect(bubble.text.text).toBe('Checking the board');
    expect(bubble.visible).toBe(true);
  });
});

/** An actor stand-in at a screen point, with a bubble and a name tag 40×14 above the head. */
function standIn(x: number, y: number, bubble: { w: number; h: number } | null): Actor {
  const at = (px: number, py: number) => ({
    x: px,
    y: py,
    set(nx: number, ny: number) {
      this.x = nx;
      this.y = ny;
    },
  });
  return {
    id: `${x},${y}`,
    char: {
      position: at(x, y),
      visible: true,
      nameTag: { x: 0, y: -56, anchor: { x: 0.5, y: 1 }, width: 40, height: 14, visible: true },
    },
    bubble: { visible: bubble !== null, lift: 0, size: bubble ?? { w: 0, h: 0 }, position: at(x, y - 68) },
    bubbleY: y - 68,
  } as unknown as Actor;
}

describe('readability', () => {
  it('enlarges name tags only as far as needed to stay readable', () => {
    expect(tagScaleFor(1)).toBe(1);
    expect(tagScaleFor(0.9)).toBe(1);
    // The 30-person studio fits at about 0.56: tags grow to 9 px on screen.
    expect(tagScaleFor(0.56)).toBeCloseTo(1.6);
    expect(tagScaleFor(0.2)).toBe(NAME_TAG_MAX_SCALE);
  });

  it("floats a chip over the person's bubble, not over its words", () => {
    const talking = standIn(100, 200, { w: 80, h: 30 });
    const chip = chipAt(talking);
    expect(chip.y).toBeLessThan(talking.bubble.position.y - talking.bubble.size.h);
    const quiet = standIn(100, 200, null);
    expect(chipAt(quiet)).toEqual({ x: 100, y: 128 });
  });

  it('lifts a bubble off the name tag of the person it would cover', () => {
    // The speaker stands just below and left of a colleague: the bubble covers the name.
    const colleague = standIn(110, 165, null);
    const speaker = standIn(100, 190, { w: 80, h: 30 });
    const tagTop = 165 - 56 - 14;
    expect(spreadBubbles([colleague, speaker])).toBe(true);
    expect(speaker.bubble.position.y).toBeLessThan(tagTop);
    // Settled: a second pass moves nothing.
    expect(spreadBubbles([colleague, speaker])).toBe(false);
  });

  it("never lifts a bubble for its own speaker's name", () => {
    const speaker = standIn(100, 190, { w: 80, h: 30 });
    spreadBubbles([speaker]);
    expect(speaker.bubble.lift).toBe(0);
  });

  it("paints round the office in the theme's colour", () => {
    const world = createWorld({ seed: 7 });
    const { scene, s } = makeScene(world);
    const background = (scene.app.renderer as unknown as { background: { color?: number } }).background;
    (s as unknown as { ready: boolean }).ready = true;
    scene.setTheme('light');
    expect(background.color).toBe(SCENE_BG_LIGHT);
    scene.setTheme('dark');
    expect(background.color).toBe(SCENE_BG);
  });

  it('paints round the office for the Koala interface style, keeping the theme', () => {
    const world = createWorld({ seed: 7 });
    const { scene, s } = makeScene(world);
    const background = (scene.app.renderer as unknown as { background: { color?: number } }).background;
    (s as unknown as { ready: boolean }).ready = true;
    scene.setTheme('dark', 'koala');
    expect(background.color).toBe(SCENE_BG_KOALA);
    scene.setTheme('light');
    expect(background.color).toBe(SCENE_BG_KOALA_LIGHT);
    scene.setTheme('light', 'classic');
    expect(background.color).toBe(SCENE_BG_LIGHT);
  });

  it('keeps a theme change made while the renderer was starting', async () => {
    const scene = new OfficeScene({ onSelect: () => {}, translateLine: () => '' });
    const background: { color?: number } = {};
    const host = document.createElement('div');
    // The rest of start-up needs a real renderer: stop right after the background is set.
    const stop = new Error('stop after the background');
    host.appendChild = () => {
      throw stop;
    };
    Object.assign(scene.app, {
      init: () => {
        Object.assign(scene.app, { renderer: { background } });
        scene.setTheme('light');
        return Promise.resolve();
      },
    });
    await expect(scene.init(host)).rejects.toBe(stop);
    expect(background.color).toBe(SCENE_BG_LIGHT);
  });

  it("places an event's chip above the bubble its tick starts", () => {
    const world = createWorld({ seed: 7 });
    const { scene, s } = makeScene(world, () => 'Гляну доску');
    s.update(1 / 60);
    const agent = world.agents[0]!;
    const bubble = s.actors.get(agent.id)!.bubble;
    expect(bubble.visible).toBe(false);
    // One tick both starts the speech and reports the event, as task assignment does.
    const next = structuredClone(world);
    Object.assign(next.agents[0]!, { activity: 'working', taskId: 'busy', say: { key: 'say.test' } });
    scene.setWorld(next);
    scene.showEvents([{ id: 1, at: 0, kind: 'task_assigned', agentId: agent.id, key: 'ev.task_assigned' }]);
    s.update(1 / 60);
    expect(bubble.visible).toBe(true);
    const floaters = (s as unknown as { effects: { floaters: { node: Container; y: number }[] } }).effects
      .floaters;
    const chip = floaters.find((f) => f.node.children.some((c) => (c as Text).text === '📋'));
    expect(chip).toBeDefined();
    const { position, size } = bubble as unknown as { position: { y: number }; size: { h: number } };
    expect(chip!.y).toBeLessThan(position.y - size.h);
  });
});
