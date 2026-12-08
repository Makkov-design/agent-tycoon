import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_SETTINGS } from '@agent-tycoon/shared';
import type { AgentEvent, AgentJob } from '../src/types';

/** What the mocked SDK streams next, and the options it was called with. */
let script: unknown[] = [];
let calls: { options: Record<string, unknown> }[] = [];
let hookResults: unknown[] = [];

interface MockTool {
  name: string;
  handler: (args: unknown) => Promise<unknown>;
}

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: ({ options }: { options: Record<string, unknown> }) => {
    calls.push({ options });
    const abort = options.abortController as AbortController;
    const office = (options.mcpServers as { office: { tools: MockTool[] } }).office;
    return (async function* () {
      for (const message of script) {
        if (abort.signal.aborted) throw new Error('aborted');
        // `{ type: 'ask', ... }` stands for the agent calling the office's ask_owner tool.
        const m = message as { type: string; args?: unknown };
        if (m.type === 'ask') {
          await office.tools.find((t) => t.name === 'ask_owner')!.handler(m.args);
          await new Promise((r) => setTimeout(r, 5));
          continue;
        }
        // `{ type: 'tool', args }` stands for the agent calling a tool: the guard decides.
        if (m.type === 'tool') {
          const hooks = options.hooks as {
            PreToolUse: { hooks: ((input: unknown) => Promise<unknown>)[] }[];
          };
          hookResults.push(await hooks.PreToolUse[0]!.hooks[0]!(m.args));
          continue;
        }
        yield message;
      }
    })();
  },
  createSdkMcpServer: (options: { name: string; tools: MockTool[] }) => ({ type: 'sdk', ...options }),
  tool: (name: string, _description: string, _schema: unknown, handler: MockTool['handler']) => ({
    name,
    handler,
  }),
}));

const { SdkAgentRunner, tokenUsage } = await import('../src/sdkRunner');

const job: AgentJob = {
  id: 'j1',
  taskId: 't1',
  kind: 'implement',
  role: 'developer',
  cwd: process.cwd(),
  systemPrompt: '',
  prompt: 'do it',
  maxTurns: 5,
};

function run(runner = new SdkAgentRunner({ auth: 'subscription' }), j: AgentJob = job) {
  const events: AgentEvent[] = [];
  return runner
    .run(j, (e) => events.push(e), new AbortController().signal)
    .then((result) => ({ result, events }));
}

const init = { type: 'system', subtype: 'init', session_id: 'sess-1' };

afterEach(() => {
  script = [];
  calls = [];
});

