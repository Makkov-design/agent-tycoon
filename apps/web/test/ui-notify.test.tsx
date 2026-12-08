import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { AGENT_LIMITS, createTask, createWorld, emptyUsage, usageDay } from '@agent-tycoon/shared';
import type { AuthMode, GameEvent, World } from '@agent-tycoon/shared';
import { App } from '../src/App';
import { i18n } from '../src/i18n';
import { WORLD_KEY } from '../src/state/backend';
import { toastsFor, useNotify } from '../src/state/notify';
import { useGame } from '../src/state/store';
import { UI_KEY, useUi } from '../src/state/ui';
import { buildCommands, filterCommands } from '../src/ui/Palette';
import { waitedFor } from '../src/ui/Queue';
import { parseLimit } from '../src/ui/SettingsModal';
import { newlyWaiting, waitingToast } from '../src/ui/Toasts';
import { budgetShare } from '../src/ui/TopBar';

vi.mock('../src/ui/OfficeCanvas', () => ({ OfficeCanvas: () => null, getScene: () => null }));

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);

function click(selector: string): void {
  const el = $(selector);
  if (!el) throw new Error(`no ${selector}`);
  act(() => {
    fireEvent.click(el);
  });
}

function press(key: string, init: KeyboardEventInit = {}): void {
  act(() => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init });
  });
}

function realWorld(): World {
  const world = createWorld({ seed: 5, companyName: 'X' });
  const [a, b, c] = world.tasks;
  return {
    ...world,
    settings: { ...world.settings, mode: 'real' },
    tasks: [
      {
        ...a!,
        source: 'user',
        status: 'in_progress',
        blocked: true,
        waiting: { since: Date.now() - 6 * 60_000, agentId: null },
      },
      {
        ...b!,
        source: 'user',
        status: 'done',
        prUrl: 'https://github.com/x/y/pull/7',
        ci: { state: 'success', url: null },
        waiting: { since: Date.now() - 60_000, agentId: null },
      },
      { ...c!, source: 'user', status: 'backlog' },
    ],
    agentPause: {
      kind: 'five_hour',
      resumeAt: Date.now() + 3600_000,
      exact: true,
      since: Date.now(),
      detail: null,
    },
  };
}

beforeEach(async () => {
  await i18n.changeLanguage('ru');
  localStorage.removeItem(WORLD_KEY);
  localStorage.removeItem(UI_KEY);
  vi.stubEnv('VITE_BACKEND', 'local');
  useGame.setState({
    onboarding: false,
    panel: null,
    celebrate: null,
    tour: null,
    selectedAgentId: null,
    notice: null,
  });
  useUi.setState({
    docks: { team: true, tasks: true, feed: false },
    selectedTaskId: null,
    queueOpen: false,
    paletteOpen: false,
    newTaskOpen: false,
  });
  useNotify.setState({ toasts: [], card: null, queue: [] });
});

/** The store's own `send`: some tests replace it with a spy. */
const realSend = useGame.getState().send;

