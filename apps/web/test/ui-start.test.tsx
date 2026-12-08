import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { createWorld, isOutfit } from '@agent-tycoon/shared';
import type { Task, World } from '@agent-tycoon/shared';
import { App } from '../src/App';
import { i18n } from '../src/i18n';
import { WORLD_KEY } from '../src/state/backend';
import {
  cancelNewGame,
  canStartNewGame,
  fetchServerProtocol,
  healthUrl,
  healthUrls,
  newGame,
} from '../src/state/newGame';
import { useGame } from '../src/state/store';
import { UI_KEY, useUi } from '../src/state/ui';
import { guideReached, guideTask } from '../src/ui/Guide';

vi.mock('../src/ui/OfficeCanvas', () => ({ OfficeCanvas: () => null, getScene: () => null }));

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);

function click(selector: string): void {
  const el = $(selector);
  if (!el) throw new Error(`no ${selector}`);
  act(() => {
    fireEvent.click(el);
  });
}

/** Freezes the office (no more ticks) and puts `world` in the store, as a snapshot would. */
function setWorld(world: World): void {
  act(() => {
    useGame.getState().disconnect();
    useGame.setState({ world });
  });
}

/** The current world with the first top-level task changed. */
function withFirstTask(patch: Partial<Task>): World {
  const world = useGame.getState().world!;
  const first = world.tasks.find((t) => !t.parentId)!;
  return { ...world, tasks: world.tasks.map((t) => (t.id === first.id ? { ...t, ...patch } : t)) };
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
    guide: null,
    guideDone: false,
  });
});

/** The store's own `send`: some tests replace it with a spy. */
const realSend = useGame.getState().send;

afterEach(() => {
  cancelNewGame();
  useGame.setState({ send: realSend, notice: null });
  cleanup();
  useGame.getState().disconnect();
  localStorage.removeItem(WORLD_KEY);
  localStorage.removeItem(UI_KEY);
  vi.unstubAllEnvs();
});

