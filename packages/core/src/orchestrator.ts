import { MAX_ATTEMPTS, ROLES, guessRole, pickIdleAgent } from '@agent-tycoon/shared';
import {
  answerPrompt,
  approvePlan,
  askOwner,
  awaitsAnswer,
  assignRealTask,
  budgetReached,
  completeRealTask,
  emptyAttempts,
  emptyResult,
  emptyUsage,
  enterOwnerReview,
  failRealTask,
  finishRealReview,
  freeAgent,
  logReal,
  nextUtcMidnight,
  noteRealProgress,
  proposePlan,
  recordUsage,
  spend,
  startRealReview,
  submitRealTask,
  usageDay,
} from '@agent-tycoon/shared';
import type {
  Agent,
  AgentSettings,
  Role,
  SessionKept,
  StepResult,
  Task,
  TaskCheck,
  TaskFile,
  TaskRunStatus,
  TaskSession,
  Usage,
  World,
} from '@agent-tycoon/shared';
import {
  PLAN_SCHEMA,
  REVIEW_SCHEMA,
  ROLE_PROMPTS,
  checkOnlyReport,
  implementPrompt,
  planPrompt,
  reviewPrompt,
} from './prompts';
import { RESET_MARGIN_MS, RETRY_AFTER_MS } from './limits';
import { shortPath } from './types';
import type {
  AgentEvent,
  AgentJob,
  AgentLimit,
  AgentQuestion,
  AgentResult,
  AgentRunner,
  PlannedSubtask,
} from './types';
import { LocalGitWorkspaces } from './workspace';
import type { Workspace, WorkspaceProvider } from './workspace';

export interface OrchestratorOptions {
  repoPath: string;
  dataDir: string;
  runner: AgentRunner;
  /** Where tasks get their workspaces; defaults to git worktrees of `repoPath` under `dataDir`. */
  workspaces?: WorkspaceProvider;
  /** How many agents may run at the same time (each costs API budget). */
  maxParallel?: number;
  /** Push finished branches to origin. */
  push?: boolean;
  /** Open a draft pull request with the GitHub CLI after pushing. */
  openPr?: boolean;
  /** Turns an agent gets per job kind. */
  maxTurns?: Partial<Record<AgentJob['kind'], number>>;
  onError?: (error: unknown) => void;
  /** Wall clock for limit pauses (ms since the epoch); tests replace it. */
  now?: () => number;
}

interface RunningJob {
  job: AgentJob;
  agentId: string;
  abort: AbortController;
  done: Promise<void>;
}

const DEFAULT_TURNS: Record<AgentJob['kind'], number> = { plan: 25, implement: 80, review: 40 };
/** The PM's summary of a plan is a sentence or two; a longer one is cut. */
const MAX_PLAN_SUMMARY = 600;
/** How long after one look the checks of a pull request are looked at again while they are pending. */
/** The first look at a pull request's checks comes after this, each later one twice as late. */
const CHECKS_INTERVAL_MS = 2 * 60_000;
const CHECKS_MAX_INTERVAL_MS = 30 * 60_000;
/** A pull request whose checks say nothing for this long has none to wait for. */
const CHECKS_GIVE_UP_MS = 24 * 60 * 60_000;
/** Marks a resumed run that could not pick its session up again; the next try starts afresh. */
const RESUME_FAILED = 'resume failed';
/** What the agents' log says of a run the app's stop cut short; the UI translates it (`agentLog.stopped`). */
const STOPPED_LOG = 'stopped with the app; goes on in the same conversation next time';
/** What a run cut short by a usage limit is told when it is resumed after the reset. */
const CONTINUE_PROMPT =
  'The usage limit has reset. Continue the task exactly where you stopped: do not start over and do not undo your earlier changes. Finish with the same final answer you were asked for.';
/** What a run the app's stop cut short is told when it is resumed after the app started again (decision 53). */
export const RESTART_PROMPT =
  'Agent Tycoon was stopped while you worked and has started again. Your earlier edits are still in the working directory. Continue the task exactly where you stopped: do not start over and do not undo your earlier changes. Finish with the same final answer you were asked for.';

/** What an abandoned orchestrator's late work runs into instead of a workspace. */
class AbandonedError extends Error {
  constructor() {
    super('the orchestrator was abandoned');
  }
}

/**
 * A provider that refuses every call, for an orchestrator whose worktrees may now be another's.
 * The guard stays: putting the repository's settings back is right whoever runs.
 */
function abandonedWorkspaces(inner: WorkspaceProvider): WorkspaceProvider {
  const refuse = (): Promise<never> => Promise.reject(new AbandonedError());
  return {
    repository: refuse,
    open: refuse,
    remove: refuse,
    removeBranch: refuse,
    clean: refuse,
    hasChanges: refuse,
    head: refuse,
    commit: refuse,
    diffStat: refuse,
    changes: refuse,
    checks: refuse,
    detectCheck: refuse,
    runCheck: refuse,
    forkPoint: refuse,
    push: refuse,
    openPullRequest: refuse,
    readFile: refuse,
    ...(inner.guard ? { guard: inner.guard } : {}),
  };
}

/** The files of a parent task: its children's, added up per path. */
function mergeFiles(children: Task[]): TaskFile[] {
  return mergeFileLists(children.map((c) => c.files));
}

function mergeFileLists(lists: TaskFile[][]): TaskFile[] {
  const merged = new Map<string, TaskFile>();
  for (const file of lists.flat()) {
    const seen = merged.get(file.path);
    if (!seen) {
      merged.set(file.path, { ...file });
      continue;
    }
    seen.additions += file.additions;
    seen.deletions += file.deletions;
    // A file the branch created stays "added" however often it was edited later; a deleted one is gone.
    seen.status = file.status === 'deleted' ? 'deleted' : seen.status === 'added' ? 'added' : file.status;
  }
  return [...merged.values()];
}

