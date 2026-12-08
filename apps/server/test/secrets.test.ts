import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GameHub } from '../src/hub';
import { FileSecrets } from '../src/secrets';

const KEY = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789';
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function dir(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'agent-tycoon-secrets-'));
  cleanups.push(() => rm(path, { recursive: true, force: true }));
  return path;
}

describe('the API key', () => {
  it('is kept in a file of its own, readable by this user only, and the environment wins', async () => {
    const data = await dir();
    const secrets = new FileSecrets(data, {});
    expect([secrets.apiKey(), secrets.apiKeySource()]).toEqual([null, null]);
    secrets.setApiKey(KEY);
    expect([secrets.apiKey(), secrets.apiKeySource()]).toEqual([KEY, 'saved']);
    if (process.platform !== 'win32')
      expect((await stat(join(data, 'secrets.json'))).mode & 0o777).toBe(0o600);
    // A restart reads it back.
    expect(new FileSecrets(data, {}).apiKey()).toBe(KEY);
    const env = new FileSecrets(data, { ANTHROPIC_API_KEY: 'sk-ant-from-env' });
    expect([env.apiKey(), env.apiKeySource()]).toEqual(['sk-ant-from-env', 'env']);
    secrets.setApiKey(null);
    expect(new FileSecrets(data, {}).apiKeySource()).toBeNull();
    // A file left over from an interrupted save is replaced, not written into.
    await writeFile(join(data, 'secrets.json.tmp'), 'old', { mode: 0o644 });
    secrets.setApiKey(KEY);
    expect(new FileSecrets(data, {}).apiKey()).toBe(KEY);
    await writeFile(join(data, 'secrets.json'), '{broken');
    expect(new FileSecrets(data, {}).apiKey()).toBeNull();
  });

  it('is set from the settings without ever entering the world', async () => {
    const data = await dir();
    const secrets = new FileSecrets(data, {});
    const hub = new GameHub({ seed: 1, secrets });
    cleanups.push(() => hub.shutdown());
    expect(hub.world.settings.apiKeySource).toBeNull();
    expect(hub.handle({ type: 'set_api_key', key: KEY })).toBeNull();
    expect(hub.world.settings.apiKeySource).toBe('saved');
    expect(JSON.stringify(hub.world)).not.toContain(KEY);
    expect(hub.snapshotJson()).not.toContain(KEY);
    expect(JSON.parse(await readFile(join(data, 'secrets.json'), 'utf8'))).toEqual({ apiKey: KEY });
    expect(hub.handle({ type: 'set_api_key', key: null })).toBeNull();
    expect(hub.world.settings.apiKeySource).toBeNull();

    const fromEnv = new GameHub({ seed: 1, secrets: new FileSecrets(data, { ANTHROPIC_API_KEY: KEY }) });
    cleanups.push(() => fromEnv.shutdown());
    expect(fromEnv.world.settings.apiKeySource).toBe('env');
    expect(fromEnv.handle({ type: 'set_api_key', key: KEY })).toBe('key_from_env');
    const bare = new GameHub({ seed: 1 });
    cleanups.push(() => bare.shutdown());
    expect(bare.handle({ type: 'set_api_key', key: KEY })).toBe('needs_server');
  });

  it('ends a sign-in pause only when the agents sign in with a key', async () => {
    const data = await dir();
    const hub = new GameHub({ seed: 1, secrets: new FileSecrets(data, {}) });
    cleanups.push(() => hub.shutdown());
    const pause = {
      kind: 'auth' as const,
      resumeAt: Date.now() + 3_600_000,
      exact: false,
      since: Date.now(),
      detail: null,
    };
    // On a subscription the key is not used: the pause waits for the Claude login.
    hub.world.agentPause = { ...pause };
    expect(hub.handle({ type: 'set_api_key', key: KEY })).toBeNull();
    expect(hub.world.agentPause).not.toBeNull();
    hub.world.settings.agents.auth = 'apiKey';
    expect(hub.handle({ type: 'set_api_key', key: KEY })).toBeNull();
    expect(hub.world.agentPause).toBeNull();
  });
});

describe("the server's own token (milestone 20)", () => {
  it('is made once for a server started by hand and kept beside the key', async () => {
    const data = await dir();
    const secrets = new FileSecrets(data, {});
    const token = secrets.serverToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    // The same one after a restart, so a signed-in browser stays signed in.
    expect(new FileSecrets(data, {}).serverToken()).toBe(token);
    // Saving or forgetting the key keeps the token, and the other way round.
    secrets.setApiKey(KEY);
    expect(new FileSecrets(data, {}).serverToken()).toBe(token);
    expect(new FileSecrets(data, {}).apiKey()).toBe(KEY);
    secrets.setApiKey(null);
    expect(JSON.parse(await readFile(join(data, 'secrets.json'), 'utf8'))).toEqual({ serverToken: token });
    if (process.platform !== 'win32')
      expect((await stat(join(data, 'secrets.json'))).mode & 0o777).toBe(0o600);
    // Another data folder, another token.
    expect(new FileSecrets(await dir(), {}).serverToken()).not.toBe(token);
  });
});
