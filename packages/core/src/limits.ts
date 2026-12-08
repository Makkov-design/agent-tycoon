import type { SDKAssistantMessageError, SDKRateLimitInfo } from '@anthropic-ai/claude-agent-sdk';
import type { AgentQuota, AuthMode, LimitKind } from '@agent-tycoon/shared';
import type { AgentLimit } from './types';

/** Claude reports reset times in seconds; older builds and our own code use milliseconds. */
export function toEpochMs(value: number | undefined | null): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
}

const WINDOW_KINDS: Record<string, LimitKind> = {
  five_hour: 'five_hour',
  seven_day: 'seven_day',
  seven_day_opus: 'seven_day_opus',
  seven_day_sonnet: 'seven_day_sonnet',
  seven_day_overage_included: 'seven_day',
  overage: 'overage',
};

/** What a usage report means for the run: a limit to wait for, or null when the agent may go on. */
export function limitFromRateLimit(info: SDKRateLimitInfo, auth: AuthMode): AgentLimit | null {
  const resetsAt = toEpochMs(info.resetsAt);
  // On the subscription, extra usage is paid per token: the plan's own limit ran out, so wait for it.
  if (auth === 'subscription' && (info.isUsingOverage || info.overageInUse)) {
    return { kind: 'overage', resetsAt };
  }
  if (info.status !== 'rejected') return null;
  return { kind: WINDOW_KINDS[info.rateLimitType ?? ''] ?? 'unknown', resetsAt };
}

export function quotaFromRateLimit(info: SDKRateLimitInfo, now: number): AgentQuota {
  const utilization = typeof info.utilization === 'number' ? info.utilization : null;
  return {
    window: info.rateLimitType ?? null,
    // Claude sends a share (0–1) in some builds and a percentage in others.
    utilization: utilization === null ? null : Math.round(utilization <= 1 ? utilization * 100 : utilization),
    resetsAt: toEpochMs(info.resetsAt),
    status: info.status,
    at: now,
  };
}

/** The longest piece of Claude's message kept with a pause. */
export const LIMIT_DETAIL_MAX = 300;

/**
 * Claude's message about a limit or a login, fit to show the owner: one line, at most
 * `LIMIT_DETAIL_MAX` characters, with anything that looks like a key or a token cut out
 * (the message is kept in the world and the world reaches the client and the saves).
 */
export function limitDetail(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const line = text
    .replace(/sk-ant-[\w-]+/gi, 'sk-ant-…')
    // A value named like a secret (`token: "…"`, `"api_key":"…"`, `key is …`, `Basic …`).
    .replace(
      /([\w-]*(?:token|key|secret|password|bearer|basic))(["'\s:=]+(?:(?:is|was)\s+["']?)?)[\w.~+/-]{12,}=*/gi,
      '$1$2…',
    )
    .replace(/[A-Za-z0-9_+/=.-]{40,}/g, '…')
    .replace(/\s+/g, ' ')
    .trim();
  if (!line) return undefined;
  return line.length > LIMIT_DETAIL_MAX ? `${line.slice(0, LIMIT_DETAIL_MAX - 1)}…` : line;
}

/**
 * Error codes on an assistant message that mean "wait", not "the task failed". `text` is the
 * message that came with the code, kept as the pause's detail.
 */
export function limitFromErrorCode(
  code: SDKAssistantMessageError | undefined,
  text?: string,
): AgentLimit | null {
  const kind: LimitKind | null =
    code === 'rate_limit'
      ? 'unknown'
      : code === 'authentication_failed' || code === 'oauth_org_not_allowed'
        ? 'auth'
        : code === 'billing_error'
          ? 'billing'
          : null;
  if (!kind) return null;
  const detail = limitDetail(text);
  return { kind, resetsAt: null, ...(detail ? { detail } : {}) };
}

const TEXT_KINDS: [RegExp, LimitKind][] = [
  [/hit your session limit/i, 'five_hour'],
  [/hit your weekly limit/i, 'seven_day'],
  [/hit your opus limit/i, 'seven_day_opus'],
  [/hit your sonnet limit/i, 'seven_day_sonnet'],
  [/spend limit|shared budget/i, 'overage'],
  [/usage limit reached|hit your (usage )?limit/i, 'unknown'],
  [
    /not logged in|please run \/login|login expired|authentication required|oauth token (has expired|revoked)|failed to authenticate|invalid api key|invalid authentication credentials|does not have access to claude/i,
    'auth',
  ],
  [/credit balance is too low/i, 'billing'],
];

/**
 * Recognises the limit and login messages Claude Code prints (in the result text or an error),
 * e.g. "You've hit your session limit · resets 3:45pm" or the older
 * "Claude AI usage limit reached|1760000000". Only for error text: a successful agent may well
 * talk about rate limits in its own work.
 */
export function limitFromText(text: string | undefined, now: number): AgentLimit | null {
  if (!text) return null;
  const match = TEXT_KINDS.find(([re]) => re.test(text));
  if (!match) return null;
  const kind = match[1];
  const detail = limitDetail(text);
  const epoch = /usage limit reached\|(\d{10,13})/i.exec(text);
  const resetsAt = epoch ? toEpochMs(Number(epoch[1])) : parseResetTime(text, now);
  return { kind, resetsAt, ...(detail ? { detail } : {}) };
}

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/**
 * Reads "resets 3:45pm", "resets 5pm", "resets Mon 12:00am" or "resets 15:45" as the next such
 * moment in this machine's time zone (the server runs where Claude Code does).
 */
export function parseResetTime(text: string, now: number): number | null {
  const m = /resets\s+(?:(sun|mon|tue|wed|thu|fri|sat)[a-z]*\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(
    text,
  );
  if (!m) return null;
  let hour = Number(m[2]);
  const minute = m[3] ? Number(m[3]) : 0;
  const ampm = m[4]?.toLowerCase();
  if (ampm) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (ampm === 'pm' ? 12 : 0);
  } else if (!m[3]) {
    return null; // a bare number is not a time
  }
  if (hour > 23 || minute > 59) return null;
  const at = new Date(now);
  at.setHours(hour, minute, 0, 0);
  if (m[1]) {
    const day = WEEKDAYS.indexOf(m[1].toLowerCase());
    let ahead = (day - at.getDay() + 7) % 7;
    if (ahead === 0 && at.getTime() <= now) ahead = 7;
    at.setDate(at.getDate() + ahead);
  } else if (at.getTime() <= now) {
    at.setDate(at.getDate() + 1);
  }
  return at.getTime();
}

/** How long to wait before trying again when Claude did not say when the limit resets. */
export const RETRY_AFTER_MS: Record<LimitKind, number> = {
  five_hour: 30 * 60_000,
  seven_day: 60 * 60_000,
  seven_day_opus: 60 * 60_000,
  seven_day_sonnet: 60 * 60_000,
  overage: 30 * 60_000,
  auth: 2 * 60_000,
  billing: 30 * 60_000,
  // The office's own daily budget always comes with its reset (midnight UTC); this is only a fallback.
  budget: 60 * 60_000,
  unknown: 15 * 60_000,
};

/** A little slack after the announced reset, so the first request does not land a second too early. */
export const RESET_MARGIN_MS = 60_000;
