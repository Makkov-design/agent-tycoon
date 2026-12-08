import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { i18n } from '../src/i18n';
import { isLayerOpen } from '../src/ui/Modal';
import { ChoiceCards } from '../src/ui/kit/ChoiceCards';
import { ConfirmHost, confirmDialog } from '../src/ui/kit/Confirm';
import { Dialog } from '../src/ui/kit/Dialog';
import { Disclosure } from '../src/ui/kit/Disclosure';
import { Popover } from '../src/ui/kit/Popover';
import { Steps } from '../src/ui/kit/Steps';
import { Switch } from '../src/ui/kit/Switch';
import { Tabs, tabPanel } from '../src/ui/kit/Tabs';

beforeEach(async () => {
  await i18n.changeLanguage('ru');
});
afterEach(cleanup);

describe('Dialog', () => {
  it('has a head with the title and a close button, a body and a footer with the actions', () => {
    const onClose = vi.fn();
    render(
      <Dialog
        title="Нанять"
        subtitle="шаг"
        onClose={onClose}
        footerStart={<span>слева</span>}
        footer={<button>Готово</button>}
        testId="d"
      >
        <p>тело</p>
      </Dialog>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Нанять' });
    expect(dialog.className).toContain('dialog--m');
    expect(dialog.querySelector('.dialog__head')?.textContent).toContain('шаг');
    expect(dialog.querySelector('.dialog__body')?.textContent).toBe('тело');
    const foot = dialog.querySelector('.dialog__foot')!;
    expect(foot.firstElementChild?.textContent).toBe('слева');
    expect(foot.lastElementChild?.textContent).toBe('Готово');
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('is a form when it has onSubmit, and has no footer without actions', () => {
    const onSubmit = vi.fn((e: { preventDefault(): void }) => e.preventDefault());
    render(
      <Dialog title="Форма" size="s" onClose={() => {}} onSubmit={onSubmit} testId="f">
        <input aria-label="имя" />
      </Dialog>,
    );
    const form = screen.getByTestId('f');
    expect(form.tagName).toBe('FORM');
    expect(form.className).toContain('dialog--s');
    expect(form.querySelector('.dialog__foot')).toBeNull();
    fireEvent.submit(form);
    expect(onSubmit).toHaveBeenCalled();
  });
});

describe('Dialog heights', () => {
  it('keeps one height with height="fixed", and splits the body with split', () => {
    render(
      <Dialog title="История" height="fixed" split onClose={() => {}} testId="h">
        <div className="dialog__pane">тело</div>
      </Dialog>,
    );
    const dialog = screen.getByTestId('h');
    expect(dialog.className).toContain('dialog--fixed');
    expect(dialog.className).toContain('dialog--split');
    cleanup();
    render(
      <Dialog title="Обычное" onClose={() => {}} testId="d">
        <p>тело</p>
      </Dialog>,
    );
    expect(screen.getByTestId('d').className).not.toMatch(/dialog--(fixed|split)/);
  });
});

describe('Steps', () => {
  it('marks the current step and makes the done ones a way back', () => {
    const onStep = vi.fn();
    render(<Steps steps={['Роль', 'Профиль', 'Готово']} current={1} onStep={onStep} />);
    const items = document.querySelectorAll('.steps__item');
    expect([...items].map((li) => li.className.split('--')[1])).toEqual(['done', 'current', 'next']);
    expect(items[1]!.getAttribute('aria-current')).toBe('step');
    expect(screen.getByRole('list').getAttribute('aria-label')).toBe('Шаг 2 из 3');
    // Only the done step is a button.
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button'));
    expect(onStep).toHaveBeenCalledWith(0);
  });
});

describe('Tabs', () => {
  function Sections({ orientation }: { orientation?: 'horizontal' | 'vertical' }) {
    const [tab, setTab] = useState<'a' | 'b' | 'c'>('a');
    return (
      <>
        <Tabs
          id="t"
          label="Разделы"
          orientation={orientation}
          current={tab}
          onChange={setTab}
          tabs={[
            { id: 'a', label: 'Первый' },
            { id: 'b', label: 'Второй', mark: <i className="dot" /> },
            { id: 'c', label: 'Третий' },
          ]}
        />
        {(['a', 'b', 'c'] as const).map((id) => (
          <section key={id} {...tabPanel('t', id, tab)}>
            <input aria-label={`поле ${id}`} />
          </section>
        ))}
      </>
    );
  }

  it('shows one panel, keeps the others mounted, and moves with the arrows, Home and End', () => {
    render(<Sections orientation="vertical" />);
    const list = screen.getByRole('tablist', { name: 'Разделы' });
    expect(list.getAttribute('aria-orientation')).toBe('vertical');
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false']);
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);
    expect(tabs[1]!.querySelector('.dot')).not.toBeNull();
    // The hidden panels are still there, so what was typed in them stays.
    expect(document.querySelectorAll('[role="tabpanel"]')).toHaveLength(3);
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(tabs[0]!.id);

    fireEvent.keyDown(list, { key: 'ArrowUp' });
    expect(tabs[2]!.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tabs[2]);
    fireEvent.keyDown(list, { key: 'Home' });
    expect(tabs[0]!.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(list, { key: 'End' });
    expect(tabs[2]!.getAttribute('aria-selected')).toBe('true');
    // Left and right belong to a row, not a column.
    fireEvent.keyDown(list, { key: 'ArrowRight' });
    expect(tabs[2]!.getAttribute('aria-selected')).toBe('true');
    fireEvent.click(tabs[1]!);
    expect(screen.getByRole('tabpanel').id).toBe('t-panel-b');
  });
});

describe('Switch', () => {
  function Toggle({ disabled = false }: { disabled?: boolean }) {
    const [on, setOn] = useState(false);
    return (
      <Switch
        checked={on}
        onChange={setOn}
        label="Звук"
        hint="Эффекты и музыка"
        disabled={disabled}
        testId="s"
      />
    );
  }

  it('is an on/off switch with what it does under its label, toggled by a click anywhere on it', () => {
    render(<Toggle />);
    const input = screen.getByRole('switch', { name: /Звук/ });
    expect(input.getAttribute('type')).toBe('checkbox');
    expect(input.closest('label')!.querySelector('.switch__hint')?.textContent).toBe('Эффекты и музыка');
    expect((input as HTMLInputElement).checked).toBe(false);
    fireEvent.click(input.closest('label')!.querySelector('.switch__label')!);
    expect((input as HTMLInputElement).checked).toBe(true);
    fireEvent.click(input);
    expect((input as HTMLInputElement).checked).toBe(false);
  });

  it('does not change while disabled', () => {
    render(<Toggle disabled />);
    const input = screen.getByRole<HTMLInputElement>('switch');
    expect(input.disabled).toBe(true);
    fireEvent.click(input.closest('label')!);
    expect(input.checked).toBe(false);
  });
});

describe('ChoiceCards', () => {
  function Pick({ onConfirm }: { onConfirm?: (v: string) => void }) {
    const [value, setValue] = useState<'a' | 'b' | null>(null);
    return (
      <ChoiceCards
        name="pick"
        label="Выбор"
        value={value}
        onChange={setValue}
        onConfirm={onConfirm}
        options={[
          { value: 'a', title: 'Первый', text: 'про первый', aside: '1', testId: 'a' },
          { value: 'b', title: 'Второй', testId: 'b' },
        ]}
      />
    );
  }

  it('is a radio group of cards that says what each means; none chosen until one is', () => {
    const onConfirm = vi.fn();
    render(<Pick onConfirm={onConfirm} />);
    expect(screen.getByRole('radiogroup', { name: 'Выбор' })).not.toBeNull();
    const a = screen.getByTestId<HTMLInputElement>('a');
    expect(a.checked).toBe(false);
    expect(a.closest('label')?.textContent).toContain('про первый');
    fireEvent.click(a);
    expect(a.checked).toBe(true);
    expect(a.closest('label')?.className).toContain('is-on');
    fireEvent.doubleClick(screen.getByTestId('b').closest('label')!);
    expect(onConfirm).toHaveBeenCalledWith('b');
  });
});

describe('Disclosure', () => {
  it('folds its content under a line that names it and says the current values', () => {
    render(
      <Disclosure title="Тонкая настройка" summary="как в офисе" testId="d">
        <input aria-label="модель" />
      </Disclosure>,
    );
    const details = screen.getByTestId<HTMLDetailsElement>('d');
    expect(details.open).toBe(false);
    expect(details.querySelector('summary')?.textContent).toContain('как в офисе');
  });
});

describe('Popover', () => {
  function Drop() {
    const [open, setOpen] = useState(false);
    return (
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        label="Офис"
        testId="pop"
        trigger={
          <button aria-expanded={open} onClick={() => setOpen(!open)}>
            ур. 1
          </button>
        }
      >
        <p>внутри</p>
      </Popover>
    );
  }

  it('opens from its button, is a layer while open, and closes on a click outside or Escape', () => {
    render(<Drop />);
    const button = screen.getByRole('button', { name: 'ур. 1' });
    fireEvent.click(button);
    expect(screen.getByRole('dialog', { name: 'Офис' }).textContent).toBe('внутри');
    expect(isLayerOpen()).toBe(true);
    // A click inside keeps it.
    fireEvent.pointerDown(screen.getByText('внутри'));
    expect(screen.queryByTestId('pop')).not.toBeNull();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId('pop')).toBeNull();
    expect(isLayerOpen()).toBe(false);

    fireEvent.click(button);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('pop')).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});

describe('confirmDialog', () => {
  it('answers yes or no with the app’s own dialog; a second question answers the first «no»', async () => {
    render(<ConfirmHost />);
    let first!: Promise<boolean>;
    act(() => {
      first = confirmDialog({
        title: 'Уволить Аду?',
        text: 'Задача вернётся',
        confirm: 'Уволить',
        danger: true,
      });
    });
    expect(screen.getByRole('dialog', { name: 'Уволить Аду?' }).textContent).toContain('Задача вернётся');
    expect(screen.getByTestId('confirm-yes').className).toContain('btn--danger');

    let second!: Promise<boolean>;
    act(() => {
      second = confirmDialog({ title: 'Точно?', confirm: 'Да' });
    });
    await expect(first).resolves.toBe(false);
    expect(screen.getByRole('dialog', { name: 'Точно?' })).not.toBeNull();
    act(() => {
      fireEvent.click(screen.getByTestId('confirm-yes'));
    });
    await expect(second).resolves.toBe(true);
    expect(screen.queryByTestId('confirm')).toBeNull();

    let third!: Promise<boolean>;
    act(() => {
      third = confirmDialog({ title: 'Ещё?', confirm: 'Да' });
    });
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    await expect(third).resolves.toBe(false);
  });
});
