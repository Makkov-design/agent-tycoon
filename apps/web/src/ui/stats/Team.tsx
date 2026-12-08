import { useTranslation } from 'react-i18next';
import { ROLES } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import { teamRecord } from '../../state/stats';
import { ChartCard } from '../kit/ChartCard';
import { Disclosure } from '../kit/Disclosure';
import { formatCount, formatUsd } from '../kit/format';
import { ShareBar } from '../kit/ShareBar';
import { StatTile } from '../kit/StatTile';
import { Avatar } from '../TeamDock';
import { VIZ, roleColor, useLang } from './common';

/**
 * The team: on a repository its track record together, never a ranking (decision 22), with each
 * agent's own numbers folded below in the order they were hired; in the demo the top employees.
 */
export function TeamStats({ world }: { world: World }) {
  const real = world.settings.mode === 'real';
  return (
    <>
      {real ? <TeamRecord world={world} /> : <DemoTeam world={world} />}
      <RolesCard world={world} />
      {real ? <PerAgent world={world} /> : <Leaders world={world} />}
    </>
  );
}

/** The whole team's track record on real work: one team, no ranking (decision 22). */
function TeamRecord({ world }: { world: World }) {
  const { t } = useTranslation();
  const record = teamRecord(world);
  return (
    <>
      <h4 className="stats-section">{t('stats.team')}</h4>
      <div className="tiles" data-testid="team-record">
        <StatTile icon="ok" color={VIZ.ok} label={t('agent.accepted')} value={record.accepted} />
        <StatTile
          icon="thumbUp"
          color={VIZ.ok}
          label={t('stats.firstTime')}
          value={record.accepted > 0 ? `${Math.round((record.firstTime / record.accepted) * 100)}%` : '—'}
          hint={t('stats.ofAccepted', { count: record.accepted })}
        />
        <StatTile icon="rework" color={VIZ.warn} label={t('agent.reworks')} value={record.reworks} />
        <StatTile icon="failed" color={VIZ.bad} label={t('agent.failures')} value={record.failures} />
        <StatTile icon="review" color={VIZ.tasks} label={t('agent.reviews')} value={record.reviews} />
        <StatTile icon="hire" color={VIZ.tasks} label={t('stats.hired')} value={world.stats.hired} />
      </div>
    </>
  );
}

function DemoTeam({ world }: { world: World }) {
  const { t } = useTranslation();
  const n = world.agents.length;
  const avg = (pick: (a: World['agents'][number]) => number) =>
    n > 0 ? world.agents.reduce((s, a) => s + pick(a), 0) / n : 0;
  return (
    <div className="tiles">
      <StatTile icon="team" color={VIZ.tasks} label={t('stats.teamSize')} value={n} />
      <StatTile
        icon="improved"
        color={VIZ.score}
        label={t('stats.avgLevel')}
        value={avg((a) => a.level).toFixed(1)}
      />
      <StatTile
        icon="mood"
        color={VIZ.ok}
        label={t('stats.mood')}
        value={`${Math.round(avg((a) => a.mood))}%`}
      />
      <StatTile icon="hire" color={VIZ.tasks} label={t('stats.hired')} value={world.stats.hired} />
    </div>
  );
}

/** Who the team is, by role, in the roles' own colours. */
function RolesCard({ world }: { world: World }) {
  const { t } = useTranslation();
  const lang = useLang();
  const counts = ROLES.map((role) => ({ role, people: world.agents.filter((a) => a.role === role).length }));
  return (
    <ChartCard icon="team" color={VIZ.tasks} title={t('stats.roles')} testId="stats-roles">
      <ShareBar
        label={t('stats.roles')}
        parts={counts
          .filter((c) => c.people > 0)
          .map((c) => ({
            id: c.role,
            label: t(`role.${c.role}`),
            value: c.people,
            shown: formatCount(c.people, lang),
            color: roleColor(c.role),
          }))}
      />
    </ChartCard>
  );
}

/** Each agent's own record, folded, in the order they were hired: a look at who did what, not a ranking. */
function PerAgent({ world }: { world: World }) {
  const { t } = useTranslation();
  const lang = useLang();
  if (world.agents.length === 0) return null;
  return (
    <Disclosure title={t('stats.perAgent')} summary={t('stats.perAgentHint')} testId="stats-per-agent">
      <div className="chart-table__wrap">
        <table className="chart-table">
          <thead>
            <tr>
              <th scope="col">{t('stats.name')}</th>
              <th scope="col">{t('agent.accepted')}</th>
              <th scope="col">{t('agent.reworks')}</th>
              <th scope="col">{t('agent.failures')}</th>
              <th scope="col">{t('agent.reviews')}</th>
              <th scope="col">{t('stats.cost')}</th>
            </tr>
          </thead>
          <tbody>
            {world.agents.map((a) => (
              <tr key={a.id}>
                <th scope="row">
                  <span className="chart-table__who">
                    <Avatar agent={a} />
                    <span>
                      {a.name} <span className={`role--${a.role}`}>{t(`role.${a.role}`)}</span>
                    </span>
                  </span>
                </th>
                <td className="num">{formatCount(a.record.accepted, lang)}</td>
                <td className="num">{formatCount(a.record.reworks, lang)}</td>
                <td className="num">{formatCount(a.record.failures, lang)}</td>
                <td className="num">{formatCount(a.record.reviews, lang)}</td>
                <td className="num">{formatUsd(a.usage.costUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Disclosure>
  );
}

function Leaders({ world }: { world: World }) {
  const { t } = useTranslation();
  const top = [...world.agents].sort((a, b) => b.tasksDone - a.tasksDone || b.level - a.level).slice(0, 5);
  return (
    <ChartCard icon="trophy" color={VIZ.score} title={t('stats.leaderboard')} testId="stats-leaders">
      <ol className="leaders">
        {top.map((a) => (
          <li key={a.id} className="leaders__item">
            <Avatar agent={a} />
            <span>
              {a.name} <span className={`role--${a.role}`}>{t(`role.${a.role}`)}</span>
            </span>
            <span className="muted">
              {t('team.level', { level: a.level })} · {t('team.done', { count: a.tasksDone })}
            </span>
          </li>
        ))}
      </ol>
    </ChartCard>
  );
}
