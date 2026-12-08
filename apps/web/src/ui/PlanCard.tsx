import { useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_PLAN_FEEDBACK, ROLES, estimateStepUsd } from '@agent-tycoon/shared';
import type { PlanStep, Role, Task, TaskPlan, World } from '@agent-tycoon/shared';
import { useGame } from '../state/store';
import { Icon } from './Icon';
import { Select } from './kit/Select';

/** Who can take a plan step: anyone but the PM. */
type StepRole = Exclude<Role, 'pm'>;
const STEP_ROLES = ROLES.filter((role): role is StepRole => role !== 'pm');

type Draft = Pick<PlanStep, 'title' | 'description' | 'effort'> & { role: StepRole };

const draftOf = (plan: TaskPlan): Draft[] =>
  plan.steps.map(({ title, description, role, effort }) => ({
    title,
    description,
    // A plan never gives the PM a step; one that did would go to a developer on the server too.
    role: role === 'pm' ? 'developer' : role,
    effort,
  }));

/** Whether the owner changed the plan: renamed, removed, reordered or reassigned a step. */
export function planEdited(plan: TaskPlan, steps: Draft[]): boolean {
  return (
    steps.length !== plan.steps.length ||
    steps.some((step, i) => {
      const was = plan.steps[i]!;
      return (
        step.title.trim() !== was.title || step.role !== was.role || step.description !== was.description
      );
    })
  );
}

/** A key that changes when the PM proposes a new plan, so the card starts from it afresh. */
export function planKey(task: Task): string {
  return `${task.id}:${task.waiting?.since ?? ''}:${JSON.stringify(task.plan)}`;
}

/**
 * The PM's plan waiting for the owner (milestone 13): its steps with who does each and what it
 * may cost (an estimate from this office's past work), editable before approval: rename,
 * reassign, reorder or remove a step. «Approve» starts the work; «Redo the plan» sends it back
 * to the PM with a reason.
 */
