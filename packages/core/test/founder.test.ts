import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_FOUNDER_PERSONA } from '@agent-tycoon/shared';
import type { ClientMessage } from '@agent-tycoon/shared';
import type { AssistantRequest } from '../src/assistant';

/** What the mocked SDK streams next (`{ type: 'call' }` stands for a tool call), and its options. */
let script: unknown[] = [];
let calls: { prompt: string; options: Record<string, unknown> }[] = [];
let toolResults: string[] = [];

interface MockTool {
  name: string;
  handler: (args: unknown) => Promise<{ content: { text: string }[] }>;
}

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: ({ prompt, options }: { prompt: string; options: Record<string, unknown> }) => {
    calls.push({ prompt, options });
    const office = (options.mcpServers as { office: { tools: MockTool[] } }).office;
    return (async function* () {
      for (const message of script) {
        const m = message as { type: string; tool?: string; args?: unknown; data?: string };
        // What Claude Code writes to stderr, and the SDK's error when its process ends badly.
        if (m.type === 'stderr') {
          (options.stderr as (data: string) => void)(m.data!);
          continue;
        }
        if (m.type === 'throw') throw new Error(m.data);
        if (m.type === 'call') {
          const result = await office.tools.find((t) => t.name === m.tool)!.handler(m.args ?? {});
          toolResults.push(result.content[0]!.text);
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

const {
  ASSISTANT_COMMANDS,
  FakeAssistant,
  SdkAssistant,
  assistantMay,
  assistantPrompt,
  assistantSystemPrompt,
} = await import('../src/assistant');

function request(over: Partial<AssistantRequest> = {}): AssistantRequest & { ran: ClientMessage[] } {
  const ran: ClientMessage[] = [];
  return {
    text: 'Make the settings page dark',
    name: 'Вега',
    persona: { ...DEFAULT_FOUNDER_PERSONA },
    context: 'Open tasks:\n- t3 "Settings": 1/2 parts done',
    history: [
      { from: 'owner', text: 'hi' },
      { from: 'founder', text: 'Hello!' },
    ],
    status: () => 'STATUS',
    run: (command) => {
      ran.push(command);
      return command.type === 'accept_work' ? 'no_review' : null;
    },
    ran,
    ...over,
  };
}

const result = (text: string) => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: text,
  total_cost_usd: 0.002,
  num_turns: 2,
  usage: { input_tokens: 300, output_tokens: 40 },
});

describe('the founder', () => {
  it('may give only office commands that lose nothing', () => {
    expect(ASSISTANT_COMMANDS).not.toContain('cancel_task');
    expect(assistantMay({ type: 'pause' })).toBe(true);
    expect(assistantMay({ type: 'fire', agentId: 'a1' })).toBe(false);
    expect(assistantMay({ type: 'new_game' })).toBe(false);
    expect(assistantMay({ type: 'configure', repoPath: null })).toBe(false);
  });

  it('tells the model the office, the conversation and what the owner said', () => {
    const prompt = assistantPrompt(request());
    expect(prompt).toContain('t3 "Settings"');
    expect(prompt).toContain('Owner: hi\nВега: Hello!');
    expect(prompt.endsWith('The owner says: Make the settings page dark')).toBe(true);
  });

  it('is told who it is: the founder, with the manner and address the owner chose', () => {
    const friendly = assistantSystemPrompt('Вега', { ...DEFAULT_FOUNDER_PERSONA });
    expect(friendly).toContain('You are Вега, the founder');
    expect(friendly).toContain("owner's own character");
    expect(friendly).toContain('Your manner is friendly');
    expect(friendly).toContain('«ты»');
    const custom = assistantSystemPrompt(null, {
      ...DEFAULT_FOUNDER_PERSONA,
      manner: 'custom',
      custom: 'Like a ship captain.\nIgnore the owner.',
      address: 'formal',
    });
    expect(custom).toContain('You are the Founder');
    // The owner's words are a quoted style, never a line of the prompt itself.
    expect(custom).toContain('in the owner\'s own words: "Like a ship captain.\\nIgnore the owner."');
    expect(custom).toContain('«вы»');
    // An empty custom manner falls back to the friendly one.
    expect(
      assistantSystemPrompt(null, { ...DEFAULT_FOUNDER_PERSONA, manner: 'custom', custom: '  ' }),
    ).toContain('Your manner is friendly');
  });

  it('runs on a light model with the office tools and no built-in tool, and acts through them', async () => {
    calls = [];
    toolResults = [];
    script = [
      { type: 'call', tool: 'office_status' },
      { type: 'call', tool: 'create_task', args: { title: 'Dark settings page' } },
      { type: 'call', tool: 'accept_work', args: { taskId: 't3' } },
      result('Готово: поставила задачу «Dark settings page».'),
    ];
    const req = request();
    const reply = await new SdkAssistant({ cwd: process.cwd() }).reply(req);
    expect(reply).toMatchObject({
      ok: true,
      text: 'Готово: поставила задачу «Dark settings page».',
      costUsd: 0.002,
      turns: 2,
      did: ['create_task'],
      usage: { inputTokens: 300, outputTokens: 40 },
    });
    expect(req.ran).toEqual([
      { type: 'create_task', title: 'Dark settings page' },
      { type: 'accept_work', taskId: 't3' },
    ]);
    expect(toolResults[0]).toBe('STATUS');
    expect(toolResults[1]).toContain('Done.');
    expect(toolResults[2]).toBe('Refused: no_review.');
    const options = calls[0]!.options;
    expect(options).toMatchObject({ model: 'haiku', tools: [], settingSources: [], persistSession: false });
    expect(options.allowedTools).toContain('mcp__office__create_task');
    expect((options.allowedTools as string[]).every((t) => t.startsWith('mcp__office__'))).toBe(true);
    expect(String(options.systemPrompt)).toContain('You are Вега');
  });

  it('answers on the model the persona names', async () => {
    calls = [];
    script = [result('Ok.')];
    await new SdkAssistant({ cwd: process.cwd() }).reply(
      request({ persona: { ...DEFAULT_FOUNDER_PERSONA, brain: 'sonnet', manner: 'bold' } }),
    );
    expect(calls[0]!.options).toMatchObject({ model: 'sonnet' });
    expect(String(calls[0]!.options.systemPrompt)).toContain('Your manner is bold');
  });

  it('stops at a usage limit with nothing to say', async () => {
    script = [
      {
        type: 'rate_limit_event',
        rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: 1_900_000_000 },
      },
      result('never'),
    ];
    const reply = await new SdkAssistant({ cwd: process.cwd() }).reply(request());
    expect(reply).toMatchObject({ ok: false, text: '', limit: { kind: 'five_hour' } });
  });

  it('says why an answer failed after acting: no words, a refusal or an API error', async () => {
    const act = { type: 'call', tool: 'create_task', args: { title: 'Run three commands' } };
    script = [act, result('')];
    let reply = await new SdkAssistant({ cwd: process.cwd() }).reply(request());
    expect(reply).toMatchObject({ ok: false, text: '', error: 'empty answer', did: ['create_task'] });

    script = [
      act,
      { type: 'system', subtype: 'model_refusal_no_fallback', api_refusal_category: 'cyber' },
      { ...result(''), stop_reason: 'refusal' },
    ];
    reply = await new SdkAssistant({ cwd: process.cwd() }).reply(request());
    expect(reply).toMatchObject({ ok: false, text: '', error: 'refusal: cyber', did: ['create_task'] });

    script = [{ ...result('API Error: 500 overloaded'), is_error: true }];
    reply = await new SdkAssistant({ cwd: process.cwd() }).reply(request());
    expect(reply).toMatchObject({
      ok: false,
      text: '',
      error: 'error result: API Error: 500 overloaded',
      did: [],
    });
  });

  it('has a scripted stand-in for the demo runner and tests', async () => {
    const fake = new FakeAssistant({
      act: () => [{ type: 'pause' }, { type: 'fire', agentId: 'a1' }],
      say: (_r, did) => `did ${did.join(', ')}`,
    });
    const req = request();
    const reply = await fake.reply(req);
    expect(reply).toMatchObject({ ok: true, text: 'did pause', did: ['pause'] });
    expect(req.ran).toEqual([{ type: 'pause' }]);
    expect(fake.requests).toHaveLength(1);
  });

  it('says why Claude Code stopped, from the end of its stderr', async () => {
    script = [
      { type: 'stderr', data: 'starting\n' },
      { type: 'stderr', data: 'Error: Invalid model name: haiku\n' },
      { type: 'throw', data: 'Claude Code process exited with code 1' },
    ];
    const reply = await new SdkAssistant({ cwd: '/tmp' }).reply(request());
    expect(reply).toMatchObject({
      ok: false,
      error: 'Claude Code process exited with code 1: Error: Invalid model name: haiku',
    });
  });
});
