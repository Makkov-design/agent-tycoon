import { officeLevelFor } from '../balance';
import { Rng } from '../rng';
import type { AgentLook, Role, Skills, Usage, World, WorldSettings } from '../types';
import {
  DEFAULT_AGENT_SETTINGS,
  DEFAULT_FOUNDER_PERSONA,
  DEFAULT_WORKSPACE_ID,
  MAX_FOUNDER_MESSAGES,
  ROLES,
  WORLD_VERSION,
} from '../types';
import { isOutfit, startingOutfit } from '../wardrobe';
import { HIRE_NAMES, emptyAttempts, emptyRecord, emptyStats, makeLook, makeSkills } from './world';
import { emptyUsage } from './usage';

/**
 * Save-format migrations. A saved world carries `version`; loading runs every step
 * from that version up to `WORLD_VERSION`, in order. Adding a field to `World` means
 * bumping `WORLD_VERSION` and appending a step here that fills it in.
 */
export interface WorldMigration {
  from: number;
  to: number;
  /** Mutates a world of version `from` into one of version `to` (the version itself is set by the runner). */
  migrate(world: World): void;
}

/** Thrown when a save is newer than this build understands, or has no migration path. */
export class WorldVersionError extends Error {
  constructor(
    readonly version: number,
    message = `Saved world has version ${version}; this build reads versions up to ${WORLD_VERSION}`,
  ) {
    super(message);
    this.name = 'WorldVersionError';
  }
}

/** A job-market candidate as saves up to version 7 kept them (the market is gone since version 8). */
interface LegacyCandidate {
  id: string;
  name: string;
  role: Role;
  level: number;
  skills: Skills;
  look: AgentLook;
}

/**
 * The candidate market as version 1 drew it, frozen: an old save must migrate with the same
 * draws it always did, or its simulation would continue differently. Version 8 drops the result.
 */
function legacyCandidates(world: World, rng: Rng, levelBoost: number): LegacyCandidate[] {
  const out: LegacyCandidate[] = [];
  for (let i = 0; i < 3; i++) {
    const taken = new Set([...world.agents.map((a) => a.name), ...out.map((c) => c.name)]);
    const free = HIRE_NAMES.filter((n) => !taken.has(n));
    const name = free.length > 0 ? rng.pick(free) : `${rng.pick(HIRE_NAMES)} ${rng.int(2, 9)}`;
    const role = rng.pick(ROLES);
    const level = Math.max(1, Math.min(6, rng.int(1, 2) + levelBoost));
    out.push({
      id: `c${world.nextId++}`,
      name,
      role,
      level,
      skills: makeSkills(rng, role, level),
      look: makeLook(rng, role),
    });
  }
  return out;
}

/** The fields of older saves that later versions removed, for the migrations that drop them. */
type Legacy = World & { candidates?: LegacyCandidate[] };

/**
 * v1 -> v2: the world learns which workspace it belongs to. Version 1 was also the era
 * of "fill in whatever is missing", so every field added during it is filled here too.
 */
function migrateV1ToV2(world: World): void {
  const rng = new Rng(world.rngState);
  world.workspaceId ??= DEFAULT_WORKSPACE_ID;
  world.ownerId ??= null;
  // The earliest saves only knew `autoProjects`; everything else gets the createWorld defaults.
  const settings: Partial<WorldSettings> = world.settings ?? {};
  world.settings = {
    mode: settings.mode ?? 'sim',
    autoProjects: settings.autoProjects ?? true,
    repoPath: settings.repoPath ?? null,
    repoName: settings.repoName ?? null,
    runner: settings.runner ?? null,
    agents: { ...DEFAULT_AGENT_SETTINGS, ...settings.agents },
    checkDetected: null,
    apiKeySource: null,
  };
  if (world.settings.mode === 'real') world.settings.autoProjects = false;
  world.clock.speed ??= 1;
  world.clock.paused ??= false;
  const company = world.company;
  company.officeLevel ??= 1;
  company.releases ??= [];
  company.releaseCount ??= company.releases.length;
  const legacy = world as Legacy;
  legacy.candidates ??= [];
  world.log ??= [];
  world.agentLog ??= [];
  world.stats = { ...emptyStats(), ...world.stats };
  // Saves from before the subscription mode: no pause, no usage report yet.
  world.agentPause ??= null;
  world.agentQuota ??= null;
  for (const agent of world.agents) {
    agent.level ??= 1;
    agent.xp ??= 0;
    agent.mood ??= 70;
    agent.activity ??= 'idle';
    agent.activityUntil ??= 0;
    agent.taskId ??= null;
    agent.say ??= null;
    agent.nextLineAt ??= 0;
    agent.tasksDone ??= 0;
    agent.look ??= makeLook(rng, agent.role);
  }
  for (const task of world.tasks) {
    task.source ??= 'generated';
    task.parentId ??= null;
    task.branch ??= null;
    task.summary ??= null;
    task.reviewNotes ??= null;
    task.costUsd ??= 0;
    task.prUrl ??= null;
    task.blocked ??= false;
  }
  // Version 1 drew candidate levels from the company's reputation (removed in version 7);
  // keep that so an old save migrates to the same candidates it always did.
  const reputation = (company as unknown as { reputation?: number }).reputation ?? 0;
  if (legacy.candidates.length === 0)
    legacy.candidates = legacyCandidates(world, rng, Math.floor(reputation / 25));
  // Anything drawn above must not be replayed by the next simulation step.
  world.rngState = rng.state;
}

