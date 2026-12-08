import { Container, Graphics, Text } from 'pixi.js';
import { FONT, PAL } from './palette';
import { PX, drawPixels, panelRows } from './pixel';

/** The dots of a thinking bubble: two-pixel squares, two pixels apart. */
const DOT = 2;

/** The tail under a speech bubble; its top row opens the bubble's bottom edge. */
const TAIL = ['efffe', '.efe.', '..e..'];

/** The trail of a thought bubble, a pixel under the box: a small round puff and a dot below it. */
const THOUGHT_TRAIL = ['..ee', '.effe', '.effe', '..ee', 'ee..', 'ee..'];

/** A pixel-art comic speech bubble that pops in, lingers and fades. */
export class SpeechBubble extends Container {
  private bg = new Graphics();
  private text: Text;
  /** The ellipsis of a thinking bubble, shown one dot, two dots, three dots in turn. */
  private dots = new Container();
  private life = 0;
  private thinking = false;
  private time = 0;
  /** Extra height, in pixels, when another bubble would otherwise sit underneath. */
  lift = 0;

  constructor() {
    super();
    this.text = new Text({
      text: '',
      style: {
        fontFamily: FONT,
        fontSize: 11,
        fontWeight: '600',
        fill: PAL.bubbleText,
        wordWrap: true,
        wordWrapWidth: 120,
      },
      resolution: 2,
    });
    this.text.anchor.set(0.5, 1);
    for (let i = 0; i < 3; i++) {
      const dot = new Graphics().rect((i - 1) * DOT * 2 * PX, 0, DOT * PX, DOT * PX).fill(PAL.bubbleText);
      dot.x = -(DOT * PX) / 2;
      this.dots.addChild(dot);
    }
    this.dots.visible = false;
    this.addChild(this.bg, this.text, this.dots);
    this.visible = false;
  }

  /** Width and height of the drawn bubble, for keeping neighbours apart. */
  get size(): { w: number; h: number } {
    const { w, h, below } = this.box();
    return { w: w * PX, h: (h + below) * PX };
  }

  /** The box in art pixels, and how many art pixels of tail or trail hang below it. */
  private box(): { w: number; h: number; below: number } {
    if (this.thinking) return { w: 20, h: 14, below: 7 };
    return { w: Math.ceil((this.text.width + 14) / PX), h: Math.ceil((this.text.height + 8) / PX), below: 2 };
  }

  say(text: string, seconds = 4.5, thinking = false): void {
    this.thinking = thinking;
    this.text.text = text;
    this.text.visible = !thinking;
    this.dots.visible = thinking;
    this.life = seconds;
    this.time = 0;
    this.visible = true;
    this.redraw();
  }

  /** Swaps the words of the line on show (another language), keeping how long it has left. */
  retext(text: string): void {
    if (this.thinking || this.text.text === text) return;
    this.text.text = text;
    this.redraw();
  }

  hide(): void {
    this.life = 0;
    this.visible = false;
  }

  private redraw(): void {
    const { w, h, below } = this.box();
    const ink = { f: PAL.bubble, e: PAL.outline };
    // The bubble's bottom-left art pixel; the tail's tip ends at the origin.
    const x0 = -Math.floor(w / 2);
    const y0 = -below - h;
    this.bg.clear();
    drawPixels(this.bg, panelRows(w, h, 'f', 'e', this.thinking ? 3 : 1), ink, x0, y0);
    if (this.thinking) {
      drawPixels(this.bg, THOUGHT_TRAIL, ink, -5, 1 - below);
      this.dots.position.set((x0 + w / 2) * PX, (y0 + Math.floor((h - DOT) / 2)) * PX);
    } else {
      drawPixels(this.bg, TAIL, ink, -2, -below - 1);
      this.text.position.set((x0 + w / 2) * PX, (y0 + h) * PX - 4);
    }
  }

  update(dt: number): void {
    if (!this.visible) return;
    this.time += dt;
    this.life -= dt;
    if (this.life <= 0) {
      this.visible = false;
      return;
    }
    const appear = Math.min(1, this.time / 0.18);
    const pop = appear < 1 ? 1.15 - 0.15 * appear : 1;
    this.scale.set(pop);
    this.alpha = this.life < 0.5 ? this.life / 0.5 : 1;
    if (this.thinking) {
      const shown = (Math.floor(this.time * 3) % 3) + 1;
      this.dots.children.forEach((dot, i) => (dot.visible = i < shown));
    }
  }
}
