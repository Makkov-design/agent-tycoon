import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { createTask, createWorld } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import { App } from '../src/App';
import { i18n } from '../src/i18n';
import { WORLD_KEY } from '../src/state/backend';
import { useNotify } from '../src/state/notify';
import { useGame } from '../src/state/store';
import { UI_KEY, useUi } from '../src/state/ui';
import { VISIT_KEY, loadVisit, saveVisit } from '../src/state/visit';

vi.mock('../src/ui/OfficeCanvas', () => ({ OfficeCanvas: () => null, getScene: () => null }));

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const $$ = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];

function click(el: Element | null): void {
  if (!el) throw new Error('nothing to click');
  act(() => {
    fireEvent.click(el);
  });
}

/** A repository office where «Add a dark theme» got done (with a PR) and a check failed meanwhile. */
function nightWorld(): { world: World; taskId: string; subId: string } {
  const base = createWorld({ seed: 21, companyName: 'X' });
  const real: World = { ...base, settings: { ...base.settings, mode: 'real' } };
  const task = createTask(real, { title: 'Add a dark theme' });
  const dev = real.agents.find((a) => a.role === 'developer') ?? real.agents[0]!;
  const sub = {
    ...task,
    id: `${task.id}-1`,
    parentId: task.id,
    title: 'Colour tokens',
    role: 'developer' as const,
    status: 'done' as const,
    assigneeId: dev.id,
    reworks: 1,
    costUsd: 0.4,
    files: [{ path: 'src/theme.ts', status: 'modified' as const, additions: 12, deletions: 3 }],
  };
  const start = (base.log.at(-1)?.id ?? 0) + 1;
  const world: World = {
    ...real,
    tasks: [
      ...real.tasks.map((t) =>
        t.id === task.id
          ? {
              ...t,
              status: 'done' as const,
              prUrl: 'https://github.com/o/r/pull/7',
              costUsd: 0.4,
              completedAt: t.createdAt + 90,
            }
          : t,
      ),
      sub,
    ],
    log: [
      ...real.log,
      { id: start, at: 0, kind: 'check_failed', key: 'ev.check_failed', taskId: sub.id, agentId: dev.id },
      { id: start + 1, at: 0, kind: 'task_done', key: 'ev.task_done', taskId: task.id },
    ],
    stats: { ...real.stats, costUsd: real.stats.costUsd + 0.4 },
  };
  localStorage.setItem(
    VISIT_KEY,
    JSON.stringify({ seed: world.seed, eventId: start - 1, costUsd: real.stats.costUsd }),
  );
  return { world, taskId: task.id, subId: sub.id };
}

beforeEach(async () => {
  await i18n.changeLanguage('ru');
  localStorage.removeItem(WORLD_KEY);
  localStorage.removeItem(UI_KEY);
  localStorage.removeItem(VISIT_KEY);
  vi.stubEnv('VITE_BACKEND', 'local');
  useGame.setState({
    world: null,
    onboarding: false,
    panel: null,
    celebrate: null,
    tour: null,
    selectedAgentId: null,
  });
  useUi.setState({
    docks: { team: true, tasks: true, feed: false },
    selectedTaskId: null,
    queueOpen: false,
    guide: null,
  });
  useNotify.setState({ toasts: [], card: null, queue: [] });
});

afterEach(() => {
  cleanup();
  useGame.getState().disconnect();
  localStorage.removeItem(WORLD_KEY);
  localStorage.removeItem(UI_KEY);
  localStorage.removeItem(VISIT_KEY);
  vi.unstubAllEnvs();
});

function open(): ReturnType<typeof nightWorld> {
  render(<App />);
  const made = nightWorld();
  act(() => {
    useGame.getState().disconnect();
    useGame.setState({ world: made.world });
  });
  return made;
}

describe('while you were away', () => {
  it('shows what got done, what went wrong and what it cost since the last visit', () => {
    open();
    expect($('.modal__card--away')!.textContent).toContain('Пока вас не было');
    expect($('[data-testid="away-lead"]')!.textContent).toBe('Событий в офисе: 2');
    const scores = $('[data-testid="away-scores"]')!.textContent!;
    expect(scores).toContain('Готово1');
    expect(scores).toContain('Проблемы1');
    expect(scores).toContain('$0.40');
    expect($$('[data-testid="away-finished"]')[0]!.textContent).toContain('Add a dark theme');
    expect($$('[data-testid="away-problem"]')[0]!.textContent).toContain('Проверка не прошла');
  });

  it('closing it moves the visit on, so it does not come back for the same events', () => {
    const { world } = open();
    click($('[data-testid="away-close"]'));
    expect($('.modal__card--away')).toBeNull();
    expect(loadVisit(world)?.eventId).toBe(world.log.at(-1)!.id);
  });

  it('opens the task report: cost, reworks, checks and who did what', () => {
    const { taskId } = open();
    click($('.away__row button'));
    expect(useUi.getState().selectedTaskId).toBe(taskId);
    expect(useUi.getState().taskTab).toBe('report');
    const report = $('[data-testid="task-report"]')!;
    expect(report.textContent).toContain('$0.40');
    expect($('[data-testid="report-reworks"]')!.textContent).toBe('1');
    const sub = $$('[data-testid="report-subtask"]')[0]!.textContent!;
    expect(sub).toContain('Colour tokens');
    expect(sub).toContain('+12');
  });

  it("does not guess QA's reworks once the log lost the owner's rounds", () => {
    render(<App />);
    const { world, taskId } = nightWorld();
    const sentBack: World = {
      ...world,
      tasks: world.tasks.map((t) => (t.id === taskId ? { ...t, reworks: 1 } : t)),
    };
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world: sentBack });
    });
    act(() => useUi.getState().openTask(taskId, 'report'));
    expect($('[data-testid="report-reworks"]')!.textContent).toBe('—');
    expect($('[data-testid="task-report"]')!.textContent).toContain('QA: —, вы: 1');
  });

  it('keeps each office its own last visit', () => {
    const { world } = nightWorld();
    const other: World = { ...world, seed: world.seed + 1 };
    saveVisit(world, { eventId: 5, costUsd: 1 });
    saveVisit(other, { eventId: 9, costUsd: 2 });
    expect(loadVisit(world)).toEqual({ eventId: 5, costUsd: 1 });
    expect(loadVisit(other)).toEqual({ eventId: 9, costUsd: 2 });
  });

  it('a first visit shows nothing and remembers where the owner is', () => {
    render(<App />);
    const { world } = nightWorld();
    localStorage.removeItem(VISIT_KEY);
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world });
    });
    expect($('.modal__card--away')).toBeNull();
    expect(localStorage.getItem(VISIT_KEY)).not.toBeNull();
  });
});
