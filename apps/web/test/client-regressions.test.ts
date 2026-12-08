import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BALANCE,
  cancelTask,
  createTask,
  createWorld,
  emptyUsage,
  nextUtcMidnight,
  usageDay,
} from '@agent-tycoon/shared';
import type { ServerMessage, World } from '@agent-tycoon/shared';
import { i18n, tError, tEvent } from '../src/i18n';
import {
  LocalBackend,
  NEWER_WORLD_KEY,
  REPLACED_WORLD_KEY,
  WORLD_KEY,
  WsBackend,
} from '../src/state/backend';
import { doneEachWeek } from '../src/state/stats';
import { lastWorld } from './messages';

/** A browser-like WebSocket that stays connecting until the test opens it. */
class FakeSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 3;
  static instances: FakeSocket[] = [];
  readyState = FakeSocket.CONNECTING;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.instances.push(this);
  }
  open(): void {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
  }
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    if (this.readyState === FakeSocket.CLOSED) return;
    this.readyState = FakeSocket.CLOSED;
    setTimeout(() => this.onclose?.(), 0);
  }
}

beforeEach(() => {
  FakeSocket.instances = [];
  localStorage.removeItem(WORLD_KEY);
});

afterEach(() => {
  localStorage.removeItem(WORLD_KEY);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('WsBackend outbox', () => {
  beforeEach(() => vi.stubGlobal('WebSocket', FakeSocket));

  it('sends commands issued while connecting once the socket opens', () => {
    const ws = new WsBackend(
      'ws://x/ws',
      () => {},
      () => {},
    );
    ws.send({ type: 'create_task', title: 'Important task' });
    const socket = FakeSocket.instances[0]!;
    expect(socket.sent).toEqual([]);
    socket.open();
    expect(socket.sent.map((s) => JSON.parse(s))).toEqual([{ type: 'create_task', title: 'Important task' }]);
    ws.close();
  });

  it('keeps the outbox bounded, dropping the oldest commands', () => {
    const ws = new WsBackend(
      'ws://x/ws',
      () => {},
      () => {},
    );
    for (let i = 0; i < 80; i++) ws.send({ type: 'rename_company', name: `n${i}` });
    const socket = FakeSocket.instances[0]!;
    socket.open();
    expect(socket.sent.length).toBeLessThan(80);
    expect(JSON.parse(socket.sent.at(-1)!)).toEqual({ type: 'rename_company', name: 'n79' });
    ws.close();
  });

  it('drops the outbox when closed on purpose', () => {
    const ws = new WsBackend(
      'ws://x/ws',
      () => {},
      () => {},
    );
    ws.send({ type: 'pause' });
    ws.close();
    ws.send({ type: 'resume' });
    expect(FakeSocket.instances[0]!.sent).toEqual([]);
  });
});

describe('save files', () => {
  it('asks the server next to the socket for the file and reports its refusals', async () => {
    vi.stubGlobal('WebSocket', FakeSocket);
    const calls: { url: string; init?: RequestInit }[] = [];
    const responses = [
      new Response('{"version":10}', { status: 200 }),
      new Response('{"error":"save_too_new"}', { status: 422 }),
      new Response('{"ok":true}', { status: 200 }),
      new Response('Payload Too Large', { status: 413 }),
      new Response('{"error":"Bad Gateway"}', { status: 502 }),
    ];
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      calls.push({ url, ...(init ? { init } : {}) });
      return Promise.resolve(responses.shift()!);
    });
    const ws = new WsBackend(
      'wss://host:8787/ws',
      () => {},
      () => {},
    );
    expect(await ws.exportSave()).toBe('{"version":10}');
    expect(calls[0]!.url).toBe('https://host:8787/api/save');
    expect(await ws.importSave('{"version":99}')).toBe('save_too_new');
    expect(calls[1]!.init).toMatchObject({ method: 'POST', body: '{"version":99}' });
    expect(await ws.importSave('{}')).toBeNull();
    expect(await ws.importSave('{}')).toBe('save_too_big');
    // A message that is not a refusal code (a proxy's page, say) is not shown as is.
    expect(await ws.importSave('{}')).toBe('save_failed');
    // Text that is not JSON never leaves the browser.
    expect(await ws.importSave('not json')).toBe('save_invalid');
    expect(calls).toHaveLength(5);
    ws.close();
  });

  it('exports and imports a save in the browser office, keeping the one it replaces', async () => {
    const messages: ServerMessage[] = [];
    const backend = new LocalBackend((m) => messages.push(m), 9);
    backend.send({ type: 'set_budget', dailyUsd: 5 });
    const mine = JSON.parse(await backend.exportSave()) as World;
    expect(mine.budget.dailyUsd).toBe(5);

    const other = createWorld({ seed: 10, companyName: 'Elsewhere' });
    createTask(other, { title: 'Carried over' });
    expect(await backend.importSave(JSON.stringify(other))).toBeNull();
    const after = lastWorld(messages);
    expect(messages.at(-1)?.type).toBe('snapshot');
    expect(after.company.name).toBe('Elsewhere');
    expect(after.tasks.some((t) => t.title === 'Carried over')).toBe(true);
    // This browser's own limit stays; the replaced office is kept aside.
    expect(after.budget.dailyUsd).toBe(5);
    expect(JSON.parse(localStorage.getItem(REPLACED_WORLD_KEY)!).company.name).toBe(mine.company.name);
    expect(JSON.parse(localStorage.getItem(WORLD_KEY)!).company.name).toBe('Elsewhere');

    expect(await backend.importSave('not json')).toBe('save_invalid');
    expect(await backend.importSave(JSON.stringify({ ...other, version: 99 }))).toBe('save_too_new');
    expect(lastWorld(messages).company.name).toBe('Elsewhere');
    backend.close();
    localStorage.removeItem(REPLACED_WORLD_KEY);
  });

  it('does not load a save when the office it replaces cannot be kept', async () => {
    const messages: ServerMessage[] = [];
    const backend = new LocalBackend((m) => messages.push(m), 13);
    const before = lastWorld(messages).company.name;
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const other = createWorld({ seed: 14, companyName: 'Elsewhere' });
    expect(await backend.importSave(JSON.stringify(other))).toBe('save_no_room');
    expect(lastWorld(messages).company.name).toBe(before);
    setItem.mockRestore();
    backend.close();
  });

  it('says once that the office cannot be saved, and again only after a save worked', () => {
    vi.useFakeTimers();
    const messages: ServerMessage[] = [];
    const backend = new LocalBackend((m) => messages.push(m), 15);
    const full = () => messages.filter((m) => m.type === 'error' && m.message === 'storage_full').length;
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    vi.advanceTimersByTime(16_000);
    expect(full()).toBe(1);
    setItem.mockRestore();
    vi.advanceTimersByTime(6_000);
    expect(full()).toBe(1);
    const again = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    vi.advanceTimersByTime(6_000);
    expect(full()).toBe(2);
    again.mockRestore();
    backend.close();
    vi.useRealTimers();
  });

  it('continues a save made with real agents as a simulation', async () => {
    const messages: ServerMessage[] = [];
    const backend = new LocalBackend((m) => messages.push(m), 11);
    const real = createWorld({ seed: 12, settings: { mode: 'real', repoPath: '/repo', repoName: 'repo' } });
    real.settings.autoProjects = false;
    expect(await backend.importSave(JSON.stringify(real))).toBeNull();
    expect(lastWorld(messages).settings).toMatchObject({ mode: 'sim', repoPath: null, autoProjects: true });
    backend.close();
    localStorage.removeItem(REPLACED_WORLD_KEY);
  });
});

