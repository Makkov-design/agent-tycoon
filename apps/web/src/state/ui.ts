import { create } from 'zustand';
import { applyCursor } from '../ui/cursors';
import { isOfficeTheme } from '../scene/themeIds';
import type { OfficeThemeId } from '../scene/themeIds';
import type { ReleaseNote } from '../releaseNotes';
import { APP_VERSION, pendingNotes } from './whatsNew';

export type Theme = 'dark' | 'light';
/**
 * The look of the interface: «Koala», after the Koala UI design system (the default), or
 * «classic», the game-like look of 0.1–0.3. The office scene is the same in both.
 */
export type UiStyle = 'koala' | 'classic';
export const UI_STYLES: readonly UiStyle[] = ['koala', 'classic'];
export type DockName = 'team' | 'tasks' | 'feed';
export type FeedFilter = 'all' | 'agents' | 'important';

/**
 * Sizes the owner dragged the panels to, in CSS pixels: the width of the team and tasks docks
 * and the height of the open feed. A missing size is the panel's own default from the stylesheet.
 */
export type PanelSizes = Partial<Record<DockName, number>>;

/**
 * How far each panel can be dragged, so the office always keeps room. On top of `max`, a dock
 * takes at most 35% of the window and the feed 75% of the office, but that cap never drops
 * below `floor` (the panel's widest default), so dragging a panel wider never makes it narrower.
 */
export const PANEL_LIMITS: Record<DockName, { min: number; max: number; floor: number }> = {
  team: { min: 200, max: 480, floor: 300 },
  tasks: { min: 300, max: 640, floor: 372 },
  feed: { min: 90, max: 600, floor: 220 },
};

/** The percentage of the window (docks) or of the office (feed) a panel may take, see PANEL_LIMITS. */
export const PANEL_SHARE: Record<DockName, number> = { team: 35, tasks: 35, feed: 75 };

/** Clamps a dragged size to the panel's limits, in whole pixels. */
export function clampPanelSize(panel: DockName, px: number): number {
  const { min, max } = PANEL_LIMITS[panel];
  return Math.round(Math.min(max, Math.max(min, px)));
}

/** Interface preferences and transient UI state: which docks are open, the theme, what is selected. */
export interface UiState {
  theme: Theme;
  uiStyle: UiStyle;
  /** The office's own look (decision 48): how the room, the furniture and the light are drawn. */
  officeTheme: OfficeThemeId;
  docks: Record<DockName, boolean>;
  feedFilter: FeedFilter;
  /** Panel sizes the owner dragged to; see `PanelSizes`. */
  panelSizes: PanelSizes;
  /** Task opened in the tasks dock, or null for the list. */
  selectedTaskId: string | null;
  /** Tab of the open task card. */
  taskTab: TaskTab;
  /** The queue to the human is dropped down from the top bar. */
  queueOpen: boolean;
  /** The command palette (Ctrl+K) is open. */
  paletteOpen: boolean;
  /** The "new task" dialog is open (button or the N key). */
  newTaskOpen: boolean;
  /** The conversation with the founder is open (milestone 26). */
  founderOpen: boolean;
  /** The newest founder line the owner has seen; null until the conversation is first looked at. */
  founderSeen: number | null;
  /** The founder's «Character» dialog (its name, manner and habits) is open. */
  personaOpen: boolean;
  /** The founder's «Dress up» window (its look from the wardrobe, milestone 27) is open. */
  wardrobeOpen: boolean;
  /** The guided first task: which task it follows and the step shown; null when not running. */
  guide: GuideState | null;
  /** The guide was finished or skipped once; it then only runs again from the palette. */
  guideDone: boolean;
  /** A system notification when something starts waiting for you while the window is in the background. */
  awayNotify: boolean;
  /** The pixel cursors in the office's style (ui/cursors.ts); off shows the system cursors. */
  pixelCursor: boolean;
  /** The version whose notes the owner last saw (or this one, on a first start). */
  seenVersion: string | null;
  /** Notes «What's new» shows once after an update, newest first; null when there is nothing to show. */
  whatsNew: ReleaseNote[] | null;
  /** «Version history» is open. */
  historyOpen: boolean;
  /** The settings dialog's tab: the one asked for or last looked at; null until the first. */
  settingsTab: SettingsTab | null;

