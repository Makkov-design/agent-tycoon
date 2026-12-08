import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { ServerMessage } from '@agent-tycoon/shared';
import { buildApp, withoutToken } from '../src/app';
import { GameHub } from '../src/hub';
import { Store } from '../src/store';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function setup() {
  const store = new Store(':memory:');
  const hub = new GameHub({ store, seed: 1 });
  const app = await buildApp(hub);
  cleanups.push(
    () => store.close(),
    () => app.close(),
  );
  return { store, hub, app };
}

describe('http api', () => {
  it('reports health and world', async () => {
    const { app } = await setup();
    expect((await app.inject('/api/health')).json()).toMatchObject({ ok: true });
    const world = (await app.inject('/api/world')).json();
    expect(world.agents).toHaveLength(6);
  });

  it('creates tasks and validates input', async () => {
    const { app, hub } = await setup();
    const ok = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      payload: { title: 'Сверстать лендинг' },
    });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().title).toBe('Сверстать лендинг');
    expect(hub.world.tasks.at(-1)?.title).toBe('Сверстать лендинг');
    const bad = await app.inject({ method: 'POST', url: '/api/tasks', payload: { title: '' } });
    expect(bad.statusCode).toBe(400);
  });

  it('changes settings over http, refusing paths that are not repositories', async () => {
    const { app, hub } = await setup();
    const bad = await app.inject({
      method: 'POST',
      url: '/api/settings',
      payload: { repoPath: '/definitely/not/a/repo' },
    });
    expect(bad.statusCode).toBe(409);
    const ok = await app.inject({ method: 'POST', url: '/api/settings', payload: { maxParallel: 3 } });
    expect(ok.statusCode).toBe(200);
    expect(hub.world.settings.agents.maxParallel).toBe(3);
    const read = await app.inject({ method: 'GET', url: '/api/settings' });
    expect(read.json()).toMatchObject({ agents: { maxParallel: 3 } });
    const foreign = await app.inject({
      method: 'POST',
      url: '/api/settings',
      headers: { origin: 'https://evil.example' },
      payload: { repoPath: null },
    });
    expect(foreign.statusCode).toBe(403);
  });

  it('exports the world as a file and imports a save from another office', async () => {
    const { app, hub, store } = await setup();
    const other = new GameHub({ seed: 2 });
    other.handle({ type: 'rename_company', name: 'Elsewhere' });
    other.handle({ type: 'create_task', title: 'Carried over' });
    const exported = await app.inject('/api/save');
    expect(exported.statusCode).toBe(200);
    expect(exported.headers['content-disposition']).toMatch(
      /^attachment; filename="agent-tycoon-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    expect(exported.json()).toEqual(JSON.parse(JSON.stringify(hub.world)));

    const messages: ServerMessage[] = [];
    hub.subscribe((data) => messages.push(JSON.parse(data) as ServerMessage));
    const before = hub.world;
    const ok = await app.inject({
      method: 'POST',
      url: '/api/save',
      payload: JSON.stringify(other.world),
      headers: { 'content-type': 'application/json' },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ ok: true, version: hub.world.version });
    expect(hub.world.company.name).toBe('Elsewhere');
    expect(hub.world.tasks.some((t) => t.title === 'Carried over')).toBe(true);
    expect(hub.world.workspaceId).toBe(before.workspaceId);
    // The replaced office is kept; the new one is saved and sent to every client.
    expect(store.countBackups(hub.workspaceId)).toBe(1);
    expect(store.loadWorld()?.company.name).toBe('Elsewhere');
    const last = messages.at(-1);
    expect(last?.type === 'snapshot' && last.world.company.name).toBe('Elsewhere');
  });

  it('refuses a file that is not a save, or one from a newer version, and changes nothing', async () => {
    const { app, hub, store } = await setup();
    const name = hub.world.company.name;
    const post = (payload: unknown, headers: Record<string, string> = {}) =>
      app.inject({
        method: 'POST',
        url: '/api/save',
        payload: JSON.stringify(payload),
        headers: { 'content-type': 'application/json', ...headers },
      });
    const bad = await post({ hello: 'world' });
    expect(bad.statusCode).toBe(422);
    expect(bad.json()).toEqual({ error: 'save_invalid' });
    const newer = await post({ ...hub.world, version: hub.world.version + 1 });
    expect(newer.statusCode).toBe(422);
    expect(newer.json()).toEqual({ error: 'save_too_new' });
    expect((await post(hub.world, { origin: 'https://evil.example' })).statusCode).toBe(403);
    // A world of this version the office could not run is refused before it is saved.
    const broken = await post({ ...hub.world, agents: [{}], tasks: [null] });
    expect(broken.json()).toEqual({ error: 'save_invalid' });
    // Fastify's own refusals come back as codes too, never as its English messages.
    const notJson = await app.inject({
      method: 'POST',
      url: '/api/save',
      payload: '{ not json',
      headers: { 'content-type': 'application/json' },
    });
    expect(notJson.statusCode).toBe(400);
    expect(notJson.json()).toEqual({ error: 'save_invalid' });
    expect(hub.world.company.name).toBe(name);
    expect(store.countBackups()).toBe(0);
    expect(store.loadWorld()).toBeNull();
  });

  it('keeps the office as it is when the replaced world cannot be backed up', async () => {
    const store = new Store(':memory:');
    const errors: unknown[] = [];
    const hub = new GameHub({ store, seed: 5, onError: (e) => errors.push(e) });
    const app = await buildApp(hub);
    cleanups.push(
      () => store.close(),
      () => app.close(),
    );
    store.backupWorld = () => {
      throw new Error('disk full');
    };
    const res = await app.inject({
      method: 'POST',
      url: '/api/save',
      payload: JSON.stringify(new GameHub({ seed: 4 }).world),
      headers: { 'content-type': 'application/json' },
    });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'save_failed' });
    expect(hub.world.seed).toBe(5);
    expect(errors).toHaveLength(1);
  });

  it('takes a save far larger than the default request limit', async () => {
    const { app, hub } = await setup();
    const big = new GameHub({ seed: 3 });
    big.handle({ type: 'create_task', title: 'Big diff' });
    big.world.tasks.at(-1)!.diff = 'x'.repeat(3 * 1024 * 1024);
    const res = await app.inject({
      method: 'POST',
      url: '/api/save',
      payload: JSON.stringify(big.world),
      headers: { 'content-type': 'application/json' },
    });
    expect(res.statusCode).toBe(200);
    expect(hub.world.tasks.some((t) => t.title === 'Big diff')).toBe(true);
  });
});

