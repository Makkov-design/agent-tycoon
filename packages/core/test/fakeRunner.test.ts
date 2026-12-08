import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeAgentRunner } from '../src';
import type { AgentEvent, AgentJob } from '../src';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function job(kind: AgentJob['kind'], title: string, description = ''): Promise<AgentJob> {
  const cwd = await mkdtemp(join(tmpdir(), 'agent-tycoon-fake-'));
  cleanups.push(() => rm(cwd, { recursive: true, force: true }));
  return {
    id: 'j1',
    taskId: 't1',
    kind,
    role: 'developer',
    cwd,
    systemPrompt: '',
    prompt: `# ${title}\n${description}\n\nImplement this in the current worktree.`,
    maxTurns: 5,
  };
}

describe('the scripted runner', () => {
  it('answers in the language the task is written in', async () => {
    const runner = new FakeAgentRunner({ stepMs: 0 });
    const signal = new AbortController().signal;
    const ru = await runner.run(await job('implement', 'Добавить выход'), () => {}, signal);
    const en = await runner.run(await job('implement', 'Add logout'), () => {}, signal);
    expect(ru.summary).toMatch(/^Добавил/);
    expect(en.summary).toMatch(/^Added/);
    // A title in code says nothing about the language; the description does.
    const code = await runner.run(await job('implement', 'handleLogin()', 'Починить вход'), () => {}, signal);
    expect(code.summary).toMatch(/^Добавил/);
    const plan = await runner.run(await job('plan', 'Add logout'), () => {}, signal);
    expect((plan.structured as { subtasks: { title: string }[] }).subtasks.map((s) => s.title)).toEqual([
      'Design: Add logout',
      'Implement: Add logout',
    ]);
  });

  it('says nothing more once its job is stopped', async () => {
    const runner = new FakeAgentRunner({ stepMs: 20 });
    const abort = new AbortController();
    const events: AgentEvent[] = [];
    const run = runner.run(await job('implement', 'Add logout'), (e) => events.push(e), abort.signal);
    await new Promise((r) => setTimeout(r, 5));
    abort.abort();
    const seen = events.length;
    const result = await run;
    expect(result).toMatchObject({ ok: false, error: 'cancelled' });
    expect(events).toHaveLength(seen);
  });
});
