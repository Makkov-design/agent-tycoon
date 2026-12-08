import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RELEASE_NOTES, groupByRelease, isMajorRelease, releaseLine } from '../releaseNotes';
import type { NoteKind, ReleaseNote } from '../releaseNotes';
import { useUi } from '../state/ui';
import { APP_VERSION, compareVersions } from '../state/whatsNew';
import { Icon } from './Icon';
import type { IconName } from './Icon';
import { Modal, ModalTitle } from './Modal';
import { Dialog, usePaneTop } from './kit/Dialog';
import { Tabs, tabPanel } from './kit/Tabs';
import { useMedia } from './kit/useMedia';

const KIND_ICON: Record<NoteKind, IconName> = { new: 'whatsNew', improved: 'improved', fixed: 'bug' };

/** The notes' language: the interface's, Russian unless it is English. */
function useLang(): 'ru' | 'en' {
  const { i18n } = useTranslation();
  return i18n.language === 'en' ? 'en' : 'ru';
}

/** A release day as the interface's language writes it: «11 октября 2026 г.», «11 October 2026». */
function day(date: string, lang: 'ru' | 'en'): string {
  const parsed = new Date(`${date}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return date;
  return new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(parsed);
}

/** One version's lines, each with the icon of its kind: new, improved or fixed. */
function NoteList({ note }: { note: ReleaseNote }) {
  const { t } = useTranslation();
  const lang = useLang();
  return (
    <ul className="notes__list">
      {note.items.map((item, i) => (
        <li key={i} className={`notes__item notes__item--${item.kind}`}>
          <span className="notes__kind" title={t(`notes.kind.${item.kind}`)}>
            <Icon name={KIND_ICON[item.kind]} />
          </span>
          <span className="notes__text">
            <span className="notes__label">{t(`notes.kind.${item.kind}`)}</span>
            {item.text[lang]}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * «What's new», once after an update: a narrow banner with the new version in big digits and
 * whether it is a major release or an update, then what it brings. Versions skipped since the last one seen follow under it. Closing it marks this
 * version seen; «All versions» opens the history.
 */
export function WhatsNewModal({ notes }: { notes: ReleaseNote[] }) {
  const { t } = useTranslation();
  const lang = useLang();
  const dismiss = useUi((s) => s.dismissWhatsNew);
  const [latest, ...older] = notes;
  if (!latest) return null;
  // A major release shows its line in big digits (0.4), an update its full number (0.3.11).
  const major = isMajorRelease(latest.version);
  return (
    <Modal onClose={() => dismiss()} cardClassName="modal__card--notes">
      <header className="notes__banner" data-testid="whats-new">
        <div className="notes__head">
          <span className="notes__eyebrow">
            <Icon name="whatsNew" /> {t('notes.whatsNew')} · {t(major ? 'notes.release' : 'notes.update')}
          </span>
          <ModalTitle className="notes__title">{latest.title[lang]}</ModalTitle>
          <span className="notes__date">{day(latest.date, lang)}</span>
        </div>
        <span className="notes__version" aria-label={t('notes.version', { version: latest.version })}>
          {major ? releaseLine(latest.version) : latest.version}
        </span>
      </header>
      <div className="notes__body">
        <NoteList note={latest} />
        {older.map((note) => (
          <section key={note.version} className="notes__older">
            <h4>{t('notes.also', { version: note.version })}</h4>
            <NoteList note={note} />
          </section>
        ))}
      </div>
      <div className="modal__actions modal__actions--spread notes__actions">
        <button
          type="button"
          className="btn btn--ghost"
          onClick={() => dismiss(true)}
          data-testid="whats-new-history"
        >
          <Icon name="history" /> {t('notes.allHistory')}
        </button>
        <button type="button" className="btn btn--primary" onClick={() => dismiss()} autoFocus>
          {t('notes.ok')}
        </button>
      </div>
    </Modal>
  );
}

/**
 * «Version history»: every release up to this build, newest first, in a split dialog of a fixed
 * height (decision 36): the versions down the side, what the chosen one brought beside them. It
 * stays the same size however many versions there are and whichever is open; the list scrolls.
 *
 * The list is grouped by release (decision 39): each major release (0.3 «Boss») heads its line,
 * its updates (0.3.1, 0.3.2…) under it. A release's page lists its updates too.
 */
export function HistoryModal() {
  const notes = RELEASE_NOTES.filter((n) => compareVersions(n.version, APP_VERSION) <= 0);
  const groups = groupByRelease(notes);
  const { t } = useTranslation();
  const lang = useLang();
  const close = () => useUi.getState().setHistoryOpen(false);
  const narrow = useMedia('(max-width: 640px)');
  // This build's version is open first (or the newest, for a build between releases).
  const [current, setCurrent] = useState(() =>
    notes.some((n) => n.version === APP_VERSION) ? APP_VERSION : (notes[0]?.version ?? ''),
  );
  const pane = usePaneTop(current);
  const mine = (version: string) =>
    version === APP_VERSION ? <span className="tag history__mine">{t('notes.installed')}</span> : undefined;
  // An update picked from its release's page: its tab takes the focus, as a click on it would.
  const open = (version: string) => {
    setCurrent(version);
    document.getElementById(`history-tab-${version}`)?.focus();
  };
  const tabs = groups.flatMap((group) => [
    ...(group.release
      ? [
          {
            id: group.release.version,
            label: group.line,
            hint: group.release.title[lang],
            mark: mine(group.release.version),
            className: 'tab--release',
            testId: `history-${group.release.version}`,
          },
        ]
      : []),
    ...group.updates.map((note) => ({
      id: note.version,
      label: note.version,
      hint: note.title[lang],
      mark: mine(note.version),
      className: 'tab--update',
      testId: `history-${note.version}`,
    })),
  ]);
  return (
    <Dialog
      title={
        <>
          <Icon name="history" /> {t('notes.history')}
        </>
      }
      subtitle={t('notes.historyHint', { version: APP_VERSION })}
      size="l"
      height="fixed"
      split
      onClose={close}
      className="history-dialog"
      testId="history"
      footer={
        <button type="button" className="btn btn--primary" onClick={close} autoFocus>
          {t('notes.close')}
        </button>
      }
    >
      <Tabs
        id="history"
        orientation={narrow ? 'horizontal' : 'vertical'}
        label={t('notes.versions')}
        current={current}
        onChange={setCurrent}
        className="dialog__side"
        tabs={tabs}
      />
      <div className="dialog__pane" ref={pane}>
        {groups.flatMap((group) =>
          [group.release, ...group.updates].map((note) => {
            if (!note) return null;
            const major = note === group.release;
            const kind = major
              ? t('notes.release')
              : group.release
                ? t('notes.updateOf', { line: group.line, name: group.release.title[lang] })
                : t('notes.update');
            return (
              <section
                key={note.version}
                {...tabPanel('history', note.version, current)}
                className={`history-note${major ? ' history-note--release' : ''}`}
              >
                <header className="history-note__head">
                  <span className="history-note__version">{major ? group.line : note.version}</span>
                  <div className="history-note__heading">
                    <span className="history-note__kind">{kind}</span>
                    <h4 className="history-note__title">{note.title[lang]}</h4>
                    <span className="history-note__date">{day(note.date, lang)}</span>
                  </div>
                </header>
                <NoteList note={note} />
                {major && group.updates.length > 0 && (
                  <section className="history-updates">
                    <h5 className="history-updates__title">{t('notes.updates', { line: group.line })}</h5>
                    <ul className="history-updates__list">
                      {group.updates.map((update) => (
                        <li key={update.version}>
                          <button
                            type="button"
                            className="history-updates__item"
                            onClick={() => open(update.version)}
                            data-testid={`history-open-${update.version}`}
                          >
                            <span className="history-updates__version">{update.version}</span>
                            <span className="history-updates__name">{update.title[lang]}</span>
                            <span className="history-updates__date">{day(update.date, lang)}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </section>
            );
          }),
        )}
      </div>
    </Dialog>
  );
}

/** The rail's button at the bottom: the installed version, opening the history of versions. */
export function NotesButton() {
  const { t } = useTranslation();
  const setHistoryOpen = useUi((s) => s.setHistoryOpen);
  return (
    <button
      type="button"
      className="rail__btn rail__notes"
      onClick={() => setHistoryOpen(true)}
      title={t('notes.open')}
      aria-label={t('notes.open')}
      data-testid="open-history"
    >
      <Icon name="whatsNew" />
      <span className="rail__version">{APP_VERSION}</span>
    </button>
  );
}
