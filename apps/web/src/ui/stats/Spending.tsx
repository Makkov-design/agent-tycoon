import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { totalTokens, usdLimitApplies } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import { taskUsage } from '../../state/details';
import { averageDay, costliestTasks, lastDays, otherCost, ownRuns, usageByRole } from '../../state/stats';
import { ROLE_ICON } from '../HireDialog';
import { Icon } from '../Icon';
import { BarList } from '../kit/BarList';
import type { BarRow } from '../kit/BarList';
import { ChartCard } from '../kit/ChartCard';
import { ColumnChart } from '../kit/ColumnChart';
import { formatCompact, formatCount, formatUsd, formatUsdTick } from '../kit/format';
import { Segmented } from '../kit/Segmented';
import { ShareBar } from '../kit/ShareBar';
import { StatTile } from '../kit/StatTile';
import { TOKEN_KINDS, VIZ, dayLabel, roleColor, useLang } from './common';

type Metric = 'money' | 'tokens' | 'runs';
const RANGES = [7, 30, 90] as const;
type Range = `${(typeof RANGES)[number]}`;

/** Where the money and the tokens of a repository's office go: by day, by kind, by role, by task. */
export function Spending({
  world,
  now,
  onOpenTask,
}: {
  world: World;
  now: number;
  onOpenTask: (id: string) => void;
}) {
  const { t } = useTranslation();
  const lang = useLang();
  const { stats, budget } = world;
  // On the subscription a dollar limit holds nothing (no money is charged): only tokens are a limit.
  const usdLimit = usdLimitApplies(world) ? (budget?.dailyUsd ?? null) : null;
  const today = lastDays(stats.daily, 1, now).at(-1)!.usage;
  const average = averageDay(stats.daily, 30, now);
  const agentRuns = ownRuns(world);
  return (
    <>
      <div className="tiles">
        <StatTile
          icon="budget"
          color={VIZ.money}
          label={t('stats.spent')}
          value={formatUsd(stats.costUsd)}
          hint={t('stats.spentHint')}
        />
        <StatTile
          icon="calendar"
          color={VIZ.money}
          label={t('stats.today')}
          value={formatUsd(today.costUsd)}
          hint={
            usdLimit
              ? t('stats.limitHint', { value: formatUsd(usdLimit) })
              : budget?.dailyTokens
                ? t('stats.limitHint', { value: formatCompact(budget.dailyTokens, lang) })
                : t('stats.noLimit')
          }
        />
        <StatTile
          icon="bars"
          color={VIZ.money}
          label={t('stats.avgDay')}
          value={average.days > 0 ? formatUsd(average.costUsd) : '—'}
          hint={average.days > 0 ? t('stats.avgDayHint', { count: average.days }) : undefined}
        />
        <StatTile
          icon="tokens"
          color={VIZ.tokens}
          label={t('stats.tokens')}
          value={formatCompact(totalTokens(stats.usage), lang)}
          hint={t('stats.tokensHint')}
        />
        <StatTile
          icon="robot"
          color={VIZ.runs}
          label={t('stats.runs')}
          value={agentRuns.runs}
          hint={t('stats.turns', { count: formatCount(agentRuns.turns, lang) })}
        />
        <StatTile
          icon="founder"
          color={VIZ.quiet}
          label={t('stats.founderCost')}
          value={formatUsd(stats.founder.costUsd)}
          hint={t('stats.founderHint')}
        />
      </div>
      <DailyCard world={world} now={now} />
      <TokenMixCard world={world} />
      <WhoSpentCard world={world} />
      <CostliestCard world={world} onOpenTask={onOpenTask} />
    </>
  );
}

