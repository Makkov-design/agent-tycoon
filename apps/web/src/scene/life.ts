/**
 * How people behave in the office, apart from drawing them: where each one wants to be,
 * what they do there (the pose), the pastimes of idle people, walking along a path,
 * keeping speech bubbles off each other and picking someone under the pointer. Plain
 * functions over the actors, so each can be tested without a renderer.
 */
import type { Agent, AttentionItem, Silence } from '@agent-tycoon/shared';
import type { Anim, Character, Need } from './character';
import type { SpeechBubble } from './bubble';
import { depth, isBlocked, toScreen } from './iso';
import type { GridPoint, IdleKind, OfficePlan } from './iso';
import { snap } from './pixel';

/** Tiles per second. */
export const WALK_SPEED = 2.4;
/** Idle people stretch their legs now and then: how long they sit still first, and for how long they roam. */
export const WANDER_AFTER = 14;
export const WANDER_FOR = 9;

/** What an idle person does with their time, and where. */
export type PastimeKind = IdleKind | 'lounge' | 'phone' | 'nap' | 'stretch' | 'chat';

export interface Pastime {
  kind: PastimeKind;
  spot: GridPoint;
  until: number;
  /** Which way to face there: +1 towards +x (screen right), -1 towards +y (screen left). */
  face: 1 | -1;
}

/** One person on stage: their figure, their bubble and where they are going. */
export interface Actor {
  id: string;
  char: Character;
  bubble: SpeechBubble;
  pos: { x: number; y: number };
  path: GridPoint[];
  target: GridPoint;
  /** The last speech line shown, by reference and by content, to spot a new one cheaply. */
  sayRef: Agent['say'];
  sayKey: string;
  cheerUntil: number;
  /** Seconds the agent has been idle at the desk; after a while they find something to do. */
  idleFor: number;
  wander: Pastime | null;
  codeSeed: number;
  /** Scene time of the next "z" while napping. */
  napAt: number;
  /** Where the bubble sits before neighbours push it up. */
  bubbleY: number;
  /** Fired or deleted: walking to the door, gone when it is reached. */
  leaving: boolean;
  /** Waiting outside until this scene time, then coming in through the door (a move-in). */
  enterAt: number;
}

/** Between 22:00 and 06:00 (the computer's own time) an idle agent dozes off rather than wanders. */
export function isNight(minutes: number): boolean {
  const hour = (((minutes % 1440) + 1440) % 1440) / 60;
  return hour >= 22 || hour < 6;
}

const tileKey = (p: GridPoint) => `${p.x},${p.y}`;

/** The seat of the agent's desk (desk indexes past the plan wrap round, defensively). */
export function seatOf(plan: OfficePlan, agent: Agent): GridPoint {
  return plan.desks[agent.deskIndex % plan.desks.length]!.seat;
}

/**
 * The badges of the needs-you list (`attentionItems`): «?» for someone who waits for an
 * answer or a decision, «!» for someone whose work is stuck, nothing for work that is only
 * ready to look at, or for an item with no agent (a pause). Stuck wins over a question.
 */
export function needsOf(items: readonly AttentionItem[]): Map<string, Need> {
  const needs = new Map<string, Need>();
  for (const item of items) {
    if (!item.agentId || item.urgency === 'look') continue;
    const need: Need = item.urgency === 'stuck' ? 'stuck' : 'ask';
    if (needs.get(item.agentId) !== 'stuck') needs.set(item.agentId, need);
  }
  return needs;
}

/**
 * Tiles to stand on beside someone, in order of preference: behind their chair (they face +x,
 * towards the desk), then to either side of it, then the corners behind.
 */
const BESIDE = [
  [-1, 0],
  [0, 1],
  [0, -1],
  [-1, 1],
  [-1, -1],
] as const;

/**
 * Where to stand by someone at `at` (the founder by the agent whose work waits, milestone
 * 27): the first free tile of `BESIDE` that is neither furniture nor a seat, and the way to
 * face them from there; null when every one is taken.
 */
