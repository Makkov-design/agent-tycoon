import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { World } from '@agent-tycoon/shared';
import { useReadiness } from '../state/readiness';
import { useGame } from '../state/store';
import { Icon } from './Icon';
import { openSettings } from './SettingsModal';

/** "15:45" today, "Mon 00:00" within the week, "12 Oct 09:00" further out. */
export function formatResume(at: number, now: number, locale: string): string {
  const date = new Date(at);
  const time = date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const today = new Date(now);
  if (date.toDateString() === today.toDateString()) return time;
  if (at - now < 6 * 86_400_000) return `${date.toLocaleDateString(locale, { weekday: 'short' })} ${time}`;
  return `${date.toLocaleDateString(locale, { day: 'numeric', month: 'short' })} ${time}`;
}

/**
 * Shown over the office while real agents wait for a subscription limit, a Claude login or the
 * office's own daily budget:
 * what ran out, what Claude said about it, when they carry on by themselves, and a button to
 * try right away. A lost login opens the «Readiness» screen, where the sign-in runs in the browser.
 */
export function LimitBanner({ world }: { world: World }) {
  const { t, i18n } = useTranslation();
  const send = useGame((s) => s.send);
  const pause = world.agentPause;
  if (!pause || world.settings.mode !== 'real') return null;
  const time = formatResume(pause.resumeAt, Date.now(), i18n.language);
  return (
    <div className={`limit-banner limit-banner--${pause.kind}`} role="status" data-testid="limit-banner">
      <div className="limit-banner__title">
        <Icon name="pause" /> {t('hud.limit.paused', { limit: pause.kind })} ·{' '}
        <span className="muted">{t(pause.exact ? 'hud.limit.resumeAt' : 'hud.limit.retryAt', { time })}</span>
      </div>
      {pause.detail && (
        <p className="limit-banner__detail" data-testid="limit-detail">
          {t('hud.limit.claudeSaid', { text: pause.detail })}
        </p>
      )}
      {pause.kind === 'auth' && <p className="limit-banner__hint">{t('hud.limit.login')}</p>}
      {pause.kind === 'overage' && <p className="limit-banner__hint">{t('hud.limit.overage')}</p>}
      {pause.kind === 'budget' && <p className="limit-banner__hint">{t('hud.limit.budget')}</p>}
      {pause.kind === 'auth' && (
        <button
          type="button"
          className="btn btn--small btn--primary"
          onClick={() => useReadiness.getState().show()}
          data-testid="limit-sign-in"
        >
          <Icon name="key" /> {t('readiness.claude.signIn')}
        </button>
      )}
      {pause.kind === 'budget' ? (
        <button
          type="button"
          className="btn btn--small"
          onClick={() => openSettings('budget')}
          data-testid="limit-budget"
        >
          {t('hud.limit.raiseBudget')}
        </button>
      ) : (
        <button
          type="button"
          className="btn btn--small"
          onClick={() => send({ type: 'wake_agents' })}
          title={t('hud.limit.wakeHint')}
          data-testid="limit-wake"
        >
          {t('hud.limit.wake')}
        </button>
      )}
    </div>
  );
}

const WINDOWS = ['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet'];

/** How much of the subscription window the agents used, from Claude's latest report. */
export function QuotaChip({ world }: { world: World }) {
  const { t } = useTranslation();
  const quota = world.agentQuota;
  // The world may not change for hours while agents wait on this very limit, so the chip
  // re-renders by itself the moment the window resets.
  const resetsAt = quota?.resetsAt ?? null;
  const [, rerender] = useState(0);
  useEffect(() => {
    if (resetsAt === null) return;
    const wait = resetsAt - Date.now();
    if (wait < 0) return;
    const timer = setTimeout(() => rerender((n) => n + 1), Math.min(wait + 50, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [resetsAt]);
  if (!quota || quota.utilization === null || world.settings.mode !== 'real') return null;
  // A report from a window that has reset since says nothing about now.
  if (quota.resetsAt !== null && Date.now() > quota.resetsAt) return null;
  const window = t(`limitWindow.${quota.window && WINDOWS.includes(quota.window) ? quota.window : 'other'}`);
  const level = quota.status === 'rejected' ? 'out' : quota.utilization >= 80 ? 'high' : 'ok';
  return (
    <span
      className={`chip chip--quota chip--quota-${level}`}
      title={t('hud.limit.quotaHint')}
      data-testid="quota-chip"
    >
      <Icon name="hourglass" /> {t('hud.limit.quota', { window, percent: quota.utilization })}
    </span>
  );
}
