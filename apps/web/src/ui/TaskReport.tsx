import { useTranslation } from 'react-i18next';
import { taskReport } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import { useUi } from '../state/ui';
import { shortDuration } from './AgentRecord';
import { Icon } from './Icon';

function tokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n);
}

/**
 * A task's report (milestone 17), in the spirit of the review screen of Game Dev Tycoon but
 * from real data: what it cost and how long it took, how often work came back and why, the
 * checks, the changed lines, and each subtask with who did it.
 */
export function TaskReportView({ world, taskId }: { world: World; taskId: string }) {
  const { t } = useTranslation();
  const openTask = useUi((s) => s.openTask);
  const report = taskReport(world, taskId);
  if (!report) {
    return (
      <div className="card__body">
        <p className="empty">{t('report.none')}</p>
      </div>
    );
  }
  const tokenTotal = report.tokens.input + report.tokens.output;
  const ci = report.ci;
  return (
    <div className="card__body" data-testid="task-report">
      <ul className="reviews report__scores">
        <li className="review">
          <span className="review__who">{t('report.cost')}</span>
          <span className="review__score">${report.costUsd.toFixed(2)}</span>
        </li>
        <li className="review">
          <span className="review__who">{t('report.time')}</span>
          <span className="review__score">
            {shortDuration(Math.max(1, Math.round(report.officeMinutes)))}
          </span>
        </li>
        <li className={`review ${(report.reworks.qa ?? 0) + report.reworks.owner > 0 ? 'review--bad' : ''}`}>
          <span className="review__who">{t('report.reworks')}</span>
          <span className="review__score" data-testid="report-reworks">
            {/* QA's count is unknown once the log lost the owner's rounds: no total is guessed. */}
            {report.reworks.qa === null ? '—' : report.reworks.qa + report.reworks.owner}
          </span>
        </li>
        <li className={`review ${report.checks.failed > 0 ? 'review--bad' : ''}`}>
          <span className="review__who">{t('report.checks')}</span>
          <span className="review__score" data-testid="report-checks">
            {report.checks.passed}
            <Icon name="check" /> {report.checks.failed}
            <Icon name="cross" />
          </span>
        </li>
      </ul>
      <dl className="kv report__kv">
        <dt>{t('report.reworksBy')}</dt>
        <dd>{t('report.reworksSplit', { qa: report.reworks.qa ?? '—', owner: report.reworks.owner })}</dd>
        <dt>{t('report.changes')}</dt>
        <dd className="num">
          {t('report.files', { count: report.files })} · <span className="plus">+{report.additions}</span>{' '}
          <span className="minus">−{report.deletions}</span>
        </dd>
        <dt>{t('report.tokens')}</dt>
        <dd className="num">
          {tokens(tokenTotal)} · {t('report.runs', { count: report.runs })}
        </dd>
        {(report.prUrl || report.branch) && (
          <>
            <dt>{t('report.result')}</dt>
            <dd>
              {report.prUrl && /^https?:\/\//.test(report.prUrl) ? (
                <a href={report.prUrl} target="_blank" rel="noreferrer">
                  {t('tasks.openPr')} <Icon name="external" />
                </a>
              ) : (
                <code className="mono">{report.branch}</code>
              )}
              {ci && (
                <>
                  {' · '}
                  {ci.url ? (
                    <a href={ci.url} target="_blank" rel="noreferrer">
                      {t(`tasks.ci.${ci.state}`)} <Icon name="external" />
                    </a>
                  ) : (
                    <span>{t(`tasks.ci.${ci.state}`)}</span>
                  )}
                </>
              )}
            </dd>
          </>
        )}
      </dl>

      {report.subtasks.length > 0 && (
        <section className="section">
          <h4 className="section__title">{t('report.subtasks')}</h4>
          <ul className="report__subs">
            {report.subtasks.map((s) => (
              <li key={s.taskId} data-testid="report-subtask">
                <button type="button" className="report-sub" onClick={() => openTask(s.taskId, 'overview')}>
                  <span className="report-sub__title">
                    <span className={`role--${s.role}`}>{t(`role.${s.role}`)}</span> · {s.title}
                  </span>
                  <span className="report-sub__meta muted num">
                    {s.authorName ?? '—'}
                    {s.reworks > 0 && ` · ${t('report.reworkCount', { count: s.reworks })}`}
                    {s.check && (
                      <>
                        {' · '}
                        <Icon name={s.check.state === 'passed' ? 'ok' : 'failed'} />
                      </>
                    )}{' '}
                    · ${s.costUsd.toFixed(2)} · <span className="plus">+{s.additions}</span>{' '}
                    <span className="minus">−{s.deletions}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {report.reasons.length > 0 && (
        <section className="section">
          <h4 className="section__title">{t('report.why')}</h4>
          <ul className="report__reasons">
            {report.reasons.map((r, i) => (
              <li key={`${r.taskId}:${r.at}:${i}`} data-testid="report-reason">
                <b>{r.by === 'owner' ? t('report.byOwner') : t('report.byQa')}:</b> {r.text}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
