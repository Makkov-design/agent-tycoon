/**
 * When the office is drawn. Frames go out at full rate while something moves (people
 * walking, effects, the camera, the pointer) and at the quality tier's idle rate
 * otherwise, so a quiet office costs a few percent of a core instead of a whole one.
 * Busy frames are timed so the automatic tier can step down when they keep running slow.
 */
import { shouldStepDown } from './quality';

/** The longest step the animation takes at once: a tab coming back after an hour should not fast-forward. */
export const MAX_STEP = 0.1;
/** How long after the last motion or input the scene keeps drawing at full rate. */
export const WAKE_SECONDS = 0.4;
/** Rendered frames to time before judging whether the automatic tier is too high. */
export const GOVERNOR_WINDOW = 120;

export class FrameClock {
  /** Frames are drawn at full rate until this `performance.now()`; at the idle rate after. */
  activeUntil = 0;
  private lastFrameAt = -Infinity;
  /** Animation time not yet applied, accumulated while frames are skipped. */
  private pending = 0;
  /** Costs of the latest full-rate frames, for the automatic tier. */
  private costs: number[] = [];

  /** Keeps drawing at full rate for a moment: called on motion and input. */
  wake(seconds = WAKE_SECONDS): void {
    this.activeUntil = Math.max(this.activeUntil, performance.now() + seconds * 1000);
  }

  /**
   * Called on every display tick with the time since the last one. Returns the animation
   * step to draw now and whether the office is active, or null when this frame is skipped.
   */
  tick(deltaMS: number, idleFps: number): { dt: number; active: boolean } | null {
    this.pending = Math.min(MAX_STEP, this.pending + deltaMS / 1000);
    const now = performance.now();
    const active = now < this.activeUntil;
    const interval = active ? 0 : 1000 / idleFps;
    // RAF timestamps jitter by a ms or two: a frame due "almost now" is drawn now.
    if (now - this.lastFrameAt < interval - 2) return null;
    this.lastFrameAt = now;
    const dt = this.pending;
    this.pending = 0;
    return { dt, active };
  }

  /** Records what a busy frame cost; true once a full window of them says the tier is too high. */
  measure(costMs: number): boolean {
    this.costs.push(costMs);
    if (this.costs.length < GOVERNOR_WINDOW) return false;
    const slow = shouldStepDown(this.costs);
    this.costs = [];
    return slow;
  }

  /** Starts timing afresh, e.g. after the tier changed. */
  resetCosts(): void {
    this.costs = [];
  }
}
