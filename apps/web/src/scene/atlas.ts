/**
 * A runtime sprite atlas. Everything the office is made of is drawn once, baked into a
 * shared texture page and shown as sprites from then on: the whole cast and all the
 * furniture are one texture, so the renderer draws them in a handful of calls, and
 * nothing is re-tessellated frame after frame.
 *
 * The office is pixel art, painted at one art pixel per scene unit (`TEXEL`). Pixel
 * drawings go to pages rendered without antialiasing, each art pixel blown up to a
 * square of whole texels (two by two on the better tiers). Those pages are sampled
 * linearly: inside a square that changes nothing, and at its edge the blend is at most a
 * screen pixel wide, so the art keeps hard pixels at any zoom without the uneven columns
 * plain nearest sampling gives at in-between scales. The low tier keeps one texel per
 * art pixel, sampled nearest. Things that must stay smooth (name tags, soft glows) go to
 * smooth pages at the quality tier's resolution.
 *
 * Drawings are keyed (`desk`, `body:#ff8800:pm`, …) and baked on first use, so a new
 * hire with a new shirt costs one small render into the page. A drawing is either Pixi
 * graphics or a painted pixel canvas (`bakeCanvas`, see `art/`). Painted canvases get
 * their place in a page at once but reach the GPU together (`flush`, before each frame):
 * a new hire is dozens of small canvases, and one upload and one render per page cost a
 * fraction of one each. Big one-offs like the floor get a texture of their own
 * (`flatten`, `flattenCanvas`). Without a renderer (unit tests) the atlas hands out empty
 * textures, paints nothing and remembers nothing.
 */
import {
  BufferImageSource,
  Container,
  Graphics,
  Matrix,
  Rectangle,
  RenderTexture,
  Sprite,
  Texture,
} from 'pixi.js';
import type { Renderer, SCALE_MODE } from 'pixi.js';
import { TEXEL } from './pixel';
import type { Pixels } from './art/canvas';

/** `pixel`: whole texels per art pixel, hard edges; `smooth`: the tier's resolution, filtered. */
export type BakeMode = 'pixel' | 'smooth';

/** A baked drawing: its texture and where the drawing's origin sits inside the frame. */
export interface Baked {
  texture: Texture;
  ox: number;
  oy: number;
}

/** Transparent margin around each drawing, so linear filtering never bleeds a neighbour in. */
const PAD = 2;

/** How a page kind is stored and sampled. */
interface PageKind {
  resolution: number;
  antialias: boolean;
  scaleMode: SCALE_MODE;
  /** Frames start and end on this grid (scene units), so texels line up with art pixels. */
  grid: number;
}

/** Widest strip painted canvases are packed into on their way to the pages. */
const STRIP = 1024;
/** Tallest strip; more than that waits for the next one. */
const STRIP_MAX = 2048;

/** A painted canvas with its place in a page, waiting for `flush`. */
interface PendingCanvas {
  canvas: Pixels;
  page: Page;
  /** Where the canvas's top-left pixel goes in the page. */
  x: number;
  y: number;
}

/** One texture page, filled shelf by shelf. */
class Page {
  readonly texture: RenderTexture;
  private x = 0;
  private shelfY = 0;
  private shelfH = 0;

  constructor(
    readonly size: number,
    kind: PageKind,
  ) {
    this.texture = RenderTexture.create({
      width: size,
      height: size,
      resolution: kind.resolution,
      antialias: kind.antialias,
      scaleMode: kind.scaleMode,
    });
  }

  /** Reserves a `w`×`h` slot; null when the page is full. */
  alloc(w: number, h: number): { x: number; y: number } | null {
    if (w > this.size) return null;
    if (this.x + w > this.size) {
      this.shelfY += this.shelfH;
      this.x = 0;
      this.shelfH = 0;
    }
    if (this.shelfY + h > this.size) return null;
    const slot = { x: this.x, y: this.shelfY };
    this.x += w;
    this.shelfH = Math.max(this.shelfH, h);
    return slot;
  }
}

/** A renderer that can draw into a texture; test doubles usually cannot. */
export function canBake(renderer: Renderer | null | undefined): renderer is Renderer {
  const r = renderer as Partial<Renderer> | null | undefined;
  return Boolean(r) && typeof r!.render === 'function' && typeof r!.generateTexture === 'function';
}

