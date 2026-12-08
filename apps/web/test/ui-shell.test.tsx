import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { createWorld, emptyUsage } from '@agent-tycoon/shared';
import type { AgentLogEntry, GameEvent, World } from '@agent-tycoon/shared';
import { App } from '../src/App';
import { i18n } from '../src/i18n';
import { WORLD_KEY } from '../src/state/backend';
import { costSpent, costToday, taskDetails, taskUsage } from '../src/state/details';
import { useGame } from '../src/state/store';
import { UI_KEY, applyPanelSizes, useUi } from '../src/state/ui';
import { feedItems, filterFeed } from '../src/ui/Feed';

vi.mock('../src/ui/OfficeCanvas', () => ({ OfficeCanvas: () => null, getScene: () => null }));

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);

function click(selector: string): void {
  const el = $(selector);
  if (!el) throw new Error(`no ${selector}`);
  act(() => {
    fireEvent.click(el);
  });
}

function press(key: string): void {
  act(() => {
    fireEvent.keyDown(document.body, { key });
  });
}

beforeEach(async () => {
  await i18n.changeLanguage('ru');
  localStorage.removeItem(WORLD_KEY);
  localStorage.removeItem(UI_KEY);
  vi.stubEnv('VITE_BACKEND', 'local');
  useGame.setState({ onboarding: false, panel: null, celebrate: null, tour: null, selectedAgentId: null });
  useUi.setState({
    docks: { team: true, tasks: true, feed: false },
    selectedTaskId: null,
    taskTab: 'overview',
    panelSizes: {},
  });
  applyPanelSizes({});
  useUi.getState().setTheme('dark');
});

afterEach(() => {
  cleanup();
  useGame.getState().disconnect();
  localStorage.removeItem(WORLD_KEY);
  localStorage.removeItem(UI_KEY);
  vi.unstubAllEnvs();
});

describe('theme', () => {
  it('starts dark, toggles to light on the button and remembers the choice', () => {
    render(<App />);
    expect(document.documentElement.dataset.theme).toBe('dark');
    click('[data-testid="toggle-theme"]');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(JSON.parse(localStorage.getItem(UI_KEY) ?? '{}').theme).toBe('light');
    press('d');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });
});

