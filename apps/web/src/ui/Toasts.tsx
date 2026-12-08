import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { attentionItems } from '@agent-tycoon/shared';
import type { AttentionItem, AttentionUrgency, World } from '@agent-tycoon/shared';
import { i18n, tEvent, tError } from '../i18n';
import { toastsFor, useNotify } from '../state/notify';
import type { Toast } from '../state/notify';
import { useGame } from '../state/store';
import { useUi } from '../state/ui';
import { notifyAway } from './away';
import { attentionIcon, attentionTitle, goToWaiting } from './Queue';
import { Icon } from './Icon';

const WAITING_KIND: Record<AttentionUrgency, Toast['kind']> = { answer: 'info', stuck: 'danger', look: 'ok' };

/**
 * The toast for something that has just started waiting for you: on a repository the only kind
 * there is (decision 22). It says what waits, as the queue does, and opens the task or the PR.
 */
export function waitingToast(item: AttentionItem, world: World): Omit<Toast, 'id' | 'until'> {
  const task = item.taskId ? world.tasks.find((x) => x.id === item.taskId) : undefined;
  const prUrl = item.kind === 'pr' ? task?.prUrl : null;
  const url = prUrl && /^https?:\/\//.test(prUrl) ? prUrl : undefined;
  return {
    kind: item.kind === 'pause' ? 'warn' : WAITING_KIND[item.urgency],
    icon: attentionIcon(item, world),
    title: 'toast.waiting',
    text: attentionTitle(item, world),
    ...(task ? { taskId: task.id } : {}),
    ...(url ? { url } : {}),
  };
}

/** What waits now and did not wait before, by id; a replaced world starts a new count. */
export function newlyWaiting(before: World | null, after: World): AttentionItem[] {
  if (!before || before.seed !== after.seed) return [];
  const known = new Set(attentionItems(before).map((item) => item.id));
  return attentionItems(after).filter((item) => !known.has(item.id));
}

/** Watches the game store and turns notable events into toasts in the top-right corner of the office. */
export function Toasts({ world }: { world: World }) {
  const { t } = useTranslation();
  const toasts = useNotify((s) => s.toasts);
  const dismiss = useNotify((s) => s.dismiss);
  const push = useNotify((s) => s.push);
  const openTask = useUi((s) => s.openTask);
  const selectAgent = useGame((s) => s.selectAgent);
  const notice = useGame((s) => s.notice);
  const dismissNotice = useGame((s) => s.dismissNotice);

  useEffect(
    () =>
      useGame.subscribe((next, prev) => {
        if (!next.world) return;
        if (next.lastEvents !== prev.lastEvents)
          for (const toast of toastsFor(next.lastEvents, next.world, tEvent)) push(toast);
        if (next.world !== prev.world)
          for (const item of newlyWaiting(prev.world, next.world)) {
            const toast = waitingToast(item, next.world);
            push(toast, 15_000);
            // Away from the window, the toast is not seen: the system says it instead.
            notifyAway(i18n.t(toast.title), toast.text ?? '', item.id, () => goToWaiting(item));
          }
      }),
    [push],
  );

  // Full browser storage loses the office on reload and is reported once: it stays up for a
  // minute instead of the four seconds of a notice.
  useEffect(() => {
    if (notice !== 'storage_full') return;
    push({ kind: 'danger', icon: 'save', title: 'toast.storage_full', text: tError(notice) }, 60_000);
    dismissNotice();
  }, [notice, push, dismissNotice]);

  // Expire by wall-clock time: a timer per render is enough, toasts are few.
  useEffect(() => {
    if (toasts.length === 0) return;
    const soonest = Math.min(...toasts.map((x) => x.until));
    const timer = setTimeout(
      () => {
        const now = Date.now();
        for (const x of useNotify.getState().toasts) if (x.until <= now) dismiss(x.id);
      },
      Math.max(50, soonest - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [toasts, dismiss]);

  return (
    <div className="toasts" aria-live="polite">
      {/* Full storage becomes the longer toast below; drawing it here first would flash. */}
      {notice && notice !== 'storage_full' && (
        <div className="toast toast--danger" role="alert" data-testid="toast-error">
          <span className="toast__ico">
            <Icon name="stop" />
          </span>
          <div className="toast__body">
            <div className="toast__title">{tError(notice)}</div>
          </div>
          <button
            type="button"
            className="toast__close"
            onClick={dismissNotice}
            aria-label={t('tasks.close')}
          >
            <Icon name="close" />
          </button>
        </div>
      )}
      {toasts.map((toast) => {
        const task = toast.taskId ? world.tasks.find((x) => x.id === toast.taskId) : undefined;
        const agent = toast.agentId ? world.agents.find((x) => x.id === toast.agentId) : undefined;
        return (
          <div key={toast.id} className={`toast toast--${toast.kind}`} role="status" data-testid="toast">
            <span className="toast__ico">
              <Icon name={toast.icon} />
            </span>
            <div className="toast__body">
              <div className="toast__title">{t(toast.title)}</div>
              {toast.text && <div className="toast__text">{toast.text}</div>}
              {(task || agent || toast.url) && (
                <div className="toast__actions">
                  {toast.url && (
                    <a className="btn btn--small" href={toast.url} target="_blank" rel="noreferrer">
                      {t('tasks.openPr')} <Icon name="external" />
                    </a>
                  )}
                  {task && (
                    <button
                      type="button"
                      className="btn btn--small"
                      onClick={() => {
                        openTask(task.id);
                        dismiss(toast.id);
                      }}
                    >
                      {t('toast.openTask')}
                    </button>
                  )}
                  {agent && !task && (
                    <button
                      type="button"
                      className="btn btn--small"
                      title={agent.name}
                      onClick={() => {
                        selectAgent(agent.id);
                        dismiss(toast.id);
                      }}
                    >
                      {agent.name}
                    </button>
                  )}
                </div>
              )}
            </div>
            <button
              type="button"
              className="toast__close"
              onClick={() => dismiss(toast.id)}
              aria-label={t('tasks.close')}
            >
              <Icon name="close" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
