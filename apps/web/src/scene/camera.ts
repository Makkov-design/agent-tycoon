/**
 * The office camera: fitting the room to the view, zoom (wheel, buttons, smooth), panning
 * by drag and gliding to a person. It moves a container of the scene and knows nothing
 * about the cast; the scene tells it where to glide.
 */
import type { Container } from 'pixi.js';
import { WALL_H, toScreen } from './iso';
import type { OfficePlan } from './iso';
import { centreOn, clampPan, clampZoom, wheelZoomFactor } from './view';
import type { Box } from './view';

/** The size of the view, or null while there is nothing to fit to (no renderer, no host). */
export type ScreenSize = () => { width: number; height: number } | null;

interface Point {
  x: number;
  y: number;
}

/** The office's extent in scene units, walls included. */
export function officeBox(plan: OfficePlan): Box {
  return {
    left: toScreen(0, plan.height).sx,
    right: toScreen(plan.width, 0).sx,
    top: toScreen(0, 0).sy - WALL_H,
    bottom: toScreen(plan.width, plan.height).sy,
  };
}

export class CameraRig {
  /** The zoom on top of the fitted scale (1 = the whole room fits). */
  userZoom = 1;
  /** Where the zoom is heading; `update` eases `userZoom` towards it. */
  targetZoom = 1;
  /** The point the camera is gliding to centre, recomputed by the scene every frame. */
  focus: string | null = null;
  private drag: { x: number; y: number; cx: number; cy: number; moved: boolean } | null = null;

  constructor(
    readonly view: Container,
    private readonly screen: ScreenSize,
  ) {}

  /** Scales and centres the room in the view, at the user's zoom. */
  fit(plan: OfficePlan): void {
    const size = this.screen();
    if (!size) return;
    const { width: w, height: h } = size;
    const box = officeBox(plan);
    const bw = box.right - box.left + 40;
    const bh = box.bottom - box.top + 60;
    const scale = Math.max(0.5, Math.min(2.4, Math.min(w / bw, h / bh))) * this.userZoom;
    this.view.scale.set(scale);
    this.view.position.set(
      w / 2 - ((box.left + box.right) / 2) * scale,
      h / 2 - ((box.top + box.bottom) / 2) * scale + 10 * scale,
    );
  }

  /** Keeps a meaningful part of the room in view after a pan or a zoom. */
  clamp(plan: OfficePlan): void {
    const size = this.screen();
    if (!size) return;
    const p = clampPan(this.view.position, officeBox(plan), this.view.scale.x, size);
    this.view.position.set(p.x, p.y);
  }

  /** Sets the zoom, keeping the scene point in the middle of the view where it is. */
  applyZoom(plan: OfficePlan, zoom: number): void {
    const size = this.screen();
    if (!size) return;
    const centre = { x: size.width / 2, y: size.height / 2 };
    const before = this.view.toLocal(centre);
    this.userZoom = zoom;
    const pos = { x: this.view.position.x, y: this.view.position.y };
    this.fit(plan);
    this.view.position.set(pos.x, pos.y);
    this.keep(before, centre);
  }

  /** A wheel turn at `at` (view pixels): zooms towards the cursor. False when it asks for no zoom. */
  wheel(plan: OfficePlan, deltaY: number, deltaMode: number, at: Point): boolean {
    const factor = wheelZoomFactor(deltaY, deltaMode);
    // A sideways swipe asks for no zoom; it should not cancel a camera glide either.
    if (factor === 1) return false;
    this.focus = null;
    const before = this.view.toLocal(at);
    this.targetZoom = clampZoom(this.targetZoom * factor);
    this.applyZoom(plan, this.targetZoom);
    // Zoom towards the cursor: keep the scene point under it where it is.
    this.keep(before, at);
    this.clamp(plan);
    return true;
  }

  /** Zooms around the centre of the view, smoothly; `factor` > 1 zooms in. */
  zoomBy(factor: number): void {
    this.targetZoom = clampZoom(this.targetZoom * factor);
  }

  /** Back to the whole room, no glide. */
  reset(plan: OfficePlan): void {
    this.targetZoom = 1;
    this.userZoom = 1;
    this.focus = null;
    this.fit(plan);
  }

  pointerDown(at: Point): void {
    this.focus = null;
    this.drag = { x: at.x, y: at.y, cx: this.view.position.x, cy: this.view.position.y, moved: false };
  }

  /** Pans once the pointer has moved a few pixels with the button down. */
  pointerMove(plan: OfficePlan, at: Point): void {
    if (!this.drag) return;
    const dx = at.x - this.drag.x;
    const dy = at.y - this.drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) this.drag.moved = true;
    if (this.drag.moved) {
      this.view.position.set(this.drag.cx + dx, this.drag.cy + dy);
      this.clamp(plan);
    }
  }

  /** Ends a drag; true when it was a plain click rather than a pan. */
  pointerUp(): boolean {
    const drag = this.drag;
    this.drag = null;
    return drag !== null && !drag.moved;
  }

  cancelDrag(): void {
    this.drag = null;
  }

  /**
   * Eases the zoom and glides towards `target` (a scene point to centre, or null).
   * True while the camera is still moving.
   */
  update(dt: number, plan: OfficePlan, target: Point | null): boolean {
    let moving = false;
    if (Math.abs(this.targetZoom - this.userZoom) > 0.001) {
      const k = Math.min(1, dt * 10);
      this.applyZoom(plan, this.userZoom + (this.targetZoom - this.userZoom) * k);
      moving = true;
    }
    const size = this.screen();
    if (target && size) {
      moving = true;
      // Recomputed every frame with the current scale, so a zoom in flight still ends centred.
      const goal = centreOn(target, this.view.scale.x, size);
      const k = Math.min(1, dt * 6);
      this.view.position.x += (goal.x - this.view.position.x) * k;
      this.view.position.y += (goal.y - this.view.position.y) * k;
      const settled = Math.abs(this.targetZoom - this.userZoom) <= 0.001;
      if (settled && Math.hypot(goal.x - this.view.position.x, goal.y - this.view.position.y) < 0.5) {
        this.focus = null;
      }
    }
    return moving;
  }

  /** Moves the view so the scene point `local` sits under `at` again. */
  private keep(local: Point, at: Point): void {
    const after = this.view.toLocal(at);
    this.view.position.x += (after.x - local.x) * this.view.scale.x;
    this.view.position.y += (after.y - local.y) * this.view.scale.y;
  }
}
