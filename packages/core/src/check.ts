import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MAX_CHECK_OUTPUT } from '@agent-tycoon/shared';

/** What one run of a check command came to. */
export interface CheckRun {
  /** The exit code; null when it timed out, was stopped or could not start. */
  exitCode: number | null;
  /** The end of what it printed, stdout and stderr together, at most `MAX_CHECK_OUTPUT` characters. */
  output: string;
  durationMs: number;
  /** Stopped from outside (the task was cancelled, the server stops): says nothing about the work. */
  aborted: boolean;
}

/** A check runs at most this long; a hanging test run must not hold the task for good. */
export const CHECK_TIMEOUT_MS = 15 * 60_000;

/** How much output is kept while it runs; only the end is stored. */
const KEEP_BYTES = 64 * 1024;

/** npm's placeholder `test` script, which only fails. */
const NPM_PLACEHOLDER = /no test specified/;

/**
 * The check command a repository's own files suggest, for `dir` (a checkout): a `package.json`
 * gives its `check` script, or else its `lint`, `typecheck` and `test` scripts in that order,
 * each after installing the dependencies with the project's package manager (an agent's
 * workspace starts without them; see `install`). Then `cargo test`, `go test ./...` and `make test`. Null
 * when nothing fits.
 */
export async function detectCheckCommand(dir: string): Promise<string | null> {
  const pkg = await readJson(join(dir, 'package.json'));
  if (pkg) {
    const scripts = isRecord(pkg.scripts) ? pkg.scripts : {};
    const has = (name: string) =>
      typeof scripts[name] === 'string' && !(name === 'test' && NPM_PLACEHOLDER.test(scripts[name]));
    const names = has('check') ? ['check'] : ['lint', 'typecheck', 'test'].filter(has);
    if (names.length > 0) {
      const pm = packageManager(dir, pkg);
      return [install(dir, pm), ...names.map((n) => `${pm} run ${n}`)].join(' && ');
    }
  }
  if (existsSync(join(dir, 'Cargo.toml'))) return 'cargo test';
  if (existsSync(join(dir, 'go.mod'))) return 'go test ./...';
  const makefile = await readFile(join(dir, 'Makefile'), 'utf8').catch(() => '');
  if (/^test\s*:/m.test(makefile)) return 'make test';
  return null;
}

type PackageManager = 'pnpm' | 'yarn' | 'bun' | 'npm';

/** Each package manager's lockfiles. */
const LOCKFILES: Record<PackageManager, string[]> = {
  pnpm: ['pnpm-lock.yaml'],
  yarn: ['yarn.lock'],
  bun: ['bun.lockb', 'bun.lock'],
  npm: ['package-lock.json', 'npm-shrinkwrap.json'],
};

/**
 * With a lockfile, installs exactly what it says, never rewriting it. Without one a plain
 * install (a frozen one refuses to run); whatever it writes is scrubbed after the check.
 */
const INSTALL: Record<PackageManager, { locked: string; unlocked: string }> = {
  pnpm: { locked: 'pnpm install --frozen-lockfile', unlocked: 'pnpm install' },
  yarn: { locked: 'yarn install --frozen-lockfile', unlocked: 'yarn install' },
  bun: { locked: 'bun install --frozen-lockfile', unlocked: 'bun install' },
  npm: { locked: 'npm ci', unlocked: 'npm install --no-audit --no-fund' },
};

function install(dir: string, pm: PackageManager): string {
  const locked = LOCKFILES[pm].some((name) => existsSync(join(dir, name)));
  return locked ? INSTALL[pm].locked : INSTALL[pm].unlocked;
}

function packageManager(dir: string, pkg: Record<string, unknown>): PackageManager {
  const declared = typeof pkg.packageManager === 'string' ? pkg.packageManager.split('@')[0] : '';
  if (declared === 'pnpm' || declared === 'yarn' || declared === 'bun' || declared === 'npm') return declared;
  for (const pm of ['pnpm', 'yarn', 'bun'] as const)
    if (LOCKFILES[pm].some((name) => existsSync(join(dir, name)))) return pm;
  return 'npm';
}

