/**
 * Milestone 16 «Честные показатели» in the office (decision 22): on a repository the face and
 * the pose follow how the agent's work really stands, not mood; the demo keeps its mood.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { CanvasTextMetrics, Rectangle } from 'pixi.js';
import { createTask, createWorld } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import { OfficeScene } from '../src/scene/OfficeScene';
import type { Actor } from '../src/scene/life';
import type { Mood } from '../src/scene/character';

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

function stuckOn(world: World, agentId: string): void {
  const task = createTask(world, { title: `Stuck for ${agentId}` });
  task.blocked = true;
  task.waiting = { since: 1_000, agentId };
}

const faceOf = (char: unknown) => (char as { mood: Mood }).mood;

/** Lets the office run long enough for idle people to walk off, nap or stretch. */
function run(s: Internals, seconds: number): void {
  for (let i = 0; i < seconds * 60; i++) s.update(1 / 60);
}

describe('the face and pose follow the real state on a repository', () => {
  it('keeps a calm face whatever the stored mood says', () => {
    const world = busyWorld(true);
    const [a, b] = world.agents;
    a!.mood = 95;
    b!.mood = 5;
    const { s } = makeScene(world);
    s.update(1 / 60);
    expect(faceOf(s.actors.get(a!.id)!.char)).toBe('neutral');
    expect(faceOf(s.actors.get(b!.id)!.char)).toBe('neutral');
  });

  it('looks worried and stays at the desk while the work is stuck until you act', () => {
    const world = busyWorld(true);
    const a = world.agents[0]!;
    // A failed task frees its agent: idle, with nothing to do but wait for you.
    a.activity = 'idle';
    a.taskId = null;
    stuckOn(world, a.id);
    const { s } = makeScene(world);
    run(s, 40);
    const actor = s.actors.get(a.id)!;
    expect(faceOf(actor.char)).toBe('sad');
    expect(actor.wander).toBeNull();
    expect(['sit', 'think']).toContain(actor.char.anim);
  });

  it('keeps working with a calm face through a rework', () => {
    const world = busyWorld(true);
    const a = world.agents[0]!;
    const task = createTask(world, { title: 'Redo' });
    task.assigneeId = a.id;
    task.reworks = 1;
    task.status = 'in_progress';
    a.taskId = task.id;
    const { s } = makeScene(world);
    run(s, 10);
    expect(faceOf(s.actors.get(a.id)!.char)).toBe('neutral');
    expect(s.actors.get(a.id)!.char.anim).toBe('type');
  });

  it('keeps the mood face in the demo', () => {
    const world = busyWorld();
    const [a, b] = world.agents;
    a!.mood = 95;
    b!.mood = 5;
    const { s } = makeScene(world);
    s.update(1 / 60);
    expect(faceOf(s.actors.get(a!.id)!.char)).toBe('happy');
    expect(faceOf(s.actors.get(b!.id)!.char)).toBe('sad');
  });
});
