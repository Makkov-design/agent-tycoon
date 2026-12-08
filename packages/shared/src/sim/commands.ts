import { BALANCE, ROLE_KIND } from '../balance';
import { Rng } from '../rng';
import { AGENT_TOOLS, EFFORTS, ROLES, SPEEDS } from '../types';
import type {
  Agent,
  AgentProfile,
  AgentTool,
  Effort,
  KnowledgeNote,
  Role,
  Speed,
  Task,
  World,
} from '../types';
import { isReleased } from './step';
import type { StepResult } from './step';
import { addTask, freeName, growOffice, makeAgent, pushEvent, startRepoProject } from './world';

// Hints match at the start of a word (so "latest" is not a test and "build" is not UI);
// short tokens like "ui" or "qa" must be whole words.
const ROLE_HINTS: [Role, RegExp][] = [
  ['qa', /(?<!\p{L})(тест|test|qa(?!\p{L})|баг|bug|провер)/iu],
  ['designer', /(?<!\p{L})(дизайн|design|ui(?!\p{L})|ux(?!\p{L})|макет|mockup|иконк|icon|цвет|color|стил)/iu],
  ['architect', /(?<!\p{L})(архитект|architect|схем|schema|api contract|структур)/iu],
  ['pm', /(?<!\p{L})(план|plan|roadmap|оцен|estimate|приоритет|priorit|требован|requirement)/iu],
];

/** The PM's first triage step: guess which role should own a task from its text. */
export function guessRole(text: string): Role {
  for (const [role, re] of ROLE_HINTS) if (re.test(text)) return role;
  return 'developer';
}

export interface NewTaskInput {
  title: string;
  description?: string;
  role?: Role;
  effort?: number;
  parentId?: string | null;
}

export function createTask(world: World, input: NewTaskInput): Task {
  const title = input.title.trim().slice(0, 140);
  if (!title) throw new CommandError('empty_title', 'Task title is required');
  const role =
    input.role && ROLES.includes(input.role) ? input.role : guessRole(`${title} ${input.description ?? ''}`);
  if (world.project.phase === 'release') {
    // A repository project released by an earlier version stays shipped: new work starts the
    // next one. Otherwise (a demo project about to ship, or the repository's own project with
    // everything done) the project is re-opened.
    if (world.settings.mode === 'real' && isReleased(world)) startRepoProject(world);
    else world.project.phase = 'development';
  }
  const task = addTask(world, {
    title,
    description: (input.description ?? '').slice(0, 4000),
    kind: ROLE_KIND[role],
    role,
    effort: Math.max(20, Math.min(600, Math.round(input.effort ?? 120))),
    source: 'user',
    parentId: input.parentId ?? null,
  });
  pushEvent(world, { kind: 'task_created', taskId: task.id, key: 'ev.task_created' });
  return task;
}

/**
 * What cancelling `taskId` really removes: the task, or the task it was split out of when
 * nothing else of that one would be left (a parent with no subtasks would wait for good).
 */
export function cancelRoot(world: World, taskId: string): string {
  let id = taskId;
  for (;;) {
    const task = world.tasks.find((t) => t.id === id);
    const parent = task?.parentId ? world.tasks.find((t) => t.id === task.parentId) : undefined;
    if (!parent || parent.status === 'done') return id;
    if (world.tasks.some((t) => t.parentId === parent.id && t.id !== id)) return id;
    id = parent.id;
  }
}

/**
 * Removes a task that has not finished, with everything split out of it, and its parent when
 * nothing else of that is left (`cancelRoot`); a running agent job is stopped by the server.
 */