describe('hub', () => {
  it('advances the world and persists it', async () => {
    const { hub, store } = await setup();
    const before = hub.world.clock.minutes;
    hub.start();
    hub.tick(Date.now() + 10_000);
    hub.stop();
    expect(hub.world.clock.minutes).toBeGreaterThan(before);
    expect(store.loadWorld()?.clock.minutes).toBe(hub.world.clock.minutes);
    const restored = new GameHub({ store });
    expect(restored.world.clock.minutes).toBe(hub.world.clock.minutes);
  });

  it('applies speed and pause commands', async () => {
    const { hub } = await setup();
    hub.handle({ type: 'speed', speed: 4 });
    expect(hub.world.clock.speed).toBe(4);
    hub.handle({ type: 'pause' });
    expect(hub.world.clock.paused).toBe(true);
  });
});

describe('websocket', () => {
  it('sends a snapshot on connect and accepts commands', async () => {
    const { app, hub } = await setup();
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    cleanups.push(() => ws.close());
    const messages: ServerMessage[] = [];
    const first = new Promise<ServerMessage>((resolve) =>
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as ServerMessage;
        messages.push(msg);
        if (messages.length === 1) resolve(msg);
      }),
    );
    expect((await first).type).toBe('snapshot');
    ws.send(JSON.stringify({ type: 'create_task', title: 'Добавить тёмную тему' }));
    await expect.poll(() => hub.world.tasks.some((t) => t.title === 'Добавить тёмную тему')).toBe(true);
    ws.send('not json');
    await expect.poll(() => messages.some((m) => m.type === 'error')).toBe(true);
  });
});

async function listen(app: Awaited<ReturnType<typeof setup>>['app']): Promise<number> {
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  return typeof address === 'object' && address ? address.port : 0;
}

/** Resolves with the HTTP status of the upgrade: 101 when the socket opened. */
function upgradeStatus(url: string, origin?: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, origin ? { origin } : {});
    ws.on('open', () => {
      ws.close();
      resolve(101);
    });
    ws.on('unexpected-response', (_req, res) => {
      resolve(res.statusCode ?? 0);
      ws.terminate();
    });
    ws.on('error', reject);
  });
}

