import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENT_LIMITS, AUTH_MODES, DEFAULT_SERVER_PORT, EFFORTS, withinLimit } from '@agent-tycoon/shared';
import type { AgentSettings, AuthMode } from '@agent-tycoon/shared';

export type ModeSetting = 'auto' | 'sim' | 'real';
export type RunnerSetting = 'sdk' | 'fake';

export interface ServerConfig {
  port: number;
  host: string;
  /** The access token required from every client; needed when `host` is not loopback. */
  token: string | null;
  /** Browser origins other than the server's own that may use it (`AGENT_TYCOON_ALLOWED_ORIGINS`). */
  allowedOrigins: string[];
  dataDir: string;
  /** `auto` picks `real` when a repository is configured, otherwise `sim`. */
  mode: ModeSetting;
  /** Local git repository the agents work on (real mode). */
  repoPath: string | null;
  runner: RunnerSetting;
  maxParallel: number;
  /** How agents sign in to Claude: the subscription login of Claude Code, or ANTHROPIC_API_KEY. */
  auth: AuthMode;
  model: string;
  effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  /** Spending cap per agent job, in USD. */
  maxBudgetUsd: number;
  push: boolean;
  openPr: boolean;
  debug: boolean;
  /** Directory with the built web app to serve; empty disables static serving. */
  webDir: string | null;
  /** Agent settings given explicitly in the environment; they win over what was saved from the UI. */
  agentOverrides: Partial<AgentSettings>;
  /** The runner was chosen explicitly in the environment. */
  runnerFromEnv: boolean;
}

function flag(value: string | undefined, fallback = false): boolean {
  if (value === undefined || value === '') return fallback;
  return !/^(0|false|no|off)$/i.test(value);
}

function oneOf<T extends string>(value: string | undefined, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

/** The web app's production build inside the monorepo, next to this package. */
function defaultWebDir(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '../../web/dist');
}

/** A TCP port from the environment; anything that is not one falls back to the default, with a warning. */
function port(value: string | undefined): number {
  if (value === undefined || value.trim() === '') return DEFAULT_SERVER_PORT;
  const n = Number(value);
  if (Number.isInteger(n) && n >= 0 && n <= 65535) return n;
  console.warn(`PORT=${value} is not a valid port; using ${DEFAULT_SERVER_PORT}.`);
  return DEFAULT_SERVER_PORT;
}

/** A number from the environment; NaN when unset or not a number. */
function number(value: string | undefined): number {
  return value?.trim() ? Number(value) : NaN;
}

/** Reads the server configuration from the environment; every value has a sane default. */
export function readConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const repo = env.AGENT_TYCOON_REPO?.trim();
  const config: Omit<ServerConfig, 'agentOverrides' | 'runnerFromEnv'> = {
    port: port(env.PORT),
    host: env.HOST ?? '127.0.0.1',
    token: env.AGENT_TYCOON_TOKEN?.trim() || null,
    allowedOrigins: (env.AGENT_TYCOON_ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((o) => o.trim().toLowerCase().replace(/\/+$/, ''))
      .filter(Boolean),
    dataDir: resolve(env.DATA_DIR ?? '.data'),
    mode: oneOf(env.AGENT_TYCOON_MODE, ['auto', 'sim', 'real'] as const, 'auto'),
    repoPath: repo ? resolve(repo) : null,
    runner: oneOf(env.AGENT_TYCOON_RUNNER, ['sdk', 'fake'] as const, 'sdk'),
    maxParallel: Math.round(withinLimit(number(env.AGENT_TYCOON_MAX_PARALLEL), AGENT_LIMITS.maxParallel, 2)),
    auth: oneOf(env.AGENT_TYCOON_AUTH, AUTH_MODES, 'subscription'),
    model: env.AGENT_TYCOON_MODEL?.trim() || 'claude-opus-5-5',
    effort: oneOf(env.AGENT_TYCOON_EFFORT, EFFORTS, 'high'),
    maxBudgetUsd: withinLimit(number(env.AGENT_TYCOON_MAX_BUDGET_USD), AGENT_LIMITS.maxBudgetUsd, 5),
    push: flag(env.AGENT_TYCOON_PUSH),
    openPr: flag(env.AGENT_TYCOON_PR),
    debug: flag(env.AGENT_TYCOON_DEBUG),
    webDir: env.WEB_DIR === '' ? null : resolve(env.WEB_DIR ?? defaultWebDir()),
  };
  const set = (name: string) => Boolean(env[name]?.trim());
  const agentOverrides: Partial<AgentSettings> = {};
  if (set('AGENT_TYCOON_AUTH')) agentOverrides.auth = config.auth;
  if (set('AGENT_TYCOON_MODEL')) agentOverrides.model = config.model;
  if (set('AGENT_TYCOON_EFFORT')) agentOverrides.effort = config.effort;
  if (set('AGENT_TYCOON_MAX_BUDGET_USD')) agentOverrides.maxBudgetUsd = config.maxBudgetUsd;
  if (set('AGENT_TYCOON_MAX_PARALLEL')) agentOverrides.maxParallel = config.maxParallel;
  if (set('AGENT_TYCOON_PUSH')) agentOverrides.push = config.push;
  if (set('AGENT_TYCOON_PR')) agentOverrides.openPr = config.openPr;
  return { ...config, agentOverrides, runnerFromEnv: set('AGENT_TYCOON_RUNNER') };
}
