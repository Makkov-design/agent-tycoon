import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { Modal, ModalTitle } from '../src/ui/Modal';

afterEach(cleanup);

function Opener() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button onClick={() => setOpen(true)}>open</button>
      {open && (
        <Modal onClose={() => setOpen(false)}>
          <ModalTitle>Hello</ModalTitle>
          <input aria-label="name" />
          <button>ok</button>
        </Modal>
      )}
    </div>
  );
}

describe('Modal', () => {
  it('is a labelled dialog that takes focus and closes on Escape without leaking the key', async () => {
    // Stands in for the app's global shortcuts, which must not see the dialog's Escape.
    const appKeys = vi.fn();
    window.addEventListener('keydown', appKeys);
    onTestFinished(() => window.removeEventListener('keydown', appKeys));
    render(<Opener />);
    const opener = screen.getByText('open');
    opener.focus();
    fireEvent.click(opener);

    const dialog = screen.getByRole('dialog', { name: 'Hello' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.contains(document.activeElement)).toBe(true);

    fireEvent.keyDown(screen.getByLabelText('name'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(appKeys).not.toHaveBeenCalled();
    // Focus goes back to the button that opened the dialog.
    await act(async () => {});
    expect(document.activeElement).toBe(opener);
  });

  it('keeps Tab inside the dialog', () => {
    render(<Opener />);
    fireEvent.click(screen.getByText('open'));
    const input = screen.getByLabelText('name');
    const ok = screen.getByText('ok');
    ok.focus();
    fireEvent.keyDown(ok, { key: 'Tab' });
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(ok);
  });

  it('closes on a backdrop click but not on a click inside', () => {
    render(<Opener />);
    fireEvent.click(screen.getByText('open'));
    const dialog = screen.getByRole('dialog');
    fireEvent.mouseDown(dialog);
    fireEvent.click(dialog);
    expect(screen.queryByRole('dialog')).not.toBeNull();
    const backdrop = dialog.parentElement!;
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('cannot be dismissed with Escape when it has no onClose', () => {
    render(
      <Modal>
        <ModalTitle>Welcome</ModalTitle>
        <button>next</button>
      </Modal>,
    );
    fireEvent.keyDown(screen.getByText('next'), { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Welcome' })).not.toBeNull();
  });
});
