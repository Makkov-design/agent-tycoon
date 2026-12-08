import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { BALANCE } from '@agent-tycoon/shared';
import type { Agent } from '@agent-tycoon/shared';
import { useGame } from '../state/store';
import { Icon } from './Icon';

/** A rough token count for text sent to the model: about four characters a token. */
export function roughTokens(chars: number): number {
  return Math.ceil(chars / 4);
}

/** What an agent's notes and knowledge add to every run, in characters. */
export function promptChars(agent: Agent): number {
  return agent.knowledge.reduce(
    (sum, note) => sum + note.title.length + note.text.length,
    agent.profile.notes.length,
  );
}

/**
 * The agent's knowledge (decision 16: train = knowledge): notes it reads before every real run.
 * Teach one with `train`, remove one with `forget`; the count and a rough token cost show how
 * much every task carries.
 */
export function KnowledgeList({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const send = useGame((s) => s.send);
  const notice = useGame((s) => s.notice);
  const real = useGame((s) => s.world?.settings.mode === 'real');
  const [draft, setDraft] = useState<{ title: string; text: string } | null>(null);
  const notes = agent.knowledge;
  // The notes there were when `train` went out: the form closes once a new one appears, and a
  // refusal (a notice) keeps what was typed.
  const pending = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (pending.current && notes.some((note) => !pending.current!.has(note.id))) {
      pending.current = null;
      setDraft(null);
    }
  }, [notes]);
  useEffect(() => {
    if (notice) pending.current = null;
  }, [notice]);
  const full = notes.length >= BALANCE.maxKnowledgeNotes;
  const ready = !!draft && draft.title.trim().length > 0 && draft.text.trim().length > 0;

  const teach = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!draft || !ready || full) return;
    pending.current = new Set(notes.map((note) => note.id));
    send({ type: 'train', agentId: agent.id, title: draft.title.trim(), text: draft.text.trim() });
  };

  const forget = (noteId: string, title: string) => {
    if (window.confirm(t('knowledge.forgetConfirm', { title })))
      send({ type: 'forget', agentId: agent.id, noteId });
  };

  return (
    <section className="knowledge" data-testid="knowledge">
      <div className="knowledge__head">
        <span className="knowledge__title">
          <Icon name="knowledge" /> {t('knowledge.title')}{' '}
          <span className="muted">
            {notes.length}/{BALANCE.maxKnowledgeNotes}
          </span>
        </span>
        <span className="muted knowledge__cost" title={t('knowledge.costHint')} data-testid="knowledge-cost">
          {t('knowledge.cost', { tokens: roughTokens(promptChars(agent)) })}
        </span>
      </div>
      {notes.length === 0 && !draft && <p className="muted knowledge__empty">{t('knowledge.empty')}</p>}
      {notes.length > 0 && (
        <ul className="knowledge__list">
          {notes.map((note) => (
            <li key={note.id} className="knowledge__note" data-note={note.id}>
              <div className="knowledge__note-title">{note.title}</div>
              <div className="knowledge__note-text" title={note.text}>
                {note.text}
              </div>
              <button
                type="button"
                className="btn btn--icon btn--small btn--ghost"
                title={t('knowledge.forget')}
                aria-label={t('knowledge.forget')}
                onClick={() => forget(note.id, note.title)}
                data-testid="knowledge-forget"
              >
                <Icon name="close" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!real && <p className="muted agent-pop__hint">{t('knowledge.simHint')}</p>}
      {draft ? (
        <form className="knowledge__form" onSubmit={teach} data-testid="knowledge-form">
          <label className="field">
            <span>{t('knowledge.noteTitle')}</span>
            <input
              className="input"
              value={draft.title}
              maxLength={BALANCE.maxKnowledgeTitle}
              placeholder={t('knowledge.titlePlaceholder')}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              data-testid="knowledge-title"
            />
          </label>
          <label className="field">
            <span>{t('knowledge.noteText')}</span>
            <textarea
              className="input"
              rows={4}
              value={draft.text}
              maxLength={BALANCE.maxKnowledgeText}
              placeholder={t('knowledge.textPlaceholder')}
              onChange={(e) => setDraft({ ...draft, text: e.target.value })}
              data-testid="knowledge-text"
            />
            <small>
              {t('knowledge.textHint', { count: draft.text.length, max: BALANCE.maxKnowledgeText })}
            </small>
          </label>
          <div className="agent-pop__actions">
            <button
              type="submit"
              className="btn btn--small btn--primary"
              disabled={!ready || full}
              data-testid="knowledge-save"
            >
              {t('knowledge.teach')}
            </button>
            <button type="button" className="btn btn--small btn--ghost" onClick={() => setDraft(null)}>
              {t('profile.cancel')}
            </button>
          </div>
        </form>
      ) : (
        <button
          type="button"
          className="btn btn--small"
          disabled={full}
          title={full ? t('knowledge.fullHint', { max: BALANCE.maxKnowledgeNotes }) : undefined}
          onClick={() => setDraft({ title: '', text: '' })}
          data-testid="knowledge-add"
        >
          <Icon name="plus" /> {t('knowledge.add')}
        </button>
      )}
    </section>
  );
}
