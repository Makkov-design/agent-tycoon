import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { App } from '../src/App';
import { quality } from '../src/scene/quality';
import { i18n } from '../src/i18n';
import { WORLD_KEY } from '../src/state/backend';
import { useGame } from '../src/state/store';
import { UI_KEY, useUi } from '../src/state/ui';

vi.mock('../src/ui/OfficeCanvas', () => ({ OfficeCanvas: () => null, getScene: () => null }));

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);

function click(selector: string): void {
  const el = $(selector);
  if (!el) throw new Error(`no ${selector}`);
  act(() => {
    fireEvent.click(el);
  });
}

const savedStyle = () => JSON.parse(localStorage.getItem(UI_KEY) ?? '{}').uiStyle;

beforeEach(async () => {
  await i18n.changeLanguage('ru');
  localStorage.removeItem(WORLD_KEY);
  localStorage.removeItem(UI_KEY);
  vi.stubEnv('VITE_BACKEND', 'local');
  useGame.setState({ onboarding: false, panel: null, celebrate: null, tour: null, selectedAgentId: null });
  useUi.setState({ paletteOpen: false, guide: null });
  useUi.getState().setTheme('dark');
  useUi.getState().setUiStyle('koala');
  useUi.getState().setOfficeTheme('classic');
});

afterEach(() => {
  cleanup();
  useGame.getState().disconnect();
  localStorage.removeItem(WORLD_KEY);
  localStorage.removeItem(UI_KEY);
  vi.unstubAllEnvs();
});

