import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { createWorld } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import { i18n, tAgentLog, tEvent } from '../src/i18n';
import { useReadiness } from '../src/state/readiness';
import { useGame } from '../src/state/store';
import { LimitBanner, QuotaChip, formatResume } from '../src/ui/LimitBanner';

function realWorld(): World {
  return createWorld({ seed: 1, settings: { mode: 'real', repoPath: '/r', repoName: 'r', runner: 'sdk' } });
}

beforeEach(async () => {
  await i18n.changeLanguage('ru');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('limit banner', () => {
  it('says what ran out, when work carries on, and wakes the agents on request', () => {
    const send = vi.fn();
    useGame.setState({ send });
    const world = realWorld();
    const resumeAt = new Date(2026, 9, 7, 15, 46).getTime();
    world.agentPause = { kind: 'five_hour', resumeAt, exact: true, since: resumeAt - 3600_000, detail: null };
    vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 9, 7, 12, 0).getTime());
    const { getByTestId } = render(<LimitBanner world={world} />);
    const banner = getByTestId('limit-banner');
    expect(banner.textContent).toContain('лимит на 5 часов');
    expect(banner.textContent).toContain('продолжат сами в 15:46');
    act(() => {
      fireEvent.click(getByTestId('limit-wake'));
    });
    expect(send).toHaveBeenCalledWith({ type: 'wake_agents' });
  });

  it('tells how to sign in when the login is missing', () => {
    const world = realWorld();
    world.agentPause = {
      kind: 'auth',
      resumeAt: Date.now() + 120_000,
      exact: false,
      since: Date.now(),
      detail: null,
    };
    const { getByTestId, queryByTestId } = render(<LimitBanner world={world} />);
    expect(getByTestId('limit-banner').textContent).toContain(
      'Нажмите «Войти в Claude» и войдите в браузере',
    );
    expect(getByTestId('limit-banner').textContent).toContain('проверят снова');
    expect(queryByTestId('limit-detail')).toBeNull();
    // The sign-in itself runs on the «Readiness» screen, without a terminal.
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    act(() => {
      fireEvent.click(getByTestId('limit-sign-in'));
    });
    expect(useReadiness.getState().open).toBe(true);
    act(() => useReadiness.getState().hide());
  });

  it('shows what Claude said, so the owner knows why the agents wait', () => {
    const world = realWorld();
    const detail = 'Failed to authenticate: OAuth session expired and could not be refreshed';
    world.agentPause = {
      kind: 'auth',
      resumeAt: Date.now() + 120_000,
      exact: false,
      since: Date.now(),
      detail,
    };
    const { getByTestId } = render(<LimitBanner world={world} />);
    expect(getByTestId('limit-detail').textContent).toBe(`Claude пишет: «${detail}»`);
  });

  it('stays hidden without a pause or outside real mode', () => {
    const world = realWorld();
    expect(render(<LimitBanner world={world} />).container.textContent).toBe('');
    const sim = createWorld({ seed: 1 });
    sim.agentPause = { kind: 'seven_day', resumeAt: Date.now() + 1, exact: true, since: 0, detail: null };
    expect(render(<LimitBanner world={sim} />).container.textContent).toBe('');
  });

  it('formats the resume time by distance', () => {
    const now = new Date(2026, 9, 7, 10, 0).getTime();
    expect(formatResume(new Date(2026, 9, 7, 15, 45).getTime(), now, 'ru')).toBe('15:45');
    expect(formatResume(new Date(2026, 9, 12, 0, 0).getTime(), now, 'en')).toMatch(/^Mon /);
    expect(formatResume(new Date(2026, 9, 20, 9, 0).getTime(), now, 'en')).toMatch(/Oct/);
  });
});

describe('quota chip', () => {
  it('shows the used share of the window', () => {
    const world = realWorld();
    world.agentQuota = {
      window: 'five_hour',
      utilization: 85,
      resetsAt: null,
      status: 'allowed_warning',
      at: 1,
    };
    const { getByTestId } = render(<QuotaChip world={world} />);
    expect(getByTestId('quota-chip').textContent).toContain('Лимит 5 ч: 85%');
    expect(getByTestId('quota-chip').className).toContain('chip--quota-high');
  });

  it('hides a report from a window that has reset since', () => {
    const world = realWorld();
    world.agentQuota = {
      window: 'five_hour',
      utilization: 100,
      resetsAt: Date.now() - 1000,
      status: 'rejected',
      at: 1,
    };
    expect(render(<QuotaChip world={world} />).container.textContent).toBe('');
  });

  it('is hidden until Claude reports usage', () => {
    expect(render(<QuotaChip world={realWorld()} />).container.textContent).toBe('');
  });
});

describe('limit lines in the logs', () => {
  it('names the limit in the event log and the task log', () => {
    expect(tAgentLog('paused: seven_day')).toBe('пауза: недельный лимит');
    expect(tEvent(realWorld(), { key: 'ev.agents_paused', params: { limit: 'auth' } })).toContain(
      'нужен вход в Claude',
    );
  });
});
