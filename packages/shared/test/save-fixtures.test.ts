import { describe, expect, it } from 'vitest';
import {
  createTask,
  DEFAULT_FOUNDER_PERSONA,
  emptyRecord,
  hire,
  isOutfit,
  isWorldLike,
  migrateWorld,
  readSave,
  research,
  Simulator,
  train,
  WORLD_VERSION,
} from '../src';
import type { World } from '../src';
import v1Milestone1 from './fixtures/saves/v1-milestone1.json';
import v1 from './fixtures/saves/v1.json';
import v2 from './fixtures/saves/v2.json';
import v3 from './fixtures/saves/v3.json';
import v4 from './fixtures/saves/v4.json';
import v5 from './fixtures/saves/v5.json';
import v6 from './fixtures/saves/v6.json';
import v7 from './fixtures/saves/v7.json';
import v8 from './fixtures/saves/v8.json';
import v9 from './fixtures/saves/v9.json';
import v10 from './fixtures/saves/v10.json';
import v11 from './fixtures/saves/v11.json';
import v12 from './fixtures/saves/v12.json';
import v13 from './fixtures/saves/v13.json';
import v14 from './fixtures/saves/v14.json';
import v15 from './fixtures/saves/v15.json';
import v16 from './fixtures/saves/v16.json';
import v17 from './fixtures/saves/v17.json';
import v18 from './fixtures/saves/v18.json';
import v19 from './fixtures/saves/v19.json';
import v20 from './fixtures/saves/v20.json';
import v21 from './fixtures/saves/v21.json';
import v22 from './fixtures/saves/v22.json';

/** Saves written by the builds of every version (see fixtures/saves/README.md). */
const SAVES: [string, unknown][] = [
  ['v1-milestone1', v1Milestone1],
  ['v1', v1],
  ['v2', v2],
  ['v3', v3],
  ['v4', v4],
  ['v5', v5],
  ['v6', v6],
  ['v7', v7],
  ['v8', v8],
  ['v9', v9],
  ['v10', v10],
  ['v11', v11],
  ['v12', v12],
  ['v13', v13],
  ['v14', v14],
  ['v15', v15],
  ['v16', v16],
  ['v17', v17],
  ['v18', v18],
  ['v19', v19],
  ['v20', v20],
  ['v21', v21],
  ['v22', v22],
];

interface SavedShape {
  version: number;
  clock: { minutes: number };
  agents: { id: string; name: string; level: number; xp: number; tasksDone: number }[];
  tasks: { id: string; title: string; status: string; progress: number }[];
  log: { id: number; kind: string }[];
}

/** Event kinds whose mechanics later versions removed, along with their log lines. */
const REMOVED_EVENT_KINDS = new Set(['random_event', 'trained']);

/** A fresh copy of a save brought up to this version, as loading it would. */
function load(save: unknown): World {
  const copy: unknown = JSON.parse(JSON.stringify(save));
  expect(isWorldLike(copy)).toBe(true);
  return migrateWorld(copy as World);
}