describe('origin guard', () => {
  it('refuses foreign browser origins and rebinding hosts on the api', async () => {
    const { app } = await setup();
    const get = (headers: Record<string, string>) => app.inject({ url: '/api/world', headers });
    expect((await get({})).statusCode).toBe(200);
    // The Vite proxy keeps the page's Host, so the dev page is same-origin.
    expect((await get({ host: 'localhost:5173', origin: 'http://localhost:5173' })).statusCode).toBe(200);
    expect((await get({ host: '127.0.0.1:8787', origin: 'http://127.0.0.1:8787' })).statusCode).toBe(200);
    expect((await get({ origin: 'https://evil.example' })).statusCode).toBe(403);
    expect((await get({ origin: 'null' })).statusCode).toBe(403);
    // DNS rebinding: evil.example resolves to 127.0.0.1, so the page is "same origin" with itself.
    const rebound = await get({ host: 'evil.example:8787', origin: 'http://evil.example:8787' });
    expect(rebound.statusCode).toBe(403);
    const post = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      headers: { origin: 'https://evil.example' },
      payload: { title: 'rm -rf' },
    });
    expect(post.statusCode).toBe(403);
  });

  it('cannot be walked around with an encoded or doubled path', async () => {
    const { app, hub } = await setup();
    const foreign = { origin: 'https://evil.example' };
    const tasks = hub.world.tasks.length;
    // The router decodes these to the API's own routes.
    expect((await app.inject({ url: '/%61pi/world', headers: foreign })).statusCode).toBe(403);
    expect((await app.inject({ url: '/%61pi/world' })).statusCode).toBe(200);
    const post = await app.inject({
      method: 'POST',
      url: '/%61pi/tasks',
      headers: foreign,
      payload: { title: 'rm -rf' },
    });
    expect(post.statusCode).toBe(403);
    expect((await app.inject({ url: '//api/world', headers: foreign })).statusCode).toBe(403);
    const rebound = { host: 'evil.example:8787' };
    expect((await app.inject({ url: '/%61pi/settings', headers: rebound })).statusCode).toBe(403);
    expect(hub.world.tasks).toHaveLength(tasks);
  });

  it('serves the office page to itself and refuses a rebinding host', async () => {
    const webDir = mkdtempSync(join(tmpdir(), 'at-web-'));
    writeFileSync(join(webDir, 'index.html'), '<!doctype html><title>Office</title>');
    const store = new Store(':memory:');
    const app = await buildApp(new GameHub({ store, seed: 1 }), { webDir });
    cleanups.push(
      () => rmSync(webDir, { recursive: true, force: true }),
      () => store.close(),
      () => app.close(),
    );
    expect((await app.inject({ url: '/', headers: { host: '127.0.0.1:8787' } })).statusCode).toBe(200);
    expect((await app.inject({ url: '/office', headers: { host: 'localhost:8787' } })).statusCode).toBe(200);
    expect((await app.inject({ url: '/', headers: { host: 'evil.example:8787' } })).statusCode).toBe(403);
  });

  it('serves the page and its files without the token, and nothing of the office (milestone 20)', async () => {
    const webDir = mkdtempSync(join(tmpdir(), 'at-web-'));
    writeFileSync(join(webDir, 'index.html'), '<!doctype html><title>Office</title>');
    writeFileSync(join(webDir, 'app.js'), 'console.log(1)');
    const store = new Store(':memory:');
    const app = await buildApp(new GameHub({ store, seed: 1 }), { webDir, token: 'secret-1' });
    cleanups.push(
      () => rmSync(webDir, { recursive: true, force: true }),
      () => store.close(),
      () => app.close(),
    );
    const get = (url: string, headers: Record<string, string> = {}) =>
      app.inject({ url, headers: { host: '127.0.0.1:8787', ...headers } });
    // The page opened with the token keeps it itself: no cookie, no redirect.
    const page = await get('/?token=secret-1');
    expect(page.statusCode).toBe(200);
    expect(page.headers['set-cookie']).toBeUndefined();
    expect((await get('/office')).body).toContain('<title>Office</title>');
    expect((await get('/app.js')).statusCode).toBe(200);
    // The API and the WebSocket need it, however the path is spelled, and reading only.
    for (const url of ['/api/world', '/%61pi/world', '/api/settings', '/ws', '/api/save'])
      expect((await get(url)).statusCode, url).toBe(401);
    expect(
      (await app.inject({ method: 'POST', url: '/app.js', headers: { host: '127.0.0.1:8787' } })).statusCode,
    ).toBe(401);
    expect((await get('/api/world', { authorization: 'Bearer secret-1' })).statusCode).toBe(200);
    // A path that is nothing is a 404 either way.
    expect((await get('/api/nothing')).statusCode).toBe(404);
  });

  it('accepts its own origin when listening on a public interface, with the token', async () => {
    const store = new Store(':memory:');
    const hub = new GameHub({ store, seed: 1 });
    const app = await buildApp(hub, { host: '0.0.0.0', token: 'secret-1' });
    cleanups.push(
      () => store.close(),
      () => app.close(),
    );
    const get = (headers: Record<string, string>, url = '/api/health') => app.inject({ url, headers });
    const lan = '192.168.1.5:8787';
    const auth = { authorization: 'Bearer secret-1' };
    expect((await get({ host: lan, origin: `http://${lan}`, ...auth })).statusCode).toBe(200);
    expect((await get({ host: lan, origin: 'http://evil.example', ...auth })).statusCode).toBe(403);
    // Anyone else on the network, or a rebinding page with the server's own name, has no token.
    expect((await get({ host: lan })).statusCode).toBe(401);
    expect((await get({ host: lan, authorization: 'Bearer secret-2' })).statusCode).toBe(401);
    // The WebSocket carries it in its address: a browser's cannot send headers.
    expect((await get({ host: lan }, '/api/health?token=secret-1')).statusCode).toBe(200);
    // Never as a cookie: one for this host would reach its every port, a project's dev server
    // included (milestone 20).
    expect((await get({ host: lan }, '/?token=secret-1')).headers['set-cookie']).toBeUndefined();
    expect((await get({ host: lan, cookie: 'agent_tycoon_token=secret-1' })).statusCode).toBe(401);
    expect(withoutToken('/ws?token=secret-1&x=1')).toBe('/ws?x=1');
  });

  it('will not listen beyond this computer without a token', async () => {
    const store = new Store(':memory:');
    cleanups.push(() => store.close());
    const hub = new GameHub({ store, seed: 1 });
    await expect(buildApp(hub, { host: '0.0.0.0' })).rejects.toThrow(/AGENT_TYCOON_TOKEN/);
    const app = await buildApp(hub, { host: 'localhost' });
    await app.close();
  });

  it('trusts only the origins it was given, not every page on this computer', async () => {
    const { app } = await setup();
    const get = (origin: string) =>
      app.inject({ url: '/api/health', headers: { host: '127.0.0.1:8787', origin } });
    // No port is trusted by default: the project the agents work on may run its own dev server here.
    expect((await get('http://localhost:5173')).statusCode).toBe(403);
    expect((await get('http://127.0.0.1:4173')).statusCode).toBe(403);
    expect((await get('http://localhost:3000')).statusCode).toBe(403);
    const store = new Store(':memory:');
    const listed = await buildApp(new GameHub({ store, seed: 1 }), {
      allowedOrigins: ['http://localhost:5173'],
    });
    cleanups.push(
      () => store.close(),
      () => listed.close(),
    );
    const from = (origin: string) =>
      listed.inject({ url: '/api/health', headers: { host: '127.0.0.1:8787', origin } });
    expect((await from('http://localhost:5173')).statusCode).toBe(200);
    expect((await from('http://localhost:3000')).statusCode).toBe(403);
  });

  it('refuses a websocket from a foreign origin and accepts the same origin', async () => {
    const { app } = await setup();
    const port = await listen(app);
    const url = `ws://127.0.0.1:${port}/ws`;
    expect(await upgradeStatus(url, 'https://evil.example')).toBe(403);
    expect(await upgradeStatus(url, `http://127.0.0.1:${port}`)).toBe(101);
    expect(await upgradeStatus(url)).toBe(101);
    // `/%77s` is `/ws` to the router.
    expect(await upgradeStatus(`ws://127.0.0.1:${port}/%77s`, 'https://evil.example')).toBe(403);
  });
});

