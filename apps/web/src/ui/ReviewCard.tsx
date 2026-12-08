import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_REVIEW_COMMENTS, MAX_REVIEW_TEXT, resultPage, resultUrl } from '@agent-tycoon/shared';
import type { Task, TaskCheck, World } from '@agent-tycoon/shared';
import { useDrafts, useReview } from '../state/review';
import { useGame } from '../state/store';
import { useUi } from '../state/ui';
import { Icon } from './Icon';

/** «12 s», «3 min 5 s»: how long a check ran. */
function runTime(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  return minutes > 0 ? `${minutes}:${String(seconds % 60).padStart(2, '0')}` : `${seconds}s`;
}

/**
 * The repository's check on this work (milestone 14): the command, green or red, its exit code
 * and the end of its output, folded until asked for.
 */
export function CheckResult({ check }: { check: TaskCheck }) {
  const { t } = useTranslation();
  const passed = check.state === 'passed';
  return (
    <section className="section" data-testid="task-check">
      <h4 className="section__title">{t('check.title')}</h4>
      <div className={`check-run check-run--${check.state}`}>
        <div className="check-run__head">
          <span className="check-run__ico">
            <Icon name={passed ? 'ok' : 'failed'} />
          </span>
          <b>{passed ? t('check.passed') : t('check.failed')}</b>
          <span className="muted num">
            {check.exitCode === null ? t('check.noExit') : t('check.exit', { code: check.exitCode })} ·{' '}
            {runTime(check.durationMs)}
          </span>
        </div>
        <code className="mono check-run__cmd">{check.command}</code>
        {check.output && (
          <details className="check-run__out" open={!passed}>
            <summary>{t('check.output')}</summary>
            <pre data-testid="check-output">{check.output}</pre>
          </details>
        )}
      </div>
    </section>
  );
}

/**
 * «Open the result» (decision 31): the web page the agents made, opened in a browser tab (the
 * desktop app hands it to the system browser) as committed on the task's branch. Nothing when
 * the work touched no page.
 */
export function ResultLink({ task, className = '' }: { task: Task; className?: string }) {
  const { t } = useTranslation();
  const page = resultPage(task);
  if (!page) return null;
  return (
    <a
      className={`btn btn--small ${className}`.trim()}
      href={resultUrl(task.id, page)}
      target="_blank"
      rel="noreferrer"
      title={t('tasks.openResultHint', { page })}
      data-testid="open-result"
    >
      {t('tasks.openResult')} <Icon name="external" />
    </a>
  );
}

/**
 * The work waiting for the owner's review (milestone 14): the comments drafted on diff lines,
 * a note for the whole work, «Accept» (the branch goes on to the PR) and «Send back» (every
 * comment goes to the agents in one message).
 */
export function ReviewCard({ task, world }: { task: Task; world: World }) {
  const { t } = useTranslation();
  const send = useGame((s) => s.send);
  const openTask = useUi((s) => s.openTask);
  const drafts = useDrafts(task.id);
  const remove = useReview((s) => s.remove);
  const clear = useReview((s) => s.clear);
  const [note, setNote] = useState('');
  const files = task.files.length;
  const ships = world.settings.agents.push
    ? world.settings.agents.openPr
      ? t('review.shipsPr')
      : t('review.shipsPush')
    : t('review.shipsLocal');
  const comments = drafts.slice(0, MAX_REVIEW_COMMENTS);
  const canSendBack = comments.length > 0 || note.trim().length > 0;

  const accept = () => {
    send({ type: 'accept_work', taskId: task.id });
    clear(task.id);
  };
  const sendBack = () => {
    if (!canSendBack) return;
    const text = note.trim();
    send({
      type: 'request_changes',
      taskId: task.id,
      ...(comments.length > 0 ? { comments } : {}),
      ...(text ? { note: text } : {}),
    });
    clear(task.id);
    setNote('');
  };

  const checked = task.check?.state === 'passed';
  return (
    // One column at any width: what is waiting, the comments, the note, then the two answers.
    <section className="section owner-review" data-testid="review-card">
      <h4 className="section__title">
        <Icon name="review" /> {t('review.title')}
      </h4>
      <div className={`owner-review__status${checked ? ' owner-review__status--passed' : ''}`}>
        <span className="owner-review__ico" aria-hidden>
          <Icon name={checked ? 'ok' : 'unchecked'} />
        </span>
        <p className="owner-review__lead">
          {/* Only a check that ran green can be said to have passed (none ran when checks are off or none was found). */}
          {t(checked ? 'review.lead' : 'review.leadUnchecked', { count: files })}
        </p>
        <button
          type="button"
          className="link owner-review__open"
          onClick={() => openTask(task.id, 'changes')}
          data-testid="review-open-changes"
        >
          {t('review.openChanges')} <Icon name="arrowRight" />
        </button>
        <ResultLink task={task} className="owner-review__result" />
      </div>
      {comments.length > 0 ? (
        <ul className="owner-review__comments" data-testid="review-comments">
          {comments.map((c, i) => (
            <li key={`${c.path}:${c.line ?? ''}:${i}`} className="review-comment">
              <code className="mono review-comment__where">
                {c.line === null ? c.path : `${c.path}:${c.line}`}
              </code>
              <span className="review-comment__text">{c.text}</span>
              <button
                type="button"
                className="btn btn--icon btn--small btn--ghost"
                onClick={() => remove(task.id, i)}
                aria-label={t('review.removeComment')}
                title={t('review.removeComment')}
              >
                <Icon name="close" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint hint--small owner-review__hint">{t('review.noComments')}</p>
      )}
      {drafts.length > MAX_REVIEW_COMMENTS && (
        <p className="hint hint--small owner-review__hint">
          {t('review.tooMany', { count: MAX_REVIEW_COMMENTS })}
        </p>
      )}
      <label className="field owner-review__note">
        <span>{t('review.note')}</span>
        <textarea
          className="input"
          rows={3}
          maxLength={MAX_REVIEW_TEXT}
          value={note}
          placeholder={t('review.notePlaceholder')}
          onChange={(e) => setNote(e.target.value)}
          data-testid="review-note"
        />
      </label>
      <div className="owner-review__actions">
        <button
          type="button"
          className="btn btn--primary"
          onClick={accept}
          title={ships}
          data-testid="review-accept"
        >
          <Icon name="check" /> {t('review.accept')}
        </button>
        <button
          type="button"
          className="btn"
          disabled={!canSendBack}
          onClick={sendBack}
          title={canSendBack ? undefined : t('review.sendBackHint')}
          data-testid="review-send-back"
        >
          <Icon name="sendBack" /> {t('review.sendBack', { count: comments.length })}
        </button>
      </div>
      <p className="hint hint--small owner-review__hint">{ships}</p>
    </section>
  );
}
