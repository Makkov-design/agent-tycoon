import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorld } from '@agent-tycoon/shared';
import type { ServerMessage } from '@agent-tycoon/shared';
import { i18n, tEvent, tLine, taskTitle } from '../src/i18n';
import { ru } from '../src/i18n/ru';
import { en } from '../src/i18n/en';
import { findPath, isBlocked, makePlan, toScreen } from '../src/scene/iso';
import { LocalBackend, WORLD_KEY } from '../src/state/backend';
import { lastWorld } from './messages';

function keys(obj: object, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' && !Array.isArray(v) ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

/** Keys without plural suffixes: languages differ in how many plural forms they need. */
function baseKeys(obj: object): string[] {
  return [...new Set(keys(obj).map((k) => k.replace(/_(zero|one|two|few|many|other)$/, '')))].sort();
}

const initialLanguage = i18n.language;

afterEach(async () => {
  // The offline office saves itself: every test starts from its own seed.
  localStorage.removeItem(WORLD_KEY);
  vi.useRealTimers();
  await i18n.changeLanguage(initialLanguage);
});

describe('i18n', () => {
  it('has the same keys in both languages', () => {
    expect(baseKeys(en)).toEqual(baseKeys(ru));
  });

  it('has every plural form each language needs', () => {
    const forms = (lng: string) => new Intl.PluralRules(lng).resolvedOptions().pluralCategories;
    for (const [lng, messages] of [
      ['ru', ru],
      ['en', en],
    ] as const) {
      const all = new Set(keys(messages));
      const plurals = [...all].filter((k) => /_other$/.test(k)).map((k) => k.slice(0, -'_other'.length));
      for (const base of plurals)
        for (const form of forms(lng))
          expect(all.has(`${base}_${form}`), `${lng} ${base}_${form}`).toBe(true);
    }
  });

  it('declines counts in Russian', async () => {
    await i18n.changeLanguage('ru');
    const line = (bugs: number) => tLine({ key: 'say.qa.found', params: { bugs } });
    expect(line(1)).toBe('Нашёл 1 баг!');
    expect(line(3)).toBe('Нашёл 3 бага!');
    expect(line(5)).toBe('Нашёл 5 багов!');
    expect(line(21)).toBe('Нашёл 21 баг!');
    await i18n.changeLanguage('en');
    expect(line(1)).toBe('Found 1 bug!');
    expect(line(2)).toBe('Found 2 bugs!');
  });

  it('translates simulation lines and events', async () => {
    await i18n.changeLanguage('ru');
    expect(tLine({ key: 'say.dev.writing', params: { file: 'a.ts' } })).toBe('Пишу a.ts');
    const world = createWorld({ seed: 1 });
    const task = world.tasks[0]!;
    expect(taskTitle(task)).toContain('План проекта');
    const text = tEvent(world, { key: 'ev.task_assigned', agentId: world.agents[0]!.id, taskId: task.id });
    expect(text).toContain(world.agents[0]!.name);
    expect(text).toContain(taskTitle(task));
    await i18n.changeLanguage('en');
    expect(tLine({ key: 'say.coffee' })).toBe('Coffee ☕');
  });

  it('covers every speech line and event the simulation can emit', async () => {
    await i18n.changeLanguage('en');
    const world = createWorld({ seed: 42 });
    const { stepMinute } = await import('@agent-tycoon/shared');
    const seen = new Set<string>();
    for (let i = 0; i < 1440 * 5; i++) {
      const { events } = stepMinute(world);
      for (const e of events) seen.add(e.key);
      for (const a of world.agents) if (a.say) seen.add(a.say.key);
    }
    for (const key of seen) expect(i18n.exists(key) || i18n.exists(key, { count: 2 }), key).toBe(true);
  });
});

describe('iso grid', () => {
  it('maps grid to screen diamonds', () => {
    expect(toScreen(0, 0)).toEqual({ sx: 0, sy: 0 });
    expect(toScreen(1, 0).sx).toBeGreaterThan(0);
    expect(toScreen(0, 1).sx).toBeLessThan(0);
    expect(toScreen(1, 1)).toEqual({ sx: 0, sy: 32 });
  });

  it('keeps desks and seats consistent', () => {
    const plan = makePlan(1);
    expect(plan.desks.length).toBeGreaterThanOrEqual(4);
    for (const d of plan.desks) {
      expect(isBlocked(plan, d.desk.x, d.desk.y)).toBe(true);
      expect(isBlocked(plan, d.seat.x, d.seat.y)).toBe(false);
    }
    for (const spot of [...plan.coffeeSpots, ...plan.boardSpots, ...plan.loungeSpots]) {
      expect(isBlocked(plan, spot.x, spot.y)).toBe(false);
    }
  });

  it('grows with the office level and keeps every seat reachable', () => {
    expect(makePlan(1).style).toBe('garage');
    expect(makePlan(1).desks).toHaveLength(4);
    expect(makePlan(2).style).toBe('office');
    expect(makePlan(2).desks).toHaveLength(9);
    const plan = makePlan(3);
    expect(plan.style).toBe('studio');
    expect(plan.desks).toHaveLength(15);
    for (const d of plan.desks) {
      expect(isBlocked(plan, d.seat.x, d.seat.y)).toBe(false);
      expect(findPath(plan, d.seat, plan.coffeeSpots[2]!).at(-1)).toEqual(plan.coffeeSpots[2]);
      expect(findPath(plan, d.seat, plan.boardSpots[0]!).at(-1)).toEqual(plan.boardSpots[0]);
    }
    for (const spot of [...plan.coffeeSpots, ...plan.boardSpots, ...plan.loungeSpots]) {
      expect(isBlocked(plan, spot.x, spot.y)).toBe(false);
    }
  });

  it('never puts a desk or a seat on a tile that holds furniture or a wall', () => {
    for (const plan of [makePlan(1), makePlan(2), makePlan(3), makePlan(1, 9), makePlan(3, 40)]) {
      const taken = new Set(plan.furniture.filter((f) => f.kind !== 'desk').map((f) => `${f.x},${f.y}`));
      for (const d of plan.desks) {
        expect(taken.has(`${d.desk.x},${d.desk.y}`), `${plan.style} desk ${d.desk.x},${d.desk.y}`).toBe(
          false,
        );
        expect(taken.has(`${d.seat.x},${d.seat.y}`), `${plan.style} seat ${d.seat.x},${d.seat.y}`).toBe(
          false,
        );
      }
    }
  });

  it('adds desk rows when the team outgrows the template', () => {
    const small = makePlan(1);
    const grown = makePlan(1, 9);
    expect(grown.desks.length).toBeGreaterThanOrEqual(9);
    expect(grown.height).toBeGreaterThan(small.height);
    // The template's desks keep their places, so nobody moves when a row is added.
    expect(grown.desks.slice(0, small.desks.length)).toEqual(small.desks);
    for (const d of grown.desks) {
      expect(isBlocked(grown, d.seat.x, d.seat.y)).toBe(false);
      expect(findPath(grown, d.seat, grown.door.tile).at(-1)).toEqual(grown.door.tile);
    }
    const seats = new Set(grown.desks.map((d) => `${d.seat.x},${d.seat.y}`));
    for (const spot of [...grown.coffeeSpots, ...grown.boardSpots, ...grown.loungeSpots]) {
      expect(isBlocked(grown, spot.x, spot.y)).toBe(false);
      expect(seats.has(`${spot.x},${spot.y}`)).toBe(false);
    }
    // More desks than any template has: still a valid, reachable room.
    const huge = makePlan(3, 40);
    expect(huge.desks.length).toBeGreaterThanOrEqual(40);
    expect(findPath(huge, huge.desks.at(-1)!.seat, huge.coffeeSpots[0]!).at(-1)).toEqual(huge.coffeeSpots[0]);
  });

  it('seats a full team of 30 in a studio hall below the rooms, five desks a row', () => {
    const studio = makePlan(3);
    const full = makePlan(3, 30);
    expect(full.desks).toHaveLength(30);
    expect(full.desks.slice(0, studio.desks.length)).toEqual(studio.desks);
    // Three rows of five, not five rows of three: the room stays compact enough to fit.
    expect(full.height).toBe(24);
    expect(full.width).toBe(studio.width);
    const hall = full.desks.slice(studio.desks.length);
    expect(new Set(hall.map((d) => d.seat.y)).size).toBe(3);
    for (const d of full.desks) {
      expect(findPath(full, full.door.tile, d.seat).at(-1)).toEqual(d.seat);
    }
    // The kitchen keeps a wall on its hall side, and every hall row gets a window.
    for (let x = 13; x < 16; x++) {
      expect(full.furniture.some((f) => f.kind === 'wall' && f.x === x && f.y === 15)).toBe(true);
    }
    expect(studio.furniture.some((f) => f.kind === 'wall' && f.y === 15)).toBe(false);
    const hallWindows = full.windows.filter((w) => w.side === 'left' && w.from > studio.height - 1);
    expect(hallWindows).toHaveLength(3);
    for (const w of hallWindows) expect(w.to).toBeLessThanOrEqual(full.height);
    expect(full.idleSpots.filter((s) => s.kind === 'window').length).toBeGreaterThan(
      studio.idleSpots.filter((s) => s.kind === 'window').length,
    );
  });

  it('offers idle spots by the cooler, the shelf and the windows, all free and reachable', () => {
    for (const level of [1, 2, 3]) {
      const plan = makePlan(level);
      expect(plan.idleSpots.length).toBeGreaterThan(0);
      expect(plan.idleSpots.some((s) => s.kind === 'window')).toBe(true);
      expect(plan.idleSpots.some((s) => s.kind === 'shelf')).toBe(true);
      const seats = new Set(plan.desks.map((d) => `${d.seat.x},${d.seat.y}`));
      for (const s of plan.idleSpots) {
        expect(isBlocked(plan, s.tile.x, s.tile.y)).toBe(false);
        expect(seats.has(`${s.tile.x},${s.tile.y}`)).toBe(false);
        expect(findPath(plan, plan.desks[0]!.seat, s.tile).at(-1)).toEqual(s.tile);
      }
    }
  });

  it('keeps the door tile free and reachable in every layout', () => {
    for (const level of [1, 2, 3]) {
      const plan = makePlan(level);
      expect(isBlocked(plan, plan.door.tile.x, plan.door.tile.y)).toBe(false);
      for (const d of plan.desks) {
        const path = findPath(plan, plan.door.tile, d.seat);
        expect(path.at(-1)).toEqual(d.seat);
        expect(path.length).toBeGreaterThan(0);
      }
    }
  });

  it('finds walkable paths between every seat and the coffee machine', () => {
    const plan = makePlan(1);
    for (const d of plan.desks) {
      const path = findPath(plan, d.seat, plan.coffeeSpots[0]!);
      expect(path.length).toBeGreaterThan(0);
      expect(path.at(-1)).toEqual(plan.coffeeSpots[0]);
      for (const p of path) expect(isBlocked(plan, p.x, p.y)).toBe(false);
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1]!;
        const b = path[i]!;
        expect(Math.abs(a.x - b.x) + Math.abs(a.y - b.y)).toBe(1);
      }
    }
  });
});

