import { memo, useEffect, useMemo, useRef } from 'react';
import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { toGameDate } from '@agent-tycoon/shared';
import type { AgentLogEntry, GameEvent, World } from '@agent-tycoon/shared';
import { tAgentLog, tEvent } from '../i18n';
import { useUi } from '../state/ui';
import type { FeedFilter } from '../state/ui';
import { ResizeHandle } from './ResizeHandle';
import { Icon } from './Icon';
import type { IconName } from './Icon';

export const EVENT_ICON: Record<GameEvent['kind'], IconName> = {
  company_founded: 'office',
  task_created: 'newTask',
  task_assigned: 'assigned',
  task_submitted: 'submitted',
  review_started: 'search',
  task_done: 'ok',
  task_rework: 'rework',
  coffee_break: 'coffee',
  level_up: 'levelUp',
  phase_changed: 'phase',
  project_started: 'rocket',
  project_released: 'trophy',
  task_planned: 'plan',
  task_cancelled: 'trash',
  agent_error: 'warning',
  hired: 'hire',
  fired: 'leave',
  office_upgraded: 'build',
  knowledge_added: 'knowledge',
  agents_paused: 'pause',
  agents_resumed: 'play',
  plan_proposed: 'tasks',
  plan_rejected: 'sendBack',
  check_failed: 'failed',
  work_ready: 'review',
  work_accepted: 'ok',
  changes_requested: 'edit',
  question_asked: 'question',
  question_answered: 'chat',
  run_lost: 'warning',
  dispute_opened: 'rework',
  dispute_settled: 'ok',
};

/** Events worth a glance even in the "important" filter. */
const IMPORTANT = new Set<GameEvent['kind']>([
  'task_created',
  'task_done',
  'task_rework',
  'project_released',
  'agent_error',
  'run_lost',
  'level_up',
  'hired',
  'fired',
  'office_upgraded',
  'agents_paused',
  'agents_resumed',
  'task_cancelled',
  'plan_proposed',
  'check_failed',
  'work_ready',
  'question_asked',
]);

export const LOG_ICON: Record<AgentLogEntry['kind'], IconName> = {
  tool: 'tool',
  text: 'chat',
  result: 'ok',
  error: 'warning',
  review: 'search',
  plan: 'plan',
};

export interface FeedItem {
  key: string;
  at: number;
  icon: IconName;
  text: string;
  /** Who said it, for the agent log. */
  who?: string;
  agent: boolean;
  important: boolean;
}

/** Game events and the agents' own log merged into one stream, oldest first. */
export function feedItems(world: World, limit = 150): FeedItem[] {
  // Coffee breaks are office life the scene already shows; in the feed they were two lines in three.
  const events: FeedItem[] = world.log
    .filter((event) => event.kind !== 'coffee_break')
    .map((event) => ({
      key: `e${event.id}`,
      at: event.at,
      icon: EVENT_ICON[event.kind],
      text: tEvent(world, event),
      agent: false,
      important: IMPORTANT.has(event.kind),
    }));
  const log: FeedItem[] = world.agentLog.map((entry) => ({
    key: `a${entry.id}`,
    at: entry.at,
    icon: LOG_ICON[entry.kind],
    text: tAgentLog(entry.text),
    who: world.agents.find((a) => a.id === entry.agentId)?.name,
    agent: true,
    important: entry.kind === 'error' || entry.kind === 'result',
  }));
  return events
    .concat(log)
    .sort((a, b) => a.at - b.at)
    .slice(-limit);
}

export function filterFeed(items: FeedItem[], filter: FeedFilter): FeedItem[] {
  if (filter === 'agents') return items.filter((i) => i.agent);
  if (filter === 'important') return items.filter((i) => i.important);
  return items;
}

function stamp(at: number, t: (key: string, params?: Record<string, number>) => string): string {
  const d = toGameDate(at);
  return `${t('log.day', { day: d.day })} ${d.hour.toString().padStart(2, '0')}:${d.minute.toString().padStart(2, '0')}`;
}

