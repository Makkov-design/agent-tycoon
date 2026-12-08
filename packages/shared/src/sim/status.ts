import type { Agent, Task, World } from '../types';

/**
 * How bad a status line is: `warn` slows the work down, `bad` stops it until the owner acts (or
 * looks as if it has stopped: a run gone silent for `ASLEEP_AFTER_MS`).
 */
export type StatusTone = 'warn' | 'bad';

/**
 * A run gone quiet (decision 57, after Paperclip's heartbeats): no tool call and no line of text
 * for `QUIET_AFTER_MS` is `quiet` (the agent is thinking hard, or a long command runs), for
 * `ASLEEP_AFTER_MS` it is `asleep` (a tool that hangs, a connection lost). A signal only: the
 * office does not stop a run for it.
 */
export type Silence = 'quiet' | 'asleep';
export const QUIET_AFTER_MS = 3 * 60_000;
export const ASLEEP_AFTER_MS = 10 * 60_000;

/** The agent's running run and how long it has been silent, or null when it runs nothing now. */
export function runSilence(world: World, agent: Agent, now: number): { task: Task; ms: number } | null {
  for (const task of world.tasks) {
    const run = task.run;
    if (run?.status === 'running' && run.agentId === agent.id)
      return { task, ms: Math.max(0, now - run.lastEventAt) };
  }
  return null;
}

/** What a silence of `ms` says, or null while it is still ordinary. */
export function silenceKind(ms: number): Silence | null {
  return ms >= ASLEEP_AFTER_MS ? 'asleep' : ms >= QUIET_AFTER_MS ? 'quiet' : null;
}

/**
 * One reason in an agent's status (decision 22), shown under the agent instead of mood: an
 * i18n key under `status.` with its params.
 */
export interface StatusLine {
  key: string;
  params?: Record<string, string | number>;
  tone: StatusTone;
}

const TONE_ORDER: StatusTone[] = ['bad', 'warn'];

/**
 * What is wrong with an agent's work right now, the worst first; empty when nothing is. Real
 * mode only (the demo shows mood): `status.waiting` (it waits for the owner's answer),
 * `status.stuck` (its last attempt failed and the task waits for a retry), `status.rework`
 * (it is redoing work QA sent back; `n` is the round). `minutes` is how long it has waited,
 * when known. `status.check_red` (the repository's check failed on its last attempt and it is
 * fixing that; `task` is the subtask's title). `status.quiet` {task, minutes} (warn) and
 * `status.asleep` {task, minutes} (bad): its run has been silent for `minutes` (decision 57).
 */
export function agentStatus(world: World, agent: Agent, now: number): StatusLine[] {
  if (world.settings.mode !== 'real') return [];
  const lines: StatusLine[] = [];
  const minutes = (since: number | null | undefined): Record<string, number> =>
    since == null ? {} : { minutes: Math.max(0, Math.floor((now - since) / 60_000)) };
  const current = agent.taskId ? world.tasks.find((t) => t.id === agent.taskId) : undefined;
  if (agent.activity === 'waiting')
    lines.push({ key: 'status.waiting', params: minutes(current?.waiting?.since), tone: 'bad' });
  for (const task of world.tasks) {
    if (!task.blocked || task.waiting?.agentId !== agent.id) continue;
    lines.push({
      key: 'status.stuck',
      params: { task: task.title, ...minutes(task.waiting.since) },
      tone: 'bad',
    });
  }
  for (const task of world.tasks) {
    if (task.assigneeId !== agent.id || task.status === 'done' || task.blocked) continue;
    if (task.check?.state === 'failed')
      lines.push({ key: 'status.check_red', params: { task: task.title }, tone: 'warn' });
  }
  if (current && current.assigneeId === agent.id && current.reworks > 0)
    lines.push({ key: 'status.rework', params: { n: current.reworks }, tone: 'warn' });
  const silent = runSilence(world, agent, now);
  const silence = silent && silenceKind(silent.ms);
  if (silent && silence)
    lines.push({
      key: `status.${silence}`,
      params: { task: silent.task.title, minutes: Math.floor(silent.ms / 60_000) },
      tone: silence === 'asleep' ? 'bad' : 'warn',
    });
  return lines.sort((a, b) => TONE_ORDER.indexOf(a.tone) - TONE_ORDER.indexOf(b.tone));
}