describe('panel sizes', () => {
  /** Drags a resize handle by `dx`/`dy` from a panel of `from` pixels (jsdom lays nothing out). */
  function drag(panel: string, from: number, dx: number, dy = 0): void {
    const handle = $(`[data-testid="resize-${panel}"]`);
    if (!handle) throw new Error(`no handle for ${panel}`);
    const box = handle.parentElement!;
    vi.spyOn(box, 'getBoundingClientRect').mockReturnValue({ width: from, height: from } as DOMRect);
    // The office under the feed, 600px tall: the feed may take 450px of it.
    vi.spyOn(box.parentElement!, 'getBoundingClientRect').mockReturnValue({
      width: 700,
      height: 600,
    } as DOMRect);
    handle.setPointerCapture = vi.fn();
    handle.hasPointerCapture = () => true;
    handle.releasePointerCapture = vi.fn();
    act(() => {
      fireEvent.pointerDown(handle, { button: 0, clientX: 500, clientY: 500, pointerId: 1 });
      fireEvent.pointerMove(handle, { clientX: 500 + dx, clientY: 500 + dy, pointerId: 1 });
      fireEvent.pointerUp(handle, { clientX: 500 + dx, clientY: 500 + dy, pointerId: 1 });
    });
  }
  const css = (name: string) => document.documentElement.style.getPropertyValue(name);
  const saved = () => JSON.parse(localStorage.getItem(UI_KEY) ?? '{}').panelSizes;

  it('drags the team dock wider from its right edge and remembers the width', () => {
    render(<App />);
    drag('team', 300, 40);
    expect(useUi.getState().panelSizes.team).toBe(340);
    expect(css('--team-w')).toBe('min(340px, max(35vw, 300px))');
    expect(saved()).toEqual({ team: 340 });
  });

  it('drags the tasks dock wider from its left edge, within its limits', () => {
    render(<App />);
    drag('tasks', 372, 60);
    expect(useUi.getState().panelSizes.tasks).toBe(312);
    drag('tasks', 312, -2000);
    // 35% of jsdom's 1024px window is 358px, under the dock's default width: that is the cap.
    expect(useUi.getState().panelSizes.tasks).toBe(372);
    drag('tasks', 372, 2000);
    expect(useUi.getState().panelSizes.tasks).toBe(300);
  });

  it('drags the open feed taller from its top edge and keeps that height', () => {
    useUi.setState({ docks: { team: true, tasks: true, feed: true } });
    render(<App />);
    expect($('.feed.is-sized')).toBeNull();
    drag('feed', 210, 0, -90);
    expect(useUi.getState().panelSizes.feed).toBe(300);
    expect(css('--feed-h')).toBe('min(300px, max(75%, 220px))');
    expect($('.feed.is-sized')).not.toBeNull();
  });

  it('puts the default size back on a double click and from the keyboard steps', () => {
    render(<App />);
    drag('team', 300, 100);
    const handle = $('[data-testid="resize-team"]')!;
    act(() => {
      fireEvent.doubleClick(handle);
    });
    expect(useUi.getState().panelSizes.team).toBeUndefined();
    expect(css('--team-w')).toBe('');
    expect(saved()).toEqual({});
    vi.spyOn(handle.parentElement!, 'getBoundingClientRect').mockReturnValue({ width: 300 } as DOMRect);
    act(() => {
      fireEvent.keyDown(handle, { key: 'ArrowRight' });
    });
    expect(useUi.getState().panelSizes.team).toBe(316);
  });

  it('never makes a dock narrower when it is dragged wider in a narrow window', () => {
    const width = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 820 });
    try {
      render(<App />);
      // The default under 1280px is 340px, more than 35% of 820px.
      drag('tasks', 340, -50);
      expect(useUi.getState().panelSizes.tasks).toBe(372);
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    }
  });

  it('names its panel for screen readers and resets on Enter', () => {
    render(<App />);
    drag('tasks', 372, 40);
    const handle = $('[data-testid="resize-tasks"]')!;
    expect(handle.getAttribute('aria-label')).toBe('Размер панели «Задачи»');
    act(() => {
      fireEvent.keyDown(handle, { key: 'Enter' });
    });
    expect(useUi.getState().panelSizes.tasks).toBeUndefined();
  });

  it('has no feed handle while the feed is collapsed', () => {
    render(<App />);
    expect($('[data-testid="resize-feed"]')).toBeNull();
    expect($('[data-testid="resize-team"]')).not.toBeNull();
    expect($('[data-testid="resize-tasks"]')).not.toBeNull();
  });
});

describe('docks', () => {
  it('collapse from their close button and reopen from the rail and the keyboard', () => {
    render(<App />);
    expect($('.dock--team')).not.toBeNull();
    click('[data-testid="close-team"]');
    expect($('.dock--team')).toBeNull();
    click('[data-rail="team"]');
    expect($('.dock--team')).not.toBeNull();
    press('z');
    expect($('.dock--tasks')).toBeNull();
    press('z');
    expect($('.dock--tasks')).not.toBeNull();
  });

  it('opens a task card in the tasks dock, switches tabs and goes back with Escape', () => {
    render(<App />);
    click('[data-task]');
    expect($('[data-testid="task-card"]')).not.toBeNull();
    click('[data-tab="changes"]');
    expect(useUi.getState().taskTab).toBe('changes');
    press('Escape');
    expect($('[data-testid="task-card"]')).toBeNull();
    expect($('[data-task]')).not.toBeNull();
  });

  it('opens the tasks dock when a task is opened while it is collapsed', () => {
    render(<App />);
    click('[data-testid="close-tasks"]');
    expect($('.dock--tasks')).toBeNull();
    const id = useGame.getState().world!.tasks[0]!.id;
    act(() => useUi.getState().openTask(id));
    expect($('[data-testid="task-card"]')).not.toBeNull();
  });

  it('shows the agent card over the office for the selected agent and closes it on Escape', () => {
    render(<App />);
    click('[data-agent]');
    expect($('[data-testid="agent-card"]')).not.toBeNull();
    press('Escape');
    expect($('[data-testid="agent-card"]')).toBeNull();
  });

  it('opens the new-task dialog with N, also when the tasks dock is collapsed', () => {
    useUi.setState({ docks: { team: true, tasks: false, feed: false } });
    render(<App />);
    expect($('[data-testid="new-task-title"]')).toBeNull();
    press('n');
    expect($('[data-testid="new-task-title"]')).not.toBeNull();
    expect(useUi.getState().docks.tasks).toBe(true);
    press('Escape');
    expect($('[data-testid="new-task-title"]')).toBeNull();
  });

  it('expands the feed strip from its toggle and with L', () => {
    render(<App />);
    expect($('.feed.is-open')).toBeNull();
    click('[data-testid="feed-toggle"]');
    expect($('.feed.is-open')).not.toBeNull();
    press('l');
    expect($('.feed.is-open')).toBeNull();
  });
});

