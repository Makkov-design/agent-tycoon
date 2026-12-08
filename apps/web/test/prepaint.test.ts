import { describe, expect, it, vi } from 'vitest';
import { PixelCanvas } from '../src/scene/art/canvas';
import type { PaintReply, PaintRequest } from '../src/scene/art/protocol';
import { PROPS, floorKey, paintRequest, propKey, wallsKey } from '../src/scene/art/registry';
import { makePlan } from '../src/scene/iso';
import { Prepaint } from '../src/scene/prepaint';
import { CLASSIC, NEON } from '../src/scene/themes';
import type { OfficeTheme } from '../src/scene/themes';

const C = CLASSIC;
/** The names the worker sends the furniture under in theme `t`. */
const propKeys = (t: OfficeTheme) => Object.keys(PROPS).map((name) => propKey(name, t));

/** A worker stand-in: records what it is asked and replies when the test says so. */
function fakeWorker() {
  const asked: PaintRequest[] = [];
  const worker = {
    onmessage: null as ((e: MessageEvent<PaintReply>) => void) | null,
    onerror: null as (() => void) | null,
    postMessage: (m: PaintRequest) => asked.push(m),
    terminate: vi.fn(),
  };
  const reply = (key: string) =>
    worker.onmessage!({
      data: { key, left: -1, top: -2, width: 2, height: 1, bytes: new Uint8Array(8).fill(9) },
    } as MessageEvent<PaintReply>);
  return { worker, asked, reply, spawn: () => worker as unknown as Worker };
}

const canvas = () => {
  const c = new PixelCanvas(0, 0, 2, 2);
  c.rect(0, 0, 2, 2, 0x336699);
  return c;
};

