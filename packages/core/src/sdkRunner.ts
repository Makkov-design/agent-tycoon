import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { createSdkMcpServer, query, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import type { HookCallback, PreToolUseHookInput } from '@anthropic-ai/claude-agent-sdk';
import { isInside } from './git';
import { limitFromErrorCode, limitFromRateLimit, limitFromText, quotaFromRateLimit } from './limits';
import { describeToolUse } from './types';
import type {
  AgentEventSink,
  AgentJob,
  AgentLimit,
  AgentQuestion,
  AgentResult,
  AgentRunner,
  TokenUsage,
} from './types';
import type { AgentSettings, AgentTool, AuthMode } from '@agent-tycoon/shared';

export interface SdkRunnerOptions {
  /**
   * `subscription` (default): the Claude Code login on this machine; an API key in the
   * environment is withheld so it cannot quietly bill tokens. `apiKey`: ANTHROPIC_API_KEY.
   */
  auth?: AuthMode;
  model?: string;
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  maxBudgetUsd?: number;
  /** Optional tools the office allows; a tool switched off is left out of every run. */
  tools?: Partial<Record<AgentTool, boolean>>;
  /** Extra environment for the agent process (e.g. ANTHROPIC_API_KEY). */
  env?: Record<string, string>;
  /** More of it, asked at every run: a key pasted in the settings reaches the next run. */
  envProvider?: () => Record<string, string>;
  /** Mirror the agent process's stderr into the server log. */
  debug?: boolean;
  /**
   * Files no agent may open, such as the server's own secrets file. A best-effort fence: a
   * script the agent writes could still read them, as it could the Claude login itself.
   */
  privateFiles?: string[];
}

const TOOLS = [
  'Read',
  'Write',
  'Edit',
  'MultiEdit',
  'Glob',
  'Grep',
  'Bash',
  'WebFetch',
  'WebSearch',
  'TodoWrite',
];
const READ_ONLY_TOOLS = ['Read', 'Glob', 'Grep', 'WebFetch', 'WebSearch'];

/** The office's own tool: the agent asks the owner instead of guessing (milestone 15). */
export const ASK_OWNER_TOOL = 'mcp__office__ask_owner';

/** How long a run that asked the owner may take to end on its own before it is cut short. */
export const ASK_GRACE_MS = 60_000;

/** Why a tool call after asking is refused. */
const STOP_AFTER_ASKING =
  'You asked the owner and must wait for the answer: do nothing more, end your turn now.';

/** What the agent hears back after asking: its run stops here and goes on with the answer. */
const ASKED =
  'Your question was sent to the owner. Stop now: do not continue the task and do not guess the answer. You will be resumed in this same session with the answer.';

/** The SDK tool behind each optional tool the office can switch. */
const OPTIONAL_TOOLS: Record<AgentTool, string> = { webSearch: 'WebSearch', webFetch: 'WebFetch' };

/** A tool list without the optional tools the office switched off (left out = allowed). */
export function allowedTools(base: string[], switches: Partial<Record<AgentTool, boolean>> = {}): string[] {
  const off = new Set(
    (Object.keys(OPTIONAL_TOOLS) as AgentTool[])
      .filter((t) => switches[t] === false)
      .map((t) => OPTIONAL_TOOLS[t]),
  );
  return base.filter((tool) => !off.has(tool));
}

/** Tools that write a file named by their input; the file must stay inside the job's directory. */
const FILE_TOOLS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'];

/**
 * Shell commands an autonomous office worker must never run, even inside its own worktree.
 * This is a best-effort denylist: a determined agent can still spell a command in a way it
 * does not catch. The real boundaries are the worktree, the file-path guard and the
 * environment allowlist.
 */
const FORBIDDEN_COMMANDS: RegExp[] = [
  // rm with any flags (-rf, -fr, -r -f, --recursive ...) aimed at an absolute path or the home dir.
  /\brm\s+((-[a-zA-Z]+|--[a-z-]+)\s+)+["']?(\/|~|\$HOME\b)/,
  // `git <any options> push`, e.g. `git -C . push` or `git -c a=b push`.
  /\bgit\b[^|;&\n]*\spush\b/,
  /\bgit\b[^|;&\n]*\s(reset\s+--hard|clean\s+-[a-z]*f|checkout\s+(main|master)\b|branch\s+-D)/,
  /\bgit\b[^|;&\n]*\sworktree\s+remove/,
  /\bsudo\b/,
  /\bcurl\b.*\|\s*(ba)?sh/,
];

export function isForbiddenCommand(command: string): boolean {
  return FORBIDDEN_COMMANDS.some((re) => re.test(command));
}

/**
 * Resolves `file` (relative to `cwd`) with symlinks resolved as far as the path exists,
 * so a file that does not exist yet is judged by the real location of its closest parent.
 */
function realTarget(cwd: string, file: string): string {
  let existing = resolve(cwd, file);
  const rest: string[] = [];
  while (!existsSync(existing)) {
    const parent = dirname(existing);
    if (parent === existing) break;
    rest.unshift(basename(existing));
    existing = parent;
  }
  let real = existing;
  try {
    real = realpathSync(existing);
  } catch {
    /* keep the literal path */
  }
  return rest.length > 0 ? join(real, ...rest) : real;
}

/** True when `file` (absolute, or relative to `cwd`) ends up inside `cwd`. */
export function isPathInside(cwd: string, file: string): boolean {
  let root = resolve(cwd);
  try {
    root = realpathSync(root);
  } catch {
    /* keep the literal path */
  }
  return isInside(realTarget(cwd, file), root);
}

/** Tools that read files, with the inputs that name them. */
const READING_TOOLS: Record<string, string[]> = {
  Read: ['file_path'],
  Glob: ['path'],
  Grep: ['path'],
  Write: ['file_path'],
  Edit: ['file_path'],
  MultiEdit: ['file_path'],
  NotebookEdit: ['notebook_path'],
};

const PRIVATE =
  'This file belongs to Agent Tycoon itself and holds its secrets: agents may not open it, or search a folder holding it.';
const PRIVATE_NAME = (name: string) =>
  `Shell commands may not name ${name}: Agent Tycoon keeps its secrets in a file of that name. For a file of that name in your worktree, use the Read and Edit tools.`;

/**
 * Why a tool call may not run when it would open one of `privateFiles` or search a folder that
 * holds one; null otherwise. A shell command cannot be followed, so it may not name such a file.
 */
function privateRefusal(
  tool: string,
  input: Record<string, unknown>,
  cwd: string,
  privateFiles: readonly string[],
): string | null {
  if (tool === 'Bash') {
    const command = typeof input.command === 'string' ? input.command : '';
    const named = privateFiles.find((file) => command.includes(basename(file)));
    return named ? PRIVATE_NAME(basename(named)) : null;
  }
  const keys = READING_TOOLS[tool];
  if (!keys || privateFiles.length === 0) return null;
  const targets = keys.flatMap((key) => {
    const value = input[key];
    return typeof value === 'string' && value ? [value] : [];
  });
  const opens = targets.some((target) => {
    const real = realTarget(cwd, target);
    return privateFiles.some((file) => isInside(realTarget(cwd, file), real));
  });
  return opens ? PRIVATE : null;
}

/**
 * The PreToolUse policy: returns why a tool call is refused, or null when it may run.
 * File-writing tools must stay inside the job's directory; Bash goes through the denylist; no
 * tool may open `privateFiles`.
 */
export function checkToolUse(
  tool: string,
  input: unknown,
  cwd: string,
  privateFiles: readonly string[] = [],
): string | null {
  const i = (input ?? {}) as Record<string, unknown>;
  const secret = privateRefusal(tool, i, cwd, privateFiles);
  if (secret) return secret;
  if (tool === 'Bash') {
    const command = typeof i.command === 'string' ? i.command : '';
    return isForbiddenCommand(command)
      ? 'Agent Tycoon runs this command for you: do not push, force-reset, delete worktrees or escalate privileges.'
      : null;
  }
  if (FILE_TOOLS.includes(tool)) {
    const file =
      typeof i.file_path === 'string'
        ? i.file_path
        : typeof i.notebook_path === 'string'
          ? i.notebook_path
          : '';
    if (!file) return null;
    return isPathInside(cwd, file)
      ? null
      : `Only files inside your worktree (${cwd}) may be changed; ${file} is outside it.`;
  }
  return null;
}

const ENV_EXACT = new Set([
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'LANG',
  'TERM',
  'TMPDIR',
  'TEMP',
  'TMP',
  'SYSTEMROOT',
  'COMSPEC',
  'PATHEXT',
  'APPDATA',
  'LOCALAPPDATA',
  'USERPROFILE',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'NODE_EXTRA_CA_CERTS',
  'SSL_CERT_FILE',
]);
// Of git's variables only the commit identity: GIT_SSH_COMMAND, GIT_ASKPASS, GIT_CONFIG_* and the
// like would run commands or carry credentials.
const ENV_PREFIXES = ['LC_', 'ANTHROPIC_', 'CLAUDE_', 'GIT_AUTHOR_', 'GIT_COMMITTER_'];
/** Credentials that outrank the subscription login in Claude Code and would be billed per token. */
const API_CREDENTIALS = new Set([
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  // Switches to a cloud provider that bills its own account instead of the subscription.
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
]);
/** Cloud credentials pass through only when the Claude runtime is set to use that cloud. */
const CLOUD_PREFIXES: Record<string, string[]> = {
  CLAUDE_CODE_USE_BEDROCK: ['AWS_'],
  CLAUDE_CODE_USE_VERTEX: ['GOOGLE_', 'GCLOUD_', 'CLOUDSDK_', 'CLOUD_ML_'],
};

/**
 * The environment an agent process gets: what a shell, git, node and the Claude
 * runtime need, and nothing else, so the server's other secrets stay out of reach.
 * Names are matched case-insensitively (Windows `Path`, lowercase proxy variables).
 */
export function agentEnv(
  source: NodeJS.ProcessEnv,
  extra: Record<string, string> = {},
  auth: AuthMode = 'apiKey',
): Record<string, string> {
  const env: Record<string, string> = {};
  const prefixes = [...ENV_PREFIXES];
  for (const [flag, cloud] of Object.entries(CLOUD_PREFIXES)) {
    if (auth === 'subscription') break;
    const on = source[flag];
    if (on && on !== '0' && on.toLowerCase() !== 'false') prefixes.push(...cloud);
  }
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    const upper = key.toUpperCase();
    if (auth === 'subscription' && API_CREDENTIALS.has(upper)) continue;
    if (ENV_EXACT.has(upper) || prefixes.some((p) => upper.startsWith(p))) env[key] = value;
  }
  const out = { ...env, ...extra };
  if (auth === 'subscription')
    for (const key of Object.keys(out)) if (API_CREDENTIALS.has(key.toUpperCase())) delete out[key];
  return out;
}

/**
 * Runs a job with a real Claude Code agent through the Agent SDK.
 * The agent gets the full tool belt inside its git worktree; a hook keeps it
 * from writing outside it, pushing, force-resetting or escalating privileges.
 */
export class SdkAgentRunner implements AgentRunner {
  readonly kind = 'sdk';

  constructor(private options: SdkRunnerOptions = {}) {}

  configure(settings: AgentSettings): void {
    this.options = {
      ...this.options,
      auth: settings.auth,
      model: settings.model,
      effort: settings.effort,
      maxBudgetUsd: settings.maxBudgetUsd,
      tools: settings.tools,
    };
  }

  async run(job: AgentJob, sink: AgentEventSink, signal: AbortSignal): Promise<AgentResult> {
    const abort = new AbortController();
    const onAbort = () => abort.abort();
    if (signal.aborted) abort.abort();
    else signal.addEventListener('abort', onAbort, { once: true });

    let asked: AgentQuestion | null = null;
    let graceTimer: NodeJS.Timeout | undefined;
    const guard: HookCallback = async (input) => {
      const pre = input as PreToolUseHookInput;
      // Once the owner was asked the run only winds down: nothing more is done before the answer.
      const refused = asked
        ? STOP_AFTER_ASKING
        : checkToolUse(pre.tool_name, pre.tool_input, job.cwd, this.options.privateFiles);
      if (!refused) return {};
      return {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: refused,
        },
      };
    };

    const readOnly = job.kind === 'plan';
    const tools = allowedTools(readOnly ? READ_ONLY_TOOLS : TOOLS, this.options.tools);
    const office = createSdkMcpServer({
      name: 'office',
      tools: [
        tool(
          'ask_owner',
          'Ask the owner (the person who gave you this task) a question when you cannot go on without their decision: a choice the task leaves open, missing information, or a risky step. Do not ask what you can find out in the repository yourself. Your run stops after asking and goes on with the answer.',
          {
            question: z.string().min(1).max(1000).describe('The question, in the language of the task.'),
            options: z
              .array(z.string().max(200))
              .max(4)
              .optional()
              .describe('Up to four short answers the owner can pick from, when there are clear choices.'),
          },
          async (args) => {
            asked ??= { text: args.question, options: args.options ?? [] };
            // The agent is told to stop and its every further tool call is refused, so the run
            // ends on its own with its cost reported; one that will not end is cut short.
            graceTimer ??= setTimeout(() => abort.abort(), ASK_GRACE_MS);
            return { content: [{ type: 'text', text: ASKED }] };
          },
        ),
      ],
    });
    let summary = '';
    let structured: unknown;
    let costUsd = 0;
    let turns = 0;
    let usage: TokenUsage | undefined;
    let error: string | undefined;
    let ok = false;
    let sessionId: string | undefined = job.resume;
    let limit: AgentLimit | null = null;
    const auth = this.options.auth ?? 'subscription';
    /** The account cannot go on (limit, paid extra usage, login): stop now instead of failing turn by turn. */
    const stopFor = (found: AgentLimit | null): boolean => {
      if (!found) return false;
      limit = found;
      abort.abort();
      return true;
    };

    // The agent's profile wins over the office's settings.
    const model = job.model ?? this.options.model;
    const effort = job.effort ?? this.options.effort;
    try {
      const stream = query({
        prompt: job.prompt,
        options: {
          cwd: job.cwd,
          abortController: abort,
          ...(model ? { model } : {}),
          ...(effort ? { effort } : {}),
          ...(this.options.maxBudgetUsd ? { maxBudgetUsd: this.options.maxBudgetUsd } : {}),
          maxTurns: job.maxTurns,
          systemPrompt: { type: 'preset', preset: 'claude_code', append: job.systemPrompt },
          tools,
          // The built-in tools, plus the office's own (served in-process).
          allowedTools: [...tools, ASK_OWNER_TOOL],
          mcpServers: { office },
          permissionMode: readOnly ? 'default' : 'bypassPermissions',
          allowDangerouslySkipPermissions: !readOnly,
          settingSources: ['project'],
          // Kept on disk so a run cut short by a usage limit can be resumed where it stopped.
          persistSession: true,
          ...(job.resume ? { resume: job.resume } : {}),
          // No matcher: the guard sees every tool call and decides itself.
          hooks: { PreToolUse: [{ hooks: [guard] }] },
          ...(job.outputSchema ? { outputFormat: { type: 'json_schema', schema: job.outputSchema } } : {}),
          env: agentEnv(process.env, { ...this.options.env, ...this.options.envProvider?.() }, auth),
          stderr: (data: string) => {
            if (this.options.debug) process.stderr.write(`[agent ${job.id}] ${data}`);
          },
        },
      });

      for await (const message of stream) {
        if (
          'session_id' in message &&
          typeof message.session_id === 'string' &&
          message.session_id &&
          message.session_id !== sessionId
        ) {
          // Named at once: a run the app's stop loses is resumed from the task (decision 53).
          sessionId = message.session_id;
          sink({ type: 'session', id: sessionId });
        }
        if (message.type === 'rate_limit_event') {
          sink({ type: 'quota', quota: quotaFromRateLimit(message.rate_limit_info, Date.now()) });
          if (stopFor(limitFromRateLimit(message.rate_limit_info, auth))) break;
          continue;
        }
        if (message.type === 'assistant') {
          if (message.error) {
            const text = message.message.content
              .map((block) => (block.type === 'text' ? block.text : ''))
              .join(' ');
            if (stopFor(limitFromText(text, Date.now()) ?? limitFromErrorCode(message.error, text))) break;
          }
          for (const block of message.message.content) {
            if (block.type === 'tool_use') sink(describeToolUse(block.name, block.input));
            else if (block.type === 'text' && block.text.trim()) {
              summary = block.text.trim();
              sink({ type: 'text', text: summary });
            } else if (block.type === 'thinking') sink({ type: 'thinking' });
          }
        } else if (message.type === 'user' && !('isReplay' in message)) {
          // Tool results come back as user messages; surface failures so QA can count bugs.
          const content = message.message.content;
          if (Array.isArray(content)) {
            for (const block of content) {
              if (typeof block === 'object' && block && 'type' in block && block.type === 'tool_result') {
                const failed = 'is_error' in block && block.is_error === true;
                sink({ type: 'tool_result', tool: 'tool', ok: !failed });
              }
            }
          }
        } else if (message.type === 'result') {
          costUsd = message.total_cost_usd;
          turns = message.num_turns;
          usage = tokenUsage(message.usage);
          if (message.subtype === 'success') {
            ok = !message.is_error;
            structured = message.structured_output;
            // With an output schema the result text is the JSON answer itself, not a report.
            if (!job.outputSchema && message.result?.trim()) summary = message.result.trim();
            // In headless mode a usage limit arrives as an error result carrying the limit message.
            if (!ok) stopFor(limitFromText(message.result, Date.now()));
          } else {
            ok = false;
            error = `${message.subtype}: ${message.errors?.join('; ') ?? ''}`.trim();
            stopFor(limitFromText(message.errors?.join('; '), Date.now()));
          }
        }
      }
    } catch (err) {
      ok = false;
      error = err instanceof Error ? err.message : String(err);
      if (!limit) stopFor(limitFromText(error, Date.now()));
    } finally {
      signal.removeEventListener('abort', onAbort);
      clearTimeout(graceTimer);
    }
    const resume = { ...(sessionId ? { sessionId } : {}), ...(usage ? { usage } : {}) };
    if (signal.aborted)
      return { ok: false, summary, structured, costUsd, turns, error: 'cancelled', ...resume };
    if (asked) return { ok: false, summary, costUsd, turns, error: 'asked', question: asked, ...resume };
    if (limit) {
      const found: AgentLimit = limit;
      return { ok: false, summary, costUsd, turns, error: `limit: ${found.kind}`, limit: found, ...resume };
    }
    return { ok, summary, structured, costUsd, turns, ...(error ? { error } : {}), ...resume };
  }
}

/** The SDK's token counts for a session, as the world records them; absent fields count as 0. */
export function tokenUsage(usage: unknown): TokenUsage | undefined {
  if (!usage || typeof usage !== 'object') return undefined;
  const raw = usage as Record<string, unknown>;
  const num = (key: string) => {
    const value = raw[key];
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
  };
  return {
    inputTokens: num('input_tokens'),
    outputTokens: num('output_tokens'),
    cacheReadTokens: num('cache_read_input_tokens'),
    cacheWriteTokens: num('cache_creation_input_tokens'),
  };
}