describe('task endpoint', () => {
  it('only ever creates tasks', async () => {
    const { app, hub } = await setup();
    const agents = hub.world.agents.length;
    const res = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      payload: { type: 'fire', agentId: hub.world.agents[0]!.id, title: 'Sneaky' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().title).toBe('Sneaky');
    expect(hub.world.agents).toHaveLength(agents);
  });
});

describe('broadcasts', () => {
  it('serializes once per message and delivers command events with the next tick', async () => {
    const { hub } = await setup();
    const a: string[] = [];
    const b: string[] = [];
    hub.subscribe((data) => a.push(data));
    hub.subscribe((data) => b.push(data));
    expect(JSON.parse(a[0]!).type).toBe('snapshot');
    hub.handle({ type: 'create_task', title: 'Heard by everyone' });
    hub.tick(1000);
    const tick = JSON.parse(a.at(-1)!) as ServerMessage;
    expect(tick.type).toBe('tick');
    if (tick.type === 'tick') expect(tick.events.map((e) => e.kind)).toContain('task_created');
    // Every client got the very same string.
    expect(a.at(-1)).toBe(b.at(-1));
    hub.tick(2000);
    const next = JSON.parse(a.at(-1)!) as ServerMessage;
    if (next.type === 'tick') expect(next.events.map((e) => e.kind)).not.toContain('task_created');
  });

  it('keeps ticking and broadcasting when saving fails', async () => {
    const store = new Store(':memory:');
    cleanups.push(() => store.close());
    const errors: unknown[] = [];
    const hub = new GameHub({ store, seed: 1, saveEveryMs: 0, onError: (e) => errors.push(e) });
    store.saveWorld = () => {
      throw new Error('SQLITE_BUSY');
    };
    const seen: string[] = [];
    hub.subscribe((data) => seen.push(data));
    expect(() => hub.tick(1000)).not.toThrow();
    hub.tick(2000);
    expect(seen.filter((d) => d.startsWith('{"type":"tick"'))).toHaveLength(2);
    expect(errors).toHaveLength(2);
  });
});
