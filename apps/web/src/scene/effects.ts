import { Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import { FONT, PAL, darken, lighten } from './palette';
import { PX, drawPixels, panelRows, snap } from './pixel';
import { i18n } from '../i18n';

/** Caps on live effects, so a burst of updates (e.g. after a stalled render loop) cannot pile up. */
export const MAX_FLOATERS = 60;
export const MAX_PARTICLES = 300;

interface Floater {
  node: Container;
  /** Where the floater really is; the node sits on the art-pixel grid nearest to it. */
  x: number;
  y: number;
  life: number;
  total: number;
  vx: number;
  vy: number;
  /** Background mood (steam) rather than something happening: does not keep the scene at full rate. */
  ambient: boolean;
}

interface Particle {
  node: Sprite;
  x: number;
  y: number;
  life: number;
  vx: number;
  vy: number;
  /** Confetti: how fast the strip flips over (its width swings between full and edge-on). */
  spin: number;
  /** Width and height in art pixels. */
  w: number;
  h: number;
  /** Sparks shrink to a single pixel as they fade. */
  shrink: boolean;
}

/** Steam puffs: little pixel clouds, picked at random. */
const PUFFS = [
  ['.ww.', 'wwww', '.ww.'],
  ['ww', 'ww'],
  ['.w.', 'www', '.w.'],
] as const;

/**
 * Floating chips, level-up bursts, release confetti and steam, all in pixels: chips are
 * pixel boxes with a one-pixel outline, particles are whole art pixels that never rotate,
 * and everything moves on the art-pixel grid, like the office around it.
 */
export class Effects extends Container {
  private readonly floaters: Floater[] = [];
  private readonly particles: Particle[] = [];
  /** Multiplier for particle counts, from the quality tier. */
  particleScale = 1;
  /** Spent particle sprites, reused so a burst allocates nothing after the first. */
  private readonly pool: Sprite[] = [];
  private ambientCount = 0;

  /** True while an effect worth watching is still flying or fading (steam does not count). */
  get alive(): boolean {
    return this.floaters.length > this.ambientCount || this.particles.length > 0;
  }

  float(x: number, y: number, text: string, color: number, scale = 1, ambient = false): void {
    const node = new Container();
    const label = new Text({
      text,
      style: {
        fontFamily: FONT,
        fontSize: 12 * scale,
        fontWeight: '800',
        fill: 0xffffff,
        stroke: { color: PAL.outline, width: 3 },
      },
      resolution: 2,
    });
    label.anchor.set(0.5);
    // A pixel box round the label: a lighter top row catches the light, like the furniture.
    const w = Math.ceil((label.width + 8) / PX);
    const h = Math.ceil((label.height + 2) / PX);
    const x0 = -Math.floor(w / 2);
    const y0 = -Math.floor(h / 2);
    const rows = panelRows(w, h, 'f', 'e');
    if (h > 3) rows[1] = rows[1]!.replace(/f+/, (run) => 'l'.repeat(run.length));
    const bg = drawPixels(
      new Graphics(),
      rows,
      { f: color, l: lighten(color, 0.3), e: darken(color, 0.55) },
      x0,
      y0,
    );
    bg.alpha = 0.95;
    label.position.set((x0 + w / 2) * PX, (y0 + h / 2) * PX);
    node.addChild(bg, label);
    this.addFloater({
      node,
      x: x + (Math.random() - 0.5) * 16,
      y,
      life: 1.4,
      total: 1.4,
      vx: (Math.random() - 0.5) * 10,
      vy: -34,
      ambient,
    });
  }

  /** Live floaters and particles, for tests and debugging. */
  get counts(): { floaters: number; particles: number } {
    return { floaters: this.floaters.length, particles: this.particles.length };
  }

  private addFloater(f: Floater): void {
    f.node.position.set(snap(f.x), snap(f.y));
    this.addChild(f.node);
    this.floaters.push(f);
    if (f.ambient) this.ambientCount++;
    // Drop the oldest ones first: they are the closest to fading out anyway.
    for (const old of this.floaters.splice(0, this.floaters.length - MAX_FLOATERS)) this.dropFloater(old);
  }

  private dropFloater(f: Floater): void {
    if (f.ambient) this.ambientCount--;
    f.node.destroy({ children: true });
  }

  /** A particle sprite from the pool, or a new one: a tinted white block of art pixels. */
  private particle(color: number, w: number, h: number): Sprite {
    const node = this.pool.pop() ?? new Sprite(Texture.WHITE);
    node.tint = color;
    node.width = w * PX;
    node.height = h * PX;
    node.alpha = 1;
    this.addChild(node);
    return node;
  }

  private recycle(p: Particle): void {
    this.removeChild(p.node);
    if (this.pool.length < MAX_PARTICLES) this.pool.push(p.node);
    else p.node.destroy();
  }

  private addParticle(p: Particle): void {
    p.node.position.set(snap(p.x), snap(p.y));
    this.particles.push(p);
    for (const old of this.particles.splice(0, this.particles.length - MAX_PARTICLES)) this.recycle(old);
  }

  levelUp(x: number, y: number): void {
    this.float(x, y - 10, i18n.t('fx.levelUp'), PAL.levelUp, 1.2);
    this.burst(x, y, 18, [0xffd700, 0xfff3b0, 0xffa500]);
  }

  burst(x: number, y: number, count: number, colors: number[]): void {
    count = Math.round(count * this.particleScale);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = 40 + Math.random() * 60;
      this.addParticle({
        node: this.particle(colors[i % colors.length] ?? 0xffffff, 2, 2),
        x,
        y,
        life: 0.8 + Math.random() * 0.5,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s - 40,
        spin: 0,
        w: 2,
        h: 2,
        shrink: true,
      });
    }
  }

  /** Confetti raining over a rectangular area in scene coordinates. */
  confetti(x0: number, x1: number, y: number, count = 120): void {
    const colors = [0xf2b134, 0x4aa3ff, 0xe5484d, 0x5bb36a, 0x8e6bd8, 0xffffff];
    count = Math.round(count * this.particleScale);
    for (let i = 0; i < count; i++) {
      this.addParticle({
        node: this.particle(colors[i % colors.length] ?? 0xffffff, 3, 2),
        x: x0 + Math.random() * (x1 - x0),
        y: y - Math.random() * 80,
        life: 2.5 + Math.random() * 1.5,
        vx: (Math.random() - 0.5) * 30,
        vy: 40 + Math.random() * 50,
        spin: 4 + Math.random() * 8,
        w: 3,
        h: 2,
        shrink: false,
      });
    }
  }

  /** A puff of steam from a coffee machine: a little pixel cloud that rises and fades. */
  steam(x: number, y: number): void {
    const puff = PUFFS[Math.floor(Math.random() * PUFFS.length)]!;
    const g = drawPixels(
      new Graphics(),
      puff,
      { w: { color: 0xffffff, alpha: 0.55 } },
      -Math.floor(puff[0].length / 2),
      -1,
    );
    this.addFloater({
      node: g,
      x: x + (Math.random() - 0.5) * 6,
      y,
      life: 1.6,
      total: 1.6,
      vx: (Math.random() - 0.5) * 6,
      vy: -18,
      ambient: true,
    });
  }

  update(dt: number): void {
    for (const f of this.floaters) {
      f.life -= dt;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.vy *= 0.96;
      f.node.position.set(snap(f.x), snap(f.y));
      // Fade in steps of a quarter, as an old palette would.
      f.node.alpha = Math.ceil(Math.min(1, f.life / 0.4) * 4) / 4;
    }
    // Floating labels are containers of a chip and a text: destroy the whole tree.
    removeExpired(this.floaters, (f) => this.dropFloater(f));
    for (const p of this.particles) {
      p.life -= dt;
      p.vy += 90 * dt;
      p.x += p.vx * dt + Math.sin(p.life * 6) * 10 * dt;
      p.y += p.vy * dt;
      p.node.position.set(snap(p.x), snap(p.y));
      if (p.spin) {
        // A strip of paper turning over: full width, then edge-on, then full again.
        const turn = Math.abs(Math.cos(p.life * p.spin));
        p.node.width = Math.max(1, Math.round(p.w * turn)) * PX;
      } else if (p.shrink && p.life < 0.35) {
        p.node.width = p.node.height = PX;
      }
      p.node.alpha = Math.ceil(Math.min(1, p.life / 0.4) * 4) / 4;
    }
    removeExpired(this.particles, (p) => this.recycle(p));
  }

  override destroy(options?: Parameters<Container['destroy']>[0]): void {
    for (const node of this.pool) node.destroy();
    this.pool.length = 0;
    super.destroy(options);
  }
}

/** Drops entries whose life ran out, in place, disposing of each one. */
function removeExpired<T extends { life: number }>(items: T[], dispose: (item: T) => void): void {
  let kept = 0;
  for (const item of items) {
    if (item.life > 0) items[kept++] = item;
    else dispose(item);
  }
  items.length = kept;
}
