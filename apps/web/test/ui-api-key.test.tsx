import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { createWorld } from '@agent-tycoon/shared';
import type { ApiKeySource, World } from '@agent-tycoon/shared';
import { App } from '../src/App';
import { i18n } from '../src/i18n';
import { WORLD_KEY } from '../src/state/backend';
import { useGame } from '../src/state/store';
import { UI_KEY } from '../src/state/ui';
import { keyValid } from '../src/ui/SettingsModal';
import { pick } from './pick';

vi.mock('../src/ui/OfficeCanvas', () => ({ OfficeCanvas: () => null, getScene: () => null }));

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);

function click(selector: string): void {
  const el = $(selector);
  if (!el) throw new Error(`nothing to click: ${selector}`);
  act(() => {
    fireEvent.click(el);
  });
}

const KEY = `sk-ant-api03-${'a'.repeat(40)}`;

function keyWorld(source: ApiKeySource): World {
  const base = createWorld({ seed: 3, companyName: 'X' });
  return {
    ...base,
    settings: {
      ...base.settings,
      mode: 'real',
      repoPath: '/repo',
      apiKeySource: source,
      agents: { ...base.settings.agents, auth: 'apiKey' },
    },
  };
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

function openSettings(source: ApiKeySource): void {
  render(<App />);
  act(() => {
    useGame.getState().disconnect();
    useGame.setState({ world: keyWorld(source), backend: 'server', send });
  });
  act(() => useGame.getState().openPanel('settings'));
}

function sent(type: string): Record<string, unknown>[] {
  return send.mock.calls.map(([m]) => m as Record<string, unknown>).filter((m) => m.type === type);
}

describe('the API key in the settings', () => {
  it('knows what a key looks like', () => {
    expect(keyValid(KEY)).toBe(true);
    expect(keyValid(`  ${KEY}  `)).toBe(true);
    expect(keyValid('sk-ant-short')).toBe(false);
    expect(keyValid('hello')).toBe(false);
  });

  it('with no key: a hidden box, saved by its button and then cleared', () => {
    openSettings(null);
    const input = $<HTMLInputElement>('[data-testid="api-key-input"]')!;
    expect(input.type).toBe('password');
    expect(document.body.textContent).toContain('без него агенты не начнут работу');
    expect($<HTMLButtonElement>('[data-testid="api-key-save"]')!.disabled).toBe(true);
    act(() => {
      fireEvent.change(input, { target: { value: 'oops' } });
    });
    expect(document.body.textContent).toContain('начинается с sk-ant-');
    act(() => {
      fireEvent.change(input, { target: { value: KEY } });
    });
    click('[data-testid="api-key-save"]');
    expect(sent('set_api_key')).toEqual([{ type: 'set_api_key', key: KEY }]);
    expect($<HTMLInputElement>('[data-testid="api-key-input"]')!.value).toBe('');
    expect(document.body.innerHTML).not.toContain(KEY);
  });

  it('Enter in the box saves the key and keeps the dialog open', () => {
    openSettings(null);
    act(() => {
      fireEvent.change($('[data-testid="api-key-input"]')!, { target: { value: KEY } });
    });
    act(() => {
      fireEvent.keyDown($('[data-testid="api-key-input"]')!, { key: 'Enter' });
    });
    expect(sent('set_api_key')).toHaveLength(1);
    expect(sent('configure')).toHaveLength(0);
    expect($('[data-testid="api-key-input"]')).not.toBeNull();
  });

  it('a pasted key goes with the form when it was not saved on its own', () => {
    openSettings(null);
    act(() => {
      fireEvent.change($('[data-testid="api-key-input"]')!, { target: { value: KEY } });
    });
    click('[data-testid="settings-save"]');
    const order = send.mock.calls.map(([m]) => (m as { type: string }).type);
    expect(order.indexOf('set_api_key')).toBeLessThan(order.indexOf('configure'));
    expect(document.body.innerHTML).not.toContain(KEY);
  });

  it('a box holding something that is not a key keeps the dialog from closing', () => {
    openSettings(null);
    const save = () => $<HTMLButtonElement>('[data-testid="settings-save"]');
    // Nothing typed, nothing to save: one button closes.
    expect(save()).toBeNull();
    act(() => {
      fireEvent.change($('[data-testid="api-key-input"]')!, { target: { value: `"${KEY}` } });
    });
    expect(save()!.disabled).toBe(true);
    expect(document.body.textContent).toContain('Исправьте ключ на вкладке «Агенты»');
    act(() => {
      fireEvent.change($('[data-testid="api-key-input"]')!, { target: { value: '' } });
    });
    expect(save()).toBeNull();
    expect($('[data-testid="settings-done"]')).not.toBeNull();
  });

  it('the key box is not offered to the browser password list', () => {
    openSettings(null);
    expect($('[data-testid="api-key-input"]')!.getAttribute('autocomplete')).toBe('new-password');
  });

  it('a saved key is never shown: it can be replaced or forgotten', () => {
    openSettings('saved');
    expect($('[data-testid="api-key-saved"]')!.textContent).toContain('Ключ сохранён');
    expect($('[data-testid="api-key-input"]')).toBeNull();
    click('[data-testid="api-key-forget"]');
    expect(sent('set_api_key')).toEqual([{ type: 'set_api_key', key: null }]);
    click('[data-testid="api-key-saved"] button');
    expect($('[data-testid="api-key-input"]')).not.toBeNull();
    expect(document.body.textContent).toContain('Новый ключ заменит сохранённый');
  });

  it('the server key from its environment is read-only', () => {
    openSettings('env');
    expect($('[data-testid="api-key-env"]')!.textContent).toContain('ANTHROPIC_API_KEY');
    expect($('[data-testid="api-key-input"]')).toBeNull();
    expect($('[data-testid="api-key-forget"]')).toBeNull();
    expect(document.body.textContent).not.toContain(i18n.t('settings.keyHint'));
  });

  it('a subscription sign-in shows no key at all', () => {
    openSettings(null);
    pick('[data-testid="settings-auth"]', 'subscription');
    expect($('[data-testid="api-key-input"]')).toBeNull();
  });
});
