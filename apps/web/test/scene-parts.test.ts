import { afterEach, describe, expect, it, vi } from 'vitest';
import { Container } from 'pixi.js';
import { createWorld } from '@agent-tycoon/shared';
import type { Agent } from '@agent-tycoon/shared';
import { FrameClock, GOVERNOR_WINDOW, MAX_STEP } from '../src/scene/loop';
import { CameraRig, officeBox } from '../src/scene/camera';
import {
  WANDER_AFTER,
  isNight,
  pickActor,
  place,
  planWander,
  poseFor,
  spotFor,
  spreadBubbles,
  stepAlong,
} from '../src/scene/life';
import type { Actor } from '../src/scene/life';
import { makePlan } from '../src/scene/iso';

afterEach(() => {
  vi.restoreAllMocks();
});

/** Drives `performance.now()` by hand. */
function fakeNow(start = 1000) {
  let now = start;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  return {
    advance(ms: number) {
      now += ms;
    },
  };
}

describe('frame clock', () => {
  it('draws every tick while active and at the idle rate otherwise', () => {
    const time = fakeNow();
    const clock = new FrameClock();
    clock.wake(1);
    let drawn = 0;
    for (let i = 0; i < 30; i++) {
      time.advance(1000 / 60);
      if (clock.tick(1000 / 60, 10)) drawn++;
    }
    expect(drawn).toBe(30);
    time.advance(1000);
    drawn = 0;
    for (let i = 0; i < 60; i++) {
      time.advance(1000 / 60);
      if (clock.tick(1000 / 60, 10)) drawn++;
    }
    expect(drawn).toBeGreaterThanOrEqual(9);
    expect(drawn).toBeLessThanOrEqual(11);
  });

  it('hands skipped time to the next frame, but never more than one step', () => {
    const time = fakeNow();
    const clock = new FrameClock();
    clock.tick(16, 10);
    time.advance(50);
    expect(clock.tick(50, 10)).toBeNull();
    time.advance(60);
    // 110 ms piled up, capped at one step.
    expect(clock.tick(60, 10)).toEqual({ dt: MAX_STEP, active: false });
    time.advance(3_600_000);
    expect(clock.tick(3_600_000, 10)?.dt).toBe(MAX_STEP);
  });

  it('asks for a lower tier only after a full window of slow frames', () => {
    const clock = new FrameClock();
    for (let i = 0; i < GOVERNOR_WINDOW - 1; i++) expect(clock.measure(30)).toBe(false);
    expect(clock.measure(30)).toBe(true);
    for (let i = 0; i < GOVERNOR_WINDOW; i++) expect(clock.measure(2)).toBe(false);
    for (let i = 0; i < GOVERNOR_WINDOW - 10; i++) clock.measure(30);
    clock.resetCosts();
    for (let i = 0; i < GOVERNOR_WINDOW - 1; i++) expect(clock.measure(30)).toBe(false);
  });
});

describe('camera rig', () => {
  const plan = makePlan(2);
  const screen = { width: 800, height: 600 };
  const rig = () => new CameraRig(new Container(), () => screen);

  it('fits the whole room in the middle of the view', () => {
    const cam = rig();
    cam.fit(plan);
    const box = officeBox(plan);
    const left = cam.view.toGlobal({ x: box.left, y: box.top });
    const right = cam.view.toGlobal({ x: box.right, y: box.bottom });
    expect(left.x).toBeGreaterThanOrEqual(0);
    expect(right.x).toBeLessThanOrEqual(screen.width);
    expect(left.y).toBeGreaterThanOrEqual(0);
    expect(right.y).toBeLessThanOrEqual(screen.height);
    expect(Math.abs((left.x + right.x) / 2 - screen.width / 2)).toBeLessThan(1);
  });

  it('does nothing without a view to fit to', () => {
    const cam = new CameraRig(new Container(), () => null);
    cam.fit(plan);
    cam.applyZoom(plan, 2);
    expect(cam.view.scale.x).toBe(1);
    expect(cam.view.position.x).toBe(0);
  });

  it('zooms towards the cursor, keeping the point under it in place', () => {
    const cam = rig();
    cam.fit(plan);
    const at = { x: 600, y: 200 };
    const before = cam.view.toLocal(at);
    expect(cam.wheel(plan, -300, 0, at)).toBe(true);
    expect(cam.targetZoom).toBeGreaterThan(1);
    const after = cam.view.toLocal(at);
    expect(after.x).toBeCloseTo(before.x, 0);
    expect(after.y).toBeCloseTo(before.y, 0);
  });

  it('ignores a sideways swipe and keeps a glide going', () => {
    const cam = rig();
    cam.focus = 'a1';
    expect(cam.wheel(plan, 0, 0, { x: 10, y: 10 })).toBe(false);
    expect(cam.focus).toBe('a1');
  });

  it('pans on a drag and tells a click from a drag', () => {
    const cam = rig();
    cam.fit(plan);
    const start = { x: cam.view.position.x, y: cam.view.position.y };
    cam.pointerDown({ x: 100, y: 100 });
    cam.pointerMove(plan, { x: 102, y: 101 });
    expect(cam.view.position.x).toBe(start.x);
    expect(cam.pointerUp()).toBe(true);
    cam.pointerDown({ x: 100, y: 100 });
    cam.pointerMove(plan, { x: 140, y: 120 });
    expect(cam.view.position.x).toBe(start.x + 40);
    expect(cam.view.position.y).toBe(start.y + 20);
    expect(cam.pointerUp()).toBe(false);
    expect(cam.pointerUp()).toBe(false);
  });

  it('eases the zoom and glides to a target, then lets go of it', () => {
    const cam = rig();
    cam.fit(plan);
    cam.zoomBy(2);
    cam.focus = 'a1';
    const target = { x: 0, y: 200 };
    let moving = true;
    for (let i = 0; i < 600 && moving; i++) moving = cam.update(1 / 60, plan, cam.focus ? target : null);
    expect(cam.userZoom).toBeCloseTo(2, 2);
    expect(cam.focus).toBeNull();
    const centre = cam.view.toGlobal(target);
    expect(centre.x).toBeCloseTo(screen.width / 2, 0);
    expect(centre.y).toBeCloseTo(screen.height / 2, 0);
  });
});

