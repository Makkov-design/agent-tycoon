import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { attentionItems } from '@agent-tycoon/shared';
import type { AttentionItem, AttentionKind, World } from '@agent-tycoon/shared';
import { i18n, taskTitle } from '../i18n';
import { useNotify } from '../state/notify';
import { useGame } from '../state/store';
import { useUi } from '../state/ui';
import { useNow } from './AgentRecord';
import { formatResume } from './LimitBanner';
import { DisputeBox } from './DisputeBox';
import { QuestionBox } from './QuestionBox';
import { openSettings } from './SettingsModal';
import { useLayer } from './Modal';
import { Icon } from './Icon';
import type { IconName } from './Icon';

const ICON: Record<AttentionKind, IconName> = {
  blocked: 'blocked',
  pr: 'pr',
  pause: 'pause',
  plan: 'tasks',
  review: 'review',
  question: 'question',
  dispute: 'rework',
};

/** The icon of a waiting item; a pause shows what it waits for (a login, the budget, a limit). */
export function attentionIcon(item: AttentionItem, world: World): IconName {
  if (item.kind !== 'pause') return ICON[item.kind];
  const kind = world.agentPause?.kind;
  return kind === 'auth' ? 'key' : kind === 'budget' ? 'budget' : ICON.pause;
}

/** What waits, in a line: «“Task” is stuck», «PR for “Task” is open», «Agents are waiting for …». */
export function attentionTitle(item: AttentionItem, world: World): string {
  const task = item.taskId ? world.tasks.find((x) => x.id === item.taskId) : undefined;
  if (item.kind === 'pause') return i18n.t('hud.limit.paused', { limit: world.agentPause?.kind ?? '' });
  return i18n.t(`queue.${item.kind}`, { task: task ? taskTitle(task) : '' });
}

/** Why it waits, from the list's reason line (`attention.*`). */
export function attentionReason(item: AttentionItem): string {
  return i18n.t(item.reason.key, item.reason.params);
}

/** What takes it off the list (decision 55), from `attention.until.*`: «Leaves the list when you answer.» */
export function attentionUntil(item: AttentionItem): string {
  return i18n.t(item.until.key, item.until.params);
}

/** «waits 6 min»: how long the item has waited, by the wall clock; empty when unknown. */
export function waitedFor(since: number | null, now: number): string {
  if (since === null) return '';
  const minutes = Math.max(0, Math.floor((now - since) / 60_000));
  if (minutes < 1) return i18n.t('queue.waitedNow');
  if (minutes < 60) return i18n.t('queue.waitedMinutes', { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return i18n.t('queue.waitedHours', { count: hours });
  return i18n.t('queue.waitedDays', { count: Math.floor(hours / 24) });
}

/**
 * Takes you to what waits: a task's card (stuck, or its PR to review), or the list itself for a
 * pause, whose buttons are there.
 */
export function goToWaiting(item: AttentionItem): void {
  const ui = useUi.getState();
  if (item.taskId) {
    ui.setQueueOpen(false);
    ui.openTask(item.taskId);
  } else {
    ui.setQueueOpen(true);
  }
}

/** The item the last jump went to: the next jump goes on from there. */
let lastJump: string | null = null;

/**
 * One key to the next one waiting (milestone 12): each press goes to the next item in the list,
 * round and round. Returns false when nothing waits.
 */
export function jumpToNextWaiting(world: World): boolean {
  const items = attentionItems(world);
  if (items.length === 0) return false;
  const at = items.findIndex((item) => item.id === lastJump);
  const item = items[(at + 1) % items.length]!;
  lastJump = item.id;
  goToWaiting(item);
  return true;
}

/** The W key and the palette: to the next one waiting, or a short note that nobody is. */
export function nextWaiting(world: World): void {
  if (jumpToNextWaiting(world)) return;
  useNotify.getState().push({ kind: 'info', icon: 'thumbUp', title: 'queue.nobody', text: null }, 3000);
}

/** The top bar button with a badge; a click drops the list down over the office. */
export function QueueButton({ world }: { world: World }) {
  const { t } = useTranslation();
  const open = useUi((s) => s.queueOpen);
  const setOpen = useUi((s) => s.setQueueOpen);
  const items = attentionItems(world);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const layer = useLayer(open);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !layer.isTop()) return;
      e.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open, layer, setOpen]);

  return (
    <div className="queue" ref={ref} data-tour="queue">
      <button
        ref={buttonRef}
        type="button"
        className={`btn ${open ? 'is-on' : ''}`}
        onClick={() => setOpen(!open)}
        title={t('queue.hint')}
        aria-expanded={open}
        data-testid="queue-button"
      >
        <Icon name="queue" /> {t('queue.title')}{' '}
        <span className={`badge ${items.length === 0 ? 'badge--zero' : ''}`}>{items.length}</span>
      </button>
      {open && <QueueMenu world={world} items={items} />}
    </div>
  );
}