/**
 * v2 -> v3: usage accounting. Tasks, agents and the company get a `Usage` record and the
 * company a per-day ledger; the money already spent becomes the `costUsd` of those records
 * (tokens before this version were never recorded, so they start at zero).
 */
function migrateV2ToV3(world: World): void {
  for (const task of world.tasks) {
    // A finished parent's costUsd includes its children's; its own runs are the rest.
    const children = world.tasks.filter((t) => t.parentId === task.id);
    const own = Math.max(0, task.costUsd - children.reduce((sum, c) => sum + c.costUsd, 0));
    task.usage ??= { ...emptyUsage(), costUsd: own };
  }
  for (const agent of world.agents) agent.usage ??= emptyUsage();
  world.stats.usage ??= { ...emptyUsage(), costUsd: world.stats.costUsd };
  world.stats.daily ??= [];
}

/**
 * v3 -> v4: what a task changed. Tasks get the files their runs touched, the diff of those
 * commits and the status of their pull request's checks; earlier tasks start with none
 * (the branches may be gone, so nothing is reconstructed).
 */
function migrateV3ToV4(world: World): void {
  for (const task of world.tasks) {
    task.files ??= [];
    task.diff ??= null;
    task.ci ??= null;
  }
}

/** v4 -> v5: the office's own daily budget; an older save has none set. */
function migrateV4ToV5(world: World): void {
  world.budget ??= { dailyUsd: null, dailyTokens: null };
}

/**
 * v5 -> v6: honest mechanics (decision 16). Random office events, their modifiers, salaries and
 * agent energy are gone; whatever an older save kept of them is dropped, including the
 * `payday` and `random_event` entries of the event log (their kinds no longer exist).
 */
function migrateV5ToV6(world: World): void {
  delete (world as unknown as Record<string, unknown>).modifiers;
  const gone = new Set(['payday', 'random_event']);
  world.log = world.log.filter((event) => !gone.has(event.kind));
  for (const agent of world.agents) delete (agent as unknown as Record<string, unknown>).energy;
}

/**
 * v6 -> v7: no fake economy (decision 16). Money, research points and reputation are gone, and
 * with them signing bonuses, release revenue and the weekly money snapshot. The office keeps
 * the level it had and grows from there by itself (team size and finished tasks).
 */
function migrateV6ToV7(world: World): void {
  const company = world.company as unknown as Record<string, unknown>;
  delete company.funds;
  delete company.research;
  delete company.reputation;
  for (const candidate of (world as Legacy).candidates ?? [])
    delete (candidate as unknown as Record<string, unknown>).bonus;
  for (const release of world.company.releases)
    delete (release as unknown as Record<string, unknown>).revenue;
  for (const week of world.stats.weekly) delete (week as unknown as Record<string, unknown>).funds;
  // Skill training was bought with research points; its log entries go with it.
  world.log = world.log.filter((event) => (event.kind as string) !== 'trained');
  world.company.officeLevel = Math.max(
    world.company.officeLevel,
    officeLevelFor(world.agents.length, world.stats.tasksDone),
  );
}

/**
 * v7 -> v8: hire = an agent profile (decision 16). The job market is gone, with its weekly
 * "new candidates" entries in the event log; every agent gets a profile that uses the office's
 * model and effort until the person sets its own.
 */
function migrateV7ToV8(world: World): void {
  delete (world as Legacy).candidates;
  world.log = world.log.filter((event) => (event.kind as string) !== 'candidates_refreshed');
  for (const agent of world.agents) {
    agent.profile ??= { model: null, effort: null, notes: '' };
    // A line left over from buying skills, which version 7 removed.
    if (agent.say?.key === 'say.trained') agent.say = null;
  }
}

