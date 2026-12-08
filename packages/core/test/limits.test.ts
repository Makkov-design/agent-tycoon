import { describe, expect, it } from 'vitest';
import {
  LIMIT_DETAIL_MAX,
  limitDetail,
  limitFromErrorCode,
  limitFromRateLimit,
  limitFromText,
  parseResetTime,
  quotaFromRateLimit,
  toEpochMs,
} from '../src/limits';
import { agentEnv } from '../src/sdkRunner';

/** 2026-10-07 10:00 local time, a Wednesday. */
const NOW = new Date(2026, 9, 7, 10, 0, 0, 0).getTime();

function local(day: number, hour: number, minute = 0): number {
  return new Date(2026, 9, day, hour, minute, 0, 0).getTime();
}

describe('limit messages', () => {
  it('reads the session, weekly and per-model limits Claude Code prints', () => {
    expect(limitFromText("You've hit your session limit · resets 3:45pm", NOW)).toMatchObject({
      kind: 'five_hour',
      resetsAt: local(7, 15, 45),
    });
    // Mon 12:00am from a Wednesday is next Monday, midnight.
    expect(limitFromText("You've hit your weekly limit · resets Mon 12:00am", NOW)).toMatchObject({
      kind: 'seven_day',
      resetsAt: local(12, 0),
    });
    expect(limitFromText("You've hit your Opus limit · resets 9am", NOW)).toMatchObject({
      kind: 'seven_day_opus',
      resetsAt: local(8, 9),
    });
    expect(limitFromText("You've hit your Sonnet limit", NOW)).toMatchObject({
      kind: 'seven_day_sonnet',
      resetsAt: null,
    });
  });

  it('reads the older "usage limit reached|<epoch>" form', () => {
    expect(limitFromText('Claude AI usage limit reached|1791370800', NOW)).toMatchObject({
      kind: 'unknown',
      resetsAt: 1791370800_000,
    });
  });

  it('treats paid extra usage running out as overage and login problems as auth', () => {
    expect(
      limitFromText("You've hit your monthly spend limit · raise it at claude.ai/settings/usage", NOW)?.kind,
    ).toBe('overage');
    for (const text of [
      'Not logged in · Please run /login',
      'Login expired · Please run /login',
      'Failed to authenticate: OAuth token revoked',
      'API Error: 401 Invalid authentication credentials',
    ])
      expect(limitFromText(text, NOW)).toEqual({ kind: 'auth', resetsAt: null, detail: text });
    expect(limitFromText('Credit balance is too low', NOW)?.kind).toBe('billing');
  });

  it('ignores ordinary errors', () => {
    expect(limitFromText('error_max_turns: ', NOW)).toBeNull();
    expect(limitFromText('Command failed: pnpm test', NOW)).toBeNull();
    expect(limitFromText(undefined, NOW)).toBeNull();
  });

  it('keeps what Claude said, as one short line with keys and tokens cut out', () => {
    const expired = 'Failed to authenticate: OAuth session expired and could not be refreshed';
    expect(limitFromText(`${expired}\n`, NOW)).toEqual({ kind: 'auth', resetsAt: null, detail: expired });
    expect(limitDetail('Invalid API key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 · Fix it')).toBe(
      'Invalid API key sk-ant-… · Fix it',
    );
    expect(limitDetail('401 token: abcdefghijklmnopqrstuvwxyz012345 rejected')).toBe('401 token: … rejected');
    expect(limitDetail(`bad ${'A1b2'.repeat(12)} here`)).toBe('bad … here');
    // Secrets named in the common shapes, however short the value.
    expect(limitDetail('{"error":{"token":"abcdEFGH1234ijklMNOP5678"}}')).toBe('{"error":{"token":"…"}}');
    expect(limitDetail('invalid api key: api_key=abcdEFGH1234ijklMNOP5678qrst')).toBe(
      'invalid api key: api_key=…',
    );
    expect(limitDetail('apiKey: "abcdEFGH1234ijklMNOP5678qrst" invalid api key')).toBe(
      'apiKey: "…" invalid api key',
    );
    expect(limitDetail('Authorization: Basic dXNlcjpwYXNzd29yZDEyMzQ1Ng== failed')).toBe(
      'Authorization: Basic … failed',
    );
    expect(limitDetail('rejected token: "abcdEFGH1234ijklMNOP5678"')).toBe('rejected token: "…"');
    expect(limitDetail('the key is abcdEFGH1234ijklMNOP5678 and expired')).toBe('the key is … and expired');
    expect(limitDetail('Bearer "abcdEFGH1234ijklMNOP5678" refused')).toBe('Bearer "…" refused');
    expect(limitDetail('Invalid API key · Please run /login')).toBe('Invalid API key · Please run /login');
    expect(limitDetail('OAuth token has expired and could not be refreshed')).toBe(
      'OAuth token has expired and could not be refreshed',
    );
    const long = limitDetail(`Not logged in ${'x '.repeat(400)}`)!;
    expect(long).toHaveLength(LIMIT_DETAIL_MAX);
    expect(long.endsWith('…')).toBe(true);
    expect(limitDetail('   ')).toBeUndefined();
    expect(limitDetail(undefined)).toBeUndefined();
  });

  it('maps the SDK error codes', () => {
    expect(limitFromErrorCode('rate_limit')).toEqual({ kind: 'unknown', resetsAt: null });
    expect(limitFromErrorCode('authentication_failed', 'Some new wording')).toEqual({
      kind: 'auth',
      resetsAt: null,
      detail: 'Some new wording',
    });
    expect(limitFromErrorCode('authentication_failed')?.kind).toBe('auth');
    expect(limitFromErrorCode('billing_error')?.kind).toBe('billing');
    expect(limitFromErrorCode('server_error')).toBeNull();
    expect(limitFromErrorCode(undefined)).toBeNull();
  });
});

