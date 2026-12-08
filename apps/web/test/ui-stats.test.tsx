import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MINUTES_PER_WEEK, createWorld, emptyUsage, usageDay } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import { App } from '../src/App';
import { i18n } from '../src/i18n';
import { WORLD_KEY } from '../src/state/backend';
import { averageDay, lastDays, ownRuns, weeks } from '../src/state/stats';
import { useGame } from '../src/state/store';
import { ChartCard } from '../src/ui/kit/ChartCard';
import { ColumnChart } from '../src/ui/kit/ColumnChart';
import { formatCompact, formatUsdTick, niceScale } from '../src/ui/kit/format';
import { percent } from '../src/ui/kit/ShareBar';

vi.mock('../src/ui/OfficeCanvas', () => ({ OfficeCanvas: () => null, getScene: () => null }));

const DAY = 86_400_000;
const NOW = Date.parse('2026-10-11T12:00:00Z');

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
});

describe('chart numbers', () => {
  it('the value axis is round, in two to four steps', () => {
    expect(niceScale(7, { integer: true })).toEqual({ top: 8, ticks: [0, 2, 4, 6, 8] });
    expect(niceScale(1, { integer: true })).toEqual({ top: 1, ticks: [0, 1] });
    expect(niceScale(2.9).top).toBe(3);
    expect(niceScale(0).ticks.length).toBeGreaterThan(1);
    expect(niceScale(Number.NaN).top).toBeGreaterThan(0);
  });

  it('writes money ticks, big counts and shares the short way', () => {
    expect(formatUsdTick(0)).toBe('$0');
    expect(formatUsdTick(0.25)).toBe('$0.25');
    expect(formatCompact(1234, 'en')).toBe('1,234');
    // ICU versions write the thousands as «K» or «k».
    expect(formatCompact(12_300, 'en')).toMatch(/^12\.3k$/i);
    expect(percent(1, 3)).toBe('33%');
    expect(percent(1, 500)).toBe('<1%');
    expect(percent(0, 0)).toBe('—');
  });
});

describe('statistics data', () => {
  it('weeks are the steps between the running totals', () => {
    const w = (n: number, tasksDone: number, bugs: number) => ({
      at: n * MINUTES_PER_WEEK,
      tasksDone,
      bugs,
      costUsd: 0,
    });
    expect(weeks([w(1, 2, 1), w(2, 5, 1), w(3, 9, 4)])).toEqual([
      { week: 1, done: 2, total: 2, bugs: 1 },
      { week: 2, done: 3, total: 5, bugs: 0 },
      { week: 3, done: 4, total: 9, bugs: 3 },
    ]);
  });

  it('days run up to today with quiet days as zeros, and a young office is not averaged over days before it', () => {
    const usage = (costUsd: number) => ({ ...emptyUsage(), costUsd, runs: 1 });
    const daily = [
      { day: usageDay(NOW - 2 * DAY), usage: usage(3) },
      { day: usageDay(NOW), usage: usage(1.5) },
    ];
    const days = lastDays(daily, 30, NOW);
    // Never fewer than a week, today last.
    expect(days).toHaveLength(7);
    expect(days.at(-1)!.day).toBe(usageDay(NOW));
    expect(days.at(-2)!.usage.costUsd).toBe(0);
    // Three days since the first in the ledger: (3 + 0 + 1.5) / 3.
    expect(averageDay(daily, 30, NOW)).toEqual({ costUsd: 1.5, days: 3 });
    expect(averageDay([], 30, NOW)).toEqual({ costUsd: 0, days: 0 });
  });

  it("the agents' runs leave out the assistant's conversations", () => {
    const world = createWorld({ seed: 1, companyName: 'X' });
    world.stats.usage = { ...emptyUsage(), runs: 10, turns: 50 };
    world.stats.founder = { ...emptyUsage(), runs: 3, turns: 4 };
    expect(ownRuns(world)).toEqual({ runs: 7, turns: 46 });
  });
});

