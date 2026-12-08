import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { createWorld } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import { App } from '../src/App';
import { i18n } from '../src/i18n';
import { WORLD_KEY } from '../src/state/backend';
import { useGame } from '../src/state/store';
import { UI_KEY, useUi } from '../src/state/ui';
import { openSettings } from '../src/ui/SettingsModal';

vi.mock('../src/ui/OfficeCanvas', () => ({ OfficeCanvas: () => null, getScene: () => null }));

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);

function click(selector: string): void {
  const el = $(selector);
  if (!el) throw new Error(`nothing to click: ${selector}`);
  act(() => {
    fireEvent.click(el);
  });
}

function realWorld(): World {
  const base = createWorld({ seed: 3, companyName: 'X' });
  return { ...base, settings: { ...base.settings, mode: 'real', repoPath: '/repo' } };
}

const send = vi.fn();
const realSend = useGame.getState().send;

beforeEach(async () => {
  await i18n.changeLanguage('ru');
  localStorage.removeItem(WORLD_KEY);
  localStorage.removeItem(UI_KEY);
  vi.stubEnv('VITE_BACKEND', 'local');
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ protocol: 15 }))),
  );
  useGame.setState({ onboarding: false, panel: null, celebrate: null, tour: null, selectedAgentId: null });
  useUi.setState({ settingsTab: null });
  send.mockReset();
});

