/**
 * Getting a computer ready for real agents without a terminal (milestone 23): finding Git and
 * the GitHub CLI, the Claude Code binary that ships with the game and its sign-in, and turning
 * a folder into a project the agents can branch from. The server's readiness screen asks these.
 */
import { execFile, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import type { FolderState, SignIn } from '@agent-tycoon/shared';
import { git, isGitRepo, isInside, nonInteractiveEnv } from './git';
import { limitDetail } from './limits';

const CHECK_TIMEOUT_MS = 20_000;

/** What a program said and how it ended; never throws. `code` is null when it could not start. */
export interface ToolOutput {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Runs a program to its end and reports what it said, whatever happened. */
export function runTool(
  command: string,
  args: string[],
  options: { env?: NodeJS.ProcessEnv; cwd?: string; timeout?: number } = {},
): Promise<ToolOutput> {
  return new Promise((done) => {
    execFile(
      command,
      args,
      {
        env: options.env ?? nonInteractiveEnv(),
        cwd: options.cwd,
        timeout: options.timeout ?? CHECK_TIMEOUT_MS,
        windowsHide: true,
        maxBuffer: 1024 * 1024,
      },
      (error, stdout, stderr) => {
        const code = error ? (typeof error.code === 'number' ? error.code : null) : 0;
        done({ code, stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });
}

/**
 * Where Windows installers put Git and the GitHub CLI. A program installed while the game runs
 * is not on the PATH the game started with (Windows hands a new PATH only to programs started
 * after the install), so the folder is looked for here instead of asking for a restart.
 */
export function windowsToolDirs(tool: 'git' | 'gh', env: NodeJS.ProcessEnv = process.env): string[] {
  const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432].filter((dir): dir is string =>
    Boolean(dir),
  );
  const local = env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'Programs') : null;
  const dirs =
    tool === 'git'
      ? [...roots.map((r) => join(r, 'Git', 'cmd')), ...(local ? [join(local, 'Git', 'cmd')] : [])]
      : [...roots.map((r) => join(r, 'GitHub CLI')), ...(local ? [join(local, 'GitHub CLI')] : [])];
  return [...new Set(dirs)];
}

/**
 * Makes `tool` reachable when it runs nowhere on the PATH but sits where its Windows installer
 * puts it: that folder goes to the front of `env.PATH`, for the server and every agent after
 * it. True when the tool was found that way.
 */
export async function findOnWindows(
  tool: 'git' | 'gh',
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): Promise<boolean> {
  if (platform !== 'win32') return false;
  const path = env.PATH ?? '';
  const listed = new Set(path.split(delimiter).map((d) => d.toLowerCase()));
  for (const dir of windowsToolDirs(tool, env)) {
    if (listed.has(dir.toLowerCase()) || !existsSync(join(dir, `${tool}.exe`))) continue;
    env.PATH = path ? `${dir}${delimiter}${path}` : dir;
    return true;
  }
  return false;
}

/** The version `tool --version` prints (`git version 2.47.1` → `2.47.1`); null when it does not run. */
export async function toolVersion(tool: 'git' | 'gh'): Promise<string | null> {
  const ask = () => runTool(tool, ['--version'], { timeout: 10_000 });
  let out = await ask();
  if (out.code !== 0 && (await findOnWindows(tool))) out = await ask();
  if (out.code !== 0) return null;
  const line = out.stdout.trim().split('\n')[0] ?? '';
  return /version\s+(\S+)/i.exec(line)?.[1] ?? (line || null);
}

/** Whether the GitHub CLI can open pull requests: installed and signed in to github.com. */
export async function githubSignedIn(): Promise<'ok' | 'no_gh' | 'signed_out'> {
  if (!(await toolVersion('gh'))) return 'no_gh';
  const out = await runTool('gh', ['auth', 'status', '--hostname', 'github.com']);
  return out.code === 0 ? 'ok' : 'signed_out';
}

/**
 * The Claude Code binary the Agent SDK starts for every agent run (its native package for this
 * platform), so the sign-in the game checks and starts is the one its agents use. Looked up
 * the way the SDK looks it up: next to this module (the installed app's bundle has it in
 * `resources/server/node_modules`), else next to the SDK (a clone of the repository).
 */
export function claudeBinary(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string | null {
  const exe = platform === 'win32' ? '.exe' : '';
  const variants = platform === 'linux' ? [`linux-${arch}`, `linux-${arch}-musl`] : [`${platform}-${arch}`];
  const here = createRequire(import.meta.url);
  const lookups = [here];
  try {
    lookups.push(createRequire(here.resolve('@anthropic-ai/claude-agent-sdk')));
  } catch {
    /* bundled: the SDK is inside this file */
  }
  for (const lookup of lookups) {
    for (const variant of variants) {
      try {
        const file = lookup.resolve(`@anthropic-ai/claude-agent-sdk-${variant}/claude${exe}`);
        if (existsSync(file)) return file;
      } catch {
        /* not installed for this variant */
      }
    }
  }
  return null;
}

/**
 * Whether Claude Code is signed in (`claude auth status --json`), in the environment the agents
 * get; null when that cannot be told (the binary did not start or said something else).
 */
export async function claudeSignedIn(binary: string, env: NodeJS.ProcessEnv): Promise<boolean | null> {
  const out = await runTool(binary, ['auth', 'status', '--json'], { env });
  // Signed out, it still prints its JSON, with a failing exit code.
  const text = out.stdout.trim();
  try {
    const status = JSON.parse(text.slice(text.indexOf('{'))) as { loggedIn?: unknown };
    return typeof status.loggedIn === 'boolean' ? status.loggedIn : null;
  } catch {
    return null;
  }
}

/** How long a sign-in may wait for the owner in the browser before it gives up. */
export const SIGN_IN_TIMEOUT_MS = 15 * 60_000;

const URL_PATTERN = /https:\/\/[^\s"'<>]+/;
/** GitHub's device code, as `gh auth login --web` prints it ("one-time code: 1A2B-3C4D"). */
const DEVICE_CODE = /one-time code:\s*([A-Z0-9]{4}-[A-Z0-9]{4})/i;

/**
 * A sign-in program the owner finishes in the browser: Claude Code's `auth login` or the GitHub
 * CLI's `auth login --web`. It runs without a terminal: what it prints is read for the sign-in
 * page and the code, and a code the page shows can be typed back (`answer`). It ends by itself
 * when the sign-in is done (`state()` is then null), fails, is cancelled or times out.
 */
export class SignInProcess {
  private child: ChildProcess | null;
  /** What it printed, both streams together (the page and the code are read from it). */
  private output = '';
  /** What it printed as errors: a failure is told in its last line. */
  private errors = '';
  private result: SignIn = { state: 'running', url: null, code: null, error: null };
  private finished = false;
  private timer: NodeJS.Timeout;
  /** Resolves when the program has ended: true when the sign-in succeeded. */
  readonly done: Promise<boolean>;

  constructor(command: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs = SIGN_IN_TIMEOUT_MS) {
    const child = spawn(command, args, { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.child = child;
    const read = (chunk: Buffer) => {
      this.output = (this.output + chunk.toString()).slice(-16_384);
      this.result.url ??= URL_PATTERN.exec(this.output)?.[0] ?? null;
      this.result.code ??= DEVICE_CODE.exec(this.output)?.[1] ?? null;
    };
    child.stdout?.on('data', read);
    child.stderr?.on('data', (chunk: Buffer) => {
      read(chunk);
      this.errors = (this.errors + chunk.toString()).slice(-4096);
    });
    // A pipe closed under a write (the program ended) is not the server's error.
    child.stdin?.on('error', () => undefined);
    this.timer = setTimeout(() => this.stop('timeout'), timeoutMs);
    this.timer.unref();
    this.done = new Promise((finish) => {
      // 'error' (it never started) and 'close' can both come: the first one decides.
      child.once('error', (error) => {
        this.end();
        this.fail(error.message);
        finish(false);
      });
      child.once('close', (code) => {
        this.end();
        if (code === 0 && this.result.state === 'running') this.finished = true;
        else this.fail(lastLine(this.errors) ?? lastLine(this.output) ?? `exit ${code}`);
        finish(this.finished);
      });
    });
  }

  /** Where the sign-in is: null once it succeeded. */
  state(): SignIn | null {
    return this.finished ? null : { ...this.result };
  }

  /** The program is still waiting for the owner. */
  get running(): boolean {
    return this.child !== null;
  }

  /** Types a line into the program: the code the sign-in page showed. */
  answer(text: string): boolean {
    if (!this.child?.stdin?.writable) return false;
    this.child.stdin.write(`${text.trim()}\n`);
    return true;
  }

  /** Stops the sign-in; it then reads as failed with `reason`. */
  stop(reason = 'cancelled'): void {
    this.fail(reason);
    this.child?.kill();
  }

  private end(): void {
    clearTimeout(this.timer);
    this.child = null;
  }

  private fail(error: string): void {
    if (this.result.state === 'failed' || this.finished) return;
    this.result = { ...this.result, state: 'failed', error: limitDetail(error) ?? error };
  }
}

/** The last line a program printed that says something, without the colour codes of a terminal. */
function lastLine(text: string): string | null {
  const lines = text
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
    .split(/\r?\n/)
    // A prompt the program printed with no line end runs into what came after it.
    .map((l) => l.replace(/^paste code[^>]*>\s*/i, '').trim())
    .filter((l) => l && !URL_PATTERN.test(l));
  return lines.at(-1) ?? null;
}

/** Folders that are never a project's files: they are skipped when counting. */
const NOT_PROJECT_FILES = new Set([
  '.git',
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  '.next',
  '.cache',
]);

/** More files than this, and the folder is not one project but a collection of them (or a disk). */
export const MAX_PROJECT_FILES = 20_000;

/** True when the folder holds more than `limit` files (the folders above skipped). */
export function tooManyFiles(dir: string, limit = MAX_PROJECT_FILES): boolean {
  let count = 0;
  const stack = [dir];
  while (stack.length > 0) {
    let entries;
    try {
      entries = readdirSync(stack.pop()!, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!NOT_PROJECT_FILES.has(entry.name)) stack.push(join(entry.parentPath, entry.name));
      } else if (++count > limit) {
        return true;
      }
    }
  }
  return false;
}

/** True when `dir` has at least one commit to branch from. */
export async function hasCommits(dir: string): Promise<boolean> {
  try {
    await git(dir, 'rev-parse', '--verify', '-q', 'HEAD');
    return true;
  } catch {
    return false;
  }
}

/** The folder `path` really is, links followed; null when it is not a folder. */
export function realFolder(path: string): string | null {
  try {
    const dir = realpathSync(resolve(path));
    return statSync(dir).isDirectory() ? dir : null;
  } catch {
    return null;
  }
}

/** `path` with its links followed as far as it exists (the data folder may not yet). */
function realPath(path: string): string {
  try {
    return realpathSync(resolve(path));
  } catch {
    return resolve(path);
  }
}

/**
 * What `path` is to the game (see `FolderState`). A folder is `unsafe` to make a repository of
 * when it holds the home folder or the game's data (a drive's root, `C:\Users`, the home folder
 * itself, `%APPDATA%`), is inside the agents' worktrees, or holds too many files to be one
 * project. An existing repository with commits is the owner's choice and is used as it is.
 * Links are followed first (see `realFolder`): pass the real folder on to what changes it.
 */
export async function inspectFolder(path: string, dataDir: string, home = homedir()): Promise<FolderState> {
  const dir = realFolder(path);
  if (!dir) return 'missing';
  const repo = await isGitRepo(dir);
  if (repo && (await hasCommits(dir))) return 'repo';
  const data = realPath(dataDir);
  if (
    isInside(realPath(home), dir) ||
    isInside(data, dir) ||
    isInside(dir, join(data, 'worktrees')) ||
    dirname(dir) === dir
  )
    return 'unsafe';
  if (tooManyFiles(dir)) return 'unsafe';
  return repo ? 'no_commit' : 'no_git';
}

/**
 * Written with the first commit when the folder has no `.gitignore`: what never belongs in a
 * project's history (installed libraries, secrets, logs, system litter).
 */
export const FIRST_GITIGNORE = `# Made by Agent Tycoon with the first commit: what never goes into the history.
node_modules/
.env
.env.*
*.log
.venv/
venv/
__pycache__/
.DS_Store
Thumbs.db
`;

/**
 * Makes `dir` a project the agents can branch from: Git where there is none (branch `main`), a
 * `.gitignore` when there is none, and a first commit of everything in the folder. Hooks never
 * run (see `nonInteractiveEnv`), and the commit is signed as the game, as the agents' are.
 */
export async function prepareRepository(dir: string): Promise<void> {
  if (!(await isGitRepo(dir))) await git(dir, 'init', '-q', '-b', 'main');
  if (await hasCommits(dir)) return;
  const ignore = join(dir, '.gitignore');
  if (!existsSync(ignore)) await writeFile(ignore, FIRST_GITIGNORE);
  await git(dir, 'add', '-A');
  await git(
    dir,
    '-c',
    'user.name=Agent Tycoon',
    '-c',
    'user.email=agent-tycoon@localhost',
    'commit',
    '--no-verify',
    '--allow-empty',
    '-q',
    '-m',
    'First commit, made by Agent Tycoon',
  );
}

/** What the sandbox starts with. */
const SANDBOX_README = `# Sandbox

An empty project for trying out the agents of Agent Tycoon. Nothing here matters: give them
any task. The game made this folder and its first commit.

# Песочница

Пустой проект, чтобы попробовать агентов Agent Tycoon. Здесь ничего не жалко: давайте им любые
задачи. Папку и её первый коммит создала игра.
`;

/**
 * The sandbox in the game's data folder (`<dataDir>/sandbox`): an empty project with a first
 * commit, made once and used as it is afterwards. Returns its path.
 */
export async function createSandbox(dataDir: string): Promise<string> {
  const dir = join(resolve(dataDir), 'sandbox');
  if ((await isGitRepo(dir)) && (await hasCommits(dir))) return dir;
  await mkdir(dir, { recursive: true });
  const readme = join(dir, 'README.md');
  if (!existsSync(readme)) await writeFile(readme, SANDBOX_README);
  await prepareRepository(dir);
  return dir;
}