describe('reset times', () => {
  it('rolls a time that already passed today over to tomorrow', () => {
    expect(parseResetTime('resets 9:30am', NOW)).toBe(local(8, 9, 30));
    expect(parseResetTime('resets 10:30am', NOW)).toBe(local(7, 10, 30));
    expect(parseResetTime('resets 15:45', NOW)).toBe(local(7, 15, 45));
    expect(parseResetTime('resets 12pm', NOW)).toBe(local(7, 12));
    expect(parseResetTime('resets Wed 9am', NOW)).toBe(local(14, 9));
  });

  it('does not take a bare number for a time', () => {
    expect(parseResetTime('resets 5', NOW)).toBeNull();
    expect(parseResetTime('resets 13pm', NOW)).toBeNull();
    expect(parseResetTime('no reset here', NOW)).toBeNull();
  });

  it('accepts seconds and milliseconds', () => {
    expect(toEpochMs(1791370800)).toBe(1791370800_000);
    expect(toEpochMs(1791370800_000)).toBe(1791370800_000);
    expect(toEpochMs(0)).toBeNull();
    expect(toEpochMs(undefined)).toBeNull();
  });
});

describe('usage reports', () => {
  it('stops on a rejected window with its reset time', () => {
    expect(
      limitFromRateLimit(
        { status: 'rejected', rateLimitType: 'five_hour', resetsAt: 1791370800 },
        'subscription',
      ),
    ).toEqual({ kind: 'five_hour', resetsAt: 1791370800_000 });
    expect(limitFromRateLimit({ status: 'rejected', rateLimitType: 'seven_day' }, 'apiKey')).toEqual({
      kind: 'seven_day',
      resetsAt: null,
    });
  });

  it('stops before paid extra usage on the subscription, not with an API key', () => {
    const info = { status: 'allowed', isUsingOverage: true, resetsAt: 1791370800 } as const;
    expect(limitFromRateLimit(info, 'subscription')).toEqual({ kind: 'overage', resetsAt: 1791370800_000 });
    expect(limitFromRateLimit(info, 'apiKey')).toBeNull();
  });

  it('lets the agent go on while the window allows it', () => {
    expect(
      limitFromRateLimit(
        { status: 'allowed_warning', rateLimitType: 'five_hour', utilization: 0.92 },
        'subscription',
      ),
    ).toBeNull();
  });

  it('reports usage as a percentage', () => {
    expect(
      quotaFromRateLimit({ status: 'allowed_warning', rateLimitType: 'five_hour', utilization: 0.92 }, NOW),
    ).toEqual({ window: 'five_hour', utilization: 92, resetsAt: null, status: 'allowed_warning', at: NOW });
    expect(quotaFromRateLimit({ status: 'allowed', utilization: 40 }, NOW).utilization).toBe(40);
  });
});

describe('agent environment by sign-in mode', () => {
  const source = {
    PATH: '/bin',
    HOME: '/home/me',
    ANTHROPIC_API_KEY: 'sk-ant-x',
    anthropic_auth_token: 'tok',
    CLAUDE_CODE_OAUTH_TOKEN: 'oauth',
    CLAUDE_CONFIG_DIR: '/home/me/.claude-work',
  };

  it('withholds API credentials on the subscription so they cannot bill tokens', () => {
    const env = agentEnv(source, {}, 'subscription');
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.anthropic_auth_token).toBeUndefined();
    // The subscription login itself still reaches the agent.
    expect(env.HOME).toBe('/home/me');
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe('oauth');
    expect(env.CLAUDE_CONFIG_DIR).toBe('/home/me/.claude-work');
    // Not even through the runner's extra environment.
    expect(
      agentEnv(source, { ANTHROPIC_API_KEY: 'again' }, 'subscription').ANTHROPIC_API_KEY,
    ).toBeUndefined();
  });

  it('keeps the agents off paid cloud providers on the subscription', () => {
    const cloud = {
      ...source,
      CLAUDE_CODE_USE_BEDROCK: '1',
      AWS_ACCESS_KEY_ID: 'a',
      CLAUDE_CODE_USE_VERTEX: '1',
    };
    const env = agentEnv(cloud, {}, 'subscription');
    expect(env.CLAUDE_CODE_USE_BEDROCK).toBeUndefined();
    expect(env.CLAUDE_CODE_USE_VERTEX).toBeUndefined();
    expect(env.AWS_ACCESS_KEY_ID).toBeUndefined();
    expect(agentEnv(cloud, {}, 'apiKey').AWS_ACCESS_KEY_ID).toBe('a');
  });

  it('passes the API key in API key mode', () => {
    expect(agentEnv(source, {}, 'apiKey').ANTHROPIC_API_KEY).toBe('sk-ant-x');
  });
});