function migrateV8ToV9(world: World): void {
  for (const agent of world.agents) agent.knowledge ??= [];
}

function migrateV9ToV10(world: World): void {
  // The web tools were always on before the office could switch them.
  world.settings.agents.tools ??= { webSearch: true, webFetch: true };
}

function migrateV10ToV11(world: World): void {
  // What the needs-you list showed before version 11 keeps showing, with no known start time.
  for (const task of world.tasks) {
    const waits = task.blocked || (task.status === 'done' && task.prUrl !== null);
    task.waiting ??= waits ? { since: null, agentId: null } : null;
  }
}

function migrateV11ToV12(world: World): void {
  // Track records start counting with version 12; what came before was levels and mood.
  for (const agent of world.agents) agent.record ??= emptyRecord();
}

function migrateV12ToV13(world: World): void {
  // Plans wait for the owner from version 13; a task planned before was approved by default.
  for (const task of world.tasks) {
    task.plan ??= null;
    task.planFeedback ??= null;
  }
  world.settings.agents.autoApprovePlans ??= false;
}

function migrateV13ToV14(world: World): void {
  // Checks and the owner's review start with version 14: earlier work shipped without either.
  for (const task of world.tasks) {
    task.check ??= null;
    task.ownerReview ??= null;
  }
  world.settings.agents.checkCommand ??= null;
  world.settings.agents.autoAccept ??= false;
  world.settings.checkDetected ??= null;
}

function migrateV14ToV15(world: World): void {
  // Agents ask the owner from version 15.
  for (const task of world.tasks) task.question ??= null;
}

function migrateV15ToV16(world: World): void {
  // The office's assistant from version 16; the founder took its place in version 19.
  const w = world as unknown as Record<string, unknown>;
  w.assistant ??= { messages: [], busy: false };
  (world.settings as unknown as Record<string, unknown>).assistantName ??= null;
  (world.stats as unknown as Record<string, unknown>).assistant ??= emptyUsage();
}

function migrateV16ToV17(world: World): void {
  // Where the API key comes from, from version 17; the server says on its next start.
  world.settings.apiKeySource ??= null;
}

function migrateV17ToV18(world: World): void {
  // A pause keeps Claude's own words from version 18; an older one has none.
  if (world.agentPause) world.agentPause.detail ??= null;
}

/** A line of the assistant's conversation (versions 16 to 18), as the save wrote it. */
interface LegacyAssistantMessage {
  from: string;
  line: { key: string; params?: Record<string, string | number> } | null;
  [key: string]: unknown;
}

/** The assistant's spend in its budget lines (`params.assistant`) is the founder's now. */
function legacyParams(line: NonNullable<LegacyAssistantMessage['line']>): {
  params?: Record<string, string | number>;
} {
  if (!line.params || !('assistant' in line.params)) return {};
  const { assistant, ...rest } = line.params;
  return { params: { ...rest, founder: assistant! } };
}

function migrateV18ToV19(world: World): void {
  // The founder (milestone 26) takes over from the assistant: its name, its conversation (the
  // assistant's lines become the founder's, their template keys too) and its spending line.
  const w = world as unknown as Record<string, unknown>;
  const settings = world.settings as unknown as Record<string, unknown>;
  const stats = world.stats as unknown as Record<string, unknown>;
  const old = (w.assistant ?? {}) as { messages?: LegacyAssistantMessage[]; busy?: boolean };
  const messages = (old.messages ?? []).map((m) => ({
    ...m,
    from: m.from === 'assistant' ? 'founder' : m.from,
    line: m.line
      ? { ...m.line, key: m.line.key.replace(/^assistant\./, 'founder.'), ...legacyParams(m.line) }
      : m.line,
  }));
  const name = settings.assistantName;
  world.founder ??= {
    name: typeof name === 'string' && name.trim() ? name : null,
    persona: { ...DEFAULT_FOUNDER_PERSONA },
    look: startingOutfit(world.seed),
    conversation: {
      messages: messages as unknown as World['founder']['conversation']['messages'],
      busy: false,
    },
  };
  world.stats.founder ??= (stats.assistant as Usage | undefined) ?? emptyUsage();
  delete w.assistant;
  delete settings.assistantName;
  delete stats.assistant;
}

