import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { MAX_TASK_DIFF_BYTES } from '@agent-tycoon/shared';
import type { TaskCi, TaskFile } from '@agent-tycoon/shared';

const exec = promisify(execFile);

const GIT_TIMEOUT_MS = 60_000;
const NETWORK_TIMEOUT_MS = 120_000;

/**
 * Settings every git process started here runs with (gh's included), over whatever the
 * repository says: agents can write hooks into their worktree and `git config` from their
 * shell, and none of that may run with the server's environment. A hooks path that does
 * not exist turns hooks off on every platform.
 */
const SAFE_GIT_CONFIG: [string, string][] = [
  ['core.hooksPath', '/dev/null'],
  ['core.fsmonitor', 'false'],
  ['commit.gpgSign', 'false'],
  ['tag.gpgSign', 'false'],
];

/** Git and gh run unattended: they must fail instead of waiting for a credential prompt nobody sees. */
export function nonInteractiveEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  // gh too: it must never wait on a prompt or check for its own updates from the server.
  const env: NodeJS.ProcessEnv = {
    ...source,
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
    GH_PROMPT_DISABLED: '1',
    GH_NO_UPDATE_NOTIFIER: '1',
  };
  // Appended to any GIT_CONFIG_* pairs already set, so those keep working.
  const count = Number(source.GIT_CONFIG_COUNT) || 0;
  SAFE_GIT_CONFIG.forEach(([key, value], i) => {
    env[`GIT_CONFIG_KEY_${count + i}`] = key;
    env[`GIT_CONFIG_VALUE_${count + i}`] = value;
  });
  env.GIT_CONFIG_COUNT = String(count + SAFE_GIT_CONFIG.length);
  return env;
}

/**
 * The git directories of the agent worktrees the server opened, by worktree path: git run
 * there gets them in its environment (`GIT_DIR`, `GIT_COMMON_DIR`, `GIT_WORK_TREE`) and never
 * reads the worktree's `.git` file or its `commondir`, which an agent could point elsewhere.
 */
const pinned = new Map<string, { gitDir: string; commonDir: string; workTree: string }>();

/**
 * Runs git in `worktree` with these git directories from now on (see `checkWorktreeLink`).
 * `workTree` is the worktree's real path, resolved before its link was checked and checked
 * through: a symlink on the way to it (the data directory or a parent) could be pointed
 * elsewhere later, and git would follow it.
 */
export function pinWorktree(worktree: string, gitDir: string, commonDir: string, workTree: string): void {
  pinned.set(resolve(worktree), { gitDir, commonDir, workTree });
}

export function unpinWorktree(worktree: string): void {
  pinned.delete(resolve(worktree));
}

/** The git directory and the real work tree pinned for `worktree`, if any. */
export function pinnedWorktree(worktree: string): { gitDir: string; workTree: string } | null {
  const pin = pinned.get(resolve(worktree));
  return pin ? { gitDir: pin.gitDir, workTree: pin.workTree } : null;
}

/**
 * Where and how git or gh run for `cwd`: non-interactive, and in a pinned worktree on its
 * pinned git directories, from its real path.
 */
function spawnFor(cwd: string): { cwd: string; env: NodeJS.ProcessEnv } {
  const env = nonInteractiveEnv();
  const pin = pinned.get(resolve(cwd));
  if (!pin) return { cwd, env };
  Object.assign(env, { GIT_DIR: pin.gitDir, GIT_COMMON_DIR: pin.commonDir, GIT_WORK_TREE: pin.workTree });
  return { cwd: pin.workTree, env };
}

async function run(cwd: string, args: string[], timeout = GIT_TIMEOUT_MS): Promise<string> {
  const { stdout } = await exec('git', args, {
    ...spawnFor(cwd),
    maxBuffer: 10 * 1024 * 1024,
    timeout,
  });
  return stdout.trim();
}

export async function git(cwd: string, ...args: string[]): Promise<string> {
  return run(cwd, args);
}

export async function isGitRepo(path: string): Promise<boolean> {
  try {
    // A `.git` directory or a bare repository answers "false" with exit code 0.
    return (await git(path, 'rev-parse', '--is-inside-work-tree')) === 'true';
  } catch {
    return false;
  }
}

