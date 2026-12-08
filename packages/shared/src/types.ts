/**
 * Core domain model of Agent Tycoon.
 *
 * Everything here is plain serialisable data: the server owns the authoritative
 * `World`, ships it to the browser over WebSocket, and the browser renders it.
 */
import type { Outfit } from './wardrobe';

export const ROLES = ['pm', 'architect', 'developer', 'qa', 'designer'] as const;
export type Role = (typeof ROLES)[number];

export const SKILLS = ['planning', 'architecture', 'coding', 'testing', 'design'] as const;
export type SkillKey = (typeof SKILLS)[number];
export type Skills = Record<SkillKey, number>;

/**
 * What an agent is visibly doing in the office right now. `waiting`: the agent's run is held
 * until the owner answers it (milestone 15); it does no work meanwhile.
 */
export type AgentActivity = 'idle' | 'working' | 'thinking' | 'reviewing' | 'coffee' | 'meeting' | 'waiting';

export interface AgentLook {
  skin: string;
  hair: string;
  /** Index into the hair style table of the sprite generator. */
  hairStyle: number;
  shirt: string;
  pants: string;
  glasses: boolean;
}

/** A localisable line of text: an i18n key plus interpolation params. */
export interface Line {
  key: string;
  params?: Record<string, string | number>;
}

/**
 * What real agent runs consumed. Tokens as Claude reports them per run; `costUsd` is the
 * price estimate at API rates (what a subscription user would have paid); `runs` counts
 * finished agent jobs and `turns` their assistant turns.
 */
export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  turns: number;
  runs: number;
}

/** Usage booked under one calendar day (UTC, `YYYY-MM-DD`). */
export interface DailyUsage {
  day: string;
  usage: Usage;
}

/**
 * The real limits the office sets itself: how much the agents may spend per calendar day
 * (UTC, like `Stats.daily`), as money at API rates or as tokens (all four kinds added up).
 * Null is no limit. Reaching one pauses the agents (`AgentPause` of kind `budget`) until
 * the next day; a run already going finishes under its own per-run cap.
 */
export interface Budget {
  dailyUsd: number | null;
  dailyTokens: number | null;
}

/** One file a task's real runs changed on its branch. */
export interface TaskFile {
  path: string;
  additions: number;
  deletions: number;
  status: 'added' | 'modified' | 'deleted';
}

/** What the checks of a task's pull request say, as of the last look. */
export interface TaskCi {
  state: 'pending' | 'success' | 'failure';
  /** Where the checks can be seen; null when the forge gave no link. */
  url: string | null;
}

export interface Agent {
  id: string;
  name: string;
  role: Role;
  /** The demo's level, XP, skills and mood; a repository's office does not change them (decision 22). */
  level: number;
  /** XP accumulated inside the current level. */
  xp: number;
  skills: Skills;
  /** 0..100, rises with finished work, drops with rework (the demo only). */
  mood: number;
  activity: AgentActivity;
  /** Game minute at which a timed activity (coffee, meeting, thinking) ends. */
  activityUntil: number;
  deskIndex: number;
  taskId: string | null;
  /** What the agent is "saying" in the speech bubble above their head. */
  say: Line | null;
  /** Game minute at which the next activity line will be produced. */
  nextLineAt: number;
  tasksDone: number;
  /** Everything this agent's real runs consumed, over their whole career. */
  usage: Usage;
  look: AgentLook;
  /** How this agent works as a real Claude agent; set when hiring, editable later. */
  profile: AgentProfile;
  /** What the agent was taught (decision 16: train = knowledge); added to every real run. */
  knowledge: KnowledgeNote[];
  /** What the agent's real work came to, in place of levels and mood (decision 22). */
  record: AgentRecord;
}

/**
 * An agent's track record on real work (decision 22): counted by the orchestrator from what
 * actually happened, never by the demo. The money it spent is `Agent.usage.costUsd`.
 */
export interface AgentRecord {
  /** Tasks it wrote that were accepted. */
  accepted: number;
  /** Of those, the ones accepted without being sent back. */
  firstTime: number;
  /** Times its work was sent back for rework. */
  reworks: number;
  /** Its runs that failed (an error, a crash, out of turns). */
  failures: number;
  /** Reviews it did as QA. */
  reviews: number;
  /** Why its work was last sent back, newest first: at most `MAX_REWORK_NOTES`, each cut short. */
  reworkNotes: string[];
  /** The repository's check run on its work (milestone 14): passed and failed. */
  checksGreen: number;
  checksRed: number;
}

