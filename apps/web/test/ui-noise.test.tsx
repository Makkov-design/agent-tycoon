import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { createTask, createWorld, hire } from '@agent-tycoon/shared';
import type { GameEvent, Task, World } from '@agent-tycoon/shared';
import { App } from '../src/App';
import { i18n, tAgentLog } from '../src/i18n';
import { WORLD_KEY } from '../src/state/backend';
import { toastsFor, useNotify } from '../src/state/notify';
import { useGame } from '../src/state/store';
import { useUi } from '../src/state/ui';
import { cutDiff, subtaskFiles, taskDetails } from '../src/state/details';
import { feedItems } from '../src/ui/Feed';
import { PanelBoundary } from '../src/ui/PanelBoundary';

vi.mock('../src/ui/OfficeCanvas', () => ({ OfficeCanvas: () => null, getScene: () => null }));

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);

beforeEach(async () => {
  await i18n.changeLanguage('ru');
  localStorage.removeItem(WORLD_KEY);
  vi.stubEnv('VITE_BACKEND', 'local');
  useGame.setState({ onboarding: false, panel: null, celebrate: null, tour: null, selectedAgentId: null });
  useNotify.setState({ card: null, queue: [], toasts: [] });
});

afterEach(() => {
  cleanup();
  useGame.getState().disconnect();
  localStorage.removeItem(WORLD_KEY);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function setWorld(world: World): void {
  act(() => {
    useGame.getState().disconnect();
    useGame.setState({ world });
  });
}

describe('less noise', () => {
  it('a phase change is no toast: the top bar shows the phase', () => {
    const world = createWorld({ seed: 1, companyName: 'X' });
    const events: GameEvent[] = [
      { id: 1, at: 0, kind: 'phase_changed', key: 'ev.phase_changed', params: { phase: 'review' } },
    ];
    expect(toastsFor(events, world, () => 'text')).toEqual([]);
  });

  it('coffee breaks stay in the office, not in the feed', () => {
    const world = createWorld({ seed: 1, companyName: 'X' });
    world.log = [
      { id: 1, at: 0, kind: 'coffee_break', key: 'ev.coffee_break' },
      { id: 2, at: 0, kind: 'hired', key: 'ev.hired' },
    ];
    expect(feedItems(world).map((item) => item.key)).toEqual(['e2']);
  });

  it('the office dialog has a desk for everyone in a full studio, not «30 of 15»', () => {
    render(<App />);
    const world = createWorld({ seed: 6 });
    for (let i = 0; i < 24; i++) hire(world, { role: 'developer' });
    setWorld(world);
    act(() => useGame.setState({ panel: 'office' }));
    const text = $('[data-testid="office-team-size"]')?.textContent ?? '';
    expect(text).toContain(`${world.agents.length}`);
    expect(text).not.toMatch(/\d+ из \d+/);
    expect(document.querySelectorAll('.office__desks .desk--used')).toHaveLength(world.agents.length);
  });

  it('the agent log lines the orchestrator writes are in Russian', () => {
    expect(tAgentLog('no changes')).toBe('без изменений');
    expect(tAgentLog('no new changes')).toBe('нет новых изменений');
    expect(tAgentLog('no changes were made')).toBe('агент ничего не изменил');
    expect(tAgentLog('gave up after 2 failed attempts')).toBe('сдаётся после неудачных попыток: 2');
  });

  it('the agent card shows level, mood and skills in the demo, the track record on a repository', () => {
    render(<App />);
    const base = createWorld({ seed: 2, companyName: 'X' });
    const agent = base.agents[0]!;
    setWorld(base);
    act(() => useGame.setState({ selectedAgentId: agent.id }));
    expect($('.skills')).not.toBeNull();
    expect($('[data-testid="agent-record"]')).toBeNull();
    expect($('[data-testid="agent-status"]')).toBeNull();

    const now = Date.now();
    const stuck = {
      ...base.tasks[0]!,
      title: 'Fix login',
      blocked: true,
      waiting: { since: now - 6 * 60_000, agentId: agent.id },
    };
    const real: World = {
      ...base,
      settings: { ...base.settings, mode: 'real' },
      tasks: [stuck, ...base.tasks.slice(1)],
      agents: base.agents.map((a) =>
        a.id === agent.id
          ? {
              ...a,
              record: {
                ...a.record,
                accepted: 4,
                firstTime: 3,
                reworks: 1,
                reworkNotes: ['The test for the empty name is missing'],
              },
              usage: { ...a.usage, costUsd: 1.5 },
            }
          : a,
      ),
    };
    setWorld(real);
    act(() => useGame.setState({ selectedAgentId: agent.id }));
    expect($('.skills')).toBeNull();
    expect($('.bar--mood')).toBeNull();
    const record = $('[data-testid="agent-record"]')!.textContent;
    expect(record).toContain('4, с первого раза 3');
    expect(record).toContain('$1.50');
    expect($('[data-testid="agent-rework-notes"]')!.textContent).toContain('empty name');
    expect($('[data-testid="agent-status"]')!.textContent).toBe('Застрял на «Fix login», ждёт 6 мин');
    // The team list says the same, and no level.
    act(() => useUi.setState({ docks: { ...useUi.getState().docks, team: true } }));
    const row = $(`[data-agent="${agent.id}"]`)!;
    expect(row.querySelector('[data-testid="team-status"]')!.textContent).toContain('Застрял');
    expect(row.textContent).not.toContain('Ур.');
  });

  it('statistics show the team together on a repository instead of the best employees', () => {
    render(<App />);
    const base = createWorld({ seed: 2, companyName: 'X' });
    const [a, b] = base.agents;
    const real: World = {
      ...base,
      settings: { ...base.settings, mode: 'real' },
      agents: base.agents.map((x) =>
        x.id === a!.id
          ? { ...x, record: { ...x.record, accepted: 3, firstTime: 3 } }
          : x.id === b!.id
            ? { ...x, record: { ...x.record, accepted: 1, firstTime: 0, reworks: 2 } }
            : x,
      ),
    };
    setWorld(real);
    act(() => useGame.getState().openPanel('stats'));
    const team = $('[data-testid="team-record"]')!.textContent;
    expect(team).toContain('75%');
    expect(document.body.textContent).not.toContain('Лучшие сотрудники');
  });
});

describe('a broken panel', () => {
  it('is replaced by a note with reload and close, and the rest keeps working', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let broken = true;
    function Panel() {
      if (broken) throw new Error('boom');
      return <p data-testid="panel">ok</p>;
    }
    const onClose = vi.fn();
    render(
      <>
        <PanelBoundary onClose={onClose}>
          <Panel />
        </PanelBoundary>
        <p data-testid="other">still here</p>
      </>,
    );
    expect($('[data-testid="panel-error"]')).not.toBeNull();
    expect($('[data-testid="other"]')).not.toBeNull();
    const buttons = () => document.querySelectorAll<HTMLButtonElement>('[data-testid="panel-error"] button');
    act(() => {
      fireEvent.click(buttons()[1]!);
    });
    expect(onClose).toHaveBeenCalled();
    // Still broken after closing: the note comes back.
    expect($('[data-testid="panel-error"]')).not.toBeNull();
    broken = false;
    act(() => {
      fireEvent.click(buttons()[0]!);
    });
    expect($('[data-testid="panel"]')).not.toBeNull();
  });
});

describe('a parent task gathering its subtasks', () => {
  it('holds the joined diffs to the server limit, cut at a line end', () => {
    const line = `+${'x'.repeat(99)}\n`;
    const big = line.repeat(3000); // 303,000 bytes
    const cut = cutDiff(big, 200 * 1024);
    expect(cut.length).toBeLessThan(201 * 1024);
    expect(cut).toMatch(/\n\.\.\. diff cut at 200 KB \(303000 bytes in all\)\n$/);
    expect(cutDiff('+short\n')).toBe('+short\n');
  });
});

describe('closing a broken panel', () => {
  it('renders what is left to show, as the next event card after a broken one', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const cards = ['broken', 'next'];
    function Cards() {
      if (cards[0] === 'broken') throw new Error('boom');
      return <p data-testid="card">{cards[0]}</p>;
    }
    render(
      <PanelBoundary onClose={() => cards.shift()}>
        <Cards />
      </PanelBoundary>,
    );
    const close = document.querySelectorAll<HTMLButtonElement>('[data-testid="panel-error"] button')[1];
    act(() => {
      fireEvent.click(close!);
    });
    expect($('[data-testid="panel-error"]')).toBeNull();
    expect($('[data-testid="card"]')?.textContent).toBe('next');
  });
});