describe('ColumnChart', () => {
  const points = [
    { key: 'a', axis: 'Н1', title: 'Неделя 1', values: [2, 1] },
    { key: 'b', axis: 'Н2', title: 'Неделя 2', values: [4, 0] },
  ];
  const series = [
    { id: 'done', label: 'задач', color: 'var(--viz-1)' },
    { id: 'bugs', label: 'багов', color: 'var(--viz-2)' },
  ];

  it('the keyboard walks the points and the tooltip lists every series and the total', () => {
    render(
      <ColumnChart label="Неделя" series={series} points={points} format={String} integer testId="chart" />,
    );
    const chart = screen.getByTestId('chart');
    expect(chart.querySelector('.chart-tip')).toBeNull();
    act(() => chart.focus());
    // Focus starts at the latest point.
    expect(chart.querySelector('.chart-tip')!.textContent).toBe('Неделя 24задач0багов4Всего');
    fireEvent.keyDown(chart, { key: 'ArrowLeft' });
    expect(chart.querySelector('.chart-tip')!.textContent).toBe('Неделя 12задач1багов3Всего');
    // The lit column stands out, the other steps back.
    expect(chart.querySelectorAll('.chart__col.is-dim')).toHaveLength(1);
    act(() => chart.blur());
    expect(chart.querySelector('.chart-tip')).toBeNull();
  });

  it('a value below zero hangs under the zero line, which the axis names', () => {
    const week = (key: string, v: number) => ({ key, axis: key, title: key, values: [v] });
    render(
      <ColumnChart
        label="Неделя"
        series={[series[0]!]}
        points={[week('a', 3), week('b', -1)]}
        format={String}
        integer
        testId="chart"
      />,
    );
    const chart = screen.getByTestId('chart');
    const [up, down] = [...chart.querySelectorAll('.chart__col path')].map((p) => p.getAttribute('d')!);
    const baseY = Number(chart.querySelector('.chart__base')!.getAttribute('y1'));
    // Both columns stand on the zero line: one rises above it, the other hangs below.
    const reach = (d: string) => Number(/^M[\d.]+,[\d.]+V([\d.]+)/.exec(d)![1]);
    expect(up).toMatch(new RegExp(`^M[\\d.]+,${baseY}V.*V${baseY}Z$`));
    expect(down).toMatch(new RegExp(`^M[\\d.]+,${baseY}V.*V${baseY}Z$`));
    expect(reach(up!)).toBeLessThan(baseY);
    expect(reach(down!)).toBeGreaterThan(baseY);
    // The axis keeps its round steps on both sides of zero.
    expect([...chart.querySelectorAll('.chart__tick')].map((n) => n.textContent)).toEqual([
      '-2',
      '0',
      '2',
      '4',
      'a',
      'b',
    ]);
  });

  it('a chart card turns its chart into a table and back', () => {
    render(
      <ChartCard icon="week" title="Задачи" table={{ columns: ['Неделя', 'Задач'], rows: [['Н1', '2']] }}>
        <p data-testid="plot">plot</p>
      </ChartCard>,
    );
    const toggle = screen.getByRole('button', { name: 'Показать числами' });
    fireEvent.click(toggle);
    expect(screen.queryByTestId('plot')).toBeNull();
    expect(screen.getByRole('table').textContent).toContain('Н1');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Показать графиком' }));
    expect(screen.getByTestId('plot')).toBeTruthy();
  });
});

describe('the statistics dialog', () => {
  function open(world: World) {
    render(<App />);
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world });
      useGame.getState().openPanel('stats');
    });
  }
  const tabs = () =>
    [...document.querySelectorAll('[data-testid^="stats-tab-"]')].map((b) => b.getAttribute('data-testid'));

  it('the demo has releases, a repository has spending, and one tab shows at a time', () => {
    const demo = createWorld({ seed: 4, companyName: 'X' });
    open(demo);
    expect(tabs()).toEqual(['stats-tab-overview', 'stats-tab-work', 'stats-tab-releases', 'stats-tab-team']);
    cleanup();
    open({ ...demo, settings: { ...demo.settings, mode: 'real' } });
    expect(tabs()).toEqual(['stats-tab-overview', 'stats-tab-work', 'stats-tab-spending', 'stats-tab-team']);
    const daily = () =>
      document
        .querySelector<HTMLElement>('[data-testid="stats-daily"]')!
        .closest<HTMLElement>('[role="tabpanel"]')!;
    expect(daily().hidden).toBe(true);
    fireEvent.click(document.querySelector('[data-testid="stats-tab-spending"]')!);
    expect(daily().hidden).toBe(false);
  });

  it('spending on a repository is what the ledger holds: the limit line, the days and the token kinds', () => {
    const base = createWorld({ seed: 5, companyName: 'X' });
    const today = { ...emptyUsage(), costUsd: 1.25, runs: 3, inputTokens: 1000, outputTokens: 400 };
    // Signed in with a key: on the subscription a dollar limit holds nothing and draws no line.
    const world: World = {
      ...base,
      settings: { ...base.settings, mode: 'real', agents: { ...base.settings.agents, auth: 'apiKey' } },
      budget: { ...base.budget, dailyUsd: 2 },
      stats: {
        ...base.stats,
        costUsd: 1.25,
        usage: today,
        daily: [{ day: usageDay(Date.now()), usage: today }],
      },
    };
    open(world);
    fireEvent.click(document.querySelector('[data-testid="stats-tab-spending"]')!);
    const card = document.querySelector('[data-testid="stats-daily"]')!;
    expect(card.querySelector('.chart__limit')!.textContent).toBe('лимит $2.00');
    fireEvent.click(card.querySelector('[data-testid="stats-metric-tokens"]')!);
    expect(card.querySelectorAll('.chart-legend__item')).toHaveLength(4);
    expect(document.querySelector('[data-testid="stats-token-mix"]')!.textContent).toMatch(
      /Ввод1\s000\s?71%Вывод400\s?29%/,
    );
  });
});