export function besideOf(plan: OfficePlan, at: GridPoint): { tile: GridPoint; face: 1 | -1 } | null {
  const seats = new Set([...plan.desks, plan.founder].map((d) => tileKey(d.seat)));
  for (const [dx, dy] of BESIDE) {
    const tile = { x: at.x + dx, y: at.y + dy };
    if (isBlocked(plan, tile.x, tile.y) || seats.has(tileKey(tile))) continue;
    // Screen-space x of +x is right, +y is left: towards them is -dx + dy.
    return { tile, face: dy - dx >= 0 ? 1 : -1 };
  }
  return null;
}

/** Where the agent wants to be now; `index` spreads people sharing a spot over its tiles. */
export function spotFor(
  plan: OfficePlan,
  actor: Actor,
  agent: Agent,
  index: number,
  time: number,
): GridPoint {
  switch (agent.activity) {
    case 'coffee':
      return plan.coffeeSpots[index % plan.coffeeSpots.length]!;
    case 'meeting':
      return plan.boardSpots[index % plan.boardSpots.length]!;
    case 'idle':
      return actor.wander && time < actor.wander.until ? actor.wander.spot : seatOf(plan, agent);
    default:
      return seatOf(plan, agent);
  }
}

export interface WanderContext {
  plan: OfficePlan;
  /** Everyone on stage, the actor included; a one-shot iterator will do. */
  actors: Iterable<Actor>;
  time: number;
  /** It is night where the player is: a nap rather than a walk. */
  night: boolean;
  random?: () => number;
}

/** Idle agents leave the desk for a lounge spot once in a while, so the office never freezes. */
export function planWander(actor: Actor, agent: Agent, dt: number, ctx: WanderContext): void {
  const random = ctx.random ?? Math.random;
  if (agent.activity !== 'idle' || agent.taskId) {
    actor.idleFor = 0;
    actor.wander = null;
    return;
  }
  if (actor.wander) {
    if (ctx.time >= actor.wander.until) {
      actor.wander = null;
      actor.idleFor = 0;
    }
    return;
  }
  actor.idleFor += dt;
  if (actor.idleFor < WANDER_AFTER) return;
  const { plan } = ctx;
  // Walked twice below: a Map's values() can only be walked once.
  const actors = [...ctx.actors];
  const seat = seatOf(plan, agent);
  const until = (seconds: number) => ctx.time + seconds + random() * 6;
  // Nothing to do late at night: a nap at the desk (driven by the time of day, not a stat).
  if (ctx.night) {
    actor.wander = { kind: 'nap', spot: seat, until: until(10), face: 1 };
    return;
  }
  const taken = new Set<string>();
  for (const a of actors) if (a.wander) taken.add(tileKey(a.wander.spot));
  const seats = new Set([...plan.desks, plan.founder].map((d) => tileKey(d.seat)));
  type Option = Omit<Pastime, 'until'> & { partner?: Actor };
  const options: Option[] = [];
  for (const spot of plan.loungeSpots) {
    if (taken.has(tileKey(spot))) continue;
    options.push({ kind: 'lounge', spot, face: -1 }, { kind: 'phone', spot, face: 1 });
  }
  for (const s of plan.idleSpots) {
    if (!taken.has(tileKey(s.tile))) options.push({ kind: s.kind, spot: s.tile, face: s.face });
  }
  // A chat: join someone already loitering, on a free tile next to them, facing each other.
  for (const other of actors) {
    const w = other.wander;
    if (other === actor || !w || (w.kind !== 'lounge' && w.kind !== 'chat') || other.path.length > 0)
      continue;
    for (const [dx, dy] of [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ] as const) {
      const spot = { x: w.spot.x + dx, y: w.spot.y + dy };
      const k = tileKey(spot);
      if (isBlocked(plan, spot.x, spot.y) || taken.has(k) || seats.has(k)) continue;
      options.push({ kind: 'chat', spot, face: dy - dx > 0 ? 1 : -1, partner: other });
      break;
    }
  }
  options.push({ kind: 'stretch', spot: seat, face: 1 });
  const pick = options[Math.floor(random() * options.length)]!;
  actor.wander = {
    kind: pick.kind,
    spot: pick.spot,
    face: pick.face,
    until: until(pick.kind === 'stretch' ? 2 : WANDER_FOR),
  };
  if (pick.partner?.wander) {
    const w = pick.partner.wander;
    pick.partner.wander = {
      ...w,
      kind: 'chat',
      face: pick.face === 1 ? -1 : 1,
      until: Math.max(w.until, actor.wander.until),
    };
  }
}

