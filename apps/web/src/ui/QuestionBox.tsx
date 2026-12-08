import { useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_ANSWER_TEXT, awaitsAnswer } from '@agent-tycoon/shared';
import type { Task, World } from '@agent-tycoon/shared';
import { useGame } from '../state/store';
import { Icon } from './Icon';

/**
 * The task that holds an agent's open question (milestone 15): `task` itself, or the first of
 * its subtasks whose agent asked.
 */
export function askingTask(world: World, task: Task): Task | null {
  if (awaitsAnswer(task)) return task;
  return world.tasks.find((x) => x.parentId === task.id && awaitsAnswer(x)) ?? null;
}

/**
 * An agent's question to the owner and the way to answer it (milestone 15): one click on an
 * offered answer, or the owner's own words. The agent waits until then.
 */
export function QuestionBox({
  task,
  world,
  compact = false,
  hideText = false,
  onAnswered,
}: {
  task: Task;
  world: World;
  compact?: boolean;
  /** The question is already in words nearby (the queue's reason line). */
  hideText?: boolean;
  onAnswered?: () => void;
}) {
  const { t } = useTranslation();
  const send = useGame((s) => s.send);
  const [text, setText] = useState('');
  const asking = askingTask(world, task);
  const question = asking?.question;
  if (!asking || !question) return null;
  const agent = world.agents.find((a) => a.id === question.agentId);
  const answer = (value: string) => {
    const body = value.trim();
    if (!body) return;
    send({ type: 'answer_question', taskId: asking.id, answer: body });
    setText('');
    onAnswered?.();
  };
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    answer(text);
  };
  return (
    <section className={`section question ${compact ? 'question--compact' : ''}`} data-testid="question">
      {!compact && (
        <h4 className="section__title">
          <Icon name="question" /> {t('question.title')}
        </h4>
      )}
      {agent && <div className="question__by muted">{t('question.by', { agent: agent.name })}</div>}
      {!hideText && (
        <p className="question__text" data-testid="question-text">
          {question.text}
        </p>
      )}
      {question.options.length > 0 && (
        <div className="question__options">
          {question.options.map((option, i) => (
            <button
              key={i}
              type="button"
              className="btn btn--small btn--wrap"
              onClick={() => answer(option)}
              data-testid="question-option"
            >
              {option}
            </button>
          ))}
        </div>
      )}
      <form className="question__form" onSubmit={submit}>
        <input
          className="input"
          value={text}
          maxLength={MAX_ANSWER_TEXT}
          placeholder={question.options.length > 0 ? t('question.other') : t('question.placeholder')}
          onChange={(e) => setText(e.target.value)}
          aria-label={t('question.answer')}
          data-testid="question-answer"
        />
        <button
          type="submit"
          className="btn btn--small btn--primary"
          disabled={!text.trim()}
          data-testid="question-send"
        >
          {t('question.send')}
        </button>
      </form>
    </section>
  );
}
