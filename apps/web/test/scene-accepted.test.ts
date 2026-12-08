/**
 * Milestone 14 «Проверка и правки» in the office: a repository's office celebrates only work
 * the owner accepted, and shows a red check and changes sent back as plain marks.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { CanvasTextMetrics, Rectangle } from 'pixi.js';
import { createTask, createWorld } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import { OfficeScene } from '../src/scene/OfficeScene';
import type { Actor } from '../src/scene/life';
import type { Effects } from '../src/scene/effects';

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
  effects: Effects;
  time: number;
  steamAt: number;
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

/** A repository's office with a two-part task, each part written by a different agent. */
function reviewedWorld(): { world: World; parentId: string; authors: string[] } {
  const world = busyWorld(true);
  const parent = createTask(world, { title: 'Dark theme' });
  const authors = [world.agents[0]!.id, world.agents[1]!.id];
  for (const [i, id] of authors.entries()) {
    const child = createTask(world, { title: `Part ${i}` });
    child.parentId = parent.id;
    child.assigneeId = id;
    child.status = 'done';
  }
  parent.status = 'review';
  return { world, parentId: parent.id, authors };
}

describe('the office celebrates only accepted work on a repository', () => {
  it('throws confetti and lets the authors cheer when you accept the work', () => {
    const { world, parentId, authors } = reviewedWorld();
    const { scene, s } = makeScene(world);
    s.steamAt = 1e9;
    s.update(1 / 60);
    const before = s.effects.counts;
    scene.showEvents([{ id: 1, at: 0, kind: 'work_accepted', taskId: parentId, key: 'ev.work_accepted' }]);
    s.update(0);
    const after = s.effects.counts;
    expect(after.particles).toBeGreaterThan(before.particles);
    expect(after.floaters - before.floaters).toBe(1);
    for (const [id, actor] of s.actors) {
      if (authors.includes(id)) expect(actor.cheerUntil).toBeGreaterThan(s.time);
      else expect(actor.cheerUntil).toBeLessThanOrEqual(s.time);
    }
  });

  it('lets the authors cheer when the work is accepted before the office has drawn anyone', () => {
    const { world, parentId, authors } = reviewedWorld();
    const { scene, s } = makeScene(world);
    expect(s.actors.size).toBe(0);
    scene.showEvents([{ id: 1, at: 0, kind: 'work_accepted', taskId: parentId, key: 'ev.work_accepted' }]);
    s.update(1 / 60);
    for (const id of authors) expect(s.actors.get(id)!.cheerUntil).toBeGreaterThan(s.time);
  });

  it('does not celebrate work that is only ready, sent back or failing its check', () => {
    const { world, parentId, authors } = reviewedWorld();
    const { scene, s } = makeScene(world);
    s.steamAt = 1e9;
    s.update(1 / 60);
    const before = s.effects.counts;
    scene.showEvents([
      { id: 1, at: 0, kind: 'check_failed', agentId: authors[0], taskId: parentId, key: 'ev.check_failed' },
      { id: 2, at: 0, kind: 'work_ready', agentId: authors[1], taskId: parentId, key: 'ev.work_ready' },
      { id: 3, at: 0, kind: 'changes_requested', taskId: parentId, key: 'ev.changes_requested' },
    ]);
    s.update(0);
    const after = s.effects.counts;
    expect(after.floaters - before.floaters).toBe(3);
    expect(after.particles).toBe(before.particles);
    for (const actor of s.actors.values()) expect(actor.cheerUntil).toBeLessThanOrEqual(s.time);
  });
});
