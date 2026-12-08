import { RELEASE_NOTES } from '../releaseNotes';
import type { ReleaseNote } from '../releaseNotes';

/** The version of this build, from the root package.json (vite.config.ts `define`). */
export const APP_VERSION: string = __APP_VERSION__;

/**
 * The event the desktop app's Help → «Version history» sends the page (apps/desktop/src/main.ts
 * spells the same name).
 */
export const OPEN_HISTORY_EVENT = 'agent-tycoon:version-history';

/** Compares two `x.y.z` versions: negative when `a` is older, 0 when equal, positive when newer. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * What the «What's new» window shows on start, newest first, or null for nothing.
 *
 * - `seen` is the version whose notes the owner last closed. Everything after it up to this
 *   build is shown, so skipping a version still tells what it brought.
 * - Without `seen`, an interface that has saved preferences before (`returning`) was used by a
 *   version older than this window: it shows this version's notes. A first start shows nothing.
 * - A version without notes (a build from the code between releases) shows nothing.
 */
export function pendingNotes(
  seen: string | null,
  returning: boolean,
  current: string = APP_VERSION,
  notes: readonly ReleaseNote[] = RELEASE_NOTES,
): ReleaseNote[] | null {
  if (seen === null && !returning) return null;
  if (seen !== null && compareVersions(seen, current) >= 0) return null;
  const shown = notes.filter(
    (note) =>
      compareVersions(note.version, current) <= 0 &&
      (seen === null
        ? compareVersions(note.version, current) === 0
        : compareVersions(note.version, seen) > 0),
  );
  return shown[0]?.version === current ? shown : null;
}
