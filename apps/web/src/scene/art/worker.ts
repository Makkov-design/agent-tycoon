/**
 * The paint worker: paints the room and the furniture off the main thread while the
 * renderer starts (see `../prepaint.ts`). Each drawing goes back as soon as it is done,
 * its bytes moved rather than copied.
 */
import { paintRequest } from './registry';
import type { PaintReply, PaintRequest } from './protocol';

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<PaintRequest>) => void) | null;
  postMessage(message: PaintReply, transfer: Transferable[]): void;
};

// The scene asks only for what it does not hold (and may ask again for a room it let go),
// so every request is painted in full and every drawing asked for gets its reply.
scope.onmessage = (e) =>
  paintRequest(e.data, new Set(), (reply) => scope.postMessage(reply, [reply.bytes.buffer]));
