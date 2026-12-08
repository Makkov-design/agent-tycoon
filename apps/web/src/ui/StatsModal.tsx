import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { World } from '@agent-tycoon/shared';
import { useGame } from '../state/store';
import type { IconName } from './Icon';
import { Icon } from './Icon';
import { Dialog } from './kit/Dialog';
import { Tabs, tabPanel } from './kit/Tabs';
import { Overview } from './stats/Overview';
import { Releases } from './stats/Releases';
import { Spending } from './stats/Spending';
import { TeamStats } from './stats/Team';
import { Work, openTaskFrom } from './stats/Work';

type StatsTab = 'overview' | 'work' | 'spending' | 'releases' | 'team';

const TAB_ICON: Record<StatsTab, IconName> = {
  overview: 'stats',
  work: 'tasks',
  spending: 'budget',
  releases: 'rocket',
  team: 'team',
};

/**
 * Company statistics, one subject per tab: the overview, the work, the money (a repository) or
 * the releases (the demo), and the team. Every chart answers the pointer and the keyboard with
 * the numbers under it, and can be turned into a table. A repository's office shows only what
 * real work produced (decision 22); the demo keeps its game numbers.
 */
export function StatsModal({ world }: { world: World }) {
  const { t } = useTranslation();
  const close = () => useGame.getState().openPanel(null);
  const real = world.settings.mode === 'real';
  const tabs: StatsTab[] = ['overview', 'work', real ? 'spending' : 'releases', 'team'];
  const [asked, setTab] = useState<StatsTab>('overview');
  const tab = tabs.includes(asked) ? asked : 'overview';
  const now = Date.now();
  const openTask = openTaskFrom(close);
  const pane = (id: StatsTab) => ({ ...tabPanel('stats', id, tab), className: 'stats-pane' });

  return (
    <Dialog
      title={t('stats.title')}
      size="l"
      height="fixed"
      onClose={close}
      className="stats-dialog"
      testId="stats"
      subtitle={
        <Tabs
          id="stats"
          label={t('stats.tabs')}
          className="stats-dialog__tabs"
          current={tab}
          onChange={setTab}
          tabs={tabs.map((id) => ({
            id,
            label: t(`stats.tab.${id}`),
            icon: <Icon name={TAB_ICON[id]} />,
            testId: `stats-tab-${id}`,
          }))}
        />
      }
      footer={
        <button type="button" className="btn btn--primary" onClick={close}>
          {t('tasks.close')}
        </button>
      }
    >
      <section {...pane('overview')}>
        <Overview world={world} now={now} />
      </section>
      <section {...pane('work')}>
        <Work world={world} onOpenTask={openTask} />
      </section>
      {real ? (
        <section {...pane('spending')}>
          <Spending world={world} now={now} onOpenTask={openTask} />
        </section>
      ) : (
        <section {...pane('releases')}>
          <Releases world={world} />
        </section>
      )}
      <section {...pane('team')}>
        <TeamStats world={world} />
      </section>
    </Dialog>
  );
}