describe('Prepaint', () => {
  it('paints on the spot and keeps it when there is no worker', async () => {
    const pre = new Prepaint(() => null);
    pre.request(makePlan(1), C);
    expect(pre.busy).toBe(false);
    await pre.settle(10);
    const paint = vi.fn(canvas);
    const a = pre.drawing('thing', paint);
    expect(pre.drawing('thing', paint)).toBe(a);
    expect(paint).toHaveBeenCalledTimes(1);
    expect(a.width).toBe(2);
  });

  it('asks the worker for a room once, and the furniture once, and uses what it sends', async () => {
    const plan = makePlan(1);
    const fake = fakeWorker();
    const pre = new Prepaint(fake.spawn);
    pre.request(plan, C);
    pre.request(plan, C);
    expect(fake.asked).toEqual([{ plans: [plan], props: true, theme: 'classic' }]);
    expect(pre.busy).toBe(true);
    let settled = false;
    const waiting = pre.settle(60_000).then(() => (settled = true));
    for (const key of [floorKey(plan, C), wallsKey(plan, C), ...propKeys(C)]) fake.reply(key);
    await waiting;
    expect(settled).toBe(true);
    const paint = vi.fn(canvas);
    const floor = pre.drawing(floorKey(plan, C), paint);
    expect(paint).not.toHaveBeenCalled();
    expect([floor.left, floor.top, floor.width, floor.height]).toEqual([-1, -2, 2, 1]);
    expect(pre.prop('chair', C).rgba()[0]).toBe(9);
    // Another room: only the room is asked for, the furniture is in hand.
    const studio = makePlan(3);
    pre.request(studio, C);
    expect(fake.asked[1]).toEqual({ plans: [studio], props: false, theme: 'classic' });
    // Another theme: the room and its furniture in it, under names of their own.
    pre.request(studio, NEON);
    expect(fake.asked[2]).toEqual({ plans: [studio], props: true, theme: 'neon' });
    expect(floorKey(studio, NEON)).not.toBe(floorKey(studio, C));
    expect(propKey('chair', NEON)).not.toBe(propKey('chair', C));
  });

  it('asks the worker again for a room it let go, and stops waiting when it arrives', async () => {
    const fake = fakeWorker();
    const pre = new Prepaint(fake.spawn);
    const garage = makePlan(1);
    const studio = makePlan(3);
    const answer = () => {
      const asked = fake.asked.at(-1)!;
      for (const plan of asked.plans)
        for (const key of [floorKey(plan, C), wallsKey(plan, C)]) fake.reply(key);
      if (asked.props) for (const key of propKeys(C)) fake.reply(key);
    };
    pre.request(garage, C);
    answer();
    pre.request(studio, C);
    answer();
    // Back to the garage: its room was let go, so it is asked for again and arrives.
    pre.request(garage, C);
    expect(fake.asked).toHaveLength(3);
    expect(fake.asked[2]).toEqual({ plans: [garage], props: false, theme: 'classic' });
    expect(pre.busy).toBe(true);
    answer();
    expect(pre.busy).toBe(false);
    await pre.settle(60_000);
  });

  it('says whether a room is on its way, so the scene knows whether to wait for it', () => {
    expect(new Prepaint(() => null).request(makePlan(1), C)).toBe(false);
    const fake = fakeWorker();
    const pre = new Prepaint(fake.spawn);
    const garage = makePlan(1);
    expect(pre.request(garage, C)).toBe(true);
    // Asked before and not here yet: still worth waiting for, without asking again.
    expect(pre.request(garage, C)).toBe(true);
    expect(fake.asked).toHaveLength(1);
    fake.reply(floorKey(garage, C));
    expect(pre.request(garage, C)).toBe(true);
    fake.reply(wallsKey(garage, C));
    // Here already, though the furniture is still on its way: nothing to wait for.
    expect(pre.request(garage, C)).toBe(false);
    expect(pre.busy).toBe(true);
    // The furniture of a new theme alone is not a reason to hold the room.
    for (const key of [floorKey(garage, NEON), wallsKey(garage, NEON)]) fake.reply(key);
    expect(pre.request(garage, NEON)).toBe(false);
    expect(fake.asked.at(-1)).toEqual({ plans: [garage], props: true, theme: 'neon' });
  });

  it('keeps only the newest room of each kind', () => {
    const fake = fakeWorker();
    const pre = new Prepaint(fake.spawn);
    const garage = makePlan(1);
    const office = makePlan(2);
    pre.request(garage, C);
    fake.reply(floorKey(garage, C));
    pre.request(office, C);
    fake.reply(floorKey(office, C));
    const paint = vi.fn(canvas);
    pre.drawing(floorKey(garage, C), paint);
    expect(paint).toHaveBeenCalledTimes(1);
  });

  it('stops waiting when the worker fails or takes too long, and paints itself', async () => {
    vi.useFakeTimers();
    try {
      const slow = fakeWorker();
      const pre = new Prepaint(slow.spawn);
      pre.request(makePlan(1), C);
      const late = pre.settle(500);
      vi.advanceTimersByTime(500);
      await late;
    } finally {
      vi.useRealTimers();
    }
    const failing = fakeWorker();
    const pre = new Prepaint(failing.spawn);
    const plan = makePlan(1);
    pre.request(plan, C);
    const waiting = pre.settle(60_000);
    failing.worker.onerror!();
    await waiting;
    expect(failing.worker.terminate).toHaveBeenCalled();
    expect(pre.busy).toBe(false);
    const paint = vi.fn(canvas);
    pre.drawing(floorKey(plan, C), paint);
    expect(paint).toHaveBeenCalledTimes(1);
    // A worker that failed is not asked again.
    pre.request(makePlan(2), C);
    expect(failing.asked).toHaveLength(1);
  });
});

describe('the paint worker', () => {
  it('paints the room first, then every piece of furniture, each once', () => {
    const plan = makePlan(1);
    const done = new Set<string>();
    const keys: string[] = [];
    const reply = (r: PaintReply) => {
      keys.push(r.key);
      expect(r.bytes.length).toBe(r.width * r.height * 4);
    };
    paintRequest({ plans: [plan], props: true, theme: 'classic' }, done, reply);
    expect(keys).toEqual([floorKey(plan, C), wallsKey(plan, C), ...propKeys(C)]);
    paintRequest({ plans: [plan], props: true, theme: 'classic' }, done, reply);
    expect(keys).toHaveLength(2 + Object.keys(PROPS).length);
  });

  it('paints in the theme it is asked for', () => {
    const plan = makePlan(1);
    const keys: string[] = [];
    paintRequest({ plans: [plan], props: true, theme: 'neon' }, new Set(), (r) => keys.push(r.key));
    expect(keys).toEqual([floorKey(plan, NEON), wallsKey(plan, NEON), ...propKeys(NEON)]);
  });

  it('has a drawing for every kind of furniture any office uses', () => {
    for (const level of [1, 2, 3]) {
      for (const f of makePlan(level, 40).furniture) {
        if (f.kind === 'desk') continue;
        const key = f.kind === 'wall' ? `furniture:wall:${f.dir ?? 'x'}` : `furniture:${f.kind}`;
        expect(PROPS[key], key).toBeTypeOf('function');
      }
    }
  });
});