describe('LocalBackend', () => {
  it('emits a snapshot and applies commands', () => {
    vi.useFakeTimers();
    const messages: ServerMessage[] = [];
    const backend = new LocalBackend((m) => messages.push(m), 7);
    try {
      expect(messages[0]?.type).toBe('snapshot');
      backend.send({ type: 'create_task', title: 'Fix the login bug' });
      // A command's change comes at once as a patch, as from the server; only the start is whole.
      expect(messages.filter((m) => m.type === 'snapshot')).toHaveLength(1);
      expect(messages.at(-1)?.type).toBe('tick');
      expect(lastWorld(messages).tasks.some((t) => t.title === 'Fix the login bug')).toBe(true);
      vi.advanceTimersByTime(1000);
      expect(messages.some((m) => m.type === 'tick')).toBe(true);
    } finally {
      backend.close();
    }
  });
});

describe('polish: audio, onboarding, tour', () => {
  it('maps events to sounds that the engine knows', async () => {
    const { EVENT_SFX } = await import('../src/audio/bridge');
    const { AudioEngine } = await import('../src/audio/engine');
    const engine = new AudioEngine({ muted: false, sfx: 1, music: 1 });
    // jsdom has no AudioContext: everything must be a silent no-op, never a throw.
    expect(engine.available).toBe(false);
    engine.unlock();
    for (const sfx of Object.values(EVENT_SFX)) engine.play(sfx);
    engine.setTyping(3);
    const seen: boolean[] = [];
    const off = engine.onChange((s) => seen.push(s.muted));
    expect(engine.configure({ muted: true }).muted).toBe(true);
    off();
    engine.configure({ muted: false });
    expect(seen).toEqual([true]);
    engine.dispose();
  });

  it('persists audio settings and clamps bad values', async () => {
    const { loadAudioSettings, saveAudioSettings } = await import('../src/audio/engine');
    saveAudioSettings({ muted: true, sfx: 0.2, music: 0.9 });
    expect(loadAudioSettings()).toEqual({ muted: true, sfx: 0.2, music: 0.9 });
    localStorage.setItem('agent-tycoon.audio', JSON.stringify({ sfx: 7, music: -1 }));
    expect(loadAudioSettings()).toEqual({ muted: false, sfx: 1, music: 0 });
    localStorage.setItem('agent-tycoon.audio', '{broken');
    expect(loadAudioSettings().sfx).toBeGreaterThan(0);
  });

  it('has a title and a text for every tour stop in both languages', async () => {
    const { TOUR_STEPS } = await import('../src/ui/Tour');
    for (const lng of ['ru', 'en']) {
      await i18n.changeLanguage(lng);
      for (const step of TOUR_STEPS) {
        expect(i18n.exists(`tour.${step}.title`), `${lng} ${step}`).toBe(true);
        expect(i18n.exists(`tour.${step}.text`), `${lng} ${step}`).toBe(true);
      }
    }
  });

  it('renames the company through the local backend and refuses an empty name', () => {
    vi.useFakeTimers();
    const messages: ServerMessage[] = [];
    const backend = new LocalBackend((m) => messages.push(m), 5);
    try {
      backend.send({ type: 'rename_company', name: '  Pixel  Forge ' });
      expect(lastWorld(messages).company.name).toBe('Pixel Forge');
      backend.send({ type: 'rename_company', name: '   ' });
      // The protocol refuses a blank name before the simulation sees it, as the server does.
      expect(messages.some((m) => m.type === 'error' && m.message === 'invalid_command')).toBe(true);
    } finally {
      backend.close();
    }
  });
});
