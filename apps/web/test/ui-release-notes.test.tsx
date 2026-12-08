import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import rootPackage from '../../../package.json';
import { App } from '../src/App';
import { i18n } from '../src/i18n';
import { RELEASE_NOTES, groupByRelease, isMajorRelease, releaseLine } from '../src/releaseNotes';
import type { ReleaseNote } from '../src/releaseNotes';
import { WORLD_KEY } from '../src/state/backend';
import { useGame } from '../src/state/store';
import { UI_KEY, useUi } from '../src/state/ui';
import { APP_VERSION, OPEN_HISTORY_EVENT, compareVersions, pendingNotes } from '../src/state/whatsNew';
import { WhatsNewModal } from '../src/ui/ReleaseNotes';

vi.mock('../src/ui/OfficeCanvas', () => ({ OfficeCanvas: () => null, getScene: () => null }));

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const $$ = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector));

function click(selector: string): void {
  const el = $(selector);
  if (!el) throw new Error(`no ${selector}`);
  act(() => {
    fireEvent.click(el);
  });
}

const saved = () => JSON.parse(localStorage.getItem(UI_KEY) ?? '{}') as Record<string, unknown>;

/** The version of the game as the release sets it. */
const PACKAGE_VERSION = rootPackage.version;

const note = (version: string): ReleaseNote => ({
  version,
  date: '2026-10-11',
  title: { ru: `Версия ${version}`, en: `Version ${version}` },
  items: [{ kind: 'new', text: { ru: 'Новое', en: 'New' } }],
});
const NOTES = ['0.4.0', '0.3.7', '0.3.6', '0.3.5'].map(note);

/** The notes this build shows: an entry written ahead for the next release stays hidden. */
const SHOWN = RELEASE_NOTES.filter((n) => compareVersions(n.version, APP_VERSION) <= 0);
const MINE = SHOWN[0]!;
/** The same, by release: each major release with its updates (decision 39). */
const GROUPS = groupByRelease(SHOWN);
/** A release that has had updates (0.3 had many). */
const LINE = GROUPS.find((g) => g.release && g.updates.length > 0)!;

beforeEach(async () => {
  await i18n.changeLanguage('ru');
  localStorage.removeItem(WORLD_KEY);
  localStorage.removeItem(UI_KEY);
  vi.stubEnv('VITE_BACKEND', 'local');
  useGame.setState({ onboarding: false, panel: null, celebrate: null, tour: null, selectedAgentId: null });
  useUi.setState({ paletteOpen: false, guide: null, whatsNew: null, historyOpen: false });
});

afterEach(() => {
  cleanup();
  useGame.getState().disconnect();
  localStorage.removeItem(WORLD_KEY);
  localStorage.removeItem(UI_KEY);
  vi.unstubAllEnvs();
});

