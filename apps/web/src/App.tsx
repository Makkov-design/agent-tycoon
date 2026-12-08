import { useEffect } from 'react';
import type { ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { SPEEDS } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import { connectAudio, audio } from './audio/bridge';
import { useGame } from './state/store';
import { useNotify } from './state/notify';
import { useUi } from './state/ui';
import { useWorld } from './state/world';
import { OfficeCanvas, getScene } from './ui/OfficeCanvas';
import { TopBar } from './ui/TopBar';
import { AwayScreen } from './ui/AwayScreen';
import { Rail } from './ui/Rail';
import { TeamDock } from './ui/TeamDock';
import { TasksDock } from './ui/TasksDock';
import { Feed } from './ui/Feed';
import { AgentCard } from './ui/AgentCard';
import { FounderPanel } from './ui/FounderPanel';
import { FounderPersonaDialog } from './ui/FounderPersonaDialog';
import { WardrobeDialog } from './ui/WardrobeDialog';
import { Toasts } from './ui/Toasts';
import { Palette } from './ui/Palette';
import { EventCards } from './ui/EventCard';
import { PointsFlight } from './ui/PointsFlight';
import { ReleaseModal } from './ui/ReleaseModal';
import { HistoryModal, WhatsNewModal } from './ui/ReleaseNotes';
import { OPEN_HISTORY_EVENT } from './state/whatsNew';
import { CHOOSE_PROJECT_EVENT, checkOnStart, useReadiness } from './state/readiness';
import { HireDialog } from './ui/HireDialog';
import { StatsModal } from './ui/StatsModal';
import { LimitBanner } from './ui/LimitBanner';
import { SettingsModal } from './ui/SettingsModal';
import { StartScreen } from './ui/StartScreen';
import { Guide } from './ui/Guide';
import { ReadinessScreen } from './ui/ReadinessScreen';
import { Tour } from './ui/Tour';
import { isLayerOpen } from './ui/Modal';
import { ConfirmHost } from './ui/kit/Confirm';
import { PanelBoundary } from './ui/PanelBoundary';
import { nextWaiting } from './ui/Queue';

function isTyping(target: EventTarget | null): boolean {
  // A key pressed with nothing focused comes from the window or the document, not an element.
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    // The kit's drop-down (kit/Select.tsx) takes letters to find an option, as a native one does.
    target.getAttribute('role') === 'combobox' ||
    target.isContentEditable
  );
}

/** Letters a shortcut answers to: the Latin key and the one on the same spot of the Russian layout. */
const KEYS = {
  mute: ['m', 'ь'],
  help: ['h', 'р', '?'],
  office: ['o', 'щ'],
  focus: ['f', 'а'],
  team: ['t', 'е'],
  tasks: ['z', 'я'],
  feed: ['l', 'д'],
  theme: ['d', 'в'],
  queue: ['q', 'й'],
  next: ['w', 'ц'],
  newTask: ['n', 'т'],
  founder: ['a', 'ф'],
} as const;

function is(key: string, names: readonly string[]): boolean {
  return names.includes(key.toLowerCase());
}

/**
 * Keyboard shortcuts: space pauses, 1-3 set the speed (in the demo), +/-/0 zoom, Esc closes the
 * top layer, M mutes, H helps, T/Z/L toggle the docks, D switches the theme, F puts the camera on
 * the agent, Q opens the queue, W goes to the next one waiting and A opens the founder.
 */