  setTheme(theme: Theme): void;
  toggleTheme(): void;
  setUiStyle(style: UiStyle): void;
  setOfficeTheme(theme: OfficeThemeId): void;
  setDock(dock: DockName, open: boolean): void;
  toggleDock(dock: DockName): void;
  setFeedFilter(filter: FeedFilter): void;
  /**
   * Sets a panel's size (clamped to its limits), or with null goes back to the default.
   * `keep: false` while the mouse is still dragging; the size is saved when it lets go.
   */
  setPanelSize(panel: DockName, px: number | null, keep?: boolean): void;
  openTask(id: string | null, tab?: TaskTab): void;
  setQueueOpen(open: boolean): void;
  setPaletteOpen(open: boolean): void;
  setNewTaskOpen(open: boolean): void;
  setFounderOpen(open: boolean): void;
  setFounderSeen(id: number): void;
  setPersonaOpen(open: boolean): void;
  setWardrobeOpen(open: boolean): void;
  startGuide(): void;
  /** Moves the guide to `step` and pins it to `taskId` once the task is known. */
  setGuide(step: number, taskId?: string | null): void;
  finishGuide(): void;
  /** Forgets that the guide ran, so a new game shows it again. */
  resetGuide(): void;
  setAwayNotify(on: boolean): void;
  setPixelCursor(on: boolean): void;
  /** Closes «What's new» and remembers this version as seen; `history` opens the full history next. */
  dismissWhatsNew(history?: boolean): void;
  setHistoryOpen(open: boolean): void;
  setSettingsTab(tab: SettingsTab): void;
}

export interface GuideState {
  taskId: string | null;
  step: number;
}

export const TASK_TABS = ['overview', 'changes', 'log', 'report'] as const;
export type TaskTab = (typeof TASK_TABS)[number];

/** The tabs of the settings dialog (decision 34), in their order. */
export const SETTINGS_TABS = ['agents', 'budget', 'work', 'tools', 'look', 'game'] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

export const UI_KEY = 'agent-tycoon.ui';

interface Saved {
  theme?: Theme;
  uiStyle?: UiStyle;
  officeTheme?: OfficeThemeId;
  docks?: Partial<Record<DockName, boolean>>;
  feedFilter?: FeedFilter;
  panelSizes?: PanelSizes;
  guideDone?: boolean;
  awayNotify?: boolean;
  pixelCursor?: boolean;
  seenVersion?: string;
}

const DEFAULT_DOCKS: Record<DockName, boolean> = { team: true, tasks: true, feed: false };

/** On a narrow window the team dock starts closed so the office keeps room. */
function defaultDocks(): Record<DockName, boolean> {
  const narrow = typeof window !== 'undefined' && window.innerWidth < 1100;
  return narrow ? { ...DEFAULT_DOCKS, team: false } : { ...DEFAULT_DOCKS };
}

