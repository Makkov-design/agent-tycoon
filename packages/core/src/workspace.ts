import { realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { TaskCi, TaskFile } from '@agent-tycoon/shared';
import {
  changedFiles,
  checkWorktreeLink,
  pinnedWorktree,
  pinWorktree,
  unpinWorktree,
  cleanWorktree,
  commitAll,
  createPullRequest,
  diffStat,
  diffText,
  git,
  GitConfigGuard,
  hasChanges,
  headCommit,
  openWorktree,
  pullRequestChecks,
  pushBranch,
  readBranchFile,
  removeBranchWorktree,
  removeWorktree,
} from './git';
import { detectCheckCommand, runCheckCommand } from './check';
import type { CheckRun } from './check';
import type { AgentRunner } from './types';

/** What a run of commits changed: the files with their counts and the unified diff (cut, see `cutDiff`). */
export interface WorkspaceChanges {
  files: TaskFile[];
  diff: string;
}

/** A checkout an agent works in: a directory on its own branch. */
export interface Workspace {
  /** Where the agent runs; `AgentJob.cwd` for every job of the task. */
  path: string;
  branch: string;
}

/**
 * Where agents' workspaces live and how their results leave them. The orchestrator talks to
 * workspaces only through this interface, so the same orchestration runs against a local
 * git checkout today and against a container or a hosted repository later.
 *
 * Every method takes the workspace it acts on; `open` is the only one that needs the task.
 */
export interface WorkspaceProvider {
  /**
   * A directory holding the repository as it is now, for jobs that only read it (planning).
   * Locally this is the user's checkout; a hosted provider returns its own checkout.
   */
  repository(): Promise<string>;
  /**
   * The workspace of a parent task, created on first use. `branch` is the branch the task
   * recorded earlier (after a restart), or null for a new task; an existing branch is reused
   * so earlier commits survive.
   */
  open(taskId: string, title: string, branch: string | null): Promise<Workspace>;
  /** Removes a workspace; the branch and its commits stay. */
  remove(workspace: Workspace): Promise<void>;
  /** Removes whatever workspace has `branch` checked out, when one exists. */
  removeBranch(branch: string): Promise<void>;
  /**
   * Drops uncommitted edits and untracked files; `ignored` drops the ignored ones too
   * (dependencies, build output, caches), as after a check.
   */
  clean(workspace: Workspace, options?: { ignored?: boolean }): Promise<void>;
  /** True when the workspace has uncommitted edits or untracked files. */
  hasChanges(workspace: Workspace): Promise<boolean>;
  /** The commit the workspace is at. */
  head(workspace: Workspace): Promise<string>;
  /** Stages and commits everything; false when there was nothing to commit. */
  commit(workspace: Workspace, message: string): Promise<boolean>;
  /** A short description of what changed between `base` and the workspace's head. */
  diffStat(workspace: Workspace, base: string): Promise<string>;
  /** The files and the unified diff of the commits between `base` and the workspace's head. */
  changes(workspace: Workspace, base: string): Promise<WorkspaceChanges>;
  /** What the checks of a pull request say now; null when that cannot be known (no forge, none yet). */
  checks(prUrl: string): Promise<TaskCi | null>;
  /**
   * The check command the files of a workspace suggest (`detectCheckCommand`), or of the
   * repository as it is now when `workspace` is null; null when they suggest none.
   */
  detectCheck(workspace: Workspace | null): Promise<string | null>;
  /** Runs the repository's check command in a workspace (milestone 14). */
  runCheck(workspace: Workspace, command: string, signal?: AbortSignal): Promise<CheckRun>;
  /** The commit a workspace's branch started from (where it left the repository's HEAD); null when unknown. */
  forkPoint(workspace: Workspace): Promise<string | null>;
  /** Publishes the branch to where reviewers can see it. */
  push(workspace: Workspace): Promise<void>;
  /** Opens a draft pull request for the pushed branch; null when there is nowhere to open one. */
  openPullRequest(workspace: Workspace, title: string, body: string): Promise<string | null>;
  /**
   * A file as committed on a task's branch, for the owner to open the result in a browser;
   * null when there is no such file (see `readBranchFile`). Works with or without the workspace.
   */
  readFile(branch: string, path: string): Promise<Buffer | null>;
  /**
   * Called before an agent runs (`enter`) and after the run (`leave`): the repository's
   * settings an agent changed meanwhile are put back, and `leave` names what was put back;
   * `check` does the same at once, before the server's own git work while agents still run.
   * Optional: a provider whose workspaces share nothing with the person's own checkout skips it.
   */
  guard?: { enter(): Promise<void>; leave(): Promise<string | null>; check(): Promise<string | null> };
}

/**
 * Where agents run: a runner executes jobs, a workspace provider gives each task a place to
 * work. Today both are local (the Claude Agent SDK on this machine, git worktrees under the
 * data directory); a hosted deployment supplies its own pair.
 */
export interface AgentExecutor {
  runner: AgentRunner;
  workspaces: WorkspaceProvider;
}

/**
 * Workspaces as git worktrees of a local repository, under `<dataDir>/worktrees`, each on an
 * `agent-tycoon/<task>` branch. The user's own checkout is never touched; nothing outside the
 * worktrees directory is ever adopted or deleted. Before the server runs git in a worktree, its
 * link to the repository is checked (`checkWorktreeLink`): an agent cannot point it elsewhere.
 */
export class LocalGitWorkspaces implements WorkspaceProvider {
  readonly guard: GitConfigGuard;
  private common: Promise<string> | null = null;

  constructor(
    readonly repoPath: string,
    readonly dataDir: string,
  ) {
    this.guard = new GitConfigGuard(repoPath);
  }

  repository(): Promise<string> {
    return Promise.resolve(this.repoPath);
  }

  async open(taskId: string, title: string, branch: string | null): Promise<Workspace> {
    const workspace = await openWorktree(this.repoPath, this.dataDir, taskId, title, branch);
    // Pinned while the link is the one git just wrote (or, reopened, one still intact): the
    // real path is resolved first, and the link is checked through that same path.
    const common = await this.commonDir();
    const real = await realpath(workspace.path);
    pinWorktree(workspace.path, await checkWorktreeLink(real, common), common, real);
    return workspace;
  }

  async remove(workspace: Workspace): Promise<void> {
    await removeWorktree(this.repoPath, this.dataDir, workspace.path);
    unpinWorktree(workspace.path);
  }

  removeBranch(branch: string): Promise<void> {
    return removeBranchWorktree(this.repoPath, this.dataDir, branch);
  }

  private commonDir(): Promise<string> {
    this.common ??= git(this.repoPath, 'rev-parse', '--git-common-dir').then((dir) =>
      resolve(this.repoPath, dir),
    );
    return this.common;
  }

  /**
   * The worktree's path, once its link to the repository is known to be the one it was opened
   * with; git then runs there on the pinned git directories, not on what the files say.
   */
  private async linked(workspace: Workspace): Promise<string> {
    const common = await this.commonDir();
    // Checked where git will run: the pinned real path, or the real path resolved now.
    const pin = pinnedWorktree(workspace.path);
    const real = pin?.workTree ?? (await realpath(workspace.path));
    const entry = await checkWorktreeLink(real, common);
    if (pin === null) pinWorktree(workspace.path, entry, common, real);
    else if (pin.gitDir !== entry)
      throw new Error(
        "the worktree's link to the repository was changed (another task's entry); not running git there",
      );
    // And on the task's own branch: an agent can move HEAD (`git checkout -b`, `git symbolic-ref`)
    // without touching the link, and the commit would land on another branch.
    const head = await git(workspace.path, 'symbolic-ref', '-q', 'HEAD').catch(() => '');
    if (head !== `refs/heads/${workspace.branch}`)
      throw new Error(
        `the worktree is on ${head || 'a detached HEAD'}, not on ${workspace.branch}; not running git there`,
      );
    return workspace.path;
  }

  async clean(workspace: Workspace, options: { ignored?: boolean } = {}): Promise<void> {
    return cleanWorktree(await this.linked(workspace), options.ignored ?? false);
  }

  async hasChanges(workspace: Workspace): Promise<boolean> {
    return hasChanges(await this.linked(workspace));
  }

  async head(workspace: Workspace): Promise<string> {
    return headCommit(await this.linked(workspace));
  }

  async commit(workspace: Workspace, message: string): Promise<boolean> {
    return commitAll(await this.linked(workspace), message);
  }

  async diffStat(workspace: Workspace, base: string): Promise<string> {
    return diffStat(await this.linked(workspace), base);
  }

  async changes(workspace: Workspace, base: string): Promise<WorkspaceChanges> {
    await this.linked(workspace);
    const [files, diff] = await Promise.all([
      changedFiles(workspace.path, base),
      diffText(workspace.path, base),
    ]);
    return { files, diff };
  }

  checks(prUrl: string): Promise<TaskCi | null> {
    return pullRequestChecks(this.repoPath, prUrl);
  }

  async detectCheck(workspace: Workspace | null): Promise<string | null> {
    return detectCheckCommand(workspace ? await this.linked(workspace) : this.repoPath);
  }

  async runCheck(workspace: Workspace, command: string, signal?: AbortSignal): Promise<CheckRun> {
    return runCheckCommand(await this.linked(workspace), command, signal);
  }

  async forkPoint(workspace: Workspace): Promise<string | null> {
    const path = await this.linked(workspace);
    try {
      return await git(path, 'merge-base', 'HEAD', await git(this.repoPath, 'rev-parse', 'HEAD'));
    } catch {
      return null;
    }
  }

  async push(workspace: Workspace): Promise<void> {
    return pushBranch(await this.linked(workspace), workspace.branch);
  }

  async openPullRequest(workspace: Workspace, title: string, body: string): Promise<string | null> {
    return createPullRequest(await this.linked(workspace), title, body);
  }

  readFile(branch: string, path: string): Promise<Buffer | null> {
    // Only the branches `open` makes: a save file names any branch it likes.
    if (!branch.startsWith('agent-tycoon/')) return Promise.resolve(null);
    return readBranchFile(this.repoPath, branch, path);
  }
}