function handleKey(e: KeyboardEvent): void {
  if (isTyping(e.target) && !((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) return;
  const state = useGame.getState();
  const ui = useUi.getState();
  const world = state.world;
  // Ctrl+K / ⌘K opens the palette from anywhere but a dialog; the palette itself closes on Escape.
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
    if (!world || state.onboarding || state.tour !== null || isLayerOpen()) return;
    e.preventDefault();
    ui.setPaletteOpen(true);
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  // The welcome, the tour and any open dialog or popover own the keyboard while they are open.
  if (!world || state.onboarding || state.tour !== null || isLayerOpen()) return;
  const key = e.key;
  if (key === ' ') {
    e.preventDefault();
    state.send({ type: world.clock.paused ? 'resume' : 'pause' });
  } else if ((key === '1' || key === '2' || key === '3') && world.settings.mode !== 'real') {
    const speed = SPEEDS[Number(key) - 1];
    if (speed) state.send({ type: 'speed', speed });
  } else if (key === '+' || key === '=') {
    getScene()?.zoomBy(1.2);
  } else if (key === '-') {
    getScene()?.zoomBy(1 / 1.2);
  } else if (key === '0') {
    getScene()?.resetView();
  } else if (key === 'Escape') {
    if (state.panel) state.openPanel(null);
    else if (state.selectedAgentId) state.selectAgent(null);
    else if (ui.selectedTaskId) ui.openTask(null);
  } else if (is(key, KEYS.mute)) {
    audio.unlock();
    audio.configure({ muted: !audio.current.muted });
  } else if (is(key, KEYS.help)) {
    if (state.tour === null) state.setTour(0);
  } else if (is(key, KEYS.office)) {
    state.openPanel(state.panel === 'office' ? null : 'office');
  } else if (is(key, KEYS.focus)) {
    if (state.selectedAgentId) getScene()?.focusOn(state.selectedAgentId);
  } else if (is(key, KEYS.team)) {
    ui.toggleDock('team');
  } else if (is(key, KEYS.tasks)) {
    ui.toggleDock('tasks');
  } else if (is(key, KEYS.feed)) {
    ui.toggleDock('feed');
  } else if (is(key, KEYS.theme)) {
    ui.toggleTheme();
  } else if (is(key, KEYS.queue)) {
    ui.setQueueOpen(!ui.queueOpen);
  } else if (is(key, KEYS.next)) {
    nextWaiting(world);
  } else if (is(key, KEYS.newTask)) {
    ui.setNewTaskOpen(true);
  } else if (is(key, KEYS.founder)) {
    e.preventDefault();
    ui.setFounderOpen(true);
  }
}

/** Closes the open dialog: what a broken dialog offers when reloading it does not help. */
const closePanel = () => useGame.getState().openPanel(null);

/**
 * A panel that reads the world itself (see `useWorld`): it re-renders when something it can show
 * changes, not on every tick, and the App above it does not re-render with the world at all. A
 * render error stays inside the panel (see `PanelBoundary`).
 */
function live(Panel: ComponentType<{ world: World }>, onClose?: () => void) {
  function Live() {
    const world = useWorld();
    return world ? <Panel world={world} /> : null;
  }
  Live.displayName = `Live(${Panel.displayName ?? Panel.name})`;
  function Guarded() {
    return (
      <PanelBoundary onClose={onClose}>
        <Live />
      </PanelBoundary>
    );
  }
  Guarded.displayName = Live.displayName;
  return Guarded;
}

const LiveAwayScreen = live(AwayScreen);
const LiveTopBar = live(TopBar);
const LiveTeamDock = live(TeamDock);
const LiveTasksDock = live(TasksDock);
const LiveLimitBanner = live(LimitBanner);
const LiveToasts = live(Toasts);
// A broken guide ends as its «Skip» does, or it would hold back every card and release.
const LiveGuide = live(Guide, () => useUi.getState().finishGuide());
const LiveFeed = live(Feed);
const LiveFounderPanel = live(FounderPanel, () => useUi.getState().setFounderOpen(false));
const LivePersonaDialog = live(FounderPersonaDialog, () => useUi.getState().setPersonaOpen(false));
const LiveWardrobeDialog = live(WardrobeDialog, () => useUi.getState().setWardrobeOpen(false));
const LiveHireDialog = live(HireDialog, closePanel);
const LiveStatsModal = live(StatsModal, closePanel);
const LiveSettingsModal = live(SettingsModal, closePanel);
// A broken event card can be closed: the next one in the queue (if any) takes its place.
const LiveEventCards = live(EventCards, () => useNotify.getState().closeCard());
const LiveStartScreen = live(StartScreen, () => useGame.getState().finishOnboarding());
const LiveReadinessScreen = live(ReadinessScreen, () => useReadiness.getState().hide());

/** The card of the selected agent, with the world it reads. */
function LiveAgentCard({ agentId }: { agentId: string }) {
  const world = useWorld();
  const agent = world?.agents.find((a) => a.id === agentId);
  return world && agent ? <AgentCard agent={agent} world={world} /> : null;
}

/** The command palette shows whether the game is paused, so it follows the clock too. */
function LivePalette() {
  const world = useGame((s) => s.world);
  return world ? <Palette world={world} /> : null;
}

export function App() {
  const { t } = useTranslation();
  const ready = useGame((s) => s.world !== null);
  const blocked = useGame((s) => s.world?.tasks.some((task) => task.blocked) ?? false);
  const celebrate = useGame((s) => s.celebrate);
  const panel = useGame((s) => s.panel);
  const onboarding = useGame((s) => s.onboarding);
  const tour = useGame((s) => s.tour);
  const selectedAgentId = useGame((s) => s.selectedAgentId);
  const connect = useGame((s) => s.connect);
  const disconnect = useGame((s) => s.disconnect);
  const docks = useUi((s) => s.docks);
  const paletteOpen = useUi((s) => s.paletteOpen);
  const founderOpen = useUi((s) => s.founderOpen);
  const personaOpen = useUi((s) => s.personaOpen);
  const wardrobeOpen = useUi((s) => s.wardrobeOpen);
  // Nothing opens over the guided first task: a release waits until the guide is done.
  const guide = useUi((s) => s.guide !== null);
  const whatsNew = useUi((s) => s.whatsNew);
  const historyOpen = useUi((s) => s.historyOpen);
  const onServer = useGame((s) => s.backend === 'server');
  const readinessOpen = useReadiness((s) => s.open);

  useEffect(() => {
    connect();
    const disconnectAudio = connectAudio();
    window.addEventListener('keydown', handleKey);
    // The desktop app's Help → Version history and Agents → Choose project folder (apps/desktop/src/main.ts).
    const openHistory = () => useUi.getState().setHistoryOpen(true);
    const chooseProject = () => useReadiness.getState().show({ pick: true });
    window.addEventListener(OPEN_HISTORY_EVENT, openHistory);
    window.addEventListener(CHOOSE_PROJECT_EVENT, chooseProject);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener(OPEN_HISTORY_EVENT, openHistory);
      window.removeEventListener(CHOOSE_PROJECT_EVENT, chooseProject);
      disconnectAudio();
      disconnect();
    };
  }, [connect, disconnect]);

  // On the server, the «Readiness» screen opens by itself when something real agents need broke,
  // once the start screen is out of the way.
  useEffect(() => {
    if (ready && onServer && !onboarding) void checkOnStart();
  }, [ready, onServer, onboarding]);

  if (!ready) {
    return (
      <div className="loading">
        <div className="logo logo--big">AT</div>
        <div>{t('app.connecting')}</div>
      </div>
    );
  }

  return (
    <div className="app">
      <LiveTopBar />
      <Rail attention={{ tasks: blocked && !docks.tasks }} />
      <div className="body">
        {docks.team && <LiveTeamDock />}
        <main className="stage" data-tour="scene">
          <OfficeCanvas />
          <LiveLimitBanner />
          {selectedAgentId && (
            <PanelBoundary key={selectedAgentId} onClose={() => useGame.getState().selectAgent(null)}>
              <LiveAgentCard agentId={selectedAgentId} />
            </PanelBoundary>
          )}
          <LiveToasts />
          <PointsFlight />
          {!onboarding && <LiveGuide />}
          <LiveFeed />
          {founderOpen && <LiveFounderPanel />}
        </main>
        {docks.tasks && <LiveTasksDock />}
      </div>
      {panel === 'hire' && <LiveHireDialog />}
      {panel === 'stats' && <LiveStatsModal />}
      {panel === 'settings' && <LiveSettingsModal />}
      {personaOpen && <LivePersonaDialog />}
      {wardrobeOpen && <LiveWardrobeDialog />}
      <LiveEventCards />
      <LiveAwayScreen />
      {celebrate && !guide && (
        <PanelBoundary onClose={() => useGame.getState().dismissRelease()}>
          <ReleaseModal release={celebrate} />
        </PanelBoundary>
      )}
      {/* After an update, once the start screen, the tour and the guide are out of the way. */}
      {whatsNew && !onboarding && tour === null && !guide && (
        <PanelBoundary onClose={() => useUi.getState().dismissWhatsNew()}>
          <WhatsNewModal notes={whatsNew} />
        </PanelBoundary>
      )}
      {historyOpen && (
        <PanelBoundary onClose={() => useUi.getState().setHistoryOpen(false)}>
          <HistoryModal />
        </PanelBoundary>
      )}
      {paletteOpen && (
        <PanelBoundary onClose={() => useUi.getState().setPaletteOpen(false)}>
          <LivePalette />
        </PanelBoundary>
      )}
      {readinessOpen && !onboarding && <LiveReadinessScreen />}
      <ConfirmHost />
      {onboarding && <LiveStartScreen />}
      {!onboarding && tour !== null && <Tour step={tour} />}
    </div>
  );
}