export class Atlas {
  private readonly entries = new Map<string, Baked>();
  private readonly pages: Record<BakeMode, Page[]> = { pixel: [], smooth: [] };
  private readonly kinds: Record<BakeMode, PageKind>;
  private readonly renderer: Renderer | null;
  private readonly scratch = new Container();
  private pending: PendingCanvas[] = [];

  /**
   * @param scale pixels per scene unit smooth drawings are baked at (2 keeps them crisp when zoomed in)
   * @param pageSize side of a texture page in scene units
   */
  constructor(
    renderer: Renderer | null | undefined,
    readonly scale: number,
    readonly antialias = false,
    private readonly pageSize = 1024,
  ) {
    this.renderer = canBake(renderer) ? renderer : null;
    const texels = pixelTexels(scale);
    this.kinds = {
      pixel: {
        resolution: texels / TEXEL,
        antialias: false,
        scaleMode: texels > 1 ? 'linear' : 'nearest',
        grid: TEXEL,
      },
      smooth: { resolution: scale, antialias, scaleMode: 'linear', grid: 1 },
    };
  }

  /** Texels across one art pixel on the pixel pages. */
  get texels(): number {
    return this.kinds.pixel.resolution * TEXEL;
  }

  /** Whether drawings end up in a real texture (false under a stand-in renderer). */
  get live(): boolean {
    return this.renderer !== null;
  }

  /** Distinct drawings baked so far. */
  get size(): number {
    return this.entries.size;
  }

  /** The texture pages in use. */
  get pageCount(): number {
    return this.pages.pixel.length + this.pages.smooth.length;
  }

  /** The page textures, for debugging and the perf tooling. */
  get pageTextures(): Texture[] {
    return [...this.pages.pixel, ...this.pages.smooth].map((p) => p.texture);
  }

  /** The drawing for `key`, baked with `draw` the first time it is asked for. */
  bake(key: string, draw: (g: Graphics) => void, mode: BakeMode = 'pixel'): Baked {
    const hit = this.entries.get(key);
    if (hit) return hit;
    const g = new Graphics();
    draw(g);
    const baked = this.bakeNode(key, g, mode);
    g.destroy();
    return baked;
  }

  /** Bakes any display object (a Text, a Container of parts) under `key`. */
  bakeNode(key: string, node: Container, mode: BakeMode = 'pixel'): Baked {
    const hit = this.entries.get(key);
    if (hit) return hit;
    const b = node.getLocalBounds();
    const { grid } = this.kinds[mode];
    const minX = Math.floor(b.minX / grid) * grid;
    const minY = Math.floor(b.minY / grid) * grid;
    const w = Math.ceil((b.maxX - minX) / grid) * grid + PAD * 2;
    const h = Math.ceil((b.maxY - minY) / grid) * grid + PAD * 2;
    const ox = PAD - minX;
    const oy = PAD - minY;
    let baked: Baked;
    if (!this.renderer || b.width <= 0 || b.height <= 0) {
      baked = { texture: Texture.EMPTY, ox: 0, oy: 0 };
    } else {
      const { page, x, y } = this.slot(w, h, mode);
      this.renderer.render({
        container: node,
        target: page.texture,
        clear: false,
        transform: new Matrix().translate(x + ox, y + oy),
      });
      const texture = new Texture({
        source: page.texture.source,
        frame: new Rectangle(x, y, w, h),
        label: key,
      });
      baked = { texture, ox, oy };
    }
    this.entries.set(key, baked);
    return baked;
  }

  /** A sprite showing `key`, positioned so its (0, 0) is the drawing's origin. */
  sprite(key: string, draw: (g: Graphics) => void, mode: BakeMode = 'pixel'): Sprite {
    return spriteOf(this.bake(key, draw, mode));
  }

