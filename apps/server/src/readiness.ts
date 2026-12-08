import { join, resolve } from 'node:path';
import {
  agentEnv,
  claudeBinary,
  claudeSignedIn,
  createSandbox,
  githubSignedIn,
  hasCommits,
  inspectFolder,
  isGitRepo,
  nonInteractiveEnv,
  prepareRepository,
  realFolder,
  runTool,
  SignInProcess,
  toolVersion,
} from '@agent-tycoon/core';
import type { FastifyInstance } from 'fastify';
import { READINESS_PATH } from '@agent-tycoon/shared';
import type {
  ClaudeProblem,
  PickedFolder,
  Readiness,
  ReadinessClaude,
  ReadinessGithub,
  ReadinessProject,
} from '@agent-tycoon/shared';
import type { GameHub } from './hub';

export interface ReadinessOptions {
  hub: GameHub;
  dataDir: string;
  /** The API key the agents would sign in with by key (decision 25), if any. */
  apiKey: () => string | null;
  /** The project saved last time that could not be opened at start: shown as lost until another is chosen. */
  lostRepo?: string | null;
  /** The desktop shell's folder picker (`desktop.ts`); absent outside the desktop app. */
  pickFolder?: () => Promise<string | null>;
  /** The Claude Code binary to ask; by default the one the Agent SDK runs (`claudeBinary`). */
  claudeBinary?: string | null;
  /** How Git and the GitHub CLI are asked; tests replace them. */
  gitVersion?: () => Promise<string | null>;
  github?: () => Promise<'ok' | 'no_gh' | 'signed_out'>;
  /** The GitHub CLI's command; tests point it at a stand-in. */
  gh?: string;
}

/** A refusal the screen translates (`readiness.error.<code>`). */
export class ReadinessError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** How long a finished check is reused: the screen polls while a sign-in runs. */
const CACHE_MS = 2000;

/**
 * Milestone 23: what this computer still needs before real agents can work, and the fixes the
 * «Readiness» screen offers: a sandbox, a project folder (made a repository with the owner's
 * yes), and the Claude and GitHub sign-ins, started here and finished by the owner in the
 * browser. Nothing of it goes into the world: it is about the computer, not the office.
 */
export class ReadinessService {
  private claude: SignInProcess | null = null;
  private github: SignInProcess | null = null;
  private lost: string | null;
  private cached: { at: number; value: Promise<Readiness> } | null = null;
  /** A change of project or a picker in progress: one at a time. */
  private busy = false;

  constructor(private options: ReadinessOptions) {
    this.lost = options.lostRepo ?? null;
  }

  private get world() {
    return this.options.hub.world;
  }

  /** Every item, as it is now (a check younger than `CACHE_MS` is reused). */
  check(fresh = false): Promise<Readiness> {
    const now = Date.now();
    if (!fresh && this.cached && now - this.cached.at < CACHE_MS) return this.cached.value;
    const value = this.measure();
    this.cached = { at: now, value };
    // A failed check is not kept: the next one tries again.
    value.catch(() => {
      if (this.cached?.value === value) this.cached = null;
    });
    return value;
  }

  private async measure(): Promise<Readiness> {
    // Git first: finding one installed while the game runs puts it on the PATH the project check uses.
    const version = await (this.options.gitVersion ?? (() => toolVersion('git')))();
    const [claude, github, project] = await Promise.all([
      this.checkClaude(),
      this.checkGithub(),
      this.checkProject(),
    ]);
    return {
      git: { ok: version !== null, version },
      claude,
      project,
      github,
      picker: Boolean(this.options.pickFolder),
    };
  }

  private async checkClaude(): Promise<ReadinessClaude> {
    const auth = this.world.settings.agents.auth;
    const signIn = this.claude?.state() ?? null;
    let problem: ClaudeProblem | null;
    if (auth === 'apiKey') {
      problem = this.options.apiKey() ? null : 'no_key';
    } else {
      const binary = this.binary();
      const signed = binary ? await claudeSignedIn(binary, agentEnv(process.env, {}, 'subscription')) : null;
      problem = !binary ? 'no_cli' : signed === null ? 'unknown' : signed ? null : 'signed_out';
    }
    // Signed in on paper, but the agents stopped on the login: it no longer works.
    if (!problem && this.world.agentPause?.kind === 'auth') problem = 'expired';
    return { ok: problem === null, auth, problem, signIn };
  }