describe('start screen', () => {
  it('leads with the pitch, labels the demo as a simulation and starts the guide from «open»', () => {
    useGame.setState({ onboarding: true });
    render(<App />);
    const send = vi.fn();
    useGame.setState({ send });
    expect($('[data-testid="start-pitch"]')?.textContent).toContain('pull request');
    const sim = $('[data-testid="mode-sim"]');
    expect(sim?.className).toContain('is-on');
    expect(sim?.textContent).toContain('ненастоящие');
    expect($('[data-testid="mode-real"]')?.className).not.toContain('is-on');
    fireEvent.change($('[data-testid="start-company"]')!, { target: { value: 'Котопрыг' } });
    click('[data-testid="start-go"]');
    expect(send).toHaveBeenCalledWith({ type: 'rename_company', name: 'Котопрыг' });
    expect(useGame.getState().onboarding).toBe(false);
    expect($('[data-testid="start-pitch"]')).toBeNull();
    expect($('[data-testid="guide"]')?.dataset.step).toBe('task');
    expect($('.row.is-guided')).not.toBeNull();
  });

  it('«Create yourself»: three steps, the office opens from any, and the choices go in one command', () => {
    useGame.setState({ onboarding: true });
    render(<App />);
    const send = vi.fn();
    useGame.setState({ send });
    const world = useGame.getState().world!;
    const mannequin = () => $<HTMLImageElement>('[data-testid="start-mannequin"]')!;
    expect($('[data-testid="start-step-you"]')).not.toBeNull();
    const before = mannequin().src;
    expect(before).toMatch(/^data:image\/png;base64,/);
    fireEvent.change($('[data-testid="start-founder"]')!, { target: { value: 'Макс' } });
    click('[data-testid="start-next"]');
    expect($('[data-testid="start-step-look"]')).not.toBeNull();
    expect($('[data-testid="start-pitch"]')).toBeNull();
    // The same person stands on every step; the wardrobe changes it at once.
    expect(mannequin().src).toBe(before);
    click('[data-testid="wardrobe-tab-hair"]');
    click('[data-testid="wardrobe-hair-afro"]');
    click('[data-testid="wardrobe-hair-color-d8b25a"]');
    expect(mannequin().src).not.toBe(before);
    click('[data-testid="start-next"]');
    expect($('[data-testid="start-step-character"]')).not.toBeNull();
    expect($('[data-testid="start-next"]')).toBeNull();
    click('[data-testid="start-manner-mentor"]');
    click('[data-testid="start-remind"]');
    click('[data-testid="start-back"]');
    expect($('[data-testid="start-step-look"]')).not.toBeNull();
    click('[data-testid="start-go"]');
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({
      type: 'set_founder',
      name: 'Макс',
      look: { ...world.founder.look, hair: { style: 'afro', color: '#d8b25a' } },
      persona: { manner: 'mentor', remind: false },
    });
    expect(useGame.getState().onboarding).toBe(false);
    expect($('[data-testid="guide"]')?.dataset.step).toBe('task');
  });

  it('the die throws a new look, and «skip» keeps whatever is on', () => {
    useGame.setState({ onboarding: true });
    render(<App />);
    const send = vi.fn();
    useGame.setState({ send });
    const world = useGame.getState().world!;
    const before = $<HTMLImageElement>('[data-testid="start-mannequin"]')!.src;
    click('[data-testid="start-random"]');
    expect($<HTMLImageElement>('[data-testid="start-mannequin"]')!.src).not.toBe(before);
    click('[data-testid="start-skip"]');
    const sent = send.mock.calls.map(([m]) => m as { type: string; look?: unknown; name?: unknown });
    expect(sent.map((m) => m.type)).toEqual(['set_founder']);
    expect(isOutfit(sent[0]!.look)).toBe(true);
    expect(sent[0]!.look).not.toEqual(world.founder.look);
    expect(sent[0]!.name).toBeUndefined();
    expect(useGame.getState().onboarding).toBe(false);
    expect($('[data-testid="guide"]')).toBeNull();
  });

  it('a world arriving after the screen opened shows its own founder, and leaving sends nothing of the stand-in', () => {
    useGame.setState({ onboarding: true });
    render(<App />);
    const send = vi.fn();
    useGame.setState({ send });
    const world = useGame.getState().world!;
    const before = $<HTMLImageElement>('[data-testid="start-mannequin"]')!.src;
    // The server's snapshot replaces the browser's stand-in: another company, a named and dressed
    // founder, plans approving themselves.
    setWorld({
      ...world,
      company: { ...world.company, name: 'Сервер' },
      founder: {
        ...world.founder,
        name: 'Ия',
        look: { ...world.founder.look, hair: { style: 'afro', color: '#d8b25a' } },
      },
      settings: {
        ...world.settings,
        mode: 'real',
        agents: { ...world.settings.agents, autoApprovePlans: true },
      },
    });
    act(() => useGame.setState({ backend: 'server' }));
    expect($<HTMLInputElement>('[data-testid="start-company"]')!.value).toBe('Сервер');
    expect($<HTMLInputElement>('[data-testid="start-founder"]')!.value).toBe('Ия');
    expect($<HTMLImageElement>('[data-testid="start-mannequin"]')!.src).not.toBe(before);
    click('[data-testid="start-next"]');
    click('[data-testid="start-next"]');
    expect($<HTMLInputElement>('[data-testid="start-auto-approve"]')!.checked).toBe(true);
    click('[data-testid="start-skip"]');
    expect(send).not.toHaveBeenCalled();
    expect(useGame.getState().onboarding).toBe(false);
  });

  it('«skip» opens the office without the guide and remembers that', () => {
    useGame.setState({ onboarding: true });
    render(<App />);
    click('[data-testid="start-skip"]');
    expect(useGame.getState().onboarding).toBe(false);
    expect($('[data-testid="guide"]')).toBeNull();
    expect(useUi.getState().guide).toBeNull();
  });
});