  /**
   * The painted drawing for `key`, painted with `paint` the first time it is asked for
   * (never without a renderer: painting a canvas is work nobody would see). Its texture
   * is ready to use at once; its pixels reach the page at the next `flush`.
   */
  bakeCanvas(key: string, paint: () => Pixels): Baked {
    const hit = this.entries.get(key);
    if (hit) return hit;
    let baked: Baked = { texture: Texture.EMPTY, ox: 0, oy: 0 };
    const canvas = this.renderer ? paint() : null;
    if (canvas && canvas.width > 0 && canvas.height > 0) {
      const { grid } = this.kinds.pixel;
      const minX = Math.floor(canvas.left / grid) * grid;
      const minY = Math.floor(canvas.top / grid) * grid;
      const w = Math.ceil((canvas.left + canvas.width - minX) / grid) * grid + PAD * 2;
      const h = Math.ceil((canvas.top + canvas.height - minY) / grid) * grid + PAD * 2;
      const ox = PAD - minX;
      const oy = PAD - minY;
      const { page, x, y } = this.slot(w, h, 'pixel');
      this.pending.push({ canvas, page, x: x + ox + canvas.left, y: y + oy + canvas.top });
      const texture = new Texture({
        source: page.texture.source,
        frame: new Rectangle(x, y, w, h),
        label: key,
      });
      baked = { texture, ox, oy };
    }
    this.entries.set(key, baked);
    return baked;
  }

  /** Whether painted canvases are waiting for `flush`. */
  get dirty(): boolean {
    return this.pending.length > 0;
  }

  /**
   * Puts every canvas painted since the last flush into its page: packed into one strip,
   * uploaded once and drawn into each page in one render. Call before drawing anything
   * that shows the atlas.
   */
  flush(): void {
    if (!this.renderer || this.pending.length === 0) return;
    const queue = this.pending;
    this.pending = [];
    for (let start = 0; start < queue.length;) {
      const strip = packStrip(queue, start);
      const source = new BufferImageSource({
        resource: strip.rgba,
        width: strip.width,
        height: strip.height,
        format: 'rgba8unorm',
        alphaMode: 'premultiplied-alpha',
        scaleMode: 'nearest',
      });
      const batches = new Map<Page, Container>();
      for (let i = start; i < strip.end; i++) {
        const item = queue[i]!;
        const at = strip.at[i - start]!;
        const { width, height } = item.canvas;
        const sprite = new Sprite(new Texture({ source, frame: new Rectangle(at.x, at.y, width, height) }));
        sprite.position.set(item.x, item.y);
        let batch = batches.get(item.page);
        if (!batch) batches.set(item.page, (batch = new Container()));
        batch.addChild(sprite);
      }
      for (const [page, batch] of batches) {
        this.renderer.render({ container: batch, target: page.texture, clear: false });
        batch.destroy({ children: true, texture: true });
      }
      source.destroy();
      start = strip.end;
    }
  }

  /** A sprite showing the painted drawing `key`, its (0, 0) on the drawing's origin. */
  canvasSprite(key: string, paint: () => Pixels): Sprite {
    return spriteOf(this.bakeCanvas(key, paint));
  }

  /** `flatten` for a painted canvas: the floor and the walls. */
  flattenCanvas(paint: () => Pixels): Sprite {
    if (!this.renderer) return new Sprite(Texture.EMPTY);
    const { node, texture } = canvasNode(paint());
    const sprite = this.flatten(node, 'pixel');
    node.destroy({ children: true });
    texture.destroy(true);
    return sprite;
  }

  /**
   * Renders a large one-off drawing (the floor, the walls) into a texture of its own and
   * returns it as a sprite in place of the drawing. The caller owns the texture: destroy
   * the sprite with `{ texture: true, textureSource: true }`.
   */
  flatten(node: Container, mode: BakeMode = 'pixel'): Sprite {
    const b = node.getLocalBounds();
    if (!this.renderer || b.width <= 0 || b.height <= 0) {
      const empty = new Sprite(Texture.EMPTY);
      empty.position.set(b.minX, b.minY);
      return empty;
    }
    const kind = this.kinds[mode];
    const minX = Math.floor(b.minX / kind.grid) * kind.grid;
    const minY = Math.floor(b.minY / kind.grid) * kind.grid;
    const frame = new Rectangle(
      minX - PAD,
      minY - PAD,
      Math.ceil((b.maxX - minX) / kind.grid) * kind.grid + PAD * 2,
      Math.ceil((b.maxY - minY) / kind.grid) * kind.grid + PAD * 2,
    );
    const texture = this.renderer.generateTexture({
      target: node,
      frame,
      resolution: kind.resolution,
      antialias: kind.antialias,
      textureSourceOptions: { scaleMode: kind.scaleMode },
    });
    const sprite = new Sprite(texture);
    sprite.position.set(frame.x, frame.y);
    return sprite;
  }

