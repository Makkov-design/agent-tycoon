import type { VisitMark, World } from '@agent-tycoon/shared';

/** Where this window keeps the owner's last visit (milestone 17). */
export const VISIT_KEY = 'agent-tycoon.visit';

/** How long the window must have been hidden before coming back counts as a new visit. */
export const AWAY_AFTER_MS = 15 * 60_000;

/** How many offices this window remembers a last visit for; the oldest visited is dropped first. */
export const MAX_VISITS = 10;

interface SavedVisit extends VisitMark {
  /** Wall-clock ms of the save, to drop the oldest office once there are too many. */
  at: number;
}

/**
 * The last visit per office, keyed by the world's seed: a new game starts a new log, and coming
 * back to an earlier office (a save imported again) finds its own mark, not another office's.
 */
type SavedVisits = Record<string, SavedVisit>;

function readAll(): SavedVisits {
  try {
    const raw = localStorage.getItem(VISIT_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    // The first build kept one mark: {seed, eventId, costUsd}.
    const old = parsed as Partial<VisitMark & { seed: number }>;
    if (typeof old.seed === 'number' && typeof old.eventId === 'number') {
      return { [old.seed]: { eventId: old.eventId, costUsd: old.costUsd ?? null, at: 0 } };
    }
    return parsed as SavedVisits;
  } catch {
    return {};
  }
}

/** The newest event the owner can see now and what had been spent by then. */
export function markNow(world: World): VisitMark {
  return { eventId: world.log.at(-1)?.id ?? 0, costUsd: world.stats.costUsd };
}

/** The last visit to this world, or null when there is none (first start, new game, cleared storage). */
export function loadVisit(world: World): VisitMark | null {
  const saved = readAll()[String(world.seed)];
  if (!saved || typeof saved.eventId !== 'number') return null;
  return { eventId: saved.eventId, costUsd: typeof saved.costUsd === 'number' ? saved.costUsd : null };
}

export function saveVisit(world: World, mark: VisitMark = markNow(world)): void {
  try {
    const all: SavedVisits = { ...readAll(), [world.seed]: { ...mark, at: Date.now() } };
    const kept = Object.entries(all)
      .sort(([, a], [, b]) => (b.at ?? 0) - (a.at ?? 0))
      .slice(0, MAX_VISITS);
    localStorage.setItem(VISIT_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    /* storage may be unavailable */
  }
}
