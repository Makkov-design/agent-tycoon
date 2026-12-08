import { memo, useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ROLES, TASK_STATUSES } from '@agent-tycoon/shared';
import type { Agent, Role, Task, TaskCi, World } from '@agent-tycoon/shared';
import { taskNumber, taskTitle } from '../i18n';
import { taskCost, taskDetails } from '../state/details';
import { useGame } from '../state/store';
import { useUi } from '../state/ui';
import { Dock } from './Dock';
import { guideTask } from './Guide';
import { Icon, withIcons } from './Icon';
import { Modal, ModalTitle } from './Modal';
import { Select } from './kit/Select';
import { TaskCard } from './TaskCard';
import { Avatar } from './TeamDock';

/** Status groups in the order a person scans them: what is moving first, the backlog, then history. */
const ORDER: Task['status'][] = ['in_progress', 'review', 'backlog', 'done'];

/** The right dock: the task list grouped by status, or the card of the opened task. */
export function TasksDock({ world }: { world: World }) {
  const { t } = useTranslation();
  const creating = useUi((s) => s.newTaskOpen);
  const setCreating = useUi((s) => s.setNewTaskOpen);
  const selectedId = useUi((s) => s.selectedTaskId);
  const guide = useUi((s) => s.guide);
  const guidedId = guide ? guideTask(world, guide.taskId)?.id : undefined;
  const selected = selectedId ? world.tasks.find((task) => task.id === selectedId) : undefined;
  const mine = world.tasks.filter((task) => task.projectId === world.project.id && !task.parentId);
  const open = mine.filter((task) => task.status !== 'done').length;
  const real = world.settings.mode === 'real';

  if (selected) return <TaskCard task={selected} world={world} />;

  return (
    <Dock
      name="tasks"
      side="right"
      title={t('tasks.title')}
      count={open}
      tour="tasks"
      actions={
        <button
          type="button"
          className="btn btn--small btn--primary"
          onClick={() => setCreating(true)}
          data-testid="new-task"
        >
          <Icon name="plus" /> {t('tasks.add')} <kbd className="kbd--inverse">N</kbd>
        </button>
      }
    >
      {ORDER.map((status) => {
        const tasks = mine.filter((task) => task.status === status);
        return (
          <section key={status} className={`group group--${status}`}>
            <h3 className="group__title">
              <i /> {t(`status.${status}`)} <span className="faint">{tasks.length}</span>
            </h3>
            {tasks.length === 0 ? (
              <p className="empty">
                {status === 'backlog' ? (
                  <>
                    {t('tasks.emptyBacklog')} <kbd>N</kbd>
                  </>
                ) : (
                  t('tasks.empty')
                )}
              </p>
            ) : (
              tasks.map((task) => (
                <TaskRow key={task.id} {...rowProps(task, world, real)} guided={task.id === guidedId} />
              ))
            )}
          </section>
        );
      })}
      {creating && <NewTaskDialog world={world} onClose={() => setCreating(false)} />}
    </Dock>
  );
}

export function subtasksOf(world: World, task: Task): Task[] {
  return world.tasks.filter((t) => t.parentId === task.id);
}

interface TaskRowProps {
  task: Task;
  assignee: Agent | undefined;
  reviewer: Agent | undefined;
  /** The subtasks' state folded into numbers, so an unchanged row keeps its props. */
  subtasks: number;
  subtasksDone: number;
  blocked: boolean;
  cost: number;
  ci: TaskCi['state'] | null;
  real: boolean;
  guided?: boolean;
}

/**
 * What a row needs from the world, as values that only change when the row should:
 * the dock re-renders on every tick, the rows only when their own task or agents moved.
 */
function rowProps(task: Task, world: World, real: boolean): Omit<TaskRowProps, 'guided'> {
  const children = subtasksOf(world, task);
  return {
    task,
    assignee: world.agents.find((a) => a.id === task.assigneeId),
    reviewer: world.agents.find((a) => a.id === task.reviewerId),
    subtasks: children.length,
    subtasksDone: children.filter((c) => c.status === 'done').length,
    blocked: task.blocked || children.some((c) => c.blocked),
    cost: taskCost(task, children),
    ci: taskDetails(task, world).ci?.state ?? null,
    real: real && task.source === 'user',
  };
}

