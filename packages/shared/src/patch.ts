/**
 * Structural diffs between two JSON-like values.
 *
 * The server ticks the world several times a second; sending the whole world each time is
 * most of the traffic and most of the client's parsing work. `diff` turns two snapshots into
 * a short list of operations and `applyPatch` replays them on the client, copying only the
 * containers along each changed path (unchanged subtrees keep their identity, so UI code
 * that compares references does not re-render for nothing).
 *
 * Arrays whose elements carry an `id` are aligned by id, so a trimmed log (first entry
 * dropped, new entries appended) costs one splice instead of re-sending every entry.
 */

export type PatchPath = (string | number)[];

export type PatchOp =
  /** Sets an object property or an array element. */
  | { op: 'set'; path: PatchPath; value: unknown }
  /** Removes an object property. */
  | { op: 'del'; path: PatchPath }
  /** `Array.prototype.splice` on the array at `path`. */
  | { op: 'splice'; path: PatchPath; start: number; remove: number; items: unknown[] };

export type Patch = PatchOp[];

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Structural equality of JSON-like values (`undefined` and a missing key count as equal). */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  if (isObject(a)) {
    if (!isObject(b)) return false;
    for (const key in a) if (a[key] !== undefined && !(key in b)) return false;
    for (const key in b) if (!deepEqual(a[key], b[key])) return false;
    return true;
  }
  return Number.isNaN(a) && Number.isNaN(b);
}

/** The ops that turn `prev` into `next`; empty when they are structurally equal. */
export function diff(prev: unknown, next: unknown): Patch {
  const out: Patch = [];
  diffInto(prev, next, [], out);
  return out;
}

function diffInto(prev: unknown, next: unknown, path: PatchPath, out: Patch): void {
  if (prev === next) return;
  if (Array.isArray(prev) && Array.isArray(next)) {
    diffArrays(prev, next, path, out);
    return;
  }
  if (isObject(prev) && isObject(next)) {
    for (const key in prev) {
      if (!(key in next) && prev[key] !== undefined) out.push({ op: 'del', path: [...path, key] });
    }
    for (const key in next) {
      const value = next[key];
      if (!(key in prev)) {
        if (value !== undefined) out.push({ op: 'set', path: [...path, key], value });
        continue;
      }
      diffInto(prev[key], value, [...path, key], out);
    }
    return;
  }
  if (Number.isNaN(prev) && Number.isNaN(next)) return;
  out.push({ op: 'set', path, value: next });
}

function idOf(value: unknown): string | number | undefined {
  if (!isObject(value)) return undefined;
  const id = value.id;
  return typeof id === 'string' || typeof id === 'number' ? id : undefined;
}

/** True when every element of both arrays is an object with an id: they can be aligned by it. */
function keyed(prev: unknown[], next: unknown[]): boolean {
  if (prev.length === 0 && next.length === 0) return false;
  return prev.every((v) => idOf(v) !== undefined) && next.every((v) => idOf(v) !== undefined);
}

function diffArrays(prev: unknown[], next: unknown[], path: PatchPath, out: Patch): void {
  if (keyed(prev, next)) {
    diffKeyedArrays(prev, next, path, out);
    return;
  }
  if (prev.length === next.length) {
    for (let i = 0; i < prev.length; i++) diffInto(prev[i], next[i], [...path, i], out);
    return;
  }
  // No ids to align by: keep the equal head and tail, resend the middle.
  const max = Math.min(prev.length, next.length);
  let prefix = 0;
  while (prefix < max && deepEqual(prev[prefix], next[prefix])) prefix++;
  let suffix = 0;
  while (suffix < max - prefix && deepEqual(prev[prev.length - 1 - suffix], next[next.length - 1 - suffix]))
    suffix++;
  out.push({
    op: 'splice',
    path,
    start: prefix,
    remove: prev.length - prefix - suffix,
    items: next.slice(prefix, next.length - suffix),
  });
}

/**
 * Elements with the same id in both arrays are matched (the longest run that keeps its order,
 * so a log trimmed at the front and appended at the back costs two splices); everything
 * between two matches is one splice, and matched elements are diffed in place.
 */
