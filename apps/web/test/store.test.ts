import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorld, diff } from '@agent-tycoon/shared';
import type { ServerMessage } from '@agent-tycoon/shared';
import { LocalBackend, WORLD_KEY, WsBackend, parseServerMessage } from '../src/state/backend';
import { useGame } from '../src/state/store';
import { lastWorld } from './messages';

/** A WebSocket that never reaches a server: tests drive its lifecycle by hand, like a browser would. */
class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readyState = FakeWebSocket.CONNECTING;
  onopen: ((e: Event) => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: ((e: CloseEvent) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  sent: string[] = [];

  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  /** Browsers report the close asynchronously, even for a socket that never opened. */
  close(): void {
    if (this.readyState === FakeWebSocket.CLOSED) return;
    this.readyState = FakeWebSocket.CLOSED;
    setTimeout(() => this.onclose?.({} as CloseEvent), 0);
  }

  open(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.({} as Event);
  }

  receive(data: string): void {
    this.onmessage?.({ data } as MessageEvent);
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeWebSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeWebSocket);
});

afterEach(() => {
  useGame.getState().disconnect();
  // The offline office saves itself: every test starts from its own seed.
  localStorage.removeItem(WORLD_KEY);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function local(seed = 3) {
  const messages: ServerMessage[] = [];
  const backend = new LocalBackend((m) => messages.push(m), seed);
  return { backend, messages };
}

describe('LocalBackend', () => {
  it('reports a finished task of the owner when the founder is asked to report everything', () => {
    const { backend, messages } = local(21);
    backend.send({ type: 'set_founder', persona: { reportAll: true } });
    backend.send({ type: 'create_task', title: 'Report me' });
    const reports = () =>
      lastWorld(messages).founder.conversation.messages.filter(
        (m) => m.line?.key === 'founder_report.task_done',
      );
    // The demo finishes the task in its own time; the founder says so in the conversation, once.
    for (let i = 0; i < 120 && reports().length === 0; i++) vi.advanceTimersByTime(5_000);
    const world = lastWorld(messages);
    expect(world.tasks.find((t) => t.title === 'Report me')?.status).toBe('done');
    expect(reports()).toHaveLength(1);
    expect(reports()[0]).toMatchObject({
      from: 'founder',
      via: 'announce',
      line: { params: { task: 'Report me' } },
    });
    backend.close();
  });

  it('delivers the events of task commands too', () => {
    const { backend, messages } = local();
    try {
      backend.send({ type: 'create_task', title: 'Write docs' });
      vi.advanceTimersByTime(300);
      const ticks = messages.filter((m) => m.type === 'tick');
      expect(ticks.some((t) => t.events.some((e) => e.kind === 'task_created'))).toBe(true);
    } finally {
      backend.close();
    }
  });

  it('delivers the events of a command with the next tick', () => {
    const { backend, messages } = local();
    try {
      const first = messages[0];
      if (first?.type !== 'snapshot') throw new Error('no snapshot');
      backend.send({ type: 'hire', role: 'qa' });
      expect(messages.some((m) => m.type === 'error')).toBe(false);
      // The new hire is in the world at once; the events and effects come with the next tick.
      const now = messages.at(-1);
      expect(now?.type === 'tick' && now.events.length === 0 && now.effects.length === 0).toBe(true);
      expect(lastWorld(messages).agents).toHaveLength(first.world.agents.length + 1);
      vi.advanceTimersByTime(300);
      const tick = messages.at(-1);
      expect(tick?.type).toBe('tick');
      if (tick?.type !== 'tick') return;
      expect(tick.events.some((e) => e.kind === 'hired')).toBe(true);
      expect(tick.effects.some((e) => e.kind === 'hire')).toBe(true);
      // Delivered once: the following tick does not repeat them.
      const before = messages.length;
      vi.advanceTimersByTime(300);
      const next = messages.slice(before).find((m) => m.type === 'tick');
      expect(next?.type === 'tick' && next.events.some((e) => e.kind === 'hired')).toBe(false);
    } finally {
      backend.close();
    }
  });

  it('validates commands like the server and refuses what the protocol forbids', () => {
    const { backend, messages } = local();
    try {
      const count = () => lastWorld(messages).tasks.length;
      const tasks = count();
      backend.send({ type: 'create_task', title: 'Too long', description: 'x'.repeat(4001) });
      backend.send({ type: 'create_task', title: '   ' });
      expect(messages.filter((m) => m.type === 'error' && m.message === 'invalid_command')).toHaveLength(2);
      expect(count()).toBe(tasks);

      backend.send({ type: 'create_task', title: '  Ship it  ', description: 'x'.repeat(4000) });
      expect(count()).toBe(tasks + 1);
      expect(lastWorld(messages).tasks.some((t) => t.title === 'Ship it')).toBe(true);
    } finally {
      backend.close();
    }
  });
});

describe('WsBackend', () => {
  it('stays silent after close, even when a connecting socket reports its close later', () => {
    const status: boolean[] = [];
    const backend = new WsBackend(
      'ws://test/ws',
      () => {},
      (c) => status.push(c),
    );
    const socket = FakeWebSocket.instances[0]!;
    backend.close();
    vi.advanceTimersByTime(60_000);
    expect(status).toEqual([]);
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(socket.readyState).toBe(FakeWebSocket.CLOSED);
  });

  it('reconnects with backoff after a lost connection and stops retrying once closed', () => {
    vi.spyOn(Math, 'random').mockReturnValue(1);
    const status: boolean[] = [];
    const backend = new WsBackend(
      'ws://test/ws',
      () => {},
      (c) => status.push(c),
    );
    FakeWebSocket.instances[0]!.open();
    FakeWebSocket.instances[0]!.close();
    vi.advanceTimersByTime(1);
    expect(status).toEqual([true, false]);
    vi.advanceTimersByTime(500);
    expect(FakeWebSocket.instances).toHaveLength(2);
    FakeWebSocket.instances[1]!.close();
    vi.advanceTimersByTime(1);
    backend.close();
    vi.advanceTimersByTime(60_000);
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it('passes known messages on, drops junk, and does not swallow subscriber errors', () => {
    const received: ServerMessage[] = [];
    const backend = new WsBackend(
      'ws://test/ws',
      (m) => {
        if (m.type === 'error' && m.message === 'boom') throw new Error('subscriber failed');
        received.push(m);
      },
      () => {},
    );
    try {
      const socket = FakeWebSocket.instances[0]!;
      socket.open();
      socket.receive('{broken');
      socket.receive('42');
      socket.receive('{"type":"nope"}');
      socket.receive('{"type":"error","message":"team_full"}');
      expect(received).toEqual([{ type: 'error', message: 'team_full' }]);
      expect(() => socket.receive('{"type":"error","message":"boom"}')).toThrow('subscriber failed');
    } finally {
      backend.close();
    }
  });

  it('parses only objects with a known type', () => {
    expect(parseServerMessage('null')).toBeNull();
    expect(parseServerMessage('[]')).toBeNull();
    expect(parseServerMessage('{"type":"snapshot","world":{}}')?.type).toBe('snapshot');
  });
});

describe('store', () => {
  it('keeps the local fallback connected when the abandoned socket closes late', () => {
    useGame.getState().connect();
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(useGame.getState().connected).toBe(false);
    // No server answers: the office falls back to the local simulation.
    vi.advanceTimersByTime(2500);
    expect(useGame.getState()).toMatchObject({ backend: 'local', connected: true });
    // The browser reports the close of the never-opened socket afterwards.
    vi.advanceTimersByTime(1);
    FakeWebSocket.instances[0]!.close();
    vi.advanceTimersByTime(60_000);
    expect(useGame.getState()).toMatchObject({ backend: 'local', connected: true });
  });

  it('keeps looking for the server after going local, rarely, and moves to it once it answers', () => {
    vi.spyOn(Math, 'random').mockReturnValue(1);
    useGame.getState().connect();
    vi.advanceTimersByTime(2500);
    expect(useGame.getState().backend).toBe('local');
    const localName = useGame.getState().world!.company.name;
    // Every attempt fails; the waits grow to half a minute, not the 10 s of a lost connection.
    const fail = () => {
      FakeWebSocket.instances.at(-1)!.close();
      vi.advanceTimersByTime(1);
    };
    for (let i = 0; i < 8; i++) {
      fail();
      vi.advanceTimersByTime(30_000);
    }
    const attempts = FakeWebSocket.instances.length;
    expect(attempts).toBe(9);
    fail();
    vi.advanceTimersByTime(29_000);
    expect(FakeWebSocket.instances).toHaveLength(attempts);
    vi.advanceTimersByTime(1_000);
    expect(FakeWebSocket.instances).toHaveLength(attempts + 1);
    expect(useGame.getState().backend).toBe('local');

    // The server is up now: the office moves to it and shows the server's company.
    const socket = FakeWebSocket.instances.at(-1)!;
    socket.open();
    expect(useGame.getState()).toMatchObject({ backend: 'server', connected: true });
    const world = createWorld({ seed: 21, companyName: 'Server Co' });
    socket.receive(JSON.stringify({ type: 'snapshot', rev: 4, world }));
    expect(useGame.getState().world!.company.name).toBe('Server Co');
    expect(useGame.getState().rev).toBe(4);
    // The local office saved itself and stopped: it sends nothing more.
    expect(JSON.parse(localStorage.getItem(WORLD_KEY)!).company.name).toBe(localName);
    vi.advanceTimersByTime(1000);
    expect(useGame.getState().world!.company.name).toBe('Server Co');
    useGame.getState().send({ type: 'pause' });
    expect(socket.sent).toContain(JSON.stringify({ type: 'pause' }));
  });

  it('puts the events of a local command into lastEvents', () => {
    vi.stubEnv('VITE_BACKEND', 'local');
    useGame.getState().connect();
    useGame.getState().send({ type: 'hire', role: 'developer', name: 'Grace' });
    vi.advanceTimersByTime(300);
    expect(useGame.getState().world!.agents.some((a) => a.name === 'Grace')).toBe(true);
    expect(useGame.getState().lastEvents.some((e) => e.kind === 'hired')).toBe(true);
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it('shows a refused command as a notice that goes away', () => {
    vi.stubEnv('VITE_BACKEND', 'local');
    useGame.getState().connect();
    useGame.getState().send({ type: 'create_task', title: ' ' });
    expect(useGame.getState().notice).toBe('invalid_command');
    vi.advanceTimersByTime(4000);
    expect(useGame.getState().notice).toBeNull();
  });
});

describe('store applies ticks as patches', () => {
  it('patches the world on a matching revision and asks to resync otherwise', () => {
    vi.stubEnv('VITE_BACKEND', 'server');
    useGame.getState().connect();
    const socket = FakeWebSocket.instances[0]!;
    socket.open();
    const world = createWorld({ seed: 9 });
    socket.receive(JSON.stringify({ type: 'snapshot', rev: 1, world }));
    expect(useGame.getState().rev).toBe(1);
    const patch = diff(world, { ...world, company: { ...world.company, name: 'Patched Co' } });
    socket.receive(JSON.stringify({ type: 'tick', rev: 2, base: 1, patch, events: [], effects: [] }));
    const state = useGame.getState();
    expect(state.rev).toBe(2);
    expect(state.world?.company.name).toBe('Patched Co');
    // Untouched parts of the world keep their identity across a tick.
    expect(state.world?.agents).toBe(useGame.getState().world?.agents);
    // A tick for a revision we never saw: the world stays as it is and the server is asked for a snapshot.
    socket.receive(JSON.stringify({ type: 'tick', rev: 7, base: 6, patch, events: [], effects: [] }));
    expect(useGame.getState().rev).toBe(2);
    expect(socket.sent).toContain(JSON.stringify({ type: 'resync' }));
    // More stale ticks before the snapshot comes do not ask again.
    socket.receive(JSON.stringify({ type: 'tick', rev: 8, base: 7, patch, events: [], effects: [] }));
    socket.receive(JSON.stringify({ type: 'tick', rev: 9, base: 8, patch, events: [], effects: [] }));
    const resyncs = () => socket.sent.filter((m) => m === JSON.stringify({ type: 'resync' })).length;
    expect(resyncs()).toBe(1);
    // The snapshot answers it; a later gap asks again.
    socket.receive(JSON.stringify({ type: 'snapshot', rev: 9, world }));
    expect(useGame.getState().rev).toBe(9);
    socket.receive(JSON.stringify({ type: 'tick', rev: 12, base: 11, patch, events: [], effects: [] }));
    expect(resyncs()).toBe(2);
  });
});
