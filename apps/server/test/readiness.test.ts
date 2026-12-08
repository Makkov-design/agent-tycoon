import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeAgentRunner, git, hasCommits } from '@agent-tycoon/core';
import type { Readiness } from '@agent-tycoon/shared';
import { buildApp } from '../src/app';
import { GameHub } from '../src/hub';
import { ReadinessService } from '../src/readiness';
import type { ReadinessOptions } from '../src/readiness';
import { Store } from '../src/store';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

/**
 * A stand-in for the Claude Code binary: `auth status --json` reads the sign-in from a file next
 * to it, and `auth login` prints its page, waits for a code on stdin and signs in on `good`.
 */
const FAKE_CLAUDE = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const state = path.join(__dirname, 'signed-in');
const [, , cmd, sub] = process.argv;
if (cmd === 'auth' && sub === 'status') {
  const loggedIn = fs.existsSync(state);
  console.log(JSON.stringify({ loggedIn, authMethod: loggedIn ? 'claude.ai' : 'none' }, null, 2));
  process.exit(loggedIn ? 0 : 1);
}
if (cmd === 'auth' && sub === 'login') {
  console.log('Opening browser to sign in…');
  console.log("If the browser didn't open, visit: https://claude.example/oauth?code=true");
  process.stdout.write('Paste code here if prompted > ');
  process.stdin.once('data', (data) => {
    if (String(data).trim() === 'good') {
      fs.writeFileSync(state, '1');
      console.log('Login successful.');
      process.exit(0);
    }
    console.error('Login failed: Request failed with status code 400');
    process.exit(1);
  });
}
`;

/** A stand-in for the GitHub CLI's device sign-in. */
const FAKE_GH = `#!/usr/bin/env node
const [, , cmd, sub] = process.argv;
if (cmd === 'auth' && sub === 'login') {
  console.log('! First copy your one-time code: 1A2B-3C4D');
  console.log('Open this URL to continue in your web browser: https://github.com/login/device');
  setTimeout(() => process.exit(0), 60000);
} else {
  process.exit(0);
}
`;

async function setup(extra: Partial<ReadinessOptions> = {}) {
  const root = await mkdtemp(join(tmpdir(), 'agent-tycoon-readiness-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const dataDir = join(root, 'data');
  const bin = join(root, 'bin');
  await mkdir(bin, { recursive: true });
  const claude = join(bin, 'claude');
  await writeFile(claude, FAKE_CLAUDE);
  await chmod(claude, 0o755);
  const store = new Store(':memory:');
  const hub = new GameHub({
    store,
    seed: 3,
    agentFactory: (settings) => ({
      repoPath: settings.repoPath!,
      dataDir,
      runner: new FakeAgentRunner({ stepMs: 0 }),
      maxParallel: 1,
      push: false,
      openPr: false,
    }),
  });
  const service = new ReadinessService({
    hub,
    dataDir,
    apiKey: () => null,
    claudeBinary: claude,
    github: () => Promise.resolve('no_gh'),
    ...extra,
  });
  const app = await buildApp(hub, { readiness: service });
  cleanups.push(
    () => store.close(),
    () => app.close(),
    () => service.close(),
    () => hub.shutdown(),
  );
  const get = async () => (await app.inject('/api/readiness')).json() as Readiness;
  const post = (url: string, payload?: object) =>
    app.inject({ method: 'POST', url: `/api/readiness${url}`, ...(payload ? { payload } : {}) });
  return { root, dataDir, bin, hub, service, app, get, post };
}

const posix = process.platform !== 'win32';

/** Waits until `ready` says so (a sign-in program answers in its own time). */
async function until(ready: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (await ready()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('timed out');
}

describe.runIf(posix)('readiness', () => {
  it('says what is missing on a fresh computer, without touching the world', async () => {
    const { get, hub } = await setup();
    const before = JSON.stringify(hub.world.settings);
    const readiness = await get();
    expect(readiness.git.ok).toBe(true);
    expect(readiness.git.version).toMatch(/\d+\.\d+/);
    expect(readiness.claude).toMatchObject({ ok: false, auth: 'subscription', problem: 'signed_out' });
    expect(readiness.project).toMatchObject({ ok: false, path: null, problem: 'none' });
    expect(readiness.github).toMatchObject({ ok: false, problem: 'no_gh' });
    expect(readiness.picker).toBe(false);
    expect(JSON.stringify(hub.world.settings)).toBe(before);
  });

  it('creates the sandbox with a first commit and moves the agents there', async () => {
    const { post, hub, dataDir } = await setup();
    const res = await post('/sandbox');
    expect(res.statusCode).toBe(200);
    const sandbox = join(dataDir, 'sandbox');
    expect(hub.world.settings).toMatchObject({ mode: 'real', repoPath: sandbox, repoName: 'sandbox' });
    expect(await hasCommits(sandbox)).toBe(true);
    expect(existsSync(join(sandbox, 'README.md'))).toBe(true);
    expect((res.json() as Readiness).project).toMatchObject({ ok: true, sandbox: true, problem: null });
    // A second time it is used as it is: still one commit.
    expect((await post('/sandbox')).statusCode).toBe(200);
    expect(await git(sandbox, 'rev-list', '--count', 'HEAD')).toBe('1');
  });

  it('makes a folder without Git a project only with the owner’s yes', async () => {
    const { post, root, hub } = await setup();
    const folder = join(root, 'my-site');
    await mkdir(folder);
    await writeFile(join(folder, 'index.html'), '<h1>Hi</h1>\n');
    await writeFile(join(folder, '.env'), 'SECRET=1\n');

    const asked = await post('/project', { path: folder });
    expect(asked.statusCode).toBe(409);
    expect(asked.json()).toEqual({ error: 'needs_prepare' });
    expect(existsSync(join(folder, '.git'))).toBe(false);

    const done = await post('/project', { path: folder, prepare: true });
    expect(done.statusCode).toBe(200);
    expect(hub.world.settings).toMatchObject({ mode: 'real', repoPath: folder });
    const files = (await git(folder, 'ls-files')).split('\n');
    // The page went in; the secret stayed out, kept so by the .gitignore the game wrote.
    expect(files).toEqual(['.gitignore', 'index.html']);
    expect(await readFile(join(folder, '.gitignore'), 'utf8')).toContain('.env');
    expect(await git(folder, 'branch', '--show-current')).toBe('main');
  });

  it('gives a repository without a commit its first one, keeping its own .gitignore', async () => {
    const { post, root } = await setup();
    const folder = join(root, 'empty-repo');
    await mkdir(folder);
    await git(folder, 'init', '-q', '-b', 'trunk');
    await writeFile(join(folder, '.gitignore'), 'secret.txt\n');
    await writeFile(join(folder, 'secret.txt'), 'x');
    await writeFile(join(folder, 'app.js'), 'console.log(1)\n');
    expect((await post('/project', { path: folder })).json()).toEqual({ error: 'needs_prepare' });
    const done = await post('/project', { path: folder, prepare: true });
    expect((done.json() as Readiness).project).toMatchObject({ ok: true, path: folder });
    expect((await git(folder, 'ls-files')).split('\n')).toEqual(['.gitignore', 'app.js']);
    expect(await readFile(join(folder, '.gitignore'), 'utf8')).toBe('secret.txt\n');
    expect(await git(folder, 'branch', '--show-current')).toBe('trunk');
  });

  it('never makes a repository of the game’s data or of a missing folder', async () => {
    const { post, dataDir, root, hub } = await setup();
    await mkdir(dataDir, { recursive: true });
    expect((await post('/project', { path: dataDir, prepare: true })).json()).toEqual({
      error: 'folder_unsafe',
    });
    // A folder holding the data folder is refused too.
    expect((await post('/project', { path: root, prepare: true })).json()).toEqual({
      error: 'folder_unsafe',
    });
    expect((await post('/project', { path: join(root, 'nope'), prepare: true })).json()).toEqual({
      error: 'folder_missing',
    });
    // A link to the data folder is the data folder.
    const link = join(root, 'link');
    await symlink(dataDir, link);
    expect((await post('/project', { path: link, prepare: true })).json()).toEqual({
      error: 'folder_unsafe',
    });
    expect(existsSync(join(dataDir, '.git'))).toBe(false);
    expect(hub.world.settings.mode).toBe('sim');
  });

  it('reports a project saved last time that is gone, until another is chosen', async () => {
    const { get, post } = await setup({ lostRepo: '/gone/project' });
    expect((await get()).project).toMatchObject({ ok: false, path: '/gone/project', problem: 'lost' });
    await post('/sandbox');
    expect((await get()).project).toMatchObject({ ok: true, problem: null });
  });

  it('signs in to Claude with the code the sign-in page showed, then lets paused agents go on', async () => {
    const { post, service, hub } = await setup();
    hub.world.agentPause = {
      kind: 'auth',
      resumeAt: Date.now() + 60_000,
      exact: false,
      since: 0,
      detail: null,
    };
    const started = (await post('/claude/sign-in')).json() as Readiness;
    expect(started.claude.signIn).toMatchObject({ state: 'running', error: null });
    // The page appears once the program printed it.
    await until(async () => (await service.check(true)).claude.signIn?.url != null);
    expect((await service.check(true)).claude.signIn?.url).toBe('https://claude.example/oauth?code=true');

    expect((await post('/claude/code', { code: 'good' })).statusCode).toBe(200);
    await until(async () => (await service.check(true)).claude.ok);
    expect((await service.check(true)).claude).toMatchObject({ ok: true, problem: null, signIn: null });
    expect(hub.world.agentPause).toBeNull();
  });

  it('shows why a Claude sign-in failed', async () => {
    const { post, service } = await setup();
    await post('/claude/sign-in');
    await until(async () => (await service.check(true)).claude.signIn?.url != null);
    await post('/claude/code', { code: 'bad' });
    await until(async () => (await service.check(true)).claude.signIn?.state === 'failed');
    expect((await service.check(true)).claude).toMatchObject({
      ok: false,
      signIn: { state: 'failed', error: 'Login failed: Request failed with status code 400' },
    });
    // Typing into a sign-in that has ended is refused.
    expect((await post('/claude/code', { code: 'good' })).json()).toEqual({ error: 'no_sign_in' });
  });

  it('refuses a Claude sign-in when the agents sign in by key', async () => {
    const { post, hub, get } = await setup();
    await hub.configure({ type: 'configure', auth: 'apiKey' });
    expect((await post('/claude/sign-in')).json()).toEqual({ error: 'not_subscription' });
    expect((await get()).claude).toMatchObject({ ok: false, auth: 'apiKey', problem: 'no_key' });
  });

  it('shows GitHub’s one-time code and page for the device sign-in, and cancels it', async () => {
    const { root } = await setup();
    const gh = join(root, 'bin', 'gh');
    await writeFile(gh, FAKE_GH);
    await chmod(gh, 0o755);
    const { post, service } = await setup({ gh, github: () => Promise.resolve('signed_out') });
    expect((await post('/github/sign-in')).statusCode).toBe(200);
    await until(async () => (await service.check(true)).github.signIn?.code != null);
    expect((await service.check(true)).github).toMatchObject({
      ok: false,
      problem: 'signed_out',
      signIn: { state: 'running', code: '1A2B-3C4D', url: 'https://github.com/login/device' },
    });
    const cancelled = (await post('/github/cancel')).json() as Readiness;
    expect(cancelled.github.signIn).toMatchObject({ state: 'failed', error: 'cancelled' });
  });

  it('asks the desktop shell for a folder and says what it is', async () => {
    const { root } = await setup();
    const folder = join(root, 'picked');
    await mkdir(folder);
    const { post, get } = await setup({ pickFolder: () => Promise.resolve(folder) });
    expect((await get()).picker).toBe(true);
    expect((await post('/pick')).json()).toEqual({ folder: { path: folder, state: 'no_git' } });
    const cancelled = await setup({ pickFolder: () => Promise.resolve(null) });
    expect((await cancelled.post('/pick')).json()).toEqual({ folder: null });
    const none = await setup();
    expect((await none.post('/pick')).json()).toEqual({ error: 'no_picker' });
  });

  it('is behind the same origin checks as the rest of the API', async () => {
    const { app } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: '/api/readiness/sandbox',
      headers: { origin: 'https://evil.example' },
    });
    expect(res.statusCode).toBe(403);
  });
});