  private slot(w: number, h: number, mode: BakeMode): { page: Page; x: number; y: number } {
    const pages = this.pages[mode];
    for (const page of pages) {
      const s = page.alloc(w, h);
      if (s) return { page, ...s };
    }
    const page = new Page(Math.max(this.pageSize, w, h), this.kinds[mode]);
    // A fresh render texture holds whatever was in memory: start from transparent.
    this.renderer!.render({ container: this.scratch, target: page.texture, clear: true });
    pages.push(page);
    const s = page.alloc(w, h)!;
    return { page, ...s };
  }

  destroy(): void {
    for (const baked of this.entries.values()) {
      if (baked.texture !== Texture.EMPTY) baked.texture.destroy(false);
    }
    this.entries.clear();
    this.pending = [];
    for (const page of [...this.pages.pixel, ...this.pages.smooth]) page.texture.destroy(true);
    this.pages.pixel.length = 0;
    this.pages.smooth.length = 0;
    this.scratch.destroy();
  }
}

/**
 * Texels per art pixel on the pixel pages for a tier's texture scale: whole numbers only,
 * so every art pixel is the same square of texels.
 */
export function pixelTexels(scale: number): number {
  return Math.max(1, Math.round(scale));
}

/**
 * A painted canvas as a display object: a sprite of its pixels (uploaded as they are,
 * sampled nearest) placed where the canvas sits. The caller destroys both.
 */
function canvasNode(canvas: Pixels): { node: Container; texture: Texture } {
  const source = new BufferImageSource({
    resource: canvas.rgba(),
    width: Math.max(1, canvas.width),
    height: Math.max(1, canvas.height),
    format: 'rgba8unorm',
    alphaMode: 'premultiplied-alpha',
    scaleMode: 'nearest',
  });
  const texture = new Texture({ source });
  const sprite = new Sprite(texture);
  sprite.position.set(canvas.left, canvas.top);
  const node = new Container();
  node.addChild(sprite);
  return { node, texture };
}

/**
 * Packs canvases from `queue[start]` on into one strip, shelf by shelf, a pixel apart, up
 * to the strip's height: their pixels, where each one landed, and where the next strip
 * starts.
 */
function packStrip(
  queue: readonly PendingCanvas[],
  start: number,
): { rgba: Uint8Array; width: number; height: number; at: { x: number; y: number }[]; end: number } {
  let width = STRIP;
  for (let i = start; i < queue.length; i++) width = Math.max(width, queue[i]!.canvas.width);
  const at: { x: number; y: number }[] = [];
  let x = 0;
  let y = 0;
  let shelf = 0;
  let end = start;
  for (; end < queue.length; end++) {
    const { width: w, height: h } = queue[end]!.canvas;
    if (x + w > width) {
      x = 0;
      y += shelf + 1;
      shelf = 0;
    }
    // A strip always takes at least one canvas, however tall.
    if (y + h > STRIP_MAX && end > start) break;
    at.push({ x, y });
    x += w + 1;
    shelf = Math.max(shelf, h);
  }
  const height = Math.max(1, y + shelf);
  const rgba = new Uint8Array(width * height * 4);
  for (let i = start; i < end; i++) {
    const { canvas } = queue[i]!;
    const pixels = canvas.rgba();
    const { x: sx, y: sy } = at[i - start]!;
    for (let row = 0; row < canvas.height; row++) {
      const from = row * canvas.width * 4;
      rgba.set(pixels.subarray(from, from + canvas.width * 4), ((sy + row) * width + sx) * 4);
    }
  }
  return { rgba, width, height, at, end };
}

/** A sprite of a baked drawing with its anchor on the drawing's origin. */
export function spriteOf(baked: Baked): Sprite {
  const sprite = new Sprite(baked.texture);
  const { width, height } = baked.texture;
  if (width > 0 && height > 0 && baked.texture !== Texture.EMPTY) {
    sprite.anchor.set(baked.ox / width, baked.oy / height);
  }
  return sprite;
}
