import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

/** The scene's chunk fails to load the first time (a dropped connection), then loads. */
let loads = 0;
let made = 0;
vi.mock('../src/scene/OfficeScene', () => {
  loads++;
  if (loads === 1) throw new Error('chunk failed');
  return {
    OfficeScene: class {
      constructor() {
        made++;
      }
      prepare(): void {}
      init(): Promise<boolean> {
        return Promise.resolve(true);
      }
      destroy(): void {}
      setWorld(): void {}
      setSelected(): void {}
      play(): void {}
      showEvents(): void {}
      relabel(): void {}
      setTheme(): void {}
      setOfficeTheme(): void {}
    },
  };
});

const { OfficeCanvas } = await import('../src/ui/OfficeCanvas');
const { i18n } = await import('../src/i18n');

describe('OfficeCanvas loading', () => {
  it('says the office is loading, offers a retry when its code fails to load, and starts on retry', async () => {
    await i18n.changeLanguage('en');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<OfficeCanvas />);
    expect(screen.getByRole('status').textContent).toBe('Loading the office…');
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.getByRole('alert').textContent).toContain('Could not load the office view');
    expect(made).toBe(0);
    fireEvent.click(retry);
    await act(() => vi.waitFor(() => expect(made).toBe(1)));
    await act(() => vi.waitFor(() => expect(screen.queryByRole('status')).toBe(null)));
    expect(screen.queryByRole('alert')).toBe(null);
  });
});
