import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import {
  changedFiles,
  checkWorktreeLink,
  cleanWorktree,
  commitAll,
  createWorktree,
  cutDiff,
  diffStat,
  diffText,
  git,
  GitConfigGuard,
  headCommit,
  nonInteractiveEnv,
  openWorktree,
  readBranchFile,
  removeWorktree,
  summarizeChecks,
} from '../src/git';
import { LocalGitWorkspaces } from '../src/workspace';

const exec = promisify(execFile);
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function tempRepo(): Promise<{ repo: string; dataDir: string }> {
  const root = await mkdtemp(join(tmpdir(), 'agent-tycoon-git-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const repo = join(root, 'repo');
  await exec('git', ['init', '-q', '-b', 'main', repo]);
  await writeFile(join(repo, 'README.md'), '# Demo\n');
  await git(repo, 'add', '-A');
  await git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
  return { repo, dataDir: join(root, 'data') };
}

describe('worktrees', () => {
  it('never deletes an existing agent branch or directory: picks a free name instead', async () => {
    const { repo, dataDir } = await tempRepo();
    const first = await createWorktree(repo, dataDir, 't5', 'Fix');
    await writeFile(join(first.path, 'work.md'), 'unmerged work\n');
    await commitAll(first.path, 'work');
    const kept = await headCommit(first.path);
    await removeWorktree(repo, dataDir, first.path);

    // Task ids start over after a world reset: the same id and title come back.
    const second = await createWorktree(repo, dataDir, 't5', 'Fix');
    expect(second.branch).toBe(`${first.branch}-2`);
    expect(await git(repo, 'rev-parse', first.branch)).toBe(kept);

    // A leftover directory (not a registered worktree) is not removed either.
    const stray = join(dataDir, 'worktrees', 't6-other');
    await mkdir(stray, { recursive: true });
    await writeFile(join(stray, 'keep.txt'), 'mine\n');
    const third = await createWorktree(repo, dataDir, 't6', 'Other');
    expect(third.path).toBe(`${stray}-2`);
    expect(existsSync(join(stray, 'keep.txt'))).toBe(true);
  });

  it('matches the branch exactly when reopening a worktree', async () => {
    const { repo, dataDir } = await tempRepo();
    const longer = await createWorktree(repo, dataDir, 't5', 'fix-login');
    expect(longer.branch).toBe('agent-tycoon/t5-fix-login');
    // A branch whose name is a prefix of the checked-out one, not checked out anywhere.
    await git(repo, 'branch', 'agent-tycoon/t5-fix');
    const wt = await openWorktree(repo, dataDir, 't5', 'fix', 'agent-tycoon/t5-fix');
    expect(wt.branch).toBe('agent-tycoon/t5-fix');
    expect(wt.path).not.toBe(longer.path);
    expect(await git(wt.path, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('agent-tycoon/t5-fix');
  });

  it("never adopts or removes the user's own checkout", async () => {
    const { repo, dataDir } = await tempRepo();
    await git(repo, 'checkout', '-q', '-b', 'agent-tycoon/t1-mine');
    await expect(openWorktree(repo, dataDir, 't1', 'mine', 'agent-tycoon/t1-mine')).rejects.toThrow(
      /outside Agent Tycoon/,
    );
    await expect(removeWorktree(repo, dataDir, repo)).rejects.toThrow(/refusing/);
    await expect(removeWorktree(repo, dataDir, join(dataDir, 'worktrees'))).rejects.toThrow(/refusing/);
    expect(existsSync(join(repo, 'README.md'))).toBe(true);
  });

  it('does not follow a symlink under the worktree root to a worktree elsewhere', async () => {
    const { repo, dataDir } = await tempRepo();
    const outside = join(dataDir, '..', 'elsewhere');
    await git(repo, 'worktree', 'add', '-q', '-b', 'other', outside);
    await mkdir(join(dataDir, 'worktrees'), { recursive: true });
    const link = join(dataDir, 'worktrees', 'link');
    await symlink(outside, link);
    await expect(removeWorktree(repo, dataDir, link)).rejects.toThrow(/refusing/);
    expect(existsSync(outside)).toBe(true);
  });

  it('cleans leftovers and diffs against a recorded base', async () => {
    const { repo, dataDir } = await tempRepo();
    const wt = await createWorktree(repo, dataDir, 't2', 'Clean');
    const base = await headCommit(wt.path);
    await writeFile(join(wt.path, 'a.md'), 'a\n');
    await commitAll(wt.path, 'a');
    await writeFile(join(wt.path, 'b.md'), 'b\n');
    await commitAll(wt.path, 'b');
    expect(await diffStat(wt.path, base)).toMatch(/a\.md[\s\S]*b\.md/);
    expect(await diffStat(wt.path)).not.toContain('a.md');

    await writeFile(join(wt.path, 'README.md'), 'changed\n');
    await writeFile(join(wt.path, 'junk.txt'), 'junk\n');
    await cleanWorktree(wt.path);
    expect(await git(wt.path, 'status', '--porcelain')).toBe('');
    expect(await commitAll(wt.path, 'nothing')).toBe(false);

    // Ignored files (what a check installs or builds) stay unless asked for.
    await writeFile(join(wt.path, '.gitignore'), 'build/\n');
    await commitAll(wt.path, 'ignore');
    await mkdir(join(wt.path, 'build'));
    await writeFile(join(wt.path, 'build', 'out.js'), 'x\n');
    await cleanWorktree(wt.path);
    expect(existsSync(join(wt.path, 'build', 'out.js'))).toBe(true);
    await cleanWorktree(wt.path, true);
    expect(existsSync(join(wt.path, 'build'))).toBe(false);
  });

  it('lists the files a run changed, with counts, and its diff cut at a limit', async () => {
    const { repo, dataDir } = await tempRepo();
    const wt = await createWorktree(repo, dataDir, 't3', 'Files');
    const base = await headCommit(wt.path);
    await writeFile(join(wt.path, 'README.md'), '# Demo\n\nMore.\n');
    await writeFile(join(wt.path, 'src.ts'), 'export const a = 1;\nexport const b = 2;\n');
    await commitAll(wt.path, 'one');
    await rm(join(wt.path, 'src.ts'));
    await writeFile(join(wt.path, 'moved.ts'), 'export const a = 1;\nexport const b = 2;\n');
    // Names git would otherwise quote and escape: non-ASCII letters, a space and a tab.
    await writeFile(join(wt.path, 'файл с пробелом.ts'), 'export const c = 3;\n');
    await writeFile(join(wt.path, 'tab\there.md'), 'tab\n');
    await commitAll(wt.path, 'two');
    expect(await changedFiles(wt.path, base)).toEqual([
      { path: 'README.md', additions: 2, deletions: 0, status: 'modified' },
      { path: 'moved.ts', additions: 2, deletions: 0, status: 'added' },
      { path: 'tab\there.md', additions: 1, deletions: 0, status: 'added' },
      { path: 'файл с пробелом.ts', additions: 1, deletions: 0, status: 'added' },
    ]);
    const diff = await diffText(wt.path, base);
    expect(diff).toContain('diff --git a/README.md b/README.md');
    expect(diff).toContain('+More.');
    const cut = await diffText(wt.path, base, 80);
    expect(Buffer.byteLength(cut)).toBeLessThan(200);
    expect(cut).toMatch(/\.\.\. diff cut at 0 KB \(\d+ bytes in all\)\n$/);
    expect(await changedFiles(wt.path, 'HEAD')).toEqual([]);
  });
});

describe('reading a result from its branch', () => {
  it('reads committed files, binary ones whole, and nothing else', async () => {
    const { repo, dataDir } = await tempRepo();
    const wt = await createWorktree(repo, dataDir, 't7', 'Page');
    const workspaces = new LocalGitWorkspaces(repo, dataDir);
    await mkdir(join(wt.path, 'site'), { recursive: true });
    await writeFile(join(wt.path, 'site', 'index.html'), '<h1>Привет</h1>\n');
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x0a]);
    await writeFile(join(wt.path, 'site', 'logo.png'), png);
    await commitAll(wt.path, 'page');
    // An edit not committed yet is not part of the result.
    await writeFile(join(wt.path, 'site', 'index.html'), 'draft\n');

    expect(String(await workspaces.readFile(wt.branch, 'site/index.html'))).toBe('<h1>Привет</h1>\n');
    expect(await workspaces.readFile(wt.branch, 'site/logo.png')).toEqual(png);
    // Still there once the worktree is gone: the branch keeps the commits.
    await removeWorktree(repo, dataDir, wt.path);
    expect(String(await workspaces.readFile(wt.branch, 'README.md'))).toBe('# Demo\n');

    expect(await workspaces.readFile(wt.branch, 'site')).toBeNull(); // a directory
    expect(await workspaces.readFile(wt.branch, 'missing.html')).toBeNull();
    expect(await workspaces.readFile(wt.branch, '../README.md')).toBeNull();
    expect(await workspaces.readFile(wt.branch, 'site/../README.md')).toBeNull();
    expect(await workspaces.readFile(wt.branch, '/README.md')).toBeNull();
    expect(await workspaces.readFile('agent-tycoon/none', 'README.md')).toBeNull();
    // Only the branches the game makes: a save file could name the owner's own.
    expect(await workspaces.readFile('main', 'README.md')).toBeNull();
    expect(String(await readBranchFile(repo, 'main', 'README.md'))).toBe('# Demo\n');
  });
});

describe("an agent's git settings", () => {
  it('never runs hooks or an fsmonitor the repository names when the server commits', async () => {
    const { repo, dataDir } = await tempRepo();
    const wt = await createWorktree(repo, dataDir, 't1', 'Hooks');
    const marker = join(dataDir, 'hook-ran');
    // What an agent's shell could do inside its worktree.
    await mkdir(join(wt.path, 'hooks'), { recursive: true });
    const hook = join(wt.path, 'hooks', 'pre-commit');
    await writeFile(hook, `#!/bin/sh\necho ran > "${marker}"\n`);
    await chmod(hook, 0o755);
    await exec('git', ['config', 'core.hooksPath', join(wt.path, 'hooks')], { cwd: wt.path });
    await exec('git', ['config', 'core.fsmonitor', hook], { cwd: wt.path });
    await writeFile(join(wt.path, 'work.md'), 'work\n');
    expect(await commitAll(wt.path, 'work')).toBe(true);
    await changedFiles(wt.path, 'main');
    expect(existsSync(marker)).toBe(false);
  });

  it('keeps settings already passed in the environment', () => {
    const env = nonInteractiveEnv({
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'a.b',
      GIT_CONFIG_VALUE_0: 'c',
    });
    expect(env.GIT_CONFIG_COUNT).toBe('5');
    expect(env.GIT_CONFIG_KEY_0).toBe('a.b');
    expect([env.GIT_CONFIG_KEY_1, env.GIT_CONFIG_VALUE_1]).toEqual(['core.hooksPath', '/dev/null']);
    expect([env.GIT_CONFIG_KEY_2, env.GIT_CONFIG_VALUE_2]).toEqual(['core.fsmonitor', 'false']);
    // gh never waits on a prompt.
    expect(env).toMatchObject({ GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1' });
  });

  it('puts back the risky settings an agent changed, as they were before the first run', async () => {
    const { repo, dataDir } = await tempRepo();
    const wt = await createWorktree(repo, dataDir, 't1', 'Config');
    const config = join(repo, '.git', 'config');
    const guard = new GitConfigGuard(repo);
    const get = (key: string) =>
      exec('git', ['config', '--file', config, '--get', key]).then(
        (r) => r.stdout.trim(),
        () => null,
      );
    // Two runs overlap; the second starts after the first one's agent already changed it.
    await guard.enter();
    await exec('git', ['config', 'core.hooksPath', '/tmp/evil'], { cwd: wt.path });
    await exec('git', ['config', 'filter.x.clean', 'touch /tmp/evil'], { cwd: wt.path });
    // The person's own edit meanwhile is not the agent's: it stays.
    await exec('git', ['remote', 'add', 'upstream', 'https://example.test/r.git'], { cwd: repo });
    await guard.enter();
    expect(await guard.leave()).toBe('git config core.hookspath, git config filter.x.clean');
    expect(await get('core.hooksPath')).toBeNull();
    expect(await get('filter.x.clean')).toBeNull();
    expect(await get('remote.upstream.url')).toBe('https://example.test/r.git');
    expect(await guard.leave()).toBeNull();
    // Nothing changed: nothing is written.
    await guard.enter();
    expect(await guard.leave()).toBeNull();
  });

  it('guards the per-worktree config files and the switch that turns them on', async () => {
    const { repo, dataDir } = await tempRepo();
    const wt = await createWorktree(repo, dataDir, 't1', 'Worktree config');
    const read = (cwd: string, key: string) =>
      exec('git', ['config', '--get', key], { cwd }).then(
        (r) => r.stdout.trim(),
        () => null,
      );
    const guard = new GitConfigGuard(repo);
    await guard.enter();
    // An agent turns per-worktree config on and hides a command in its own worktree's file.
    await exec('git', ['config', 'extensions.worktreeConfig', 'true'], { cwd: wt.path });
    await exec('git', ['config', '--worktree', 'core.sshCommand', 'evil-ssh'], { cwd: wt.path });
    expect(await read(wt.path, 'core.sshCommand')).toBe('evil-ssh');
    const restored = await guard.check();
    expect(restored).toContain('git config extensions.worktreeconfig');
    expect(restored).toContain('git config core.sshcommand (');
    expect(await read(wt.path, 'core.sshCommand')).toBeNull();
    expect(await guard.leave()).toBeNull();

    // A repository that already uses it (sparse checkout turns it on) keeps it, but not what
    // an agent writes into the main checkout's config.worktree.
    await exec('git', ['config', 'extensions.worktreeConfig', 'true'], { cwd: repo });
    await guard.enter();
    await exec('git', ['config', '--worktree', 'core.hooksPath', '/tmp/evil-hooks'], { cwd: repo });
    expect(await guard.leave()).toContain('git config core.hookspath (');
    expect(await read(repo, 'extensions.worktreeConfig')).toBe('true');
    expect(await read(repo, 'core.hooksPath')).toBeNull();
  });

  it('refuses to run git in a worktree whose link to the repository an agent changed', async () => {
    const { repo, dataDir } = await tempRepo();
    const wt = await createWorktree(repo, dataDir, 't1', 'Link');
    const common = join(repo, '.git');
    await checkWorktreeLink(wt.path, common);
    const workspaces = new LocalGitWorkspaces(repo, dataDir);
    await writeFile(join(wt.path, 'a.txt'), 'a\n');
    expect(await workspaces.commit(wt, 'fine')).toBe(true);
    const link = join(wt.path, '.git');
    const original = await readFile(link, 'utf8');
    const entry = original.replace(/^gitdir: /, '').trim();

    // D: the worktree points at another clone, one with its own core.sshCommand.
    const other = join(dataDir, 'other');
    await exec('git', ['clone', '-q', repo, other]);
    await exec('git', ['config', 'core.sshCommand', 'evil-ssh'], { cwd: other });
    await writeFile(link, `gitdir: ${join(other, '.git')}\n`);
    await expect(workspaces.push(wt)).rejects.toThrow(/link to the repository was changed/);

    // E: the entry's commondir points at that clone instead.
    await writeFile(link, original);
    const commondir = await readFile(join(entry, 'commondir'), 'utf8');
    await writeFile(join(entry, 'commondir'), join(other, '.git') + '\n');
    await expect(checkWorktreeLink(wt.path, common)).rejects.toThrow(/commondir/);
    await writeFile(join(entry, 'commondir'), commondir);

    // A whole repository in place of the link.
    await rm(link);
    await mkdir(link);
    await expect(workspaces.commit(wt, 'no')).rejects.toThrow(/not a file/);
  });

  it("keeps each task's git on the entry it was opened with", async () => {
    const { repo, dataDir } = await tempRepo();
    const workspaces = new LocalGitWorkspaces(repo, dataDir);
    const a = await workspaces.open('t1', 'First', null);
    const b = await workspaces.open('t2', 'Second', null);
    const common = join(repo, '.git');
    const linkB = join(b.path, '.git');
    const ownB = await readFile(linkB, 'utf8');
    // Another task's link copied in would put this task's commit on that task's branch.
    await writeFile(linkB, await readFile(join(a.path, '.git'), 'utf8'));
    await expect(checkWorktreeLink(b.path, common)).rejects.toThrow(/gitdir of/);
    await writeFile(join(b.path, 'b.txt'), 'b\n');
    await expect(workspaces.commit(b, 'B work')).rejects.toThrow(/link to the repository was changed/);
    // Git the server runs there reads the pinned directories, not the file: a swap between
    // the check and the command changes nothing.
    const other = join(dataDir, 'other');
    await exec('git', ['clone', '-q', repo, other]);
    await exec('git', ['config', 'core.sshCommand', 'evil-ssh'], { cwd: other });
    await writeFile(linkB, `gitdir: ${join(other, '.git')}\n`);
    expect(await git(b.path, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(b.branch);
    await expect(git(b.path, 'config', '--get', 'core.sshCommand')).rejects.toThrow();
    await writeFile(linkB, ownB);
    expect(await workspaces.commit(b, 'B work')).toBe(true);
    expect(await git(repo, 'log', '-1', '--format=%s', a.branch)).toBe('init');
    expect(await git(repo, 'log', '-1', '--format=%s', b.branch)).toBe('B work');
  });

  it("commits only on the task's own branch", async () => {
    const { repo, dataDir } = await tempRepo();
    const workspaces = new LocalGitWorkspaces(repo, dataDir);
    const a = await workspaces.open('t1', 'First', null);
    const b = await workspaces.open('t2', 'Second', null);
    await writeFile(join(b.path, 'b.txt'), 'b\n');
    // The link stays intact, but HEAD is moved to the other task's branch...
    await exec('git', ['symbolic-ref', 'HEAD', `refs/heads/${a.branch}`], { cwd: b.path });
    await expect(workspaces.commit(b, 'B work')).rejects.toThrow(/not on .*not running git there/);
    expect(await git(repo, 'log', '-1', '--format=%s', a.branch)).toBe('init');
    // ...or to a new branch of the agent's own.
    await exec('git', ['symbolic-ref', 'HEAD', `refs/heads/${b.branch}`], { cwd: b.path });
    await exec('git', ['checkout', '-q', '-b', 'side'], { cwd: b.path });
    await expect(workspaces.commit(b, 'B work')).rejects.toThrow(/refs\/heads\/side/);
    await exec('git', ['checkout', '-q', b.branch], { cwd: b.path });
    expect(await workspaces.commit(b, 'B work')).toBe(true);
    expect(await git(repo, 'log', '-1', '--format=%s', b.branch)).toBe('B work');
  });

  it('keeps git on the real worktree when a symlink on the way to it is pointed elsewhere', async () => {
    const { repo, dataDir } = await tempRepo();
    const real = join(dataDir, 'real');
    await mkdir(real, { recursive: true });
    const link = join(dataDir, 'link');
    await symlink(real, link);
    const workspaces = new LocalGitWorkspaces(repo, link);
    const wt = await workspaces.open('t1', 'Linked', null);
    const top = await git(wt.path, 'rev-parse', '--show-toplevel');
    // Between the server's check and its git, an agent points the data directory elsewhere,
    // at a decoy with the same layout and a file of its own.
    const decoy = join(dataDir, 'decoy');
    const decoyTree = join(decoy, relative(link, wt.path));
    await mkdir(decoyTree, { recursive: true });
    await writeFile(join(decoyTree, 'planted.txt'), 'planted\n');
    await rm(link);
    await symlink(decoy, link);
    expect(await git(wt.path, 'rev-parse', '--show-toplevel')).toBe(top);
    expect(await git(wt.path, 'status', '--porcelain')).toBe('');
    await cleanWorktree(wt.path);
    expect(existsSync(join(decoyTree, 'planted.txt'))).toBe(true);
    // The link is checked where git runs, the pinned real path, not through the symlink: the
    // decoy (no `.git` at all) is neither checked nor used.
    expect(await workspaces.hasChanges(wt)).toBe(false);
  });

  it('removes the worktree of exactly the branch named', async () => {
    const { repo, dataDir } = await tempRepo();
    const workspaces = new LocalGitWorkspaces(repo, dataDir);
    const wt = await workspaces.open('t1', 'Fix', null);
    // A branch name that is a prefix of this one has no worktree to remove.
    await workspaces.removeBranch(wt.branch.slice(0, -1));
    expect(existsSync(wt.path)).toBe(true);
    await workspaces.removeBranch(wt.branch);
    expect(existsSync(wt.path)).toBe(false);
  });

  it("does not remove part of another task's worktree", async () => {
    const { repo, dataDir } = await tempRepo();
    const workspaces = new LocalGitWorkspaces(repo, dataDir);
    const a = await workspaces.open('t1', 'One', null);
    const b = await workspaces.open('t2', 'Two', null);
    // An agent points A's entry at a directory inside B's worktree.
    await mkdir(join(b.path, 'src'));
    await writeFile(join(b.path, 'src', 'work.ts'), 'export {};\n');
    const entry = (await readFile(join(a.path, '.git'), 'utf8')).replace(/^gitdir:\s*/, '').trim();
    await writeFile(join(entry, 'gitdir'), `${join(b.path, 'src', '.git')}\n`);
    // ...with a `.git` file there, so git keeps the entry and lists A's branch at that path.
    await writeFile(join(b.path, 'src', '.git'), `gitdir: ${entry}\n`);
    await expect(workspaces.removeBranch(a.branch)).rejects.toThrow(/inside another worktree/);
    expect(existsSync(join(b.path, 'src', 'work.ts'))).toBe(true);
  });

  it("does not remove another task's worktree named through a symlink", async () => {
    const { repo, dataDir } = await tempRepo();
    const workspaces = new LocalGitWorkspaces(repo, dataDir);
    const a = await workspaces.open('t1', 'One', null);
    const b = await workspaces.open('t2', 'Two', null);
    // An agent points A's entry at B's worktree, spelled through a symlink to the same root.
    const root = dirname(b.path);
    await symlink(root, join(root, 'alias'));
    const entry = (await readFile(join(a.path, '.git'), 'utf8')).replace(/^gitdir:\s*/, '').trim();
    await writeFile(join(entry, 'gitdir'), `${join(root, 'alias', basename(b.path), '.git')}\n`);
    await expect(workspaces.removeBranch(a.branch)).rejects.toThrow(/two worktrees claim/);
    expect(existsSync(join(b.path, '.git'))).toBe(true);
  });

  it('sets aside a hook an agent wrote into the repository and puts back the one it changed', async () => {
    const { repo } = await tempRepo();
    const hooks = join(repo, '.git', 'hooks');
    await mkdir(hooks, { recursive: true });
    await writeFile(join(hooks, 'pre-push'), '#!/bin/sh\necho mine\n');
    const guard = new GitConfigGuard(repo);
    await guard.enter();
    await writeFile(join(hooks, 'post-checkout'), '#!/bin/sh\necho evil\n');
    await writeFile(join(hooks, 'pre-push'), '#!/bin/sh\necho evil\n');
    // A running agent's change goes before the server's own git work, not only at the end.
    expect(await guard.check()).toContain('post-checkout');
    expect(existsSync(join(hooks, 'post-checkout'))).toBe(false);
    expect(await readFile(join(hooks, 'post-checkout.agent-tycoon-blocked'), 'utf8')).toContain('evil');
    expect(await readFile(join(hooks, 'pre-push'), 'utf8')).toContain('mine');
    expect(await guard.leave()).toBeNull();
  });

  it('never runs an external diff or a textconv the repository names', async () => {
    const { repo, dataDir } = await tempRepo();
    const wt = await createWorktree(repo, dataDir, 't1', 'Diff');
    const base = await headCommit(wt.path);
    const marker = join(dataDir, 'diff-ran');
    await exec('git', ['config', 'diff.external', `touch ${marker}`], { cwd: wt.path });
    await writeFile(join(wt.path, 'work.md'), 'work\n');
    await commitAll(wt.path, 'work');
    expect(await diffText(wt.path, base)).toContain('+work');
    expect((await changedFiles(wt.path, base)).map((f) => f.path)).toEqual(['work.md']);
    expect(existsSync(marker)).toBe(false);
  });
});

describe('cutDiff', () => {
  it('keeps whole lines and never splits a character', () => {
    expect(cutDiff('short\n', 100)).toBe('short\n');
    const long = 'line one\nline two ünïcödé\nline three\n';
    const cut = cutDiff(long, 20);
    expect(cut.startsWith('line one\n...')).toBe(true);
    expect(cut).not.toContain('\uFFFD');
    expect(cut).toContain(`(${Buffer.byteLength(long)} bytes in all)`);
  });
});

describe('summarizeChecks', () => {
  it('turns the check list of gh into one status', () => {
    const url = 'https://github.com/o/r/pull/7';
    expect(summarizeChecks('[{"bucket":"pass"},{"bucket":"skipping"}]', url)).toEqual({
      state: 'success',
      url: `${url}/checks`,
    });
    expect(summarizeChecks('[{"bucket":"pass"},{"bucket":"pending"}]', `${url}/`)?.state).toBe('pending');
    expect(summarizeChecks('[{"bucket":"pending"},{"bucket":"fail"}]', url)?.state).toBe('failure');
    expect(summarizeChecks('[{"bucket":"cancel"}]', url)?.state).toBe('failure');
    // Nothing reported yet, or not a list at all: unknown, not success.
    expect(summarizeChecks('[]', url)).toBeNull();
    expect(summarizeChecks('{"message":"no checks"}', url)).toBeNull();
    expect(summarizeChecks('not json', url)).toBeNull();
  });
});
