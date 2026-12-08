import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { ClientMessage, usageToday } from '@agent-tycoon/shared';
import { FakeAgentRunner, FakeAssistant, git } from '@agent-tycoon/core';
import type { AgentResult, AgentRunner, AssistantReply, AssistantRequest } from '@agent-tycoon/core';
import { GameHub } from '../src/hub';
import { Store } from '../src/store';

const exec = promisify(execFile);
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function tempRepo(): Promise<{ repo: string; dataDir: string }> {
  const root = await mkdtemp(join(tmpdir(), 'agent-tycoon-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const repo = join(root, 'repo');
  await exec('git', ['init', '-q', '-b', 'main', repo]);
  await writeFile(join(repo, 'README.md'), '# Demo\n');
  await git(repo, 'add', '-A');
  await git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
  return { repo, dataDir: join(root, 'data') };
}

async function until(hub: GameHub, pred: () => boolean, ms = 10_000): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > ms) throw new Error('timed out');
    hub.tick(Date.now());
    await new Promise((r) => setTimeout(r, 2));
  }
}

const said = (hub: GameHub) =>
  hub.world.founder.conversation.messages
    .filter((m) => m.from === 'founder')
    .map((m) => m.line?.key ?? m.text);

describe('the founder', () => {
  it('answers quick commands in the demo, and nothing else', () => {
    const hub = new GameHub({ seed: 1 });
    cleanups.push(() => hub.shutdown());
    expect(hub.handle({ type: 'founder_say', text: 'Пауза' })).toBeNull();
    expect(hub.world.clock.paused).toBe(true);
    expect(hub.handle({ type: 'founder_say', text: 'why is it so slow?' })).toBeNull();
    expect(hub.world.founder.conversation.messages.map((m) => [m.from, m.text ?? m.line?.key])).toEqual([
      ['owner', 'Пауза'],
      ['founder', 'founder.paused'],
      ['owner', 'why is it so slow?'],
      ['founder', 'founder.only_quick'],
    ]);
    expect(hub.handle({ type: 'set_founder', name: '  Вега ' })).toBeNull();
    expect(hub.world.founder.name).toBe('Вега');
    expect(
      hub.handle({ type: 'set_founder', name: '', persona: { manner: 'bold', remind: false } }),
    ).toBeNull();
    expect(hub.world.founder.name).toBeNull();
    expect(hub.world.founder.persona).toMatchObject({ manner: 'bold', remind: false, reportAll: false });
    // The look (milestone 27) is a whole outfit from the wardrobe, or the command is refused.
    const look = { ...hub.world.founder.look, top: { style: 'suit', color: '#2f3542' } } as const;
    expect(hub.handle({ type: 'set_founder', look })).toBeNull();
    expect(hub.world.founder.look).toEqual(look);
    expect(ClientMessage.safeParse({ type: 'set_founder', look: { ...look, shoes: 'skates' } }).success).toBe(
      false,
    );
  });

  it('announces what waits, takes quick commands and asks its model for the rest', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const fake = new FakeAssistant({
      act: (r: AssistantRequest) => (r.text.includes('budget') ? [{ type: 'set_budget', dailyUsd: 7 }] : []),
      say: (_r, did) => `Done: ${did.join(', ') || 'nothing'}`,
      costUsd: 0.01,
    });
    const hub = new GameHub({
      store,
      seed: 3,
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner: new FakeAgentRunner({ stepMs: 0 }) },
      // The model answers only once the test lets it, to see it is asked one thing at a time.
      founderFactory: () => ({
        reply: async (request) => {
          await gate;
          return fake.reply(request);
        },
      }),
    });
    cleanups.push(
      () => store.close(),
      () => hub.shutdown(),
    );

    // A dollar budget is the model's to set only with an API key (decision 40).
    hub.world.settings.agents.auth = 'apiKey';
    hub.handle({ type: 'founder_say', text: 'Новая задача: Тёмная тема' });
    const task = hub.world.tasks.find((t) => t.title === 'Тёмная тема')!;
    expect(task).toBeDefined();
    // The plan waits for approval: the founder says so on its own, once.
    await until(hub, () => task.plan !== null);
    hub.tick(Date.now());
    expect(said(hub)).toEqual(['founder.created', 'announce.plan']);
    hub.handle({ type: 'founder_say', text: 'одобряю' });
    expect(task.plan).toBeNull();
    expect(said(hub).at(-1)).toBe('founder.approved');

    // Anything else goes to the model; a second question waits for the first answer.
    hub.handle({ type: 'founder_say', text: 'set the budget to 7 please' });
    expect(hub.world.founder.conversation.busy).toBe(true);
    hub.handle({ type: 'founder_say', text: 'and another thing' });
    expect(said(hub).at(-1)).toBe('founder.busy');
    // Quick commands still work meanwhile.
    hub.handle({ type: 'founder_say', text: 'pause' });
    expect(hub.world.clock.paused).toBe(true);
    release();
    await until(hub, () => !hub.world.founder.conversation.busy);
    expect(said(hub).at(-1)).toBe('Done: set_budget');
    expect(hub.world.budget.dailyUsd).toBe(7);
    // Its cost is on its own line, and in the day's spend the budget counts.
    expect(hub.world.stats.founder).toMatchObject({ costUsd: 0.01, runs: 1, inputTokens: 100 });
    expect(usageToday(hub.world, Date.now()).costUsd).toBeGreaterThanOrEqual(0.01);
    expect(fake.requests[0]!.context).toContain(`${task.id} "Тёмная тема"`);
    expect(fake.requests[0]!.history.map((t) => t.text)).toContain('Новая задача: Тёмная тема');
    // The model is told who it is: the name and the persona the owner gave the founder.
    expect(fake.requests[0]!).toMatchObject({ name: null, persona: { manner: 'friendly', brain: 'haiku' } });
  });

  it('reminds of what has waited a quarter of an hour, once, and reports everything when asked', async () => {
    const { repo, dataDir } = await tempRepo();
    const hub = new GameHub({
      seed: 3,
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner: new FakeAgentRunner({ stepMs: 0 }) },
    });
    cleanups.push(() => hub.shutdown());
    hub.handle({ type: 'set_founder', persona: { reportAll: true } });
    hub.handle({ type: 'founder_say', text: 'Новая задача: Тёмная тема' });
    const task = hub.world.tasks.find((t) => t.title === 'Тёмная тема')!;
    await until(hub, () => task.plan !== null);
    const start = Date.now();
    hub.tick(start);
    expect(said(hub)).toEqual(['founder.created', 'announce.plan']);
    // Fourteen minutes later nothing new; at fifteen the founder reminds, and only once.
    hub.tick(start + 14 * 60_000);
    expect(said(hub)).toHaveLength(2);
    hub.tick(start + 16 * 60_000);
    hub.tick(start + 17 * 60_000);
    expect(said(hub).at(-1)).toBe('founder.remind');
    expect(said(hub)).toHaveLength(3);
    expect(hub.world.founder.conversation.messages.at(-1)).toMatchObject({
      via: 'announce',
      taskId: task.id,
      line: { params: { kind: 'plan', task: 'Тёмная тема', minutes: 16 } },
    });
    // Reminders can be turned off; the report of finished work comes from the persona too.
    // The clock keeps going forward from the jump above: the ticks never go back in time.
    let clock = start + 17 * 60_000;
    const untilLater = async (pred: () => boolean) => {
      const began = Date.now();
      while (!pred()) {
        if (Date.now() - began > 20_000) throw new Error('timed out');
        hub.tick((clock += 50));
        await new Promise((r) => setTimeout(r, 2));
      }
    };
    hub.handle({ type: 'set_founder', persona: { remind: false } });
    hub.handle({ type: 'approve_plan', taskId: task.id });
    await untilLater(() => task.ownerReview === 'waiting');
    hub.handle({ type: 'accept_work', taskId: task.id });
    await untilLater(() => task.status === 'done');
    hub.tick((clock += 50));
    const reports = said(hub).filter(
      (k) => k === 'founder_report.task_done' || k === 'founder_report.task_done_pr',
    );
    expect(reports).toHaveLength(1);
    expect(said(hub).filter((k) => k === 'founder.remind')).toHaveLength(1);
  }, 30_000);

  it('sets no dollar budget through its model on the subscription', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    const fake = new FakeAssistant({
      act: () => [{ type: 'set_budget', dailyUsd: 7 }],
      say: (_r, did) => `Done: ${did.join(', ') || 'nothing'}`,
    });
    const hub = new GameHub({
      store,
      seed: 3,
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner: new FakeAgentRunner({ stepMs: 0 }) },
      founderFactory: () => fake,
    });
    cleanups.push(
      () => store.close(),
      () => hub.shutdown(),
    );
    expect(hub.world.settings.agents.auth).toBe('subscription');
    hub.handle({ type: 'founder_say', text: 'set the budget to 7 please' });
    await until(hub, () => !hub.world.founder.conversation.busy);
    expect(said(hub).at(-1)).toBe('Done: nothing');
    expect(hub.world.budget.dailyUsd).toBeNull();
  });

  it('says what it did when its model found no words, and logs why an answer failed', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    const errors: unknown[] = [];
    const replies: AssistantReply[] = [
      { ok: false, text: '', costUsd: 0, turns: 2, did: [], error: 'empty answer' },
      { ok: false, text: '', costUsd: 0, turns: 1, did: [], error: 'refusal: cyber' },
      // A failure that changed nothing is asked once more.
      {
        ok: false,
        text: '',
        costUsd: 0,
        turns: 1,
        did: [],
        error: 'error result: API Error: 529 overloaded',
      },
      {
        ok: false,
        text: '',
        costUsd: 0,
        turns: 1,
        did: [],
        error: 'error result: API Error: 529 overloaded',
      },
    ];
    const hub = new GameHub({
      store,
      seed: 3,
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner: new FakeAgentRunner({ stepMs: 0 }) },
      onError: (error) => errors.push(error),
      founderFactory: () => ({
        reply: (request) => {
          const reply = replies.shift()!;
          // The first one gives the agents a task, as asked, then has nothing to say.
          if (reply.error === 'empty answer') {
            expect(request.run({ type: 'create_task', title: 'Three commands' })).toBeNull();
            reply.did.push('create_task');
          }
          return Promise.resolve(reply);
        },
      }),
    });
    cleanups.push(
      () => store.close(),
      () => hub.shutdown(),
    );
    for (const text of ['give the agents a task', 'run curl on my config', 'and now?']) {
      hub.handle({ type: 'founder_say', text });
      await until(hub, () => !hub.world.founder.conversation.busy);
    }
    expect(hub.world.tasks.some((t) => t.title === 'Three commands')).toBe(true);
    expect(said(hub).slice(-3)).toEqual(['founder.did_silent', 'founder.declined', 'founder.failed_detail']);
    // The owner sees what went wrong, in words and as the error itself.
    expect(hub.world.founder.conversation.messages.at(-1)!.line!.params).toEqual({
      why: 'service',
      detail: 'API Error: 529 overloaded',
    });
    expect(replies).toEqual([]);
    expect(errors.map(String)).toEqual([
      'Error: founder answer failed: empty answer; did: create_task',
      'Error: founder answer failed: refusal: cyber; did: nothing',
      'Error: founder answer failed: error result: API Error: 529 overloaded; asking again',
      'Error: founder answer failed: error result: API Error: 529 overloaded; did: nothing',
    ]);
  });

  it('asks its model again when an answer failed and changed nothing, and remembers its own lines', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    const requests: AssistantRequest[] = [];
    const replies: AssistantReply[] = [
      { ok: false, text: '', costUsd: 0.002, turns: 2, did: [], error: 'empty answer' },
      { ok: true, text: 'Одобрил план.', costUsd: 0.003, turns: 3, did: [] },
    ];
    const hub = new GameHub({
      store,
      seed: 3,
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner: new FakeAgentRunner({ stepMs: 0 }) },
      onError: () => {},
      founderFactory: () => ({
        reply: (request) => {
          requests.push(request);
          return Promise.resolve(replies.shift()!);
        },
      }),
    });
    cleanups.push(
      () => store.close(),
      () => hub.shutdown(),
    );
    hub.handle({ type: 'founder_say', text: 'статус' });
    hub.handle({ type: 'founder_say', text: 'да' });
    await until(hub, () => !hub.world.founder.conversation.busy);
    expect(said(hub).at(-1)).toBe('Одобрил план.');
    expect(requests).toHaveLength(2);
    // A template line reaches the model as its key and parameters, not as nothing.
    expect(requests[1]!.history.map((t) => t.text)).toEqual([
      'статус',
      expect.stringMatching(/^\[founder\.status/),
    ]);
    expect(hub.world.stats.founder).toMatchObject({ costUsd: 0.005, turns: 5, runs: 1 });

    // Not past the daily budget: a first try that used it up is not asked again.
    hub.world.settings.agents.auth = 'apiKey';
    hub.world.budget.dailyUsd = 0.008;
    replies.push(
      { ok: false, text: '', costUsd: 0.01, turns: 1, did: [], error: 'empty answer' },
      { ok: true, text: 'never asked', costUsd: 0.01, turns: 1, did: [] },
    );
    hub.handle({ type: 'founder_say', text: 'что с планом?' });
    await until(hub, () => !hub.world.founder.conversation.busy);
    expect(requests).toHaveLength(3);
    expect(said(hub).at(-1)).toBe('founder.failed_why');
  });

  it('drops an answer written for another repository, even when agents would not stop', async () => {
    const { repo, dataDir } = await tempRepo();
    let started = false;
    // An agent run that ignores the stop, so the office goes on with a copy of its world.
    const stuck: AgentRunner = {
      kind: 'fake',
      run: () => {
        started = true;
        return new Promise<AgentResult>(() => {});
      },
    };
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const fake = new FakeAssistant({
      act: () => [{ type: 'create_task', title: 'Meant for the old repository' }],
      say: () => 'All quiet',
      costUsd: 0.02,
    });
    const hub = new GameHub({
      seed: 4,
      stopTimeoutMs: 50,
      onError: () => {},
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner: stuck },
      founderFactory: () => ({
        reply: async (request) => {
          await gate;
          return fake.reply(request);
        },
      }),
    });
    // Not a shutdown: that would wait for the stuck agents.
    cleanups.push(() => hub.stop());
    hub.world.settings.agents.autoApprovePlans = true;
    hub.handle({ type: 'create_task', title: 'Never ends' });
    await until(hub, () => started);
    hub.handle({ type: 'founder_say', text: 'add a task please' });
    expect(hub.world.founder.conversation.busy).toBe(true);
    const before = hub.world;
    const { repo: other } = await tempRepo();
    // The answer comes while the office still waits for the agents to stop.
    const configured = hub.configure({ type: 'configure', repoPath: other });
    release();
    expect(await configured).toBeNull();
    expect(hub.world).not.toBe(before);
    // The office is free to ask again at once.
    expect(hub.world.founder.conversation.busy).toBe(false);
    await until(hub, () => fake.requests.length === 1);
    await new Promise((r) => setTimeout(r, 10));
    expect(said(hub)).not.toContain('All quiet');
    expect(hub.world.tasks.some((t) => t.title === 'Meant for the old repository')).toBe(false);
    // What it spent still counts.
    expect(hub.world.stats.founder).toMatchObject({ runs: 1, costUsd: 0.02 });
  });

  it('books what a stopped answer cost before the last save', async () => {
    const { repo, dataDir } = await tempRepo();
    const store = new Store(':memory:');
    cleanups.push(() => store.close());
    const hub = new GameHub({
      store,
      seed: 6,
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner: new FakeAgentRunner({ stepMs: 0 }) },
      // A model that takes a moment to wind down after the stop, and was paid for meanwhile.
      founderFactory: () => ({
        reply: (_request, signal) =>
          new Promise((done) =>
            signal?.addEventListener('abort', () =>
              setTimeout(
                () => done({ ok: false, text: '', costUsd: 0.03, turns: 2, did: [], error: 'cancelled' }),
                20,
              ),
            ),
          ),
      }),
    });
    hub.handle({ type: 'founder_say', text: 'tell me everything' });
    expect(hub.world.founder.conversation.busy).toBe(true);
    await hub.shutdown();
    expect(store.loadWorld()!.stats.founder).toMatchObject({ costUsd: 0.03, runs: 1 });
  });

  it('pauses the agents and itself when its model meets the account limit', async () => {
    const { repo, dataDir } = await tempRepo();
    let asked = 0;
    const hub = new GameHub({
      seed: 5,
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner: new FakeAgentRunner({ stepMs: 0 }) },
      founderFactory: () => ({
        reply: async () => {
          asked += 1;
          return {
            ok: false,
            text: '',
            costUsd: 0,
            turns: 1,
            did: [],
            error: 'limit',
            limit: { kind: 'five_hour', resetsAt: Date.now() + 3_600_000 },
          };
        },
      }),
    });
    cleanups.push(() => hub.shutdown());
    hub.handle({ type: 'founder_say', text: 'how are things in detail?' });
    await until(hub, () => !hub.world.founder.conversation.busy);
    expect(said(hub).at(-1)).toBe('founder.limit');
    expect(hub.world.agentPause).toMatchObject({ kind: 'five_hour', exact: true });
    hub.handle({ type: 'founder_say', text: 'and now?' });
    expect(said(hub).at(-1)).toBe('founder.limit');
    expect(asked).toBe(1);
  });

  it('does not ask its model once the daily budget is spent', async () => {
    const { repo, dataDir } = await tempRepo();
    const fake = new FakeAssistant();
    const hub = new GameHub({
      seed: 3,
      settings: { mode: 'real', repoPath: repo, repoName: 'repo', runner: 'fake' },
      agents: { repoPath: repo, dataDir, runner: new FakeAgentRunner({ stepMs: 0 }) },
      founderFactory: () => fake,
    });
    cleanups.push(() => hub.shutdown());
    hub.world.budget.dailyUsd = 0.5;
    hub.world.settings.agents.auth = 'apiKey';
    hub.world.stats.daily.push({
      day: new Date().toISOString().slice(0, 10),
      usage: { ...hub.world.stats.usage, costUsd: 1 },
    });
    hub.handle({ type: 'founder_say', text: 'how are things going in detail?' });
    expect(said(hub)).toEqual(['founder.no_budget']);
    expect(fake.requests).toHaveLength(0);
  });
});
