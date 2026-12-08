import { act, fireEvent } from '@testing-library/react';

/**
 * Picks `value` in a drop-down of the interface kit (kit/Select.tsx) as a player would: a click
 * opens its list, a click on the option chooses it. `target` is the drop-down or a selector.
 */
export function pick(target: Element | string, value: string): void {
  const button = typeof target === 'string' ? document.querySelector(target) : target;
  if (!button) throw new Error(`no ${String(target)}`);
  act(() => {
    fireEvent.click(button);
  });
  const list = document.getElementById(button.getAttribute('aria-controls') ?? '');
  const option = list?.querySelector(`[role="option"][data-value="${value}"]`);
  if (!option) throw new Error(`no option ${value} in ${String(target)}`);
  act(() => {
    fireEvent.click(option);
  });
}
