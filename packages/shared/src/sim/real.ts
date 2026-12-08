/**
 * Transitions for tasks executed by real agents.
 *
 * The simulation keeps the bodies alive (coffee, thinking, walking about) but never
 * moves a real task forward on its own; the server's orchestrator calls these
 * helpers as the agents actually plan, code and review.
 */
import { BALANCE } from '../balance';
import { MAX_DISPUTE_NOTES, MAX_REVIEW_ROUNDS, MAX_REWORK_NOTES } from '../types';
import type { Agent, AgentLogKind, Role, Task, World } from '../types';
import { pushAgentLog, pushEvent } from './world';
import { bestSkilled, candidatesFor, completeTask } from './step';
import type { StepResult } from './step';

/** API spending in USD, tracked in the stats. */
export function spend(world: World, costUsd: number): void {
  // NaN or Infinity would poison the total forever (they serialise to null in the save).
  if (!isValidCost(costUsd)) return;
  world.stats.costUsd += costUsd;
}

function isValidCost(costUsd: number): boolean {
  return Number.isFinite(costUsd) && costUsd > 0;
}

export function emptyResult(): StepResult {
  return { events: [], effects: [] };
}

/**
 * Finds an idle agent for a role, borrowing a related role when nobody with the right one
 * exists, and anyone when neither is on the team (the same rule as the demo's assignment):
 * otherwise a task whose role was fired would wait for good, with nothing said.
 */
export function pickIdleAgent(world: World, role: Role): Agent | undefined {
  return bestSkilled(candidatesFor(world, role), role);
}

export function assignRealTask(world: World, task: Task, agent: Agent, res: StepResult): void {
  task.status = 'in_progress';
  task.assigneeId = agent.id;
  agent.taskId = task.id;
  agent.activity = 'working';
  agent.say = { key: 'say.start' };
  const pm = world.agents.find((a) => a.role === 'pm');
  if (pm && pm !== agent && pm.activity === 'idle')
    pm.say = { key: 'say.pm.assign', params: { name: agent.name } };
  pushEvent(
    world,
    { kind: 'task_assigned', agentId: agent.id, taskId: task.id, key: 'ev.task_assigned' },
    res.events,
  );
}

export function startRealReview(world: World, task: Task, reviewer: Agent, res: StepResult): void {
  task.status = 'review';
  task.reviewerId = reviewer.id;
  reviewer.taskId = task.id;
  reviewer.activity = 'reviewing';
  reviewer.say = { key: 'say.qa.start' };
  pushEvent(
    world,
    { kind: 'review_started', agentId: reviewer.id, taskId: task.id, key: 'ev.review_started' },
    res.events,
  );
}

/** Releases an agent from a task without changing the task. */
export function freeAgent(agent: Agent, say?: string): void {
  agent.taskId = null;
  agent.activity = 'idle';
  agent.say = say ? { key: say } : null;
}

/**
 * Something visible the agent did: moves the progress bar and shows it in the bubble. Real work
 * earns no design / tech points (decision 22): what it changed is in `task.files` and its checks.
 */
export function noteRealProgress(task: Task, agent: Agent, text: string): void {
  task.progress = Math.min(task.effort * 0.95, task.progress + task.effort / 24);
  agent.say = { key: 'agent.raw', params: { text } };
}

export function logReal(
  world: World,
  task: Task,
  agent: Agent | null,
  kind: AgentLogKind,
  text: string,
): void {
  pushAgentLog(world, { taskId: task.id, agentId: agent?.id ?? null, kind, text: text.slice(0, 500) });
}

/**
 * The implementing agent finished and the task waits for QA. A repository's office keeps no
 * XP, levels or mood (decision 22): the agent's `record` counts what happens to the work.
 */
export function submitRealTask(
  world: World,
  task: Task,
  agent: Agent,
  summary: string,
  costUsd: number,
  res: StepResult,
): void {
  task.progress = task.effort;
  task.summary = summary;
  if (isValidCost(costUsd)) task.costUsd += costUsd;
  spend(world, costUsd);
  agent.tasksDone += 1;
  freeAgent(agent, 'say.done');
  task.status = 'review';
  task.reviewProgress = 0;
  task.reviewerId = null;
  pushEvent(
    world,
    { kind: 'task_submitted', agentId: agent.id, taskId: task.id, key: 'ev.task_submitted' },
    res.events,
  );
}

