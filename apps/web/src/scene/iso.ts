/**
 * Isometric grid helpers and the office floor plan.
 *
 * Grid axes: +x runs towards the lower-right of the screen, +y towards the
 * lower-left. Depth is x + y, so things with a larger sum are drawn on top.
 * The layouts themselves live in `plans.ts`.
 */
import type { OfficePlan } from './plans';

export const TILE_W = 64;
export const TILE_H = 32;
/** Height of the back walls in screen pixels. */
export const WALL_H = 120;

export interface GridPoint {
  x: number;
  y: number;
}

export function toScreen(x: number, y: number): { sx: number; sy: number } {
  return { sx: ((x - y) * TILE_W) / 2, sy: ((x + y) * TILE_H) / 2 };
}

export function depth(x: number, y: number): number {
  return (x + y) * 10;
}

export { makePlan, styleFor } from './plans';
export type {
  DeskSlot,
  Furniture,
  FurnitureKind,
  IdleKind,
  IdleSpot,
  OfficePlan,
  OfficeStyle,
  WallSide,
  WindowSpan,
} from './plans';

/** Whether a tile cannot be walked on: outside the room, or under furniture or an inner wall. */
export function isBlocked(plan: OfficePlan, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= plan.width || y >= plan.height) return true;
  return plan.furniture.some((f) => f.x === x && f.y === y);
}

/**
 * Breadth-first path on the tile grid; returns the tiles to walk through, excluding the start.
 * Empty when there is no way there: the walker stays put rather than cutting through walls.
 */
export function findPath(plan: OfficePlan, from: GridPoint, to: GridPoint): GridPoint[] {
  const key = (p: GridPoint) => `${p.x},${p.y}`;
  if (key(from) === key(to)) return [];
  // Seats carry a chair (and usually a colleague): walk around them unless starting or ending there.
  const seats = new Set([...plan.desks, plan.founder].map((d) => key(d.seat)));
  const prev = new Map<string, GridPoint | null>([[key(from), null]]);
  const queue: GridPoint[] = [from];
  const dirs = [
    { x: 1, y: 0 },
    { x: -1, y: 0 },
    { x: 0, y: 1 },
    { x: 0, y: -1 },
  ];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const d of dirs) {
      const next = { x: cur.x + d.x, y: cur.y + d.y };
      const k = key(next);
      if (prev.has(k)) continue;
      // The destination may be a seat that is "blocked" only by its chair; allow it.
      if ((isBlocked(plan, next.x, next.y) || seats.has(k)) && k !== key(to)) continue;
      prev.set(k, cur);
      if (k === key(to)) {
        const path: GridPoint[] = [];
        let p: GridPoint | null = next;
        while (p && key(p) !== key(from)) {
          path.unshift(p);
          p = prev.get(key(p)) ?? null;
        }
        return path;
      }
      queue.push(next);
    }
  }
  return [];
}

/** Whether someone at `from` can walk to `to` (a seat counts as reachable from beside it). */
export function canReach(plan: OfficePlan, from: GridPoint, to: GridPoint): boolean {
  return (from.x === to.x && from.y === to.y) || findPath(plan, from, to).length > 0;
}
