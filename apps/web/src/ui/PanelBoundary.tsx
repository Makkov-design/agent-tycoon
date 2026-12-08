import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

interface Props {
  children: ReactNode;
  /** Closes the panel (a dialog), for when reloading it fails again. */
  onClose?: () => void;
}

/**
 * Keeps one broken panel from blanking the whole app: React unmounts everything above a render
 * error that nothing catches. The panel is replaced by a small note with a button that renders
 * it again; the office and the other panels keep working.
 */
export class PanelBoundary extends Component<Props, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('panel failed', error, info.componentStack);
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    const { onClose } = this.props;
    const reload = () => this.setState({ failed: false });
    // Closing may leave the panel mounted with something else to show (the next event card).
    const close = onClose
      ? () => {
          onClose();
          reload();
        }
      : undefined;
    return <PanelError onReload={reload} onClose={close} />;
  }
}

function PanelError({ onReload, onClose }: { onReload: () => void; onClose?: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="panel-error" role="alert" data-testid="panel-error">
      <strong>{t('panelError.title')}</strong>
      <p className="muted">{t('panelError.text')}</p>
      <div className="settings__inline">
        <button type="button" className="btn btn--small btn--primary" onClick={onReload}>
          {t('panelError.reload')}
        </button>
        {onClose && (
          <button type="button" className="btn btn--small" onClick={onClose}>
            {t('tasks.close')}
          </button>
        )}
      </div>
    </div>
  );
}
