import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { createWorld } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import { App } from '../src/App';
import { i18n } from '../src/i18n';
import { WORLD_KEY } from '../src/state/backend';
import { useGame } from '../src/state/store';
import { QuotaChip } from '../src/ui/LimitBanner';
import type * as LimitBanner from '../src/ui/LimitBanner';

vi.mock('../src/ui/OfficeCanvas', () => ({ OfficeCanvas: () => null, getScene: () => null }));

// The top bar renders the quota chip on each of its own renders, so the chip counts them.
const topBarRenders = vi.hoisted(() => ({ count: 0 }));
vi.mock('../src/ui/LimitBanner', async (original) => {
  const actual = await original<typeof LimitBanner>();
  return {
    ...actual,
    QuotaChip: (props: Parameters<typeof actual.QuotaChip>[0]) => {
      topBarRenders.count++;
      return actual.QuotaChip(props);
    },
  };
});

beforeEach(async () => {
  await i18n.changeLanguage('ru');
  localStorage.removeItem(WORLD_KEY);
  vi.stubEnv('VITE_BACKEND', 'local');
  useGame.setState({ onboarding: false, panel: null, celebrate: null, tour: null, selectedAgentId: null });
});

afterEach(() => {
  cleanup();
  useGame.getState().disconnect();
  localStorage.removeItem(WORLD_KEY);
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

function setWorld(world: World): void {
  act(() => {
    useGame.getState().disconnect();
    useGame.setState({ world });
  });
}

describe('the top bar and its clock', () => {
  it('the clock ticks without the rest of the top bar re-rendering', () => {
    render(<App />);
    let world = createWorld({ seed: 2, companyName: 'X' });
    setWorld(world);
    const clock = () => document.querySelector('[data-tour="clock"]')?.textContent;
    const before = topBarRenders.count;
    const shown = clock();
    for (let i = 0; i < 5; i++) {
      world = { ...world, clock: { ...world.clock, minutes: world.clock.minutes + 24 * 60 } };
      act(() => useGame.setState({ world }));
    }
    expect(clock()).not.toBe(shown);
    expect(topBarRenders.count).toBe(before);
  });

  it('the quota chip goes away when its window resets, with no change in the world', () => {
    vi.useFakeTimers();
    const now = Date.now();
    const base = createWorld({ seed: 2, companyName: 'X' });
    const world: World = {
      ...base,
      settings: { ...base.settings, mode: 'real' },
      agentQuota: {
        window: 'five_hour',
        utilization: 100,
        resetsAt: now + 60_000,
        status: 'rejected',
        at: now,
      },
    };
    render(<QuotaChip world={world} />);
    expect(document.querySelector('[data-testid="quota-chip"]')).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(61_000);
    });
    expect(document.querySelector('[data-testid="quota-chip"]')).toBeNull();
  });
});