/**
 * What a check sees of the server's environment: what tools need to find themselves, the
 * user's home and caches, the locale and the network proxy, and nothing else. A check runs
 * the repository's own code (install scripts, tests an agent may have edited), so keys and
 * other secrets the server holds stay out of its reach.
 */
const CHECK_ENV = new Set(
  [
    'PATH',
    'PATHEXT',
    'HOME',
    'USER',
    'USERNAME',
    'LOGNAME',
    'SHELL',
    'TERM',
    'LANG',
    'LANGUAGE',
    'TZ',
    'TMPDIR',
    'TMP',
    'TEMP',
    'SYSTEMROOT',
    'SYSTEMDRIVE',
    'WINDIR',
    'COMSPEC',
    'USERPROFILE',
    'HOMEDRIVE',
    'HOMEPATH',
    'APPDATA',
    'LOCALAPPDATA',
    'PROGRAMDATA',
    'PROGRAMFILES',
    'PROGRAMFILES(X86)',
    'COMMONPROGRAMFILES',
    'NUMBER_OF_PROCESSORS',
    'PROCESSOR_ARCHITECTURE',
    'OS',
    'XDG_CACHE_HOME',
    'XDG_CONFIG_HOME',
    'XDG_DATA_HOME',
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'NO_PROXY',
    'ALL_PROXY',
    'NODE_EXTRA_CA_CERTS',
    'SSL_CERT_FILE',
    'SSL_CERT_DIR',
    'PNPM_HOME',
    'COREPACK_HOME',
    'NVM_DIR',
    'VOLTA_HOME',
    'BUN_INSTALL',
    'CARGO_HOME',
    'RUSTUP_HOME',
    'GOPATH',
    'GOROOT',
    'GOCACHE',
    'GOMODCACHE',
    'GOPROXY',
    'JAVA_HOME',
  ].map((name) => name.toUpperCase()),
);

/** The environment a check runs with (see `CHECK_ENV`), from the server's. */
export function checkEnv(from: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(from)) {
    const key = name.toUpperCase();
    if (value !== undefined && (CHECK_ENV.has(key) || key.startsWith('LC_'))) env[name] = value;
  }
  return { ...env, CI: 'true', FORCE_COLOR: '0' };
}

/**
 * Runs a check command in `cwd` through the system shell, with `CI` set (test runners run once
 * and do not watch) and only the harmless part of the server's environment (`checkEnv`). It ends with its exit code, at
 * `timeoutMs`, or when `signal` aborts; the whole process tree is stopped then.
 */
export function runCheckCommand(
  cwd: string,
  command: string,
  signal?: AbortSignal,
  timeoutMs = CHECK_TIMEOUT_MS,
): Promise<CheckRun> {
  const started = Date.now();
  const env = checkEnv();
  return new Promise((resolve) => {
    let out = '';
    let note = '';
    let settled = false;
    const keep = (chunk: Buffer) => {
      out += chunk.toString('utf8');
      if (out.length > KEEP_BYTES) out = out.slice(-KEEP_BYTES);
    };
    const child = spawn(command, {
      cwd,
      env,
      shell: true,
      windowsHide: true,
      // Its own process group on POSIX, so the whole tree can be stopped.
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stop = () => {
      if (child.pid === undefined || child.exitCode !== null) return;
      try {
        if (process.platform === 'win32')
          spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
        else process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    };
    const timer = setTimeout(() => {
      note = `\n[stopped: the check ran longer than ${Math.round(timeoutMs / 60_000)} min]`;
      stop();
    }, timeoutMs);
    const onAbort = () => {
      note = '\n[stopped]';
      stop();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    const finish = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      const text = (out + note).replace(/\r\n/g, '\n');
      resolve({
        exitCode: note ? null : exitCode,
        output: text.length > MAX_CHECK_OUTPUT ? text.slice(-MAX_CHECK_OUTPUT) : text,
        durationMs: Date.now() - started,
        aborted: signal?.aborted ?? false,
      });
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.on('error', (err) => {
      note = `\n[could not start: ${err.message}]`;
      finish(null);
    });
    child.on('close', (code) => finish(code));
    if (signal?.aborted) onAbort();
  });
}

async function readJson(path: string): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = JSON.parse(await readFile(path, 'utf8'));
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