describe('release notes', () => {
  it('have an entry for this version, newest first, in both languages', () => {
    expect(APP_VERSION).toBe(PACKAGE_VERSION);
    // A release has its notes by the time it bumps the version.
    expect(MINE.version).toBe(PACKAGE_VERSION);
    const versions = RELEASE_NOTES.map((n) => n.version);
    expect(new Set(versions).size).toBe(versions.length);
    for (let i = 1; i < versions.length; i++)
      expect(compareVersions(versions[i - 1]!, versions[i]!)).toBeGreaterThan(0);
    for (const n of RELEASE_NOTES) {
      expect(n.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(Number.isNaN(new Date(`${n.date}T12:00:00`).getTime())).toBe(false);
      expect(n.items.length).toBeGreaterThan(0);
      for (const text of [n.title, ...n.items.map((item) => item.text)]) {
        expect(text.ru.trim()).not.toBe('');
        expect(text.en.trim()).not.toBe('');
        expect(text.ru).not.toBe(text.en);
        // The window draws the icons; arrows and emoji in the text would be a second set.
        for (const s of [text.ru, text.en])
          expect(s).not.toMatch(/[\u{1F000}-\u{1FFFF}\u{2190}-\u{21FF}\u{2300}-\u{23FF}\u{25A0}-\u{27BF}]/u);
      }
    }
  });

  it('compare versions by their numbers', () => {
    expect(compareVersions('0.3.10', '0.3.9')).toBeGreaterThan(0);
    expect(compareVersions('0.3.6', '0.3.6')).toBe(0);
    expect(compareVersions('0.2.1', '0.3.0')).toBeLessThan(0);
  });

  it('tell a major release from its updates and gather them by release', () => {
    expect(releaseLine('0.3.11')).toBe('0.3');
    expect(releaseLine('0.4.0')).toBe('0.4');
    expect(releaseLine('1.0.0')).toBe('1.0');
    expect(isMajorRelease('0.3.0')).toBe(true);
    expect(isMajorRelease('1.0.0')).toBe(true);
    expect(isMajorRelease('0.3.10')).toBe(false);
    const groups = groupByRelease([...NOTES, note('0.3.0'), note('0.2.1'), note('0.2.0')]);
    expect(
      groups.map((g) => ({
        line: g.line,
        release: g.release?.version,
        updates: g.updates.map((n) => n.version),
      })),
    ).toEqual([
      { line: '0.4', release: '0.4.0', updates: [] },
      { line: '0.3', release: '0.3.0', updates: ['0.3.7', '0.3.6', '0.3.5'] },
      { line: '0.2', release: '0.2.0', updates: ['0.2.1'] },
    ]);
    // Every line of the game's own history starts with its release.
    for (const group of groupByRelease(RELEASE_NOTES)) expect(group.release).toBeDefined();
  });

  it('say whether the new version is a major release or an update', () => {
    const { unmount } = render(<WhatsNewModal notes={[note('0.4.0'), note('0.3.7')]} />);
    expect($('[data-testid="whats-new"]')!.textContent).toContain('Что нового · Крупный релиз');
    expect($('.notes__version')!.textContent).toBe('0.4');
    unmount();
    render(<WhatsNewModal notes={[note('0.3.7')]} />);
    expect($('[data-testid="whats-new"]')!.textContent).toContain('Что нового · Обновление');
    expect($('.notes__version')!.textContent).toBe('0.3.7');
  });

  it('show once after an update, with every version since the one last seen', () => {
    // A first start: nothing to tell.
    expect(pendingNotes(null, false, '0.3.7', NOTES)).toBeNull();
    // Preferences from a version before this window: this version only.
    expect(pendingNotes(null, true, '0.3.7', NOTES)?.map((n) => n.version)).toEqual(['0.3.7']);
    // From 0.3.5 straight to 0.4.0: what 0.3.6 and 0.3.7 brought too.
    expect(pendingNotes('0.3.5', true, '0.4.0', NOTES)?.map((n) => n.version)).toEqual([
      '0.4.0',
      '0.3.7',
      '0.3.6',
    ]);
    // Notes written ahead for a later release wait for it.
    expect(pendingNotes('0.3.5', true, '0.3.6', NOTES)?.map((n) => n.version)).toEqual(['0.3.6']);
    // Seen already, or an older build started again.
    expect(pendingNotes('0.3.7', true, '0.3.7', NOTES)).toBeNull();
    expect(pendingNotes('0.4.0', true, '0.3.7', NOTES)).toBeNull();
    // A build between releases has no notes of its own.
    expect(pendingNotes('0.3.6', true, '0.3.8', NOTES)).toBeNull();
  });

  it('remember this version on a first start without showing anything', async () => {
    vi.resetModules();
    const { useUi: store } = await import('../src/state/ui');
    expect(store.getState().whatsNew).toBeNull();
    // Only the version is written: the docks of a narrow window still follow their default.
    expect(saved()).toEqual({ seenVersion: APP_VERSION });
  });

  it('come up after an update and are not shown again once closed', async () => {
    localStorage.setItem(UI_KEY, JSON.stringify({ theme: 'light', seenVersion: '0.0.1' }));
    vi.resetModules();
    const { useUi: store } = await import('../src/state/ui');
    expect(store.getState().whatsNew?.[0]?.version).toBe(APP_VERSION);
    expect(store.getState().whatsNew?.length).toBe(SHOWN.length);

    // The same store the app reads.
    useUi.setState({ whatsNew: store.getState().whatsNew });
    render(<App />);
    const banner = $('[data-testid="whats-new"]')!;
    expect(banner.textContent).toContain('Что нового');
    expect(banner.textContent).toContain(APP_VERSION);
    expect(banner.textContent).toContain(MINE.title.ru);
    expect($$('.notes__item').length).toBe(SHOWN.reduce((sum, n) => sum + n.items.length, 0));
    expect($('[role="dialog"]')!.textContent).toContain(`Ещё в версии ${SHOWN[1]!.version}`);

    click('.notes__actions .btn--primary');
    expect($('[data-testid="whats-new"]')).toBeNull();
    expect(saved()).toMatchObject({ theme: 'light', seenVersion: APP_VERSION });

    vi.resetModules();
    const again = await import('../src/state/ui');
    expect(again.useUi.getState().whatsNew).toBeNull();
  });

  it('wait for the start screen and the tour, and lead to the whole history', () => {
    useUi.setState({ whatsNew: [MINE] });
    useGame.setState({ tour: 0 });
    render(<App />);
    expect($('[data-testid="whats-new"]')).toBeNull();
    act(() => useGame.setState({ tour: null }));
    expect($('[data-testid="whats-new"]')).not.toBeNull();
    click('[data-testid="whats-new-history"]');
    expect($('[data-testid="whats-new"]')).toBeNull();
    expect($('[data-testid="history"]')).not.toBeNull();
    expect(saved().seenVersion).toBe(APP_VERSION);
  });
});

describe('version history', () => {
  it('opens from the rail: the versions down the side, this one chosen, one height whatever is open', () => {
    render(<App />);
    const button = $('[data-testid="open-history"]')!;
    expect(button.textContent).toContain(APP_VERSION);
    click('[data-testid="open-history"]');
    // A fixed height (decision 36): more versions or a longer one never make the dialog taller.
    expect($('[data-testid="history"]')!.className).toContain('dialog--fixed');
    // Each major release heads its line, its updates under it, newest first (decision 39).
    const tabs = $$('[data-testid="history"] [role="tab"]');
    const order = GROUPS.flatMap((g) => [...(g.release ? [g.release] : []), ...g.updates]);
    expect(tabs.map((tab) => tab.dataset.testid)).toEqual(order.map((n) => `history-${n.version}`));
    expect(order).toHaveLength(SHOWN.length);
    const release = $(`[data-testid="history-${LINE.release!.version}"]`)!;
    expect(release.className).toContain('tab--release');
    expect(release.querySelector('.tab__label')!.textContent).toBe(LINE.line);
    expect(release.textContent).toContain(LINE.release!.title.ru);
    expect($(`[data-testid="history-${LINE.updates[0]!.version}"]`)!.className).toContain('tab--update');

    // This version is chosen and marked.
    const mine = $(`[data-testid="history-${MINE.version}"]`)!;
    expect(mine.getAttribute('aria-selected')).toBe('true');
    expect(mine.textContent).toContain('у вас');
    expect(mine.textContent).toContain(MINE.title.ru);
    expect($$('[data-testid="history"] [role="tab"][aria-selected="true"]')).toHaveLength(1);

    // One version at a time: what the chosen one brought, and nothing else.
    const shown = () => $$('[data-testid="history"] [role="tabpanel"]:not([hidden])');
    expect(shown()).toHaveLength(1);
    expect(shown()[0]!.textContent).toContain(MINE.items[0]!.text.ru);

    // A release's page says it is one and lists its updates; an update names its release.
    const pane = $('[data-testid="history"] .dialog__pane')!;
    // A version picked after the notes were scrolled opens at its top, with its heading in sight.
    pane.scrollTop = 200;
    click(`[data-testid="history-${LINE.release!.version}"]`);
    expect(pane.scrollTop).toBe(0);
    expect(shown()).toHaveLength(1);
    expect(shown()[0]!.textContent).toContain('Крупный релиз');
    expect(shown()[0]!.querySelector('.history-note__version')!.textContent).toBe(LINE.line);
    expect(shown()[0]!.textContent).toContain(LINE.release!.items[0]!.text.ru);
    expect(shown()[0]!.textContent).not.toContain(MINE.items[0]!.text.ru);
    const listed = $$('[data-testid="history"] [role="tabpanel"]:not([hidden]) .history-updates__item');
    expect(listed.map((b) => b.dataset.testid)).toEqual(LINE.updates.map((n) => `history-open-${n.version}`));
    const update = LINE.updates.at(-1)!;
    click(`[data-testid="history-open-${update.version}"]`);
    const tab = $(`[data-testid="history-${update.version}"]`)!;
    expect(tab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tab);
    expect(shown()[0]!.textContent).toContain(`Обновление релиза ${LINE.line} «${LINE.release!.title.ru}»`);
    expect(shown()[0]!.textContent).toContain(update.items[0]!.text.ru);

    // The arrows go through the versions.
    act(() => {
      fireEvent.keyDown(tab, { key: 'Home' });
    });
    expect(tabs[0]!.getAttribute('aria-selected')).toBe('true');
    act(() => {
      fireEvent.keyDown(tabs[0]!, { key: 'ArrowDown' });
    });
    expect(tabs[1]!.getAttribute('aria-selected')).toBe('true');
    expect(shown()[0]!.textContent).toContain(order[1]!.items[0]!.text.ru);

    click('[data-testid="history"] .dialog__foot .btn--primary');
    expect($('[data-testid="history"]')).toBeNull();
  });

  it('opens from the settings and the desktop menu, in English too', async () => {
    await i18n.changeLanguage('en');
    render(<App />);
    act(() => useGame.getState().openPanel('settings'));
    expect($('[data-testid="settings-about"]')!.textContent).toContain(`Agent Tycoon ${APP_VERSION}`);
    click('[data-testid="settings-history"]');
    expect($('[data-testid="history"] h3')!.textContent).toContain('Version history');
    expect($('[data-testid="history"]')!.textContent).toContain(MINE.items[0]!.text.en);
    act(() => useUi.getState().setHistoryOpen(false));
    act(() => useGame.getState().openPanel(null));

    act(() => {
      window.dispatchEvent(new Event(OPEN_HISTORY_EVENT));
    });
    expect($('[data-testid="history"]')).not.toBeNull();
  });
});