  private async checkGithub(): Promise<ReadinessGithub> {
    const status = await (this.options.github ?? githubSignedIn)();
    return {
      ok: status === 'ok',
      problem: status === 'ok' ? null : status,
      signIn: this.github?.state() ?? null,
    };
  }

  private async checkProject(): Promise<ReadinessProject> {
    const settings = this.world.settings;
    const path = settings.mode === 'real' ? settings.repoPath : null;
    const sandbox = (p: string | null) => p !== null && resolve(p) === this.sandboxPath();
    if (path) {
      if (!(await isGitRepo(path))) return { ok: false, path, problem: 'lost', sandbox: sandbox(path) };
      const committed = await hasCommits(path);
      return { ok: committed, path, problem: committed ? null : 'no_commit', sandbox: sandbox(path) };
    }
    if (this.lost) return { ok: false, path: this.lost, problem: 'lost', sandbox: sandbox(this.lost) };
    return { ok: false, path: null, problem: 'none', sandbox: false };
  }

  private binary(): string | null {
    return this.options.claudeBinary !== undefined ? this.options.claudeBinary : claudeBinary();
  }

  private sandboxPath(): string {
    return join(resolve(this.options.dataDir), 'sandbox');
  }

  /** Runs a change of project, one at a time; a fresh check follows. */
  private async exclusive<T>(work: () => Promise<T>): Promise<T> {
    if (this.busy) throw new ReadinessError('busy');
    this.busy = true;
    try {
      return await work();
    } finally {
      this.busy = false;
      this.cached = null;
    }
  }

  /** The agents move to this repository (as choosing it in the settings would). */
  private async use(path: string): Promise<void> {
    const refused = await this.options.hub.configure({ type: 'configure', repoPath: path });
    if (refused) throw new ReadinessError(refused);
    this.lost = null;
  }

  /** «Create a sandbox»: an empty project with a first commit in the data folder, used at once. */
  sandbox(): Promise<void> {
    return this.exclusive(async () => {
      let path: string;
      try {
        path = await createSandbox(this.options.dataDir);
      } catch (err) {
        console.error('[readiness] sandbox', err);
        throw new ReadinessError('prepare_failed');
      }
      await this.use(path);
    });
  }

  /** The system's folder picker of the desktop app: the folder chosen and what it is; null when cancelled. */
  pick(): Promise<PickedFolder | null> {
    const picker = this.options.pickFolder;
    if (!picker) return Promise.reject(new ReadinessError('no_picker'));
    return this.exclusive(async () => {
      const path = await picker();
      return path ? { path, state: await inspectFolder(path, this.options.dataDir) } : null;
    });
  }

  /**
   * Makes `path` the project. A folder without Git or without a commit is prepared first, but
   * only with `prepare` (the owner said yes to it); a place the game does not make a repository
   * of is refused (`folder_unsafe`, `folder_missing`).
   */
  useFolder(path: string, prepare: boolean): Promise<void> {
    return this.exclusive(async () => {
      // The folder a link points to is the one checked, prepared and used.
      const dir = realFolder(path);
      if (!dir) throw new ReadinessError('folder_missing');
      const state = await inspectFolder(dir, this.options.dataDir);
      if (state === 'unsafe' || state === 'missing') throw new ReadinessError(`folder_${state}`);
      if (state !== 'repo') {
        if (!prepare) throw new ReadinessError('needs_prepare');
        try {
          await prepareRepository(dir);
        } catch (err) {
          console.error('[readiness] prepare', err);
          throw new ReadinessError('prepare_failed');
        }
      }
      await this.use(dir);
    });
  }

  /**
   * «Sign in to Claude»: Claude Code's own sign-in (`claude auth login`) with the binary the
   * agents run, in their environment. It opens the browser itself; the screen shows the page it
   * printed in case it did not. When it succeeds, agents paused on the login try again.
   */
  claudeSignIn(): void {
    if (this.world.settings.agents.auth !== 'subscription') throw new ReadinessError('not_subscription');
    if (this.claude?.running) return;
    const binary = this.binary();
    if (!binary) throw new ReadinessError('no_cli');
    const signIn = new SignInProcess(
      binary,
      ['auth', 'login', '--claudeai'],
      agentEnv(process.env, {}, 'subscription'),
    );
    this.claude = signIn;
    this.cached = null;
    void signIn.done.then((ok) => {
      this.cached = null;
      if (!ok) return;
      if (this.world.agentPause?.kind === 'auth') this.options.hub.handle({ type: 'wake_agents' });
    });
  }

