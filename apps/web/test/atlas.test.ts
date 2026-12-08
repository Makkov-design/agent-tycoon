import { beforeAll, describe, expect, it, vi } from 'vitest';
import { CanvasTextMetrics, Graphics, Rectangle, Text, Texture } from 'pixi.js';
import type { Container, Matrix, Renderer } from 'pixi.js';
import { Atlas, pixelTexels, spriteOf } from '../src/scene/atlas';
import { PixelCanvas } from '../src/scene/art/canvas';

beforeAll(() => {
  vi.spyOn(CanvasTextMetrics, 'measureText').mockImplementation(
    (text) =>
      ({
        text: String(text),
        width: 40,
        height: 12,
        lines: [String(text)],
        lineWidths: [40],
        lineHeight: 12,
        maxLineWidth: 40,
        fontProperties: { ascent: 10, descent: 2, fontSize: 12 },
      }) as unknown as CanvasTextMetrics,
  );
});

/** A renderer stand-in that records what was drawn where; render textures are not created. */
function fakeRenderer() {
  const calls: { label: string; transform: Matrix | undefined; clear: boolean | undefined }[] = [];
  const renderer = {
    render: vi.fn((opts: { container: Container; transform?: Matrix; clear?: boolean }) => {
      calls.push({ label: opts.container.label, transform: opts.transform, clear: opts.clear });
    }),
    generateTexture: vi.fn(() => Texture.WHITE),
  } as unknown as Renderer;
  return { renderer, calls };
}

const box = (g: Graphics) => g.rect(-10, -20, 30, 40).fill(0xff0000);