function load(): Saved {
  try {
    const raw = localStorage.getItem(UI_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Saved | null;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Saved = {};
    if (parsed.theme === 'dark' || parsed.theme === 'light') out.theme = parsed.theme;
    if (parsed.uiStyle === 'koala' || parsed.uiStyle === 'classic') out.uiStyle = parsed.uiStyle;
    if (isOfficeTheme(parsed.officeTheme)) out.officeTheme = parsed.officeTheme;
    if (parsed.docks && typeof parsed.docks === 'object') {
      out.docks = {};
      for (const key of ['team', 'tasks', 'feed'] as const) {
        if (typeof parsed.docks[key] === 'boolean') out.docks[key] = parsed.docks[key];
      }
    }
    if (parsed.feedFilter === 'all' || parsed.feedFilter === 'agents' || parsed.feedFilter === 'important') {
      out.feedFilter = parsed.feedFilter;
    }
    if (parsed.panelSizes && typeof parsed.panelSizes === 'object') {
      out.panelSizes = {};
      for (const key of ['team', 'tasks', 'feed'] as const) {
        const px = parsed.panelSizes[key];
        if (typeof px === 'number' && Number.isFinite(px)) out.panelSizes[key] = clampPanelSize(key, px);
      }
    }
    if (typeof parsed.guideDone === 'boolean') out.guideDone = parsed.guideDone;
    if (typeof parsed.awayNotify === 'boolean') out.awayNotify = parsed.awayNotify;
    if (typeof parsed.pixelCursor === 'boolean') out.pixelCursor = parsed.pixelCursor;
    if (typeof parsed.seenVersion === 'string') out.seenVersion = parsed.seenVersion;
    return out;
  } catch {
    return {};
  }
}

function save(state: UiState): void {
  try {
    const saved: Saved = {
      theme: state.theme,
      uiStyle: state.uiStyle,
      officeTheme: state.officeTheme,
      docks: state.docks,
      feedFilter: state.feedFilter,
      panelSizes: state.panelSizes,
      guideDone: state.guideDone,
      awayNotify: state.awayNotify,
      pixelCursor: state.pixelCursor,
      ...(state.seenVersion ? { seenVersion: state.seenVersion } : {}),
    };
    localStorage.setItem(UI_KEY, JSON.stringify(saved));
  } catch {
    /* storage may be unavailable */
  }
}

/** Whether this browser or app saved interface preferences before: a version older than this one ran here. */
function hasSaved(): boolean {
  try {
    return localStorage.getItem(UI_KEY) !== null;
  } catch {
    return false;
  }
}

/**
 * Writes the seen version into the saved preferences without saving the rest: preferences
 * nobody chose (the docks of a narrow window) keep following their defaults.
 */
function saveSeen(version: string): void {
  try {
    const raw = localStorage.getItem(UI_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    const saved = parsed && typeof parsed === 'object' ? (parsed as Saved) : {};
    localStorage.setItem(UI_KEY, JSON.stringify({ ...saved, seenVersion: version }));
  } catch {
    /* storage may be unavailable */
  }
}

/** Puts the theme on <html>, where the token stylesheet reads it. */
export function applyTheme(theme: Theme): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = theme;
}

/** Puts the interface style on <html> (`data-ui`), where styles/koala.css reads it. */
export function applyUiStyle(style: UiStyle): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.ui = style;
}

/** The CSS variable each panel's size goes to; styles.css falls back to the default without it. */
const SIZE_VARS: Record<DockName, string> = { team: '--team-w', tasks: '--tasks-w', feed: '--feed-h' };

/**
 * Puts the dragged sizes on <html> as CSS variables, where the docks and the feed read them, with
 * the share cap of PANEL_LIMITS applied in CSS, so a size dragged on a big screen does not crowd
 * out the office on a small one.
 */
export function applyPanelSizes(sizes: PanelSizes): void {
  if (typeof document === 'undefined') return;
  const style = document.documentElement.style;
  for (const panel of ['team', 'tasks', 'feed'] as const) {
    const px = sizes[panel];
    if (px === undefined) style.removeProperty(SIZE_VARS[panel]);
    else {
      const share = `${PANEL_SHARE[panel]}${panel === 'feed' ? '%' : 'vw'}`;
      style.setProperty(SIZE_VARS[panel], `min(${px}px, max(${share}, ${PANEL_LIMITS[panel].floor}px))`);
    }
  }
}

