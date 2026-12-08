import type { Agent, Budget, DailyUsage, Task, Usage, World } from '../types';
import { BALANCE } from '../balance';

/** A usage record with nothing in it yet. */
export function emptyUsage(): Usage {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd: 0,
    turns: 0,
    runs: 0,
  };
}

/** Adds `delta` into `into`, field by field; NaN and negative values are ignored. */
export function addUsage(into: Usage, delta: Partial<Usage>): Usage {
  for (const key of Object.keys(into) as (keyof Usage)[]) {
    const value = delta[key];
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) into[key] += value;
  }
  return into;
}

/** The calendar day (UTC, `YYYY-MM-DD`) a run should be booked under. */
export function usageDay(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

/**
 * Books one agent run: on the task, on the agent who ran it, in the company totals and in
 * the per-day ledger. Money is charged separately by `spend`, from the same `costUsd`.
 */
export function recordUsage(
  world: World,
  target: { task?: Task | null; agent?: Agent | null; day: string },
  delta: Partial<Usage>,
): void {
  const used = addUsage(emptyUsage(), delta);
  if (used.runs === 0 && Object.values(used).every((v) => v === 0)) return;
  if (target.task) addUsage(target.task.usage, used);
  if (target.agent) addUsage(target.agent.usage, used);
  addUsage(world.stats.usage, used);
  const ledger = world.stats.daily;
  let entry: DailyUsage | undefined = ledger.at(-1);
  if (!entry || entry.day !== target.day) {
    entry = ledger.find((e) => e.day === target.day);
    if (!entry) {
      entry = { day: target.day, usage: emptyUsage() };
      ledger.push(entry);
      ledger.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
      while (ledger.length > BALANCE.maxDailyUsage) ledger.shift();
    }
  }
  addUsage(entry.usage, used);
}

/** What the agents consumed today (UTC), from the per-day ledger; empty when nothing yet. */
export function usageToday(world: World, nowMs: number): Usage {
  const day = usageDay(nowMs);
  return world.stats.daily.find((e) => e.day === day)?.usage ?? emptyUsage();
}

/** Every token of a usage record added up: input, output, cache reads and cache writes. */
export function totalTokens(usage: Usage): number {
  return usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
}

/**
 * Whether the daily limit in dollars counts. On the Claude subscription no money is charged per
 * token (the dollars are an estimate at API rates, or nothing at all), so only the token limit
 * holds the agents back there; the dollar limit is kept for when the office signs in with a key.
 */
export function usdLimitApplies(world: World): boolean {
  return world.settings.agents.auth !== 'subscription';
}

/** Which daily limit today's usage has reached, if any (`usd` wins when both are). */
export function budgetReached(world: World, nowMs: number): 'usd' | 'tokens' | null {
  const dailyUsd = usdLimitApplies(world) ? world.budget.dailyUsd : null;
  const { dailyTokens } = world.budget;
  if (dailyUsd === null && dailyTokens === null) return null;
  const today = usageToday(world, nowMs);
  if (dailyUsd !== null && today.costUsd >= dailyUsd) return 'usd';
  if (dailyTokens !== null && totalTokens(today) >= dailyTokens) return 'tokens';
  return null;
}

/** The start of the next calendar day (UTC) after `nowMs`, ms since the epoch: when a daily budget is fresh again. */
export function nextUtcMidnight(nowMs: number): number {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

/** A limit as the office may set it: a finite positive number, or null for none. */
export function normalizeLimit(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/** Applies a budget change; fields left undefined keep their value. */
export function setBudget(world: World, change: Partial<Budget>): Budget {
  if (change.dailyUsd !== undefined) world.budget.dailyUsd = normalizeLimit(change.dailyUsd);
  if (change.dailyTokens !== undefined)
    world.budget.dailyTokens = normalizeLimit(
      change.dailyTokens === null ? null : Math.floor(change.dailyTokens),
    );
  return world.budget;
}

/**
 * What starting over keeps of the old office: its daily limits, today's spend against them (the
 * new company's totals start from it) and a pause in force. Neither the money spent today nor the account's usage limits reset with a
 * new company, so a new game must not lift them.
 */
export function carryLimits(from: World, to: World, nowMs: number): void {
  to.budget = { ...from.budget };
  const day = usageDay(nowMs);
  const today = from.stats.daily.find((e) => e.day === day);
  if (today) {
    to.stats.daily = [{ day: today.day, usage: { ...today.usage } }];
    // The totals start from today's spend too, so "today" is never more than "in all".
    to.stats.usage = { ...today.usage };
    to.stats.costUsd = today.usage.costUsd;
  }
  if (from.agentPause) to.agentPause = { ...from.agentPause };
}