export function cancelTask(world: World, taskId: string): Task | null {
  const task = world.tasks.find((t) => t.id === cancelRoot(world, taskId));
  if (!task || task.status === 'done') return null;
  // The task and every task split out of it, at any depth.
  const ids = new Set([task.id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const t of world.tasks) {
      if (t.parentId !== null && ids.has(t.parentId) && !ids.has(t.id)) {
        ids.add(t.id);
        grew = true;
      }
    }
  }
  for (const agent of world.agents) {
    if (agent.taskId === null || !ids.has(agent.taskId)) continue;
    agent.taskId = null;
    // Someone on a break or in a meeting finishes it; only the work itself stops.
    if (
      agent.activity === 'working' ||
      agent.activity === 'reviewing' ||
      agent.activity === 'thinking' ||
      agent.activity === 'waiting'
    ) {
      agent.activity = 'idle';
      agent.say = null;
    }
  }
  // What the cancelled work earned leaves the project with it.
  const points = world.project.points;
  for (const t of world.tasks) {
    if (!ids.has(t.id) || t.projectId !== world.project.id) continue;
    for (const key of ['design', 'tech', 'bugs'] as const)
      points[key] = Math.max(0, points[key] - t.points[key]);
  }
  world.tasks = world.tasks.filter((t) => !ids.has(t.id));
  pushEvent(world, { kind: 'task_cancelled', key: 'ev.task_cancelled', params: { task: task.title } });
  return task;
}

/**
 * The owner has seen a finished task's pull request: it leaves the needs-you list. Stuck work
 * leaves it only by a retry, so anything else is left as it is.
 */
export function dismissAttention(world: World, taskId: string): void {
  const task = world.tasks.find((t) => t.id === taskId);
  if (task?.status === 'done') task.waiting = null;
}

export function setPaused(world: World, paused: boolean): void {
  world.clock.paused = paused;
}

/**
 * Sets the demo's speed and unpauses it. A repository's agents work in real time, so there a
 * speed change is refused: it would also lift a pause the person set and restart paid work.
 */
export function setSpeed(world: World, speed: Speed): void {
  if (world.settings.mode === 'real') throw new CommandError('real_time', 'Real agents work in real time');
  if (!SPEEDS.includes(speed)) throw new CommandError('bad_speed', `Unsupported speed ${speed}`);
  world.clock.speed = speed;
  world.clock.paused = false;
}

/** Renames the company; the name is trimmed and kept to a sane length. */
export function renameCompany(world: World, name: string): string {
  const clean = name.replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!clean) throw new CommandError('empty_name');
  world.company.name = clean;
  return clean;
}

export class CommandError extends Error {
  constructor(
    readonly code: string,
    message = code,
  ) {
    super(message);
  }
}

function firstFreeDesk(world: World): number {
  const used = new Set(world.agents.map((a) => a.deskIndex));
  let i = 0;
  while (used.has(i)) i++;
  return i;
}

export interface HireInput {
  role: Role;
  /** Left out or blank: a free name from the list. */
  name?: string;
  /** Null or left out: the office's model and effort (`settings.agents`). */
  model?: string | null;
  effort?: Effort | null;
  notes?: string;
}

/**
 * Hires an agent with the profile the person chose (decision 16: hire = an agent profile).
 * Free; the office grows to seat them. Only `BALANCE.maxAgents` caps the team.
 */
export function hire(world: World, input: HireInput, res?: StepResult): Agent {
  if (!ROLES.includes(input.role)) throw new CommandError('no_role');
  if (world.agents.length >= BALANCE.maxAgents) throw new CommandError('team_full');
  const rng = new Rng(world.rngState);
  const name = input.name?.trim().slice(0, 40) || freeName(world, rng);
  const agent = makeAgent(world, rng, name, input.role);
  world.rngState = rng.state;
  agent.deskIndex = firstFreeDesk(world);
  agent.mood = 75;
  agent.say = { key: 'say.hired' };
  agent.profile = profileOf(input);
  world.agents.push(agent);
  world.stats.hired += 1;
  pushEvent(world, { kind: 'hired', agentId: agent.id, key: 'ev.hired' }, res?.events);
  res?.effects.push({ kind: 'hire', agentId: agent.id });
  growOffice(world, res);
  return agent;
}

export interface ProfileInput {
  model?: string | null;
  effort?: Effort | null;
  notes?: string;
}

