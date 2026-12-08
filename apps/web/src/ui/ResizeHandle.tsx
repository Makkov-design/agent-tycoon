import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { PANEL_LIMITS, PANEL_SHARE, useUi } from '../state/ui';
import type { DockName } from '../state/ui';

/** Which edge of its panel the handle sits on; dragging away from the panel makes it bigger. */
const EDGE: Record<DockName, 'right' | 'left' | 'top'> = { team: 'right', tasks: 'left', feed: 'top' };

/** The classes on <html> that hold the resize cursor and stop text selection while dragging. */
const DRAGGING = ['is-resizing', 'is-resizing-x', 'is-resizing-y'];

/** A keyboard step, in pixels. */
const STEP = 16;

/**
 * The panel's size as far as the window lets it grow: a dock up to 35% of the window, the feed up
 * to 75% of the office, never under the panel's default (the same caps `applyPanelSizes` puts in
 * the stylesheet) nor under its size now, so growing a panel never shrinks it.
 */
function cap(panel: DockName, el: HTMLElement, now: number): number {
  const { max, floor } = PANEL_LIMITS[panel];
  const room =
    panel === 'feed' ? (el.parentElement?.getBoundingClientRect().height ?? Infinity) : window.innerWidth;
  return Math.min(max, Math.max((room * PANEL_SHARE[panel]) / 100, floor, now));
}

/**
 * The strip on a panel's inner edge (the team dock's right, the tasks dock's left, the feed's top)
 * that drags the panel wider or taller. A double click (or Enter) puts the default size back; the
 * arrow keys move it in steps for those who would rather not drag.
 */
export function ResizeHandle({ panel }: { panel: DockName }) {
  const { t } = useTranslation();
  const setSize = useUi((s) => s.setPanelSize);
  /** The size and the reachable maximum as they are on screen, for assistive technology. */
  const [shown, setShown] = useState<{ now: number; max: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ start: number; from: number; max: number } | null>(null);
  const edge = EDGE[panel];
  const vertical = edge === 'top';
  // A panel closed mid-drag (its key, say) must not leave the whole window in the drag cursor.
  useEffect(
    () => () => {
      if (drag.current) document.documentElement.classList.remove(...DRAGGING);
    },
    [],
  );

  const panelOf = (handle: HTMLElement) => handle.parentElement as HTMLElement;
  const measure = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    return vertical ? rect.height : rect.width;
  };
  // Follows the panel's rendered size (a drag, a key, a reset, a window resize under a cap).
  useEffect(() => {
    const el = ref.current?.parentElement;
    if (!el) return;
    const sync = () => {
      const now = Math.round(measure(el));
      setShown({ now, max: Math.round(cap(panel, el, now)) });
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- measure only reads `vertical`, fixed per panel
  }, [panel]);
  /** How far the pointer moved away from the panel since the drag began. */
  const moved = (e: PointerEvent, start: number) => {
    if (edge === 'right') return e.clientX - start;
    if (edge === 'left') return start - e.clientX;
    return start - e.clientY;
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = panelOf(e.currentTarget);
    e.currentTarget.setPointerCapture(e.pointerId);
    const from = measure(el);
    drag.current = { start: vertical ? e.clientY : e.clientX, from, max: cap(panel, el, from) };
    document.documentElement.classList.add('is-resizing', vertical ? 'is-resizing-y' : 'is-resizing-x');
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    setSize(panel, Math.min(d.max, d.from + moved(e, d.start)), false);
  };
  const end = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    document.documentElement.classList.remove(...DRAGGING);
    const current = useUi.getState().panelSizes[panel];
    if (current !== undefined) setSize(panel, current);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Enter is the keyboard's double click: the default size back.
    if (e.key === 'Enter') {
      e.preventDefault();
      setSize(panel, null);
      return;
    }
    const grow = { right: 'ArrowRight', left: 'ArrowLeft', top: 'ArrowUp' }[edge];
    const shrink = { right: 'ArrowLeft', left: 'ArrowRight', top: 'ArrowDown' }[edge];
    if (e.key !== grow && e.key !== shrink) return;
    e.preventDefault();
    const el = panelOf(e.currentTarget);
    const now = measure(el);
    setSize(panel, Math.min(cap(panel, el, now), now + (e.key === grow ? STEP : -STEP)));
  };

  const hint = t(vertical ? 'resize.height' : 'resize.width');
  return (
    <div
      ref={ref}
      className={`resize-handle resize-handle--${edge}`}
      role="separator"
      aria-orientation={vertical ? 'horizontal' : 'vertical'}
      aria-label={t('resize.label', { panel: t(`dock.${panel}`) })}
      aria-valuemin={PANEL_LIMITS[panel].min}
      aria-valuemax={shown?.max}
      aria-valuenow={shown?.now}
      title={hint}
      tabIndex={0}
      data-testid={`resize-${panel}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => setSize(panel, null)}
      onKeyDown={onKeyDown}
    />
  );
}
