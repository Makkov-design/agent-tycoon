import { useRef } from 'react';
import type { World } from '@agent-tycoon/shared';
import { useGame } from './store';

/**
 * Parts of the world that change on (nearly) every tick but no panel reads: the clock (only the
 * top bar's clock and the palette show it, and they subscribe to it themselves) and the
 * simulation's internal counters.
 */
const QUIET: ReadonlySet<string> = new Set(['clock', 'rngState', 'nextId']);

/** Same world for a panel: every part it can read is the same object as before. */
function sameForPanels(a: World, b: World): boolean {
  for (const key of Object.keys(b) as (keyof World)[]) {
    if (!QUIET.has(key) && a[key] !== b[key]) return false;
  }
  return Object.keys(a).length === Object.keys(b).length;
}

/**
 * The world for a panel, re-rendering only when something the panels show changes. A tick
 * replaces the world object every 250 ms, but a patch keeps every part it did not touch (and
 * the clock alone changes on most ticks), so a panel keeps the world it had until one of its
 * parts is new. The clock in it may then be a few ticks old: read it with `useClock`.
 */
export function useWorld(): World | null {
  const last = useRef<World | null>(null);
  return useGame((s) => {
    const prev = last.current;
    const next = s.world;
    if (prev && next && prev !== next && sameForPanels(prev, next)) return prev;
    last.current = next;
    return next;
  });
}

/** The game clock: changes on every tick, so only the few things that show it subscribe. */
export function useClock(): World['clock'] | null {
  return useGame((s) => s.world?.clock ?? null);
}
