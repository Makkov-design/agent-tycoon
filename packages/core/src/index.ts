/**
 * `@agent-tycoon/core`: everything that makes real agents do real work on a repository.
 *
 * The package knows nothing about the office, the browser or the HTTP server: it takes a
 * `World` (the shared game model), an `AgentRunner` (how an agent is executed) and a
 * `WorkspaceProvider` (where its workspace lives), and mirrors every visible step of the work
 * into the world. `apps/server` hosts it today; a future hosted deployment can host the same
 * core with a different runner and workspace provider.
 */
export * from './types';
export * from './workspace';
export * from './check';
export * from './assistant';
export * from './orchestrator';
export * from './fakeRunner';
export * from './sdkRunner';
export * from './limits';
export * from './prompts';
export * from './setup';
export {
  changedFiles,
  cleanWorktree,
  commitAll,
  cutDiff,
  createPullRequest,
  createWorktree,
  diffStat,
  diffText,
  git,
  hasChanges,
  headCommit,
  isGitRepo,
  isInside,
  MAX_BRANCH_FILE_BYTES,
  nonInteractiveEnv,
  openWorktree,
  pullRequestChecks,
  pushBranch,
  readBranchFile,
  removeBranchWorktree,
  removeWorktree,
  repoName,
  slugify,
  summarizeChecks,
} from './git';
export type { Worktree } from './git';
