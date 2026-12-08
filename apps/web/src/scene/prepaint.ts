/**
 * The office's drawings, painted once and kept, and painted ahead off the main thread.
 *
 * Painting the room and the furniture (`art/`) is a few hundred milliseconds of work and
 * the office's first picture waits for it. So as soon as the scene knows which room it
 * will show, a worker (`art/worker.ts`) starts painting it while the renderer starts up,
 * and the next room during the fade of a move. The scene takes what has arrived; anything
 * that has not is painted on the spot, as it is where there is no worker (tests, a
 * browser that refuses one).
 */
import type { PixelCanvas, Pixels } from './art/canvas';
import type { PaintReply, PaintRequest } from './art/protocol';
import { PROPS, frozen, pixelsOf, propKey, roomDrawings } from './art/registry';
import type { OfficePlan } from './plans';
import type { OfficeTheme, OfficeThemeId } from './themes';

/** The kinds of room drawing: only the newest of each is kept. */
const ROOM_KINDS = ['floor:', 'walls:'];

export class Prepaint {
  private worker: Worker | null = null;
  private readonly kept = new Map<string, Pixels>();
  private readonly waiting = new Set<string>();
  private settled: (() => void)[] = [];
  /** The themes whose furniture the worker was asked for. */
  private readonly propsAsked = new Set<OfficeThemeId>();
  private broken = false;

  constructor(private readonly spawn: () => Worker | null = spawnWorker) {}

  /**
   * The drawing `key`: as painted before (here or in the worker), or painted now with
   * `paint` and kept.
   */
  drawing(key: string, paint: () => PixelCanvas): Pixels {
    const hit = this.kept.get(key);
    if (hit) return hit;
    const pixels = frozen(paint());
    this.keep(key, pixels);
    return pixels;
  }

  /** A piece of furniture by its name in `PROPS`, in theme `t`. */
  prop(name: string, t: OfficeTheme): Pixels {
    return this.drawing(propKey(name, t), () => PROPS[name]!(t));
  }

  /**
   * Starts painting `plan`'s room in the worker, and theme `t`'s furniture the first time.
   * True when the room is on its way from the worker (asked now or before), so `settle`
   * is worth waiting for; false when it is here already or nothing can paint it ahead.
   */
  request(plan: OfficePlan, t: OfficeTheme): boolean {
    if (this.broken) return false;
    const keys = roomDrawings(plan, t).map(([key]) => key);
    const rooms = keys.filter((key) => !this.kept.has(key) && !this.waiting.has(key));
    const props = !this.propsAsked.has(t.id);
    const coming = (): boolean => keys.some((key) => this.waiting.has(key));
    if (rooms.length === 0 && !props) return coming();
    const worker = this.ensureWorker();
    if (!worker) return false;
    for (const key of rooms) this.waiting.add(key);
    if (props) {
      this.propsAsked.add(t.id);
      for (const name of Object.keys(PROPS)) {
        const key = propKey(name, t);
        if (!this.kept.has(key)) this.waiting.add(key);
      }
    }
    const message: PaintRequest = { plans: [plan], props, theme: t.id };
    worker.postMessage(message);
    return coming();
  }

  /** Whether drawings asked of the worker are still on their way. */
  get busy(): boolean {
    return this.waiting.size > 0;
  }

  /** Resolves when everything asked of the worker has arrived, the worker gave up, or `ms` passed. */
  settle(ms: number): Promise<void> {
    if (!this.busy) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(done, ms);
      function done(): void {
        clearTimeout(timer);
        resolve();
      }
      this.settled.push(done);
    });
  }

  private keep(key: string, pixels: Pixels): void {
    const kind = ROOM_KINDS.find((k) => key.startsWith(k));
    if (kind) for (const k of this.kept.keys()) if (k.startsWith(kind)) this.kept.delete(k);
    this.kept.set(key, pixels);
  }

  private ensureWorker(): Worker | null {
    if (this.worker) return this.worker;
    const worker = this.spawn();
    if (!worker) {
      this.broken = true;
      return null;
    }
    worker.onmessage = (e: MessageEvent<PaintReply>) => {
      const { key, left, top, width, height, bytes } = e.data;
      this.waiting.delete(key);
      // A room painted here in the meantime is just as good; keep the newest room only.
      if (!this.kept.has(key)) this.keep(key, pixelsOf(left, top, width, height, bytes));
      if (!this.busy) this.wakeAll();
    };
    worker.onerror = () => {
      this.broken = true;
      this.waiting.clear();
      this.wakeAll();
      worker.terminate();
      this.worker = null;
    };
    this.worker = worker;
    return worker;
  }

  private wakeAll(): void {
    const settled = this.settled;
    this.settled = [];
    for (const done of settled) done();
  }
}

function spawnWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  try {
    return new Worker(new URL('./art/worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return null;
  }
}

/** The one painter the office uses: drawings outlive a scene that is recreated. */
export const prepaint = new Prepaint();
