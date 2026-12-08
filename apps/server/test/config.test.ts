import { describe, expect, it } from 'vitest';
import { AGENT_LIMITS, ClientMessage } from '@agent-tycoon/shared';
import { readConfig } from '../src/config';

describe('server config', () => {
  it('keeps agent settings from the environment within the limits the settings form accepts', () => {
    const config = (env: Record<string, string>) => readConfig(env);
    expect(config({}).maxBudgetUsd).toBe(5);
    expect(config({}).maxParallel).toBe(2);
    // A zero no longer turns silently into the default; it is the smallest value allowed.
    expect(config({ AGENT_TYCOON_MAX_BUDGET_USD: '0' }).maxBudgetUsd).toBe(AGENT_LIMITS.maxBudgetUsd.min);
    expect(config({ AGENT_TYCOON_MAX_BUDGET_USD: '1.2' }).maxBudgetUsd).toBe(1.2);
    expect(config({ AGENT_TYCOON_MAX_BUDGET_USD: 'lots' }).maxBudgetUsd).toBe(5);
    expect(config({ AGENT_TYCOON_MAX_PARALLEL: '12' }).maxParallel).toBe(AGENT_LIMITS.maxParallel.max);
    expect(config({ AGENT_TYCOON_MAX_PARALLEL: '0' }).maxParallel).toBe(AGENT_LIMITS.maxParallel.min);
    // Whatever the environment gives passes the settings dialog's own message unchanged.
    const extreme = config({ AGENT_TYCOON_MAX_BUDGET_USD: '5000', AGENT_TYCOON_MAX_PARALLEL: '99' });
    const configure = {
      type: 'configure',
      maxBudgetUsd: extreme.maxBudgetUsd,
      maxParallel: extreme.maxParallel,
    };
    expect(ClientMessage.safeParse(configure).success).toBe(true);
  });
});
