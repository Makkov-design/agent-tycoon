import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { Agent, Task, World } from '@agent-tycoon/shared';
import { taskTitle } from '../i18n';
import { useGame } from '../state/store';
import { useUi } from '../state/ui';
import { getScene } from './OfficeCanvas';
import { Icon, withIcons } from './Icon';
import { askingTask } from './QuestionBox';

/** The four stops of the first task: it is posted, an agent takes it, the code appears, it ends as a PR. */
export const GUIDE_STEPS = ['task', 'agent', 'code', 'pr'] as const;
export type GuideStep = (typeof GUIDE_STEPS)[number];

/** Share of the work after which the «code» stop is worth showing (the card has files by then). */
const CODE_SHARE = 0.35;

/** The task the guide follows: the pinned one, else the first one moving, else the first waiting. */
export function guideTask(world: World, taskId: string | null): Task | undefined {
  const mine = world.tasks.filter((t) => t.projectId === world.project.id && !t.parentId);
  if (taskId) {
    const pinned = mine.find((t) => t.id === taskId);
    if (pinned) return pinned;
  }
  return (
    mine.find((t) => t.status === 'in_progress') ??
    mine.find((t) => t.status === 'review') ??
    mine.find((t) => t.status === 'backlog')
  );
}

/**
 * The agent working on the guide's task: whoever holds the task, else (once the PM has planned
 * it and real agents work on its subtasks) the one on the subtask that is moving.
 */
export function guideAgent(world: World, task: Task | undefined): Agent | undefined {
  if (!task) return undefined;
  const byId = (id: string | null) => (id ? world.agents.find((a) => a.id === id) : undefined);
  const own = byId(task.assigneeId);
  if (own) return own;
  const children = world.tasks.filter((c) => c.parentId === task.id && c.assigneeId);
  const active =
    children.find((c) => c.status === 'in_progress') ??
    children.find((c) => c.status === 'review') ??
    children.at(-1);
  return byId(active?.assigneeId ?? null);
}

/** The furthest stop the world justifies for `task`: the guide never runs ahead of what the office shows. */
export function guideReached(task: Task | undefined, world?: World): number {
  if (!task) return 0;
  switch (task.status) {
    case 'backlog':
      return 0;
    case 'in_progress':
      // Real work is done on the subtasks: the code is there once one of them changed a file.
      if (world?.tasks.some((c) => c.parentId === task.id && c.files.length > 0)) return 2;
      return task.progress / task.effort >= CODE_SHARE ? 2 : 1;
    case 'review':
      return 2;
    case 'done':
      return 3;
  }
}

/**
 * The guided first task, shown over the office after the start screen. Each stop waits for the
 * office to get there (an agent to take the task, the code to appear, the task to finish), then
 * «Next» unlocks; «Skip» leaves at any time.
 */
export function Guide({ world }: { world: World }) {
  const { t } = useTranslation();
  const guide = useUi((s) => s.guide);
  const setGuide = useUi((s) => s.setGuide);
  const finishGuide = useUi((s) => s.finishGuide);
  const openTask = useUi((s) => s.openTask);
  const setDock = useUi((s) => s.setDock);
  const selectAgent = useGame((s) => s.selectAgent);
  const setTour = useGame((s) => s.setTour);
  const real = world.settings.mode === 'real';

  const task = guide ? guideTask(world, guide.taskId) : undefined;
  const reached = guideReached(task, world);
  const step = guide?.step ?? 0;
  const key = GUIDE_STEPS[step] ?? 'task';
  const agent = guideAgent(world, task);

  // Pin the task the moment an agent takes it, so a second task starting later does not steal the guide.
  useEffect(() => {
    if (guide && !guide.taskId && task && task.status !== 'backlog') setGuide(guide.step, task.id);
  }, [guide, task, setGuide]);

  // Each stop points the interface at what it talks about.
  // The «agent» stop follows the work: when the PM hands the task to a developer, so does the guide.
  const agentId = agent?.id ?? null;
  const shown = useRef<string>('');
  useEffect(() => {
    const at = step === 1 ? `1:${agentId ?? ''}` : String(step);
    if (!guide || shown.current === at) return;
    shown.current = at;
    if (step === 0) {
      setDock('tasks', true);
      openTask(null);
    } else if (step === 1 && agentId) {
      selectAgent(agentId);
      getScene()?.focusOn(agentId);
    } else if (step === 2 && task) {
      selectAgent(null);
      openTask(task.id, 'changes');
    } else if (step === 3 && task) {
      openTask(task.id, 'overview');
    }
  }, [guide, step, task, agentId, setDock, openTask, selectAgent]);

  if (!guide) return null;

  const last = step === GUIDE_STEPS.length - 1;
  const canNext = reached > step;
  const title = task ? taskTitle(task) : '';
  const name = agent?.name ?? '';
  const mode = real ? 'real' : 'sim';
  const waiting = !canNext && !last;
  // On a repository the office may be waiting for you, not the other way round: say so.
  const yours =
    real && waiting && task
      ? askingTask(world, task)
        ? 'question'
        : task.plan
          ? 'plan'
          : task.ownerReview === 'waiting'
            ? 'review'
            : null
      : null;
  // In real mode the first task is the user's to post: the first stop asks for it until one exists.
  const none = step === 0 && !task;
  const titleKey = none ? 'guide.task.titleNone' : `guide.${key}.title`;
  // A real task ends as a branch; a PR link is there only when push and PR are switched on.
  const textKey =
    none && real
      ? 'guide.task.realNone'
      : key === 'pr' && real && !task?.prUrl
        ? 'guide.pr.realBranch'
        : `guide.${key}.${mode}`;

  return (
    <div className="guide" role="dialog" aria-labelledby="guide-title" data-testid="guide" data-step={key}>
      <div className="guide__steps">
        {GUIDE_STEPS.map((s, i) => (
          <span key={s} className={i <= step ? 'is-done' : ''} />
        ))}
      </div>
      <div className="guide__eyebrow">
        {t('guide.stepOf', { n: step + 1, total: GUIDE_STEPS.length })} · {t(`guide.${key}.eyebrow`)}
      </div>
      <h3 id="guide-title">{t(titleKey, { task: title, agent: name })}</h3>
      <p>{withIcons(t(textKey, { task: title, agent: name }))}</p>
      {yours && task && (
        <p className="guide__wait" data-testid="guide-yours">
          <Icon name="wave" /> {t(`guide.yours.${yours}`)}{' '}
          <button type="button" className="link" onClick={() => openTask(task.id, 'overview')}>
            {t('guide.yours.open')}
          </button>
        </p>
      )}
      {waiting && !yours && (
        <p className="guide__wait" data-testid="guide-wait">
          <span className="spinner" /> {t(`guide.${GUIDE_STEPS[step + 1] ?? 'pr'}.wait`, { task: title })}
        </p>
      )}
      <div className="guide__actions">
        <button
          type="button"
          className="btn btn--ghost btn--small"
          onClick={finishGuide}
          data-testid="guide-skip"
        >
          {t('guide.skip')}
        </button>
        <div className="modal__actions">
          {last ? (
            <>
              <button
                type="button"
                className="btn btn--small"
                onClick={() => {
                  finishGuide();
                  setTour(0);
                }}
              >
                {t('guide.tour')}
              </button>
              <button
                type="button"
                className="btn btn--small btn--primary"
                onClick={finishGuide}
                data-testid="guide-done"
              >
                {t('guide.done')}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn--small btn--primary"
              disabled={!canNext}
              onClick={() => setGuide(step + 1)}
              data-testid="guide-next"
            >
              {t('guide.next')} <Icon name="arrowRight" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