afterEach(() => {
  useGame.setState({ send: realSend });
  cleanup();
  useGame.getState().disconnect();
  localStorage.removeItem(WORLD_KEY);
  localStorage.removeItem(UI_KEY);
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('queue to the human', () => {
  it('lists what waits with why and since when, and a PR can be marked seen', () => {
    render(<App />);
    const world = realWorld();
    const send = vi.fn();
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world, send });
    });
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    click('[data-testid="queue-button"]');
    const kinds = [...document.querySelectorAll('[data-testid^="queue-item-"]')].map((el) =>
      el.getAttribute('data-testid'),
    );
    expect(kinds).toEqual(['queue-item-pause', 'queue-item-blocked', 'queue-item-pr']);
    const stuck = $('[data-testid="queue-item-blocked"]')!.textContent;
    expect(stuck).toContain('застряло частей: 1');
    expect(stuck).toContain('ждёт 6 мин');
    expect($('[data-testid="queue-item-pr"]')!.textContent).toContain('Проверки CI: зелёные');
    // The time moves on by the wall clock even when the world does not change.
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect($('[data-testid="queue-item-blocked"]')!.textContent).toContain('ждёт 7 мин');
    click('[data-testid="queue-seen"]');
    expect(send).toHaveBeenCalledWith({ type: 'dismiss_attention', taskId: world.tasks[1]!.id });
  });

  it('says how long something has waited', () => {
    const now = 10 * 86_400_000;
    expect(waitedFor(null, now)).toBe('');
    expect(waitedFor(now - 30_000, now)).toBe('ждёт меньше минуты');
    expect(waitedFor(now - 59 * 60_000, now)).toBe('ждёт 59 мин');
    expect(waitedFor(now - 3 * 3600_000, now)).toBe('ждёт 3 ч');
    expect(waitedFor(now - 2 * 86_400_000, now)).toBe('ждёт 2 дн.');
  });

  it('drops down from the top bar, opens with Q and closes with Escape', () => {
    render(<App />);
    expect($('[data-testid="queue-menu"]')).toBeNull();
    click('[data-testid="queue-button"]');
    expect($('[data-testid="queue-menu"]')).not.toBeNull();
    press('Escape');
    expect($('[data-testid="queue-menu"]')).toBeNull();
    press('q');
    expect($('[data-testid="queue-menu"]')).not.toBeNull();
  });
});

describe('the one waiting next', () => {
  it('W goes to each one waiting in turn, and says so when nobody is', () => {
    render(<App />);
    const world = realWorld();
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world });
    });
    const [stuck, pr] = world.tasks;
    // The pause comes first, and its buttons are in the list.
    press('w');
    expect(useUi.getState().queueOpen).toBe(true);
    press('Escape');
    press('w');
    expect(useUi.getState().selectedTaskId).toBe(stuck!.id);
    press('ц');
    expect(useUi.getState().selectedTaskId).toBe(pr!.id);
    press('w');
    expect(useUi.getState().queueOpen).toBe(true);
    press('Escape');

    act(() => useGame.setState({ world: { ...world, settings: { ...world.settings, mode: 'sim' } } }));
    press('w');
    expect(useNotify.getState().toasts.map((t) => t.title)).toContain('queue.nobody');
  });

  it('a system notification comes only while you are away, and a click takes you there', () => {
    render(<App />);
    const world = realWorld();
    const shown: { title: string; body?: string; onclick: (() => void) | null }[] = [];
    class FakeNotification {
      static permission = 'granted';
      onclick: (() => void) | null = null;
      constructor(title: string, options?: NotificationOptions) {
        shown.push(Object.assign(this, { title, body: options?.body }));
      }
      close(): void {}
    }
    vi.stubGlobal('Notification', FakeNotification);
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const fresh = {
      ...world,
      tasks: world.tasks.map((t) => ({ ...t, blocked: false, prUrl: null, waiting: null })),
      agentPause: null,
    };
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world: fresh });
    });
    // In front of the window: the toast is enough.
    act(() => useGame.setState({ world }));
    expect(shown).toHaveLength(0);
    act(() => useGame.setState({ world: fresh }));
    focus.mockReturnValue(false);
    act(() => useGame.setState({ world }));
    expect(shown.map((n) => n.title)).toEqual(['Ждёт вас', 'Ждёт вас', 'Ждёт вас']);
    expect(shown[0]!.body).toContain('Агенты ждут');
    expect(shown[1]!.body).toContain('застряла');
    act(() => shown[1]!.onclick?.());
    expect(useUi.getState().selectedTaskId).toBe(world.tasks[0]!.id);
    // Turned off in the sound menu: none.
    act(() => useUi.getState().setAwayNotify(false));
    act(() => useGame.setState({ world: fresh }));
    act(() => useGame.setState({ world }));
    expect(shown).toHaveLength(3);
    act(() => useUi.getState().setAwayNotify(true));
    vi.unstubAllGlobals();
    focus.mockRestore();
  });
});