function QueueMenu({ world, items }: { world: World; items: AttentionItem[] }) {
  const { t, i18n } = useTranslation();
  const send = useGame((s) => s.send);
  const openTask = useUi((s) => s.openTask);
  const setOpen = useUi((s) => s.setQueueOpen);
  const pause = world.agentPause;
  // Waiting times are wall-clock: they move on even while the world stands still (a paused office).
  const now = useNow();
  return (
    <div className="menu" role="dialog" aria-label={t('queue.title')} data-testid="queue-menu">
      <div className="menu__head">
        {t('queue.heading')} <span className="dock__count">{items.length}</span>
        <span className="dock__spacer" />
        <button
          type="button"
          className="btn btn--icon btn--small btn--ghost"
          onClick={() => setOpen(false)}
          aria-label={t('tasks.close')}
        >
          <Icon name="close" />
        </button>
      </div>
      {items.length === 0 && (
        <p className="empty">{world.settings.mode === 'real' ? t('queue.empty') : t('queue.demo')}</p>
      )}
      {items.map((item) => {
        const task = item.taskId ? world.tasks.find((x) => x.id === item.taskId) : undefined;
        const url = task?.prUrl && /^https?:\/\//.test(task.prUrl) ? task.prUrl : null;
        const waited = waitedFor(item.since, now);
        // A question is answered, and a dispute settled, in its own box; every other item has a
        // button to act on it.
        const boxed = item.kind === 'question' || item.kind === 'dispute';
        const hasActions = item.kind === 'pause' || (!boxed && task !== undefined);
        return (
          // One column at any width, as on the review card: what waits and why, then the buttons.
          <div key={item.id} className="q" data-testid={`queue-item-${item.kind}`}>
            <span className="q__ico" aria-hidden>
              <Icon name={attentionIcon(item, world)} />
            </span>
            <div className="q__body">
              <div className="q__title">
                {item.taskId ? (
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      setOpen(false);
                      openTask(item.taskId!);
                    }}
                  >
                    {attentionTitle(item, world)}
                  </button>
                ) : (
                  attentionTitle(item, world)
                )}
              </div>
              <div className="q__sub">
                {item.kind === 'pause' && pause
                  ? t(pause.exact ? 'hud.limit.resumeAt' : 'hud.limit.retryAt', {
                      time: formatResume(pause.resumeAt, now, i18n.language),
                    })
                  : attentionReason(item)}
                {item.kind === 'pause' && pause?.kind === 'budget' && (
                  <>
                    <br />
                    {t('hud.limit.budget')}
                  </>
                )}
              </div>
              {waited && <div className="q__since">{waited}</div>}
              <div className="q__until" data-testid="queue-until">
                {attentionUntil(item)}
              </div>
              {item.kind === 'question' && task && <QuestionBox task={task} world={world} compact hideText />}
              {item.kind === 'dispute' && task && <DisputeBox task={task} world={world} compact hideText />}
              {hasActions && (
                <div className="q__actions">
                  {item.kind === 'blocked' && task && (
                    <button
                      type="button"
                      className="btn btn--small btn--primary"
                      onClick={() => {
                        send({ type: 'retry_task', taskId: task.id });
                        openTask(task.id);
                        setOpen(false);
                      }}
                    >
                      <Icon name="retry" /> {t('tasks.retry')}
                    </button>
                  )}
                  {item.kind === 'plan' && task && (
                    <button
                      type="button"
                      className="btn btn--small btn--primary"
                      onClick={() => {
                        setOpen(false);
                        openTask(task.id);
                      }}
                      data-testid="queue-plan"
                    >
                      <Icon name="tasks" /> {t('queue.openPlan')}
                    </button>
                  )}
                  {item.kind === 'review' && task && (
                    <button
                      type="button"
                      className="btn btn--small btn--primary"
                      onClick={() => {
                        setOpen(false);
                        openTask(task.id);
                      }}
                      data-testid="queue-review"
                    >
                      <Icon name="review" /> {t('queue.openReview')}
                    </button>
                  )}
                  {item.kind === 'pr' && task && (
                    <>
                      {url && (
                        <a className="btn btn--small" href={url} target="_blank" rel="noreferrer">
                          {t('tasks.openPr')} <Icon name="external" />
                        </a>
                      )}
                      <button
                        type="button"
                        className="btn btn--small btn--ghost"
                        onClick={() => send({ type: 'dismiss_attention', taskId: task.id })}
                        title={t('queue.seenHint')}
                        data-testid="queue-seen"
                      >
                        <Icon name="check" /> {t('queue.seen')}
                      </button>
                    </>
                  )}
                  {item.kind === 'pause' && pause?.kind === 'budget' && (
                    <button
                      type="button"
                      className="btn btn--small"
                      onClick={() => {
                        setOpen(false);
                        openSettings('budget');
                      }}
                      data-testid="queue-budget"
                    >
                      {t('hud.limit.raiseBudget')}
                    </button>
                  )}
                  {item.kind === 'pause' && pause?.kind !== 'budget' && (
                    <button
                      type="button"
                      className="btn btn--small"
                      onClick={() => send({ type: 'wake_agents' })}
                      title={t('hud.limit.wakeHint')}
                    >
                      {t('hud.limit.wake')}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