describe('saves of every version', () => {
  it('has a save file for every version up to this one', () => {
    const versions = new Set(SAVES.map(([, save]) => (save as SavedShape).version));
    for (let v = 1; v <= WORLD_VERSION; v++)
      expect(versions.has(v), `no save file of version ${v}`).toBe(true);
  });

  describe.each(SAVES)('%s', (_name, save) => {
    const saved = save as SavedShape;

    it('comes up to this version with its company, team and tasks', () => {
      const world = load(save);
      expect(world.version).toBe(WORLD_VERSION);
      expect(world.company.name).toBe('Fixture Studio');
      expect(world.agents.map((a) => a.name)).toEqual(saved.agents.map((a) => a.name));
      expect(world.tasks.map((t) => t.id)).toEqual(saved.tasks.map((t) => t.id));
      expect(world.tasks.some((t) => t.title === 'Write the changelog')).toBe(true);
      // A world at this version is left as it is by another load.
      expect(migrateWorld(JSON.parse(JSON.stringify(world)) as World)).toEqual(world);
    });

    it('keeps the progress it carries: time, task status, levels and the history', () => {
      const world = load(save);
      expect(world.clock.minutes).toBe(saved.clock.minutes);
      expect(world.tasks.map((t) => [t.status, t.progress])).toEqual(
        saved.tasks.map((t) => [t.status, t.progress]),
      );
      expect(world.agents.map((a) => [a.level, a.xp, a.tasksDone])).toEqual(
        saved.agents.map((a) => [a.level, a.xp, a.tasksDone]),
      );
      expect(world.log.map((e) => e.id)).toEqual(
        saved.log.filter((e) => !REMOVED_EVENT_KINDS.has(e.kind)).map((e) => e.id),
      );
    });

    it('is accepted as a save file, as the import reads it', () => {
      expect(readSave(save)).toEqual(load(save));
    });

    it('migrates the same way every time', () => {
      expect(load(save)).toEqual(load(save));
    });

    it('keeps what the person chose in it', () => {
      const world = load(save);
      if (saved.version >= 5) expect(world.budget).toEqual({ dailyUsd: 3, dailyTokens: null });
      else expect(world.budget).toEqual({ dailyUsd: null, dailyTokens: null });
      const fixture = world.agents.find((a) => a.name === 'Fixture');
      if (saved.version >= 8)
        expect(fixture?.profile).toEqual({ model: 'claude-x', effort: 'high', notes: 'Checks every edge.' });
      for (const agent of world.agents) {
        if (saved.version < 8) expect(agent.profile).toEqual({ model: null, effort: null, notes: '' });
        expect(Array.isArray(agent.knowledge)).toBe(true);
      }
      if (saved.version >= 9) expect(world.agents[0]!.knowledge.map((n) => n.title)).toEqual(['Stack']);
      else expect(world.agents.every((a) => a.knowledge.length === 0)).toBe(true);
      expect(world.settings.agents.tools).toEqual({ webSearch: true, webFetch: saved.version < 10 });
      // Track records count from version 12 on; a demo run (as these saves are) adds nothing.
      for (const agent of world.agents) expect(agent.record).toEqual(emptyRecord());
      // Plans wait for the owner from version 13 on; nothing in these saves waits.
      expect(world.settings.agents.autoApprovePlans).toBe(false);
      expect(world.tasks.every((t) => t.plan === null && t.planFeedback === null)).toBe(true);
      // A demo run never pauses for Claude, so no save carries a pause or its words.
      expect(world.agentPause).toBeNull();
      // The founder (version 19) took over from the assistant: older saves get the default one,
      // with the assistant's name when there was one; from version 19 the fixture names it.
      expect(world).not.toHaveProperty('assistant');
      expect(world.settings).not.toHaveProperty('assistantName');
      expect(world.stats).not.toHaveProperty('assistant');
      // From version 20 the founder has a look; an older save's founder is dressed at random by the
      // migration and offers to dress up, in one line of the conversation.
      expect(isOutfit(world.founder.look)).toBe(true);
      expect(world.founder.conversation.busy).toBe(false);
      if (saved.version >= 20) {
        expect(world.founder.conversation.messages).toEqual([]);
        expect(world.founder.look).toEqual({
          skin: '#c98e62',
          hair: { style: 'bun', color: '#1c1c24' },
          top: { style: 'blazer', color: '#3b4a63' },
          bottom: { style: 'trousers', color: '#2f3542' },
          shoes: 'shoes',
          glasses: 'round',
          headwear: 'none',
          accessory: 'badge',
        });
      } else {
        expect(world.founder.conversation.messages.map((m) => [m.from, m.via, m.line?.key])).toEqual([
          ['founder', 'announce', 'founder.dress_up'],
        ]);
      }
      if (saved.version >= 19) {
        expect(world.founder.name).toBe('Fixture Founder');
        expect(world.founder.persona).toEqual({ ...DEFAULT_FOUNDER_PERSONA, manner: 'bold' });
      } else {
        expect(world.founder.name).toBeNull();
        expect(world.founder.persona).toEqual(DEFAULT_FOUNDER_PERSONA);
      }
      expect(world.stats.founder.costUsd).toBe(0);
      // From version 21 a task carries its last run, its kept session, its attempts and its base
      // (decision 53); a demo run has none of them, and an older save's tasks get a clean slate.
      for (const task of world.tasks) {
        expect(task.run).toBeNull();
        expect(task.session).toBeNull();
        expect(task.attempts).toEqual({ failed: 0, reviewFailed: 0, lost: 0 });
        expect(task.submitted).toBeNull();
        expect(task.base).toBeNull();
        // From version 22 a subtask can wait for the owner to settle a review dispute (decision 55).
        expect(task.dispute).toBeNull();
      }
    });

    it('runs, and takes every command of this version', () => {
      const world = load(save);
      const sim = new Simulator(world);
      for (let i = 0; i < 300; i++) sim.advance(1000);
      expect(isWorldLike(JSON.parse(JSON.stringify(world)))).toBe(true);
      const task = createTask(world, { title: 'After the upgrade' });
      expect(world.tasks).toContain(task);
      const agent = hire(world, { role: 'pm', notes: 'New' });
      expect(world.agents).toContain(agent);
      train(world, agent.id, { title: 'Repo', text: 'pnpm monorepo' });
      research(world, 'webSearch', false);
      for (let i = 0; i < 300; i++) sim.advance(1000);
      expect(world.agents.find((a) => a.id === agent.id)?.knowledge).toHaveLength(1);
    });
  });
});