const TaskRow = memo(function TaskRow({
  task,
  assignee,
  reviewer,
  subtasks,
  subtasksDone,
  blocked,
  cost,
  ci,
  real,
  guided,
}: TaskRowProps) {
  const { t } = useTranslation();
  const openTask = useUi((s) => s.openTask);
  const pct = Math.round((task.progress / task.effort) * 100);
  return (
    <button
      type="button"
      className={`row ${guided ? 'is-guided' : ''}`}
      onClick={() => openTask(task.id)}
      title={t('tasks.details')}
      data-task={task.id}
    >
      <span className={`row__stripe row__stripe--${task.role}`} />
      <span className="row__main">
        <span className={`row__title ${task.status === 'done' ? 'is-done' : ''}`}>
          <span className="task-num num">#{taskNumber(task)}</span> {taskTitle(task)}
        </span>
        <span className="row__meta">
          {assignee ? (
            <span className="who">
              <Avatar agent={assignee} /> {assignee.name}
            </span>
          ) : (
            <span className={`role--${task.role}`}>{t(`kind.${task.kind}`)}</span>
          )}
          {reviewer && task.status === 'review' && (
            <span className="who">
              <Icon name="search" /> {reviewer.name}
            </span>
          )}
          {task.prUrl && <span className="tag tag--pr">PR</span>}
          {ci && (
            <span className={`tag tag--ci-${ci}`}>
              CI <Icon name={ci === 'success' ? 'check' : ci === 'failure' ? 'cross' : 'pending'} />
            </span>
          )}
          {blocked && <span className="tag tag--you">{t('tasks.waitsYou')}</span>}
          {task.reworks > 0 && (
            <span className="tag tag--warn">{t('tasks.rework', { count: task.reworks })}</span>
          )}
          {real && cost > 0 && <span className="tag num">${cost.toFixed(2)}</span>}
          {subtasks > 0 && (
            <span className="tag num">
              {subtasksDone}/{subtasks}
            </span>
          )}
          {task.status === 'done' && (task.points.design > 0 || task.points.tech > 0) && (
            <span className="tag num">
              <Icon name="design" /> {task.points.design} <Icon name="tech" /> {task.points.tech}
            </span>
          )}
        </span>
        {(task.status === 'in_progress' || task.status === 'review') && (
          <span className={`bar bar--progress ${task.status === 'review' ? 'bar--review' : ''}`}>
            <span className="bar__fill" style={{ width: `${task.status === 'review' ? 100 : pct}%` }} />
          </span>
        )}
      </span>
    </button>
  );
});

/** The limits of ClientMessage `create_task`: longer text would be refused by the backend. */
const TITLE_MAX = 140;
const DESCRIPTION_MAX = 4000;

export function NewTaskDialog({ world, onClose }: { world: World; onClose: () => void }) {
  const { t } = useTranslation();
  const send = useGame((s) => s.send);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [role, setRole] = useState<Role | ''>('');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    send({
      type: 'create_task',
      title: title.trim(),
      ...(description.trim() ? { description: description.trim() } : {}),
      ...(role ? { role } : {}),
    });
    onClose();
  };

  return (
    <Modal onClose={onClose} onSubmit={submit}>
      <ModalTitle>{t('tasks.add')}</ModalTitle>
      {world.settings.mode !== 'real' && <p className="hint">{withIcons(t('tasks.simHint'))}</p>}
      <input
        autoFocus
        className="input"
        placeholder={t('tasks.placeholder')}
        value={title}
        maxLength={TITLE_MAX}
        onChange={(e) => setTitle(e.target.value)}
        data-testid="new-task-title"
      />
      <textarea
        className="input"
        rows={3}
        placeholder={t('tasks.description')}
        value={description}
        maxLength={DESCRIPTION_MAX}
        onChange={(e) => setDescription(e.target.value)}
      />
      <label className="field">
        <span>{t('tasks.role')}</span>
        <Select<Role | ''>
          value={role}
          onChange={setRole}
          label={t('tasks.role')}
          options={[
            { value: '', label: t('tasks.auto') },
            ...ROLES.map((r) => ({ value: r, label: t(`role.${r}`) })),
          ]}
          testId="new-task-role"
        />
      </label>
      <div className="modal__actions">
        <button type="button" className="btn" onClick={onClose}>
          {t('tasks.cancel')}
        </button>
        <button type="submit" className="btn btn--primary" disabled={!title.trim()}>
          {t('tasks.submit')}
        </button>
      </div>
    </Modal>
  );
}

export { TASK_STATUSES };
