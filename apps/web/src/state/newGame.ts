import { useEffect, useState } from 'react';
import { signed, wsUrl } from './backend';
import { useGame } from './store';
import { useUi } from './ui';

/** Mirrors the key in state/store.ts: without it the start screen shows again after a new game. */
const ONBOARDED_KEY = 'agent-tycoon.onboarded';

/** The protocol version that brought the `new_game` command (stream A, #20). */
export const NEW_GAME_PROTOCOL = 3;

/** Where the server reports its protocol version, next to the WebSocket it serves. */
export function healthUrl(ws: string = wsUrl()): string {
  return ws.replace(/^ws/, 'http').replace(/\/ws$/, '/api/health');
}

/**
 * Where to ask for the protocol, in order: this page's own `/api/health` first (the server that
 * serves the page, or the dev proxy to it), then the one next to an explicit WebSocket URL. The
 * second is cross-origin and the server sends no CORS headers, so it only helps when it is not.
 */
export function healthUrls(ws: string = wsUrl()): string[] {
  const own = '/api/health';
  const next = healthUrl(ws);
  return next === own || next === `${location.origin}${own}` ? [own] : [own, next];
}

/** The server's protocol version from `/api/health`, or null when it cannot be read. */
export async function fetchServerProtocol(fetchImpl: typeof fetch = fetch): Promise<number | null> {
  for (const url of healthUrls()) {
    try {
      const res = await fetchImpl(url, signed());
      if (!res.ok) continue;
      // A static host answers with its index page: not JSON, so the next URL is tried.
      const body = (await res.json()) as { protocol?: unknown };
      if (typeof body.protocol === 'number') return body.protocol;
    } catch {
      // Unreachable or refused by the browser (CORS): try the next one.
    }
  }
  return null;
}

/** The browser demo always knows `new_game`; a server only from protocol 3 on. */
export function canStartNewGame(backend: 'local' | 'server' | null, protocol: number | null): boolean {
  return backend === 'local' || (protocol !== null && protocol >= NEW_GAME_PROTOCOL);
}

/** Whether «New game» works with the backend in use; asks an older-looking server once. */
export function useNewGameAvailable(): boolean {
  const backend = useGame((s) => s.backend);
  const [protocol, setProtocol] = useState<number | null>(null);
  useEffect(() => {
    if (backend !== 'server') return;
    let live = true;
    void fetchServerProtocol().then((p) => {
      if (live) setProtocol(p);
    });
    return () => {
      live = false;
    };
  }, [backend]);
  return canStartNewGame(backend, protocol);
}

interface Wait {
  refused: boolean;
  stop: () => void;
  /** Shows a refusal and says whether it did; then the error toast is not needed. */
  onRefused?: (code: string) => boolean;
}

/** The replacement being waited for; a second request while it is pending is not sent. */
let pending: Wait | null = null;

/** Stops waiting for a requested new game (tests, or a backend that went away). */
export function cancelNewGame(): void {
  pending?.stop();
}

/**
 * Starts over with `new_game` on either backend: a fresh company with the same settings and
 * daily limits. Once the new world arrives (its seed always differs) the first-run flags are
 * reset, so the start screen and the guided first task show again. A refusal (the server is
 * `busy`, or could not keep a copy of the old company: `backup_failed`) changes nothing; it goes
 * to `onRefused` when given (the settings dialog shows it by its button), and to the error toast
 * when that does not show it.
 *
 * The wait has no deadline: a request queued while the socket reconnects still replaces the
 * company when it reaches the server, and the start screen must follow it then. An error notice
 * cannot be told apart from one about another command, so it does not end the wait either; it
 * only lets the next request through, in case it was this one that was refused.
 */
export function newGame(companyName?: string, onRefused?: (code: string) => boolean): void {
  const game = useGame.getState();
  const message = { type: 'new_game' as const, ...(companyName ? { companyName } : {}) };
  if (pending) {
    if (!pending.refused) return;
    pending.refused = false;
    pending.onRefused = onRefused;
    game.send(message);
    return;
  }
  const before = game.world?.seed;
  const unsubscribe = useGame.subscribe((state, prev) => {
    if (state.world && state.world.seed !== before) {
      stop();
      replaced();
    } else if (state.notice && state.notice !== prev.notice && state.notice !== 'storage_full') {
      // Full storage is about keeping the office, never a refused command.
      wait.refused = true;
      if (wait.onRefused?.(state.notice)) useGame.getState().dismissNotice();
    }
  });
  const wait: Wait = { refused: false, stop, onRefused };
  function stop(): void {
    unsubscribe();
    if (pending === wait) pending = null;
  }
  pending = wait;
  game.send(message);
}

function replaced(): void {
  try {
    localStorage.removeItem(ONBOARDED_KEY);
  } catch {
    /* storage may be unavailable */
  }
  const ui = useUi.getState();
  ui.resetGuide();
  ui.openTask(null);
  useGame.setState({ onboarding: true, panel: null, selectedAgentId: null, tour: null });
}