describe('toasts', () => {
  it('makes toasts for notable events and skips demo task churn', () => {
    const world = createWorld({ seed: 6, companyName: 'X' });
    const task = world.tasks[0]!;
    const events: GameEvent[] = [
      { id: 1, at: 0, kind: 'task_done', key: 'ev.task_done', taskId: task.id },
      {
        id: 2,
        at: 0,
        kind: 'level_up',
        key: 'ev.level_up',
        agentId: world.agents[0]!.id,
        params: { level: 2 },
      },
      { id: 3, at: 0, kind: 'coffee_break', key: 'ev.coffee_break' },
    ];
    const toasts = toastsFor(events, world, () => 'text');
    expect(toasts.map((t) => t.title)).toEqual(['toast.level_up']);
    const mine = { ...world, tasks: [{ ...task, source: 'user' as const }] };
    expect(toastsFor(events, mine, () => 'text').map((t) => t.title)).toEqual([
      'toast.task_done',
      'toast.level_up',
    ]);
  });

  it('on a repository, says only what waits for you: good news stays in the feed', () => {
    const base = createWorld({ seed: 7, companyName: 'X' });
    const real = { ...base, settings: { ...base.settings, mode: 'real' as const } };
    const task = { ...base.tasks[0]!, source: 'user' as const };
    const events: GameEvent[] = [
      { id: 1, at: 0, kind: 'task_done', key: 'ev.task_done', taskId: task.id },
      { id: 2, at: 0, kind: 'agents_resumed', key: 'ev.agents_resumed' },
    ];
    expect(toastsFor(events, { ...real, tasks: [task] }, () => 'text')).toEqual([]);

    const mine = createTask(real, { title: 'Real' });
    const spoof = createTask(real, { title: 'Spoof' });
    const before: World = { ...real, tasks: [{ ...mine }, { ...spoof }] };
    const waiting = { since: Date.now(), agentId: null };
    const after: World = {
      ...before,
      tasks: [
        { ...mine, status: 'done', prUrl: 'https://github.com/x/y/pull/3', waiting },
        { ...spoof, status: 'done', prUrl: 'javascript:alert(1)', waiting },
      ],
    };
    const fresh = newlyWaiting(before, after);
    expect(fresh.map((item) => item.id)).toEqual([`pr:${mine.id}`, `pr:${spoof.id}`]);
    const toast = waitingToast(fresh[0]!, after);
    expect(toast).toMatchObject({
      title: 'toast.waiting',
      taskId: mine.id,
      url: 'https://github.com/x/y/pull/3',
    });
    expect(toast.text).toContain('Real');
    // Only a web link opens from a toast.
    expect(waitingToast(fresh[1]!, after).url).toBeUndefined();
    // Nothing new: no toast; a replaced world (a new game, a loaded save) starts a new count.
    expect(newlyWaiting(after, after)).toEqual([]);
    expect(newlyWaiting(before, { ...after, seed: after.seed + 1 })).toEqual([]);
  });

  it('shows the toast when a task gets stuck on a repository', () => {
    render(<App />);
    const base = createWorld({ seed: 7, companyName: 'X' });
    const world: World = { ...base, settings: { ...base.settings, mode: 'real' } };
    const task = createTask(world, { title: 'Add a greeting' });
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world });
    });
    act(() =>
      useGame.setState({
        world: { ...world, tasks: world.tasks.map((t) => (t.id === task.id ? { ...t, blocked: true } : t)) },
      }),
    );
    const toast = $('[data-testid="toast"]');
    expect(toast?.textContent).toContain('Ждёт вас');
    expect(toast?.textContent).toContain('«Add a greeting» застряла');
  });

  it('shows a refused command as a toast over the office', () => {
    render(<App />);
    act(() => useGame.setState({ notice: 'team_full' }));
    expect($('[data-testid="toast-error"]')?.textContent).toContain('Команда заполнена');
  });
});