export const MAX_REWORK_NOTES = 3;

/** One thing an agent was taught: a titled note the agent reads before every real run. */
export interface KnowledgeNote {
  id: string;
  title: string;
  text: string;
}

/**
 * An agent's own way of working (decision 16: hire = an agent profile). A null model or effort
 * uses the office's settings (`settings.agents`); the notes are added to the agent's system
 * prompt on every real run.
 */
export interface AgentProfile {
  model: string | null;
  effort: Effort | null;
  notes: string;
}

export const TASK_STATUSES = ['backlog', 'in_progress', 'review', 'done'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export type TaskKind = 'planning' | 'architecture' | 'design' | 'feature' | 'testing' | 'bugfix';

export interface Points {
  design: number;
  tech: number;
  bugs: number;
}

export interface Task {
  id: string;
  projectId: string;
  /** Plain-text title; used verbatim for user-created tasks and as a fallback. */
  title: string;
  /** Optional i18n key for generated tasks. */
  titleKey?: string;
  titleParams?: Record<string, string | number>;
  description: string;
  kind: TaskKind;
  role: Role;
  status: TaskStatus;
  assigneeId: string | null;
  reviewerId: string | null;
  /** Work units done / required. */
  progress: number;
  effort: number;
  reviewProgress: number;
  points: Points;
  reworks: number;
  createdAt: number;
  completedAt: number | null;
  /** Generated by the demo simulation, or created by a person (and executed by real agents in real mode). */
  source: TaskSource;
  /** Parent task when this one was split out by the PM. */
  parentId: string | null;
  /** Git branch holding the agent's work, once it exists. */
  branch: string | null;
  /** The agent's final summary of what was done. */
  summary: string | null;
  /** Review notes from the last QA pass (shown to the developer on rework). */
  reviewNotes: string | null;
  /**
   * Estimated price of the real runs on this task, kept for the UI. A finished parent adds
   * its children's cost here; `usage` never does, it is always the task's own runs.
   */
  costUsd: number;
  /** What the real runs on this task consumed (a parent carries only its own planning runs). */
  usage: Usage;
  /** Draft pull request opened for the finished branch (real mode). */
  prUrl: string | null;
  /**
   * Files the real runs changed: a subtask's own commits, or for a finished parent every
   * file its children touched (counts added up). Empty until the first commit lands.
   */
  files: TaskFile[];
  /**
   * The unified diff of those commits (a subtask: its own, a parent: the whole branch), cut
   * at `MAX_TASK_DIFF_BYTES` with a trailing line saying so; null until there is one.
   */
  diff: string | null;
  /** Status of the pull request's checks; null until a PR exists and its checks were looked at. */
  ci: TaskCi | null;
  /** Real agents gave up after repeated failures; the task waits for a manual retry. */
  blocked: boolean;
  /**
   * Set while the task waits for the owner (it is stuck, or its pull request is ready to look
   * at); null when it waits for no one. See `attentionItems`.
   */
  waiting: TaskWaiting | null;
  /**
   * The PM's plan while it waits for the owner's approval (milestone 13); null otherwise. No
   * subtask exists and nothing is spent on the work until the owner approves it.
   */
  plan: TaskPlan | null;
  /** Why the owner sent the last plan back; the PM plans again with it. Cleared on approval. */
  planFeedback: string | null;
  /**
   * The repository's check on this task's work (milestone 14): a subtask's after each attempt,
   * a top-level task's the last one its branch passed. Null when no check ran.
   */
  check: TaskCheck | null;
  /**
   * The owner's review of a top-level task's whole branch (milestone 14): `waiting` once every
   * subtask is done, `accepted` when the owner accepted it (it then ships); null before that,
   * after the owner sent it back, or when `autoAccept` ships work without asking.
   */
  ownerReview: OwnerReview | null;
  /**
   * What the agent working on this task asked the owner (milestone 15). The task does not move
   * while it is unanswered; once answered, the agent goes on with the answer. Null otherwise.
   */
  question: TaskQuestion | null;
  /**
   * The last real agent run on this task (decision 53), on disk like the rest: after a restart
   * the office knows what was running and settles it honestly. Null before the first run.
   */
  run: TaskRun | null;
  /**
   * The agent's conversation kept for the task's next run (decision 53): a usage limit, a
   * question to the owner or the app's stop cut it short, and the same agent takes it up again
   * where it stopped. Null when the next run starts afresh.
   */
  session: TaskSession | null;
  /** Runs spent on the task since its work last landed (decision 53); the retry button resets them. */
  attempts: TaskAttempts;
  /**
   * The commit a subtask's work was last submitted to QA at (decision 53); null before the first
   * time. An attempt that leaves HEAD there made no changes; one that finds HEAD past it (the
   * work was committed, then the app stopped under the check) has work to check and submit.
   */
  submitted: string | null;
  /**
   * QA sent the work back `MAX_REVIEW_ROUNDS` times and still objects (decision 55): the subtask
   * waits, in review, for the owner to accept it as it is or give it another round. Null otherwise.
   */
  dispute: TaskDispute | null;
  /**
   * The commit the task's work builds on (decision 53): a subtask's worktree HEAD before its first
   * attempt (its files and diff, and QA's review, cover everything since), a top-level task's where
   * its branch started (its diff covers every subtask). Null until a run opened the worktree.
   */
  base: string | null;
}

export type TaskRunKind = 'plan' | 'implement' | 'review';

/**
 * How a run ended: `succeeded` or `failed` by its result, `paused` (a usage limit), `asked` (it
 * stopped to ask the owner), `cancelled` (a stop, a cancel, the agent let go) or `lost` (the app
 * stopped while it ran and it never reported back). `running` while it goes.
 */
export type TaskRunStatus = 'running' | 'succeeded' | 'failed' | 'paused' | 'asked' | 'cancelled' | 'lost';

/** One real agent run on a task, as the office saw it. */
export interface TaskRun {
  /** The job's id. */
  id: string;
  kind: TaskRunKind;
  agentId: string;
  status: TaskRunStatus;
  /** Wall-clock ms since the epoch. */
  startedAt: number;
  endedAt: number | null;
  /** When the agent last did something visible (a tool call, a line of text): its silence is measured from here. */
  lastEventAt: number;
  /** Why it ended the way it did (the error, the limit, the question), when it did not succeed. */
  reason: string | null;
}

/** Why a session was kept, which decides what the resumed run is told. */
export type SessionKept = 'limit' | 'question' | 'stop';

/** An agent's conversation kept for a task's next run; see `Task.session`. */
export interface TaskSession {
  id: string;
  /** Whose conversation it is: only this agent resumes it, another starts afresh. */
  agentId: string;
  /** What was already put on the books for it: a resumed run reports the session's whole cost. */
  charged: Usage;
  /**
   * Why it waits: a limit (the run goes on when the limit resets), a question (with the owner's
   * answer) or a stop (the app stopped, or crashed, while the run went: it goes on where it was).
   */
  kept: SessionKept;
}

/** Runs spent on a task since its work last landed; see `Task.attempts`. */
export interface TaskAttempts {
  /** Plan or implement runs that failed (an error, no changes, a red check); `MAX_ATTEMPTS` of them stop the task. */
  failed: number;
  /** QA runs that failed, counted apart so one of each never skips the review. */
  reviewFailed: number;
  /** Runs the app's stop lost (it never reported back); `MAX_LOST_RUNS` of them stop the task. */
  lost: number;
}

/** A review dispute: QA's last verdict, for the owner to settle (decision 55). */
export interface TaskDispute {
  /** QA's objections, up to `MAX_DISPUTE_NOTES` characters. */
  notes: string;
  bugs: number;
  /** The QA who objects. */
  reviewerId: string | null;
  /** When, wall-clock ms since the epoch. */
  since: number;
  /** How many times the work had been sent back by then. */
  rounds: number;
}

export const MAX_DISPUTE_NOTES = 2000;
/** Rounds QA may send a subtask back before the owner settles the dispute (decision 55). */
export const MAX_REVIEW_ROUNDS = 2;

/** Failed attempts a task gets before it waits for the owner's retry (decision 53). */
export const MAX_ATTEMPTS = 2;
/** Lost runs a task gets before it waits for the owner's retry: a run that takes the app down every time must not burn money forever. */
export const MAX_LOST_RUNS = 2;

/** A question an agent asked the owner through its `ask_owner` tool. */
export interface TaskQuestion {
  /** The question, up to `MAX_QUESTION_TEXT` characters. */
  text: string;
  /** Answers the agent suggested, at most `MAX_QUESTION_OPTIONS`; the owner may write another. */
  options: string[];
  /** Who asked. */
  agentId: string | null;
  /** When, wall-clock ms since the epoch. */
  since: number;
  /** The owner's answer; null while unanswered. */
  answer: string | null;
}

export const MAX_QUESTION_TEXT = 1000;
export const MAX_QUESTION_OPTIONS = 4;
export const MAX_ANSWER_TEXT = 2000;

export type OwnerReview = 'waiting' | 'accepted';

/** One run of the repository's check command on a task's work (milestone 14). */
export interface TaskCheck {
  /** The command as it ran. */
  command: string;
  state: 'passed' | 'failed';
  /** The exit code; null when the check timed out or could not start. */
  exitCode: number | null;
  /** The end of what it printed (stdout and stderr together), at most `MAX_CHECK_OUTPUT` characters. */
  output: string;
  /** When it finished, wall-clock ms since the epoch. */
  at: number;
  durationMs: number;
}

export const MAX_CHECK_OUTPUT = 4000;

/** One subtask of a proposed plan. */
export interface PlanStep {
  title: string;
  description: string;
  /** Who does it; never `pm`. */
  role: Role;
  /** Work units, as on a task. */
  effort: number;
  /**
   * What the step may cost in USD, from what this office's finished subtasks of the role cost
   * per work unit (any role when the role has none); null with no history. An estimate only.
   */
  estimateUsd: number | null;
}

/** A plan the PM proposed for a task, waiting for the owner. */
export interface TaskPlan {
  steps: PlanStep[];
  /** The PM's own words about the plan; null when it gave none. */
  summary: string | null;
  /** The PM who made it. */
  agentId: string | null;
}

/** A plan has 1 to `MAX_PLAN_STEPS` steps; a step's effort is kept within `PLAN_STEP_EFFORT`. */
export const MAX_PLAN_STEPS = 6;
export const PLAN_STEP_EFFORT = { min: 20, max: 600 } as const;

/** Since when, and for whose work, a task waits for the owner. */
export interface TaskWaiting {
  /** Wall-clock ms since the epoch; null for tasks that already waited in a save before version 11. */
  since: number | null;
  /** The agent whose work waits (the one whose last attempt failed); null when it is the team's. */
  agentId: string | null;
}

export type TaskSource = 'generated' | 'user';

export type AgentLogKind = 'tool' | 'text' | 'result' | 'error' | 'review' | 'plan';

/** One line of what a real agent did while working on a task. */
export interface AgentLogEntry {
  id: number;
  taskId: string;
  agentId: string | null;
  at: number;
  kind: AgentLogKind;
  text: string;
}

export const PROJECT_PHASES = ['planning', 'development', 'review', 'release'] as const;
export type ProjectPhase = (typeof PROJECT_PHASES)[number];

export interface Project {
  id: string;
  number: number;
  name: string;
  nameKey?: string;
  phase: ProjectPhase;
  startedAt: number;
  points: Points;
}

export interface ReleaseRecord {
  projectId: string;
  name: string;
  nameKey?: string;
  /** Four reviewer scores, 1..10 each, like the classic review screen. */
  reviews: number[];
  score: number;
  releasedAt: number;
}

export interface Company {
  name: string;
  /** 1..OFFICE_LEVELS.length; decides how many desks fit and how the office looks. It grows by itself. */
  officeLevel: number;
  /** The most recent releases, newest last (capped at BALANCE.maxReleases). */
  releases: ReleaseRecord[];
  /** Number of releases ever shipped; unlike `releases` it is never trimmed. */
  releaseCount: number;
}

export interface WeeklyStat {
  at: number;
  tasksDone: number;
  bugs: number;
  costUsd: number;
}

export interface Stats {
  tasksDone: number;
  reworks: number;
  bugsCaught: number;
  /** Money spent on real agents (USD). */
  costUsd: number;
  hired: number;
  /** Snapshot taken every game week; newest last. */
  weekly: WeeklyStat[];
  /** Everything real agents consumed since the company was founded (the founder's included). */
  usage: Usage;
  /** What the founder's own Claude session consumed (milestone 26): its own line in the budget. */
  founder: Usage;
  /** The same, per calendar day (UTC); oldest first, trimmed to `BALANCE.maxDailyUsage` days. */
  daily: DailyUsage[];
}

export const SPEEDS = [1, 2, 4] as const;
export type Speed = (typeof SPEEDS)[number];

export interface Clock {
  /** Game minutes since the company was founded. */
  minutes: number;
  speed: Speed;
  paused: boolean;
}

export type EventKind =
  | 'company_founded'
  | 'task_created'
  | 'task_assigned'
  | 'task_submitted'
  | 'review_started'
  | 'task_done'
  | 'task_rework'
  | 'coffee_break'
  | 'level_up'
  | 'phase_changed'
  | 'project_started'
  | 'project_released'
  | 'task_planned'
  | 'task_cancelled'
  | 'agent_error'
  | 'hired'
  | 'knowledge_added'
  | 'fired'
  | 'office_upgraded'
  | 'agents_paused'
  | 'agents_resumed'
  | 'plan_proposed'
  | 'plan_rejected'
  | 'check_failed'
  | 'work_ready'
  | 'work_accepted'
  | 'changes_requested'
  | 'question_asked'
  | 'question_answered'
  | 'run_lost'
  | 'dispute_opened'
  | 'dispute_settled';

/** A notable event that goes into the event log. */
export interface GameEvent {
  id: number;
  at: number;
  kind: EventKind;
  agentId?: string;
  taskId?: string;
  key: string;
  params?: Record<string, string | number>;
}

/** Short-lived visual effects that are not logged (floating points etc.). */
export type Effect =
  | { kind: 'points'; agentId: string; points: Partial<Points> }
  | { kind: 'level_up'; agentId: string }
  | { kind: 'release'; projectId: string }
  | { kind: 'hire'; agentId: string }
  | { kind: 'office_upgrade'; level: number };

export type WorldMode = 'sim' | 'real';

export interface WorldSettings {
  /** `sim`: the demo office simulates all work. `real`: user tasks are executed by real agents on a repository. */
  mode: WorldMode;
  /** When the backlog runs dry, start a new generated project (demo mode). */
  autoProjects: boolean;
  /** Repository the agents work on (real mode). */
  repoPath: string | null;
  repoName: string | null;
  /** Which agent runner the server uses: the real SDK or a scripted stand-in. */
  runner: 'sdk' | 'fake' | null;
  /** How real agents run; editable from the settings dialog. */
  agents: AgentSettings;
  /** The check command found in the repository (`package.json` and the like); null when none was. */
  checkDetected: string | null;
  /**
   * Where the server's Anthropic API key comes from (decision 25): `env` (ANTHROPIC_API_KEY),
   * `saved` (pasted in the settings, kept by the server outside the world), null for none.
   * The key itself is never part of the world, its saves or its exports.
   */
  apiKeySource: ApiKeySource;
}

export type ApiKeySource = 'env' | 'saved' | null;

/** What an Anthropic API key looks like; anything else is refused before it is kept. */
export const API_KEY_PATTERN = /^sk-ant-[A-Za-z0-9_-]{20,300}$/;

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];