afterEach(() => {
  useGame.setState({ send: realSend });
  cleanup();
  useGame.getState().disconnect();
  localStorage.removeItem(WORLD_KEY);
  localStorage.removeItem(UI_KEY);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** The App on a server's real office, with `send` caught. */
function onServer(world: World = realWorld()): void {
  render(<App />);
  act(() => {
    useGame.getState().disconnect();
    useGame.setState({ world, backend: 'server', send });
  });
}

/** The tab shown now, by its test id suffix. */
function shown(): string | undefined {
  return $('[role="tab"][aria-selected="true"]')?.dataset.testid?.replace('settings-tab-', '');
}

/** The panes that are not hidden. */
function visiblePanes(): string[] {
  return [...document.querySelectorAll<HTMLElement>('[role="tabpanel"]')]
    .filter((pane) => !pane.hidden)
    .map((pane) => pane.id);
}

describe('the settings dialog', () => {
  it('shows one subject at a time, opens on «Агенты» on a server and keeps the tab', () => {
    onServer();
    act(() => openSettings());
    expect($('[data-testid="settings"]')!.querySelector('.dialog__head')?.textContent).toContain('Настройки');
    expect([...document.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual([
      'Агенты',
      'Бюджет',
      'Код и ревью',
      'Инструменты',
      'Вид',
      'Игра',
    ]);
    expect(shown()).toBe('agents');
    expect($('[role="tablist"]')!.getAttribute('aria-orientation')).toBe('vertical');
    expect(visiblePanes()).toEqual(['settings-panel-agents']);
    // Rare settings are folded, with what they are set to.
    const advanced = $<HTMLDetailsElement>('[data-testid="settings-advanced"]')!;
    expect(advanced.open).toBe(false);
    expect(advanced.querySelector('summary')?.textContent).toContain('одновременно');

    click('[data-testid="settings-tab-work"]');
    expect(visiblePanes()).toEqual(['settings-panel-work']);
    // The arrow keys move along the column.
    act(() => {
      fireEvent.keyDown($('[role="tablist"]')!, { key: 'ArrowDown' });
    });
    expect(shown()).toBe('tools');
    expect(document.activeElement?.getAttribute('data-testid')).toBe('settings-tab-tools');

    act(() => useGame.getState().openPanel(null));
    act(() => openSettings());
    expect(shown()).toBe('tools');
  });

  it('turns the tabs into a row on a narrow window, for the arrow keys too', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: query === '(max-width: 640px)',
        addEventListener: () => {},
        removeEventListener: () => {},
      })),
    );
    onServer();
    act(() => openSettings());
    const list = $('[role="tablist"]')!;
    expect(list.getAttribute('aria-orientation')).toBe('horizontal');
    act(() => {
      fireEvent.keyDown(list, { key: 'ArrowRight' });
    });
    expect(shown()).toBe('budget');
  });

  it('opens where the entry point means: the budget, the agents, the game', () => {
    onServer();
    act(() => openSettings('budget'));
    expect(shown()).toBe('budget');
    expect(visiblePanes()).toEqual(['settings-panel-budget']);
    act(() => useGame.getState().openPanel(null));
    click('[data-testid="mode-pill"]');
    expect(shown()).toBe('agents');
  });

  it('opens on «Вид» in the browser demo, where the agents need a server', () => {
    render(<App />);
    act(() => openSettings());
    expect(shown()).toBe('look');
    click('[data-testid="settings-tab-agents"]');
    expect($('#settings-panel-agents')!.textContent).toContain('Настройки доступны, когда запущен сервер');
    // Nothing to save in the demo: one button closes, without asking.
    expect($('[data-testid="settings-save"]')).toBeNull();
    click('[data-testid="settings-done"]');
    expect(useGame.getState().panel).toBeNull();
  });

  it('marks unsaved changes and asks before closing without them', async () => {
    onServer();
    act(() => openSettings('work'));
    expect($('[data-testid="settings-unsaved"]')).toBeNull();
    expect($('[data-testid="settings-save"]')).toBeNull();
    click('[data-testid="settings-auto-accept"]');
    expect($('[data-testid="settings-unsaved"]')?.textContent).toContain('несохранённые');
    expect($('[data-testid="settings-tab-work"] .tab__dot')).not.toBeNull();
    expect($('[data-testid="settings-tab-agents"] .tab__dot')).toBeNull();
    // What each switch does is written under it, not only in a tooltip.
    expect($('[data-testid="settings-auto-accept"]')!.closest('label')!.textContent).toContain(
      'Зелёная работа сразу уходит',
    );

    click('[data-testid="settings-cancel"]');
    expect($('[data-testid="confirm"]')?.textContent).toContain('Закрыть без сохранения?');
    await act(async () => {
      fireEvent.click($('[data-testid="confirm-no"]')!);
    });
    expect(useGame.getState().panel).toBe('settings');
    expect($<HTMLInputElement>('[data-testid="settings-auto-accept"]')!.checked).toBe(true);

    click('[data-testid="dialog-close"]');
    await act(async () => {
      fireEvent.click($('[data-testid="confirm-yes"]')!);
    });
    expect(useGame.getState().panel).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it('saves the three server tabs together and says which tab to fix first', () => {
    onServer();
    act(() => openSettings('budget'));
    act(() => {
      fireEvent.change($('[data-testid="settings-daily-tokens"]')!, { target: { value: 'abc' } });
    });
    expect($<HTMLButtonElement>('[data-testid="settings-save"]')!.disabled).toBe(true);
    expect($('.settings-dialog__note--bad')?.textContent).toContain('«Бюджет»');
    act(() => {
      fireEvent.change($('[data-testid="settings-daily-tokens"]')!, { target: { value: '50000' } });
    });
    click('[data-testid="settings-tab-agents"]');
    act(() => {
      fireEvent.change($('[data-testid="settings-repo"]')!, { target: { value: '/other' } });
    });
    click('[data-testid="settings-save"]');
    const types = send.mock.calls.map(([m]) => (m as { type: string }).type);
    expect(types).toEqual(['set_budget', 'configure']);
    expect(send.mock.calls[1]![0]).toMatchObject({ type: 'configure', repoPath: '/other' });
    expect(useGame.getState().panel).toBeNull();
  });

  it('has no «Инструменты» tab for a server that does not know them', () => {
    const w = realWorld();
    const { tools: _tools, ...agents } = w.settings.agents;
    onServer({ ...w, settings: { ...w.settings, agents: agents as typeof w.settings.agents } });
    act(() => {
      useUi.setState({ settingsTab: 'tools' });
      useGame.getState().openPanel('settings');
    });
    expect($('[data-testid="settings-tab-tools"]')).toBeNull();
    expect(shown()).toBe('agents');
  });
});
