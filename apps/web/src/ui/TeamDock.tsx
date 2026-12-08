import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { agentStatus } from '@agent-tycoon/shared';
import type { Agent, AgentLook, StatusTone, Task, World } from '@agent-tycoon/shared';
import { taskTitle } from '../i18n';
import { useGame } from '../state/store';
import { statusText, useNow } from './AgentRecord';
import { Dock } from './Dock';
import { Icon } from './Icon';
import { SCREEN_ICON, useScreenText } from './AgentScreen';
import { recentActions } from '../state/screen';
import type { IconName } from './Icon';

const ACTIVITY_ICON: Record<Agent['activity'], IconName> = {
  idle: 'idle',
  working: 'typing',
  thinking: 'thinking',
  reviewing: 'search',
  coffee: 'coffee',
  meeting: 'meeting',
  waiting: 'question',
};

/** The team list in the left dock: who does what right now; a click opens the agent card over the office. */
export function TeamDock({ world }: { world: World }) {
  const { t } = useTranslation();
  const selectedId = useGame((s) => s.selectedAgentId);
  const select = useGame((s) => s.selectAgent);
  const openPanel = useGame((s) => s.openPanel);
  const now = useNow();
  const screenText = useScreenText();
  const real = world.settings.mode === 'real';
  return (
    <Dock
      name="team"
      side="left"
      title={t('team.title')}
      count={world.agents.length}
      tour="team"
      actions={
        <button
          type="button"
          className="btn btn--small btn--ghost"
          onClick={() => openPanel('hire')}
          title={t('hire.title')}
          data-testid="team-hire"
        >
          <Icon name="plus" /> {t('team.hire')}
        </button>
      }
    >
      <ul className="team">
        {world.agents.map((agent) => {
          // On a repository the row says what holds the agent up, the worst first (decision 22).
          const status = real ? agentStatus(world, agent, now)[0] : undefined;
          // What it does this moment, from its real actions (the screen in the card): «Правит App.tsx».
          const doing =
            real && agent.activity !== 'waiting'
              ? recentActions(world, agent).find((a) => a.key !== 'say')
              : undefined;
          return (
            <AgentRow
              key={agent.id}
              agent={agent}
              task={world.tasks.find((tk) => tk.id === agent.taskId)}
              waiting={world.agentPause !== null && real && agent.taskId !== null}
              real={real}
              doing={doing ? screenText(doing) : null}
              doingIcon={doing ? SCREEN_ICON[doing.mode] : null}
              status={status ? statusText(status) : null}
              tone={status?.tone ?? null}
              selected={agent.id === selectedId}
              select={select}
            />
          );
        })}
      </ul>
    </Dock>
  );
}

/** One agent; memoised so the list, re-rendered on every tick, only redraws the rows that changed. */
const AgentRow = memo(function AgentRow({
  agent,
  task,
  waiting,
  real,
  doing,
  doingIcon,
  status,
  tone,
  selected,
  select,
}: {
  agent: Agent;
  task: Task | undefined;
  waiting: boolean;
  real: boolean;
  doing: string | null;
  doingIcon: IconName | null;
  status: string | null;
  tone: StatusTone | null;
  selected: boolean;
  select: (id: string | null) => void;
}) {
  const { t } = useTranslation();
  return (
    <li>
      <button
        type="button"
        className={`team-row ${selected ? 'is-selected' : ''}`}
        onClick={() => select(selected ? null : agent.id)}
        data-agent={agent.id}
      >
        <Avatar agent={agent} />
        <span className="team-row__body">
          <span className="team-row__name">
            {agent.name}{' '}
            <small>
              {real
                ? t(`role.${agent.role}`)
                : `${t('team.level', { level: agent.level })} · ${t(`role.${agent.role}`)}`}
            </small>
          </span>
          <span className="team-row__now" title={task ? taskTitle(task) : undefined}>
            <Icon name={doingIcon ?? ACTIVITY_ICON[agent.activity]} />{' '}
            {doing ?? t(`activity.${agent.activity}`)}
            {task ? ` · «${taskTitle(task)}»` : ''}
          </span>
          {status && tone && (
            <span className={`team-row__status status-line--${tone}`} data-testid="team-status">
              {status}
            </span>
          )}
        </span>
        <i
          className={`status-dot status-dot--${waiting ? 'waiting' : agent.activity}`}
          title={waiting ? t('team.waiting') : t(`activity.${agent.activity}`)}
        />
      </button>
    </li>
  );
});

export function Avatar({ agent, size }: { agent: { look: AgentLook }; size?: 'big' }) {
  const { look } = agent;
  return (
    <svg className={`avatar ${size ? `avatar--${size}` : ''}`} viewBox="0 0 24 24" aria-hidden="true">
      <rect x="4" y="14" width="16" height="10" rx="3" fill={look.shirt} />
      <rect x="6" y="3" width="12" height="12" rx="3" fill={look.skin} />
      <rect x="5.5" y="2" width="13" height="4.5" rx="2" fill={look.hair} />
      <rect x="8.5" y="8" width="2" height="2" fill="#222" />
      <rect x="13.5" y="8" width="2" height="2" fill="#222" />
      {look.glasses && (
        <rect x="7.5" y="7" width="9" height="4" rx="1" fill="none" stroke="#333" strokeWidth="0.8" />
      )}
    </svg>
  );
}