/**
 * Tools the office decides its agents may use (decision 16: research = tools and integrations).
 * `webSearch` searches the web, `webFetch` reads a web page; reading and editing the repository
 * is always allowed.
 */
export const AGENT_TOOLS = ['webSearch', 'webFetch'] as const;
export type AgentTool = (typeof AGENT_TOOLS)[number];

/**
 * How real agents sign in to Claude. `subscription`: the Claude Code login on this machine
 * (Pro / Max plan limits, no per-token bill); `apiKey`: `ANTHROPIC_API_KEY`, billed per token.
 */
export const AUTH_MODES = ['subscription', 'apiKey'] as const;
export type AuthMode = (typeof AUTH_MODES)[number];

export interface AgentSettings {
  auth: AuthMode;
  model: string;
  effort: Effort;
  /** Spending cap per agent run, in USD. */
  maxBudgetUsd: number;
  /** How many agents may run at the same time. */
  maxParallel: number;
  /** Push finished branches to origin. */
  push: boolean;
  /** Open a draft pull request after pushing (needs the GitHub CLI). */
  openPr: boolean;
  /** Which optional tools the agents may use; switched with the `research` command. */
  tools: Record<AgentTool, boolean>;
  /** Start the PM's plans without asking the owner (milestone 13); off by default. */
  autoApprovePlans: boolean;
  /**
   * The command that checks the agents' work (milestone 14), run in the task's workspace after
   * every attempt: null finds one in the repository (`WorldSettings.checkDetected`), an empty
   * string runs no check.
   */
  checkCommand: string | null;
  /** Ship finished work without the owner's review (milestone 14); off by default. */
  autoAccept: boolean;
}

