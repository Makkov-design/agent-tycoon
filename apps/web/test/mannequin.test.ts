import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Rng, isOutfit, randomOutfit } from '@agent-tycoon/shared';
import { paintPerson } from '../src/scene/art/people';
import { personPicture } from '../src/ui/Mannequin';
import { dataUrl, rgbaPng } from '../src/ui/png';
import { PRESETS, cleanColor, presetOutfit, randomLook } from '../src/ui/wardrobe';

/** Reads back an 8-bit RGBA PNG: its size and the four bytes of each pixel. */
function decode(png: Uint8Array): {
  width: number;
  height: number;
  pixel: (x: number, y: number) => [number, number, number, number];
} {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let at = 8;
  let width = 0;
  let height = 0;
  const idat: Uint8Array[] = [];
  const types: string[] = [];
  while (at < png.length) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    types.push(type);
    const data = png.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      // 8 bits per sample, colour type 6 (RGBA), no interlace.
      expect([...data.subarray(8)]).toEqual([8, 6, 0, 0, 0]);
    }
    if (type === 'IDAT') idat.push(data);
    at += 12 + length;
  }
  expect(types).toEqual(['IHDR', 'IDAT', 'IEND']);
  const raw = inflateSync(Buffer.concat(idat));
  expect(raw.length).toBe((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) expect(raw[y * (width * 4 + 1)]).toBe(0);
  return {
    width,
    height,
    pixel: (x, y) => {
      const o = y * (width * 4 + 1) + 1 + x * 4;
      return [raw[o]!, raw[o + 1]!, raw[o + 2]!, raw[o + 3]!];
    },
  };
}

function fromDataUrl(url: string): Uint8Array {
  expect(url.startsWith('data:image/png;base64,')).toBe(true);
  return Uint8Array.from(atob(url.slice('data:image/png;base64,'.length)), (c) => c.charCodeAt(0));
}

const outfit = randomOutfit(new Rng(5));

describe('the PNG writer', () => {
  it('stores straight RGBA pixels as they are, and a data URL carries the same bytes', () => {
    const rgba = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0, 10, 20, 30, 40]);
    const png = rgbaPng(2, 2, rgba);
    const image = decode(png);
    expect([image.width, image.height]).toEqual([2, 2]);
    expect(image.pixel(0, 0)).toEqual([255, 0, 0, 255]);
    expect(image.pixel(1, 0)).toEqual([0, 255, 0, 128]);
    expect(image.pixel(0, 1)).toEqual([0, 0, 255, 0]);
    expect(image.pixel(1, 1)).toEqual([10, 20, 30, 40]);
    expect([...fromDataUrl(dataUrl(png))]).toEqual([...png]);
    expect(() => rgbaPng(2, 2, new Uint8Array(3))).toThrow();
  });

  it('splits a big image into stored blocks of at most 64K', () => {
    const size = 200;
    const rgba = new Uint8Array(size * size * 4).fill(77);
    const image = decode(rgbaPng(size, size, rgba));
    expect([image.width, image.height]).toEqual([size, size]);
    expect(image.pixel(size - 1, size - 1)).toEqual([77, 77, 77, 77]);
  });
});

describe('the mannequin', () => {
  it("is the very person the scene paints, pixel for pixel, with the scene's colours and opacity", () => {
    const canvas = paintPerson(outfit);
    const picture = personPicture(outfit);
    expect([picture.width, picture.height]).toEqual([canvas.width, canvas.height]);
    const image = decode(fromDataUrl(picture.url));
    expect([image.width, image.height]).toEqual([canvas.width, canvas.height]);
    let painted = 0;
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        const i = y * canvas.width + x;
        const [r, g, b, a] = image.pixel(x, y);
        expect(a).toBe(Math.round(canvas.alpha[i]! * 255));
        if (a === 0) continue;
        painted++;
        const c = canvas.color[i]!;
        expect([r, g, b]).toEqual([(c >> 16) & 0xff, (c >> 8) & 0xff, c & 0xff]);
      }
    }
    expect(painted).toBeGreaterThan(200);
  });

  it('frames the head and shoulders or the head alone from the top of the same picture', () => {
    const full = personPicture(outfit);
    const bust = personPicture(outfit, {}, 'bust');
    const head = personPicture(outfit, {}, 'head');
    expect(bust.width).toBe(full.width);
    expect(bust.height).toBeLessThan(full.height);
    expect(head.height).toBeLessThan(bust.height);
    expect(head.height).toBeGreaterThan(15);
    const whole = decode(fromDataUrl(full.url));
    const top = decode(fromDataUrl(head.url));
    for (let y = 0; y < top.height; y++)
      for (let x = 0; x < top.width; x++) expect(top.pixel(x, y)).toEqual(whole.pixel(x, y));
  });

  it('keeps a picture once painted and paints a pose or another outfit anew', () => {
    expect(personPicture(outfit)).toBe(personPicture(outfit));
    expect(personPicture(outfit, { eyes: 'closed' }).url).not.toBe(personPicture(outfit).url);
    expect(personPicture({ ...outfit, skin: '#5c3a24' }).url).not.toBe(personPicture(outfit).url);
    expect(personPicture({ ...outfit }, {}, 'full')).toBe(personPicture(outfit));
  });
});

describe('the ready-made outfits', () => {
  it('dress the whole person and keep the skin and the hair style', () => {
    for (const preset of PRESETS) {
      const dressed = presetOutfit(preset, outfit);
      expect(isOutfit(dressed), preset).toBe(true);
      expect(dressed.skin).toBe(outfit.skin);
      expect(dressed.hair.style).toBe(outfit.hair.style);
      expect(dressed).not.toBe(outfit);
      expect(dressed.hair).not.toBe(outfit.hair);
    }
    expect(presetOutfit('corporate', outfit)).toMatchObject({ top: { style: 'suit' }, accessory: 'tie' });
    expect(presetOutfit('garage', outfit)).toMatchObject({
      top: { style: 'hoodie' },
      headwear: 'headphones',
    });
    expect(presetOutfit('cyberpunk', outfit).hair.color).toBe('#22d3ee');
    expect(presetOutfit('cyberpunk', outfit).glasses).toBe('dark');
  });

  it('throws the die for someone new, and keeps only proper colours', () => {
    const looks = new Set<string>();
    for (let i = 0; i < 12; i++) {
      const look = randomLook();
      expect(isOutfit(look)).toBe(true);
      looks.add(JSON.stringify(look));
    }
    expect(looks.size).toBeGreaterThan(1);
    expect(cleanColor(' #3D7FD9 ')).toBe('#3d7fd9');
    expect(cleanColor('#3d7f')).toBeNull();
    expect(cleanColor('red')).toBeNull();
  });
});
