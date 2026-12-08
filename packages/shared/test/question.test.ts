import { describe, expect, it } from 'vitest';
import {
  agentStatus,
  answerPrompt,
  answerQuestion,
  askOwner,
  attentionItems,
  awaitsAnswer,
  createTask,
  createWorld,
  emptyResult,
  migrateWorld,
  readSave,
} from '../src';
import type { World } from '../src';

function realWorld(): World {
  return createWorld({
    seed: 7,
    settings: { mode: 'real', repoPath: '/tmp/repo', repoName: 'repo', runner: 'fake' },
  });
}

function code(run: () => unknown): string | undefined {
  try {
    run();
  } catch (err) {
    return (err as { code?: string }).code;
  }
  return undefined;
}

describe('the agent asks', () => {
  it('holds the agent by the task and puts the question first on the needs-you list', () => {
    const world = realWorld();
    const task = createTask(world, { title: 'Theme' });
    const sub = createTask(world, { title: 'Switch', role: 'developer', parentId: task.id });
    const dev = world.agents.find((a) => a.role === 'developer')!;
    askOwner(
      world,
      sub,
      dev,
      ' Dark or light? ',
      ['Dark', ' ', 'Light', 'Both', 'None', 'Other'],
      5_000,
      emptyResult(),
    );
    expect(sub.question).toEqual({
      text: 'Dark or light?',
      options: ['Dark', 'Light', 'Both', 'None'],
      agentId: dev.id,
      since: 5_000,
      answer: null,
    });
    expect(awaitsAnswer(sub)).toBe(true);
    expect(dev).toMatchObject({ taskId: sub.id, activity: 'waiting' });
    expect(agentStatus(world, dev, 65_000)).toEqual([
      { key: 'status.waiting', params: { minutes: 1 }, tone: 'bad' },
    ]);
    // A stuck subtask of the same task does not hide the question.
    sub.blocked = true;
    expect(attentionItems(world)).toEqual([
      {
        id: `question:${task.id}`,
        kind: 'question',
        urgency: 'answer',
        taskId: task.id,
        agentId: dev.id,
        since: 5_000,
        reason: { key: 'attention.question', params: { question: 'Dark or light?' } },
        until: { key: 'attention.until.question' },
      },
    ]);
    expect(world.log.at(-1)).toMatchObject({ kind: 'question_asked', taskId: sub.id });
  });

  it('takes the answer by the subtask or its top-level task, and frees the agent to go on', () => {
    const world = realWorld();
    const task = createTask(world, { title: 'Theme' });
    const sub = createTask(world, { title: 'Switch', role: 'developer', parentId: task.id });
    const dev = world.agents.find((a) => a.role === 'developer')!;
    expect(code(() => answerQuestion(world, task.id, 'Dark', emptyResult()))).toBe('no_question');
    askOwner(world, sub, dev, 'Dark or light?', [], 5_000, emptyResult());
    expect(code(() => answerQuestion(world, task.id, '   ', emptyResult()))).toBe('empty_answer');
    expect(answerQuestion(world, task.id, 'Dark', emptyResult())).toBe(sub);
    expect(sub.question?.answer).toBe('Dark');
    expect(sub.waiting).toBeNull();
    expect(awaitsAnswer(sub)).toBe(false);
    expect(dev).toMatchObject({ taskId: null, activity: 'idle' });
    expect(attentionItems(world)).toEqual([]);
    expect(answerPrompt(sub)).toContain('The owner answered: Dark');
    expect(code(() => answerQuestion(world, sub.id, 'Light', emptyResult()))).toBe('no_question');
  });

  it('migrates version-14 saves and refuses a malformed question', () => {
    const world = realWorld();
    const task = createTask(world, { title: 'Theme' });
    const old = JSON.parse(JSON.stringify(world)) as World;
    old.version = 14;
    for (const t of old.tasks) delete (t as unknown as Record<string, unknown>).question;
    expect(migrateWorld(old).tasks.every((t) => t.question === null)).toBe(true);
    task.question = { text: 'Q', options: [], agentId: null, since: 1, answer: null };
    expect(readSave(JSON.parse(JSON.stringify(world))).tasks.at(-1)!.question?.text).toBe('Q');
    const bad = JSON.parse(JSON.stringify(world)) as World;
    (bad.tasks.at(-1)!.question as unknown as Record<string, unknown>).options = 'Dark';
    expect(code(() => readSave(bad))).toBe('save_invalid');
  });
});