describe('guided first task', () => {
  it('unlocks each stop only when the office got there and points at the right thing', () => {
    render(<App />);
    act(() => useUi.getState().startGuide());
    const next = () => $<HTMLButtonElement>('[data-testid="guide-next"]');
    expect($('[data-testid="guide"]')?.dataset.step).toBe('task');
    expect(next()?.disabled).toBe(true);
    expect($('[data-testid="guide-wait"]')).not.toBeNull();

    const agentId = useGame.getState().world!.agents[0]!.id;
    setWorld(withFirstTask({ status: 'in_progress', assigneeId: agentId, progress: 0 }));
    expect(next()?.disabled).toBe(false);
    click('[data-testid="guide-next"]');
    expect($('[data-testid="guide"]')?.dataset.step).toBe('agent');
    expect(useGame.getState().selectedAgentId).toBe(agentId);
    expect($('[data-testid="agent-card"]')).not.toBeNull();
    // Pinned to the task an agent took: another task moving later does not steal the guide.
    const first = useGame.getState().world!.tasks.find((t) => !t.parentId)!;
    expect(useUi.getState().guide?.taskId).toBe(first.id);
    expect(next()?.disabled).toBe(true);

    setWorld(withFirstTask({ progress: first.effort * 0.5 }));
    click('[data-testid="guide-next"]');
    expect($('[data-testid="guide"]')?.dataset.step).toBe('code');
    expect(useUi.getState().selectedTaskId).toBe(first.id);
    expect(useUi.getState().taskTab).toBe('changes');
    expect($('[data-testid="diff"]')).not.toBeNull();

    setWorld(withFirstTask({ status: 'done', progress: first.effort, completedAt: 100 }));
    click('[data-testid="guide-next"]');
    expect($('[data-testid="guide"]')?.dataset.step).toBe('pr');
    expect(useUi.getState().taskTab).toBe('overview');
    click('[data-testid="guide-done"]');
    expect($('[data-testid="guide"]')).toBeNull();
    expect(useUi.getState().guideDone).toBe(true);
    expect(JSON.parse(localStorage.getItem(UI_KEY)!).guideDone).toBe(true);
  });

  it('in real mode the first stop asks for a task until one exists', () => {
    render(<App />);
    const world = useGame.getState().world!;
    setWorld({ ...world, settings: { ...world.settings, mode: 'real' }, tasks: [] });
    act(() => useUi.getState().startGuide());
    expect($('#guide-title')?.textContent).toContain('Поставьте первую задачу');
    expect($<HTMLButtonElement>('[data-testid="guide-next"]')?.disabled).toBe(true);
  });

  it('follows the first task that moves and reads the stop from its state', () => {
    const world = createWorld({ seed: 6, companyName: 'X' });
    const [a, b] = world.tasks as [Task, Task];
    expect(guideTask(world, null)?.id).toBe(a.id);
    const moving = { ...world, tasks: [a, { ...b, status: 'in_progress' as const, progress: 1 }] };
    expect(guideTask(moving, null)?.id).toBe(b.id);
    expect(guideTask(moving, a.id)?.id).toBe(a.id);
    expect(guideReached(undefined)).toBe(0);
    expect(guideReached(a)).toBe(0);
    expect(guideReached({ ...a, status: 'in_progress', progress: 0 })).toBe(1);
    expect(guideReached({ ...a, status: 'in_progress', progress: a.effort * 0.4 })).toBe(2);
    expect(guideReached({ ...a, status: 'review' })).toBe(2);
    expect(guideReached({ ...a, status: 'done' })).toBe(3);
  });
});

