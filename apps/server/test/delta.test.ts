import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { applyPatch, deepEqual, PROTOCOL_VERSION } from '@agent-tycoon/shared';
import type { ServerMessage, World } from '@agent-tycoon/shared';
import { GameHub } from '../src/hub';
import { buildApp } from '../src/app';

const hubs: GameHub[] = [];
afterEach(() => {
  for (const hub of hubs.splice(0)) hub.stop();
});

/** A client that keeps its world the way the browser does: snapshots replace, ticks patch. */
class Mirror {
  world: World | null = null;
  rev = -1;
  resyncs = 0;
  messages: ServerMessage[] = [];
  constructor(private hub: GameHub) {}
  receive = (data: string) => {
    const message = JSON.parse(data) as ServerMessage;
    this.messages.push(message);
    if (message.type === 'snapshot') {
      this.world = message.world;
      this.rev = message.rev;
    } else if (message.type === 'tick') {
      if (!this.world || this.rev !== message.base) {
        this.resyncs += 1;
        this.receive(this.hub.snapshotJson());
        return;
      }
      this.world = applyPatch(this.world, message.patch);
      this.rev = message.rev;
    }
  };
}

const strip = (world: World): World => JSON.parse(JSON.stringify(world)) as World;

describe('delta protocol', () => {
  it('rebuilds the world from patches tick after tick and across commands', () => {
    const hub = new GameHub({ seed: 3 });
    hubs.push(hub);
    const client = new Mirror(hub);
    hub.subscribe(client.receive);
    expect(client.messages[0]?.type).toBe('snapshot');
    for (let i = 1; i <= 120; i++) {
      if (i === 10) hub.handle({ type: 'create_task', title: 'Patched in' });
      if (i === 40) hub.handle({ type: 'hire', role: 'qa' });
      if (i === 70) hub.handle({ type: 'speed', speed: 4 });
      hub.tick(i * 1000);
      expect(deepEqual(client.world, strip(hub.world))).toBe(true);
    }
    expect(client.resyncs).toBe(0);
    const ticks = client.messages.filter((m) => m.type === 'tick');
    expect(ticks.length).toBeGreaterThan(100);
    // Patches are a small fraction of the world they describe.
    const bytes = ticks.reduce((sum, m) => sum + JSON.stringify(m).length, 0) / ticks.length;
    expect(bytes).toBeLessThan(JSON.stringify(hub.world).length / 5);
    expect(client.world?.tasks.some((t) => t.title === 'Patched in')).toBe(true);
  });

  it('sends nothing while the office is paused and unchanged', () => {
    const hub = new GameHub({ seed: 3 });
    hubs.push(hub);
    const client = new Mirror(hub);
    hub.subscribe(client.receive);
    hub.handle({ type: 'pause' });
    const before = client.messages.length;
    hub.tick(1000);
    hub.tick(2000);
    expect(client.messages.length).toBe(before);
    hub.handle({ type: 'resume' });
    hub.tick(3000);
    expect(client.messages.length).toBeGreaterThan(before);
    expect(deepEqual(client.world, strip(hub.world))).toBe(true);
  });

  it('gives a late client a snapshot that matches what the others were patched to', () => {
    const hub = new GameHub({ seed: 4 });
    hubs.push(hub);
    const first = new Mirror(hub);
    hub.subscribe(first.receive);
    for (let i = 1; i <= 5; i++) hub.tick(i * 1000);
    // The world moves between ticks (as real agents do); the newcomer's snapshot must include it.
    hub.world.company.name = 'Changed between ticks';
    const second = new Mirror(hub);
    hub.subscribe(second.receive);
    expect(second.world?.company.name).toBe('Changed between ticks');
    expect(first.world?.company.name).toBe('Changed between ticks');
    expect(first.rev).toBe(second.rev);
    hub.tick(6000);
    expect(deepEqual(first.world, second.world)).toBe(true);
  });

  it('answers resync with a snapshot over the WebSocket', async () => {
    const hub = new GameHub({ seed: 5 });
    hubs.push(hub);
    const app = await buildApp(hub);
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const messages: ServerMessage[] = [];
    ws.on('message', (raw) => messages.push(JSON.parse(raw.toString()) as ServerMessage));
    try {
      await new Promise((resolve) => ws.once('open', resolve));
      await expect.poll(() => messages.length).toBe(1);
      expect(messages[0]?.type).toBe('snapshot');
      hub.tick(1000);
      ws.send(JSON.stringify({ type: 'resync' }));
      await expect.poll(() => messages.length).toBe(3);
      expect(messages[1]?.type).toBe('tick');
      expect(messages[2]?.type).toBe('snapshot');
      const last = messages.at(-1);
      if (last?.type === 'snapshot') expect(last.rev).toBeGreaterThanOrEqual(2);
    } finally {
      ws.close();
      await app.close();
    }
  });

  it('reports the protocol version on the health endpoint', async () => {
    const hub = new GameHub({ seed: 6 });
    hubs.push(hub);
    const app = await buildApp(hub);
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.json().protocol).toBe(PROTOCOL_VERSION);
    await app.close();
  });
});
