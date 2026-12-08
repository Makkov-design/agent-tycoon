import { create } from 'zustand';
import { READINESS_PATH } from '@agent-tycoon/shared';
import type { PickedFolder, Readiness, World } from '@agent-tycoon/shared';
import { serverUrl, signed } from './backend';
import { useGame } from './store';

/** The event the desktop app's Agents → Choose project folder fires (apps/desktop/src/main.ts). */
export const CHOOSE_PROJECT_EVENT = 'agent-tycoon:choose-project';

/** What the screen is doing now: one change at a time. */
export type ReadinessWork =
  'check' | 'sandbox' | 'pick' | 'project' | 'claude' | 'code' | 'github' | 'cancel';

interface ReadinessStore {
  /** The «Readiness» screen is open. */
  open: boolean;
  /** The items as the server last said; null before the first answer. */
  readiness: Readiness | null;
  /** The server has no readiness to give (none answered, or an older one): the screen says so. */
  unavailable: boolean;
  working: ReadinessWork | null;
  /** The last refusal, translated as `readiness.error.<code>`. */
  problem: string | null;
  /** Opened from the desktop menu's «Choose project folder»: the screen goes straight to the picker. */
  pickNext: boolean;
  show(options?: { pick?: boolean }): void;
  hide(): void;
  /** Asks the server again; the answer replaces what the screen shows. `fresh` skips its short cache. */
  refresh(fresh?: boolean): Promise<Readiness | null>;
  /** Runs a change on the server (`POST /api/readiness<path>`); its answer is the new state. */
  run(work: ReadinessWork, path: string, body?: object): Promise<boolean>;
  /** The desktop app's folder picker: the folder chosen and what it is; null when cancelled or refused. */
  pick(): Promise<PickedFolder | null>;
  clearProblem(): void;
}

type Answer = { ok: true; data: unknown } | { ok: false; error: string };

/** The answer is the items (an older server, or anything else on the path, is not). */
function isReadiness(data: unknown): data is Readiness {
  if (!data || typeof data !== 'object') return false;
  const { git, claude, project, github } = data as Record<string, unknown>;
  return [git, claude, project, github].every((item) => item !== null && typeof item === 'object');
}

/** `GET` the items when there is no body (`fresh` past the server's short cache), else `POST` a change. */
async function call(path: string, body?: object, fresh = false): Promise<Answer> {
  try {
    const url = new URL(serverUrl(`${READINESS_PATH}${path}`));
    if (fresh) url.searchParams.set('fresh', '1');
    const response = await fetch(
      url,
      signed({
        method: body === undefined ? 'GET' : 'POST',
        headers: body ? { 'content-type': 'application/json' } : {},
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
    );
    const data = (await response.json().catch(() => null)) as { error?: unknown } | null;
    if (response.ok && data) return { ok: true, data };
    // Only a refusal code is shown (translated); anything else is the server's failure.
    const code = typeof data?.error === 'string' && /^[a-z_]+$/.test(data.error) ? data.error : 'failed';
    return { ok: false, error: response.status === 404 ? 'unavailable' : code };
  } catch {
    return { ok: false, error: 'unavailable' };
  }
}

export const useReadiness = create<ReadinessStore>((set, get) => ({
  open: false,
  readiness: null,
  unavailable: false,
  working: null,
  problem: null,
  pickNext: false,

  show(options = {}) {
    set({ open: true, problem: null, pickNext: options.pick === true });
    void get().refresh();
  },

  hide() {
    set({ open: false, problem: null, pickNext: false });
  },

  async refresh(fresh = false) {
    const answer = await call('', undefined, fresh);
    if (!answer.ok || !isReadiness(answer.data)) {
      set({ unavailable: !answer.ok ? answer.error === 'unavailable' : true });
      return null;
    }
    set({ readiness: answer.data, unavailable: false });
    return answer.data;
  },

  async run(work, path, body = {}) {
    if (get().working) return false;
    set({ working: work, problem: null });
    const answer = await call(path, body);
    const ok = answer.ok && isReadiness(answer.data);
    if (ok) set({ readiness: answer.data as Readiness, working: null });
    else set({ problem: answer.ok ? 'failed' : answer.error, working: null });
    return ok;
  },

  async pick() {
    if (get().working) return null;
    set({ working: 'pick', problem: null });
    const answer = await call('/pick', {});
    set({ working: null });
    if (!answer.ok) {
      set({ problem: answer.error });
      return null;
    }
    return (answer.data as { folder: PickedFolder | null }).folder;
  },

  clearProblem() {
    set({ problem: null });
  },
}));

/**
 * True when the owner set up real agents and something they need is broken: the screen then
 * opens by itself when the office starts. An office that never had a project is left alone (the
 * demo), and so is a check that could not tell.
 */
export function needsFixing(readiness: Readiness, world: World): boolean {
  if (readiness.project.problem === 'none') return false;
  const claude =
    world.settings.runner !== 'fake' && !readiness.claude.ok && readiness.claude.problem !== 'unknown';
  return !readiness.git.ok || !readiness.project.ok || claude;
}

let checkedOnStart = false;

/** Tests: the next `checkOnStart` looks again. */
export function resetReadinessCheck(): void {
  checkedOnStart = false;
}

/**
 * Once per page load, on the server: the screen opens by itself when something needs fixing.
 * The start screen comes first: until it is closed the check waits (the App asks again then).
 */
export async function checkOnStart(): Promise<void> {
  const start = useGame.getState();
  if (checkedOnStart || !start.world || start.onboarding) return;
  checkedOnStart = true;
  const readiness = await useReadiness.getState().refresh();
  const game = useGame.getState();
  if (!readiness || !game.world || game.onboarding || useReadiness.getState().open) return;
  if (needsFixing(readiness, game.world)) useReadiness.getState().show();
}