function diffKeyedArrays(prev: unknown[], next: unknown[], path: PatchPath, out: Patch): void {
  const position = new Map<string | number, number>();
  for (let i = prev.length - 1; i >= 0; i--) position.set(idOf(prev[i])!, i);
  const pairs = longestOrderedMatch(next.map((v) => position.get(idOf(v)!) ?? -1));
  let i = 0; // next unmatched index in prev
  let j = 0; // next unmatched index in next
  const gap = (iEnd: number, jEnd: number) => {
    if (iEnd > i || jEnd > j)
      out.push({ op: 'splice', path, start: j, remove: iEnd - i, items: next.slice(j, jEnd) });
  };
  for (const [pi, pj] of pairs) {
    gap(pi, pj);
    diffInto(prev[pi], next[pj], [...path, pj], out);
    i = pi + 1;
    j = pj + 1;
  }
  gap(prev.length, next.length);
}

/**
 * Pairs `[indexInPrev, indexInNext]` of the longest strictly increasing subsequence of
 * `seq` (entries below 0 are unmatched). Patience sorting, O(n log n).
 */
function longestOrderedMatch(seq: number[]): [number, number][] {
  const tails: number[] = []; // index in seq of the smallest tail of a run of each length
  const back = new Array<number>(seq.length).fill(-1);
  for (let j = 0; j < seq.length; j++) {
    const value = seq[j]!;
    if (value < 0) continue;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (seq[tails[mid]!]! < value) lo = mid + 1;
      else hi = mid;
    }
    back[j] = lo > 0 ? tails[lo - 1]! : -1;
    tails[lo] = j;
  }
  const pairs: [number, number][] = [];
  for (let j = tails.length > 0 ? tails[tails.length - 1]! : -1; j >= 0; j = back[j]!)
    pairs.push([seq[j]!, j]);
  return pairs.reverse();
}

/**
 * Returns `base` with `patch` applied. Containers on a changed path are shallow-copied once;
 * everything else is shared with `base`, which itself is never mutated.
 */
export function applyPatch<T>(base: T, patch: Patch): T {
  if (patch.length === 0) return base;
  const copied = new WeakSet<object>();
  let root: unknown = base;
  const own = (value: unknown): JsonObject | unknown[] => {
    if (Array.isArray(value)) {
      if (copied.has(value)) return value;
      const copy = value.slice();
      copied.add(copy);
      return copy;
    }
    if (isObject(value)) {
      if (copied.has(value)) return value;
      const copy = { ...value };
      copied.add(copy);
      return copy;
    }
    throw new PatchError(`cannot descend into ${typeof value}`);
  };
  for (const op of patch) {
    if (op.path.length === 0) {
      if (op.op === 'set') root = op.value;
      else if (op.op === 'splice') {
        const target = own(root);
        if (!Array.isArray(target)) throw new PatchError('splice on a non-array');
        target.splice(op.start, op.remove, ...op.items);
        root = target;
      } else throw new PatchError('del needs a path');
      continue;
    }
    root = own(root);
    let container = root as JsonObject | unknown[];
    for (let i = 0; i < op.path.length - 1; i++) {
      const key = op.path[i]!;
      const child = own((container as JsonObject)[key as string]);
      (container as JsonObject)[key as string] = child;
      container = child;
    }
    const last = op.path[op.path.length - 1]!;
    switch (op.op) {
      case 'set':
        (container as JsonObject)[last as string] = op.value;
        break;
      case 'del':
        delete (container as JsonObject)[last as string];
        break;
      case 'splice': {
        const target = own((container as JsonObject)[last as string]);
        if (!Array.isArray(target)) throw new PatchError(`splice on a non-array at ${op.path.join('.')}`);
        target.splice(op.start, op.remove, ...op.items);
        (container as JsonObject)[last as string] = target;
        break;
      }
    }
  }
  return root as T;
}

export class PatchError extends Error {
  override name = 'PatchError';
}
