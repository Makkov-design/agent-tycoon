/**
 * Pure helpers behind the office view: camera zoom, pan and focus, and speech change
 * detection. Kept free of Pixi so they can be unit-tested. The light of the hour is
 * `daylight.ts`.
 */
import type { Line } from '@agent-tycoon/shared';

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 2.5;

export function clampZoom(zoom: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
}

/** Pixels per `deltaMode` unit: DOM_DELTA_PIXEL, DOM_DELTA_LINE, DOM_DELTA_PAGE. */
const DELTA_UNIT = [1, 16, 800];
/** A typical mouse-wheel notch (100px) zooms by ~10%. */
const ZOOM_PER_PIXEL = 0.00105;

/**
 * How much one wheel event zooms by; > 1 zooms in. Proportional to the scroll
 * distance so touchpads zoom smoothly and mouse wheels by a notch, and capped
 * so a single huge event cannot jump across the whole range.
 */
export function wheelZoomFactor(deltaY: number, deltaMode = 0): number {
  const px = deltaY * (DELTA_UNIT[deltaMode] ?? 1);
  if (!Number.isFinite(px)) return 1;
  return Math.max(0.5, Math.min(2, Math.exp(-px * ZOOM_PER_PIXEL)));
}

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Clamps one axis of the camera position so the office, spanning [lo, hi] in
 * scene units, keeps a meaningful overlap with a screen of the given size: at
 * least half of the office, or half of the screen when zoomed in further.
 */
function clampAxis(pos: number, lo: number, hi: number, scale: number, screen: number): number {
  const keep = Math.min(((hi - lo) * scale) / 2, screen / 2);
  const min = keep - hi * scale;
  const max = screen - keep - lo * scale;
  return Math.max(min, Math.min(max, pos));
}

/** Keeps the office from being dragged off-screen. */
export function clampPan(
  pos: { x: number; y: number },
  office: Box,
  scale: number,
  screen: { width: number; height: number },
): { x: number; y: number } {
  return {
    x: clampAxis(pos.x, office.left, office.right, scale, screen.width),
    y: clampAxis(pos.y, office.top, office.bottom, scale, screen.height),
  };
}

/** Camera position that puts a scene point in the middle of the screen. */
export function centreOn(
  point: { x: number; y: number },
  scale: number,
  screen: { width: number; height: number },
): { x: number; y: number } {
  return { x: screen.width / 2 - point.x * scale, y: screen.height / 2 - point.y * scale };
}

/** A stable identity for a speech line, to tell a new line from the same one re-sent. */
export function lineKey(line: Line | null | undefined): string {
  if (!line) return '';
  if (!line.params) return line.key;
  let key = line.key;
  for (const name of Object.keys(line.params).sort()) key += `|${name}=${line.params[name]}`;
  return key;
}
