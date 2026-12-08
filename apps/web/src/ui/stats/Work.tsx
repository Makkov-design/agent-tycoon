import { useTranslation } from 'react-i18next';
import { attentionItems } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import { useUi } from '../../state/ui';
import { codeChanges, pipeline, pullRequests, teamRecord, weeks, workByRole } from '../../state/stats';
import { ROLE_ICON } from '../HireDialog';
import { Icon } from '../Icon';
import { BarList } from '../kit/BarList';
import { ChartCard } from '../kit/ChartCard';
import { ColumnChart } from '../kit/ColumnChart';
import { formatCount } from '../kit/format';
import { ShareBar } from '../kit/ShareBar';
import { StatTile } from '../kit/StatTile';
import { VIZ, roleColor, useLang } from './common';
import { WeeklyCard } from './WeeklyCard';

/** How the work goes: where the tasks stand, the pace, who does what, and (on a repository) the code, the checks and the pull requests. */
export function Work({ world, onOpenTask }: { world: World; onOpenTask: (id: string) => void }) {
  const { t } = useTranslation();
  const real = world.settings.mode === 'real';
  const now = pipeline(world);
  return (
    <>
      <h4 className="stats-section">{t('stats.now')}</h4>
      <div className="tiles tiles--compact" data-testid="stats-pipeline">
        <StatTile icon="queue" color={VIZ.quiet} label={t('status.backlog')} value={now.backlog} />
        <StatTile icon="typing" color={VIZ.tasks} label={t('status.in_progress')} value={now.in_progress} />
        <StatTile icon="review" color={VIZ.warn} label={t('status.review')} value={now.review} />
        <StatTile icon="ok" color={VIZ.ok} label={t('status.done')} value={now.done} />
        {real && (
          <StatTile
            icon="bell"
            color="var(--accent)"
            label={t('stats.waitingYou')}
            value={attentionItems(world).length}
          />
        )}
      </div>
      {real ? <WeeklyCard world={world} /> : <BugsCard world={world} />}
      <ByRoleCard world={world} />
      {real && (
        <>
          <CodeCard world={world} />
          <ChecksCard world={world} />
          <PullRequests world={world} onOpenTask={onOpenTask} />
        </>
      )}
    </>
  );
}

/** The demo's bugs, caught in review week by week. */
function BugsCard({ world }: { world: World }) {
  const { t } = useTranslation();
  const lang = useLang();
  const all = weeks(world.stats.weekly);
  const count = (v: number) => formatCount(v, lang);
  return (
    <ChartCard
      icon="bug"
      color={VIZ.bugs}
      title={t('stats.bugsWeekly')}
      subtitle={t('stats.bugsWeeklyHint')}
      table={
        all.length > 0
          ? {
              columns: [t('stats.weekColumn'), t('stats.bugsCaught')],
              rows: all.map((w) => [String(w.week), count(w.bugs)]),
            }
          : undefined
      }
      testId="stats-bugs"
    >
      {all.length === 0 ? (
        <p className="muted chart-card__empty">{t('stats.noData')}</p>
      ) : (
        <ColumnChart
          label={t('stats.bugsWeekly')}
          integer
          series={[{ id: 'bugs', label: t('stats.bugsSeries'), color: VIZ.bugs }]}
          points={all.map((w) => ({
            key: String(w.week),
            axis: t('stats.weekShort', { n: w.week }),
            title: t('stats.week', { n: w.week }),
            values: [w.bugs],
          }))}
          format={count}
        />
      )}
    </ChartCard>
  );
}

