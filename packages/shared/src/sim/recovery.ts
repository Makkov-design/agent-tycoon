/**
 * «Nothing is lost» (decision 53): a task carries its last run, its kept session and the
 * attempts spent on it (`Task.run`, `Task.session`, `Task.attempts`), so after a restart the
 * office settles what was running before the agents start again, instead of assuming nothing
 * was. The owner's retry gives a task a fresh set of attempts.
 */
import { MAX_LOST_RUNS } from '../types';
import type { GameEvent, Task, World } from '../types';
import { emptyAttempts, pushAgentLog, pushEvent } from './world';

/** What the agents' log says of a run the app's stop lost; the UI translates it (`agentLog.runLost*`). */
export const RUN_LOST_RESUME =
  'run lost: the app stopped while the agent worked; it goes on in the same conversation';
export const RUN_LOST_FRESH = 'run lost: the app stopped while the agent worked; the next run starts afresh';

export interface LostRun {
  task: Task;
  /** Whether the next run picks the agent's conversation up where it stopped. */
  resumed: boolean;
}

/**
 * Settles what a saved world was doing when the server stopped, before the next agents start.
 *
 * A run still `running` in the save never reported back: the app stopped, or crashed, under it.
 * It ends as `lost`, the task spends one of its `MAX_LOST_RUNS` (a run that takes the app down
 * every time must not run forever: after the last one the task waits for the retry button), its
 * session stays when its agent is still on the team (the next run picks the conversation up
 * where it stopped, half-done edits and all) and the feed says so. Then every job's task goes
 * back where it is picked up from: subtasks and unplanned tasks to the backlog, a review without
 * its reviewer; the agents stand free, except one who still waits for the owner's answer.
 */
export function recoverRuns(world: World, now: number, out?: GameEvent[]): LostRun[] {
  const lost: LostRun[] = [];
  if (world.settings.mode !== 'real') return lost;
  for (const task of world.tasks) {
    const run = task.run;
    if (!run || run.status !== 'running') continue;
    run.status = 'lost';
    run.endedAt = now;
    run.reason = 'the app stopped while the agent worked';
    if (task.status === 'done' || task.source !== 'user') continue;
    task.attempts.lost += 1;
    const agent = world.agents.find((a) => a.id === run.agentId);
    const resumed = task.session !== null && task.session.agentId === run.agentId && agent !== undefined;
    if (!resumed) task.session = null;
    pushAgentLog(world, {
      taskId: task.id,
      agentId: run.agentId,
      kind: 'error',
      text: resumed ? RUN_LOST_RESUME : RUN_LOST_FRESH,
    });
    pushEvent(
      world,
      {
        kind: 'run_lost',
        agentId: run.agentId,
        taskId: task.id,
        key: resumed ? 'ev.run_lost' : 'ev.run_lost_fresh',
        params: { task: task.title },
      },
      out,
    );
    if (task.attempts.lost >= MAX_LOST_RUNS) {
      task.blocked = true;
      task.waiting = { since: now, agentId: run.agentId };
      pushAgentLog(world, {
        taskId: task.id,
        agentId: null,
        kind: 'error',
        text: `gave up after ${MAX_LOST_RUNS} lost runs`,
      });
    }
    lost.push({ task, resumed });
  }
  resetJobs(world);
  return lost;
}

/** Whether a task waits for the retry button because the app's stop lost its runs, not because the agents failed. */
export function lostOut(task: Task): boolean {
  return task.blocked && task.attempts.lost >= MAX_LOST_RUNS;
}

/**
 * Jobs that were running when the server stopped start over: their tasks go back where the
 * orchestrator picks them up from, and their agents are free. A task whose session was kept is
 * picked up by the same agent, who goes on in it (the orchestrator prefers the session's agent).
 */
function resetJobs(world: World): void {
  for (const task of world.tasks) {
    if (task.source !== 'user') continue;
    const planned = world.tasks.some((t) => t.parentId === task.id);
    // An unplanned parent is only ever picked up from the backlog, even if the sim left it in review.
    const unplannedParent = task.parentId === null && !planned && task.status === 'review';
    if ((task.status === 'in_progress' && (task.parentId !== null || !planned)) || unplannedParent) {
      task.status = 'backlog';
      task.assigneeId = null;
      // A reviewer still attached would keep its agent "reviewing" and block every later review.
      task.reviewerId = null;
      if (unplannedParent) task.progress = 0;
    }
    if (task.status === 'review') task.reviewerId = null;
  }
  for (const agent of world.agents) {
    const task = world.tasks.find((t) => t.id === agent.taskId);
    // A PM or QA who asked the owner still waits for the answer, though the task no longer names them.
    const asked = task?.question?.agentId === agent.id && task.question.answer === null;
    if (!task || (task.assigneeId !== agent.id && task.reviewerId !== agent.id && !asked)) {
      agent.taskId = null;
      if (['working', 'reviewing', 'thinking', 'waiting'].includes(agent.activity)) agent.activity = 'idle';
    }
  }
}

/**
 * The owner presses retry on a task the agents gave up on (or the app's stop lost): it and its
 * subtasks get a fresh set of attempts and wait for no one. Null when there is no such task.
 */
export function retryTask(world: World, taskId: string): Task | null {
  const task = world.tasks.find((t) => t.id === taskId);
  if (!task) return null;
  for (const t of world.tasks) {
    if (t.id !== taskId && t.parentId !== taskId) continue;
    t.attempts = emptyAttempts();
    t.blocked = false;
    t.waiting = null;
  }
  return task;
}
