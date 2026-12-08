import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { ready } from '@agent-tycoon/shared';
import { useReadiness } from '../state/readiness';
import { Icon } from './Icon';

/** The «Readiness» line at the top of Settings → Agents: how things stand, and the way to the screen. */
export function ReadinessRow({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation();
  const readiness = useReadiness((s) => s.readiness);
  useEffect(() => {
    void useReadiness.getState().refresh();
  }, []);
  const state = readiness === null ? null : ready(readiness) ? 'ok' : 'todo';
  return (
    <div className={`ready-row${state ? ` ready-item--${state}` : ''}`} data-testid="settings-readiness">
      <span className="ready-item__mark">
        <Icon name={state === 'ok' ? 'ok' : state === 'todo' ? 'warning' : 'pending'} />
      </span>
      <span className="ready-row__body">
        <span className="ready-item__title">{t('readiness.settingsRow')}</span>
        <span className="ready-item__text">
          {t(
            state === 'ok'
              ? 'readiness.settingsReady'
              : state === 'todo'
                ? 'readiness.settingsTodo'
                : 'readiness.settingsUnknown',
          )}
        </span>
      </span>
      <button type="button" className="btn btn--small" onClick={onOpen} data-testid="settings-readiness-open">
        {t('readiness.open')}
      </button>
    </div>
  );
}
