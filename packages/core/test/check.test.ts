import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MAX_CHECK_OUTPUT } from '@agent-tycoon/shared';
import { checkEnv, detectCheckCommand, runCheckCommand } from '../src';

const dirs: string[] = [];

async function repo(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'agent-tycoon-check-'));
  dirs.push(dir);
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
  return dir;
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

const pkg = (scripts: Record<string, string>, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ name: 'x', scripts, ...extra });

describe('detectCheckCommand', () => {
  it("prefers the package's own check script, installing with its lockfile's manager", async () => {
    const dir = await repo({
      'package.json': pkg({ check: 'tsc && vitest', test: 'vitest' }),
      'pnpm-lock.yaml': '',
    });
    expect(await detectCheckCommand(dir)).toBe('pnpm install --frozen-lockfile && pnpm run check');
  });

  it('runs lint, typecheck and test in that order, skipping npm placeholder tests', async () => {
    const dir = await repo({
      'package.json': pkg({ test: 'vitest', lint: 'eslint .' }),
      'package-lock.json': '{}',
    });
    expect(await detectCheckCommand(dir)).toBe('npm ci && npm run lint && npm run test');
    const placeholder = await repo({
      'package.json': pkg(
        { test: 'echo "Error: no test specified" && exit 1' },
        { packageManager: 'yarn@4.0.0' },
      ),
    });
    expect(await detectCheckCommand(placeholder)).toBeNull();
  });

  it('installs without a frozen lockfile when the project has none', async () => {
    const npm = await repo({ 'package.json': pkg({ test: 'vitest' }) });
    expect(await detectCheckCommand(npm)).toBe('npm install --no-audit --no-fund && npm run test');
    const pnpm = await repo({ 'package.json': pkg({ test: 'vitest' }, { packageManager: 'pnpm@9.0.0' }) });
    expect(await detectCheckCommand(pnpm)).toBe('pnpm install && pnpm run test');
  });

  it('knows Rust, Go and make, and finds nothing in an empty repository', async () => {
    expect(await detectCheckCommand(await repo({ 'Cargo.toml': '' }))).toBe('cargo test');
    expect(await detectCheckCommand(await repo({ 'go.mod': '' }))).toBe('go test ./...');
    expect(await detectCheckCommand(await repo({ Makefile: 'build:\n\ttrue\ntest:\n\ttrue\n' }))).toBe(
      'make test',
    );
    expect(await detectCheckCommand(await repo({ 'README.md': '# hi' }))).toBeNull();
  });
});

describe('checkEnv', () => {
  it("keeps what tools need and none of the server's secrets", () => {
    const env = checkEnv({
      PATH: '/usr/bin',
      HOME: '/home/me',
      LC_ALL: 'C',
      HTTPS_PROXY: 'http://proxy',
      Path: 'C:\\Windows',
      ANTHROPIC_API_KEY: 'sk-secret',
      AGENT_TYCOON_TOKEN: 'token',
      AWS_SECRET_ACCESS_KEY: 'aws',
      DATABASE_URL: 'postgres://x',
    });
    expect(env).toEqual({
      PATH: '/usr/bin',
      HOME: '/home/me',
      LC_ALL: 'C',
      HTTPS_PROXY: 'http://proxy',
      Path: 'C:\\Windows',
      CI: 'true',
      FORCE_COLOR: '0',
    });
  });

  it('is all a check sees', async () => {
    const dir = await repo({});
    process.env.AGENT_TYCOON_TEST_SECRET = 'leak';
    try {
      const run = await runCheckCommand(
        dir,
        `node -e "console.log(process.env.AGENT_TYCOON_TEST_SECRET ?? 'none')"`,
      );
      expect(run.output.trim()).toBe('none');
    } finally {
      delete process.env.AGENT_TYCOON_TEST_SECRET;
    }
  });
});

describe('runCheckCommand', () => {
  it('reports the exit code and the end of the output', async () => {
    const dir = await repo({});
    const ok = await runCheckCommand(dir, 'echo all good');
    expect(ok).toMatchObject({ exitCode: 0, aborted: false });
    expect(ok.output).toContain('all good');
    const red = await runCheckCommand(dir, `node -e "console.log('x'.repeat(9000)); process.exit(3)"`);
    expect(red.exitCode).toBe(3);
    expect(red.output.length).toBeLessThanOrEqual(MAX_CHECK_OUTPUT);
  });

  it('stops a check that runs too long or is aborted, with no exit code', async () => {
    const dir = await repo({});
    const slow = await runCheckCommand(dir, `node -e "setTimeout(() => {}, 60000)"`, undefined, 300);
    expect(slow.exitCode).toBeNull();
    expect(slow.output).toContain('ran longer');
    const abort = new AbortController();
    const running = runCheckCommand(dir, `node -e "setTimeout(() => {}, 60000)"`, abort.signal);
    setTimeout(() => abort.abort(), 100);
    const stopped = await running;
    expect(stopped).toMatchObject({ exitCode: null, aborted: true });
  });
});
