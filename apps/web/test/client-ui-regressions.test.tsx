import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { App } from '../src/App';
import { i18n } from '../src/i18n';
import { WORLD_KEY } from '../src/state/backend';
import { useGame } from '../src/state/store';

// The Pixi scene needs WebGL, which jsdom does not have; the keyboard and dialogs do not depend on it.
vi.mock('../src/ui/OfficeCanvas', () => ({ OfficeCanvas: () => null, getScene: () => null }));

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);

/** Presses a key on `target` (the focused element by default). */
function press(key: string, target: Element = document.activeElement ?? document.body): void {
  act(() => {
    fireEvent.keyDown(target, { key });
  });
}

function click(selector: string): void {
  const el = $(selector);
  if (!el) throw new Error(`no ${selector}`);
  act(() => {
    el.focus();
    fireEvent.click(el);
  });
}

function paused(): boolean {
  return useGame.getState().world!.clock.paused;
}

const release = {
  projectId: 'p1',
  name: 'Test',
  score: 7.5,
  reviews: [7, 8, 7, 8],
  releasedAt: 0,
};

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

describe('global hotkeys under dialogs', () => {
  it('ignores hotkeys while the new task dialog is open', () => {
    render(<App />);
    click('[data-testid="new-task"]');
    // Focus on one of the dialog's buttons, not in a text field.
    const cancel = $('.modal__card button[type="button"]')!;
    cancel.focus();
    press('o', cancel);
    expect(useGame.getState().panel).toBeNull();
    const before = paused();
    press(' ', cancel);
    expect(paused()).toBe(before);
  });

  it('does not toggle the pause under the release modal', () => {
    render(<App />);
    act(() => useGame.setState({ celebrate: release }));
    const before = paused();
    press(' ');
    expect(paused()).toBe(before);
    press('Escape');
    expect(useGame.getState().celebrate).toBeNull();
  });

  it('ignores hotkeys while the sound menu is open and closes only the topmost layer with Esc', () => {
    render(<App />);
    click('.audio > button');
    expect($('.audio__menu')).not.toBeNull();
    press('o', document.body);
    expect(useGame.getState().panel).toBeNull();
    // A release pops up over the open menu: Esc closes the release only.
    act(() => useGame.setState({ celebrate: release }));
    press('Escape', document.body);
    expect(useGame.getState().celebrate).toBeNull();
    expect($('.audio__menu')).not.toBeNull();
    press('Escape', document.body);
    expect($('.audio__menu')).toBeNull();
  });
});

describe('tour keys', () => {
  it('moves focus off the help button so Enter pages the tour instead of restarting it', () => {
    render(<App />);
    click('[data-testid="open-help"]');
    expect(useGame.getState().tour).toBe(0);
    const nextButton = $('.tour .btn--primary')!;
    expect(document.activeElement).toBe(nextButton);
  });

  it('leaves the keys to a dialog shown over the tour', () => {
    render(<App />);
    act(() => useGame.getState().setTour(1));
    act(() => useGame.setState({ celebrate: release }));
    press('ArrowRight', document.body);
    expect(useGame.getState().tour).toBe(1);
    press('Escape', document.body);
    expect(useGame.getState().celebrate).toBeNull();
    expect(useGame.getState().tour).toBe(1);
  });
});
