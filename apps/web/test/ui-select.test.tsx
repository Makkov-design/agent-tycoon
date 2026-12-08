import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { App } from '../src/App';
import { i18n } from '../src/i18n';
import { WORLD_KEY } from '../src/state/backend';
import { useGame } from '../src/state/store';
import { UI_KEY, useUi } from '../src/state/ui';
import { isLayerOpen } from '../src/ui/Modal';
import { Dialog } from '../src/ui/kit/Dialog';
import { Popover } from '../src/ui/kit/Popover';
import { Select } from '../src/ui/kit/Select';
import type { SelectOption } from '../src/ui/kit/Select';
import { pick } from './pick';

vi.mock('../src/ui/OfficeCanvas', () => ({ OfficeCanvas: () => null, getScene: () => null }));

beforeEach(async () => {
  await i18n.changeLanguage('ru');
});
afterEach(cleanup);

type Fruit = 'apple' | 'banana' | 'cherry' | 'date';
const FRUITS: SelectOption<Fruit>[] = [
  { value: 'apple', label: 'Apple', hint: 'Red or green' },
  { value: 'banana', label: 'Banana' },
  { value: 'cherry', label: 'Cherry', disabled: true },
  { value: 'date', label: 'Date' },
];

function Fruits({ onChange = () => {}, start = 'banana' }: { onChange?: (v: Fruit) => void; start?: Fruit }) {
  const [value, setValue] = useState<Fruit>(start);
  return (
    <Select
      value={value}
      options={FRUITS}
      onChange={(v) => {
        setValue(v);
        onChange(v);
      }}
      label="Фрукт"
      testId="fruit"
    />
  );
}

const combo = () => screen.getByRole('combobox', { name: 'Фрукт' });
const list = () => document.querySelector<HTMLElement>('[role="listbox"]');
const active = () => document.getElementById(combo().getAttribute('aria-activedescendant') ?? '');
function key(k: string, init: KeyboardEventInit = {}): void {
  act(() => {
    fireEvent.keyDown(combo(), { key: k, ...init });
  });
}