export const DEFAULT_AGENT_SETTINGS: AgentSettings = {
  auth: 'subscription',
  model: 'claude-opus-5-5',
  effort: 'high',
  maxBudgetUsd: 5,
  maxParallel: 2,
  push: false,
  openPr: false,
  tools: { webSearch: true, webFetch: true },
  autoApprovePlans: false,
  checkCommand: null,
  autoAccept: false,
};

/**
 * Why real agents stopped taking work: a subscription usage window ran out (`five_hour`,
 * `seven_day`, per-model weekly windows), Claude wanted to switch to paid extra usage
 * (`overage`), the Claude login is missing or expired (`auth`), the account cannot pay
 * (`billing`), the office's own daily budget is spent (`budget`), or a limit Claude did not
 * name (`unknown`).
 */
export const LIMIT_KINDS = [
  'five_hour',
  'seven_day',
  'seven_day_opus',
  'seven_day_sonnet',
  'overage',
  'auth',
  'billing',
  'budget',
  'unknown',
] as const;
export type LimitKind = (typeof LIMIT_KINDS)[number];

/** Real agents are waiting for a limit to reset; set and cleared by the server (wall-clock times). */
export interface AgentPause {
  kind: LimitKind;
  /** When the agents try again, ms since the epoch. */
  resumeAt: number;
  /** True when Claude reported the reset time; false when `resumeAt` is our own retry guess. */
  exact: boolean;
  /** When the pause started, ms since the epoch. */
  since: number;
  /**
   * What Claude said about it, word for word (one line, keys and tokens cut out), so the owner
   * sees why, e.g. "Failed to authenticate: OAuth session expired"; null when Claude said
   * nothing or the pause is the office's own (the daily budget). From version 18.
   */
  detail: string | null;
}

