/**
 * Milestone 12 «Ждут вас» in the office: a «?» or «!» beside the name of someone who
 * needs you, no typing while they wait, a short sound when someone starts waiting, and
 * speech bubbles keeping off the badge as they keep off name tags.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { CanvasTextMetrics, Rectangle } from 'pixi.js';
import { createTask, createWorld } from '@agent-tycoon/shared';
import type { AttentionItem, World } from '@agent-tycoon/shared';
import { audio } from '../src/audio/bridge';
import { OfficeScene } from '../src/scene/OfficeScene';
import { needsOf, tagBox } from '../src/scene/life';
import type { Actor } from '../src/scene/life';
import type { Need } from '../src/scene/character';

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
  actors: Map<string, Actor>;
}

function makeScene(world: World) {
  const scene = new OfficeScene({ onSelect: () => {}, translateLine: () => '' });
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

/** A world where everyone sits at their desk typing; `real` makes it a repository's office. */
function busyWorld(real = false, seed = 7): World {
  const world = createWorld({
    seed,
    ...(real ? { settings: { mode: 'real', repoPath: '/tmp/repo', repoName: 'repo', runner: 'fake' } } : {}),
  });
  for (const agent of world.agents) {
    agent.activity = 'working';
    agent.taskId = 'busy';
    agent.say = null;
  }
  return world;
}

/** `agentId`'s last attempt at a new task failed: the task is stuck and waits for the owner. */
function stuckOn(world: World, agentId: string, since = 1_000): void {
  const task = createTask(world, { title: `Stuck for ${agentId}` });
  task.blocked = true;
  task.waiting = { since, agentId };
}

const item = (agentId: string | null, urgency: AttentionItem['urgency']) =>
  ({ agentId, urgency }) as AttentionItem;

const shown = (char: unknown) => (char as { need: Need | null }).need;
const needs = (entries: [string, Need][]) => new Map<string, Need>(entries);

