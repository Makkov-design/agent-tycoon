/**
 * Plan approval (milestone 13, «Green light»): on a repository the PM's plan waits for the
 * owner before any subtask exists or any work is paid for. The owner approves it (as it is,
 * or with steps edited, removed or reordered) or sends it back with a reason, and the PM plans
 * again with that reason. `autoApprovePlans` starts every plan at once instead.
 */
import { MAX_PLAN_STEPS, PLAN_STEP_EFFORT, ROLES } from '../types';
import type { Agent, PlanStep, Role, Task, World } from '../types';
import { CommandError, createTask } from './commands';
import type { StepResult } from './step';
import { pushEvent } from './world';

/** A step as the PM or the owner gives it; the estimate is the office's own. */
export interface PlanStepInput {
  title: string;
  description?: string;
  role: Role;
  effort?: number;
}

/** The longest reason the owner can give for sending a plan back. */
export const MAX_PLAN_FEEDBACK = 2000;

const DEFAULT_STEP_EFFORT = 120;

/**
 * What a step of `role` and `effort` may cost, from the finished real subtasks this office
 * still keeps: their cost per work unit for the role, or for every role when the role has none
 * yet. Null with no history. An estimate in USD at API prices, never a promise.
 */
export function estimateStepUsd(world: World, role: Role, effort: number): number | null {
  const done = world.tasks.filter((t) => t.parentId !== null && t.status === 'done' && t.costUsd > 0);
  const own = done.filter((t) => t.role === role);
  const sample = own.length > 0 ? own : done;
  const work = sample.reduce((sum, t) => sum + t.effort, 0);
  if (work <= 0) return null;
  const cost = sample.reduce((sum, t) => sum + t.costUsd, 0);
  return Math.round((cost / work) * effort * 100) / 100;
}

/** Steps brought within the plan's rules; throws `plan_invalid` when nothing usable is left. */
export function cleanPlanSteps(world: World, input: readonly PlanStepInput[]): PlanStep[] {
  const steps: PlanStep[] = [];
  for (const raw of input.slice(0, MAX_PLAN_STEPS)) {
    const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 140) : '';
    if (!title) continue;
    const role: Role = ROLES.includes(raw.role) && raw.role !== 'pm' ? raw.role : 'developer';
    const effort =
      typeof raw.effort === 'number' && Number.isFinite(raw.effort)
        ? Math.max(PLAN_STEP_EFFORT.min, Math.min(PLAN_STEP_EFFORT.max, Math.round(raw.effort)))
        : DEFAULT_STEP_EFFORT;
    const description = typeof raw.description === 'string' ? raw.description.slice(0, 4000) : '';
    steps.push({ title, description, role, effort, estimateUsd: estimateStepUsd(world, role, effort) });
  }
  if (steps.length === 0) throw new CommandError('plan_invalid', 'A plan needs at least one step');
  return steps;
}

/**
 * The PM's plan for a top-level task. It waits for the owner (`task.plan`, on the needs-you
 * list as a `plan` item), or starts at once when `autoApprovePlans` is on. Returns whether the
 * subtasks were created.
 */
export function proposePlan(
  world: World,
  task: Task,
  pm: Agent | null,
  input: readonly PlanStepInput[],
  summary: string | null,
  now: number,
  res: StepResult,
): boolean {
  const steps = cleanPlanSteps(world, input);
  task.status = 'backlog';
  task.assigneeId = null;
  task.progress = 0;
  if (world.settings.agents.autoApprovePlans) {
    startPlan(world, task, steps, summary, pm, res);
    return true;
  }
  task.plan = { steps, summary: summary || null, agentId: pm?.id ?? null };
  task.waiting = { since: now, agentId: pm?.id ?? null };
  pushEvent(
    world,
    {
      kind: 'plan_proposed',
      ...(pm ? { agentId: pm.id } : {}),
      taskId: task.id,
      key: 'ev.plan_proposed',
      params: { task: task.title, count: steps.length },
    },
    res.events,
  );
  return false;
}

/**
 * The owner approves a waiting plan: its steps (or `edited`, in the order given) become the
 * task's subtasks and the work starts. Refusals: `no_plan` (no plan waits on that task),
 * `plan_invalid` (the edited plan has no step left).
 */
export function approvePlan(
  world: World,
  taskId: string,
  edited: readonly PlanStepInput[] | undefined,
  res: StepResult,
): Task {
  const task = waitingPlan(world, taskId);
  const plan = task.plan!;
  const steps = edited ? cleanPlanSteps(world, edited) : plan.steps;
  const pm = world.agents.find((a) => a.id === plan.agentId) ?? null;
  startPlan(world, task, steps, plan.summary, pm, res);
  return task;
}

/**
 * The owner sends a waiting plan back: it is dropped, and the PM plans the task again with the
 * reason (`task.planFeedback`). Refusal: `no_plan`.
 */
export function rejectPlan(world: World, taskId: string, reason: string, res: StepResult): Task {
  const task = waitingPlan(world, taskId);
  const pm = task.plan!.agentId;
  task.plan = null;
  task.waiting = null;
  task.planFeedback = reason.trim().slice(0, MAX_PLAN_FEEDBACK) || null;
  // Planning again with the owner's reason is a fresh start, even after the PM's failed tries.
  task.attempts.failed = 0;
  pushEvent(
    world,
    {
      kind: 'plan_rejected',
      ...(pm ? { agentId: pm } : {}),
      taskId: task.id,
      key: 'ev.plan_rejected',
      params: { task: task.title },
    },
    res.events,
  );
  return task;
}

function waitingPlan(world: World, taskId: string): Task {
  const task = world.tasks.find((t) => t.id === taskId);
  if (!task?.plan || task.status === 'done')
    throw new CommandError('no_plan', 'No plan waits for approval on this task');
  return task;
}

function startPlan(
  world: World,
  task: Task,
  steps: readonly PlanStep[],
  summary: string | null,
  pm: Agent | null,
  res: StepResult,
): void {
  for (const step of steps) {
    createTask(world, {
      title: step.title,
      description: step.description,
      role: step.role,
      effort: step.effort,
      parentId: task.id,
    });
    const created = world.log.at(-1);
    if (created) res.events.push(created);
  }
  task.summary = summary || null;
  task.status = 'in_progress';
  task.assigneeId = null;
  task.progress = 0;
  task.plan = null;
  task.waiting = null;
  task.planFeedback = null;
  pushEvent(
    world,
    {
      kind: 'task_planned',
      ...(pm ? { agentId: pm.id } : {}),
      taskId: task.id,
      key: 'ev.task_planned',
      params: { task: task.title, count: steps.length },
    },
    res.events,
  );
}
