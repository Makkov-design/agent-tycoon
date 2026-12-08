import { createContext, useContext, useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/** Open dialogs and popovers, innermost last: only the top one reacts to Escape and Tab. */
const stack: symbol[] = [];

/** True while any dialog, popover or the tour is open: the app's global hotkeys wait until it closes. */
export function isLayerOpen(): boolean {
  return stack.length > 0;
}

/**
 * Registers an overlay (a dialog, a popover, the tour) while `active`; the returned
 * handle tells whether it is the topmost one, which alone may handle keys.
 */
export function useLayer(active = true): { isTop: () => boolean } {
  const token = useRef<symbol | null>(null);
  useEffect(() => {
    if (!active) return;
    const own = Symbol('layer');
    token.current = own;
    stack.push(own);
    return () => {
      const index = stack.indexOf(own);
      if (index >= 0) stack.splice(index, 1);
      if (token.current === own) token.current = null;
    };
  }, [active]);
  const [api] = useState(() => ({ isTop: () => token.current !== null && stack.at(-1) === token.current }));
  return api;
}

const TitleId = createContext<string | undefined>(undefined);

/** The dialog's heading; the dialog is labelled by it. */
export function ModalTitle({ children, className }: { children: ReactNode; className?: string }) {
  const id = useContext(TitleId);
  return (
    <h3 id={id} className={className}>
      {children}
    </h3>
  );
}

interface ModalProps {
  /** Escape and a click on the backdrop call it; without it the dialog can only be left by its own buttons. */
  onClose?: () => void;
  /** Extra classes for the backdrop (`modal--…`). */
  className?: string;
  /** Extra classes for the card (`modal__card--…`). */
  cardClassName?: string;
  /** Render the card as a form, e.g. for a dialog with a submit button. */
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void;
  /** `data-testid` of the card. */
  testId?: string;
  children: ReactNode;
}

/**
 * An accessible modal dialog: labelled by its ModalTitle, closes on Escape,
 * keeps Tab inside and gives focus back to where it was when it closes.
 */
export function Modal({ onClose, className, cardClassName, onSubmit, testId, children }: ModalProps) {
  const titleId = useId();
  // Read before the first commit: an autoFocus inside the dialog moves focus during it.
  const [opener] = useState(() =>
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  const cardRef = useRef<HTMLElement | null>(null);
  const downOnBackdrop = useRef(false);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  const layer = useLayer();

  useEffect(() => {
    const card = cardRef.current;
    // Respect an autoFocus inside the dialog; otherwise focus the card itself.
    if (card && !card.contains(document.activeElement)) card.focus();

    const onKey = (e: KeyboardEvent) => {
      if (!layer.isTop() || !card) return;
      if (e.key === 'Escape') {
        // The dialog owns Escape: the app's shortcuts (deselect, close panel) must not act too.
        e.stopPropagation();
        if (closeRef.current) {
          e.preventDefault();
          closeRef.current();
        }
        return;
      }
      if (e.key !== 'Tab') return;
      const items = Array.from(card.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => !el.closest('[inert]'),
      );
      const first = items[0];
      const last = items.at(-1);
      if (!first || !last) {
        e.preventDefault();
        card.focus();
        return;
      }
      const active = document.activeElement;
      if (!card.contains(active)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && (active === first || active === card)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    // Capture on window runs before the app's own keydown handler.
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      // Give focus back once the dialog is really gone (StrictMode re-runs effects on a live dialog).
      queueMicrotask(() => {
        if (!card?.isConnected && opener?.isConnected) opener.focus();
      });
    };
  }, [opener, layer]);

  const cardProps = {
    className: `modal__card${cardClassName ? ` ${cardClassName}` : ''}`,
    role: 'dialog',
    'aria-modal': true,
    'aria-labelledby': titleId,
    tabIndex: -1,
    style: { outline: 'none' },
    'data-testid': testId,
  } as const;

  return (
    <div
      className={`modal${className ? ` ${className}` : ''}`}
      onMouseDown={(e) => {
        downOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        // Only a click that started and ended on the backdrop closes: not a text selection dragged out of an input.
        if (e.target === e.currentTarget && downOnBackdrop.current) onClose?.();
        downOnBackdrop.current = false;
      }}
    >
      <TitleId.Provider value={titleId}>
        {onSubmit ? (
          <form {...cardProps} ref={(el) => void (cardRef.current = el)} onSubmit={onSubmit}>
            {children}
          </form>
        ) : (
          <div {...cardProps} ref={(el) => void (cardRef.current = el)}>
            {children}
          </div>
        )}
      </TitleId.Provider>
    </div>
  );
}
