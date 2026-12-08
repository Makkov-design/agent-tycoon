import { create } from 'zustand';
import { applyPatch } from '@agent-tycoon/shared';
import type {
  ClientMessage,
  Effect,
  GameEvent,
  ReleaseRecord,
  ServerMessage,
  World,
} from '@agent-tycoon/shared';
import { LocalBackend, WsBackend, signInFromAddress, wsUrl } from './backend';
import type { Backend, BackendKind } from './backend';

/** Which dialog or panel is open: hiring, the office's popover under the top bar, statistics or settings. */
export type Panel = 'hire' | 'office' | 'stats' | 'settings' | null;

export interface GameState {
  world: World | null;
  /** Revision of `world` as numbered by the backend; ticks apply to exactly this revision. */
  rev: number;
  backend: BackendKind | null;
  connected: boolean;
  selectedAgentId: string | null;
  /** Visual effects not yet consumed by the scene. */
  effects: Effect[];
  /** Events of the last tick; the scene listens for level-ups etc. */
  lastEvents: GameEvent[];
  /** A release that just happened and should be celebrated with a modal. */
  celebrate: ReleaseRecord | null;
  /** Which management panel is open. */
  panel: Panel;
  /** A refused command, shown as a toast. */
  notice: string | null;
  /** The first-run welcome is open. */
  onboarding: boolean;
  /** Current step of the interface tour, or null when it is not running. */
  tour: number | null;

  connect(): void;
  disconnect(): void;
  send(message: ClientMessage): void;
  /** The world as a save file's text; null without a backend or when the server cannot give it. */
  exportSave(): Promise<string | null>;
  /** Loads a save file's text in place of the world; a refusal is shown as a notice and returned. */
  importSave(text: string): Promise<string | null>;
  selectAgent(id: string | null): void;
  takeEffects(): Effect[];
  dismissRelease(): void;
  openPanel(panel: Panel): void;
  dismissNotice(): void;
  finishOnboarding(): void;
  setTour(step: number | null): void;
}

const ONBOARDED_KEY = 'agent-tycoon.onboarded';

function wasOnboarded(): boolean {
  try {
    return localStorage.getItem(ONBOARDED_KEY) === '1';
  } catch {
    return true;
  }
}

let noticeTimer: ReturnType<typeof setTimeout> | null = null;

let backend: Backend | null = null;
/** The connection to the server; it keeps trying while the office runs locally. */
let server: WsBackend | null = null;
let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
/** A resync was asked for and its snapshot has not come yet: further stale ticks wait for it. */
let resyncPending = false;

/** How long a server that never answered is waited for between attempts once the office runs locally. */
const PROBE_CAP_MS = 30_000;

export const useGame = create<GameState>((set, get) => {
  const onMessage = (message: ServerMessage) => {
    switch (message.type) {
      case 'snapshot':
        resyncPending = false;
        set({ world: message.world, rev: message.rev });
        break;
      case 'tick': {
        const state = get();
        if (!state.world || state.rev !== message.base) {
          // A tick for a world we do not have (a missed frame, a stale tab): start over from a
          // snapshot, asked for once; the ticks that keep coming until it arrives are dropped.
          if (!resyncPending) {
            resyncPending = true;
            backend?.send({ type: 'resync' });
          }
          break;
        }
        const world = applyPatch(state.world, message.patch);
        const released = message.events.find((e) => e.kind === 'project_released');
        set({
          world,
          rev: message.rev,
          effects: state.effects.concat(message.effects).slice(-50),
          lastEvents: message.events,
          celebrate: released ? (world.company.releases.at(-1) ?? null) : state.celebrate,
        });
        break;
      }
      case 'error':
        set({ notice: message.message });
        if (noticeTimer) clearTimeout(noticeTimer);
        noticeTimer = setTimeout(() => set({ notice: null }), 4000);
        break;
    }
  };

  const runLocally = () => {
    backend?.close();
    resyncPending = false;
    backend = new LocalBackend(onMessage);
    set({ backend: 'local', connected: true });
  };

  return {
    world: null,
    rev: 0,
    backend: null,
    connected: false,
    selectedAgentId: null,
    effects: [],
    lastEvents: [],
    celebrate: null,
    panel: null,
    notice: null,
    onboarding: !wasOnboarded(),
    tour: null,

    connect() {
      if (backend) return;
      const forced = import.meta.env.VITE_BACKEND;
      if (forced === 'local') {
        runLocally();
        return;
      }
      let everConnected = false;
      // Opened with the server's password in the address: kept before the first connection.
      signInFromAddress();
      const socket = new WsBackend(
        wsUrl(),
        // Until the server is the backend (the office may be running locally), its messages wait.
        (message) => {
          if (backend === socket) onMessage(message);
        },
        (connected) => {
          if (connected) {
            everConnected = true;
            if (fallbackTimer) clearTimeout(fallbackTimer);
            socket.retryCapMs = 10_000;
            if (backend !== socket) {
              // The server came up after the office went local (say it was started later): the
              // local office saves itself and steps aside, and the server's snapshot follows.
              backend?.close();
              backend = socket;
              resyncPending = false;
              // What pointed into the local company means nothing in the server's.
              set({ selectedAgentId: null, effects: [], lastEvents: [], celebrate: null });
            }
            set({ backend: 'server', connected: true });
          } else if (backend === socket) {
            set({ connected: false });
          }
        },
      );
      server = socket;
      backend = socket;
      // No server within a couple of seconds: run the office locally, and keep looking for the
      // server in the background, less often.
      fallbackTimer = setTimeout(() => {
        if (everConnected || forced === 'server') return;
        socket.retryCapMs = PROBE_CAP_MS;
        backend = null;
        runLocally();
      }, 2500);
    },

    disconnect() {
      if (fallbackTimer) clearTimeout(fallbackTimer);
      if (server !== backend) server?.close();
      backend?.close();
      server = null;
      backend = null;
      resyncPending = false;
      set({ backend: null, connected: false });
    },

    send(message) {
      backend?.send(message);
    },

    async exportSave() {
      return backend ? backend.exportSave().catch(() => null) : null;
    },

    async importSave(text) {
      if (!backend) return 'needs_server';
      const refused = await backend.importSave(text).catch(() => 'save_failed');
      if (refused) onMessage({ type: 'error', message: refused });
      return refused;
    },

    selectAgent(id) {
      set({ selectedAgentId: id });
    },

    takeEffects() {
      const effects = get().effects;
      if (effects.length > 0) set({ effects: [] });
      return effects;
    },

    dismissRelease() {
      set({ celebrate: null });
    },

    openPanel(panel) {
      set({ panel });
    },

    dismissNotice() {
      set({ notice: null });
    },

    finishOnboarding() {
      try {
        localStorage.setItem(ONBOARDED_KEY, '1');
      } catch {
        /* ignore */
      }
      set({ onboarding: false });
    },

    setTour(step) {
      set({ tour: step, panel: step === null ? get().panel : null });
    },
  };
});