/** One step along the actor's path; true while there is still a path to walk. */
export function stepAlong(actor: Actor, dt: number): boolean {
  const next = actor.path[0];
  if (!next) return false;
  const dx = next.x - actor.pos.x;
  const dy = next.y - actor.pos.y;
  const dist = Math.hypot(dx, dy);
  const step = WALK_SPEED * dt;
  if (dist <= step) {
    actor.pos = { x: next.x, y: next.y };
    actor.path.shift();
  } else {
    actor.pos.x += (dx / dist) * step;
    actor.pos.y += (dy / dist) * step;
  }
  // Screen-space x of +x is right, +y is left.
  actor.char.face(Math.sign(dx - dy) || 1);
  return true;
}

/** What someone who has arrived does: the animation, whether they sit, which way they face. */
export interface Pose {
  anim: Anim;
  seated: boolean;
  /** Null keeps the way they already face. */
  face: 1 | -1 | null;
}

/**
 * The pose of an agent standing or sitting at their spot (not walking). A run gone quiet
 * (decision 57) shows at the desk: thinking while it is `quiet`, a nap once it looks `asleep`.
 */
export function poseFor(actor: Actor, agent: Agent, time: number, silence: Silence | null = null): Pose {
  switch (agent.activity) {
    case 'working':
    case 'reviewing':
      if (silence === 'asleep') return { anim: 'nap', seated: true, face: 1 };
      if (silence === 'quiet') return { anim: 'think', seated: true, face: 1 };
      return { anim: 'type', seated: true, face: 1 };
    case 'thinking':
      if (silence === 'asleep') return { anim: 'nap', seated: true, face: 1 };
      return { anim: 'think', seated: true, face: 1 };
    case 'waiting':
      // Waiting for the owner's answer: at the desk, but not working.
      return { anim: 'think', seated: true, face: 1 };
    case 'coffee':
      return { anim: 'coffee', seated: false, face: 1 };
    case 'meeting':
      return { anim: 'point', seated: false, face: -1 };
  }
  const w = actor.wander;
  if (!w) return { anim: 'sit', seated: true, face: 1 };
  switch (w.kind) {
    case 'nap':
      return { anim: 'nap', seated: true, face: w.face };
    case 'stretch':
      return { anim: 'cheer', seated: false, face: w.face };
    case 'cooler':
      return { anim: 'coffee', seated: false, face: w.face };
    case 'shelf':
      return { anim: 'read', seated: false, face: w.face };
    case 'phone':
      return { anim: 'phone', seated: false, face: w.face };
    case 'chat':
      return {
        anim: Math.sin(time * 1.1 + actor.codeSeed) > 0.3 ? 'point' : 'idle',
        seated: false,
        face: w.face,
      };
    default:
      return { anim: 'idle', seated: false, face: w.face };
  }
}