/** The latest subscription usage Claude reported for the agents' account. */
export interface AgentQuota {
  /** The usage window the numbers are about (`five_hour`, `seven_day`, …). */
  window: string | null;
  /** Share of the window used, 0–100, when Claude reports it. */
  utilization: number | null;
  /** When the window resets, ms since the epoch. */
  resetsAt: number | null;
  status: 'allowed' | 'allowed_warning' | 'rejected';
  /** When this was reported, ms since the epoch. */
  at: number;
}

/**
 * Version of the save format. Bumped whenever `World` changes shape; `migrateWorld`
 * brings older saves up to date and refuses newer ones.
 */
export const WORLD_VERSION = 22;

/** A task's stored diff is cut at this many bytes (UTF-8): the details panel shows what changed, not the whole patch. */
export const MAX_TASK_DIFF_BYTES = 200 * 1024;

/** The workspace of a local, single-user installation. */
export const DEFAULT_WORKSPACE_ID = 'local';

export interface World {
  /** Save format version; always `WORLD_VERSION` once the world is loaded. */
  version: number;
  /** Which workspace this world belongs to; agents, tasks and events are scoped through it. */
  workspaceId: string;
  /** Who owns the workspace; null for a local single user. */
  ownerId: string | null;
  seed: number;
  rngState: number;
  nextId: number;
  clock: Clock;
  company: Company;
  agents: Agent[];
  tasks: Task[];
  project: Project;
  log: GameEvent[];
  agentLog: AgentLogEntry[];
  stats: Stats;
  settings: WorldSettings;
  /** Set while real agents wait for a subscription limit or a login; null when they may work. */
  agentPause: AgentPause | null;
  /** The daily spending limits the office set itself; see `Budget`. */
  budget: Budget;
  /** Latest subscription usage reported by Claude; null until the first report (or with an API key). */
  agentQuota: AgentQuota | null;
  /** The founder: the owner's own character in the office and their conversation (milestone 26). */
  founder: Founder;
}