export function PlanCard({ task, world }: { task: Task; world: World }) {
  const { t } = useTranslation();
  const send = useGame((s) => s.send);
  const plan = task.plan!;
  const [steps, setSteps] = useState<Draft[]>(() => draftOf(plan));
  const [redo, setRedo] = useState(false);
  const [reason, setReason] = useState('');
  const pm = world.agents.find((a) => a.id === plan.agentId);
  const edited = planEdited(plan, steps);
  const valid = steps.length > 0 && steps.every((step) => step.title.trim().length > 0);
  const estimates = steps.map((step) => estimateStepUsd(world, step.role, step.effort));
  const known = estimates.filter((usd): usd is number => usd !== null);
  const total = known.reduce((sum, usd) => sum + usd, 0);

  const change = (i: number, patch: Partial<Draft>) =>
    setSteps((list) => list.map((step, j) => (j === i ? { ...step, ...patch } : step)));
  const move = (i: number, by: number) =>
    setSteps((list) => {
      const next = list.slice();
      const [step] = next.splice(i, 1);
      next.splice(i + by, 0, step!);
      return next;
    });

  const approve = () => {
    if (!valid) return;
    send(
      edited
        ? {
            type: 'approve_plan',
            taskId: task.id,
            steps: steps.map((step) => ({ ...step, title: step.title.trim() })),
          }
        : { type: 'approve_plan', taskId: task.id },
    );
  };
  const sendBack = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const text = reason.trim();
    if (text) send({ type: 'reject_plan', taskId: task.id, reason: text });
  };

  return (
    <section className="section plan" data-testid="plan-card">
      <h4 className="section__title">
        <Icon name="tasks" /> {t('plan.title')}
      </h4>
      {pm && <div className="plan__by muted">{t('plan.by', { agent: pm.name })}</div>}
      {plan.summary && <p className="plan__summary">{plan.summary}</p>}
      {task.planFeedback && (
        <p className="plan__feedback muted" data-testid="plan-feedback">
          {t('plan.feedback', { reason: task.planFeedback })}
        </p>
      )}
      <ol className="plan__steps">
        {steps.map((step, i) => (
          <li key={i} className="plan-step" data-testid="plan-step">
            <div className="plan-step__row">
              <input
                className={`input plan-step__title ${step.title.trim() ? '' : 'is-invalid'}`}
                value={step.title}
                maxLength={140}
                onChange={(e) => change(i, { title: e.target.value })}
                aria-label={t('plan.stepTitle', { n: i + 1 })}
              />
              <Select
                className="plan-step__role"
                value={step.role}
                onChange={(role) => change(i, { role })}
                label={t('plan.role')}
                options={STEP_ROLES.map((role) => ({ value: role, label: t(`role.${role}`) }))}
              />
            </div>
            {step.description && <div className="plan-step__text muted">{step.description}</div>}
            <div className="plan-step__foot">
              <span className="plan-step__usd num" title={t('plan.estimateHint')}>
                {estimates[i] === null ? '' : t('plan.estimate', { usd: estimates[i]!.toFixed(2) })}
              </span>
              <span className="dock__spacer" />
              <button
                type="button"
                className="btn btn--icon btn--small btn--ghost"
                disabled={i === 0}
                onClick={() => move(i, -1)}
                aria-label={t('plan.up')}
                title={t('plan.up')}
              >
                <Icon name="arrowUp" />
              </button>
              <button
                type="button"
                className="btn btn--icon btn--small btn--ghost"
                disabled={i === steps.length - 1}
                onClick={() => move(i, 1)}
                aria-label={t('plan.down')}
                title={t('plan.down')}
              >
                <Icon name="arrowDown" />
              </button>
              <button
                type="button"
                className="btn btn--icon btn--small btn--ghost"
                disabled={steps.length === 1}
                onClick={() => setSteps((list) => list.filter((_, j) => j !== i))}
                aria-label={t('plan.remove')}
                title={t('plan.remove')}
                data-testid="plan-remove"
              >
                <Icon name="close" />
              </button>
            </div>
          </li>
        ))}
      </ol>
      <p className="plan__total" title={t('plan.estimateHint')} data-testid="plan-total">
        {known.length > 0 ? t('plan.estimateTotal', { usd: total.toFixed(2) }) : t('plan.noEstimate')}
      </p>
      {redo ? (
        <form className="plan__redo" onSubmit={sendBack}>
          <label className="field">
            <span>{t('plan.reason')}</span>
            <textarea
              className="input"
              rows={3}
              maxLength={MAX_PLAN_FEEDBACK}
              value={reason}
              placeholder={t('plan.reasonPlaceholder')}
              onChange={(e) => setReason(e.target.value)}
              data-testid="plan-reason"
              autoFocus
            />
          </label>
          <div className="plan__actions">
            <button
              type="submit"
              className="btn btn--small btn--primary"
              disabled={!reason.trim()}
              data-testid="plan-send-back"
            >
              <Icon name="sendBack" /> {t('plan.sendBack')}
            </button>
            <button type="button" className="btn btn--small btn--ghost" onClick={() => setRedo(false)}>
              {t('plan.cancel')}
            </button>
          </div>
        </form>
      ) : (
        <div className="plan__actions">
          <button
            type="button"
            className="btn btn--small btn--primary"
            disabled={!valid}
            onClick={approve}
            data-testid="plan-approve"
          >
            <Icon name="check" /> {edited ? t('plan.approveEdited') : t('plan.approve')}
          </button>
          <button
            type="button"
            className="btn btn--small"
            onClick={() => setRedo(true)}
            data-testid="plan-redo"
          >
            <Icon name="sendBack" /> {t('plan.redo')}
          </button>
          {edited && (
            <button
              type="button"
              className="btn btn--small btn--ghost"
              onClick={() => setSteps(draftOf(plan))}
              data-testid="plan-reset"
            >
              {t('plan.reset')}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