  /** The code the Claude sign-in page showed, typed into the waiting sign-in. */
  claudeCode(code: string): void {
    if (!this.claude?.answer(code)) throw new ReadinessError('no_sign_in');
  }

  /**
   * «Sign in to GitHub»: the GitHub CLI's device sign-in (`gh auth login --web`); the screen
   * shows the one-time code and the page to type it on. Once signed in, Git pushes to GitHub
   * with the same sign-in (`gh auth setup-git`), as the CLI offers when run by hand.
   */
  async githubSignIn(): Promise<void> {
    if (this.github?.running) return;
    const gh = this.options.gh ?? 'gh';
    if (!this.options.gh && !(await toolVersion('gh'))) throw new ReadinessError('no_gh');
    const signIn = new SignInProcess(
      gh,
      ['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web'],
      nonInteractiveEnv(),
    );
    this.github = signIn;
    this.cached = null;
    void signIn.done.then(async (ok) => {
      if (ok) await runTool(gh, ['auth', 'setup-git', '--hostname', 'github.com']);
      this.cached = null;
    });
  }

  /** Stops a sign-in started here. */
  cancel(which: 'claude' | 'github'): void {
    const running = which === 'claude' ? this.claude : this.github;
    running?.stop();
    this.cached = null;
  }

  /** Ends whatever sign-in still runs (the server is stopping). */
  close(): void {
    this.claude?.stop();
    this.github?.stop();
  }
}

/** The body's string field, or null. */
function field(body: unknown, key: string): string | null {
  const value = body && typeof body === 'object' ? (body as Record<string, unknown>)[key] : undefined;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/**
 * The readiness API under `READINESS_PATH`: `GET` the items (`?fresh=1` past the cache); `POST /sandbox`, `/pick`,
 * `/project` ({ path, prepare }), `/claude/sign-in`, `/claude/code` ({ code }),
 * `/claude/cancel`, `/github/sign-in` and `/github/cancel`. Every change answers with the items
 * as they are after it; a refusal is `{ error: code }`.
 */
export function readinessRoutes(app: FastifyInstance, service: ReadinessService): void {
  const answer = async (work: () => unknown) => {
    try {
      await work();
    } catch (err) {
      if (err instanceof ReadinessError) return { status: 409, body: { error: err.code } };
      throw err;
    }
    return { status: 200, body: await service.check(true) };
  };
  const post = (path: string, work: (body: unknown) => unknown) =>
    app.post(`${READINESS_PATH}${path}`, async (request, reply) => {
      const { status, body } = await answer(() => work(request.body));
      return reply.code(status).send(body);
    });

  // `?fresh=1` (the screen's «Check again») looks again past the short cache.
  app.get(READINESS_PATH, async (request) =>
    service.check((request.query as { fresh?: unknown } | undefined)?.fresh === '1'),
  );
  post('/sandbox', () => service.sandbox());
  post('/project', (body) => {
    const path = field(body, 'path');
    if (!path || path.length > 1024) throw new ReadinessError('folder_missing');
    const prepare = Boolean(
      body && typeof body === 'object' && (body as { prepare?: unknown }).prepare === true,
    );
    return service.useFolder(path, prepare);
  });
  post('/claude/sign-in', () => service.claudeSignIn());
  post('/claude/code', (body) => {
    const code = field(body, 'code');
    if (!code || code.length > 500) throw new ReadinessError('bad_code');
    service.claudeCode(code);
  });
  post('/claude/cancel', () => service.cancel('claude'));
  post('/github/sign-in', () => service.githubSignIn());
  post('/github/cancel', () => service.cancel('github'));
  app.post(`${READINESS_PATH}/pick`, async (_request, reply) => {
    try {
      return { folder: await service.pick() };
    } catch (err) {
      if (err instanceof ReadinessError) return reply.code(409).send({ error: err.code });
      throw err;
    }
  });
}