/** What each role of the current team finished: tasks and reviews, in the roles' own colours. */
function ByRoleCard({ world }: { world: World }) {
  const { t } = useTranslation();
  const lang = useLang();
  const roles = workByRole(world);
  return (
    <ChartCard
      icon="bars"
      color={VIZ.tasks}
      title={t('stats.byRole')}
      subtitle={t('stats.byRoleHint')}
      table={{
        columns: [t('stats.role'), t('stats.tasksDone'), t('stats.teamSize')],
        rows: roles.map((r) => [t(`role.${r.role}`), formatCount(r.done, lang), String(r.people)]),
      }}
      testId="stats-by-role"
    >
      <BarList
        label={t('stats.byRole')}
        rows={roles.map((r) => ({
          id: r.role,
          lead: (
            <span className="bars__icon" style={{ color: roleColor(r.role) }}>
              <Icon name={ROLE_ICON[r.role]} />
            </span>
          ),
          label: t(`role.${r.role}`),
          value: r.done,
          shown: formatCount(r.done, lang),
          color: roleColor(r.role),
          tip: {
            title: t(`role.${r.role}`),
            rows: [
              { label: t('stats.doneWork'), value: formatCount(r.done, lang), color: roleColor(r.role) },
              { label: t('stats.peopleSeries'), value: String(r.people) },
            ],
          },
        }))}
      />
    </ChartCard>
  );
}

/** The lines of code the agents changed, over the tasks the office keeps. */
function CodeCard({ world }: { world: World }) {
  const { t } = useTranslation();
  const lang = useLang();
  const code = codeChanges(world);
  return (
    <ChartCard
      icon="roleDeveloper"
      color={VIZ.tasks}
      title={t('stats.code')}
      subtitle={code.tasks > 0 ? t('stats.codeHint', { count: code.tasks }) : undefined}
      testId="stats-code"
    >
      {code.tasks === 0 ? (
        <p className="muted chart-card__empty">{t('stats.noCode')}</p>
      ) : (
        <div className="tiles">
          <StatTile
            icon="plus"
            color={VIZ.ok}
            label={t('stats.added')}
            value={formatCount(code.additions, lang)}
          />
          <StatTile
            icon="minus"
            color={VIZ.bad}
            label={t('stats.removed')}
            value={formatCount(code.deletions, lang)}
          />
          <StatTile
            icon="file"
            color={VIZ.tasks}
            label={t('stats.files')}
            value={formatCount(code.files, lang)}
          />
        </div>
      )}
    </ChartCard>
  );
}

/** The repository's check before review: how often the agents' work passed it. */
function ChecksCard({ world }: { world: World }) {
  const { t } = useTranslation();
  const lang = useLang();
  const record = teamRecord(world);
  const total = record.checksGreen + record.checksRed;
  return (
    <ChartCard
      icon="roleQa"
      color={VIZ.ok}
      title={t('stats.checks')}
      subtitle={t('stats.checksHint')}
      testId="stats-checks"
    >
      {total === 0 ? (
        <p className="muted chart-card__empty">{t('stats.noChecks')}</p>
      ) : (
        <ShareBar
          label={t('stats.checks')}
          parts={[
            {
              id: 'green',
              label: t('stats.checksGreen'),
              value: record.checksGreen,
              shown: formatCount(record.checksGreen, lang),
              color: VIZ.ok,
              icon: <Icon name="ok" className="share__icon share__icon--ok" />,
            },
            {
              id: 'red',
              label: t('stats.checksRed'),
              value: record.checksRed,
              shown: formatCount(record.checksRed, lang),
              color: VIZ.bad,
              icon: <Icon name="failed" className="share__icon share__icon--bad" />,
            },
          ]}
        />
      )}
    </ChartCard>
  );
}

function PullRequests({ world, onOpenTask }: { world: World; onOpenTask: (id: string) => void }) {
  const { t } = useTranslation();
  const prs = pullRequests(world);
  return (
    <ChartCard icon="pr" color={VIZ.tasks} title={t('stats.pullRequests')} testId="stats-pr-card">
      {prs.length === 0 ? (
        <p className="muted chart-card__empty">{t('stats.noPullRequests')}</p>
      ) : (
        <ul className="releases" data-testid="stats-prs">
          {prs.map((task) => (
            <li key={task.id} className="releases__item">
              <button
                type="button"
                className="releases__name releases__task"
                onClick={() => onOpenTask(task.id)}
              >
                {task.title}
              </button>
              <a className="btn btn--small" href={task.prUrl!} target="_blank" rel="noreferrer">
                {t('tasks.openPr')} <Icon name="external" />
              </a>
            </li>
          ))}
        </ul>
      )}
    </ChartCard>
  );
}

/** Opens a task's card from the statistics, closing them first. */
export function openTaskFrom(close: () => void) {
  return (id: string) => {
    close();
    useUi.getState().openTask(id);
  };
}