export interface RealVerdict {
  approve: boolean;
  bugs: number;
  notes: string;
  costUsd: number;
}

/**
 * QA's verdict on a subtask. A rejection sends the work back to its author, up to
 * `MAX_REVIEW_ROUNDS` times; after that QA still objecting opens a dispute for the owner to
 * settle (decision 55, `settleDispute`) instead of the work being accepted in silence. `now` is
 * the wall clock, for since when the dispute waits.
 */
export function finishRealReview(
  world: World,
  task: Task,
  reviewer: Agent,
  verdict: RealVerdict,
  res: StepResult,
  now: number = Date.now(),
): void {
  if (isValidCost(verdict.costUsd)) task.costUsd += verdict.costUsd;
  spend(world, verdict.costUsd);
  task.reviewProgress = task.effort;
  reviewer.tasksDone += 1;
  reviewer.record.reviews += 1;
  freeAgent(reviewer);
  const bugs = Math.max(0, Math.round(verdict.bugs));
  if (!verdict.approve && task.reworks < MAX_REVIEW_ROUNDS) {
    task.status = 'backlog';
    task.reworks += 1;
    task.progress = Math.round(task.effort * BALANCE.reworkProgressKept);
    task.reviewerId = null;
    task.reviewNotes = verdict.notes || null;
    world.stats.reworks += 1;
    world.stats.bugsCaught += bugs;
    reviewer.say = { key: 'say.qa.found', params: { bugs: Math.max(1, bugs) } };
    const author = world.agents.find((a) => a.id === task.assigneeId);
    if (author) {
      author.record.reworks += 1;
      const note = verdict.notes.trim();
      if (note)
        author.record.reworkNotes = [note.slice(0, 200), ...author.record.reworkNotes].slice(
          0,
          MAX_REWORK_NOTES,
        );
    }
    pushEvent(
      world,
      {
        kind: 'task_rework',
        agentId: reviewer.id,
        taskId: task.id,
        key: 'ev.task_rework',
        params: { bugs: Math.max(1, bugs) },
      },
      res.events,
    );
    return;
  }
  if (!verdict.approve) {
    // Out of rounds and QA still objects: the owner decides (decision 55). The subtask stays in
    // review, without a reviewer, until they do; QA's objections are on it meanwhile.
    reviewer.say = { key: 'say.qa.found', params: { bugs: Math.max(1, bugs) } };
    world.stats.bugsCaught += bugs;
    task.reviewerId = null;
    // QA said nothing new this round: its last objections stand.
    const notes = (verdict.notes.trim() || task.reviewNotes || '').slice(0, MAX_DISPUTE_NOTES);
    task.reviewNotes = notes || null;
    task.dispute = {
      notes,
      bugs,
      reviewerId: reviewer.id,
      since: now,
      rounds: task.reworks,
    };
    task.waiting = { since: now, agentId: reviewer.id };
    pushEvent(
      world,
      {
        kind: 'dispute_opened',
        agentId: reviewer.id,
        taskId: task.id,
        key: 'ev.dispute_opened',
        params: { task: task.title, bugs: Math.max(1, bugs) },
      },
      res.events,
    );
    return;
  }
  reviewer.say = { key: 'say.qa.approved' };
  task.reviewNotes = null;
  completeRealTask(world, task, res);
}

/** Completes a task that needs no review (a planned parent, or when the team has no QA). */
export function completeRealTask(world: World, task: Task, res: StepResult): void {
  // The author's record counts the work once, when it is accepted (a planned parent has none).
  const author = world.agents.find((a) => a.id === task.assigneeId);
  if (author && task.status !== 'done') {
    author.record.accepted += 1;
    if (task.reworks === 0) author.record.firstTime += 1;
  }
  task.progress = task.effort;
  completeTask(world, task, res);
}

/** The agent crashed or gave up: the task returns to the backlog with a note. */
export function failRealTask(
  world: World,
  task: Task,
  agent: Agent | null,
  error: string,
  res: StepResult,
): void {
  if (agent) freeAgent(agent);
  task.status = 'backlog';
  task.assigneeId = null;
  task.reviewerId = null;
  pushEvent(
    world,
    {
      kind: 'agent_error',
      ...(agent ? { agentId: agent.id } : {}),
      taskId: task.id,
      key: 'ev.agent_error',
      params: { error: error.slice(0, 120) },
    },
    res.events,
  );
}
