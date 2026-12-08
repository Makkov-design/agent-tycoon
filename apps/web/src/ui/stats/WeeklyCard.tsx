import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { World } from '@agent-tycoon/shared';
import { weeks } from '../../state/stats';
import { ChartCard } from '../kit/ChartCard';
import { ColumnChart } from '../kit/ColumnChart';
import { formatCount } from '../kit/format';
import { Segmented } from '../kit/Segmented';
import { VIZ, useLang } from './common';

/**
 * Tasks done week by week, or the running total: the office's pace. A repository's office says
 * how long its week is, since that is the office's clock, not the calendar.
 */
export function WeeklyCard({ world }: { world: World }) {
  const { t } = useTranslation();
  const lang = useLang();
  const [view, setView] = useState<'week' | 'total'>('week');
  const all = weeks(world.stats.weekly);
  const count = (v: number) => formatCount(v, lang);
  return (
    <ChartCard
      icon="week"
      color={VIZ.tasks}
      title={t('stats.weekly')}
      subtitle={world.settings.mode === 'real' ? t('stats.weeklyReal') : undefined}
      aside={
        all.length > 0 && (
          <Segmented
            label={t('stats.metric')}
            value={view}
            onChange={setView}
            options={[
              { id: 'week', label: t('stats.perWeek'), testId: 'stats-week-per' },
              { id: 'total', label: t('stats.allTime'), testId: 'stats-week-total' },
            ]}
          />
        )
      }
      table={
        all.length > 0
          ? {
              columns: [t('stats.weekColumn'), t('stats.perWeek'), t('stats.allTime')],
              rows: all.map((w) => [String(w.week), count(w.done), count(w.total)]),
            }
          : undefined
      }
      testId="stats-weekly"
    >
      {all.length === 0 ? (
        <p className="muted chart-card__empty">{t('stats.noData')}</p>
      ) : (
        <ColumnChart
          label={t('stats.weekly')}
          kind={view === 'week' ? 'columns' : 'area'}
          integer
          series={[
            {
              id: 'done',
              label: view === 'week' ? t('stats.doneSeries') : t('stats.totalSeries'),
              color: VIZ.tasks,
            },
          ]}
          points={all.map((w) => ({
            key: String(w.week),
            axis: t('stats.weekShort', { n: w.week }),
            title: t('stats.week', { n: w.week }),
            values: [view === 'week' ? w.done : w.total],
          }))}
          format={count}
        />
      )}
    </ChartCard>
  );
}
