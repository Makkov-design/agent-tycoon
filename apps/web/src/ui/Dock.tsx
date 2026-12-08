import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useUi } from '../state/ui';
import type { DockName } from '../state/ui';
import { Icon } from './Icon';
import { ResizeHandle } from './ResizeHandle';

interface DockProps {
  name: DockName;
  side: 'left' | 'right';
  title: ReactNode;
  count?: number;
  /** Buttons shown in the head before the close button. */
  actions?: ReactNode;
  /** Replaces the default head (title, count, actions) entirely, e.g. for a card with a back button. */
  head?: ReactNode;
  tour?: string;
  children: ReactNode;
}

/**
 * A panel pinned to one edge of the stage; its head carries a title, a count and a close button,
 * and its inner edge a handle that drags it wider or narrower.
 */
export function Dock({ name, side, title, count, actions, head, tour, children }: DockProps) {
  const { t } = useTranslation();
  const setDock = useUi((s) => s.setDock);
  return (
    <aside
      className={`dock dock--${side} dock--${name}`}
      data-tour={tour}
      aria-label={typeof title === 'string' ? title : undefined}
    >
      <div className="dock__head">
        {head ?? (
          <>
            <h2 className="dock__title">
              {title}
              {count !== undefined && <span className="dock__count">{count}</span>}
            </h2>
            <span className="dock__spacer" />
            {actions}
          </>
        )}
        <button
          type="button"
          className="btn btn--icon btn--small btn--ghost"
          onClick={() => setDock(name, false)}
          title={t('dock.collapse')}
          aria-label={t('dock.collapse')}
          data-testid={`close-${name}`}
        >
          <Icon name="close" />
        </button>
      </div>
      <div className="dock__body">{children}</div>
      <ResizeHandle panel={name} />
    </aside>
  );
}