/**
 * The founder (decision 47, milestone 26): the owner themselves in the office. It took over from
 * the office's assistant of milestone 18: the owner talks to the office through it, it runs the
 * owner's errands (the quick commands and its own light Claude session) and speaks in the manner
 * the owner gave it. It never accepts or merges anything by itself (decision 38): what cannot be
 * undone waits for the owner's own button.
 */
export interface Founder {
  /** The founder's name, as the owner chose it; null for the default one in the owner's language. */
  name: string | null;
  /** How it speaks and behaves. */
  persona: FounderPersona;
  /**
   * How it looks (milestone 27, decision 49): an outfit from the wardrobe the employees are dressed
   * from too. Random at first (`startingOutfit`), then the owner's choice («Create yourself», «Dress up»).
   */
  look: Outfit;
  /** The conversation between the owner and the founder. */
  conversation: FounderConversation;
}

/** The manners the founder can speak in; `custom` follows the owner's own description. */
export const FOUNDER_MANNERS = ['business', 'friendly', 'bold', 'mentor', 'custom'] as const;
export type FounderManner = (typeof FOUNDER_MANNERS)[number];

/** How the founder addresses the owner: «ты» or «вы» in Russian, a casual or a formal tone in English. */
export const FOUNDER_ADDRESSES = ['informal', 'formal'] as const;
export type FounderAddress = (typeof FOUNDER_ADDRESSES)[number];