export interface TrainInput {
  title: string;
  text: string;
}

/**
 * Teaches an agent something (decision 16: train = knowledge): a note the agent reads before
 * every real run. Free; skills still grow only with experience.
 */
export function train(world: World, agentId: string, input: TrainInput, res?: StepResult): KnowledgeNote {
  const agent = world.agents.find((a) => a.id === agentId);
  if (!agent) throw new CommandError('no_agent');
  const title = input.title.trim().replace(/\s+/g, ' ').slice(0, BALANCE.maxKnowledgeTitle);
  const text = input.text.trim().slice(0, BALANCE.maxKnowledgeText);
  if (!title) throw new CommandError('empty_title');
  if (!text) throw new CommandError('empty_text');
  if (agent.knowledge.length >= BALANCE.maxKnowledgeNotes) throw new CommandError('knowledge_full');
  const note: KnowledgeNote = { id: `k${world.nextId++}`, title, text };
  agent.knowledge.push(note);
  pushEvent(
    world,
    { kind: 'knowledge_added', agentId: agent.id, key: 'ev.knowledge_added', params: { title } },
    res?.events,
  );
  return note;
}

/** Removes one of an agent's knowledge notes. */
export function forget(world: World, agentId: string, noteId: string): void {
  const agent = world.agents.find((a) => a.id === agentId);
  if (!agent) throw new CommandError('no_agent');
  const before = agent.knowledge.length;
  agent.knowledge = agent.knowledge.filter((n) => n.id !== noteId);
  if (agent.knowledge.length === before) throw new CommandError('no_note');
}

/**
 * Lets the agents use a tool or takes it away (decision 16: research = tools and integrations).
 * Runs already going keep the tools they started with; the next ones get the new set.
 */
export function research(world: World, tool: AgentTool, enabled: boolean): void {
  if (!AGENT_TOOLS.includes(tool)) throw new CommandError('no_tool');
  // A new object: settings may share their defaults with other worlds.
  world.settings.agents.tools = { ...world.settings.agents.tools, [tool]: enabled };
}

/** Changes how an agent works; a field left out keeps its value, null returns to the office's setting. */
export function setProfile(world: World, agentId: string, input: ProfileInput): Agent {
  const agent = world.agents.find((a) => a.id === agentId);
  if (!agent) throw new CommandError('no_agent');
  agent.profile = profileOf(input, agent.profile);
  return agent;
}

function profileOf(
  input: ProfileInput,
  base: AgentProfile = { model: null, effort: null, notes: '' },
): AgentProfile {
  const model = input.model === undefined ? base.model : input.model?.trim().slice(0, 100) || null;
  const effort = input.effort === undefined ? base.effort : input.effort;
  if (effort !== null && !EFFORTS.includes(effort)) throw new CommandError('bad_effort');
  const notes = input.notes === undefined ? base.notes : input.notes.trim().slice(0, BALANCE.maxProfileNotes);
  return { model, effort, notes };
}

/** Lets an agent go. Their current task returns to the backlog. */
export function fire(world: World, agentId: string, res?: StepResult): Agent {
  const agent = world.agents.find((a) => a.id === agentId);
  if (!agent) throw new CommandError('no_agent');
  if (world.agents.length <= 1) throw new CommandError('last_agent');
  for (const task of world.tasks) {
    if (task.assigneeId === agent.id && task.status === 'in_progress') {
      task.status = 'backlog';
      task.assigneeId = null;
    }
    if (task.reviewerId === agent.id) task.reviewerId = null;
  }
  world.agents = world.agents.filter((a) => a.id !== agent.id);
  // The demo's colleagues are sorry to see them go; real agents have no feelings (decision 22).
  if (world.settings.mode !== 'real')
    for (const other of world.agents) other.mood = Math.max(0, other.mood - 3);
  pushEvent(world, { kind: 'fired', key: 'ev.fired', params: { name: agent.name } }, res?.events);
  return agent;
}
