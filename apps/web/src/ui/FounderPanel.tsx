import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MAX_FOUNDER_TEXT,
  attentionItems,
  founderFocus,
  waitingPlans,
  waitingReviews,
} from '@agent-tycoon/shared';
import type { AttentionItem, FounderMessage, World } from '@agent-tycoon/shared';
import { i18n, tFounderLine } from '../i18n';
import { useGame } from '../state/store';
import { useUi } from '../state/ui';
import { useLayer } from './Modal';
import { Icon } from './Icon';
import { Mannequin } from './Mannequin';

/** The founder's name: the owner's choice, or the default one in the owner's language. */
export function founderName(world: World): string {
  return world.founder.name ?? i18n.t('founder.default_name');
}

/** A line of the conversation as text: the words said, or a template in the owner's language and the founder's manner. */
export function messageText(world: World, message: FounderMessage): string {
  if (message.text !== null) return message.text;
  return message.line ? tFounderLine(message.line, world.founder.persona) : '';
}

/** The founder's lines the owner has not seen yet (`seen` is the newest id they saw). */
export function unreadCount(world: World, seen: number | null): number {
  if (seen === null) return 0;
  return world.founder.conversation.messages.filter((m) => m.from === 'founder' && m.id > seen).length;
}

function lastId(world: World): number {
  return world.founder.conversation.messages.at(-1)?.id ?? 0;
}

/** Says something to the founder and opens the conversation, where the answer appears. */
export function askFounder(text: string): void {
  const said = text.trim().slice(0, MAX_FOUNDER_TEXT);
  if (!said) return;
  useGame.getState().send({ type: 'founder_say', text: said });
  useUi.getState().setFounderOpen(true);
}

/**
 * The top bar's button to the conversation with the founder (milestone 26): its name, and a
 * badge with the lines it said since the owner last looked (announcements included).
 */
export function FounderButton({ world }: { world: World }) {
  const { t } = useTranslation();
  const open = useUi((s) => s.founderOpen);
  const setOpen = useUi((s) => s.setFounderOpen);
  const seen = useUi((s) => s.founderSeen);
  const setSeen = useUi((s) => s.setFounderSeen);
  const newest = lastId(world);
  // What was said before this window opened is not news: the badge counts from here on.
  useEffect(() => {
    if (seen === null || open) setSeen(newest);
  }, [seen, open, newest, setSeen]);
  const unread = open ? 0 : unreadCount(world, seen);
  const name = founderName(world);
  return (
    <button
      type="button"
      className={`btn btn--ghost topbar__founder ${open ? 'is-on' : ''}`}
      onClick={() => setOpen(!open)}
      title={t('chat.hint', { name })}
      aria-expanded={open}
      data-testid="founder-button"
    >
      <span className="topbar__portrait" aria-hidden="true">
        <Mannequin outfit={world.founder.look} frame="head" scale={1} testId="topbar-portrait" />
      </span>{' '}
      <span className="topbar__founder-name">{name}</span>
      {unread > 0 && (
        <span className="badge" data-testid="founder-unread">
          {unread}
        </span>
      )}
    </button>
  );
}

function clock(at: number): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** The needs-you item a founder's line is about, while it still waits: `<kind>:<task id>`, or `pause`. */
function itemOf(message: FounderMessage): string | null {
  if (message.via !== 'announce' || !message.line) return null;
  const kind = message.line.params?.kind;
  if (typeof kind !== 'string') return null;
  return kind === 'pause' ? 'pause' : message.taskId ? `${kind}:${message.taskId}` : null;
}

/**
 * The buttons under the founder's line about something that waits for the owner: the decision
 * itself, where it is one the owner may take at once (approve the plan, accept the work, answer
 * with one of the agent's options, retry, dismiss a pull request), and the task for the rest.
 * The founder never takes them by itself (decision 38): these are the owner's own buttons.
 */
