import type { AuthMode } from './types';

/**
 * What real agents need before they can work (milestone 23), as the server finds it on this
 * computer: Git, a Claude sign-in, a project folder with a first commit, and, optionally, a
 * GitHub sign-in for pull requests. Each item says what is wrong, so the «Readiness» screen can
 * offer the fix next to it. Asked over HTTP (`GET /api/readiness`), never part of the world:
 * it describes the computer, not the office, and is stale the moment it is saved.
 */
export interface Readiness {
  git: ReadinessGit;
  claude: ReadinessClaude;
  project: ReadinessProject;
  github: ReadinessGithub;
  /** The desktop app can show the system's folder picker (`POST /api/readiness/pick`). */
  picker: boolean;
}

export interface ReadinessGit {
  ok: boolean;
  /** What `git --version` said, e.g. `2.47.1.windows.1`; null when Git was not found. */
  version: string | null;
}

/**
 * Why the agents cannot sign in to Claude: no Claude Code login on this computer
 * (`signed_out`), the login stopped working (`expired`: the agents paused on it), no API key
 * in API-key mode (`no_key`), or the Claude Code binary that ships with the game is missing
 * (`no_cli`). `unknown`: the check itself failed.
 */
export type ClaudeProblem = 'signed_out' | 'expired' | 'no_key' | 'no_cli' | 'unknown';

export interface ReadinessClaude {
  ok: boolean;
  /** The sign-in the agents use (`settings.agents.auth`). */
  auth: AuthMode;
  problem: ClaudeProblem | null;
  /** The sign-in started from the screen, while it runs or after it failed; null otherwise. */
  signIn: SignIn | null;
}

/**
 * Why there is no project the agents can work in: none was chosen (`none`), the one saved
 * last time is gone or is no longer a Git repository (`lost`, with its path), or it has no
 * commit yet (`no_commit`), so there is nothing to branch from.
 */
export type ProjectProblem = 'none' | 'lost' | 'no_commit';

export interface ReadinessProject {
  ok: boolean;
  /** The project's folder, or the lost one's; null when none was chosen. */
  path: string | null;
  problem: ProjectProblem | null;
  /** The project is the sandbox the game made in its data folder. */
  sandbox: boolean;
}

/**
 * Why the game cannot open pull requests: the GitHub CLI is not installed (`no_gh`) or not
 * signed in (`signed_out`). Optional: without it the work stays in a branch on this computer.
 */
export type GithubProblem = 'no_gh' | 'signed_out';

export interface ReadinessGithub {
  ok: boolean;
  problem: GithubProblem | null;
  signIn: SignIn | null;
}

/**
 * A sign-in the server started for the owner (Claude Code's own `claude auth login`, or
 * `gh auth login --web`); the program itself opens the browser.
 */
export interface SignIn {
  state: 'running' | 'failed';
  /**
   * The page to sign in on, when the program printed one: for Claude, the page that shows a
   * code to paste back (`POST /api/readiness/claude/code`) if the browser did not finish on its
   * own; for GitHub, the device page where `code` is typed.
   */
  url: string | null;
  /** GitHub's one-time code to type on its page; null for Claude. */
  code: string | null;
  /** Why it failed, in the program's own words (one line, cut short); null while running. */
  error: string | null;
}

/**
 * What a folder is to the game (`POST /api/readiness/pick`): a Git repository with commits
 * (`repo`, ready to use), a repository without a commit (`no_commit`), a folder without Git
 * (`no_git`; both can be prepared with the owner's yes), or a place the game will not put a
 * repository in (`unsafe`: a drive's root, the home folder itself, the game's own data, or
 * more files than a project has; `missing`: not a folder at all).
 */
export const FOLDER_STATES = ['repo', 'no_commit', 'no_git', 'unsafe', 'missing'] as const;
export type FolderState = (typeof FOLDER_STATES)[number];

/** A folder the owner picked, and what it is. */
export interface PickedFolder {
  path: string;
  state: FolderState;
}

/** Where to get what the readiness screen cannot install itself. */
export const READINESS_LINKS = {
  git: 'https://git-scm.com/downloads',
  gh: 'https://cli.github.com/',
} as const;

/** The paths of the readiness API, next to `/api/health`. */
export const READINESS_PATH = '/api/readiness';

/** True when every item real agents need is in order (GitHub is optional). */
export function ready(readiness: Readiness): boolean {
  return readiness.git.ok && readiness.claude.ok && readiness.project.ok;
}