function migrateV19ToV20(world: World): void {
  // «Create yourself» (milestone 27): the founder has a look from the wardrobe. An old save's
  // founder is dressed at random, as a new office's is, and says so once, offering to dress up.
  const founder = world.founder;
  if (!isOutfit(founder.look)) founder.look = startingOutfit(world.seed);
  const messages = founder.conversation.messages;
  // A migration runs the same way every time, so the line takes the newest line's moment, or
  // none (0: the window shows no time for it) when the conversation is empty.
  messages.push({
    id: world.nextId++,
    at: messages.at(-1)?.at ?? 0,
    from: 'founder',
    text: null,
    line: { key: 'founder.dress_up' },
    via: 'announce',
    taskId: null,
  });
  if (messages.length > MAX_FOUNDER_MESSAGES) messages.splice(0, messages.length - MAX_FOUNDER_MESSAGES);
}

function migrateV20ToV21(world: World): void {
  // «Nothing is lost» (decision 53): a task's last run, its kept session, the attempts spent on
  // it and the commit its work builds on live on the task now, so a restart knows them. An old
  // save knew none of it: every task starts with a clean slate, as the server used to assume.
  for (const task of world.tasks) {
    task.run ??= null;
    task.session ??= null;
    task.attempts ??= emptyAttempts();
    task.submitted ??= null;
    task.base ??= null;
  }
}

function migrateV21ToV22(world: World): void {
  // A review dispute (decision 55): QA sent the work back twice and still objects, the owner
  // settles it. An old save has none waiting.
  for (const task of world.tasks) task.dispute ??= null;
}

/** Every migration step, oldest first; `from` of each step is the `to` of the previous one. */
export const WORLD_MIGRATIONS: WorldMigration[] = [
  { from: 1, to: 2, migrate: migrateV1ToV2 },
  { from: 2, to: 3, migrate: migrateV2ToV3 },
  { from: 3, to: 4, migrate: migrateV3ToV4 },
  { from: 4, to: 5, migrate: migrateV4ToV5 },
  { from: 5, to: 6, migrate: migrateV5ToV6 },
  { from: 6, to: 7, migrate: migrateV6ToV7 },
  { from: 7, to: 8, migrate: migrateV7ToV8 },
  { from: 8, to: 9, migrate: migrateV8ToV9 },
  { from: 9, to: 10, migrate: migrateV9ToV10 },
  { from: 10, to: 11, migrate: migrateV10ToV11 },
  { from: 11, to: 12, migrate: migrateV11ToV12 },
  { from: 12, to: 13, migrate: migrateV12ToV13 },
  { from: 13, to: 14, migrate: migrateV13ToV14 },
  { from: 14, to: 15, migrate: migrateV14ToV15 },
  { from: 15, to: 16, migrate: migrateV15ToV16 },
  { from: 16, to: 17, migrate: migrateV16ToV17 },
  { from: 17, to: 18, migrate: migrateV17ToV18 },
  { from: 18, to: 19, migrate: migrateV18ToV19 },
  { from: 19, to: 20, migrate: migrateV19ToV20 },
  { from: 20, to: 21, migrate: migrateV20ToV21 },
  { from: 21, to: 22, migrate: migrateV21ToV22 },
];

/**
 * Brings a saved world up to `WORLD_VERSION`, in place. A world already at the current
 * version is returned untouched; a newer one (or one with no migration path) throws
 * `WorldVersionError`, so the caller can keep the save instead of overwriting it.
 */
export function migrateWorld(world: World): World {
  if (world.version > WORLD_VERSION) throw new WorldVersionError(world.version);
  for (const step of WORLD_MIGRATIONS) {
    if (world.version !== step.from) continue;
    step.migrate(world);
    world.version = step.to;
  }
  if (world.version !== WORLD_VERSION)
    throw new WorldVersionError(world.version, `No migration path from saved world version ${world.version}`);
  return world;
}

/**
 * Whether a parsed save has the core of a world. Migrations fill in fields added by later
 * versions, not this core: a save missing any of it would crash the first render.
 */
export function isWorldLike(value: unknown): value is World {
  if (!value || typeof value !== 'object') return false;
  const world = value as Record<string, unknown>;
  const clock = world.clock as { minutes?: unknown } | undefined;
  const company = world.company as { name?: unknown } | undefined;
  const project = world.project as { id?: unknown } | undefined;
  return (
    typeof world.version === 'number' &&
    Array.isArray(world.agents) &&
    Array.isArray(world.tasks) &&
    typeof clock?.minutes === 'number' &&
    typeof company?.name === 'string' &&
    typeof project?.id === 'string' &&
    // The earliest saves have no settings at all; `migrateV1ToV2` fills them in, so only a
    // version-1 save may lack them.
    ((world.settings === undefined && world.version === 1) ||
      (typeof world.settings === 'object' && world.settings !== null))
  );
}