/**
 * The activity strip at the bottom of the office: one line collapsed, a scrolling list when open,
 * which its top edge drags taller or shorter.
 */
export function Feed({ world }: { world: World }) {
  const { t, i18n } = useTranslation();
  const open = useUi((s) => s.docks.feed);
  const setDock = useUi((s) => s.setDock);
  const filter = useUi((s) => s.feedFilter);
  const setFilter = useUi((s) => s.setFeedFilter);
  // Dragged to a height of its own, the open feed keeps it even while it has only a few lines.
  const sized = useUi((s) => s.panelSizes.feed !== undefined);
  const listRef = useRef<HTMLOListElement>(null);
  // The world changes on every tick, the feed only when a line is added: rebuild the items on
  // the logs' identity (and the language), reading names from the world of that moment.
  const worldRef = useRef(world);
  worldRef.current = world;
  const { log, agentLog } = world;
  const all = useMemo(
    () => feedItems(worldRef.current),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- log and agentLog stand for the world
    [log, agentLog, i18n.language],
  );
  const items = useMemo(() => filterFeed(all, filter), [all, filter]);
  const last = items.at(-1);

  useEffect(() => {
    const el = listRef.current;
    if (el && open) el.scrollTop = el.scrollHeight;
  }, [last?.key, open]);

  const FILTERS: FeedFilter[] = ['all', 'agents', 'important'];
  return (
    <section
      className={`feed ${open ? 'is-open' : ''} ${open && sized ? 'is-sized' : ''}`}
      data-tour="feed"
      aria-label={t('dock.feed')}
    >
      <div className="feed__head">
        <button
          type="button"
          className="feed__toggle"
          onClick={() => setDock('feed', !open)}
          aria-expanded={open}
          data-testid="feed-toggle"
        >
          <span className="feed__title">
            <i className="feed__live" /> {t('dock.feed')}
          </span>
          {!open && last && (
            <span className="feed__last">
              <span className="faint mono">{stamp(last.at, t)}</span> <Icon name={last.icon} />{' '}
              {last.who && <b>{last.who} </b>}
              {last.text}
            </span>
          )}
        </button>
        <span className="feed__filters" role="group" aria-label={t('feed.filter')}>
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              className={filter === f ? 'is-on' : ''}
              onClick={() => {
                setFilter(f);
                setDock('feed', true);
              }}
            >
              {t(`feed.${f}`)}
            </button>
          ))}
        </span>
        <button
          type="button"
          className="btn btn--icon btn--small btn--ghost"
          onClick={() => setDock('feed', !open)}
          title={t(open ? 'dock.collapse' : 'feed.expand')}
          aria-label={t(open ? 'dock.collapse' : 'feed.expand')}
        >
          <Icon name={open ? 'chevronDown' : 'chevronUp'} />
        </button>
      </div>
      {open && <FeedList items={items} listRef={listRef} />}
      {open && <ResizeHandle panel="feed" />}
    </section>
  );
}

/** The open list: memoised on the items, which only change when a line is added or the filter moves. */
const FeedList = memo(function FeedList({
  items,
  listRef,
}: {
  items: FeedItem[];
  listRef: RefObject<HTMLOListElement | null>;
}) {
  const { t } = useTranslation();
  return (
    <ol className="feed__list" ref={listRef}>
      {items.length === 0 && <li className="empty">{t('feed.empty')}</li>}
      {items.map((item) => (
        <li
          key={item.key}
          className={`feed__item ${item.agent ? 'is-agent' : ''} ${item.important ? 'is-important' : ''}`}
        >
          <time>{stamp(item.at, t)}</time>
          <span className="feed__ico">
            <Icon name={item.icon} />
          </span>
          <span>
            {item.who && <b>{item.who} </b>}
            {item.text}
          </span>
        </li>
      ))}
    </ol>
  );
});