describe('feed', () => {
  const world: World = createWorld({ seed: 1, companyName: 'X' });
  const event: GameEvent = { id: 1, at: 100, kind: 'task_done', key: 'ev.task_done', params: { task: 'A' } };
  const entry: AgentLogEntry = {
    id: 7,
    taskId: 't1',
    agentId: null,
    at: 50,
    kind: 'tool',
    text: 'Read file',
  };
  const later: AgentLogEntry = { id: 8, taskId: 't1', agentId: null, at: 150, kind: 'error', text: 'failed' };
  const w: World = { ...world, log: [event], agentLog: [entry, later] };

  it('merges game events and the agent log in time order', () => {
    const items = feedItems(w);
    expect(items.map((i) => i.key)).toEqual(['a7', 'e1', 'a8']);
    expect(items[1]!.important).toBe(true);
  });

  it('filters to agents only and to important only', () => {
    const items = feedItems(w);
    expect(filterFeed(items, 'agents').map((i) => i.key)).toEqual(['a7', 'a8']);
    expect(filterFeed(items, 'important').map((i) => i.key)).toEqual(['e1', 'a8']);
  });
});

describe('task details', () => {
  it('gives demo tasks a stand-in set of files once they started and nothing before', () => {
    const world = createWorld({ seed: 2, companyName: 'X' });
    const backlog = world.tasks.find((t) => t.status === 'backlog')!;
    expect(taskDetails(backlog, world).files).toEqual([]);
    const started = { ...backlog, status: 'in_progress' as const, progress: backlog.effort / 2 };
    const details = taskDetails(started, world);
    expect(details.sample).toBe(true);
    expect(details.files.length).toBeGreaterThan(0);
    expect(details.diff).toContain(`+++ b/${details.files[0]!.path}`);
    // Deterministic: the same task always shows the same files.
    expect(taskDetails(started, world)).toEqual(details);
  });

  it('reads the project total and today from the company ledger', () => {
    const world = createWorld({ seed: 4, companyName: 'X' });
    const now = Date.UTC(2026, 9, 7, 12);
    const stats = {
      ...world.stats,
      costUsd: 4.5,
      daily: [
        { day: '2026-10-06', usage: { ...emptyUsage(), costUsd: 3 } },
        { day: '2026-10-07', usage: { ...emptyUsage(), costUsd: 1.5 } },
      ],
    };
    expect(costSpent({ ...world, stats })).toBe(4.5);
    expect(costToday({ ...world, stats }, now)).toBe(1.5);
    expect(costToday({ ...world, stats }, now + 86_400_000)).toBe(0);
  });

  it('reads the server fields of a real task and never invents them', () => {
    const world = createWorld({ seed: 3, companyName: 'X' });
    const real: World = { ...world, settings: { ...world.settings, mode: 'real' } };
    const task = { ...world.tasks[0]!, source: 'user' as const, status: 'done' as const, progress: 1 };
    expect(taskDetails(task, real)).toEqual({ files: [], diff: null, ci: null, usage: null, sample: false });
    const withFields = {
      ...task,
      files: [{ path: 'a.ts', additions: 1, deletions: 0, status: 'added' as const }],
      diff: '--- a/a.ts\n+++ b/a.ts\n+1\n... diff cut at 200 KB (300000 bytes in all)\n',
      ci: { state: 'success' as const, url: 'https://ci.example/1' },
      usage: { ...emptyUsage(), inputTokens: 100, outputTokens: 20, runs: 1 },
    };
    const child = {
      ...world.tasks[1]!,
      parentId: task.id,
      source: 'user' as const,
      usage: { ...emptyUsage(), inputTokens: 50, outputTokens: 5, runs: 2 },
    };
    const details = taskDetails(withFields, { ...real, tasks: [withFields, child] });
    expect(details.files).toHaveLength(1);
    expect(details.ci).toEqual({ state: 'success', url: 'https://ci.example/1' });
    expect(details.usage).toMatchObject({ inputTokens: 150, outputTokens: 25, runs: 3 });
    expect(taskUsage(task, real)).toBeNull();
  });

  it('shows the usage, the CI link and the cut diff of a real task in the card', () => {
    render(<App />);
    const world = useGame.getState().world!;
    const task = {
      ...world.tasks[0]!,
      source: 'user' as const,
      status: 'done' as const,
      progress: 1,
      prUrl: 'https://github.com/x/y/pull/9',
      files: [{ path: 'src/a.ts', additions: 2, deletions: 1, status: 'modified' as const }],
      diff: '--- a/src/a.ts\n+++ b/src/a.ts\n+1\n... diff cut at 200 KB (300000 bytes in all)\n',
      ci: null,
      usage: { ...emptyUsage(), inputTokens: 12_000, outputTokens: 800, runs: 2 },
    };
    act(() => {
      useGame.setState({
        world: { ...world, settings: { ...world.settings, mode: 'real' }, tasks: [task] },
      });
      useUi.getState().openTask(task.id, 'overview');
    });
    expect($('[data-testid="ci-none"]')).not.toBeNull();
    expect($('[data-testid="task-cost"]')?.textContent).toContain('13k');
    expect($('[data-testid="task-cost"]')?.textContent).toContain('2');
    act(() => {
      useGame.setState({
        world: {
          ...useGame.getState().world!,
          tasks: [{ ...task, ci: { state: 'failure', url: 'https://ci.example/9' } }],
        },
      });
    });
    expect($<HTMLAnchorElement>('[data-testid="ci-link"]')?.href).toBe('https://ci.example/9');
    act(() => useUi.getState().openTask(task.id, 'changes'));
    expect($('[data-testid="diff-cut"]')).not.toBeNull();
    expect($('[data-testid="diff"]')?.textContent).not.toContain('diff cut at');
  });

  it('says so when the chosen file fell beyond the cut instead of showing another file', () => {
    render(<App />);
    const world = useGame.getState().world!;
    const task = {
      ...world.tasks[0]!,
      source: 'user' as const,
      status: 'done' as const,
      progress: 1,
      files: [
        { path: 'src/a.ts', additions: 2, deletions: 1, status: 'modified' as const },
        { path: 'src/b.ts', additions: 9, deletions: 0, status: 'added' as const },
      ],
      diff: '--- a/src/a.ts\n+++ b/src/a.ts\n+one\n... diff cut at 200 KB (300000 bytes in all)\n',
    };
    act(() => {
      useGame.setState({
        world: { ...world, settings: { ...world.settings, mode: 'real' }, tasks: [task] },
      });
      useUi.getState().openTask(task.id, 'changes');
    });
    expect($('[data-testid="diff"]')?.textContent).toContain('+one');
    click('[data-file="src/b.ts"]');
    expect($('[data-testid="diff-missing"]')).not.toBeNull();
    expect($('[data-testid="diff"]')?.textContent).not.toContain('+one');
  });
});