describe('command palette', () => {
  it('opens with Ctrl+K, filters by words and runs the chosen command', () => {
    render(<App />);
    press('k', { ctrlKey: true });
    const input = $<HTMLInputElement>('[data-testid="palette-input"]');
    expect(input).not.toBeNull();
    act(() => {
      fireEvent.change(input!, { target: { value: 'команда' } });
    });
    expect($('[data-command="dock_team"]')).not.toBeNull();
    expect($('[data-command="dock_tasks"]')).toBeNull();
    press('Enter', {});
    expect($('[data-testid="palette"]')).toBeNull();
    expect(useUi.getState().docks.team).toBe(false);
  });

  it('includes tasks and agents and matches every word of the query', () => {
    const world = createWorld({ seed: 8, companyName: 'X' });
    const commands = buildCommands(world, (k) => k);
    expect(commands.some((c) => c.id.startsWith('task_'))).toBe(true);
    expect(commands.some((c) => c.id.startsWith('agent_'))).toBe(true);
    const agent = world.agents[0]!;
    const hits = filterCommands(commands, `${agent.name.toLowerCase()} role.${agent.role}`);
    expect(hits.map((c) => c.id)).toEqual([`agent_${agent.id}`]);
  });
});

describe('event cards', () => {
  it('shows a card when the office grows and never pauses it', () => {
    render(<App />);
    const world = useGame.getState().world!;
    expect(world.clock.paused).toBe(false);
    act(() => {
      useGame.setState({
        world: { ...world, company: { ...world.company, officeLevel: 2 } },
        lastEvents: [
          {
            id: 99,
            at: 0,
            kind: 'office_upgraded',
            key: 'ev.office_upgraded',
            params: { level: 2, cost: 1 },
          },
        ],
      });
    });
    expect($('[data-testid="event-continue"]')).not.toBeNull();
    expect($('.modal__card--event h3')?.textContent).toBe(i18n.t('office.level', { level: 2 }));
    // Growth is automatic: a pause would stop real agents until someone clicked Continue.
    expect(useGame.getState().world!.clock.paused).toBe(false);
    click('[data-testid="event-continue"]');
    expect($('[data-testid="event-continue"]')).toBeNull();
    expect(useGame.getState().world!.clock.paused).toBe(false);
  });

  it('shows every event of one tick in turn, with the office running all along', () => {
    render(<App />);
    const world = useGame.getState().world!;
    act(() => {
      useGame.setState({
        world: { ...world, company: { ...world.company, officeLevel: 3 } },
        lastEvents: [
          {
            id: 98,
            at: 0,
            kind: 'office_upgraded',
            key: 'ev.office_upgraded',
            params: { level: 2, cost: 1 },
          },
          {
            id: 99,
            at: 0,
            kind: 'office_upgraded',
            key: 'ev.office_upgraded',
            params: { level: 3, cost: 1 },
          },
        ],
      });
    });
    expect($('[data-testid="event-continue"]')).not.toBeNull();
    expect(useNotify.getState().queue).toHaveLength(1);
    // Each card names its own level, not the office's final one.
    expect($('.modal__card--event h3')?.textContent).toBe(i18n.t('office.level', { level: 2 }));
    click('[data-testid="event-continue"]');
    expect($('[data-testid="event-continue"]')).not.toBeNull();
    expect($('.modal__card--event h3')?.textContent).toBe(i18n.t('office.level', { level: 3 }));
    expect(useGame.getState().world!.clock.paused).toBe(false);
    click('[data-testid="event-continue"]');
    expect($('[data-testid="event-continue"]')).toBeNull();
    expect(useGame.getState().world!.clock.paused).toBe(false);
  });
});

describe('points flight', () => {
  it('lives outside the clipped stage so chips can reach the counter in the top bar', () => {
    render(<App />);
    const host = $('[data-testid="flights"]');
    expect(host?.parentElement).toBe(document.body);
    expect(host?.closest('.stage')).toBeNull();
  });
});

