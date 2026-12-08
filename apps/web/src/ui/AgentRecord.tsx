import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { agentStatus } from '@agent-tycoon/shared';
import type { Agent, StatusLine, World } from '@agent-tycoon/shared';
import { i18n } from '../i18n';

/** The wall clock, re-read every half minute: waiting times move on while the world stands still. */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

/** «6 min», «3 h», «2 d»: a short length of time from minutes. */
export function shortDuration(minutes: number): string {
  if (minutes < 60) return i18n.t('duration.minutes', { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return i18n.t('duration.hours', { count: hours });
  return i18n.t('duration.days', { count: Math.floor(hours / 24) });
}

/** A status line in words; a line with a known start says how long (`status.*For`). */
export function statusText(line: StatusLine): string {
  const minutes = line.params?.minutes;
  if (typeof minutes !== 'number') return i18n.t(line.key, line.params);
  return i18n.t(`${line.key}For`, { ...line.params, time: shortDuration(minutes) });
}

/** What holds an agent's work up, the worst first (decision 22); nothing when nothing does. */
export function AgentStatusLines({ agent, world }: { agent: Agent; world: World }) {
  const now = useNow();
  const lines = agentStatus(world, agent, now);
  if (lines.length === 0) return null;
  return (
    <ul className="status-lines" data-testid="agent-status">
      {lines.map((line, i) => (
        <li key={`${line.key}:${i}`} className={`status-line status-line--${line.tone}`}>
          {statusText(line)}
        </li>
      ))}
    </ul>
  );
}

/** An agent's track record on real work, in place of level, XP, mood and skills (decision 22). */
export function AgentRecordList({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const { record } = agent;
  const checks = record.checksGreen + record.checksRed;
  return (
    <section className="record" data-testid="agent-record">
      <h4 className="record__title">{t('agent.record')}</h4>
      <dl className="kv">
        <dt>{t('agent.accepted')}</dt>
        <dd className="num">
          {t('agent.acceptedValue', { count: record.accepted, first: record.firstTime })}
        </dd>
        <dt>{t('agent.reworks')}</dt>
        <dd className="num">{record.reworks}</dd>
        <dt>{t('agent.failures')}</dt>
        <dd className="num">{record.failures}</dd>
        {record.reviews > 0 && (
          <>
            <dt>{t('agent.reviews')}</dt>
            <dd className="num">{record.reviews}</dd>
          </>
        )}
        {checks > 0 && (
          <>
            <dt>{t('agent.checks')}</dt>
            <dd className="num">
              {t('agent.checksValue', { green: record.checksGreen, red: record.checksRed })}
            </dd>
          </>
        )}
        <dt>{t('agent.cost')}</dt>
        <dd className="num">${agent.usage.costUsd.toFixed(2)}</dd>
      </dl>
      {record.reworkNotes.length > 0 && (
        <>
          <div className="record__notes-title">{t('agent.reworkNotes')}</div>
          <ul className="record__notes" data-testid="agent-rework-notes">
            {record.reworkNotes.map((note, i) => (
              <li key={i}>{note}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