describe('LocalBackend persistence', () => {
  it('continues the saved company after a reload', () => {
    const first: ServerMessage[] = [];
    const a = new LocalBackend((m) => first.push(m), 1);
    a.send({ type: 'rename_company', name: 'Pixel Forge' });
    a.send({ type: 'create_task', title: 'Ship the demo' });
    a.close();
    const second: ServerMessage[] = [];
    const b = new LocalBackend((m) => second.push(m), 2);
    expect(second[0]?.type).toBe('snapshot');
    expect(lastWorld(second).company.name).toBe('Pixel Forge');
    expect(lastWorld(second).tasks.some((t) => t.title === 'Ship the demo')).toBe(true);
    b.close();
  });

  it('saves while running and when the page goes away', () => {
    vi.useFakeTimers();
    const backend = new LocalBackend(() => {}, 1);
    backend.send({ type: 'rename_company', name: 'Autosaved' });
    vi.advanceTimersByTime(6000);
    expect(JSON.parse(localStorage.getItem(WORLD_KEY)!).company.name).toBe('Autosaved');
    backend.send({ type: 'rename_company', name: 'On hide' });
    window.dispatchEvent(new Event('pagehide'));
    expect(JSON.parse(localStorage.getItem(WORLD_KEY)!).company.name).toBe('On hide');
    backend.close();
  });

  it('starts a fresh company when the saved one is unreadable', () => {
    for (const bad of ['{broken', 'null', '42', '{}', '{"agents":"no"}']) {
      localStorage.setItem(WORLD_KEY, bad);
      const messages: ServerMessage[] = [];
      const backend = new LocalBackend((m) => messages.push(m), 3);
      expect(lastWorld(messages).agents.length, bad).toBeGreaterThan(0);
      backend.close();
    }
  });

  it('starts a fresh company when the save lacks part of the world', () => {
    const world = createWorld({ seed: 4 });
    const { project: _project, ...noProject } = world;
    for (const bad of [noProject, { ...world, tasks: null }]) {
      localStorage.setItem(WORLD_KEY, JSON.stringify(bad));
      const messages: ServerMessage[] = [];
      const backend = new LocalBackend((m) => messages.push(m), 3);
      expect(typeof lastWorld(messages).project?.number).toBe('number');
      expect(Array.isArray(lastWorld(messages).tasks)).toBe(true);
      backend.close();
    }
  });

  it('starts a new company in place of the old one and saves it', () => {
    vi.useFakeTimers();
    const messages: ServerMessage[] = [];
    const backend = new LocalBackend((m) => messages.push(m), 5);
    backend.send({ type: 'rename_company', name: 'Old Co' });
    backend.send({ type: 'create_task', title: 'Old task' });
    backend.send({ type: 'speed', speed: 4 });
    backend.send({ type: 'set_budget', dailyUsd: 3 });
    const before = lastWorld(messages);
    backend.send({ type: 'new_game', companyName: 'New Co' });
    const after = lastWorld(messages);
    expect(messages.at(-1)?.type).toBe('snapshot');
    // The old company's last commands do not reach the new one with the next tick.
    const mark = messages.length;
    vi.advanceTimersByTime(1000);
    const ticks = messages.slice(mark).filter((m) => m.type === 'tick');
    expect(ticks.flatMap((m) => m.events).some((e) => e.kind === 'task_created')).toBe(false);
    expect(after.company.name).toBe('New Co');
    expect(after.seed).not.toBe(before.seed);
    expect(after.tasks.some((t) => t.title === 'Old task')).toBe(false);
    expect(after.agents.length).toBeGreaterThan(0);
    expect(after.clock.speed).toBe(1);
    expect(after.settings).toEqual(before.settings);
    expect(after.budget).toEqual({ dailyUsd: 3, dailyTokens: null });
    backend.close();
    expect(JSON.parse(localStorage.getItem(WORLD_KEY)!).company.name).toBe('New Co');
  });

  it("keeps today's spend and a pause in force across a new game", () => {
    const messages: ServerMessage[] = [];
    const saved = createWorld({ seed: 6 });
    const now = Date.now();
    saved.budget = { dailyUsd: 2, dailyTokens: null };
    saved.stats.daily = [{ day: usageDay(now), usage: { ...emptyUsage(), costUsd: 4 } }];
    saved.agentPause = {
      kind: 'budget',
      resumeAt: nextUtcMidnight(now),
      exact: true,
      since: now,
      detail: null,
    };
    localStorage.setItem(WORLD_KEY, JSON.stringify(saved));
    const backend = new LocalBackend((m) => messages.push(m), 7);
    backend.send({ type: 'new_game' });
    const after = lastWorld(messages);
    expect(after.seed).not.toBe(saved.seed);
    expect(after.stats.daily).toEqual(saved.stats.daily);
    expect(after.stats.costUsd).toBe(4);
    expect(after.agentPause).toEqual(saved.agentPause);
    backend.close();
  });

  it('teaches and forgets like the server would', () => {
    const messages: ServerMessage[] = [];
    const backend = new LocalBackend((m) => messages.push(m), 8);
    const agent = lastWorld(messages).agents[0]!;
    backend.send({ type: 'train', agentId: agent.id, title: 'Stack', text: 'pnpm and Vite' });
    const note = lastWorld(messages).agents[0]!.knowledge[0]!;
    expect(note).toMatchObject({ title: 'Stack', text: 'pnpm and Vite' });
    backend.send({ type: 'forget', agentId: agent.id, noteId: note.id });
    expect(lastWorld(messages).agents[0]!.knowledge).toEqual([]);
    backend.send({ type: 'forget', agentId: agent.id, noteId: note.id });
    expect(messages).toContainEqual({ type: 'error', message: 'no_note' });
    backend.close();
  });

  it('never changes a message after sending it', () => {
    vi.useFakeTimers();
    const messages: ServerMessage[] = [];
    const sent: string[] = [];
    const backend = new LocalBackend((m) => {
      messages.push(m);
      sent.push(JSON.stringify(m));
    }, 8);
    backend.send({ type: 'hire', role: 'developer', name: 'Ada' });
    for (const agent of lastWorld(messages).agents)
      backend.send({ type: 'train', agentId: agent.id, title: 'Stack', text: 'pnpm and Vite' });
    // The simulation moves its agents and tasks in place: none of it may reach a patch the
    // UI already holds.
    vi.advanceTimersByTime(5_000);
    expect(messages.map((m) => JSON.stringify(m))).toEqual(sent);
    backend.close();
    vi.useRealTimers();
  });

  it('does not copy the world on ticks while the office is paused', () => {
    vi.useFakeTimers();
    const messages: ServerMessage[] = [];
    const backend = new LocalBackend((m) => messages.push(m), 8);
    backend.send({ type: 'pause' });
    vi.advanceTimersByTime(1_000);
    const count = messages.length;
    const clone = vi.spyOn(globalThis, 'structuredClone');
    vi.advanceTimersByTime(2_000);
    expect(clone).not.toHaveBeenCalled();
    expect(messages.length).toBe(count);
    clone.mockRestore();
    backend.close();
    vi.useRealTimers();
  });

  it('sets and lifts the daily budget like the server would, refusing bad values', () => {
    const messages: ServerMessage[] = [];
    const backend = new LocalBackend((m) => messages.push(m), 6);
    backend.send({ type: 'set_budget', dailyUsd: 12.5, dailyTokens: 400000 });
    expect(lastWorld(messages).budget).toEqual({ dailyUsd: 12.5, dailyTokens: 400000 });
    backend.send({ type: 'set_budget', dailyTokens: null });
    expect(lastWorld(messages).budget).toEqual({ dailyUsd: 12.5, dailyTokens: null });
    backend.send({ type: 'set_budget', dailyUsd: -3 });
    expect(messages.at(-1)).toEqual({ type: 'error', message: 'invalid_command' });
    expect(lastWorld(messages).budget.dailyUsd).toBe(12.5);
    backend.close();
  });

  it('sets a save from a newer build aside instead of overwriting it', () => {
    const newer = JSON.stringify({
      ...createWorld({ seed: 4 }),
      version: 99,
      company: { funds: 1, name: 'Future' },
    });
    localStorage.setItem(WORLD_KEY, newer);
    const messages: ServerMessage[] = [];
    const backend = new LocalBackend((m) => messages.push(m), 3);
    expect(lastWorld(messages).company.name).not.toBe('Future');
    backend.close();
    // The fresh office saved itself on close, but the newer save survives under its own key.
    expect(JSON.parse(localStorage.getItem(WORLD_KEY)!).version).not.toBe(99);
    expect(localStorage.getItem(NEWER_WORLD_KEY)).toBe(newer);
    localStorage.removeItem(NEWER_WORLD_KEY);
  });
});

