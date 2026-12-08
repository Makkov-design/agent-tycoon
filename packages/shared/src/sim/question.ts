/**
 * The agent asks (milestone 15): on a repository an agent that cannot go on without the owner
 * asks through its `ask_owner` tool instead of guessing. Its run ends there and the task waits,
 * on the needs-you list as a `question` item, for as long as the question is unanswered; the
 * agent shows the activity `waiting`. The owner's answer sends it back to work with the answer.
 */
import { MAX_ANSWER_TEXT, MAX_QUESTION_OPTIONS, MAX_QUESTION_TEXT } from '../types';
import type { Agent, Task, World } from '../types';
import { CommandError } from './commands';
import type { StepResult } from './step';
import { pushEvent } from './world';

/**
 * `agent` asked `text` (with suggested answers) while working on `task`, at wall-clock `now`.
 * The caller has already put the task back where it is picked up from (the orchestrator does);
 * the agent stays by it, waiting, until the answer comes.
 */
export function askOwner(
  world: World,
  task: Task,
  agent: Agent | null,
  text: string,
  options: readonly string[],
  now: number,
  res: StepResult,
): void {
  const question = text.trim().slice(0, MAX_QUESTION_TEXT) || '?';
  task.question = {
    text: question,
    options: options
      .map((o) => o.trim().slice(0, 200))
      .filter(Boolean)
      .slice(0, MAX_QUESTION_OPTIONS),
    agentId: agent?.id ?? null,
    since: now,
    answer: null,
  };
  task.waiting = { since: now, agentId: agent?.id ?? null };
  if (agent && world.agents.includes(agent)) {
    agent.taskId = task.id;
    agent.activity = 'waiting';
    agent.say = { key: 'agent.raw', params: { text: question.slice(0, 60) } };
  }
  pushEvent(
    world,
    {
      kind: 'question_asked',
      ...(agent ? { agentId: agent.id } : {}),
      taskId: task.id,
      key: 'ev.question_asked',
      params: { task: task.title, question: question.slice(0, 140) },
    },
    res.events,
  );
}

/** Whether a task waits for the answer to its agent's question. */
export function awaitsAnswer(task: Task): boolean {
  return task.question !== null && task.question.answer === null;
}

/**
 * The owner answers: `taskId` is the task whose agent asked, or the top-level task it belongs
 * to. The agent who asked is free again and picks the task up with the answer. Refusal:
 * `no_question` (no question waits there).
 */
export function answerQuestion(world: World, taskId: string, answer: string, res: StepResult): Task {
  const own = world.tasks.find((t) => t.id === taskId);
  const task =
    own && awaitsAnswer(own) ? own : world.tasks.find((t) => t.parentId === taskId && awaitsAnswer(t));
  if (!task?.question || task.status === 'done')
    throw new CommandError('no_question', 'No question waits for an answer here');
  const text = answer.trim().slice(0, MAX_ANSWER_TEXT);
  if (!text) throw new CommandError('empty_answer', 'Write an answer');
  task.question.answer = text;
  task.waiting = null;
  const agent = world.agents.find((a) => a.id === task.question!.agentId);
  if (agent && agent.taskId === task.id && agent.activity === 'waiting') {
    agent.taskId = null;
    agent.activity = 'idle';
    agent.say = null;
  }
  pushEvent(
    world,
    {
      kind: 'question_answered',
      ...(agent ? { agentId: agent.id } : {}),
      taskId: task.id,
      key: 'ev.question_answered',
      params: { task: task.title },
    },
    res.events,
  );
  return task;
}

/** What an agent is told when it goes on: its question and the owner's answer. */
export function answerPrompt(task: Task): string {
  const q = task.question;
  if (!q || q.answer === null) return '';
  return `You asked the owner: ${q.text}\nThe owner answered: ${q.answer}\nGo on with the task using this answer.`;
}