describe('the files of a task still in progress', () => {
  it('fold per path as the server folds them into the parent', () => {
    const base = createWorld({ seed: 1, companyName: 'X' }).tasks[0]!;
    const files = (list: Task['files']) => ({ ...base, files: list });
    const merged = subtaskFiles([
      files([
        { path: 'tmp.ts', additions: 5, deletions: 0, status: 'added' },
        { path: 'a.ts', additions: 3, deletions: 0, status: 'added' },
      ]),
      files([
        { path: 'tmp.ts', additions: 0, deletions: 5, status: 'deleted' },
        { path: 'a.ts', additions: 2, deletions: 1, status: 'modified' },
      ]),
    ]);
    expect(merged).toEqual([
      { path: 'tmp.ts', additions: 5, deletions: 5, status: 'deleted' },
      { path: 'a.ts', additions: 5, deletions: 1, status: 'added' },
    ]);
  });

  it("shows the subtasks' diffs while the server has filled only the parent's file list", () => {
    const world = createWorld({
      seed: 3,
      settings: { mode: 'real', repoPath: '/r', repoName: 'r', runner: 'fake' },
    });
    const parent = createTask(world, { title: 'Add a greeting module' });
    const file = { path: 'src/greet.ts', additions: 1, deletions: 0, status: 'added' as const };
    Object.assign(parent, { status: 'in_progress', files: [file], diff: null });
    const child = createTask(world, { title: 'Implement: greeting', role: 'developer', parentId: parent.id });
    Object.assign(child, {
      status: 'done',
      files: [file],
      diff: '+++ b/src/greet.ts\n+export const hi = 1;\n',
    });
    const details = taskDetails(parent, world);
    expect(details.files).toEqual([file]);
    expect(details.diff).toContain('export const hi');
    // Once the task is done, its own (final) data stands, even before a diff arrives.
    expect(taskDetails({ ...parent, status: 'done' }, world).diff).toBeNull();
  });
});