describe('i18n of events and errors', () => {
  it('names a cancelled task in the log', async () => {
    await i18n.changeLanguage('en');
    const world = createWorld({ seed: 1 });
    const task = createTask(world, { title: 'Write the README' });
    cancelTask(world, task.id);
    expect(tEvent(world, world.log.at(-1)!)).toBe('Task "Write the README" cancelled');
  });

  it('translates refused commands, never showing raw validation text', async () => {
    await i18n.changeLanguage('ru');
    expect(tError('team_full')).toBe('Команда заполнена: сначала кого-то отпустите');
    for (const code of ['invalid_command', 'invalid_json', 'internal_error'])
      expect(tError(code)).toMatch(/[а-я]/);
    expect(tError('Too big: expected string to have <=4000 characters')).not.toContain('Too big');
    expect(tError('Too big: expected string to have <=4000 characters')).toMatch(/[а-я]/);
  });
});

describe('statistics', () => {
  it('charts the tasks finished in each week, not the running total', () => {
    const week = (tasksDone: number) => ({ at: 0, tasksDone, bugs: 0, costUsd: 0 });
    expect(doneEachWeek([week(5), week(12), week(12), week(20)])).toEqual([5, 7, 0, 8]);
    // Trimmed history: the oldest kept week has no predecessor, so it is left out.
    const full = Array.from({ length: BALANCE.maxWeeklyStats }, (_, i) => week(100 + i * 3));
    expect(doneEachWeek(full)).toEqual(Array.from({ length: BALANCE.maxWeeklyStats - 1 }, () => 3));
  });
});
