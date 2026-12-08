import { useTranslation } from 'react-i18next';
import { totalTokens } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import { lastDays, ownRuns, pipeline, pullRequests, teamRecord, weeks } from '../../state/stats';
import { ChartCard } from '../kit/ChartCard';
import { ColumnChart } from '../kit/ColumnChart';
import { formatCompact, formatCount, formatUsd } from '../kit/format';
import { StatTile } from '../kit/StatTile';
import { VIZ, dayLabel, useLang } from './common';
import { WeeklyCard } from './WeeklyCard';

/** The few numbers that tell how the office is doing, and its pace. */
export function Overview({ world, now }: { world: World; now: number }) {
  return world.settings.mode === 'real' ? (
    <RealOverview world={world} now={now} />
  ) : (
    <DemoOverview world={world} />
  );
}

function RealOverview({ world, now }: { world: World; now: number }) {
  const { t } = useTranslation();
  const lang = useLang();
  const { stats } = world;
  const record = teamRecord(world);
  const days = lastDays(stats.daily, 14, now);
  const today = days.at(-1)!.usage;
  const agentRuns = ownRuns(world);
  const tasks = pipeline(world);
  // An office week is minutes long on a repository, so the tile counts what is still open instead.
  const open = tasks.backlog + tasks.in_progress + tasks.review;
  return (
    <>
      <div className="tiles">
        <StatTile
          icon="ok"
          color={VIZ.tasks}
          label={t('stats.tasksDone')}
          value={stats.tasksDone}
          hint={t('stats.stillOpen', { count: open })}
        />
        <StatTile
          icon="pr"
          color={VIZ.tasks}
          label={t('stats.prsOpened')}
          value={pullRequests(world).length}
          hint={t('stats.prsHint')}
        />
        <StatTile
          icon="thumbUp"
          color={VIZ.ok}
          label={t('stats.firstTime')}
          value={record.accepted > 0 ? `${Math.round((record.firstTime / record.accepted) * 100)}%` : '—'}
          hint={t('stats.ofAccepted', { count: record.accepted })}
        />
        <StatTile
          icon="budget"
          color={VIZ.money}
          label={t('stats.spent')}
          value={formatUsd(stats.costUsd)}
          spark={days.map((d) => d.usage.costUsd)}
          hint={t('stats.todayHint', { usd: formatUsd(today.costUsd) })}
        />
        <StatTile
          icon="tokens"
          color={VIZ.tokens}
          label={t('stats.tokens')}
          value={formatCompact(totalTokens(stats.usage), lang)}
          spark={days.map((d) => totalTokens(d.usage))}
          hint={t('stats.tokensHint')}
        />
        <StatTile
          icon="robot"
          color={VIZ.runs}
          label={t('stats.runs')}
          value={agentRuns.runs}
          hint={t('stats.turns', { count: formatCount(agentRuns.turns, lang) })}
        />
      </div>
      <ActivityCard world={world} now={now} />
    </>
  );
}

/** How many times the agents ran each day of the last month; a day's tooltip adds its money and tokens. */
function ActivityCard({ world, now }: { world: World; now: number }) {
  const { t } = useTranslation();
  const lang = useLang();
  const days = lastDays(world.stats.daily, 30, now);
  const count = (v: number) => formatCount(v, lang);
  return (
    <ChartCard
      icon="calendar"
      color={VIZ.runs}
      title={t('stats.activity')}
      subtitle={t('stats.activityHint')}
      table={
        world.stats.daily.length > 0
          ? {
              columns: [t('chart.day'), t('stats.runsShort'), t('stats.money'), t('stats.tokensShort')],
              rows: days.map((d) => [
                dayLabel(d.day, lang),
                count(d.usage.runs),
                formatUsd(d.usage.costUsd),
                formatCompact(totalTokens(d.usage), lang),
              ]),
            }
          : undefined
      }
      testId="stats-activity"
    >
      {world.stats.daily.length === 0 ? (
        <p className="muted chart-card__empty">{t('stats.noSpend')}</p>
      ) : (
        <ColumnChart
          label={t('stats.activity')}
          integer
          series={[{ id: 'runs', label: t('stats.runsShort'), color: VIZ.runs }]}
          points={days.map((d) => ({
            key: d.day,
            axis: dayLabel(d.day, lang),
            title: dayLabel(d.day, lang, true),
            values: [d.usage.runs],
          }))}
          format={count}
          details={(i) => [
            { label: t('stats.money'), value: formatUsd(days[i]!.usage.costUsd), color: VIZ.money },
            {
              label: t('stats.tokensShort'),
              value: formatCompact(totalTokens(days[i]!.usage), lang),
              color: VIZ.tokens,
            },
          ]}
        />
      )}
    </ChartCard>
  );
}

function DemoOverview({ world }: { world: World }) {
  const { t } = useTranslation();
  const { stats, company } = world;
  const recent = weeks(stats.weekly).slice(-12);
  const scores = company.releases.map((r) => r.score);
  return (
    <>
      <div className="tiles">
        <StatTile
          icon="ok"
          color={VIZ.tasks}
          label={t('stats.tasksDone')}
          value={stats.tasksDone}
          spark={recent.map((w) => w.done)}
          hint={recent.length > 0 ? t('stats.lastWeek', { count: recent.at(-1)!.done }) : undefined}
        />
        <StatTile icon="rework" color={VIZ.warn} label={t('stats.reworks')} value={stats.reworks} />
        <StatTile
          icon="bug"
          color={VIZ.bugs}
          label={t('stats.bugsCaught')}
          value={stats.bugsCaught}
          spark={recent.map((w) => w.bugs)}
        />
        <StatTile
          icon="rocket"
          color={VIZ.score}
          label={t('stats.releaseCount')}
          value={company.releaseCount}
          spark={scores.slice(-12)}
          hint={
            scores.length > 0
              ? `${t('stats.avgScore')}: ${(scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1)}`
              : undefined
          }
        />
        <StatTile icon="team" color={VIZ.tasks} label={t('stats.teamSize')} value={world.agents.length} />
        <StatTile icon="hire" color={VIZ.tasks} label={t('stats.hired')} value={stats.hired} />
      </div>
      <WeeklyCard world={world} />
    </>
  );
}