describe('new game', () => {
  it('replaces the company with new_game and shows the start screen again, keeping the theme and limits', () => {
    render(<App />);
    act(() => useGame.getState().send({ type: 'set_budget', dailyUsd: 12, dailyTokens: 400_000 }));
    const before = useGame.getState().world!;
    localStorage.setItem('agent-tycoon.onboarded', '1');
    act(() => useUi.getState().setTheme('light'));
    act(() => useUi.getState().finishGuide());
    // A later millisecond than the office's founding, as a click always is: the seed comes from the clock.
    const later = Date.now() + 5000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later);
    act(() => newGame('Fresh'));
    clock.mockRestore();
    const after = useGame.getState().world!;
    expect(after.seed).not.toBe(before.seed);
    expect(after.company.name).toBe('Fresh');
    expect(after.settings).toEqual(before.settings);
    expect(after.budget).toEqual({ dailyUsd: 12, dailyTokens: 400_000 });
    expect(useGame.getState().onboarding).toBe(true);
    expect($('[data-testid="start-pitch"]')).not.toBeNull();
    expect(localStorage.getItem('agent-tycoon.onboarded')).toBeNull();
    expect(useUi.getState().guideDone).toBe(false);
    expect(JSON.parse(localStorage.getItem(UI_KEY)!)).toMatchObject({ theme: 'light', guideDone: false });
  });

  it('changes nothing when the server refuses, and sends one request at a time', () => {
    render(<App />);
    const send = vi.fn();
    useGame.setState({ send });
    act(() => newGame());
    expect(send).toHaveBeenCalledWith({ type: 'new_game' });
    // A second confirm while the first is pending is not sent again.
    act(() => newGame());
    expect(send).toHaveBeenCalledTimes(1);
    act(() => useGame.setState({ notice: 'busy' }));
    expect(useGame.getState().onboarding).toBe(false);
    // After an error (maybe this request's refusal) the next confirm is sent.
    act(() => newGame());
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('shows a refusal by the button in settings, not behind the dialog', async () => {
    render(<App />);
    const send = vi.fn();
    useGame.setState({ send });
    act(() => useGame.setState({ panel: 'settings' }));
    const click = (id: string) =>
      act(() => {
        fireEvent.click($(`[data-testid="${id}"]`)!);
      });
    // The question is the app's own dialog, answered asynchronously.
    const yes = () =>
      act(async () => {
        fireEvent.click($('[data-testid="confirm-yes"]')!);
      });
    click('new-game');
    await yes();
    expect(send).toHaveBeenCalledWith({ type: 'new_game' });
    // Meanwhile the dialog sends nothing else, so an error that comes is this request's.
    expect($('[data-testid="new-game-starting"]')).not.toBeNull();
    for (const id of ['save-import', 'settings-rename', 'new-game']) {
      expect($<HTMLButtonElement>(`[data-testid="${id}"]`)?.matches(':disabled')).toBe(true);
    }
    // Full storage is about keeping the office, not this request.
    act(() => useGame.setState({ notice: 'storage_full' }));
    expect($('[data-testid="new-game-problem"]')).toBeNull();
    act(() => useGame.setState({ notice: 'busy' }));
    expect($('[data-testid="new-game-problem"]')?.textContent).toContain('Сервер занят');
    expect(useGame.getState().notice).toBeNull();
    expect($('[data-testid="new-game-starting"]')).toBeNull();
    expect($<HTMLButtonElement>('[data-testid="save-import"]')?.matches(':disabled')).toBe(false);
    // Asked again: the old refusal goes away. With the dialog closed, the toast says it.
    click('new-game');
    await yes();
    expect($('[data-testid="new-game-problem"]')).toBeNull();
    act(() => useGame.setState({ panel: null }));
    act(() => useGame.setState({ notice: 'busy' }));
    expect(useGame.getState().notice).toBe('busy');
  });

  it('keeps waiting through an error about another command, and past any deadline', () => {
    vi.useFakeTimers();
    render(<App />);
    const send = vi.fn();
    useGame.setState({ send });
    act(() => newGame());
    act(() => useGame.setState({ notice: 'busy' }));
    // A request queued while the socket reconnects may reach the server much later.
    act(() => {
      vi.advanceTimersByTime(5 * 60_000);
    });
    vi.useRealTimers();
    act(() => useGame.setState({ world: { ...useGame.getState().world!, seed: 12345 } }));
    expect(useGame.getState().onboarding).toBe(true);
  });

  it('asks the server for its protocol and needs version 3 there', async () => {
    expect(healthUrl('ws://localhost:5173/ws')).toBe('http://localhost:5173/api/health');
    expect(healthUrl('wss://office.example/ws')).toBe('https://office.example/api/health');
    expect(canStartNewGame('local', null)).toBe(true);
    expect(canStartNewGame('server', null)).toBe(false);
    expect(canStartNewGame('server', 2)).toBe(false);
    expect(canStartNewGame('server', 3)).toBe(true);
    // Same origin first (the dev proxy or the server serving the page), then next to the WebSocket.
    expect(healthUrls(`ws://${location.host}/ws`)).toEqual(['/api/health']);
    expect(healthUrls('ws://localhost:8787/ws')).toEqual(['/api/health', 'http://localhost:8787/api/health']);
    const ok = vi.fn(async () => new Response(JSON.stringify({ ok: true, protocol: 3 })));
    expect(await fetchServerProtocol(ok as unknown as typeof fetch)).toBe(3);
    expect(ok).toHaveBeenCalledWith('/api/health', {});
    // A static page answers its own /api/health with HTML: the next URL is asked.
    vi.stubEnv('VITE_WS_URL', 'ws://localhost:8787/ws');
    const html = vi.fn(async (url: string) =>
      url === '/api/health' ? new Response('<!doctype html>') : new Response(JSON.stringify({ protocol: 3 })),
    );
    expect(await fetchServerProtocol(html as unknown as typeof fetch)).toBe(3);
    expect(html).toHaveBeenLastCalledWith('http://localhost:8787/api/health', {});
    const down = vi.fn(async () => {
      throw new Error('offline');
    });
    expect(await fetchServerProtocol(down as unknown as typeof fetch)).toBeNull();
  });

  it('asks to confirm in settings and follows the server protocol', async () => {
    render(<App />);
    act(() => useGame.getState().openPanel('settings'));
    expect($<HTMLButtonElement>('[data-testid="new-game"]')?.disabled).toBe(false);
    click('[data-testid="new-game"]');
    expect($('[data-testid="confirm"]')?.textContent).toContain('Точно начать заново?');
    click('[data-testid="confirm-no"]');
    act(() => useGame.getState().openPanel(null));
    for (const [protocol, disabled] of [
      [2, true],
      [3, false],
    ] as const) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(JSON.stringify({ protocol }))),
      );
      useGame.setState({ backend: 'server' });
      act(() => useGame.getState().openPanel('settings'));
      await waitFor(() => expect($<HTMLButtonElement>('[data-testid="new-game"]')?.disabled).toBe(disabled));
      act(() => useGame.getState().openPanel(null));
    }
    vi.unstubAllGlobals();
  });
});