function ActionCard({ world, item }: { world: World; item: AttentionItem }) {
  const { t } = useTranslation();
  const send = useGame((s) => s.send);
  const openTask = useUi((s) => s.openTask);
  const setOpen = useUi((s) => s.setFounderOpen);
  const task = world.tasks.find((task) => task.id === item.taskId);
  const taskId = item.taskId;
  const open = () => {
    if (!taskId) return;
    openTask(taskId);
    setOpen(false);
  };
  const act = (label: string, run: () => void, primary = false, testId?: string, wrap = false) => (
    <button
      key={label}
      type="button"
      className={`btn btn--small ${primary ? 'btn--primary' : 'btn--ghost'}${wrap ? ' btn--wrap' : ''}`}
      onClick={run}
      data-testid={testId}
    >
      {label}
    </button>
  );
  const openButton = taskId ? act(t('chat.card.open'), open, false, 'founder-card-open') : null;
  switch (item.kind) {
    case 'plan':
      return (
        <div className="founder-card" data-testid="founder-card" data-kind="plan">
          {taskId &&
            act(
              t('chat.card.approve'),
              () => send({ type: 'approve_plan', taskId }),
              true,
              'founder-card-approve',
            )}
          {openButton}
        </div>
      );
    case 'review':
      return (
        <div className="founder-card" data-testid="founder-card" data-kind="review">
          {taskId &&
            act(
              t('chat.card.accept'),
              () => send({ type: 'accept_work', taskId }),
              true,
              'founder-card-accept',
            )}
          {openButton}
        </div>
      );
    case 'question': {
      const asking = [task, ...world.tasks.filter((c) => c.parentId === taskId)].find(
        (c) => c?.question && c.question.answer === null,
      );
      const options = asking?.question?.options ?? [];
      return (
        <div className="founder-card" data-testid="founder-card" data-kind="question">
          {taskId &&
            options.map((option) =>
              act(
                option,
                () => send({ type: 'answer_question', taskId, answer: option }),
                false,
                'founder-card-answer',
                // The agent's words: as long as it made them.
                true,
              ),
            )}
          {taskId && act(t('chat.card.answer'), open, options.length === 0, 'founder-card-open')}
        </div>
      );
    }
    case 'dispute':
      return (
        <div className="founder-card" data-testid="founder-card" data-kind="dispute">
          {taskId &&
            act(
              t('chat.card.acceptAsIs'),
              () => send({ type: 'settle_dispute', taskId, decision: 'accept' }),
              true,
              'founder-card-accept-as-is',
            )}
          {taskId &&
            act(
              t('chat.card.anotherRound'),
              () => send({ type: 'settle_dispute', taskId, decision: 'rework' }),
              false,
              'founder-card-another-round',
            )}
          {openButton}
        </div>
      );
    case 'blocked':
      return (
        <div className="founder-card" data-testid="founder-card" data-kind="blocked">
          {taskId &&
            act(t('chat.card.retry'), () => send({ type: 'retry_task', taskId }), true, 'founder-card-retry')}
          {openButton}
        </div>
      );
    case 'pr':
      return (
        <div className="founder-card" data-testid="founder-card" data-kind="pr">
          {task?.prUrl && (
            <a
              className="btn btn--small btn--primary"
              href={task.prUrl}
              target="_blank"
              rel="noreferrer"
              data-testid="founder-card-pr"
            >
              <Icon name="external" /> {t('chat.card.openPr')}
            </a>
          )}
          {taskId &&
            act(
              t('chat.card.seen'),
              () => send({ type: 'dismiss_attention', taskId }),
              false,
              'founder-card-seen',
            )}
        </div>
      );
    case 'pause':
      return (
        <div className="founder-card" data-testid="founder-card" data-kind="pause">
          {act(t('chat.card.wake'), () => send({ type: 'wake_agents' }), true, 'founder-card-wake')}
        </div>
      );
    default:
      return null;
  }
}