describe('SDK runner and subscription limits', () => {
  it('stops the run when the agent asks the owner, keeping the session and its cost for the answer', async () => {
    hookResults = [];
    script = [
      init,
      { type: 'ask', args: { question: 'Dark or light by default?', options: ['Dark', 'Light'] } },
      // Whatever it tries after asking is refused; the run then ends with its cost reported.
      { type: 'tool', args: { tool_name: 'Bash', tool_input: { command: 'ls' } } },
      {
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'waiting for the owner',
        total_cost_usd: 1,
        num_turns: 9,
        usage: { input_tokens: 500, output_tokens: 50 },
      },
    ];
    const { result } = await run();
    expect(result).toMatchObject({
      ok: false,
      error: 'asked',
      sessionId: 'sess-1',
      costUsd: 1,
      turns: 9,
      usage: { inputTokens: 500, outputTokens: 50 },
      question: { text: 'Dark or light by default?', options: ['Dark', 'Light'] },
    });
    expect(hookResults).toEqual([
      {
        hookSpecificOutput: expect.objectContaining({ permissionDecision: 'deny' }),
      },
    ]);
    const options = calls[0]!.options;
    expect(options.allowedTools).toContain('mcp__office__ask_owner');
    expect(options.tools).not.toContain('mcp__office__ask_owner');
  });

  it('reports the tokens of the session next to its cost', async () => {
    script = [
      init,
      {
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'done',
        total_cost_usd: 0.42,
        num_turns: 3,
        usage: {
          input_tokens: 1500,
          output_tokens: 300,
          cache_read_input_tokens: 900,
          cache_creation_input_tokens: 0,
        },
      },
    ];
    const { result } = await run();
    expect(result).toMatchObject({
      ok: true,
      costUsd: 0.42,
      turns: 3,
      usage: { inputTokens: 1500, outputTokens: 300, cacheReadTokens: 900, cacheWriteTokens: 0 },
    });
    expect(tokenUsage(undefined)).toBeUndefined();
    expect(tokenUsage({ input_tokens: -5, output_tokens: 'x' })).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
  });

  it('stops at a rejected usage window and reports when it resets', async () => {
    script = [
      init,
      {
        type: 'rate_limit_event',
        session_id: 'sess-1',
        rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: 1791370800 },
      },
      {
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'should not get here',
        total_cost_usd: 1,
        num_turns: 9,
      },
    ];
    const { result, events } = await run();
    expect(result).toMatchObject({
      ok: false,
      error: 'limit: five_hour',
      limit: { kind: 'five_hour', resetsAt: 1791370800_000 },
      sessionId: 'sess-1',
    });
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'quota', quota: expect.objectContaining({ status: 'rejected' }) }),
    );
  });

  it('stops before paid extra usage', async () => {
    script = [
      init,
      {
        type: 'rate_limit_event',
        session_id: 'sess-1',
        rate_limit_info: { status: 'allowed', isUsingOverage: true, resetsAt: 1791370800 },
      },
    ];
    expect((await run()).result.limit).toEqual({ kind: 'overage', resetsAt: 1791370800_000 });
  });

  it('reads the limit message of a headless error result', async () => {
    script = [
      init,
      {
        type: 'result',
        subtype: 'success',
        is_error: true,
        result: "You've hit your weekly limit · resets Mon 12:00am",
        total_cost_usd: 0.4,
        num_turns: 3,
      },
    ];
    const { result } = await run();
    expect(result.limit?.kind).toBe('seven_day');
    expect(result.limit?.resetsAt).toBeGreaterThan(Date.now());
    expect(result.costUsd).toBe(0.4);
  });

  it('pauses on a missing login instead of failing the task', async () => {
    script = [
      init,
      {
        type: 'assistant',
        session_id: 'sess-1',
        error: 'authentication_failed',
        message: { content: [{ type: 'text', text: 'Not logged in · Please run /login' }] },
      },
    ];
    expect((await run()).result.limit).toEqual({
      kind: 'auth',
      resetsAt: null,
      detail: 'Not logged in · Please run /login',
    });
  });

  it('does not take ordinary work about rate limits for a limit', async () => {
    script = [
      init,
      {
        type: 'assistant',
        session_id: 'sess-1',
        message: {
          content: [
            { type: 'text', text: "Added a rate limit; you've hit your limit message is shown to users." },
          ],
        },
      },
      {
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'Done: rate limit added',
        total_cost_usd: 0.1,
        num_turns: 2,
      },
    ];
    const { result } = await run();
    expect(result.ok).toBe(true);
    expect(result.limit).toBeUndefined();
  });

  it('keeps the session, resumes it, and withholds the API key on the subscription', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test');
    try {
      script = [init];
      await run(new SdkAgentRunner({ auth: 'subscription' }), { ...job, resume: 'sess-0' });
      const options = calls[0]!.options;
      expect(options.persistSession).toBe(true);
      expect(options.resume).toBe('sess-0');
      expect((options.env as Record<string, string>).ANTHROPIC_API_KEY).toBeUndefined();

      const runner = new SdkAgentRunner({ auth: 'subscription' });
      runner.configure({
        auth: 'apiKey',
        model: 'm',
        effort: 'low',
        maxBudgetUsd: 1,
        maxParallel: 1,
        push: false,
        openPr: false,
        tools: { webSearch: true, webFetch: true },
        autoApprovePlans: false,
        checkCommand: null,
        autoAccept: false,
      });
      await run(runner);
      expect((calls[1]!.options.env as Record<string, string>).ANTHROPIC_API_KEY).toBe('sk-ant-test');
      expect(calls[1]!.options.resume).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('names the session as soon as the first message carries it, once', async () => {
    const ok = {
      type: 'result',
      subtype: 'success',
      is_error: false,
      result: 'done',
      total_cost_usd: 0.1,
      num_turns: 1,
      usage: { input_tokens: 10, output_tokens: 1 },
    };
    script = [init, { ...ok, session_id: 'sess-1' }];
    const fresh = await run();
    expect(fresh.events.filter((e) => e.type === 'session')).toEqual([{ type: 'session', id: 'sess-1' }]);
    expect(fresh.result.sessionId).toBe('sess-1');
    // A resumed session is known already; one the SDK renamed is named anew.
    script = [init, { ...ok, session_id: 'sess-1' }];
    const resumed = await run(new SdkAgentRunner({ auth: 'subscription' }), { ...job, resume: 'sess-1' });
    expect(resumed.events.filter((e) => e.type === 'session')).toEqual([]);
    script = [init, { ...ok, session_id: 'sess-1' }];
    const renamed = await run(new SdkAgentRunner({ auth: 'subscription' }), { ...job, resume: 'sess-0' });
    expect(renamed.events.filter((e) => e.type === 'session')).toEqual([{ type: 'session', id: 'sess-1' }]);
  });

  it('leaves out the web tools the office switched off, in every kind of run', async () => {
    const runner = new SdkAgentRunner({ auth: 'subscription' });
    script = [init];
    await run(runner);
    expect(calls[0]!.options.tools).toContain('WebSearch');
    runner.configure({
      ...DEFAULT_AGENT_SETTINGS,
      tools: { webSearch: false, webFetch: true },
    });
    await run(runner);
    await run(runner, { ...job, kind: 'plan' });
    for (const call of calls.slice(1)) {
      expect(call.options.tools).not.toContain('WebSearch');
      expect(call.options.allowedTools).not.toContain('WebSearch');
      expect(call.options.tools).toContain('WebFetch');
    }
    expect(calls[2]!.options.tools).toEqual(['Read', 'Glob', 'Grep', 'WebFetch']);
  });

  it("runs an agent with its own model and effort over the office's", async () => {
    const runner = new SdkAgentRunner({ auth: 'subscription', model: 'office-model', effort: 'high' });
    script = [init];
    await run(runner);
    expect(calls[0]!.options).toMatchObject({ model: 'office-model', effort: 'high' });
    await run(runner, { ...job, model: 'own-model', effort: 'low' });
    expect(calls[1]!.options).toMatchObject({ model: 'own-model', effort: 'low' });
  });

  it('confines every kind of run: guard hook, permissions, tools and environment', async () => {
    const secret = 'AT_TEST_SERVER_SECRET';
    process.env[secret] = 'x';
    process.env.GIT_SSH_COMMAND = 'evil';
    try {
      for (const kind of ['plan', 'implement', 'review'] as const) await run(undefined, { ...job, kind });
    } finally {
      delete process.env[secret];
      delete process.env.GIT_SSH_COMMAND;
    }
    const [plan, implement, review] = calls.map((c) => c.options);
    // Planning only reads, and asks before anything else; the others run unattended.
    expect(plan).toMatchObject({ permissionMode: 'default', allowDangerouslySkipPermissions: false });
    expect(plan!.tools).toEqual(['Read', 'Glob', 'Grep', 'WebFetch', 'WebSearch']);
    for (const options of [implement, review])
      expect(options).toMatchObject({
        permissionMode: 'bypassPermissions',
        allowDangerouslySkipPermissions: true,
      });
    for (const options of [plan, implement, review]) {
      // The file and command guard sees every tool call.
      const hooks = options!.hooks as { PreToolUse: { matcher?: string; hooks: unknown[] }[] };
      expect(hooks.PreToolUse).toHaveLength(1);
      expect(hooks.PreToolUse[0]!.matcher).toBeUndefined();
      expect(hooks.PreToolUse[0]!.hooks).toHaveLength(1);
      const env = options!.env as Record<string, string>;
      expect(env[secret]).toBeUndefined();
      expect(env.GIT_SSH_COMMAND).toBeUndefined();
      expect(env.PATH ?? env.Path).toBeDefined();
    }
  });
});