export function slugify(text: string): string {
  const ascii = text
    .toLowerCase()
    .replace(/[а-яё]/g, (ch) => RU[ch] ?? '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return ascii.slice(0, 32) || 'task';
}

const RU: Record<string, string> = Object.fromEntries(
  'а,a б,b в,v г,g д,d е,e ё,e ж,zh з,z и,i й,y к,k л,l м,m н,n о,o п,p р,r с,s т,t у,u ф,f х,h ц,c ч,ch ш,sh щ,sch ъ, ы,y ь, э,e ю,yu я,ya'
    .split(' ')
    .map((pair) => pair.split(',') as [string, string]),
);

export interface Worktree {
  path: string;
  branch: string;
}

/** Where agent worktrees live. Nothing outside it is ever adopted or deleted. */
function worktreesRoot(dataDir: string): string {
  return resolve(dataDir, 'worktrees');
}

/** True when `path` is `dir` itself or lies somewhere below it. */
export function isInside(path: string, dir: string): boolean {
  const rel = relative(dir, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** Strictly below `<dataDir>/worktrees`, checked literally and with symlinks resolved. */
async function isAgentWorktreePath(path: string, dataDir: string): Promise<boolean> {
  // A path that does not exist yet resolves through its parent directory.
  const real = async (p: string): Promise<string> =>
    realpath(p).catch(async () => resolve(await realpath(dirname(p)).catch(() => dirname(p)), basename(p)));
  const below = (p: string, root: string) => isInside(p, root) && p !== root;
  const root = worktreesRoot(dataDir);
  const realRoot = await real(root);
  // Git may report the resolved form of the path, so accept either spelling of the root
  // lexically, but the resolved target must stay inside too: a symlink planted under the
  // root must not lead `git worktree remove --force` to a worktree elsewhere.
  const lexical = below(resolve(path), root) || below(resolve(path), realRoot);
  return lexical && below(await real(path), realRoot);
}

async function branchExists(repo: string, branch: string): Promise<boolean> {
  try {
    await git(repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`);
    return true;
  } catch {
    return false;
  }
}

/** The worktrees git knows about, with the branch each one has checked out. */
async function listWorktrees(repo: string): Promise<{ path: string; branch: string | null }[]> {
  const list = await git(repo, 'worktree', 'list', '--porcelain');
  return list
    .split('\n\n')
    .map((block) => {
      const lines = block.split('\n');
      const path = lines.find((l) => l.startsWith('worktree '))?.slice('worktree '.length) ?? '';
      const ref = lines.find((l) => l.startsWith('branch '))?.slice('branch '.length) ?? null;
      return { path, branch: ref?.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : null };
    })
    .filter((w) => w.path);
}

/**
 * Creates an isolated worktree on a fresh branch so an agent can work without
 * touching the user's checkout. Worktrees live under `<dataDir>/worktrees`.
 * Task ids start over after a world reset, so the natural name may belong to
 * earlier, possibly unmerged work: that is never deleted, a free name with a
 * numeric suffix is picked instead.
 */
export async function createWorktree(
  repo: string,
  dataDir: string,
  taskId: string,
  title: string,
): Promise<Worktree> {
  const name = `${taskId}-${slugify(title)}`;
  const root = worktreesRoot(dataDir);
  await mkdir(root, { recursive: true });
  await git(repo, 'worktree', 'prune');
  for (let n = 1; n <= 100; n++) {
    const suffix = n === 1 ? '' : `-${n}`;
    const branch = `agent-tycoon/${name}${suffix}`;
    const path = resolve(root, `${name}${suffix}`);
    if (existsSync(path) || (await branchExists(repo, branch))) continue;
    await git(repo, 'worktree', 'add', '-b', branch, path, 'HEAD');
    return { path, branch };
  }
  throw new Error(`no free branch name for agent-tycoon/${name}`);
}

/**
 * Returns the worktree for a parent task, creating it on first use. After a
 * server restart the branch and directory may already exist: they are reused
 * so earlier commits survive, instead of being deleted and recreated. Only a
 * worktree under `<dataDir>/worktrees` is adopted, never the user's own checkout.
 */
export async function openWorktree(
  repo: string,
  dataDir: string,
  taskId: string,
  title: string,
  branch: string | null,
): Promise<Worktree> {
  if (!branch || !(await branchExists(repo, branch))) return createWorktree(repo, dataDir, taskId, title);
  await git(repo, 'worktree', 'prune');
  const checkedOut = (await listWorktrees(repo)).find((w) => w.branch === branch);
  if (checkedOut) {
    if (await isAgentWorktreePath(checkedOut.path, dataDir)) return { path: checkedOut.path, branch };
    throw new Error(`branch ${branch} is checked out outside Agent Tycoon, at ${checkedOut.path}`);
  }
  const root = worktreesRoot(dataDir);
  await mkdir(root, { recursive: true });
  const name = `${taskId}-${slugify(title)}`;
  let dir = resolve(root, name);
  for (let n = 2; existsSync(dir); n++) dir = resolve(root, `${name}-${n}`);
  await git(repo, 'worktree', 'add', dir, branch);
  return { path: dir, branch };
}

/** Removes an agent worktree (the branch stays). Refuses any path outside `<dataDir>/worktrees`. */
export async function removeWorktree(repo: string, dataDir: string, path: string): Promise<void> {
  if (!(await isAgentWorktreePath(path, dataDir)))
    throw new Error(`refusing to remove ${path}: not an Agent Tycoon worktree`);
  try {
    await git(repo, 'worktree', 'remove', '--force', path);
  } catch {
    await rm(path, { recursive: true, force: true });
    await git(repo, 'worktree', 'prune').catch(() => undefined);
  }
}

/** Removes whatever worktree has the branch checked out; the branch and its commits stay. */
export async function removeBranchWorktree(repo: string, dataDir: string, branch: string): Promise<void> {
  await git(repo, 'worktree', 'prune');
  const list = await listWorktrees(repo);
  const listed = list.find((w) => w.branch === branch)?.path;
  if (!listed) return;
  // Two entries claiming one directory: an entry's `gitdir` was rewritten, and removing by it
  // could take another task's worktree. Compared as real paths, so a spelling through a
  // symlink (`<root>/alias/b` for `<root>/b`) is the same directory.
  const real = (p: string) => realpath(p).catch(() => resolve(p));
  const path = await real(listed);
  const claims = await Promise.all(list.map((w) => real(w.path)));
  if (claims.filter((p) => p === path).length > 1)
    throw new Error(`two worktrees claim ${path}; not removing it`);
  // A claim inside another agent worktree (`gitdir` rewritten to `<other>/sub/.git`): git would
  // refuse to remove it, and the fallback would delete part of that other task's files.
  const root = await real(worktreesRoot(dataDir));
  if (claims.some((c) => c !== path && c !== root && isInside(c, root) && isInside(path, c)))
    throw new Error(`${path} lies inside another worktree; not removing it`);
  await removeWorktree(repo, dataDir, path);
}

/** Drops uncommitted edits and untracked files, so leftovers never slip into the next commit. */
export async function cleanWorktree(cwd: string, ignored = false): Promise<void> {
  await git(cwd, 'reset', '--hard', '-q');
  await git(cwd, 'clean', ignored ? '-fdxq' : '-fdq');
}

/** True when the worktree has uncommitted edits or untracked files. */
export async function hasChanges(cwd: string): Promise<boolean> {
  return (await git(cwd, 'status', '--porcelain')).trim() !== '';
}

export async function headCommit(cwd: string): Promise<string> {
  return git(cwd, 'rev-parse', 'HEAD');
}

/** Stages and commits everything in the worktree; returns false when there was nothing to commit. */
export async function commitAll(cwd: string, message: string): Promise<boolean> {
  await git(cwd, 'add', '-A');
  const status = await git(cwd, 'status', '--porcelain');
  if (!status) return false;
  await git(
    cwd,
    '-c',
    'user.name=Agent Tycoon',
    '-c',
    'user.email=agent-tycoon@localhost',
    'commit',
    '--no-verify',
    '-q',
    '-m',
    message,
  );
  return true;
}

/** What changed between `base` and the worktree's HEAD. */
export async function diffStat(cwd: string, base = 'HEAD~1'): Promise<string> {
  try {
    return await git(cwd, 'diff', '--no-ext-diff', '--no-textconv', '--stat', base, 'HEAD');
  } catch {
    return '';
  }
}

/**
 * The files that differ between `base` and HEAD, with their line counts; a rename is a delete and
 * an add. Paths come NUL-delimited (`-z`), so a name with spaces, tabs or non-ASCII letters is
 * taken as it is instead of quoted and escaped.
 */
export async function changedFiles(cwd: string, base: string): Promise<TaskFile[]> {
  const [numstat, status] = await Promise.all([
    git(cwd, 'diff', '--no-ext-diff', '--no-textconv', '--numstat', '-z', '--no-renames', base, 'HEAD'),
    git(cwd, 'diff', '--no-ext-diff', '--no-textconv', '--name-status', '-z', '--no-renames', base, 'HEAD'),
  ]);
  // `-z` name-status: status NUL path NUL ...
  const kinds = new Map<string, TaskFile['status']>();
  const fields = status.split('\0');
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const code = fields[i]!;
    const path = fields[i + 1]!;
    if (!code || !path) continue;
    kinds.set(path, code.startsWith('A') ? 'added' : code.startsWith('D') ? 'deleted' : 'modified');
  }
  // `-z` numstat: additions TAB deletions TAB path NUL ...
  const files: TaskFile[] = [];
  for (const line of numstat.split('\0')) {
    const [additions, deletions, ...rest] = line.split('\t');
    const path = rest.join('\t');
    if (!path) continue;
    // A binary file shows "-" for both counts.
    files.push({
      path,
      additions: Number(additions) || 0,
      deletions: Number(deletions) || 0,
      status: kinds.get(path) ?? 'modified',
    });
  }
  return files;
}

/** The largest file `readBranchFile` hands out: a page's picture, not a video or a build. */
export const MAX_BRANCH_FILE_BYTES = 20 * 1024 * 1024;

/**
 * A file as it is committed on a local branch, read from git's objects: whatever the worktree
 * holds now (uncommitted edits, symlinks, a worktree already removed) plays no part. Null when
 * the branch, the file or a plain file at that path is missing, the path is not a clean relative
 * one, or the file is larger than `MAX_BRANCH_FILE_BYTES`.
 */
export async function readBranchFile(repo: string, branch: string, path: string): Promise<Buffer | null> {
  const parts = path.split('/');
  if (
    !branch ||
    path.length > 1024 ||
    parts.some((p) => p === '' || p === '.' || p === '..' || p.includes('\\'))
  )
    return null;
  const object = `refs/heads/${branch}:${path}`;
  try {
    const { cwd, env } = spawnFor(repo);
    const type = (
      await exec('git', ['cat-file', '-t', object], { cwd, env, timeout: GIT_TIMEOUT_MS })
    ).stdout.trim();
    if (type !== 'blob') return null;
    const { stdout } = await exec('git', ['cat-file', 'blob', object], {
      cwd,
      env,
      encoding: 'buffer',
      maxBuffer: MAX_BRANCH_FILE_BYTES,
      timeout: GIT_TIMEOUT_MS,
    });
    return stdout;
  } catch {
    return null;
  }
}

/** The unified diff between `base` and HEAD, cut at `limit` bytes (see `cutDiff`). */
export async function diffText(cwd: string, base: string, limit = MAX_TASK_DIFF_BYTES): Promise<string> {
  return cutDiff(await git(cwd, 'diff', '--no-ext-diff', '--no-textconv', '--no-color', base, 'HEAD'), limit);
}

/** Cuts a diff longer than `limit` bytes at a line end and says so on a last line. */
export function cutDiff(text: string, limit = MAX_TASK_DIFF_BYTES): string {
  const bytes = Buffer.byteLength(text);
  if (bytes <= limit) return text;
  const head = Buffer.from(text).subarray(0, limit).toString();
  const whole = head.slice(0, head.lastIndexOf('\n') + 1) || head;
  return `${whole}... diff cut at ${Math.round(limit / 1024)} KB (${bytes} bytes in all)\n`;
}

/**
 * What the checks of a pull request say, via the GitHub CLI; null when that cannot be known
 * (no `gh`, not logged in, no checks reported yet).
 */
export async function pullRequestChecks(cwd: string, url: string): Promise<TaskCi | null> {
  const args = ['pr', 'checks', url, '--json', 'bucket'];
  let stdout: string;
  try {
    ({ stdout } = await exec('gh', args, { ...spawnFor(cwd), timeout: NETWORK_TIMEOUT_MS }));
  } catch (err) {
    // gh exits with 8 when a check failed, still printing the list; anything else is unknown.
    const out = (err as { stdout?: string }).stdout;
    if (typeof out !== 'string' || !out.trim().startsWith('[')) return null;
    stdout = out;
  }
  return summarizeChecks(stdout, url);
}

/** One status for a `gh pr checks --json bucket` list: a failed check fails it, a pending one keeps it pending. */
export function summarizeChecks(json: string, prUrl: string): TaskCi | null {
  let checks: unknown;
  try {
    checks = JSON.parse(json);
  } catch {
    return null;
  }
  if (!Array.isArray(checks) || checks.length === 0) return null;
  const buckets = checks.map((c: unknown) => (c as { bucket?: unknown }).bucket);
  const url = `${prUrl.replace(/\/+$/, '')}/checks`;
  if (buckets.some((b) => b === 'fail' || b === 'cancel')) return { state: 'failure', url };
  if (buckets.some((b) => b === 'pending')) return { state: 'pending', url };
  return { state: 'success', url };
}

export async function pushBranch(cwd: string, branch: string): Promise<void> {
  // No `-u`: the server pushes the branch by name every time, and leaves the repository's
  // configuration alone (see `GitConfigGuard`).
  await run(cwd, ['push', '--no-verify', 'origin', branch], NETWORK_TIMEOUT_MS);
}

/** Opens a pull request with the GitHub CLI if it is installed and authenticated. */
export async function createPullRequest(cwd: string, title: string, body: string): Promise<string | null> {
  try {
    const { stdout } = await exec('gh', ['pr', 'create', '--draft', '--title', title, '--body', body], {
      ...spawnFor(cwd),
      timeout: NETWORK_TIMEOUT_MS,
    });
    return stdout.trim().split('\n').pop() ?? null;
  } catch (err) {
    // Surface gh's own reason (not installed, not logged in, no remote) instead of failing silently.
    const stderr = (err as { stderr?: string }).stderr?.trim();
    throw new Error(`gh pr create failed: ${stderr || String(err)}`, { cause: err });
  }
}

export function repoName(path: string): string {
  return basename(resolve(path));
}

/**
 * Configuration keys that make git run a command, send credentials or code elsewhere, or
 * read more configuration (`extensions.worktreeConfig` turns on the `config.worktree` files):
 * what an agent must not leave behind in the person's repository.
 */
const RISKY_KEY =
  /^(extensions\..*|core\.(hookspath|fsmonitor|sshcommand|pager|editor|askpass|gitproxy|attributesfile)|diff\.external|(filter|diff|merge)\..+\.(clean|smudge|process|textconv|command|driver)|credential\..*|alias\..*|include\..*|includeif\..*|gpg\..*|(commit|tag)\.gpgsign|sequence\.editor|uploadpack\..*|receive\..*|url\..*|remote\..+\.(pushurl|proxy|uploadpack|receivepack|vcs)|remote\.origin\.url|http\..*proxy.*)$/;

/** Suffix of a hook file an agent wrote, kept for a look instead of deleted. */
export const BLOCKED_HOOK_SUFFIX = '.agent-tycoon-blocked';

interface RepoBaseline {
  common: string;
  /** The risky keys of each config file (`config` and every `config.worktree`), by path. */
  configs: Map<string, Map<string, string[]>>;
  /** Files under `hooks/` and `info/attributes`, by path, with their content. */
  files: Map<string, Buffer>;
  hooksDir: string;
  attributes: string;
}

/**
 * Puts back what an agent changed in the person's repository that could run commands there
 * later: the risky keys of the shared `.git/config` (`RISKY_KEY`: an agent's shell can run
 * `git config` in its worktree, and that writes the main repository's config), of the
 * per-worktree `config.worktree` files git reads when `extensions.worktreeConfig` is on, and the files
 * of `.git/hooks` and `.git/info/attributes`. Other keys stay as they are, so the person's
 * own edits meanwhile (a new remote, an upstream) are kept. A hook an agent added or changed
 * is renamed with `BLOCKED_HOOK_SUFFIX` rather than deleted. The state before the first of the
 * overlapping runs is the one kept. The global `~/.gitconfig` is outside the repository and
 * not covered (see SPEC section 9).
 */
export class GitConfigGuard {
  private active = 0;
  private baseline: Promise<RepoBaseline | null> | null = null;

  constructor(readonly repoPath: string) {}

  /** Before an agent runs. */
  enter(): Promise<void> {
    if (this.active++ === 0) this.baseline = this.read();
    return this.baseline!.then(() => undefined);
  }

  /** After the run ends: a description of what was put back, or null when nothing was. */
  async leave(): Promise<string | null> {
    try {
      return await this.check();
    } finally {
      if (--this.active === 0) this.baseline = null;
    }
  }

  /**
   * Puts things back now, while agents may still be running: before the server's own commit,
   * diff or push, which must not run what a running agent just set.
   */
  async check(): Promise<string | null> {
    const baseline = await this.baseline;
    if (!baseline) return null;
    try {
      const restored = [...(await this.restoreKeys(baseline)), ...(await this.restoreFiles(baseline))];
      return restored.length > 0 ? restored.join(', ') : null;
    } catch {
      return null;
    }
  }

  private async read(): Promise<RepoBaseline | null> {
    try {
      const common = resolve(this.repoPath, await git(this.repoPath, 'rev-parse', '--git-common-dir'));
      const hooksDir = resolve(common, 'hooks');
      const attributes = resolve(common, 'info', 'attributes');
      const configs = new Map<string, Map<string, string[]>>();
      for (const file of await configFiles(common)) configs.set(file, await riskyKeys(file));
      return {
        common,
        configs,
        files: await readFiles(hooksDir, attributes),
        hooksDir,
        attributes,
      };
    } catch {
      return null;
    }
  }

  private async restoreKeys(baseline: RepoBaseline): Promise<string[]> {
    const files = new Set([...baseline.configs.keys(), ...(await configFiles(baseline.common))]);
    const restored: string[] = [];
    for (const file of files) {
      const before = baseline.configs.get(file) ?? new Map<string, string[]>();
      const now = await riskyKeys(file);
      const changed = [...new Set([...now.keys(), ...before.keys()])].filter(
        (key) => JSON.stringify(now.get(key) ?? []) !== JSON.stringify(before.get(key) ?? []),
      );
      for (const key of changed) {
        await run(this.repoPath, ['config', '--file', file, '--unset-all', key]).catch(() => undefined);
        for (const value of before.get(key) ?? [])
          await run(this.repoPath, ['config', '--file', file, '--add', key, value]);
      }
      const where = file === resolve(baseline.common, 'config') ? '' : ` (${file})`;
      restored.push(...changed.map((key) => `git config ${key}${where}`));
    }
    return restored;
  }

  private async restoreFiles(baseline: RepoBaseline): Promise<string[]> {
    const now = await readFiles(baseline.hooksDir, baseline.attributes);
    const restored: string[] = [];
    for (const [file, content] of now) {
      const before = baseline.files.get(file);
      if (before?.equals(content)) continue;
      // Added or changed by an agent: set aside, and the person's own version put back.
      await rename(file, file + BLOCKED_HOOK_SUFFIX);
      if (before) await writeFile(file, before, { mode: 0o755 });
      restored.push(file);
    }
    for (const [file, content] of baseline.files) {
      if (now.has(file)) continue;
      await writeFile(file, content, { mode: 0o755 });
      restored.push(file);
    }
    return restored;
  }
}

/**
 * Refuses a worktree whose link to the repository an agent changed: its `.git` file must point
 * at an entry under `<common>/worktrees`, that entry's `commondir` back at `common`, and its
 * `gitdir` back at this worktree. Returns the entry. A
 * rewritten link would make the server's own commit and push read another repository's
 * configuration (an ssh command, hooks) with the server's environment. Reads files only, so
 * nothing in the worktree runs. `common` is the repository's common git directory.
 */
export async function checkWorktreeLink(worktree: string, common: string): Promise<string> {
  const fail = (why: string) => {
    throw new Error(`the worktree's link to the repository was changed (${why}); not running git there`);
  };
  const home = await realpath(common);
  let link: string;
  try {
    link = await readFile(join(worktree, '.git'), 'utf8');
  } catch {
    return fail('.git is not a file');
  }
  const gitdir = /^gitdir: (.+)$/m.exec(link)?.[1]?.trim();
  if (!gitdir) return fail('.git names no gitdir');
  const entry = await realpath(resolve(worktree, gitdir)).catch(() => null);
  if (!entry || dirname(entry) !== join(home, 'worktrees')) return fail(`gitdir ${gitdir}`);
  const commondir = (await readFile(join(entry, 'commondir'), 'utf8').catch(() => '')).trim();
  const back = commondir ? await realpath(resolve(entry, commondir)).catch(() => null) : null;
  if (back !== home) return fail(`commondir ${commondir || '(none)'}`);
  // And the entry points back at this worktree: another task's `.git` file copied here would
  // otherwise pass, and the commit land on that task's branch.
  const owner = (await readFile(join(entry, 'gitdir'), 'utf8').catch(() => '')).trim();
  const self = await realpath(join(worktree, '.git')).catch(() => null);
  const ownerReal = owner ? await realpath(resolve(entry, owner)).catch(() => null) : null;
  if (!self || ownerReal !== self) return fail(`gitdir of ${basename(entry)} is ${owner || '(none)'}`);
  return entry;
}

/** The repository's config files: `config`, and the `config.worktree` of each worktree. */
async function configFiles(common: string): Promise<string[]> {
  const files = [resolve(common, 'config'), resolve(common, 'config.worktree')];
  let names: string[] = [];
  try {
    names = await readdir(resolve(common, 'worktrees'));
  } catch {
    /* no linked worktrees */
  }
  files.push(...names.map((name) => resolve(common, 'worktrees', name, 'config.worktree')));
  return files;
}

/** The risky keys of a config file and their values, as git reads them. */
async function riskyKeys(file: string): Promise<Map<string, string[]>> {
  const keys = new Map<string, string[]>();
  let listing: string;
  try {
    listing = (await exec('git', ['config', '--file', file, '--list', '-z'], { env: nonInteractiveEnv() }))
      .stdout;
  } catch {
    return keys; // no config file
  }
  for (const entry of listing.split('\0')) {
    if (!entry) continue;
    const newline = entry.indexOf('\n');
    const key = newline < 0 ? entry : entry.slice(0, newline);
    const value = newline < 0 ? 'true' : entry.slice(newline + 1);
    if (!RISKY_KEY.test(key)) continue;
    keys.set(key, [...(keys.get(key) ?? []), value]);
  }
  return keys;
}

/** The hook files (not ones already set aside) and the attributes file, with their content. */
async function readFiles(hooksDir: string, attributes: string): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>();
  let names: string[] = [];
  try {
    names = await readdir(hooksDir);
  } catch {
    /* no hooks directory */
  }
  for (const name of names) {
    if (name.endsWith(BLOCKED_HOOK_SUFFIX)) continue;
    const file = join(hooksDir, name);
    try {
      if ((await stat(file)).isFile()) files.set(file, await readFile(file));
    } catch {
      /* gone meanwhile */
    }
  }
  try {
    files.set(attributes, await readFile(attributes));
  } catch {
    /* none */
  }
  return files;
}