/** Each calendar day's money, tokens (by kind) or runs, against the daily limit when there is one. */
function DailyCard({ world, now }: { world: World; now: number }) {
  const { t } = useTranslation();
  const lang = useLang();
  const [metric, setMetric] = useState<Metric>('money');
  const [range, setRange] = useState<Range>('30');
  const days = lastDays(world.stats.daily, Number(range), now);
  const count = (v: number) => formatCount(v, lang);
  const compact = (v: number) => formatCompact(v, lang);
  const usdLimit = usdLimitApplies(world) ? (world.budget?.dailyUsd ?? null) : null;
  const limit =
    metric === 'money' && usdLimit
      ? { value: usdLimit, label: t('stats.limit', { value: formatUsd(usdLimit) }) }
      : metric === 'tokens' && world.budget?.dailyTokens
        ? {
            value: world.budget.dailyTokens,
            label: t('stats.limit', { value: compact(world.budget.dailyTokens) }),
          }
        : null;
  const color = metric === 'money' ? VIZ.money : metric === 'tokens' ? VIZ.tokens : VIZ.runs;
  const points = days.map((d) => ({
    key: d.day,
    axis: dayLabel(d.day, lang),
    title: dayLabel(d.day, lang, true),
    values:
      metric === 'money'
        ? [d.usage.costUsd]
        : metric === 'tokens'
          ? TOKEN_KINDS.map((k) => d.usage[k.key])
          : [d.usage.runs],
  }));
  const empty = world.stats.daily.length === 0;
  return (
    <ChartCard
      icon={metric === 'money' ? 'budget' : metric === 'tokens' ? 'tokens' : 'robot'}
      color={color}
      title={t('stats.daily')}
      subtitle={t('stats.dailyHint')}
      aside={
        !empty && (
          <>
            <Segmented
              label={t('stats.metric')}
              value={metric}
              onChange={setMetric}
              options={[
                { id: 'money', label: t('stats.money'), testId: 'stats-metric-money' },
                { id: 'tokens', label: t('stats.tokensShort'), testId: 'stats-metric-tokens' },
                { id: 'runs', label: t('stats.runsShort'), testId: 'stats-metric-runs' },
              ]}
            />
            <Segmented
              label={t('stats.range')}
              value={range}
              onChange={setRange}
              options={RANGES.map((n) => ({ id: `${n}` as Range, label: t('stats.days', { count: n }) }))}
            />
          </>
        )
      }
      table={
        empty
          ? undefined
          : {
              columns: [t('chart.day'), t('stats.money'), t('stats.tokensShort'), t('stats.runsShort')],
              rows: days.map((d) => [
                dayLabel(d.day, lang),
                formatUsd(d.usage.costUsd),
                compact(totalTokens(d.usage)),
                count(d.usage.runs),
              ]),
            }
      }
      testId="stats-daily"
    >
      {empty ? (
        <p className="muted chart-card__empty">{t('stats.noSpend')}</p>
      ) : (
        <>
          <ColumnChart
            label={t('stats.daily')}
            series={
              metric === 'tokens'
                ? TOKEN_KINDS.map((k) => ({ id: k.id, label: t(`stats.token.${k.id}`), color: k.color }))
                : [{ id: metric, label: metric === 'money' ? t('stats.money') : t('stats.runsShort'), color }]
            }
            points={points}
            format={metric === 'money' ? formatUsd : metric === 'tokens' ? compact : count}
            tick={metric === 'money' ? formatUsdTick : compact}
            integer={metric !== 'money'}
            limit={limit}
          />
          {metric === 'tokens' && (
            <ul className="chart-legend">
              {TOKEN_KINDS.map((k) => (
                <li key={k.id} className="chart-legend__item">
                  <span className="share__swatch" style={{ background: k.color }} />
                  {t(`stats.token.${k.id}`)}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </ChartCard>
  );
}

/** The office's tokens split by kind: what was read, written, and taken from Claude's cache. */
function TokenMixCard({ world }: { world: World }) {
  const { t } = useTranslation();
  const lang = useLang();
  const usage = world.stats.usage;
  if (totalTokens(usage) === 0) return null;
  return (
    <ChartCard
      icon="tokens"
      color={VIZ.tokens}
      title={t('stats.tokenMix')}
      subtitle={t('stats.tokenMixHint')}
      testId="stats-token-mix"
    >
      <ShareBar
        label={t('stats.tokenMix')}
        parts={TOKEN_KINDS.map((k) => ({
          id: k.id,
          label: t(`stats.token.${k.id}`),
          value: usage[k.key],
          shown: formatCompact(usage[k.key], lang),
          color: k.color,
        }))}
      />
    </ChartCard>
  );
}

/** The money by the current team's roles, the founder and what no current agent spent. */
function WhoSpentCard({ world }: { world: World }) {
  const { t } = useTranslation();
  const lang = useLang();
  const { founder } = world.stats;
  const rows: BarRow[] = usageByRole(world).map((r) => ({
    id: r.role,
    lead: (
      <span className="bars__icon" style={{ color: roleColor(r.role) }}>
        <Icon name={ROLE_ICON[r.role]} />
      </span>
    ),
    label: t(`role.${r.role}`),
    value: r.usage.costUsd,
    shown: formatUsd(r.usage.costUsd),
    color: roleColor(r.role),
    tip: {
      title: t(`role.${r.role}`),
      rows: [
        { label: t('stats.money'), value: formatUsd(r.usage.costUsd), color: VIZ.money },
        {
          label: t('stats.tokensShort'),
          value: formatCompact(totalTokens(r.usage), lang),
          color: VIZ.tokens,
        },
        { label: t('stats.runsShort'), value: formatCount(r.usage.runs, lang), color: VIZ.runs },
        { label: t('stats.peopleSeries'), value: String(r.people) },
      ],
    },
  }));
  rows.push({
    id: 'founder',
    lead: (
      <span className="bars__icon">
        <Icon name="founder" />
      </span>
    ),
    label: t('stats.founderCost'),
    value: founder.costUsd,
    shown: formatUsd(founder.costUsd),
    color: VIZ.quiet,
    tip: {
      title: t('stats.founderCost'),
      rows: [
        { label: t('stats.money'), value: formatUsd(founder.costUsd), color: VIZ.money },
        {
          label: t('stats.tokensShort'),
          value: formatCompact(totalTokens(founder), lang),
          color: VIZ.tokens,
        },
        { label: t('stats.runsShort'), value: formatCount(founder.runs, lang), color: VIZ.runs },
      ],
    },
  });
  const other = otherCost(world);
  if (other > 0)
    rows.push({
      id: 'other',
      lead: (
        <span className="bars__icon">
          <Icon name="leave" />
        </span>
      ),
      label: t('stats.other'),
      value: other,
      shown: formatUsd(other),
      color: VIZ.quiet,
      tip: { title: t('stats.other'), rows: [{ label: t('stats.otherHint'), value: formatUsd(other) }] },
    });
  return (
    <ChartCard
      icon="team"
      color={VIZ.money}
      title={t('stats.whoSpent')}
      subtitle={t('stats.whoSpentHint')}
      table={{
        columns: [t('stats.role'), t('stats.money'), t('stats.tokensShort'), t('stats.runsShort')],
        rows: [
          ...usageByRole(world).map((r) => [
            t(`role.${r.role}`),
            formatUsd(r.usage.costUsd),
            formatCompact(totalTokens(r.usage), lang),
            formatCount(r.usage.runs, lang),
          ]),
          [
            t('stats.founderCost'),
            formatUsd(founder.costUsd),
            formatCompact(totalTokens(founder), lang),
            formatCount(founder.runs, lang),
          ],
          ...(other > 0 ? [[t('stats.other'), formatUsd(other), '—', '—']] : []),
        ],
      }}
      testId="stats-who-spent"
    >
      <BarList label={t('stats.whoSpent')} rows={rows} />
    </ChartCard>
  );
}

/** The owner's tasks that cost the most; a click opens the task. */
function CostliestCard({ world, onOpenTask }: { world: World; onOpenTask: (id: string) => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const tasks = costliestTasks(world);
  return (
    <ChartCard
      icon="tasks"
      color={VIZ.money}
      title={t('stats.costliest')}
      subtitle={tasks.length > 0 ? t('stats.costliestHint') : undefined}
      testId="stats-costliest"
    >
      {tasks.length === 0 ? (
        <p className="muted chart-card__empty">{t('stats.noCostly')}</p>
      ) : (
        <BarList
          label={t('stats.costliest')}
          rows={tasks.map(({ task, costUsd }) => {
            const usage = taskUsage(task, world);
            return {
              id: task.id,
              label: task.title,
              value: costUsd,
              shown: formatUsd(costUsd),
              color: VIZ.money,
              onClick: () => onOpenTask(task.id),
              tip: {
                title: t(`status.${task.status}`),
                rows: [
                  { label: t('stats.money'), value: formatUsd(costUsd), color: VIZ.money },
                  ...(usage
                    ? [
                        {
                          label: t('stats.tokensShort'),
                          value: formatCompact(totalTokens(usage), lang),
                          color: VIZ.tokens,
                        },
                        {
                          label: t('stats.runsShort'),
                          value: formatCount(usage.runs, lang),
                          color: VIZ.runs,
                        },
                      ]
                    : []),
                ],
              },
            };
          })}
        />
      )}
    </ChartCard>
  );
}