/** An actor with stand-ins for the figure and the bubble. */
function actor(id: string, overrides: Partial<Actor> = {}): Actor {
  const char = {
    position: {
      x: 0,
      y: 0,
      set(x: number, y: number) {
        this.x = x;
        this.y = y;
      },
    },
    zIndex: 0,
    facing: 1,
    face(dir: number) {
      this.facing = dir;
    },
  };
  const bubble = {
    visible: false,
    lift: 0,
    size: { w: 60, h: 30 },
    position: {
      x: 0,
      y: 0,
      set(x: number, y: number) {
        this.x = x;
        this.y = y;
      },
    },
  };
  return {
    id,
    char: char as unknown as Actor['char'],
    bubble: bubble as unknown as Actor['bubble'],
    pos: { x: 2, y: 2 },
    path: [],
    target: { x: 2, y: 2 },
    sayRef: null,
    sayKey: '',
    cheerUntil: 0,
    idleFor: 0,
    wander: null,
    codeSeed: 0,
    napAt: 0,
    bubbleY: 0,
    leaving: false,
    enterAt: 0,
    ...overrides,
  };
}

function agent(overrides: Partial<Agent> = {}): Agent {
  return {
    ...createWorld({ seed: 3 }).agents[0]!,
    activity: 'idle',
    taskId: null,
    deskIndex: 0,
    ...overrides,
  };
}