describe('daily budget', () => {
  /**
   * A real-mode office that spent $8.50 and 90k tokens today, with the given limits; signed in
   * with an API key unless told otherwise, since only then is a dollar limit a limit.
   */
  function budgetWorld(
    dailyUsd: number | null,
    dailyTokens: number | null,
    auth: AuthMode = 'apiKey',
  ): World {
    const world = useGame.getState().world!;
    const today = { ...emptyUsage(), costUsd: 8.5, inputTokens: 80_000, outputTokens: 10_000 };
    return {
      ...world,
      settings: { ...world.settings, mode: 'real', agents: { ...world.settings.agents, auth } },
      budget: { dailyUsd, dailyTokens },
      stats: { ...world.stats, costUsd: 20, daily: [{ day: usageDay(Date.now()), usage: today }] },
    };
  }

  it('reads typed limits the way the server takes them', () => {
    expect(parseLimit('', false)).toBeNull();
    expect(parseLimit(' 12,5 ', false)).toBe(12.5);
    expect(parseLimit('0', false)).toBeUndefined();
    expect(parseLimit('100001', false)).toBeUndefined();
    expect(parseLimit('1 000 000', true)).toBe(1_000_000);
    expect(parseLimit('1.5', true)).toBeUndefined();
    expect(parseLimit('abc', true)).toBeUndefined();
    expect(budgetShare(8.5, 10, 90_000, null)).toBeCloseTo(0.85);
    expect(budgetShare(1, null, 90_000, 100_000)).toBeCloseTo(0.9);
    expect(budgetShare(1, null, 1, null)).toBe(0);
  });

  it('shows today against the limit in the top bar and warns past 80 %', () => {
    render(<App />);
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world: budgetWorld(10, null) });
    });
    const counter = $('[data-testid="cost-spent"]')!;
    expect(counter.textContent).toContain('$8.50');
    expect(counter.textContent).toContain('из $10');
    expect(counter.className).toContain('counter--warn');
    act(() => useGame.setState({ world: budgetWorld(null, null) }));
    expect($('[data-testid="cost-spent"]')!.textContent).toContain('всего $20.00');
    expect($('[data-testid="cost-spent"]')!.className).not.toContain('counter--warn');
  });

  it('on the subscription counts only the tokens: the dollar limit holds nothing there', () => {
    render(<App />);
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world: budgetWorld(10, null, 'subscription') });
    });
    const counter = () => $('[data-testid="cost-spent"]')!;
    expect(counter().textContent).not.toContain('из $10');
    expect(counter().className).not.toContain('counter--warn');
    act(() => useGame.setState({ world: budgetWorld(10, 100_000, 'subscription') }));
    expect(counter().textContent).toContain('сегодня 90k из 100k токенов');
    expect(counter().className).toContain('counter--warn');
  });

  it('takes the run limits from AGENT_LIMITS and sends any budget the server accepts', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ protocol: 9 }))),
    );
    render(<App />);
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world: budgetWorld(null, null), backend: 'server' });
    });
    const send = vi.fn();
    useGame.setState({ send });
    act(() => useGame.getState().openPanel('settings'));
    const budget = $<HTMLInputElement>('[data-testid="settings-budget"]')!;
    const parallel = $<HTMLInputElement>('[data-testid="settings-parallel"]')!;
    expect([budget.min, budget.max, budget.step]).toEqual([
      String(AGENT_LIMITS.maxBudgetUsd.min),
      String(AGENT_LIMITS.maxBudgetUsd.max),
      'any',
    ]);
    expect([parallel.min, parallel.max]).toEqual([
      String(AGENT_LIMITS.maxParallel.min),
      String(AGENT_LIMITS.maxParallel.max),
    ]);
    act(() => {
      fireEvent.change(budget, { target: { value: '2.25' } });
      fireEvent.change(parallel, { target: { value: '3' } });
    });
    click('[data-testid="settings-save"]');
    const configure = send.mock.calls
      .map(([m]) => m as Record<string, unknown>)
      .find((m) => m.type === 'configure');
    // 2.25 was refused by the browser while the field stepped by 0.5; out-of-range values still are.
    expect(budget.validity.valid).toBe(true);
    expect(configure).toMatchObject({ maxBudgetUsd: 2.25, maxParallel: 3 });
  });

  it('sends only the changed limits from the settings, null to lift one', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ protocol: 3 }))),
    );
    render(<App />);
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world: budgetWorld(null, 500_000), backend: 'server' });
    });
    const send = vi.fn();
    useGame.setState({ send });
    act(() => useGame.getState().openPanel('settings'));
    // Real labels, not translation keys.
    const daily = $('[data-testid="settings-daily"]')?.textContent ?? '';
    expect(daily).toContain('Дневной бюджет, $');
    expect(daily).toContain('Дневной лимит токенов');
    expect(daily).not.toContain('settings.');
    act(() => {
      fireEvent.change($('[data-testid="settings-daily-usd"]')!, { target: { value: 'abc' } });
    });
    expect($<HTMLButtonElement>('[data-testid="settings-save"]')?.disabled).toBe(true);
    act(() => {
      fireEvent.change($('[data-testid="settings-daily-usd"]')!, { target: { value: '15' } });
      fireEvent.change($('[data-testid="settings-daily-tokens"]')!, { target: { value: '' } });
    });
    click('[data-testid="settings-save"]');
    expect(send).toHaveBeenCalledWith({ type: 'set_budget', dailyUsd: 15, dailyTokens: null });
    // Before configure: the server is busy while configure checks the repository.
    expect(send.mock.calls.map(([m]) => (m as { type: string }).type)).toEqual(['set_budget', 'configure']);
    vi.unstubAllGlobals();
  });

  it('on the subscription shows only the token limit and says why there is no dollar one', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ protocol: 3 }))),
    );
    render(<App />);
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world: budgetWorld(15, null, 'subscription'), backend: 'server' });
    });
    const send = vi.fn();
    useGame.setState({ send });
    act(() => useGame.getState().openPanel('settings'));
    expect($('[data-testid="settings-daily-usd"]')).toBeNull();
    expect($('[data-testid="settings-daily-subscription"]')?.textContent).toContain(
      'дневной бюджет в долларах здесь не действует',
    );
    act(() => {
      fireEvent.change($('[data-testid="settings-daily-tokens"]')!, { target: { value: '200000' } });
    });
    click('[data-testid="settings-save"]');
    // The dollar limit stays as it was, for when the office signs in with a key.
    expect(send).toHaveBeenCalledWith({ type: 'set_budget', dailyTokens: 200_000 });
    vi.unstubAllGlobals();
  });

  it('offers to change the budget instead of waking the agents when it ran out', () => {
    render(<App />);
    const pause = {
      kind: 'budget' as const,
      resumeAt: Date.now() + 3600_000,
      exact: true,
      since: Date.now(),
      detail: null,
    };
    act(() => {
      useGame.getState().disconnect();
      useGame.setState({ world: { ...budgetWorld(5, null), agentPause: pause } });
    });
    expect($('[data-testid="limit-wake"]')).toBeNull();
    expect($('[data-testid="limit-banner"]')?.textContent).toContain('Агенты ждут: дневной бюджет исчерпан');
    click('[data-testid="limit-budget"]');
    expect(useGame.getState().panel).toBe('settings');
    act(() => useGame.getState().openPanel(null));
    click('[data-testid="queue-button"]');
    expect($('[data-testid="queue-menu"]')?.textContent).toContain('Дневной бюджет исчерпан');
    click('[data-testid="queue-budget"]');
    expect(useGame.getState().panel).toBe('settings');
  });
});