/**
 * The conversation with the founder (milestone 26): who it is («this is you in the office») and
 * what it is doing now; what the owner said and how the founder answered (a quick command,
 * Claude, or a line of its own: an announcement, a reminder, a report), with the buttons for a
 * decision that waits; quick questions over the box to say more; its name and what it has cost.
 */
export function FounderPanel({ world }: { world: World }) {
  const { t } = useTranslation();
  const send = useGame((s) => s.send);
  const setOpen = useUi((s) => s.setFounderOpen);
  const setPersonaOpen = useUi((s) => s.setPersonaOpen);
  const setWardrobeOpen = useUi((s) => s.setWardrobeOpen);
  const setNewTaskOpen = useUi((s) => s.setNewTaskOpen);
  const openTask = useUi((s) => s.openTask);
  const [text, setText] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const layer = useLayer();
  const { messages, busy } = world.founder.conversation;
  const name = founderName(world);
  const real = world.settings.mode === 'real';
  const newest = lastId(world);
  const focus = founderFocus(world);
  const items = attentionItems(world);
  // The buttons go under the newest line about each item that still waits, and nowhere else.
  const cards = useMemo(() => {
    const latest = new Map<string, number>();
    for (const m of messages) {
      const id = itemOf(m);
      if (id && items.some((i) => i.id === id)) latest.set(id, m.id);
    }
    return latest;
  }, [messages, items]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [newest, busy]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !layer.isTop()) return;
      e.stopPropagation();
      setOpen(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [layer, setOpen]);

  const say = (said: string) => {
    const clean = said.trim();
    if (!clean) return;
    send({ type: 'founder_say', text: clean });
    setText('');
  };

  const stateLine =
    focus.kind === 'talking'
      ? t('chat.thinking', { name })
      : focus.kind === 'waiting'
        ? t('chat.state.waiting', {
            task: world.tasks.find((task) => task.id === focus.item.taskId)?.title ?? '',
            agent: world.agents.find((a) => a.id === focus.item.agentId)?.name ?? '',
            kind: focus.item.kind,
          })
        : t('chat.state.desk');

  // The questions the owner asks most, one tap each; they are quick commands, free and instant.
  const chips: { id: string; label: string; run: () => void }[] = [
    { id: 'waiting', label: t('chat.chip.waiting'), run: () => say(t('chat.chip.waiting')) },
    { id: 'status', label: t('chat.chip.status'), run: () => say(t('chat.chip.status')) },
    ...(waitingPlans(world).length === 1
      ? [{ id: 'approve', label: t('chat.chip.approve'), run: () => say(t('chat.chip.approve')) }]
      : []),
    ...(waitingReviews(world).length === 1
      ? [{ id: 'accept', label: t('chat.chip.accept'), run: () => say(t('chat.chip.accept')) }]
      : []),
    {
      id: 'newTask',
      label: t('chat.chip.newTask'),
      run: () => {
        setOpen(false);
        setNewTaskOpen(true);
      },
    },
    { id: 'help', label: t('chat.chip.help'), run: () => say(t('chat.chip.help')) },
  ];

  return (
    <aside
      className="founder"
      role="dialog"
      aria-label={t('chat.title', { name })}
      data-testid="founder-panel"
    >
      <header className="founder__head">
        <span className="founder__avatar" aria-hidden="true">
          <Mannequin outfit={world.founder.look} frame="head" scale={1} testId="founder-portrait" />
        </span>
        <div className="founder__who">
          <b className="founder__name">{name}</b>
          <span className="founder__you muted">{t('chat.you')}</span>
          <span
            className={`founder__state muted ${focus.kind === 'talking' ? 'is-busy' : ''}`}
            data-testid="founder-state"
          >
            {stateLine}
          </span>
        </div>
        <span className="dock__spacer" />
        <button
          type="button"
          className="btn btn--icon btn--small btn--ghost"
          onClick={() => setWardrobeOpen(true)}
          title={t('wardrobe.title')}
          aria-label={t('wardrobe.title')}
          data-testid="founder-wardrobe"
        >
          <Icon name="wardrobe" />
        </button>
        <button
          type="button"
          className="btn btn--icon btn--small btn--ghost"
          onClick={() => setPersonaOpen(true)}
          title={t('persona.title')}
          aria-label={t('persona.title')}
          data-testid="founder-persona"
        >
          <Icon name="persona" />
        </button>
        <button
          type="button"
          className="btn btn--icon btn--small btn--ghost"
          onClick={() => setOpen(false)}
          aria-label={t('tasks.close')}
          title={t('tasks.close')}
        >
          <Icon name="close" />
        </button>
      </header>
      <div className="founder__list" ref={listRef} data-testid="founder-messages">
        {messages.length === 0 && (
          <p className="hint hint--small">{t(real ? 'chat.empty' : 'chat.emptyDemo', { name })}</p>
        )}
        {messages.map((m) => {
          const itemId = itemOf(m);
          const item = itemId && cards.get(itemId) === m.id ? items.find((i) => i.id === itemId) : undefined;
          // The one line the migration to version 20 adds: the founder offers to dress up (milestone 27).
          const dress = m.line?.key === 'founder.dress_up';
          return (
            <div
              key={m.id}
              className={`founder-msg founder-msg--${m.from} ${m.via ? `founder-msg--${m.via}` : ''}`}
              data-testid="founder-message"
              data-from={m.from}
            >
              <div className="founder-msg__text">
                {m.via === 'announce' && (
                  <>
                    <Icon name="bell" />{' '}
                  </>
                )}
                {messageText(world, m)}
              </div>
              {item && <ActionCard world={world} item={item} />}
              {dress && (
                <div className="founder-card" data-testid="founder-card" data-kind="dress">
                  <button
                    type="button"
                    className="btn btn--small btn--primary"
                    onClick={() => setWardrobeOpen(true)}
                    data-testid="founder-card-dress"
                  >
                    <Icon name="wardrobe" /> {t('chat.card.dress')}
                  </button>
                </div>
              )}
              <div className="founder-msg__meta muted">
                {m.at > 0 && <span className="num">{clock(m.at)}</span>}
                {m.via === 'model' && <span className="founder-msg__via">{t('chat.viaModel')}</span>}
                {m.taskId && !item && world.tasks.some((task) => task.id === m.taskId) && (
                  <button
                    type="button"
                    className="link"
                    onClick={() => openTask(m.taskId)}
                    data-testid="founder-open-task"
                  >
                    {t('chat.openTask')}
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {busy && (
          <p className="founder__busy muted" data-testid="founder-busy">
            {t('chat.thinking', { name })}
          </p>
        )}
      </div>
      <div className="founder__chips" data-testid="founder-chips">
        {chips.map((chip) => (
          <button
            key={chip.id}
            type="button"
            className="chip"
            onClick={chip.run}
            data-testid={`founder-chip-${chip.id}`}
          >
            {chip.label}
          </button>
        ))}
      </div>
      <form
        className="founder__form"
        onSubmit={(e) => {
          e.preventDefault();
          say(text);
        }}
        data-testid="founder-form"
      >
        <textarea
          ref={inputRef}
          className="input"
          rows={2}
          value={text}
          maxLength={MAX_FOUNDER_TEXT}
          placeholder={t('chat.placeholder', { name })}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              say(text);
            }
          }}
          aria-label={t('chat.placeholder', { name })}
          data-testid="founder-input"
        />
        <button type="submit" className="btn btn--small btn--primary" disabled={!text.trim()}>
          {t('chat.send')}
        </button>
      </form>
      {real && (
        <p className="hint hint--small founder__cost" data-testid="founder-cost">
          {t('chat.cost', { name, cost: world.stats.founder.costUsd.toFixed(2) })}
        </p>
      )}
    </aside>
  );
}
