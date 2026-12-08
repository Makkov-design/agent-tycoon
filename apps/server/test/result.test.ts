import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { createTask, resultUrl } from '@agent-tycoon/shared';
import { FakeAgentRunner, git } from '@agent-tycoon/core';
import { buildApp } from '../src/app';
import { GameHub } from '../src/hub';

const exec = promisify(execFile);
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

const BRANCH = 'agent-tycoon/t1-vizitka';

/** A repository whose agent branch holds a small site; `main` has none of it. */
async function repoWithSite(): Promise<{ repo: string; dataDir: string }> {
  const root = await mkdtemp(join(tmpdir(), 'agent-tycoon-result-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const repo = join(root, 'repo');
  const commit = (message: string) =>
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', message);
  await exec('git', ['init', '-q', '-b', 'main', repo]);
  await writeFile(join(repo, 'README.md'), '# Demo\n');
  await git(repo, 'add', '-A');
  await commit('init');
  await git(repo, 'checkout', '-q', '-b', BRANCH);
  await mkdir(join(repo, 'site'));
  await writeFile(
    join(repo, 'site', 'index.html'),
    '<link rel="stylesheet" href="style.css"><h1>Визитка</h1>\n',
  );
  await writeFile(join(repo, 'site', 'style.css'), 'h1 { color: navy; }\n');
  await git(repo, 'add', '-A');
  await commit('site');
  await git(repo, 'checkout', '-q', 'main');
  return { repo, dataDir: join(root, 'data') };
}

describe("a task's result in the browser", () => {
  it('serves the files committed on the branch, sandboxed away from the office', async () => {
    const { repo, dataDir } = await repoWithSite();
    const hub = new GameHub({
      seed: 3,
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner: new FakeAgentRunner({ stepMs: 0 }) },
    });
    cleanups.push(() => hub.shutdown());
    const app = await buildApp(hub);
    cleanups.push(() => app.close());
    const task = createTask(hub.world, { title: 'Сделать страницу-визитку' });
    task.branch = BRANCH;

    const page = await app.inject({ url: resultUrl(task.id, 'site/index.html') });
    expect(page.statusCode).toBe(200);
    expect(page.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(page.body).toContain('<h1>Визитка</h1>');
    // The page runs with an opaque origin, which the office's API and socket refuse.
    expect(page.headers['content-security-policy']).toMatch(/^sandbox allow-scripts/);
    expect(page.headers['content-security-policy']).not.toContain('allow-same-origin');
    expect(page.headers['x-content-type-options']).toBe('nosniff');
    const api = await app.inject({ url: '/api/world', headers: { origin: 'null' } });
    expect(api.statusCode).toBe(403);

    const css = await app.inject({ url: resultUrl(task.id, 'site/style.css') });
    expect(css.headers['content-type']).toBe('text/css; charset=utf-8');
    expect(css.body).toBe('h1 { color: navy; }\n');
    // A folder opens its index.html.
    const folder = await app.inject({ url: `/result/${task.id}/site/` });
    expect(folder.body).toContain('Визитка');
    expect(folder.headers['content-type']).toBe('text/html; charset=utf-8');

    for (const url of [
      resultUrl(task.id, 'missing.html'),
      `/result/${task.id}/site/..%2F..%2FREADME.md`,
      resultUrl('no-such-task', 'site/index.html'),
    ])
      expect((await app.inject({ url })).statusCode, url).toBe(404);
  });

  it("opens in the person's own browser, which has no token, but opens nothing else (milestone 20)", async () => {
    const { repo, dataDir } = await repoWithSite();
    const hub = new GameHub({
      seed: 3,
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner: new FakeAgentRunner({ stepMs: 0 }) },
    });
    cleanups.push(() => hub.shutdown());
    const app = await buildApp(hub, { token: 'secret-1' });
    cleanups.push(() => app.close());
    const task = createTask(hub.world, { title: 'Сделать страницу-визитку' });
    task.branch = BRANCH;
    const page = await app.inject({ url: resultUrl(task.id, 'site/index.html') });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('<h1>Визитка</h1>');
    // Only the result's own route: paths that merely start like it, or decode to the API, need it.
    for (const url of [
      '/api/world',
      `/result/${task.id}/..%2F..%2Fapi%2Fworld`,
      '/result/../api/world',
      '/%72esult',
    ])
      expect((await app.inject({ url })).statusCode, url).not.toBe(200);
    expect((await app.inject({ url: '/api/world' })).statusCode).toBe(401);
    // A page from elsewhere still cannot read it.
    const foreign = await app.inject({
      url: resultUrl(task.id, 'site/index.html'),
      headers: { origin: 'http://evil.example' },
    });
    expect(foreign.statusCode).toBe(403);
  });

  it('has nothing to show in a simulation', async () => {
    const hub = new GameHub({ seed: 1 });
    const app = await buildApp(hub);
    cleanups.push(() => app.close());
    const task = createTask(hub.world, { title: 'Demo' });
    expect((await app.inject({ url: resultUrl(task.id, 'index.html') })).statusCode).toBe(404);
  });
});