describe('Atlas', () => {
  it('hands out empty textures without a renderer and forgets nothing it was asked', () => {
    const atlas = new Atlas(null, 2);
    expect(atlas.live).toBe(false);
    const baked = atlas.bake('box', box);
    expect(baked.texture).toBe(Texture.EMPTY);
    expect(atlas.bake('box', box)).toBe(baked);
    expect(atlas.size).toBe(1);
    const sprite = spriteOf(baked);
    expect(sprite.anchor.x).toBe(0);
    const flat = atlas.flatten(new Graphics().rect(5, 7, 10, 10).fill(0));
    expect(flat.position.x).toBe(5);
    expect(flat.position.y).toBe(7);
  });

  it('bakes each key once, offset so the drawing origin maps to the sprite origin', () => {
    const { renderer, calls } = fakeRenderer();
    // RenderTexture.create needs a GPU; stub the page so slot bookkeeping still runs.
    const atlas = new Atlas(renderer, 2, false, 256);
    vi.spyOn(atlas as unknown as { slot(w: number, h: number): unknown }, 'slot').mockImplementation(
      (w: number, h: number) => ({
        page: { texture: { source: Texture.WHITE.source } },
        x: 100,
        y: 50,
        w,
        h,
      }),
    );
    const a = atlas.bake('box', box);
    const again = atlas.bake('box', box);
    expect(again).toBe(a);
    expect(calls).toHaveLength(1);
    // Drawn into the page at the slot, shifted so negative coordinates fit inside it.
    expect(calls[0]!.clear).toBe(false);
    expect(calls[0]!.transform!.tx).toBe(100 + 2 + 10);
    expect(calls[0]!.transform!.ty).toBe(50 + 2 + 20);
    expect(a.texture.frame).toEqual(new Rectangle(100, 50, 34, 44));
    expect(a.ox).toBe(12);
    expect(a.oy).toBe(22);
    const sprite = spriteOf(a);
    expect(sprite.anchor.x).toBeCloseTo(12 / 34);
    expect(sprite.anchor.y).toBeCloseTo(22 / 44);
  });

  it('bakes text nodes too, under their own key', () => {
    const { renderer, calls } = fakeRenderer();
    const atlas = new Atlas(renderer, 1, false, 256);
    vi.spyOn(atlas as unknown as { slot(w: number, h: number): unknown }, 'slot').mockImplementation(() => ({
      page: { texture: { source: Texture.WHITE.source } },
      x: 0,
      y: 0,
    }));
    const text = new Text({ text: 'Ada' });
    text.label = 'tag';
    atlas.bakeNode('tag:Ada', text);
    atlas.bakeNode('tag:Ada', text);
    expect(calls.map((c) => c.label)).toEqual(['tag']);
    expect(atlas.size).toBe(1);
  });

  it('puts drawings on whole texels and both page kinds see the same frame', () => {
    const { renderer, calls } = fakeRenderer();
    const atlas = new Atlas(renderer, 2, false, 256);
    const modes: string[] = [];
    vi.spyOn(
      atlas as unknown as { slot(w: number, h: number, mode: string): unknown },
      'slot',
    ).mockImplementation((_w: number, _h: number, mode: string) => {
      modes.push(mode);
      return { page: { texture: { source: Texture.WHITE.source } }, x: 0, y: 0 };
    });
    const odd = (g: Graphics) => g.rect(-3.5, -5.5, 7, 9).fill(0xff0000);
    const pixel = atlas.bake('odd', odd);
    // -3.5 snaps down to -4, the far edge 3.5 out to 4: 8 units across, plus the padding.
    expect(pixel.ox).toBe(2 + 4);
    expect(pixel.oy).toBe(2 + 6);
    expect(pixel.texture.frame.width).toBe(8 + 4);
    expect(pixel.texture.frame.height).toBe(10 + 4);
    const smooth = atlas.bake('odd:smooth', odd, 'smooth');
    expect(smooth.ox).toBe(2 + 4);
    expect(modes).toEqual(['pixel', 'smooth']);
    expect(calls).toHaveLength(2);
  });

  it('blows each art pixel up to whole texels, sampled smoothly only when that is more than one', () => {
    type Kinds = { kinds: Record<string, { resolution: number; scaleMode: string }> };
    const sharp = new Atlas(fakeRenderer().renderer, 2);
    expect(sharp.texels).toBe(2);
    expect((sharp as unknown as Kinds).kinds.pixel).toMatchObject({ resolution: 2, scaleMode: 'linear' });
    const low = new Atlas(fakeRenderer().renderer, 1);
    expect(low.texels).toBe(1);
    expect((low as unknown as Kinds).kinds.pixel).toMatchObject({ resolution: 1, scaleMode: 'nearest' });
    // A fractional texture scale still gives every art pixel the same square of texels.
    expect(pixelTexels(1.5)).toBe(2);
    expect(pixelTexels(0.5)).toBe(1);
  });

  it('paints a canvas only when there is a renderer to show it', () => {
    const paint = vi.fn(() => {
      const c = new PixelCanvas(-4, -6, 8, 10);
      c.rect(-2, -2, 4, 4, 0x336699);
      return c;
    });
    const none = new Atlas(null, 2);
    expect(none.bakeCanvas('box', paint).texture).toBe(Texture.EMPTY);
    expect(none.flattenCanvas(paint).texture).toBe(Texture.EMPTY);
    expect(paint).not.toHaveBeenCalled();

    const { renderer, calls } = fakeRenderer();
    const atlas = new Atlas(renderer, 2, false, 256);
    vi.spyOn(atlas as unknown as { slot(w: number, h: number): unknown }, 'slot').mockImplementation(() => ({
      page: { texture: { source: Texture.WHITE.source } },
      x: 10,
      y: 20,
    }));
    const baked = atlas.bakeCanvas('box', paint);
    atlas.bakeCanvas('box', paint);
    expect(paint).toHaveBeenCalledTimes(1);
    // The canvas sits where it was painted: its top-left corner is (-4, -6) from the origin.
    expect(baked.ox).toBe(2 + 4);
    expect(baked.oy).toBe(2 + 6);
    expect(baked.texture.frame).toEqual(new Rectangle(10, 20, 8 + 4, 10 + 4));
    // Its place is taken at once; its pixels wait for the flush.
    expect(calls).toHaveLength(0);
    expect(atlas.dirty).toBe(true);
    atlas.flush();
    expect(calls).toHaveLength(1);
    expect(atlas.dirty).toBe(false);
    atlas.flush();
    expect(calls).toHaveLength(1);
  });

  it('sends every canvas painted between frames to its page in one render', () => {
    const { renderer } = fakeRenderer();
    const drawn: { x: number; y: number; frame: Rectangle; source: unknown }[][] = [];
    (renderer.render as ReturnType<typeof vi.fn>).mockImplementation((opts: { container: Container }) => {
      drawn.push(
        opts.container.children.map((child) => {
          const sprite = child as unknown as { x: number; y: number; texture: Texture };
          return {
            x: sprite.x,
            y: sprite.y,
            frame: sprite.texture.frame.clone(),
            source: sprite.texture.source,
          };
        }),
      );
    });
    const atlas = new Atlas(renderer, 2, false, 256);
    const page = { texture: { source: Texture.WHITE.source } };
    let next = 0;
    vi.spyOn(atlas as unknown as { slot(w: number, h: number): unknown }, 'slot').mockImplementation(() => ({
      page,
      x: (next += 40),
      y: 0,
    }));
    const square = (left: number, size: number) => () => new PixelCanvas(left, -size, size, size);
    atlas.bakeCanvas('a', square(-3, 6));
    atlas.bakeCanvas('b', square(0, 9));
    atlas.bakeCanvas('c', square(5, 4));
    atlas.flush();
    expect(drawn).toHaveLength(1);
    const [batch] = drawn;
    // Each canvas lands just inside its padded slot, all three cut from the same strip.
    expect(batch!.map(({ x, y }) => [x, y])).toEqual([
      [40 + 2, 2],
      [80 + 2, 2],
      [120 + 2, 2],
    ]);
    expect(new Set(batch!.map((s) => s.source)).size).toBe(1);
    expect(batch!.map((s) => [s.frame.x, s.frame.width, s.frame.height])).toEqual([
      [0, 6, 6],
      [7, 9, 9],
      [17, 4, 4],
    ]);
  });
});
