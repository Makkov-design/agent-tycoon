import { useLayoutEffect, useRef } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../Icon';
import { Modal, ModalTitle } from '../Modal';

export type DialogSize = 's' | 'm' | 'l';

/**
 * The ref for a split dialog's `.dialog__pane`: the pane goes back to its top whenever `shown`
 * (the chosen tab) changes, so the newly chosen section opens at its start, not part way down
 * where the previous one was scrolled to.
 */
export function usePaneTop(shown: unknown) {
  const pane = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (pane.current) pane.current.scrollTop = 0;
  }, [shown]);
  return pane;
}

interface DialogProps {
  /** The heading the dialog is labelled by. */
  title: ReactNode;
  /** A line under the heading: a hint, a count or the steps of a flow. */
  subtitle?: ReactNode;
  /** 400, 540 or 760 pixels wide (never wider than the window). */
  size?: DialogSize;
  /**
   * `content` (the default) grows with what is inside up to most of the window, then the body
   * scrolls. `fixed` keeps one height whatever is inside: for a list or tabs whose content
   * changes, so the dialog never jumps as an item or a tab opens.
   */
  height?: 'content' | 'fixed';
  /**
   * Tabs down the side and the open one beside them: the body holds a `Tabs` with the class
   * `dialog__side` and a `div.dialog__pane`, each scrolling on its own. Below 640px the tabs are
   * a row on top; pass them `horizontal` there (`useMedia('(max-width: 640px)')`).
   */
  split?: boolean;
  /** The close button, Escape and a click on the backdrop call it. */
  onClose: () => void;
  /** Actions on the right of the footer; the main one last. */
  footer?: ReactNode;
  /** Things on the left of the footer: a back button or a short note. */
  footerStart?: ReactNode;
  /** Makes the dialog a form: Enter in a field submits it. */
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void;
  /** Extra class for the card, to style what is inside. */
  className?: string;
  testId?: string;
  children: ReactNode;
}

/**
 * The standard dialog: a head with the title and a close button, a body that scrolls on its own
 * and a footer with the actions that always stays in view. A screen is assembled from it instead
 * of laying out its own card, so every dialog looks and behaves the same in both looks.
 */
export function Dialog({
  title,
  subtitle,
  size = 'm',
  height = 'content',
  split,
  onClose,
  footer,
  footerStart,
  onSubmit,
  className,
  testId,
  children,
}: DialogProps) {
  const { t } = useTranslation();
  return (
    <Modal
      onClose={onClose}
      onSubmit={onSubmit}
      cardClassName={`dialog dialog--${size}${height === 'fixed' ? ' dialog--fixed' : ''}${
        split ? ' dialog--split' : ''
      }${className ? ` ${className}` : ''}`}
      testId={testId}
    >
      <header className="dialog__head">
        <div className="dialog__heading">
          <ModalTitle>{title}</ModalTitle>
          {subtitle && <div className="dialog__subtitle">{subtitle}</div>}
        </div>
        <button
          type="button"
          className="btn btn--icon btn--small btn--ghost dialog__close"
          onClick={onClose}
          title={t('dialog.close')}
          aria-label={t('dialog.close')}
          data-testid="dialog-close"
        >
          <Icon name="close" />
        </button>
      </header>
      <div className="dialog__body">{children}</div>
      {(footer || footerStart) && (
        <footer className="dialog__foot">
          {footerStart}
          <span className="dialog__spacer" />
          {footer}
        </footer>
      )}
    </Modal>
  );
}
