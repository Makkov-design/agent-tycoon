import { applyPatch } from '@agent-tycoon/shared';
import type { ServerMessage, World } from '@agent-tycoon/shared';

/** The world a client would hold after these messages: snapshots replace it, ticks patch it. */
export function lastWorld(messages: ServerMessage[]): World {
  let world: World | null = null;
  for (const m of messages) {
    if (m.type === 'snapshot') world = m.world;
    else if (m.type === 'tick' && world) world = applyPatch(world, m.patch);
  }
  if (!world) throw new Error('no world yet');
  return world;
}