/** Puts the character and its bubble on the actor's tile. */
export function place(actor: Actor, seated: boolean): void {
  const p = toScreen(actor.pos.x + 0.5, actor.pos.y + 0.5);
  // On the art-pixel grid, like the furniture: a walk goes a whole pixel at a time.
  const x = snap(p.sx);
  const y = snap(p.sy + (seated ? -7 : 0));
  actor.char.position.set(x, y);
  actor.char.zIndex = depth(actor.pos.x, actor.pos.y) + 2;
  actor.bubbleY = y - 68;
  actor.bubble.position.set(x, actor.bubbleY - actor.bubble.lift);
}

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Where the actor's name tag (with its «?»/«!») is drawn, in scene units; null while it is not shown. */
export function tagBox(actor: Actor): Box | null {
  const tag = actor.char.nameTag as Actor['char']['nameTag'] | undefined;
  if (!tag || !actor.char.visible || !tag.visible) return null;
  const { x, y } = actor.char.position;
  const left = x + tag.x - tag.anchor.x * tag.width;
  const top = y + tag.y - tag.anchor.y * tag.height;
  const box = { left, right: left + tag.width, top, bottom: top + tag.height };
  // The «?» or «!» beside the name counts as part of it: bubbles keep off it too.
  const badge = actor.char.needBadge as Actor['char']['needBadge'] | undefined;
  if (!badge?.visible) return box;
  const bLeft = x + badge.x - badge.anchor.x * badge.width;
  const bTop = y + badge.y - badge.anchor.y * badge.height;
  return {
    left: Math.min(box.left, bLeft),
    right: Math.max(box.right, bLeft + badge.width),
    top: Math.min(box.top, bTop),
    bottom: Math.max(box.bottom, bTop + badge.height),
  };
}

/**
 * Keeps speech bubbles off each other and off other people's name tags: the bubble in
 * front stays, the ones behind are lifted until nothing they would cover is under them.
 * Lifts are recomputed every call from the base positions. True when any bubble moved.
 */
export function spreadBubbles(actors: Iterable<Actor>): boolean {
  const all = [...actors];
  const shown = all.filter((a) => a.bubble.visible);
  shown.sort((p, q) => q.bubbleY - p.bubbleY);
  const tags: { owner: Actor; box: Box }[] = [];
  if (shown.length > 0) {
    for (const a of all) {
      const box = tagBox(a);
      if (box) tags.push({ owner: a, box });
    }
  }
  const placed: Box[] = [];
  let moved = false;
  for (const b of shown) {
    const { w, h } = b.bubble.size;
    const left = b.bubble.position.x - w / 2 - 3;
    const right = b.bubble.position.x + w / 2 + 3;
    let lift = 0;
    // Each pass lifts the bubble over the lowest thing it still covers; it only goes up,
    // so a few passes settle it.
    for (let pass = 0; pass < 12; pass++) {
      const bottom = b.bubbleY - lift;
      const top = bottom - h;
      let over: number | null = null;
      const check = (box: Box) => {
        if (box.right <= left || box.left >= right) return;
        if (bottom > box.top && top < box.bottom) over = Math.max(over ?? -Infinity, b.bubbleY - box.top + 4);
      };
      for (const box of placed) check(box);
      for (const t of tags) if (t.owner !== b) check(t.box);
      if (over === null) break;
      lift = over;
    }
    if (lift !== b.bubble.lift) moved = true;
    b.bubble.lift = lift;
    b.bubble.position.y = b.bubbleY - lift;
    placed.push({ left, right, top: b.bubbleY - lift - h, bottom: b.bubbleY - lift });
  }
  return moved;
}

/** Where a chip about this person floats: over their bubble when one is showing, else over the head. */
export function chipAt(actor: Actor): { x: number; y: number } {
  const { x, y } = actor.char.position;
  if (!actor.bubble.visible) return { x, y: y - 72 };
  return { x, y: Math.min(y - 72, actor.bubble.position.y - actor.bubble.size.h - 12) };
}

/** The person nearest to `local` (scene units) within a click's reach, or null. */
export function pickActor(actors: Iterable<Actor>, local: { x: number; y: number }): Actor | null {
  let best: Actor | null = null;
  let bestDist = 28;
  for (const actor of actors) {
    const dx = local.x - actor.char.position.x;
    const dy = local.y - (actor.char.position.y - 25);
    const d = Math.hypot(dx, dy * 0.8);
    if (d < bestDist) {
      bestDist = d;
      best = actor;
    }
  }
  return best;
}