/** The Claude model behind the founder's own answers: the light one, or the stronger one. */
export const FOUNDER_BRAINS = ['haiku', 'sonnet'] as const;
export type FounderBrain = (typeof FOUNDER_BRAINS)[number];

export interface FounderPersona {
  manner: FounderManner;
  /** The owner's own words on the manner, up to `MAX_FOUNDER_CUSTOM` characters; read when `manner` is `custom`. */
  custom: string;
  address: FounderAddress;
  /** Also reports finished work, failed checks and agents' errors, not only what waits for the owner. */
  reportAll: boolean;
  /** Reminds about an item that has waited for the owner for `FOUNDER_REMIND_MS`, once per item. */
  remind: boolean;
  brain: FounderBrain;
}

/** The persona a new founder starts with, and an old save's founder gets (`migrateV18ToV19`). */
export const DEFAULT_FOUNDER_PERSONA: FounderPersona = {
  manner: 'friendly',
  custom: '',
  address: 'informal',
  reportAll: false,
  remind: true,
  brain: 'haiku',
};

/** Who said a line in the conversation. */
export type FounderFrom = 'owner' | 'founder';

/**
 * How the founder answered: `quick` by a fixed rule with no model, `model` by its Claude
 * session, `announce` on its own (something started waiting for the owner, a report, a reminder).
 */
export type FounderVia = 'quick' | 'model' | 'announce';

/** One line of the conversation with the founder. */
export interface FounderMessage {
  id: number;
  /** Wall-clock ms since the epoch. */
  at: number;
  from: FounderFrom;
  /** What was said in words: the owner's lines and the model's answers. */
  text: string | null;
  /**
   * What was said by template (an i18n key under `founder.`, `announce.` or `report.`), shown
   * in the owner's language and in the founder's manner.
   */
  line: Line | null;
  /** The founder's lines only; null for the owner's. */
  via: FounderVia | null;
  /** The task it is about, when there is one (an announcement, a quick answer about a task). */
  taskId: string | null;
}

export interface FounderConversation {
  /** The newest `MAX_FOUNDER_MESSAGES` lines, oldest first. */
  messages: FounderMessage[];
  /** The model is answering: one question at a time. */
  busy: boolean;
}

export const MAX_FOUNDER_MESSAGES = 60;
export const MAX_FOUNDER_TEXT = 2000;
export const MAX_FOUNDER_NAME = 40;
export const MAX_FOUNDER_CUSTOM = 300;
/** How long an item waits for the owner before the founder reminds them of it. */
export const FOUNDER_REMIND_MS = 15 * 60_000;
