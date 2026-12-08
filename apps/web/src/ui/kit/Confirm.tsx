import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';
import { Dialog } from './Dialog';

export interface ConfirmOptions {
  title: string;
  /** What happens if the person says yes. */
  text?: ReactNode;
  /** The yes button, named after the action («Fire», not «OK»). */
  confirm: string;
  /** Red yes button, for what cannot be undone. */
  danger?: boolean;
}

interface Pending extends ConfirmOptions {
  resolve: (yes: boolean) => void;
}

const useConfirm = create<{ pending: Pending | null }>(() => ({ pending: null }));

/**
 * Asks before an action with the app's own dialog, not the browser's: resolves true on yes and
 * false on «Cancel», Escape or a click outside. A second question while one is open answers the
 * first one «no».
 */
export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    useConfirm.getState().pending?.resolve(false);
    useConfirm.setState({ pending: { ...options, resolve } });
  });
}

function answer(yes: boolean): void {
  const pending = useConfirm.getState().pending;
  if (!pending) return;
  useConfirm.setState({ pending: null });
  pending.resolve(yes);
}

/** Renders the open question, if any; mounted once at the top of the app. */
export function ConfirmHost() {
  const { t } = useTranslation();
  const pending = useConfirm((s) => s.pending);
  if (!pending) return null;
  return (
    <Dialog
      size="s"
      title={pending.title}
      onClose={() => answer(false)}
      className="confirm"
      testId="confirm"
      footer={
        <>
          {/* «Cancel» has the focus: Enter on a question never does the risky thing by itself. */}
          <button
            type="button"
            className="btn"
            onClick={() => answer(false)}
            autoFocus
            data-testid="confirm-no"
          >
            {t('dialog.cancel')}
          </button>
          <button
            type="button"
            className={`btn ${pending.danger ? 'btn--danger' : 'btn--primary'}`}
            onClick={() => answer(true)}
            data-testid="confirm-yes"
          >
            {pending.confirm}
          </button>
        </>
      }
    >
      {pending.text && <p className="confirm__text">{pending.text}</p>}
    </Dialog>
  );
}
