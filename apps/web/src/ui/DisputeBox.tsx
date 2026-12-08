import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_DISPUTE_NOTES, disputedTask } from '@agent-tycoon/shared';
import type { DisputeDecision, Task, World } from '@agent-tycoon/shared';
import { useGame } from '../state/store';
import { Icon } from './Icon';

/**
 * A review dispute and the way to settle it (decision 55): QA sent the work back as many times
 * as the rules allow and still objects, so the owner decides. «Accept as it is» finishes the
 * subtask with QA's objections kept on it; «Another round» sends it back to its author once
 * more. A word of the owner's own goes with either. Until then the subtask waits.
 */
export function DisputeBox({
  task,
  world,
  compact = false,
  hideText = false,
  onSettled,
}: {
  task: Task;
  world: World;
  compact?: boolean;
  /** QA's objections are already in words nearby (the queue's reason line). */
  hideText?: boolean;
  onSettled?: () => void;
}) {
  const { t } = useTranslation();
  const send = useGame((s) => s.send);
  const [note, setNote] = useState('');
  const disputed = disputedTask(world, task);
  const dispute = disputed?.dispute;
  if (!disputed || !dispute) return null;
  const reviewer = world.agents.find((a) => a.id === dispute.reviewerId);
  const settle = (decision: DisputeDecision) => {
    const body = note.trim();
    send({ type: 'settle_dispute', taskId: disputed.id, decision, ...(body ? { note: body } : {}) });
    setNote('');
    onSettled?.();
  };
  return (
    <section
      className={`section question dispute ${compact ? 'question--compact' : ''}`}
      data-testid="dispute"
    >
      {!compact && (
        <h4 className="section__title">
          <Icon name="rework" /> {t('dispute.title')}
        </h4>
      )}
      <div className="question__by muted">
        {t('dispute.by', { agent: reviewer?.name ?? t('role.qa'), count: dispute.rounds })}
      </div>
      {!hideText && (
        <p className="question__text" data-testid="dispute-notes">
          {dispute.notes || t('dispute.noNotes')}
        </p>
      )}
      <div className="dispute__form">
        <input
          className="input"
          value={note}
          maxLength={MAX_DISPUTE_NOTES}
          placeholder={t('dispute.note')}
          onChange={(e) => setNote(e.target.value)}
          aria-label={t('dispute.note')}
          data-testid="dispute-note"
        />
        <div className="question__options dispute__actions">
          <button
            type="button"
            className="btn btn--small btn--primary"
            onClick={() => settle('accept')}
            data-testid="dispute-accept"
          >
            <Icon name="check" /> {t('dispute.accept')}
          </button>
          <button
            type="button"
            className="btn btn--small"
            onClick={() => settle('rework')}
            data-testid="dispute-rework"
          >
            <Icon name="retry" /> {t('dispute.rework')}
          </button>
        </div>
      </div>
    </section>
  );
}