describe('people who need you', () => {
  it('shows «?» or «!» beside the name, and takes it away when they no longer wait', () => {
    const world = busyWorld();
    const [a, b] = world.agents;
    const { scene, s } = makeScene(world);
    s.update(1 / 60);
    const first = s.actors.get(a!.id)!.char;
    const second = s.actors.get(b!.id)!.char;
    expect(first.needBadge.visible).toBe(false);

    scene.setNeeds(
      needs([
        [a!.id, 'ask'],
        [b!.id, 'stuck'],
      ]),
    );
    s.update(1 / 60);
    expect(first.needBadge.visible).toBe(true);
    expect(second.needBadge.visible).toBe(true);
    // jsdom bakes no real textures: check which drawing each one shows.
    expect(shown(first)).toBe('ask');
    expect(shown(second)).toBe('stuck');
    // Left of the name tag, at its height.
    const tag = first.nameTag;
    expect(first.needBadge.x).toBeLessThan(tag.x - tag.anchor.x * tag.width);
    expect(first.needBadge.y).toBeGreaterThan(tag.y - tag.height);

    scene.setNeeds(needs([[b!.id, 'stuck']]));
    s.update(1 / 60);
    expect(first.needBadge.visible).toBe(false);
    expect(second.needBadge.visible).toBe(true);
  });

  it('keeps the badge beside the name when the name tag grows (zoomed far out)', () => {
    const world = busyWorld();
    const id = world.agents[0]!.id;
    const { scene, s } = makeScene(world);
    scene.setNeeds(needs([[id, 'ask']]));
    s.update(1 / 60);
    const char = s.actors.get(id)!.char;
    char.setTagScale(1.6);
    expect(char.needBadge.scale.x).toBeCloseTo(1.6);
    expect(char.needBadge.x + char.needBadge.width * (1 - char.needBadge.anchor.x)).toBeLessThanOrEqual(
      char.nameTag.x - char.nameTag.anchor.x * char.nameTag.width,
    );
  });

  it('does not type while waiting on you', () => {
    const world = busyWorld();
    const [a, b] = world.agents;
    const { scene, s } = makeScene(world);
    // Walk everyone to their desk first.
    for (let i = 0; i < 600; i++) s.update(1 / 60);
    expect(s.actors.get(a!.id)!.char.anim).toBe('type');
    scene.setNeeds(needs([[a!.id, 'ask']]));
    s.update(1 / 60);
    expect(s.actors.get(a!.id)!.char.anim).toBe('think');
    expect(s.actors.get(b!.id)!.char.anim).toBe('type');
  });

  it('plays a short sound when someone starts waiting, not for those already waiting', () => {
    const world = busyWorld(true);
    const [a, b] = world.agents;
    const play = vi.spyOn(audio, 'play').mockImplementation(() => {});
    // What was waiting when the office opened is not news.
    stuckOn(world, a!.id);
    const { scene } = makeScene(world);
    expect(play).not.toHaveBeenCalledWith('waiting');
    // The same list again with the next update: still nothing new.
    scene.setWorld(world);
    expect(play).not.toHaveBeenCalledWith('waiting');
    stuckOn(world, b!.id, 2_000);
    scene.setWorld(world);
    expect(play.mock.calls.filter(([name]) => name === 'waiting')).toHaveLength(1);
    play.mockRestore();
  });

  it('forgets who waited when another world opens, so the new office starts quiet', () => {
    const world = busyWorld(true);
    const [a, b] = world.agents;
    const play = vi.spyOn(audio, 'play').mockImplementation(() => {});
    stuckOn(world, a!.id);
    const { scene, s } = makeScene(world);
    // A new game: ids start over, and someone else already waits in it.
    const next = busyWorld(true, 8);
    stuckOn(next, b!.id);
    scene.setWorld(next);
    s.update(1 / 60);
    expect(shown(s.actors.get(a!.id)!.char)).toBeNull();
    expect(shown(s.actors.get(b!.id)!.char)).toBe('stuck');
    expect(play).not.toHaveBeenCalledWith('waiting');
    play.mockRestore();
  });

  it('draws the badges from the needs-you list of each world', () => {
    const world = busyWorld(true);
    const [a] = world.agents;
    const { scene, s } = makeScene(world);
    s.update(1 / 60);
    expect(shown(s.actors.get(a!.id)!.char)).toBeNull();
    stuckOn(world, a!.id);
    scene.setWorld(world);
    s.update(1 / 60);
    expect(shown(s.actors.get(a!.id)!.char)).toBe('stuck');
    // A pause stops everyone but has no one to point at: no badge for it.
    world.agentPause = { kind: 'five_hour', resumeAt: 9_000, exact: false, since: 8_000, detail: null };
    world.tasks.length = 0;
    scene.setWorld(world);
    s.update(1 / 60);
    for (const actor of s.actors.values()) expect(shown(actor.char)).toBeNull();
  });

  it('shows «?» for an answer, «!» for stuck work, nothing for work to look at; stuck wins', () => {
    const needs = needsOf([
      item('a1', 'answer'),
      item('a2', 'stuck'),
      item('a3', 'look'),
      item(null, 'stuck'),
      item('a4', 'stuck'),
      item('a4', 'answer'),
      item('a5', 'answer'),
      item('a5', 'stuck'),
    ]);
    expect([...needs]).toEqual([
      ['a1', 'ask'],
      ['a2', 'stuck'],
      ['a4', 'stuck'],
      ['a5', 'stuck'],
    ]);
  });

  it('sits and thinks rather than types while its run waits for your answer', () => {
    const world = busyWorld(true);
    const [a, b] = world.agents;
    const { scene, s } = makeScene(world);
    for (let i = 0; i < 600; i++) s.update(1 / 60);
    a!.activity = 'waiting';
    scene.setWorld(world);
    s.update(1 / 60);
    expect(s.actors.get(a!.id)!.char.anim).toBe('think');
    expect(s.actors.get(b!.id)!.char.anim).toBe('type');
  });

  it('counts the badge as part of the name tag, so bubbles keep off it', () => {
    const world = busyWorld();
    const id = world.agents[0]!.id;
    const { scene, s } = makeScene(world);
    s.update(1 / 60);
    const actor = s.actors.get(id)!;
    const plain = tagBox(actor)!;
    scene.setNeeds(needs([[id, 'stuck']]));
    s.update(1 / 60);
    const withBadge = tagBox(actor)!;
    expect(withBadge.left).toBeLessThan(plain.left);
    expect(withBadge.right).toBe(plain.right);
  });
});
