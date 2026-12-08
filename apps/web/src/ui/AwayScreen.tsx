import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { awaySummary } from '@agent-tycoon/shared';
import type { AwaySummary, World } from '@agent-tycoon/shared';
import { tEvent } from '../i18n';
import { useGame } from '../state/store';
import { useUi } from '../state/ui';
import { AWAY_AFTER_MS, loadVisit, saveVisit } from '../state/visit';
import { EVENT_ICON } from './Feed';
import { Icon } from './Icon';
import { Dialog } from './kit/Dialog';
import { attentionIcon, attentionTitle } from './Queue';

/** Problem lines shown before «and N more». */
const SHOWN_PROBLEMS = 6;

/** Whether a summary has anything worth a screen: work finished, something went wrong, someone waits, money went. */
export function worthShowing(summary: AwaySummary): boolean {
  return (
    summary.events > 0 &&
    (summary.finished.length > 0 ||
      summary.problemEvents.length > 0 ||
      summary.waiting.length > 0 ||
      (summary.spentUsd ?? 0) >= 0.01)
  );
}

/**
 * «While you were away» (milestone 17): on a repository, opening the office (or coming back to a
 * window hidden for a while) shows what happened since the owner last looked, built from the
 * event log: what got done, what went wrong, who waits now and what it cost. In between, the
 * visit mark follows what the owner sees.
 */
export function AwayScreen({ world }: { world: World }) {
  const onboarding = useGame((s) => s.onboarding);
  const guide = useUi((s) => s.guide !== null);
  const real = world.settings.mode === 'real';
  const [summary, setSummary] = useState<AwaySummary | null>(null);
  const hiddenAt = useRef<number | null>(null);
  const started = useRef(false);
  const worldRef = useRef(world);
  worldRef.current = world;
  const showing = summary !== null;
  const lastEvent = world.log.at(-1)?.id ?? 0;

  // The first look at a repository office: what happened since the last visit.
  useEffect(() => {
    if (started.current || !real || onboarding || guide) return;
    started.current = true;
    const mark = loadVisit(world);
    const found = mark ? awaySummary(world, mark) : null;
    if (found && worthShowing(found)) setSummary(found);
    else saveVisit(world);
  }, [real, onboarding, guide, world]);

  // While the owner looks at the office, the mark follows the newest event.
  useEffect(() => {
    if (!started.current || !real || showing || document.visibilityState !== 'visible') return;
    saveVisit(worldRef.current);
  }, [real, showing, lastEvent]);

  // Back after a while in another window: the same screen, for the time away.
  useEffect(() => {
    if (!real) return;
    const onVisibility = () => {
      const now = Date.now();
      if (document.visibilityState === 'hidden') {
        hiddenAt.current = now;
        return;
      }
      const away = hiddenAt.current !== null && now - hiddenAt.current >= AWAY_AFTER_MS;
      hiddenAt.current = null;
      if (!started.current || showing) return;
      const current = worldRef.current;
      const mark = loadVisit(current);
      const found = away && mark ? awaySummary(current, mark) : null;
      if (found && worthShowing(found)) setSummary(found);
      else saveVisit(current);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [real, showing]);

  if (!summary) return null;
  const close = () => {
    saveVisit(worldRef.current);
    setSummary(null);
  };
  return <AwaySummaryCard world={world} summary={summary} onClose={close} />;
}

function AwaySummaryCard({
  world,
  summary,
  onClose,
}: {
  world: World;
  summary: AwaySummary;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const openTask = useUi((s) => s.openTask);
  const setQueueOpen = useUi((s) => s.setQueueOpen);
  const { problems } = summary;
  const problemCount =
    problems.errors + problems.checksFailed + problems.reworks + problems.changesRequested + problems.paused;
  const hidden = summary.problemEvents.length - SHOWN_PROBLEMS;
  const report = (taskId: string) => {
    onClose();
    openTask(taskId, 'report');
  };
  return (
    // A night away can bring many lines: the body scrolls and the buttons stay in view (decision 36).
    <Dialog
      title={
        <>
          <Icon name="coffee" /> {t('away.title')}
        </>
      }
      onClose={onClose}
      className="modal__card--away"
      footer={
        <>
          {summary.waiting.length > 0 && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                onClose();
                setQueueOpen(true);
              }}
              data-testid="away-queue"
            >
              {t('away.openQueue')}
            </button>
          )}
          <button
            type="button"
            className="btn btn--primary"
            onClick={onClose}
            autoFocus
            data-testid="away-close"
          >
            {t('away.close')}
          </button>
        </>
      }
    >
      <p className="muted away__lead" data-testid="away-lead">
        {t(summary.complete ? 'away.events' : 'away.eventsAtLeast', { count: summary.events })}
      </p>
      <ul className="reviews away__scores" data-testid="away-scores">
        <li className="review">
          <span className="review__who">{t('away.done')}</span>
          <span className="review__score">{summary.finished.length}</span>
        </li>
        <li className={`review ${problemCount > 0 ? 'review--bad' : ''}`}>
          <span className="review__who">{t('away.problems')}</span>
          <span className="review__score">{problemCount}</span>
        </li>
        <li className={`review ${summary.waiting.length > 0 ? 'review--you' : ''}`}>
          <span className="review__who">{t('away.waiting')}</span>
          <span className="review__score">{summary.waiting.length}</span>
        </li>
        <li className="review">
          <span className="review__who">{t('away.spent')}</span>
          <span className="review__score" title={t('away.spentHint')}>
            {summary.spentUsd === null ? '—' : `$${summary.spentUsd.toFixed(2)}`}
          </span>
        </li>
      </ul>

      {summary.finished.length > 0 && (
        <section className="section">
          <h4 className="section__title">
            <Icon name="ok" /> {t('away.finished')}
          </h4>
          <ul className="away__list">
            {summary.finished.map((f) => (
              <li key={f.taskId} className="away__row" data-testid="away-finished">
                <span className="away__text">{f.title}</span>
                {f.prUrl && /^https?:\/\//.test(f.prUrl) && (
                  <a className="btn btn--small" href={f.prUrl} target="_blank" rel="noreferrer">
                    {t('tasks.openPr')} <Icon name="external" />
                  </a>
                )}
                <button type="button" className="btn btn--small" onClick={() => report(f.taskId)}>
                  {t('away.report')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {summary.problemEvents.length > 0 && (
        <section className="section">
          <h4 className="section__title">
            <Icon name="warning" /> {t('away.whatWentWrong')}
          </h4>
          <ul className="away__list">
            {summary.problemEvents.slice(-SHOWN_PROBLEMS).map((event) => (
              <li key={event.id} className="away__row" data-testid="away-problem">
                <Icon name={EVENT_ICON[event.kind]} />
                <span className="away__text">{tEvent(world, event)}</span>
              </li>
            ))}
          </ul>
          {hidden > 0 && <p className="hint hint--small">{t('away.more', { count: hidden })}</p>}
        </section>
      )}

      {summary.waiting.length > 0 && (
        <section className="section">
          <h4 className="section__title">
            <Icon name="wave" /> {t('away.waitsYou')}
          </h4>
          <ul className="away__list">
            {summary.waiting.map((item) => (
              <li key={item.id} className="away__row" data-testid="away-waiting">
                <Icon name={attentionIcon(item, world)} />
                <span className="away__text">{attentionTitle(item, world)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Dialog>
  );
}