describe('Select', () => {
  it('shows the value and opens its own list over the page, not the browser’s', () => {
    const onChange = vi.fn();
    render(<Fruits onChange={onChange} />);
    expect(combo().textContent).toBe('Banana');
    expect(combo().getAttribute('aria-expanded')).toBe('false');
    expect(list()).toBeNull();
    act(() => {
      fireEvent.click(combo());
    });
    expect(combo().getAttribute('aria-expanded')).toBe('true');
    // The list hangs off the page itself, so no dialog's edge can cut it.
    expect(list()!.closest('.select-layer')!.parentElement).toBe(document.body);
    const options = screen.getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['AppleRed or green', 'Banana', 'Cherry', 'Date']);
    expect(options[1]!.getAttribute('aria-selected')).toBe('true');
    expect(options[2]!.getAttribute('aria-disabled')).toBe('true');
    expect(isLayerOpen()).toBe(true);
    act(() => {
      fireEvent.click(options[3]!);
    });
    expect(onChange).toHaveBeenCalledWith('date');
    expect(list()).toBeNull();
    expect(combo().textContent).toBe('Date');
    expect(isLayerOpen()).toBe(false);
  });

  it('works from the keyboard: arrows, Home and End skip what cannot be picked, Enter picks, Escape keeps', () => {
    const onChange = vi.fn();
    render(<Fruits onChange={onChange} />);
    key('ArrowDown');
    expect(list()).not.toBeNull();
    expect(active()!.textContent).toBe('Banana');
    key('ArrowDown');
    expect(active()!.textContent).toBe('Date');
    key('ArrowDown');
    expect(active()!.textContent).toBe('Date');
    key('Home');
    expect(active()!.textContent).toContain('Apple');
    key('Escape');
    expect(list()).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    key('Enter');
    key('End');
    key('ArrowUp');
    expect(active()!.textContent).toBe('Banana');
    key('ArrowUp');
    key('Enter');
    expect(onChange).toHaveBeenCalledWith('apple');
    expect(list()).toBeNull();
    // Space opens too, and Tab only closes.
    key(' ');
    expect(list()).not.toBeNull();
    key('Tab');
    expect(list()).toBeNull();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('jumps to an option by its first letters', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const onChange = vi.fn();
      render(<Fruits onChange={onChange} start="apple" />);
      key('d');
      expect(list()).not.toBeNull();
      expect(active()!.textContent).toBe('Date');
      // Letters typed together make a word; after a pause a new search starts.
      key('a');
      expect(active()!.textContent).toBe('Date');
      vi.advanceTimersByTime(1000);
      key('b');
      expect(active()!.textContent).toBe('Banana');
      key('Enter');
      expect(onChange).toHaveBeenCalledWith('banana');
    } finally {
      vi.useRealTimers();
    }
  });

  it('inside a dialog: Escape and a click beside the list close only the list', () => {
    const onClose = vi.fn();
    render(
      <Dialog title="Окно" onClose={onClose}>
        <Fruits />
      </Dialog>,
    );
    act(() => {
      fireEvent.click(combo());
    });
    key('Escape');
    expect(list()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    act(() => {
      fireEvent.click(combo());
    });
    const layer = document.querySelector('.select-layer')!;
    act(() => {
      fireEvent.pointerDown(layer);
      fireEvent.mouseDown(layer);
      fireEvent.click(layer);
    });
    expect(list()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Окно' })).toBeTruthy();
  });

  it('inside a popover: picking an option leaves the popover open', () => {
    function Panel() {
      const [open, setOpen] = useState(true);
      return (
        <Popover open={open} onClose={() => setOpen(false)} trigger={<button>Звук</button>} label="Панель">
          <Fruits />
        </Popover>
      );
    }
    render(<Panel />);
    pick(combo(), 'date');
    expect(combo().textContent).toBe('Date');
    expect(screen.getByRole('dialog', { name: 'Панель' })).toBeTruthy();
  });

  it('does nothing while disabled', () => {
    render(
      <Select value="a" options={[{ value: 'a', label: 'A' }]} onChange={() => {}} label="Фрукт" disabled />,
    );
    act(() => {
      fireEvent.click(combo());
    });
    key('ArrowDown');
    expect(list()).toBeNull();
  });
});

describe('the language in the top bar', () => {
  beforeEach(() => {
    localStorage.removeItem(WORLD_KEY);
    localStorage.removeItem(UI_KEY);
    vi.stubEnv('VITE_BACKEND', 'local');
    useGame.setState({ onboarding: false, panel: null, celebrate: null, tour: null, selectedAgentId: null });
    useUi.setState({ docks: { team: true, tasks: true, feed: false } });
  });
  afterEach(() => {
    cleanup();
    useGame.getState().disconnect();
    localStorage.removeItem(WORLD_KEY);
    localStorage.removeItem(UI_KEY);
    vi.unstubAllEnvs();
  });

  it('is the kit’s drop-down, and letters typed into it find a language instead of a shortcut', async () => {
    render(<App />);
    const lang = screen.getByRole('combobox', { name: 'Язык' });
    expect(lang.textContent).toBe('RU');
    act(() => {
      lang.focus();
      fireEvent.keyDown(lang, { key: 't' });
    });
    // T would fold the team panel; here it only looked for a language starting with it.
    expect(useUi.getState().docks.team).toBe(true);
    // After a pause, E starts a new search.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.advanceTimersByTime(1000);
    act(() => {
      fireEvent.keyDown(lang, { key: 'e' });
    });
    vi.useRealTimers();
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['RUРусский', 'ENEnglish']);
    act(() => {
      fireEvent.keyDown(lang, { key: 'Enter' });
    });
    expect(i18n.language).toBe('en');
    await i18n.changeLanguage('ru');
  });
});