describe('statistics in real mode', () => {
  it('lists the pull requests the agents opened instead of releases, which real mode has none of', () => {
    render(<App />);
    const world = createWorld({
      seed: 3,
      settings: { mode: 'real', repoPath: '/r', repoName: 'r', runner: 'fake' },
    });
    const first = createTask(world, { title: 'Add a greeting module' });
    const second = createTask(world, { title: 'Fix the footer' });
    const child = createTask(world, { title: 'Implement: greeting', role: 'developer', parentId: first.id });
    Object.assign(first, { status: 'done', prUrl: 'https://github.com/x/y/pull/1' });
    Object.assign(second, { status: 'done', prUrl: 'https://github.com/x/y/pull/2' });
    Object.assign(child, { prUrl: 'https://github.com/x/y/pull/9' });
    // The older task's PR was opened last: it comes first.
    world.agentLog = [
      {
        id: 1,
        taskId: second.id,
        agentId: null,
        at: 0,
        kind: 'result',
        text: 'PR: https://github.com/x/y/pull/2',
      },
      {
        id: 2,
        taskId: first.id,
        agentId: null,
        at: 0,
        kind: 'result',
        text: 'PR: https://github.com/x/y/pull/1',
      },
    ];
    setWorld(world);
    act(() => useGame.setState({ panel: 'stats' }));
    const rows = [...document.querySelectorAll('[data-testid="stats-prs"] li')].map((li) => li.textContent);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('Add a greeting module');
    expect(rows[1]).toContain('Fix the footer');
    expect(document.body.textContent).not.toContain('Релизов пока нет');
    // Levels rank nothing real: no «top employees» on a repository.
    expect(document.querySelector('.leaders')).toBeNull();
  });

  it('the top bar has no game points and no speed-up on a repository', () => {
    render(<App />);
    const base = createWorld({ seed: 3, companyName: 'X' });
    setWorld(base);
    const speeds = () =>
      [...document.querySelectorAll('[data-tour="clock"] button')].filter((b) =>
        /^×/.test(b.textContent ?? ''),
      );
    expect($('[data-counter="points"]')).not.toBeNull();
    expect(speeds()).toHaveLength(3);
    setWorld({ ...base, settings: { ...base.settings, mode: 'real' } });
    expect($('[data-counter="points"]')).toBeNull();
    expect(speeds()).toHaveLength(0);
    // Pausing still holds the agents back.
    expect($('[data-tour="clock"] button')).not.toBeNull();
    // Neither the keys nor the palette speed it up.
    const send = vi.fn();
    act(() => useGame.setState({ send }));
    act(() => {
      fireEvent.keyDown(window, { key: '2' });
    });
    expect(send).not.toHaveBeenCalled();
    act(() => useUi.getState().setPaletteOpen(true));
    expect(document.querySelectorAll('.palette [role="option"]').length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain('Скорость ×2');
    act(() => useUi.getState().setPaletteOpen(false));
  });
});