describe('office life', () => {
  const plan = makePlan(3);

  it('tells night from day by the time of day', () => {
    expect(isNight(23 * 60)).toBe(true);
    expect(isNight(5 * 60 + 59)).toBe(true);
    expect(isNight(6 * 60)).toBe(false);
    expect(isNight(12 * 60 + 1440 * 3)).toBe(false);
    expect(isNight(-60)).toBe(true);
  });

  it('sends people where their activity is, spreading a queue over its tiles', () => {
    const a = actor('a');
    expect(spotFor(plan, a, agent({ activity: 'working' }), 0, 0)).toEqual(plan.desks[0]!.seat);
    expect(spotFor(plan, a, agent({ activity: 'coffee' }), 1, 0)).toEqual(plan.coffeeSpots[1]);
    expect(spotFor(plan, a, agent({ activity: 'meeting' }), 0, 0)).toEqual(plan.boardSpots[0]);
    a.wander = { kind: 'lounge', spot: { x: 7, y: 5 }, until: 10, face: -1 };
    expect(spotFor(plan, a, agent(), 0, 5)).toEqual({ x: 7, y: 5 });
    expect(spotFor(plan, a, agent(), 0, 11)).toEqual(plan.desks[0]!.seat);
  });

  it('naps at the desk at night once idle long enough, and never while busy', () => {
    const a = actor('a');
    const ctx = { plan, actors: [a], time: 0, night: true, random: () => 0 };
    planWander(a, agent(), WANDER_AFTER - 1, ctx);
    expect(a.wander).toBeNull();
    planWander(a, agent(), 2, ctx);
    expect(a.wander?.kind).toBe('nap');
    expect(a.wander?.spot).toEqual(plan.desks[0]!.seat);
    planWander(a, agent({ taskId: 't1' }), 1, ctx);
    expect(a.wander).toBeNull();
    expect(a.idleFor).toBe(0);
  });

  it('joins someone loitering for a chat, the two facing each other', () => {
    const other = actor('b', { wander: { kind: 'lounge', spot: { x: 7, y: 5 }, until: 50, face: -1 } });
    const a = actor('a', { idleFor: WANDER_AFTER });
    // Each option gets an equal share of [0, 1); the chat is the one before the last.
    let pick = 0;
    const random = () => pick;
    const options = () => {
      const probe = actor('p', { idleFor: WANDER_AFTER });
      const seen: string[] = [];
      for (let i = 0; i < 40; i++) {
        pick = i / 40;
        probe.wander = null;
        probe.idleFor = WANDER_AFTER;
        // The scene passes its Map's values(), an iterator that can be walked only once.
        const actors = new Map([
          ['p', probe],
          ['b', other],
        ]).values();
        planWander(probe, agent(), 0, { plan, actors, time: 0, night: false, random });
        seen.push(probe.wander!.kind);
      }
      return seen;
    };
    const kinds = options();
    expect(kinds).toContain('chat');
    pick = kinds.indexOf('chat') / 40;
    other.wander = { kind: 'lounge', spot: { x: 7, y: 5 }, until: 50, face: -1 };
    planWander(a, agent(), 0, { plan, actors: [a, other], time: 0, night: false, random });
    expect(a.wander?.kind).toBe('chat');
    expect(other.wander?.kind).toBe('chat');
    expect(other.wander?.face).toBe(-(a.wander?.face ?? 0));
    expect(Math.abs(a.wander!.spot.x - 7) + Math.abs(a.wander!.spot.y - 5)).toBe(1);
  });

  it('poses people by what they do', () => {
    const a = actor('a');
    expect(poseFor(a, agent({ activity: 'working' }), 0)).toEqual({ anim: 'type', seated: true, face: 1 });
    expect(poseFor(a, agent({ activity: 'meeting' }), 0)).toEqual({ anim: 'point', seated: false, face: -1 });
    expect(poseFor(a, agent(), 0)).toEqual({ anim: 'sit', seated: true, face: 1 });
    a.wander = { kind: 'nap', spot: { x: 0, y: 0 }, until: 9, face: -1 };
    expect(poseFor(a, agent(), 0)).toEqual({ anim: 'nap', seated: true, face: -1 });
    a.wander = { kind: 'shelf', spot: { x: 0, y: 0 }, until: 9, face: 1 };
    expect(poseFor(a, agent(), 0).anim).toBe('read');
  });

  it('shows a run gone quiet at the desk: thinking, then a nap (decision 57)', () => {
    const a = actor('a');
    expect(poseFor(a, agent({ activity: 'working' }), 0, 'quiet')).toEqual({
      anim: 'think',
      seated: true,
      face: 1,
    });
    expect(poseFor(a, agent({ activity: 'working' }), 0, 'asleep')).toEqual({
      anim: 'nap',
      seated: true,
      face: 1,
    });
    expect(poseFor(a, agent({ activity: 'reviewing' }), 0, 'asleep').anim).toBe('nap');
    expect(poseFor(a, agent({ activity: 'thinking' }), 0, 'quiet').anim).toBe('think');
    // Silence belongs to a run: someone off a run keeps their own pose.
    expect(poseFor(a, agent({ activity: 'coffee' }), 0, 'asleep').anim).toBe('coffee');
    expect(poseFor(a, agent(), 0, 'asleep').anim).toBe('sit');
  });

  it('walks a path tile by tile, facing the way it goes', () => {
    const a = actor('a', {
      pos: { x: 0, y: 0 },
      path: [
        { x: 1, y: 0 },
        { x: 1, y: 1 },
      ],
    });
    const facing = () => (a.char as unknown as { facing: number }).facing;
    expect(stepAlong(a, 0.1)).toBe(true);
    expect(a.pos.x).toBeCloseTo(0.24);
    expect(facing()).toBe(1);
    while (stepAlong(a, 0.1)) {
      /* walk on */
    }
    expect(a.pos).toEqual({ x: 1, y: 1 });
    expect(facing()).toBe(-1);
  });

  it('lifts the bubble behind off the one in front', () => {
    const front = actor('f', { pos: { x: 5, y: 9 } });
    const back = actor('b', { pos: { x: 5, y: 8 } });
    for (const a of [front, back]) {
      place(a, false);
      a.bubble.visible = true;
    }
    expect(spreadBubbles([back, front])).toBe(true);
    expect(front.bubble.lift).toBe(0);
    expect(back.bubble.lift).toBeGreaterThan(0);
    expect(back.bubble.position.y).toBeLessThan(front.bubble.position.y - front.bubble.size.h);
    // Nothing moves on a second pass.
    expect(spreadBubbles([back, front])).toBe(false);
  });

  it('picks the nearest person within reach of a click', () => {
    const a = actor('a');
    const b = actor('b');
    a.char.position.set(0, 0);
    b.char.position.set(40, 0);
    expect(pickActor([a, b], { x: 30, y: -25 })?.id).toBe('b');
    expect(pickActor([a, b], { x: 200, y: 200 })).toBeNull();
  });
});
