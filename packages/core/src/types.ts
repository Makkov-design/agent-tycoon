import type { AgentQuota, AgentSettings, Effort, LimitKind, Role } from '@agent-tycoon/shared';

export type JobKind = 'plan' | 'implement' | 'review';

/** A unit of real work handed to an agent. */
export interface AgentJob {
  id: string;
  taskId: string;
  kind: JobKind;
  role: Role;
  /** The directory the agent works in (a git worktree for implement/review, the repo for plan). */
  cwd: string;
  systemPrompt: string;
  prompt: string;
  maxTurns: number;
  /** When set, the agent must finish with JSON matching this schema. */
  outputSchema?: Record<string, unknown>;
  /** Continue this earlier session (one a limit, a question or the app's stop cut short) instead of starting afresh. */
  resume?: string;
  /** The agent's own model and effort (its profile); left out, the runner uses the office's. */
  model?: string;
  effort?: Effort;
}

export interface PlannedSubtask {
  title: string;
  description: string;
  role: Role;
  effort: number;
}

export type AgentEvent =
  | { type: 'tool'; tool: string; summary: string; file?: string; command?: string }
  | { type: 'tool_result'; tool: string; ok: boolean; file?: string; command?: string }
  | { type: 'text'; text: string }
  | { type: 'thinking' }
  /** Claude reported how much of the subscription's usage window is used. */
  | { type: 'quota'; quota: AgentQuota }
  /**
   * The run's session got its id (once, as soon as the first message names it): kept on the
   * task at once, so a run the app's stop loses can be resumed (decision 53).
   */
  | { type: 'session'; id: string };

/** The run stopped because the account cannot go on now; the work should wait, not fail. */
export interface AgentLimit {
  kind: LimitKind;
  /** When the limit resets, ms since the epoch; null when Claude did not say. */
  resetsAt: number | null;
  /** Claude's own words about it (`limitDetail`), when it said any. */
  detail?: string;
}

/** Tokens one run consumed, as Claude reports them. */
export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface AgentResult {
  ok: boolean;
  /** Final assistant text (the summary we show in the task card). */
  summary: string;
  structured?: unknown;
  /** Price estimate at API rates for the whole session (cumulative across a resumed run). */
  costUsd: number;
  turns: number;
  /** Tokens for the whole session, like `costUsd`; absent when the runner cannot tell. */
  usage?: TokenUsage;
  error?: string;
  /** Set when a usage limit, paid extra usage or a missing login stopped the run. */
  limit?: AgentLimit;
  /** The agent's session, so a run stopped by a limit can be resumed. */
  sessionId?: string;
  /**
   * The agent asked the owner through its `ask_owner` tool (milestone 15): the run stopped
   * there, and its session goes on once the owner answers.
   */
  question?: AgentQuestion;
}

export interface AgentQuestion {
  text: string;
  options: string[];
}

export type AgentEventSink = (event: AgentEvent) => void;

export interface AgentRunner {
  readonly kind: 'sdk' | 'fake';
  run(job: AgentJob, sink: AgentEventSink, signal: AbortSignal): Promise<AgentResult>;
  /** Applies new settings to the next runs (model, effort, budget). */
  configure?(settings: AgentSettings): void;
}

/** Shortens a path for a speech bubble: keeps the last two segments. */
export function shortPath(file: string): string {
  const parts = file.replace(/\\/g, '/').split('/').filter(Boolean);
  return parts.slice(-2).join('/');
}

export function shortCommand(command: string): string {
  const oneLine = command.replace(/\s+/g, ' ').trim();
  return oneLine.length > 48 ? `${oneLine.slice(0, 45)}…` : oneLine;
}

/** Turns a raw tool call into a short, human-readable line for the office. */
export function describeToolUse(tool: string, input: unknown): AgentEvent {
  const i = (input ?? {}) as Record<string, unknown>;
  const file =
    typeof i.file_path === 'string' ? i.file_path : typeof i.path === 'string' ? i.path : undefined;
  const command = typeof i.command === 'string' ? i.command : undefined;
  const pattern = typeof i.pattern === 'string' ? i.pattern : undefined;
  switch (tool) {
    case 'Read':
      return {
        type: 'tool',
        tool,
        summary: `read ${file ? shortPath(file) : ''}`.trim(),
        ...(file ? { file } : {}),
      };
    case 'Write':
      return {
        type: 'tool',
        tool,
        summary: `write ${file ? shortPath(file) : ''}`.trim(),
        ...(file ? { file } : {}),
      };
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return {
        type: 'tool',
        tool,
        summary: `edit ${file ? shortPath(file) : ''}`.trim(),
        ...(file ? { file } : {}),
      };
    case 'Bash':
      return {
        type: 'tool',
        tool,
        summary: command ? shortCommand(command) : 'bash',
        ...(command ? { command } : {}),
      };
    case 'Glob':
    case 'Grep':
      return { type: 'tool', tool, summary: `${tool.toLowerCase()} ${pattern ?? ''}`.trim() };
    default:
      return { type: 'tool', tool, summary: tool };
  }
}
