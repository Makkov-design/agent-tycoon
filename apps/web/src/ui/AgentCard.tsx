import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { SKILLS, awaitsAnswer, xpForLevel } from '@agent-tycoon/shared';
import type { Agent, World } from '@agent-tycoon/shared';
import { taskTitle } from '../i18n';
import { useGame } from '../state/store';
import { useUi } from '../state/ui';
import { AgentRecordList, AgentStatusLines } from './AgentRecord';
import { AgentScreen } from './AgentScreen';
import { QuestionBox } from './QuestionBox';
import { Avatar } from './TeamDock';
import { KnowledgeList } from './KnowledgeList';
import { getScene } from './OfficeCanvas';
import { ProfileFields, draftOf, profileChange } from './ProfileFields';
import type { ProfileDraft } from './ProfileFields';
import { Icon } from './Icon';
import { confirmDialog } from './kit/Confirm';

/**
 * The card of the selected agent, floating over the office: state, what its screen shows, task, profile (editable:
 * model, effort and notes, `set_profile`) and knowledge notes. The demo shows level, XP, mood
 * and skills; a repository shows what holds the agent up and its track record (decision 22).
 * It is where one person of the team is managed, firing included (decision 33).
 */
export function AgentCard({ agent, world }: { agent: Agent; world: World }) {
  const { t } = useTranslation();
  const select = useGame((s) => s.selectAgent);
  const openTask = useUi((s) => s.openTask);
  const task = world.tasks.find((tk) => tk.id === agent.taskId);
  const need = xpForLevel(agent.level);
  const real = world.settings.mode === 'real';
  const asked = world.tasks.find((x) => awaitsAnswer(x) && x.question?.agentId === agent.id);
  const office = world.settings.agents;
  const { profile } = agent;
  const [editing, setEditing] = useState<ProfileDraft | null>(null);

  // A card that outlives its agent (fired) closes itself.
  useEffect(() => {
    if (!world.agents.some((a) => a.id === agent.id)) select(null);
  }, [world.agents, agent.id, select]);

  // Another agent picked while editing: the editor belongs to the one it was opened for.
  useEffect(() => setEditing(null), [agent.id]);

  // The last one stays: an office with nobody in it could not take a task.
  const last = world.agents.length <= 1;
  const fire = () => {
    void confirmDialog({
      title: t('agent.fireTitle', { name: agent.name }),
      text: t('agent.fireText'),
      confirm: t('agent.fire'),
      danger: true,
    }).then((yes) => {
      if (yes) useGame.getState().send({ type: 'fire', agentId: agent.id });
    });
  };

  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!editing) return;
    const change = profileChange(profile, editing);
    if (Object.keys(change).length > 0)
      useGame.getState().send({ type: 'set_profile', agentId: agent.id, ...change });
    setEditing(null);
  };

  return (
    <section className="agent-pop" role="dialog" aria-label={agent.name} data-testid="agent-card">
      <div className="agent-pop__head">
        <Avatar agent={agent} size="big" />
        <div className="agent-pop__who">
          <div className="agent-pop__name">{agent.name}</div>
          <div className={`agent-pop__role role--${agent.role}`}>
            {t(`role.${agent.role}`)} ·{' '}
            {real
              ? t('team.accepted', { count: agent.record.accepted })
              : `${t('team.level', { level: agent.level })} · ${t('team.done', { count: agent.tasksDone })}`}
          </div>
        </div>
        <button
          type="button"
          className="btn btn--icon btn--small btn--ghost"
          onClick={() => select(null)}
          title={t('tasks.close')}
          aria-label={t('tasks.close')}
        >
          <Icon name="close" />
        </button>
      </div>
      {real && <AgentStatusLines agent={agent} world={world} />}
      {real && asked && <QuestionBox task={asked} world={world} compact />}
      <AgentScreen agent={agent} world={world} />
      <dl className="kv">
        <dt>{t('agent.now')}</dt>
        <dd>
          <i className={`status-dot status-dot--${agent.activity}`} /> {t(`activity.${agent.activity}`)}
        </dd>
        <dt>{t('agent.task')}</dt>
        <dd>
          {task ? (
            <button type="button" className="link" onClick={() => openTask(task.id)}>
              {taskTitle(task)}
            </button>
          ) : (
            <span className="muted">{t('agent.none')}</span>
          )}
        </dd>
        <dt>{t('agent.profile')}</dt>
        <dd className="mono" data-testid="agent-profile" title={t('profile.hint')}>
          <span className={profile.model ? '' : 'muted'}>{profile.model ?? office.model}</span> ·{' '}
          <span className={profile.effort ? '' : 'muted'}>
            {t(`effortLevel.${profile.effort ?? office.effort}`)}
          </span>
          {!profile.model && !profile.effort && <span className="muted">({t('profile.office')})</span>}
        </dd>
        {profile.notes.trim() && (
          <>
            <dt>{t('profile.notesShort')}</dt>
            <dd className="agent-pop__notes" title={profile.notes} data-testid="agent-notes">
              {profile.notes}
            </dd>
          </>
        )}
        {!real && (
          <>
            <dt>{t('team.xp')}</dt>
            <dd>
              <Bar
                value={(agent.xp / need) * 100}
                className="bar--xp"
                label={`${Math.round(agent.xp)} / ${need}`}
              />
            </dd>
            <dt>{t('team.mood')}</dt>
            <dd>
              <Bar value={agent.mood} className="bar--mood" />
            </dd>
          </>
        )}
      </dl>
      {real ? (
        <AgentRecordList agent={agent} />
      ) : (
        <div className="skills">
          {SKILLS.map((skill) => {
            const level = agent.skills[skill];
            return (
              <div key={skill} className="skill">
                <span className="skill__name">{t(`skill.${skill}`)}</span>
                <span className="skill__pips">
                  {Array.from({ length: 10 }, (_, i) => (
                    <i key={i} className={i < level ? 'pip pip--on' : 'pip'} />
                  ))}
                </span>
              </div>
            );
          })}
        </div>
      )}
      <KnowledgeList key={agent.id} agent={agent} />
      {editing && (
        <form className="agent-pop__profile" onSubmit={save} data-testid="profile-editor">
          {!real && <p className="muted agent-pop__hint">{t('profile.simHint')}</p>}
          <ProfileFields draft={editing} onChange={setEditing} office={office} compact />
          <div className="agent-pop__actions">
            <button type="submit" className="btn btn--small btn--primary" data-testid="profile-save">
              {t('profile.save')}
            </button>
            <button type="button" className="btn btn--small btn--ghost" onClick={() => setEditing(null)}>
              {t('profile.cancel')}
            </button>
          </div>
        </form>
      )}
      <div className="agent-pop__actions">
        <button
          type="button"
          className="btn btn--small"
          onClick={() => getScene()?.focusOn(agent.id)}
          title={t('agent.focusHint')}
        >
          <Icon name="focus" /> {t('agent.focus')}
        </button>
        {!editing && (
          <button
            type="button"
            className="btn btn--small"
            onClick={() => setEditing(draftOf(profile))}
            data-testid="profile-edit"
          >
            <Icon name="edit" /> {t('profile.edit')}
          </button>
        )}
        <button
          type="button"
          className="btn btn--small btn--ghost btn--danger agent-pop__fire"
          onClick={fire}
          disabled={last}
          title={last ? t('agent.fireLast') : t('agent.fireHint')}
          data-testid="agent-fire"
        >
          <Icon name="fire" /> {t('agent.fire')}
        </button>
      </div>
    </section>
  );
}

function Bar({ value, className, label }: { value: number; className: string; label?: string }) {
  return (
    <div className={`bar ${className}`} title={label}>
      <div className="bar__fill" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}
