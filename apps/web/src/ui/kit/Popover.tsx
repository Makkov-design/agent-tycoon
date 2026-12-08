import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { useLayer } from '../Modal';

/**
 * A small panel that drops from its button, for something to glance at or a few quick
 * controls. A click outside or Escape closes it (Escape gives focus back to the button), and
 * while it is open it is a layer, so the app's hotkeys wait. The button is the consumer's:
 * it toggles `open` and should carry `aria-expanded`.
 */
export function Popover({
  open,
  onClose,
  trigger,
  label,
  className,
  testId,
  children,
}: {
  open: boolean;
  onClose: () => void;
  trigger: ReactNode;
  /** Names the panel for screen readers. */
  label: string;
  className?: string;
  testId?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const layer = useLayer(open);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) closeRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !layer.isTop()) return;
      // Only the popover closes: the app must not also deselect the agent.
      e.stopPropagation();
      closeRef.current();
      ref.current?.querySelector<HTMLElement>('button')?.focus();
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open, layer]);

  return (
    <div className="popover-anchor" ref={ref}>
      {trigger}
      {open && (
        <div
          className={`popover${className ? ` ${className}` : ''}`}
          role="dialog"
          aria-label={label}
          data-testid={testId}
        >
          {children}
        </div>
      )}
    </div>
  );
}
