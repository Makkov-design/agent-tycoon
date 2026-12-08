import { useTranslation } from 'react-i18next';
import type { World } from '@agent-tycoon/shared';
import { Icon } from '../Icon';
import { ChartCard } from '../kit/ChartCard';
import { ColumnChart } from '../kit/ColumnChart';
import { StatTile } from '../kit/StatTile';
import { VIZ } from './common';

/** The most recent releases the chart shows. */
const CHART_RELEASES = 30;

/** The demo's releases: how many, how they scored, and the list. */
export function Releases({ world }: { world: World }) {
  const { t } = useTranslation();
  const { releases, releaseCount } = world.company;
  const scores = releases.map((r) => r.score);
  const avg = scores.length > 0 ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
  const best = scores.length > 0 ? Math.max(...scores) : null;
  const shown = releases.slice(-CHART_RELEASES);
  // Release numbers count every release ever shipped, the trimmed ones included.
  const firstNumber = releaseCount - shown.length + 1;
  const name = (r: (typeof releases)[number]) => (r.nameKey ? t(r.nameKey) : r.name);
  return (
    <>
      <div className="tiles">
        <StatTile icon="rocket" color={VIZ.score} label={t('stats.releaseCount')} value={releaseCount} />
        <StatTile
          icon="star"
          color={VIZ.score}
          label={t('stats.avgScore')}
          value={avg === null ? '—' : avg.toFixed(1)}
          hint={avg === null ? undefined : t('stats.avgScoreHint', { count: scores.length })}
        />
        <StatTile
          icon="trophy"
          color={VIZ.score}
          label={t('stats.bestScore')}
          value={best === null ? '—' : best.toFixed(1)}
        />
      </div>
      <ChartCard
        icon="star"
        color={VIZ.score}
        title={t('stats.scores')}
        subtitle={t('stats.scoresHint')}
        table={
          shown.length > 0
            ? {
                columns: [t('stats.releases'), t('stats.score'), t('stats.reviewersColumn')],
                rows: shown.map((r) => [name(r), r.score.toFixed(1), r.reviews.join(' · ')]),
              }
            : undefined
        }
        testId="stats-scores"
      >
        {shown.length === 0 ? (
          <p className="muted chart-card__empty">{t('stats.noReleases')}</p>
        ) : (
          <ColumnChart
            label={t('stats.scores')}
            top={10}
            series={[{ id: 'score', label: t('stats.score'), color: VIZ.score }]}
            points={shown.map((r, i) => ({
              key: `${r.projectId}-${i}`,
              axis: `#${firstNumber + i}`,
              title: t('stats.releaseTitle', { n: firstNumber + i, name: name(r) }),
              values: [r.score],
            }))}
            format={(v) => v.toFixed(1)}
            tick={(v) => String(v)}
            details={(i) => [{ label: t('stats.reviewersColumn'), value: shown[i]!.reviews.join(' · ') }]}
          />
        )}
      </ChartCard>
      {releases.length > 0 && (
        <ChartCard icon="rocket" color={VIZ.score} title={t('stats.releases')} testId="stats-release-list">
          <ul className="releases">
            {releases
              .map((r, i) => ({ r, key: `${r.projectId}-${i}` }))
              .reverse()
              .map(({ r, key }) => (
                <li key={key} className="releases__item">
                  <span className="releases__name">{name(r)}</span>
                  <span className="releases__score">
                    <Icon name="star" /> {r.score.toFixed(1)}
                  </span>
                </li>
              ))}
          </ul>
        </ChartCard>
      )}
    </>
  );
}