/** A reported count as a non-negative finite number: a runner's NaN or Infinity never reaches the books. */
function counted(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * The job as this agent runs it: their own model and effort, and after the role's prompt the
 * notes they were hired with and what they were taught.
 */
function withProfile(job: AgentJob, agent: Agent): AgentJob {
  const { model, effort, notes } = agent.profile;
  let systemPrompt = job.systemPrompt;
  if (notes) systemPrompt += `\n\nNotes from the person who hired you:\n${notes}`;
  if (agent.knowledge.length > 0) {
    const known = agent.knowledge.map((n) => `## ${n.title}\n${n.text}`).join('\n\n');
    systemPrompt += `\n\nWhat you already know:\n${known}`;
  }
  return { ...job, ...(model ? { model } : {}), ...(effort ? { effort } : {}), systemPrompt };
}

/**
 * Drives user tasks through real agents: the PM plans, role agents implement
 * each subtask in a git worktree, QA reviews, and the branch is committed and
 * optionally pushed. Every visible step is mirrored into the shared world so the
 * office animates what actually happens.
 */
export class Orchestrator {
  private running = new Map<string, RunningJob>();
  /** Jobs that took a parallel slot but are still opening their worktree (not in `running` yet). */
  private starting = 0;
  /** Where the work happens; after `abandon()` a provider that refuses every call. */
  private workspaces: WorkspaceProvider;
  /** The real provider, which `detach()` keeps using after `abandon()`. */
  private readonly provider: WorkspaceProvider;
  private worktrees = new Map<string, Workspace>();
  /** Worktrees being opened, so concurrent callers share one `open` instead of racing. */
  private opening = new Map<string, Promise<Workspace>>();
  /**
   * What a subtask had changed before its base was taken (a save from before the base was kept
   * on the task, decision 53): still its work, for the files it shows and the owner's comments.
   */
  private earlier = new Map<string, TaskFile[]>();
  /** When (real time) the checks of a task's pull request are looked at next. */
  /** When each pull request's checks are looked at next, how far apart, and since when. */
  private checksAt = new Map<string, { at: number; every: number; since: number }>();
  private checking = false;
  private finalizing = new Set<string>();
  /** Check commands running now, per subtask, so a cancel, a stop or a firing can end them. */
  private checkRuns = new Map<string, { abort: AbortController; agentId: string }>();
  /**
   * Subtasks whose finished run is still being committed and checked: nothing else starts in
   * their worktree meanwhile, even when the agent was let go and the subtask is back on the board.
   */
  private settling = new Set<string>();
  /** Whether the repository's own check command was looked for (`settings.checkDetected`). */
  private detected = false;
  /** Tasks cancelled while their worktree was still opening, so the late launch is skipped. */
  private cancelled = new Set<string>();
  /** Continuations (commit, bookkeeping) still running after an agent returned. */
  private tails = new Set<Promise<unknown>>();
  /** Results the runner produced: only those count as runs (a failed setup or a cancel before launch does not). */
  private ran = new WeakSet<AgentResult>();
  private pending: StepResult = emptyResult();
  private jobSeq = 0;
  private stopped = false;

  constructor(
    private world: World,
    private options: OrchestratorOptions,
  ) {
    this.provider = options.workspaces ?? new LocalGitWorkspaces(options.repoPath, options.dataDir);
    this.workspaces = this.provider;
  }

  /** Events and effects produced since the last call, for the hub to broadcast and persist. */
  drain(): StepResult {
    const out = this.pending;
    this.pending = emptyResult();
    return out;
  }

  get activeJobs(): number {
    return this.running.size;
  }

  /** Looks at the board and starts whatever work can start. Cheap; called every hub tick. */
  tick(): void {
    if (this.stopped || this.world.settings.mode !== 'real') return;
    this.detectCheck();
    // CI runs in wall-clock time: a pull request's checks are followed even while the office is paused.
    this.pollChecks();
    if (this.world.clock.paused) return;
    this.prune();
    // While a usage limit lasts no agent starts; finishing (push, PR) needs no Claude and goes on.
    // An expired pause ends here, before the budget is looked at: an over-budget day must not
    // start new work just because the subscription's pause ran out.
    let waiting = this.waiting();
    // The office's own daily budget is a limit like the subscription's: spent means no new starts today.
    if (!waiting && budgetReached(this.world, this.now())) {
      this.pauseFor({ kind: 'budget', resetsAt: nextUtcMidnight(this.now()) });
      waiting = true;
    }
    const tasks = this.world.tasks.filter((t) => t.source === 'user');
    // Finishing a task (push, PR) takes no agent slot: only starting an agent waits for one.
    const full = () => this.running.size + this.starting >= (this.options.maxParallel ?? 2);
    for (const parent of tasks.filter((t) => t.parentId === null)) {
      if (this.running.has(parent.id) || this.finalizing.has(parent.id)) continue;
      const children = tasks.filter((t) => t.parentId === parent.id);
      if (parent.status === 'done') continue;
      if (children.length > 0 && children.every((t) => t.status === 'done')) {
        // Finished work waits for the owner's review (milestone 14) unless they let it ship.
        if (parent.ownerReview === 'accepted' || this.world.settings.agents.autoAccept) {
          // Turned on while the work waited for the owner: it counts as accepted, and waits no more.
          if (parent.ownerReview === 'waiting') {
            parent.ownerReview = 'accepted';
            parent.waiting = null;
          }
          this.track(this.finalize(parent, children));
        } else if (parent.ownerReview === null) this.track(this.enterReview(parent, children));
        continue;
      }
      if (waiting || full()) continue;
      if (children.length === 0) {
        // Turned on while a plan waited for the owner: it starts as if they had approved it.
        if (parent.plan && this.world.settings.agents.autoApprovePlans) {
          approvePlan(this.world, parent.id, undefined, this.pending);
          continue;
        }
        // A plan waiting for the owner is not planned again until they send it back; a task the
        // app's stop lost twice (decision 53) waits for the retry button like a stuck subtask.
        if (
          parent.status === 'backlog' &&
          !parent.plan &&
          !parent.blocked &&
          !awaitsAnswer(parent) &&
          this.canRetry(parent)
        )
          this.startPlan(parent);
        continue;
      }
      // Children share one worktree, so they run one at a time, in plan order.
      if (children.some((t) => this.running.has(t.id) || this.settling.has(t.id))) continue;
      const next = children.find((t) => t.status !== 'done');
      // A question to the owner holds the subtask until it is answered; so does a review dispute
      // until the owner settles it (decision 55).
      if (!next || awaitsAnswer(next) || next.dispute) continue;
      if (next.status === 'backlog') {
        // Out of attempts: the subtask waits on the board until someone presses retry
        // (the flag is saved, so a restart does not quietly spend another attempt).
        if (!next.blocked && !this.canRetry(next)) {
          next.blocked = true;
          next.waiting = { since: this.now(), agentId: null };
        }
        if (!next.blocked) this.startImplement(parent, next);
      } else if (next.status === 'review' && next.reviewerId === null && !next.blocked) {
        // The last QA may have been let go while this task waited: ship it unreviewed, visibly.
        if (!this.world.agents.some((a) => a.role === 'qa')) {
          logReal(this.world, next, null, 'review', 'accepted without review: no QA on the team');
          completeRealTask(this.world, next, this.pending);
          parent.progress = this.childProgress(parent);
        } else this.startReview(parent, next);
      }
    }
  }

  /** Ends a limit pause now (the user logged in again, or wants to check the limit early). */
  wake(): void {
    const pause = this.world.agentPause;
    if (!pause) return;
    this.world.agentPause = null;
    this.pushEvent({ kind: 'agents_resumed', key: 'ev.agents_resumed', params: { limit: pause.kind } });
  }

  /** True while a limit pause lasts; clears it (and says so) once its time has come. */
  private waiting(): boolean {
    const pause = this.world.agentPause;
    if (!pause) return false;
    // A budget pause the limits no longer back (raised, or a dollar cap saved before the sign-in
    // became the subscription, where it holds nothing) ends without waiting for midnight.
    if (this.now() < pause.resumeAt && (pause.kind !== 'budget' || budgetReached(this.world, this.now())))
      return true;
    this.wake();
    return false;
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  /**
   * The account cannot go on: no agent starts until the limit resets (or, when Claude did not
   * say when, until a retry). A later reset wins over an earlier one. The hub calls it too, when
   * the assistant's model, on the same sign-in, met the limit.
   */
  pauseFor(limit: AgentLimit): void {
    const now = this.now();
    const exact = limit.resetsAt !== null && limit.resetsAt > now;
    const resumeAt = exact ? limit.resetsAt! + RESET_MARGIN_MS : now + RETRY_AFTER_MS[limit.kind];
    const current = this.world.agentPause;
    const detail = limit.detail ?? null;
    if (current && current.resumeAt >= resumeAt) {
      // The same pause, now with Claude's words for it.
      if (current.kind === limit.kind && detail) current.detail = detail;
      return;
    }
    // A later report of the same kind without words keeps the ones Claude gave before.
    const kept = detail ?? (current?.kind === limit.kind ? current.detail : null);
    this.world.agentPause = { kind: limit.kind, resumeAt, exact, since: current?.since ?? now, detail: kept };
    if (!current)
      this.pushEvent({ kind: 'agents_paused', key: 'ev.agents_paused', params: { limit: limit.kind } });
  }

  /**
   * A run stopped by a limit: the work waits instead of failing. The agent is free again, the
   * task goes back to the board without losing an attempt, and its session (and, for a subtask,
   * the half-done edits in the worktree) is kept so the next run continues it.
   */
  private hitLimit(task: Task, agent: Agent, limit: AgentLimit): void {
    this.pauseFor(limit);
    logReal(
      this.world,
      task,
      agent,
      'text',
      `paused: ${limit.kind}${limit.detail ? ` (${limit.detail})` : ''}`,
    );
    this.release(task, agent);
    if (this.world.agents.includes(agent) && agent.taskId === null)
      agent.say = { key: limit.kind === 'auth' ? 'agent.needLogin' : 'agent.waitLimit' };
  }

  /**
   * Books the cost of a run and keeps the session of one cut short by a limit, a question or
   * the app's stop (decision 53), on the task. A resumed session reports its whole cost, so
   * what was booked for it before is taken off.
   */
  private charge(task: Task, agent: Agent, result: AgentResult): Usage {
    // A runner that names no session on a stop (the fake one) still has the one its events named.
    const sessionId = result.sessionId ?? (task.session?.agentId === agent.id ? task.session.id : undefined);
    const prior = task.session !== null && task.session.id === sessionId ? task.session : null;
    const same = prior !== null;
    const reported: Usage = {
      inputTokens: counted(result.usage?.inputTokens),
      outputTokens: counted(result.usage?.outputTokens),
      cacheReadTokens: counted(result.usage?.cacheReadTokens),
      cacheWriteTokens: counted(result.usage?.cacheWriteTokens),
      costUsd: counted(result.costUsd),
      turns: counted(result.turns),
      runs: this.ran.has(result) ? 1 : 0,
    };
    // A resumed session reports its whole cost and tokens: only what is new goes on the books.
    const charged = same ? prior.charged : null;
    const delta = { ...reported };
    for (const key of Object.keys(delta) as (keyof Usage)[]) {
      if (key === 'runs') continue;
      delta[key] = Math.max(0, delta[key] - (charged?.[key] ?? 0));
    }
    // A limit or a question keeps the session for the next run; so does the app's stop, and an
    // interrupted resume of one while its agent is still on the team.
    const kept: SessionKept | null = result.limit
      ? 'limit'
      : result.question
        ? 'question'
        : result.error === 'cancelled' && (this.stopped || (same && this.world.agents.includes(agent)))
          ? 'stop'
          : null;
    if (kept && sessionId) {
      const total = { ...reported };
      for (const key of Object.keys(total) as (keyof Usage)[])
        total[key] = (charged?.[key] ?? 0) + delta[key];
      task.session = { id: sessionId, agentId: agent.id, charged: total, kept };
    } else task.session = null;
    return delta;
  }

  /** Puts a run on the books: the task, the agent, the company totals, today's ledger and the money. */
  private book(task: Task, agent: Agent | null, usage: Usage): void {
    recordUsage(this.world, { task, agent, day: usageDay((this.options.now ?? Date.now)()) }, usage);
    task.costUsd += usage.costUsd;
    spend(this.world, usage.costUsd);
  }

  /**
   * The prompt and session for a job: a run a limit or the app's stop cut short is resumed, not
   * started over (the session is on the task, decision 53, so a restart keeps it). A run that
   * stopped to ask the owner goes on with the answer: in its own session when the task still has
   * it, else afresh with the question and the answer added to the task. Only the agent whose
   * conversation the session is resumes it; another agent starts afresh.
   */
  private resumable(task: Task, agent: Agent, prompt: string): { prompt: string; resume?: string } {
    const session = this.session(task, agent);
    // The answer stays on the task until a run has taken it in (see `launch`): a session that
    // cannot be resumed falls back to a fresh run that still gets it.
    const answer = answerPrompt(task);
    if (answer)
      return session ? { prompt: answer, resume: session.id } : { prompt: `${prompt}\n\n${answer}` };
    if (!session) return { prompt };
    return { prompt: session.kept === 'stop' ? RESTART_PROMPT : CONTINUE_PROMPT, resume: session.id };
  }

  /** The session kept for a task's next run, if it is this agent's own. */
  private session(task: Task, agent: Agent): TaskSession | undefined {
    const session = task.session;
    return session?.agentId === agent.id ? session : undefined;
  }

  /**
   * The agent whose conversation the task keeps (it asked the owner, or the app stopped under it)
   * goes on with it when free; else the best one free.
   */
  private pick(task: Task, role: Role): Agent | undefined {
    const own = this.world.agents.find(
      (a) =>
        a.role === role &&
        a.activity === 'idle' &&
        a.taskId === null &&
        (a.id === task.session?.agentId || a.id === task.question?.agentId),
    );
    return own ?? pickIdleAgent(this.world, role);
  }

  /**
   * The agent stopped to ask the owner: no failure, no attempt lost. The task goes back where it
   * is picked up from and waits for the answer (`awaitsAnswer`); a subtask keeps its half-done
   * edits and its author, who waits by it.
   */
  private asked(task: Task, agent: Agent, question: AgentQuestion): void {
    const author = task.assigneeId === agent.id && task.parentId !== null;
    this.release(task, agent);
    if (author) task.assigneeId = agent.id;
    logReal(this.world, task, agent, 'text', `asked the owner: ${question.text}`);
    askOwner(this.world, task, agent, question.text, question.options, this.now(), this.pending);
  }

  /** Applies settings changed from the UI; running agents keep theirs, the next ones get the new ones. */
  configure(settings: AgentSettings): void {
    this.options.push = settings.push;
    this.options.openPr = settings.openPr;
    this.options.maxParallel = settings.maxParallel;
    this.options.runner.configure?.(settings);
  }

  /** Aborts whatever the agent is running right now (it is being let go); the task returns to the board. */
  abortAgent(agentId: string): number {
    let aborted = 0;
    for (const job of this.running.values()) {
      if (job.agentId !== agentId) continue;
      job.abort.abort();
      aborted += 1;
    }
    for (const run of this.checkRuns.values()) if (run.agentId === agentId) run.abort.abort();
    return aborted;
  }

  /** Stops the agents working on a task (and its subtasks) and drops the worktree. */
  cancel(taskId: string): void {
    // The task and all its descendants, matching how the board removes them.
    const ids = [taskId];
    for (let i = 0; i < ids.length; i++)
      for (const t of this.world.tasks) if (t.parentId === ids[i]) ids.push(t.id);
    for (const id of ids) {
      this.cancelled.add(id);
      this.running.get(id)?.abort.abort();
      this.checkRuns.get(id)?.abort.abort();
      this.forget(id);
    }
    this.dropWorktree(taskId);
  }

  private dropWorktree(parentId: string): void {
    const wt = this.worktrees.get(parentId);
    if (!wt) return;
    this.worktrees.delete(parentId);
    this.track(this.workspaces.remove(wt));
  }

  /** Drops the per-task bookkeeping of a task that finished or left the board. */
  private forget(taskId: string): void {
    this.earlier.delete(taskId);
    const task = this.world.tasks.find((t) => t.id === taskId);
    if (!task) return;
    task.session = null;
    task.attempts = emptyAttempts();
    task.base = null;
  }

  /**
   * Looks at the checks of one pull request whose status is unknown or pending, at most one
   * look at a time. Looks at one pull request come further apart each time (from
   * `CHECKS_INTERVAL_MS` up to `CHECKS_MAX_INTERVAL_MS`) and stop after `CHECKS_GIVE_UP_MS`:
   * a repository without CI never reports anything. A settled status is final.
   */
  private pollChecks(): void {
    if (this.checking) return;
    const now = this.now();
    const ids = new Set(this.world.tasks.map((t) => t.id));
    for (const id of this.checksAt.keys()) if (!ids.has(id)) this.checksAt.delete(id);
    const due = (id: string) => {
      const next = this.checksAt.get(id);
      return !next || (next.at <= now && now - next.since < CHECKS_GIVE_UP_MS);
    };
    const task = this.world.tasks.find(
      (t) => t.prUrl && (t.ci === null || t.ci.state === 'pending') && due(t.id),
    );
    if (!task?.prUrl) return;
    const url = task.prUrl;
    const last = this.checksAt.get(task.id);
    const every = last ? Math.min(last.every * 2, CHECKS_MAX_INTERVAL_MS) : CHECKS_INTERVAL_MS;
    this.checksAt.set(task.id, { at: now + every, every, since: last?.since ?? now });
    this.checking = true;
    this.track(
      this.workspaces
        .checks(url)
        .then((ci) => {
          if (ci && this.world.tasks.includes(task) && task.prUrl === url) task.ci = ci;
        })
        .catch((err: unknown) => this.report(err))
        .finally(() => {
          this.checking = false;
        }),
    );
  }

  /** Clears bookkeeping left behind by tasks that are gone or done (task ids restart after a reset). */
  private prune(): void {
    const open = new Set(this.world.tasks.filter((t) => t.status !== 'done').map((t) => t.id));
    for (const id of this.earlier.keys()) if (!open.has(id)) this.earlier.delete(id);
    // Late launches check `cancelled`; once nothing is in flight no one will ask any more.
    if (this.tails.size === 0) this.cancelled.clear();
  }

  private report(error: unknown): void {
    // Late work of an abandoned orchestrator being refused is the point, not a problem.
    if (error instanceof AbandonedError) return;
    (this.options.onError ?? console.error)(error);
  }

  /**
   * Takes a parallel slot right away, before the worktree is open, so one tick cannot start
   * more jobs than allowed. The returned release is idempotent.
   */
  private reserveSlot(): () => void {
    this.starting += 1;
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      this.starting -= 1;
    };
  }

  /** Resets a worktree to its last commit; failures only matter while the worktree is still ours. */
  private async scrub(parentId: string, wt: Workspace, ignored = false): Promise<void> {
    try {
      await this.workspaces.clean(wt, { ignored });
    } catch (err) {
      if (this.worktrees.get(parentId) === wt) this.report(err);
    }
  }

  /** False once the task was cancelled, removed from the board, or the orchestrator stopped. */
  private live(task: Task): boolean {
    return !this.stopped && !this.cancelled.has(task.id) && this.world.tasks.includes(task);
  }

  /** Aborts every agent and waits for their bookkeeping (commits included) to finish. */
  async stop(): Promise<void> {
    this.stopped = true;
    for (const job of this.running.values()) job.abort.abort();
    for (const run of this.checkRuns.values()) run.abort.abort();
    await Promise.allSettled([...this.running.values()].map((j) => j.done));
    while (this.tails.size > 0) await Promise.allSettled([...this.tails]);
  }

  /**
   * A file of a task's work as committed on its branch (the top-level task's), so the owner can
   * open the result in a browser; null when the task has no branch or no such file.
   */
  async readResult(taskId: string, path: string): Promise<Buffer | null> {
    let task = this.world.tasks.find((t) => t.id === taskId);
    while (task?.parentId) {
      const parentId = task.parentId;
      task = this.world.tasks.find((t) => t.id === parentId);
    }
    if (!task?.branch || task.source !== 'user') return null;
    return this.workspaces.readFile(task.branch, path).catch(() => null);
  }

  /**
   * For when the caller stops waiting for `stop()`: the worktrees may already belong to the
   * orchestrator that comes next, so from now on this one touches no workspace. A push or `gh`
   * already running finishes; every later step (clean, commit, review diff, push, removal)
   * fails at once. `detach()` still removes what it is told to.
   */
  abandon(): void {
    this.workspaces = abandonedWorkspaces(this.provider);
  }

  /**
   * Leaving the repository (call after `stop()`): unfinished tasks are about to lose their
   * branch reference, so their worktrees go now; the branches and commits stay in the repo.
   * With `keepRecorded`, the repository stays: only worktrees no task knows about are removed.
   */
  async detach(keepRecorded = false): Promise<void> {
    // Worktrees opened while stopping may not have reached a task's branch field yet.
    for (const [parentId, wt] of this.worktrees) {
      const parent = this.world.tasks.find((t) => t.id === parentId);
      if (keepRecorded && parent?.branch === wt.branch) continue;
      await this.provider.remove(wt).catch((err: unknown) => this.report(err));
    }
    this.worktrees.clear();
    if (keepRecorded) return;
    const open = this.world.tasks.filter(
      (t) => t.source === 'user' && t.parentId === null && t.status !== 'done' && t.branch,
    );
    for (const task of open) {
      await this.provider.removeBranch(task.branch!).catch((err: unknown) => this.report(err));
    }
  }

  /** Resolves once no agent is running; handy for tests. */
  async idle(): Promise<void> {
    while (this.running.size > 0 || this.finalizing.size > 0 || this.tails.size > 0) {
      await Promise.allSettled([...[...this.running.values()].map((j) => j.done), ...this.tails]);
      await new Promise((r) => setTimeout(r, 5));
    }
  }

  /**
   * Remembers a chain of work so `stop()` and `idle()` wait for it. A failure anywhere in the
   * chain is reported, never left as an unhandled rejection (which would end the process).
   */
  private track(work: Promise<unknown>): void {
    const settled: Promise<unknown> = work
      .catch((err: unknown) => this.report(err))
      .finally(() => this.tails.delete(settled));
    this.tails.add(settled);
  }

  /** The attempts are on the task (decision 53): a restart neither forgets nor spends one. */
  private canRetry(task: Task): boolean {
    return task.attempts.failed < MAX_ATTEMPTS;
  }

  private fail(task: Task): void {
    task.attempts.failed += 1;
  }

  private canRetryReview(task: Task): boolean {
    return task.attempts.reviewFailed < MAX_ATTEMPTS;
  }

  private failReview(task: Task): void {
    task.attempts.reviewFailed += 1;
  }

  /** The work landed: earlier failed or lost attempts no longer count against a later rework. */
  private landed(task: Task): void {
    task.attempts.failed = 0;
    task.attempts.lost = 0;
  }

  private startPlan(parent: Task): void {
    const pm = this.pick(parent, 'pm');
    if (!pm) return;
    assignRealTask(this.world, parent, pm, this.pending);
    pm.say = { key: 'say.pm.split' };
    logReal(this.world, parent, pm, 'plan', 'planning');
    // Planning only reads the repository, so it runs in the provider's checkout, not a workspace.
    // Whether the PM's run started: a checkout that failed to open is not the PM's failure.
    let launched = false;
    this.track(
      this.workspaces
        .repository()
        .then((cwd) => {
          launched = true;
          return this.launch(parent, pm, {
            id: this.jobId(),
            taskId: parent.id,
            kind: 'plan',
            role: 'pm',
            cwd,
            systemPrompt: ROLE_PROMPTS.pm,
            ...this.resumable(parent, pm, planPrompt(parent)),
            maxTurns: this.turns('plan'),
            outputSchema: PLAN_SCHEMA,
          });
        })
        .catch((err: unknown): AgentResult => ({
          ok: false,
          summary: '',
          costUsd: 0,
          turns: 0,
          error: String(err).slice(0, 200),
        }))
        .then((result) => this.onPlanned(parent, pm, result, launched)),
    );
  }

  /**
   * An aborted run (stop, cancel, firing) leaves nothing behind: the agent is free
   * again and the task goes back to the board, so a persisted world resumes cleanly.
   */
  private release(task: Task, agent: Agent): void {
    if (!this.world.tasks.includes(task)) return;
    if (this.world.agents.includes(agent) && agent.taskId === task.id) freeAgent(agent);
    if (task.assigneeId === agent.id && task.status === 'in_progress') {
      task.status = 'backlog';
      task.assigneeId = null;
    }
    if (task.reviewerId === agent.id) task.reviewerId = null;
  }

  /**
   * The app is stopping under the run (decision 53): the agent is free and the task goes back to
   * the board, but its session (kept by `charge`) and, for a subtask, the half-done edits in the
   * worktree stay for the run that continues it when the app starts again.
   */
  private stopping(task: Task, agent: Agent): void {
    if (task.session?.agentId === agent.id) logReal(this.world, task, agent, 'text', STOPPED_LOG);
    this.release(task, agent);
  }

  /** `ran`: the PM's run took place, so an empty or failed plan counts in its track record. */
  private onPlanned(parent: Task, pm: Agent, result: AgentResult, ran: boolean): void {
    if (!this.world.tasks.includes(parent)) return;
    this.book(parent, pm, this.charge(parent, pm, result));
    if (result.limit) {
      this.hitLimit(parent, pm, result.limit);
      return;
    }
    if (result.question) {
      this.asked(parent, pm, result.question);
      return;
    }
    if (result.error === 'cancelled' || result.error === RESUME_FAILED) {
      if (result.error === 'cancelled' && this.stopped) this.stopping(parent, pm);
      else this.release(parent, pm);
      return;
    }
    const subtasks = result.ok ? parseSubtasks(result.structured) : [];
    if (subtasks.length === 0) {
      if (ran) pm.record.failures += 1;
      this.fail(parent);
      logReal(this.world, parent, pm, 'error', result.error ?? 'empty plan');
      if (this.canRetry(parent)) {
        failRealTask(this.world, parent, pm, result.error ?? 'empty plan', this.pending);
        return;
      }
      // The PM could not plan twice: fall back to a single subtask of the guessed role.
      subtasks.push(fallbackSubtask(parent));
      logReal(this.world, parent, pm, 'plan', 'fallback: one subtask');
    }
    pm.tasksDone += 1;
    pm.taskId = null;
    pm.activity = 'idle';
    pm.say = { key: 'agent.planned', params: { count: subtasks.length } };
    logReal(
      this.world,
      parent,
      pm,
      'plan',
      subtasks.map((s, i) => `${i + 1}. [${s.role}] ${s.title}`).join('\n'),
    );
    // The plan waits for the owner (milestone 13) unless they let plans start on their own.
    proposePlan(this.world, parent, pm, subtasks, planSummary(result), this.now(), this.pending);
  }

  private startImplement(parent: Task, task: Task): void {
    // Work sent back (a red check, the owner's comments) goes to the agent who wrote it when free;
    // so does work whose conversation the task keeps (the app stopped under it, decision 53).
    const free = (id: string | null | undefined) =>
      this.world.agents.find((a) => a.id === id && a.activity === 'idle' && a.taskId === null);
    const agent =
      free(task.assigneeId) ?? free(task.session?.agentId) ?? pickIdleAgent(this.world, task.role);
    if (!agent) return;
    assignRealTask(this.world, task, agent, this.pending);
    logReal(this.world, task, agent, 'text', task.reworks > 0 ? 'rework' : 'start');
    const releaseSlot = this.reserveSlot();
    // Whether the agent's run started: a worktree that failed to open is not the agent's failure.
    let launched = false;
    this.track(
      this.withWorktree(parent)
        .then(async (wt) => {
          // Everything since the first attempt is this subtask's work, reworks included. The base
          // is on the task (decision 53); a save from before that takes it now and keeps the files.
          if (task.base === null) {
            if (task.files.length > 0) this.earlier.set(task.id, task.files);
            task.base = await this.workspaces.head(wt);
          }
          // Where this attempt starts, for a save from before `task.submitted`: whether an attempt
          // made changes is judged against the last submission (see `onImplemented`).
          const before = await this.workspaces.head(wt);
          // Edits left by a run a limit or a crash cut short: the new run builds on them (a
          // resumed session knows them already).
          const interrupted = !this.session(task, agent) && (await this.workspaces.hasChanges(wt));
          // Where the branch started, for a tester who checks the team's work (see `implementPrompt`).
          const branchBase =
            task.role === 'qa' ? (parent.base ?? (await this.workspaces.forkPoint(wt))) : null;
          // Cancelled, stopped, or the agent was let go while the worktree was opening: nothing to run.
          if (!this.live(task) || task.assigneeId !== agent.id || !this.world.agents.includes(agent)) {
            if (this.cancelled.has(parent.id)) this.dropWorktree(parent.id);
            this.release(task, agent);
            return;
          }
          task.branch = wt.branch;
          parent.branch = wt.branch;
          releaseSlot();
          launched = true;
          return this.launch(task, agent, {
            id: this.jobId(),
            taskId: task.id,
            kind: 'implement',
            role: agent.role,
            cwd: wt.path,
            systemPrompt: ROLE_PROMPTS[agent.role],
            ...this.resumable(task, agent, implementPrompt(task, parent, interrupted, branchBase)),
            maxTurns: this.turns('implement'),
          }).then(async (result) => {
            this.settling.add(task.id);
            try {
              await this.onImplemented(parent, task, agent, wt, before, result);
            } finally {
              this.settling.delete(task.id);
            }
          });
        })
        .catch((err: unknown) => {
          this.report(err);
          if (!this.world.tasks.includes(task)) return;
          this.failImplement(parent, task, agent, String(err).slice(0, 200), launched);
        })
        .finally(releaseSlot),
    );
  }

  private async onImplemented(
    parent: Task,
    task: Task,
    agent: Agent,
    wt: Workspace,
    before: string,
    result: AgentResult,
  ) {
    if (!this.world.tasks.includes(task)) return;
    // The run cost money (or plan usage) whatever came of it.
    this.book(task, agent, this.charge(task, agent, result));
    if (result.limit) {
      // The edits so far stay in the worktree: the resumed run carries on from them.
      this.hitLimit(task, agent, result.limit);
      return;
    }
    if (result.question) {
      // So do they while the owner answers.
      this.asked(task, agent, result.question);
      return;
    }
    if (result.error === RESUME_FAILED) {
      // The session could not be picked up again: the next run starts afresh on the kept edits.
      this.release(task, agent);
      return;
    }
    if (!result.ok) {
      // The app is stopping (decision 53): the session is kept, and so are the edits so far,
      // for the run that continues it when the app starts again.
      if (result.error === 'cancelled' && this.stopped) {
        this.stopping(task, agent);
        return;
      }
      // Half-done edits of a failed or aborted run must not end up in the next attempt's commit.
      await this.scrub(parent.id, wt);
      if (result.error === 'cancelled') this.release(task, agent);
      else if (this.world.tasks.includes(task))
        this.failImplement(parent, task, agent, result.error ?? 'failed');
      return;
    }
    await this.checkRepository(task, agent);
    let committed: boolean;
    try {
      committed = await this.workspaces.commit(
        wt,
        `${task.title}\n\n${result.summary}\n\nAgent Tycoon: ${agent.name} (${agent.role})`,
      );
    } catch (err) {
      // A commit hook rejected the work: nothing to review, the task goes back for another try.
      this.report(err);
      await this.scrub(parent.id, wt);
      if (!this.world.tasks.includes(task)) return;
      this.failImplement(parent, task, agent, `commit failed: ${String(err).slice(0, 200)}`);
      return;
    }
    // The agent may have committed by itself: HEAD moved, though there was nothing left to commit.
    // Judged against the last submission, not this attempt's start: work committed before the app
    // stopped under its check (decision 53) is past it, and an attempt that rightly finds it
    // complete and touches nothing still gets it checked and submitted.
    const head = await this.workspaces.head(wt);
    const changed = committed || head !== (task.submitted ?? task.base ?? before);
    if (!this.world.tasks.includes(task)) return;
    if (!changed) {
      // A tester who only checked the others' work, and says so (see `implementPrompt`), has done
      // the subtask: the report is the result, and there is no change of its own to review.
      const report = task.role === 'qa' ? checkOnlyReport(result.summary) : null;
      if (report) {
        this.acceptReport(parent, task, agent, report);
        return;
      }
      // Nothing to show QA: reviewing would only look at someone else's commit.
      this.failImplement(parent, task, agent, 'no changes were made');
      return;
    }
    // What the subtask changed, for the task details: all its commits, reworks included.
    try {
      const changes = await this.workspaces.changes(wt, task.base ?? 'HEAD~1');
      if (!this.world.tasks.includes(task)) return;
      task.files = mergeFileLists([this.earlier.get(task.id) ?? [], changes.files]);
      task.diff = changes.diff || null;
      // The task's own card shows the work so far, not only once every subtask is done.
      parent.files = mergeFiles(this.world.tasks.filter((t) => t.parentId === parent.id));
    } catch (err) {
      this.report(err);
      if (!this.world.tasks.includes(task)) return;
    }
    // Nothing is done while the repository's check is red (milestone 14): the agent fixes it.
    const check = await this.runCheck(parent, task, agent, wt);
    if (check === 'stopped' || !this.world.tasks.includes(task)) {
      if (check === 'stopped') this.release(task, agent);
      return;
    }
    if (check?.state === 'failed') {
      this.failCheck(task, agent, check);
      return;
    }
    this.landed(task);
    task.submitted = head;
    logReal(
      this.world,
      task,
      agent,
      'result',
      result.summary || (committed ? 'committed' : 'no new changes'),
    );
    // The cost was charged above.
    submitRealTask(this.world, task, agent, result.summary, 0, this.pending);
    parent.progress = this.childProgress(parent);
    if (!this.world.agents.some((a) => a.role === 'qa')) {
      completeRealTask(this.world, task, this.pending);
      parent.progress = this.childProgress(parent);
    }
  }

  /**
   * A check-only subtask that changed nothing: the tester's report becomes the subtask's
   * summary, which reaches the owner with the task's own (see `enterReview`), and the subtask
   * is done without a review. It leaves no check result: the check judges changes.
   */
  private acceptReport(parent: Task, task: Task, agent: Agent, report: string): void {
    this.landed(task);
    task.check = null;
    logReal(this.world, task, agent, 'result', report);
    submitRealTask(this.world, task, agent, report, 0, this.pending);
    completeRealTask(this.world, task, this.pending);
    parent.progress = this.childProgress(parent);
  }

  /**
   * A failed implementation goes back to the board for another try. After the last allowed
   * failure the subtask is marked stuck and waits for the retry button: closing it would let
   * the parent ship a branch without that work. `ran`: the agent's run took place (it ended in
   * an error or left nothing to review), which counts in its track record.
   */
  private failImplement(_parent: Task, task: Task, agent: Agent, error: string, ran = true): void {
    if (ran) agent.record.failures += 1;
    this.fail(task);
    logReal(this.world, task, agent, 'error', error);
    failRealTask(this.world, task, agent, error, this.pending);
    if (this.canRetry(task)) return;
    task.blocked = true;
    task.waiting = { since: this.now(), agentId: agent.id };
    logReal(this.world, task, null, 'error', `gave up after ${MAX_ATTEMPTS} failed attempts`);
  }

  /** Looks for the repository's own check command once per orchestrator, for the settings dialog. */
  private detectCheck(): void {
    if (this.detected) return;
    this.detected = true;
    this.track(
      this.workspaces.detectCheck(null).then((command) => {
        if (!this.stopped) this.world.settings.checkDetected = command;
      }),
    );
  }

  /**
   * Runs the repository's check on a subtask's committed work and keeps the result on the task
   * and in the author's record. Null when there is no check to run (none set, none found);
   * `stopped` when it was cut short by a cancel or a stop, which says nothing about the work.
   */
  private async runCheck(
    parent: Task,
    task: Task,
    agent: Agent,
    wt: Workspace,
  ): Promise<TaskCheck | 'stopped' | null> {
    const set = this.world.settings.agents.checkCommand;
    const command = set === null ? await this.workspaces.detectCheck(wt) : set.trim() || null;
    if (!this.live(task)) return 'stopped';
    if (!command) {
      // No check on this version of the work: an earlier result would speak for code it never saw.
      task.check = null;
      return null;
    }
    agent.say = { key: 'agent.raw', params: { text: `check: ${command}`.slice(0, 60) } };
    logReal(this.world, task, agent, 'tool', `check: ${command}`);
    const abort = new AbortController();
    this.checkRuns.set(task.id, { abort, agentId: agent.id });
    let run;
    try {
      run = await this.workspaces.runCheck(wt, command, abort.signal);
    } finally {
      this.checkRuns.delete(task.id);
    }
    // Whatever the check built or changed in the worktree is not the agent's work, ignored
    // files included: dependencies or build output left behind would sway the next attempt.
    await this.scrub(parent.id, wt, true);
    // Cancelled, stopped, or the agent was let go meanwhile: the result belongs to no one.
    if (run.aborted || !this.live(task) || task.assigneeId !== agent.id) return 'stopped';
    const check: TaskCheck = {
      command,
      state: run.exitCode === 0 ? 'passed' : 'failed',
      exitCode: run.exitCode,
      output: run.output,
      at: this.now(),
      durationMs: run.durationMs,
    };
    task.check = check;
    if (check.state === 'passed') agent.record.checksGreen += 1;
    else agent.record.checksRed += 1;
    logReal(
      this.world,
      task,
      agent,
      check.state === 'passed' ? 'result' : 'error',
      check.state === 'passed'
        ? `check passed in ${Math.round(run.durationMs / 1000)} s`
        : `check failed (${run.exitCode === null ? 'no exit code' : `exit ${run.exitCode}`}):\n${run.output.slice(-400)}`,
    );
    return check;
  }

  /**
   * The check is red: the work goes back to the same agent with the check's output (see
   * `implementPrompt`). It counts as a failed attempt, so after the last allowed one the subtask
   * is marked stuck and waits for the retry button.
   */
  private failCheck(task: Task, agent: Agent, check: TaskCheck): void {
    this.fail(task);
    freeAgent(agent, 'say.qa.found');
    task.status = 'backlog';
    task.reviewerId = null;
    this.pushEvent({
      kind: 'check_failed',
      agentId: agent.id,
      taskId: task.id,
      key: 'ev.check_failed',
      params: { task: task.title, exit: check.exitCode ?? -1 },
    });
    if (this.canRetry(task)) return;
    task.blocked = true;
    task.waiting = { since: this.now(), agentId: agent.id };
    logReal(this.world, task, null, 'error', `gave up after ${MAX_ATTEMPTS} failed attempts`);
  }

  /**
   * Every subtask is done: the whole branch waits for the owner's review. Its files, diff and
   * last check go on the task first, so the owner sees what they are asked to accept.
   */
  private async enterReview(parent: Task, children: Task[]): Promise<void> {
    this.finalizing.add(parent.id);
    try {
      parent.files = mergeFiles(children);
      parent.summary = children.map((c) => `• ${c.title}: ${c.summary ?? ''}`).join('\n');
      // The newest check is the one that saw the branch last; none when checks are turned off.
      const checks = children.flatMap((c) => (c.check ? [c.check] : []));
      parent.check =
        this.world.settings.agents.checkCommand === ''
          ? null
          : (checks.reduce<TaskCheck | null>((last, c) => (!last || c.at >= last.at ? c : last), null) ??
            null);
      if (this.worktrees.has(parent.id) || parent.branch) {
        try {
          const wt = await this.withWorktree(parent);
          await this.checkRepository(parent, null);
          const base = parent.base ?? (await this.workspaces.forkPoint(wt));
          if (base && this.world.tasks.includes(parent))
            parent.diff = (await this.workspaces.changes(wt, base)).diff || null;
        } catch (err) {
          // Only details: the owner can still review the subtasks' own diffs.
          this.report(err);
        }
      }
    } finally {
      this.finalizing.delete(parent.id);
    }
    if (!this.world.tasks.includes(parent) || parent.status === 'done' || parent.ownerReview !== null) return;
    const author = [...children].reverse().find((c) => c.assigneeId)?.assigneeId ?? null;
    enterOwnerReview(this.world, parent, author, this.now(), this.pending);
  }

  private startReview(parent: Task, task: Task): void {
    const reviewer = this.pick(task, 'qa');
    if (!reviewer) return;
    startRealReview(this.world, task, reviewer, this.pending);
    logReal(this.world, task, reviewer, 'review', 'review');
    const releaseSlot = this.reserveSlot();
    // After a restart the worktree is reopened from the persisted branch.
    this.track(
      this.withWorktree(parent)
        .then(async (wt): Promise<AgentResult> => {
          // Without a recorded base (a save from before it was kept) the last commit is the best guess.
          const base = task.base ?? 'HEAD~1';
          const diff = await this.workspaces.diffStat(wt, base);
          if (!this.live(task) || task.reviewerId !== reviewer.id || !this.world.agents.includes(reviewer)) {
            if (this.cancelled.has(parent.id)) this.dropWorktree(parent.id);
            return { ok: false, summary: '', costUsd: 0, turns: 0, error: 'cancelled' };
          }
          releaseSlot();
          const result = await this.launch(task, reviewer, {
            id: this.jobId(),
            taskId: task.id,
            kind: 'review',
            role: 'qa',
            cwd: wt.path,
            systemPrompt: ROLE_PROMPTS.qa,
            ...this.resumable(task, reviewer, reviewPrompt(task, wt.branch, diff, base)),
            maxTurns: this.turns('review'),
            outputSchema: REVIEW_SCHEMA,
          });
          // QA runs tests and may touch files: none of that belongs in the next commit.
          await this.scrub(parent.id, wt);
          return result;
        })
        .then(
          (result) => this.onReviewed(parent, task, reviewer, result),
          (err: unknown) => {
            this.report(err);
            this.onReviewed(parent, task, reviewer, {
              ok: false,
              summary: '',
              costUsd: 0,
              turns: 0,
              error: String(err),
            });
          },
        )
        .finally(releaseSlot),
    );
  }

  private onReviewed(parent: Task, task: Task, reviewer: Agent, result: AgentResult): void {
    if (!this.world.tasks.includes(task)) return;
    this.book(task, reviewer, this.charge(task, reviewer, result));
    if (result.question) {
      this.asked(task, reviewer, result.question);
      return;
    }
    if (result.limit || result.error === 'cancelled' || result.error === RESUME_FAILED) {
      if (result.limit) this.hitLimit(task, reviewer, result.limit);
      else if (result.error === 'cancelled' && this.stopped) this.stopping(task, reviewer);
      else this.release(task, reviewer);
      return;
    }
    // A review that ends without a verdict of its own says nothing about the work either.
    if (result.ok && !hasVerdict(result)) result = { ...result, ok: false, error: 'no verdict' };
    if (!result.ok) {
      // The reviewer crashed (budget, SDK error) or gave no verdict: never count that as approval.
      reviewer.record.failures += 1;
      this.failReview(task);
      logReal(this.world, task, reviewer, 'error', `review failed: ${result.error ?? 'unknown'}`);
      freeAgent(reviewer);
      task.reviewerId = null;
      this.pushEvent({
        kind: 'agent_error',
        agentId: reviewer.id,
        taskId: task.id,
        key: 'ev.agent_error',
        params: { error: (result.error ?? 'review failed').slice(0, 120) },
      });
      if (this.canRetryReview(task)) return; // stays in review; the next tick finds a reviewer again
      // Reviews keep failing: accept the work with a visible note rather than stalling the branch.
      task.reviewNotes = `QA review failed: ${result.error ?? 'unknown'}`;
      logReal(this.world, task, null, 'review', 'accepted without review after repeated failures');
      completeRealTask(this.world, task, this.pending);
      parent.progress = this.childProgress(parent);
      return;
    }
    // The cost was booked above.
    const verdict = { ...parseVerdict(result), costUsd: 0 };
    logReal(
      this.world,
      task,
      reviewer,
      'review',
      verdict.approve ? `approved: ${result.summary}` : `rework: ${verdict.notes || result.summary}`,
    );
    finishRealReview(this.world, task, reviewer, verdict, this.pending, this.now());
    parent.progress = this.childProgress(parent);
  }

  private async finalize(parent: Task, children: Task[]): Promise<void> {
    this.finalizing.add(parent.id);
    try {
      let wt: Workspace | null = null;
      try {
        // After a restart the worktree map is empty: reopen it from the persisted branch so the
        // push, the PR and the cleanup still happen.
        if (this.worktrees.has(parent.id) || parent.branch) wt = await this.withWorktree(parent);
        // The whole branch, for the parent's details.
        if (wt) await this.checkRepository(parent, null);
        const base = parent.base ?? (wt ? await this.workspaces.forkPoint(wt) : null);
        if (wt && base) {
          // Only details: a diff that cannot be collected (too big, say) must not stop the publication.
          try {
            parent.diff = (await this.workspaces.changes(wt, base)).diff || null;
          } catch (err) {
            this.report(err);
          }
        }
        if (wt && this.options.push) {
          await this.workspaces.push(wt);
          logReal(this.world, parent, null, 'result', `pushed ${wt.branch}`);
          if (this.options.openPr) {
            const body = children.map((c) => `- ${c.title}: ${c.summary ?? ''}`).join('\n');
            const url = await this.workspaces.openPullRequest(wt, parent.title, body);
            if (url) {
              parent.prUrl = url;
              parent.waiting = { since: this.now(), agentId: null };
              logReal(this.world, parent, null, 'result', `PR: ${url}`);
            }
          }
        }
      } catch (err) {
        this.report(err);
        logReal(this.world, parent, null, 'error', `finalize failed: ${String(err).slice(0, 200)}`);
      }
      if (wt) {
        this.worktrees.delete(parent.id);
        await this.workspaces.remove(wt).catch((err: unknown) => this.report(err));
      }
    } finally {
      this.finalizing.delete(parent.id);
    }
    for (const task of [parent, ...children]) this.forget(task.id);
    if (!this.world.tasks.includes(parent)) return;
    parent.costUsd = children.reduce((sum, c) => sum + c.costUsd, parent.costUsd);
    parent.files = mergeFiles(children);
    parent.summary = children.map((c) => `• ${c.title}: ${c.summary ?? ''}`).join('\n');
    completeRealTask(this.world, parent, this.pending);
  }

  /** The parent's worktree, opened once even when several callers ask at the same time. */
  private withWorktree(parent: Task): Promise<Workspace> {
    const existing = this.worktrees.get(parent.id);
    if (existing) return Promise.resolve(existing);
    let opening = this.opening.get(parent.id);
    if (!opening) {
      const fresh = parent.branch === null;
      opening = this.workspaces
        .open(parent.id, parent.title, parent.branch)
        .then(async (wt) => {
          this.worktrees.set(parent.id, wt);
          // Where the branch started, so the parent's diff covers every subtask (kept on the task).
          if (fresh && parent.base === null) parent.base = await this.workspaces.head(wt);
          return wt;
        })
        .finally(() => this.opening.delete(parent.id));
      this.opening.set(parent.id, opening);
    }
    return opening;
  }

  private launch(task: Task, agent: Agent, base: AgentJob): Promise<AgentResult> {
    const job = withProfile(base, agent);
    const abort = new AbortController();
    if (this.stopped) abort.abort();
    // The run is on the task (decision 53): a save made while it goes says so, and a restart
    // settles it (see `recoverRuns`) instead of taking the work for never started.
    const started = this.now();
    task.run = {
      id: job.id,
      kind: job.kind,
      agentId: agent.id,
      status: 'running',
      startedAt: started,
      endedAt: null,
      lastEventAt: started,
      reason: null,
    };
    const sink = (event: AgentEvent) => this.apply(task, agent, event);
    const guard = this.workspaces.guard;
    const run = (guard ? guard.enter() : Promise.resolve())
      .then(() => this.options.runner.run(job, sink, abort.signal))
      .catch((err): AgentResult => ({ ok: false, summary: '', costUsd: 0, turns: 0, error: String(err) }))
      .then(async (result) => {
        const restored = await guard?.leave().catch(() => null);
        if (restored) this.noteRestored(task, agent, restored);
        return result;
      })
      .then((result): AgentResult => {
        // A session that cannot be resumed (gone, or from another machine) fails before any turn:
        // that is not the task's failure, so the next run simply starts afresh.
        if (job.resume && !result.ok && !result.limit && result.error !== 'cancelled' && result.turns === 0) {
          task.session = null;
          result = { ...result, error: RESUME_FAILED };
        } else {
          // The owner's answer reached a run that finished its work: it has served. A run that
          // failed after it started keeps it, so a fresh attempt is told the answer again.
          if (task.question?.answer != null && result.ok) task.question = null;
          this.ran.add(result);
        }
        const run = task.run;
        if (run && run.id === job.id) {
          run.status = runStatus(result);
          run.endedAt = this.now();
          run.reason = result.ok ? null : (result.error ?? 'failed').slice(0, 200);
        }
        return result;
      });
    const done = run.then(() => undefined);
    this.running.set(task.id, { job, agentId: agent.id, abort, done });
    return run.finally(() => this.running.delete(task.id));
  }

  /** Before the server's own git work: what a still-running agent set in the repository goes. */
  private async checkRepository(task: Task, agent: Agent | null): Promise<void> {
    const restored = await this.workspaces.guard?.check().catch(() => null);
    if (restored) this.noteRestored(task, agent, restored);
  }

  private noteRestored(task: Task, agent: Agent | null, restored: string): void {
    if (!this.world.tasks.includes(task)) return;
    logReal(
      this.world,
      task,
      agent,
      'error',
      `repository settings changed by an agent were put back: ${restored}`,
    );
  }

  /** Mirrors one agent action into the office: bubble, progress, points, log. */
  private apply(task: Task, agent: Agent, event: AgentEvent): void {
    if (event.type === 'quota') {
      this.world.agentQuota = event.quota;
      return;
    }
    if (!this.world.tasks.includes(task)) return;
    if (event.type === 'session') {
      // The conversation's id is on the task as soon as it exists (decision 53): a run the app's
      // stop loses goes on in it. Nothing was booked for a new one yet.
      if (task.session?.id !== event.id)
        task.session = { id: event.id, agentId: agent.id, charged: emptyUsage(), kept: 'stop' };
      return;
    }
    if (task.run?.status === 'running' && task.run.agentId === agent.id) task.run.lastEventAt = this.now();
    switch (event.type) {
      case 'tool': {
        noteRealProgress(task, agent, event.summary);
        logReal(
          this.world,
          task,
          agent,
          'tool',
          event.file ? `${event.tool} ${shortPath(event.file)}` : event.summary,
        );
        return;
      }
      case 'tool_result':
        // A failed command (a red test run, a typo) is a normal step of the work, not a bug.
        return;
      case 'text':
        agent.say = { key: 'agent.raw', params: { text: event.text.slice(0, 60) } };
        logReal(this.world, task, agent, 'text', event.text);
        return;
      case 'thinking':
        agent.say = { key: 'say.think.hmm' };
        return;
    }
  }

  private childProgress(parent: Task): number {
    const children = this.world.tasks.filter((t) => t.parentId === parent.id);
    if (children.length === 0) return 0;
    const done = children.filter((t) => t.status === 'done').length;
    return Math.round((parent.effort * done) / children.length);
  }

  private pushEvent(event: Omit<World['log'][number], 'id' | 'at'>): void {
    const full = { id: this.world.nextId++, at: this.world.clock.minutes, ...event };
    this.world.log.push(full);
    this.pending.events.push(full);
  }

  private turns(kind: AgentJob['kind']): number {
    return this.options.maxTurns?.[kind] ?? DEFAULT_TURNS[kind];
  }

  private jobId(): string {
    return `j${Date.now().toString(36)}${(this.jobSeq++).toString(36)}`;
  }
}

function parseSubtasks(structured: unknown): PlannedSubtask[] {
  const raw = (structured as { subtasks?: unknown })?.subtasks;
  if (!Array.isArray(raw)) return [];
  const out: PlannedSubtask[] = [];
  for (const item of raw.slice(0, 6)) {
    const s = item as Partial<PlannedSubtask>;
    if (typeof s.title !== 'string' || !s.title.trim()) continue;
    const role: Role =
      typeof s.role === 'string' && ROLES.includes(s.role as Role) && s.role !== 'pm'
        ? (s.role as Role)
        : 'developer';
    out.push({
      title: s.title.trim(),
      description: typeof s.description === 'string' ? s.description : '',
      role,
      effort:
        typeof s.effort === 'number' && Number.isFinite(s.effort)
          ? Math.max(20, Math.min(600, Math.round(s.effort)))
          : 120,
    });
  }
  return out;
}

function fallbackSubtask(parent: Task): PlannedSubtask {
  const role = parent.role === 'pm' ? guessRole(`${parent.title} ${parent.description}`) : parent.role;
  return {
    title: parent.title,
    description: parent.description,
    role: role === 'pm' ? 'developer' : role,
    effort: parent.effort,
  };
}

/**
 * The PM's own words on the plan, from its structured answer. The run's text is not used: under
 * an output schema it is the plan's JSON, which the owner would read as the task's summary.
 */
function planSummary(result: AgentResult): string | null {
  const summary = (result.structured as { summary?: unknown } | undefined)?.summary;
  if (typeof summary !== 'string') return null;
  const text = summary.trim();
  return text && !/^[[{]/.test(text) ? text.slice(0, MAX_PLAN_SUMMARY) : null;
}

/** How a run ended, for the task's record of it. */
function runStatus(result: AgentResult): TaskRunStatus {
  if (result.limit) return 'paused';
  if (result.question) return 'asked';
  if (result.error === 'cancelled') return 'cancelled';
  return result.ok ? 'succeeded' : 'failed';
}

function hasVerdict(result: AgentResult): boolean {
  const verdict = (result.structured as { verdict?: unknown } | undefined)?.verdict;
  return verdict === 'approve' || verdict === 'rework';
}

function parseVerdict(result: AgentResult): {
  approve: boolean;
  bugs: number;
  notes: string;
  costUsd: number;
} {
  const s = (result.structured ?? {}) as { verdict?: unknown; notes?: unknown; bugs?: unknown };
  const approve = s.verdict === 'approve';
  return {
    approve,
    bugs: typeof s.bugs === 'number' ? s.bugs : approve ? 0 : 1,
    notes: typeof s.notes === 'string' ? s.notes : result.summary,
    costUsd: result.costUsd,
  };
}