export const useUi = create<UiState>((set, get) => {
  const saved = load();
  const theme = saved.theme ?? 'dark';
  // Koala unless the owner picked the classic look (on the start screen or in the settings).
  const uiStyle = saved.uiStyle ?? 'koala';
  applyTheme(theme);
  applyUiStyle(uiStyle);
  const panelSizes = saved.panelSizes ?? {};
  applyPanelSizes(panelSizes);
  const pixelCursor = saved.pixelCursor ?? true;
  applyCursor(pixelCursor);
  // «What's new» once after an update; with nothing to show, this version counts as seen at once.
  const whatsNew = pendingNotes(saved.seenVersion ?? null, hasSaved());
  let seenVersion = saved.seenVersion ?? null;
  if (!whatsNew && seenVersion !== APP_VERSION) {
    seenVersion = APP_VERSION;
    saveSeen(APP_VERSION);
  }
  const persist = (patch: Partial<UiState>) => {
    set(patch);
    save(get());
  };
  return {
    theme,
    uiStyle,
    officeTheme: saved.officeTheme ?? 'classic',
    docks: { ...defaultDocks(), ...saved.docks },
    feedFilter: saved.feedFilter ?? 'all',
    panelSizes,
    selectedTaskId: null,
    taskTab: 'overview',
    queueOpen: false,
    paletteOpen: false,
    newTaskOpen: false,
    founderOpen: false,
    founderSeen: null,
    personaOpen: false,
    wardrobeOpen: false,
    guide: null,
    guideDone: saved.guideDone ?? false,
    awayNotify: saved.awayNotify ?? true,
    pixelCursor,
    seenVersion,
    whatsNew,
    historyOpen: false,
    settingsTab: null,

    setTheme(theme) {
      applyTheme(theme);
      persist({ theme });
    },
    toggleTheme() {
      get().setTheme(get().theme === 'dark' ? 'light' : 'dark');
    },
    setUiStyle(style) {
      applyUiStyle(style);
      persist({ uiStyle: style });
    },
    setOfficeTheme(officeTheme) {
      persist({ officeTheme });
    },
    setDock(dock, open) {
      persist({ docks: { ...get().docks, [dock]: open } });
    },
    toggleDock(dock) {
      get().setDock(dock, !get().docks[dock]);
    },
    setFeedFilter(filter) {
      persist({ feedFilter: filter });
    },
    setPanelSize(panel, px, keep = true) {
      const panelSizes = { ...get().panelSizes };
      if (px === null) delete panelSizes[panel];
      else panelSizes[panel] = clampPanelSize(panel, px);
      applyPanelSizes(panelSizes);
      set({ panelSizes });
      if (keep) save(get());
    },
    openTask(id, tab) {
      // A task card lives in the tasks dock: opening one opens the dock too.
      const opensDock = Boolean(id) && !get().docks.tasks;
      set({
        selectedTaskId: id,
        taskTab: tab ?? (id === get().selectedTaskId ? get().taskTab : 'overview'),
        docks: opensDock ? { ...get().docks, tasks: true } : get().docks,
      });
      if (opensDock) save(get());
    },
    setAwayNotify(on) {
      persist({ awayNotify: on });
    },
    setPixelCursor(on) {
      applyCursor(on);
      persist({ pixelCursor: on });
    },
    dismissWhatsNew(history = false) {
      saveSeen(APP_VERSION);
      set({ whatsNew: null, seenVersion: APP_VERSION, historyOpen: history || get().historyOpen });
    },
    setHistoryOpen(open) {
      set({ historyOpen: open });
    },
    setSettingsTab(tab) {
      set({ settingsTab: tab });
    },
    setQueueOpen(open) {
      set({ queueOpen: open });
    },
    setPaletteOpen(open) {
      set({ paletteOpen: open });
    },
    setNewTaskOpen(open) {
      // The dialog belongs to the tasks dock, so it opens the dock when needed.
      const opensDock = open && !get().docks.tasks;
      set({ newTaskOpen: open, docks: opensDock ? { ...get().docks, tasks: true } : get().docks });
      if (opensDock) save(get());
    },
    setFounderOpen(open) {
      set({ founderOpen: open });
    },
    setFounderSeen(id) {
      if (id !== get().founderSeen) set({ founderSeen: id });
    },
    setPersonaOpen(open) {
      set({ personaOpen: open });
    },
    setWardrobeOpen(open) {
      set({ wardrobeOpen: open });
    },
    startGuide() {
      // The guide points at the task list, so it needs the dock open and the list, not a card.
      set({ guide: { taskId: null, step: 0 }, selectedTaskId: null, docks: { ...get().docks, tasks: true } });
      save(get());
    },
    setGuide(step, taskId) {
      const current = get().guide;
      if (!current) return;
      set({ guide: { step, taskId: taskId === undefined ? current.taskId : taskId } });
    },
    finishGuide() {
      persist({ guide: null, guideDone: true });
    },
    resetGuide() {
      persist({ guide: null, guideDone: false });
    },
  };
});