describe('interface style', () => {
  it('is Koala in a browser that never chose, and keeps a saved choice', async () => {
    const fresh = async (saved: object | null) => {
      if (saved) localStorage.setItem(UI_KEY, JSON.stringify(saved));
      else localStorage.removeItem(UI_KEY);
      vi.resetModules();
      const { useUi: store } = await import('../src/state/ui');
      return store.getState().uiStyle;
    };
    expect(await fresh(null)).toBe('koala');
    expect(document.documentElement.dataset.ui).toBe('koala');
    // An update keeps the owner's choice, and the theme saved next to it.
    expect(await fresh({ theme: 'light', uiStyle: 'classic' })).toBe('classic');
    expect(document.documentElement.dataset.ui).toBe('classic');
    // A saved value from nowhere falls back to the default.
    expect(await fresh({ uiStyle: 'neon' })).toBe('koala');
  });

  it('switches on the start screen at once and is remembered', () => {
    useGame.setState({ onboarding: true });
    render(<App />);
    expect($('[data-testid="style-koala"]')!.getAttribute('aria-pressed')).toBe('true');
    click('[data-testid="style-classic"]');
    expect(document.documentElement.dataset.ui).toBe('classic');
    expect($('[data-testid="style-classic"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(savedStyle()).toBe('classic');
    // Still the start screen: the choice is not a step of it.
    expect($('[data-testid="start-pitch"]')).not.toBeNull();
    click('[data-testid="style-koala"]');
    expect(document.documentElement.dataset.ui).toBe('koala');
  });

  it('switches style and theme in the settings without Save', () => {
    render(<App />);
    act(() => useGame.getState().openPanel('settings'));
    // In the browser demo the settings open on «Вид», which says it needs no Save.
    expect($('[data-testid="settings-tab-look"]')!.getAttribute('aria-selected')).toBe('true');
    const look = $('[data-testid="settings-look"]')!;
    expect(look.closest('[role="tabpanel"]')!.textContent).toContain('Меняется сразу');
    click('[data-testid="settings-look"] [data-testid="style-classic"]');
    expect(document.documentElement.dataset.ui).toBe('classic');
    expect(savedStyle()).toBe('classic');
    click('[data-testid="settings-look"] [data-testid="theme-light"]');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect($('[data-testid="theme-light"]')!.getAttribute('aria-pressed')).toBe('true');
    // The dialog stays open: nothing here waits for Save.
    expect($('[data-testid="settings-look"]')).not.toBeNull();
  });

  it('turns the pixel cursor off and back on in the settings', () => {
    render(<App />);
    act(() => useGame.getState().openPanel('settings'));
    const box = $<HTMLInputElement>('[data-testid="settings-look"] [data-testid="settings-pixel-cursor"]')!;
    expect(box.closest('label')!.textContent).toContain('Пиксельный курсор');
    expect(box.checked).toBe(true);
    click('[data-testid="settings-pixel-cursor"]');
    expect(document.documentElement.dataset.cursor).toBe('system');
    expect(JSON.parse(localStorage.getItem(UI_KEY) ?? '{}').pixelCursor).toBe(false);
    click('[data-testid="settings-pixel-cursor"]');
    expect(document.documentElement.dataset.cursor).toBe('pixel');
  });

  it('chooses the graphics in the settings, not in the sound menu', () => {
    render(<App />);
    click('.audio > button');
    expect($('.audio__menu')!.textContent).not.toContain('Качество графики');
    expect($('[data-testid="sound-on"]')!.getAttribute('role')).toBe('switch');
    click('.audio > button');
    act(() => useGame.getState().openPanel('settings'));
    const graphics = $('[data-testid="settings-look"] [data-testid="settings-graphics"]')!;
    expect(graphics.textContent).toContain('Качество графики');
    expect(graphics.textContent).toContain('Сейчас:');
    click('[data-testid="quality-low"]');
    expect(quality.choice).toBe('low');
    expect($('[data-testid="quality-low"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(graphics.textContent).not.toContain('Сейчас:');
    click('[data-testid="quality-auto"]');
    expect(quality.choice).toBe('auto');
  });

  it('turns every on/off setting with a switch, not a checkbox', () => {
    render(<App />);
    act(() => useGame.getState().openPanel('settings'));
    const boxes = [
      ...document.querySelectorAll<HTMLInputElement>('[data-testid="settings"] input[type="checkbox"]'),
    ];
    expect(boxes.length).toBeGreaterThan(0);
    for (const box of boxes) expect(box.getAttribute('role')).toBe('switch');
  });

  it('draws the controls with the same Tabler icons in both styles', () => {
    render(<App />);
    const rail = () => $('[data-rail="team"]')!;
    const help = () => $('[data-testid="open-help"]')!;
    for (const style of ['koala', 'classic'] as const) {
      act(() => useUi.getState().setUiStyle(style));
      expect(rail().querySelector('svg.icon[data-icon="team"]')).not.toBeNull();
      expect(rail().textContent).toBe('');
      expect(help().querySelector('svg.icon[data-icon="help"]')).not.toBeNull();
      expect(help().textContent).toBe('');
    }
  });

  it('picks the office theme in the settings: classic at first, remembered, a card each', () => {
    render(<App />);
    act(() => useGame.getState().openPanel('settings'));
    const field = $('[data-testid="settings-look"] [data-testid="settings-office-theme"]')!;
    expect(field.textContent).toContain('Тема офиса');
    expect(field.querySelector('[role="radiogroup"]')).not.toBeNull();
    const classic = $<HTMLInputElement>('[data-testid="office-theme-classic"]')!;
    const neon = $<HTMLInputElement>('[data-testid="office-theme-neon"]')!;
    expect(classic.checked).toBe(true);
    expect(neon.closest('label')!.textContent).toContain('Неон');
    click('[data-testid="office-theme-neon"]');
    expect(useUi.getState().officeTheme).toBe('neon');
    expect(JSON.parse(localStorage.getItem(UI_KEY) ?? '{}').officeTheme).toBe('neon');
    expect($<HTMLInputElement>('[data-testid="office-theme-neon"]')!.checked).toBe(true);
    // The interface keeps its own look: the office theme is the office's alone.
    expect(document.documentElement.dataset.ui).toBe('koala');
    expect(document.documentElement.dataset.theme).toBe('dark');
    click('[data-testid="office-theme-classic"]');
    expect(useUi.getState().officeTheme).toBe('classic');
  });

  it('starts the office in the saved theme, and in the classic one when the saved name is unknown', async () => {
    const fresh = async (saved: object) => {
      localStorage.setItem(UI_KEY, JSON.stringify(saved));
      vi.resetModules();
      const { useUi: store } = await import('../src/state/ui');
      return store.getState().officeTheme;
    };
    expect(await fresh({})).toBe('classic');
    expect(await fresh({ officeTheme: 'neon' })).toBe('neon');
    expect(await fresh({ officeTheme: 'space' })).toBe('classic');
  });

  it('toggles from the command palette, naming the other style', () => {
    render(<App />);
    act(() => useUi.getState().setPaletteOpen(true));
    const command = $('[data-command="ui_style"]')!;
    expect(command.textContent).toContain('Стиль интерфейса: Классический');
    click('[data-command="ui_style"]');
    expect(document.documentElement.dataset.ui).toBe('classic');
    act(() => useUi.getState().setPaletteOpen(true));
    expect($('[data-command="ui_style"]')!.textContent).toContain('Стиль интерфейса: Koala');
  });
});
