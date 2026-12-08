/**
 * A small PNG writer with no canvas behind it: the pixel cursors (ui/cursors.ts) and the
 * founder's portraits (ui/Mannequin.tsx) are a few kilobytes each, so their pixels are stored
 * as they are (zlib stored blocks, nothing compressed) and a data URL puts them in CSS or an
 * `<img>`. This runs the same in the browser, in Electron and in the tests, where there is no
 * canvas to draw on.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (const byte of bytes) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Four big-endian bytes. */
export function u32(n: number): number[] {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

/** One PNG chunk: its length, type, data and CRC. */
export function chunk(type: string, data: readonly number[] | Uint8Array): number[] {
  const body = new Uint8Array(4 + data.length);
  for (let i = 0; i < 4; i++) body[i] = type.charCodeAt(i);
  body.set(data, 4);
  return [...u32(data.length), ...body, ...u32(crc32(body))];
}

/** A zlib stream of `raw` as stored deflate blocks, each up to 65535 bytes. */
export function zlibStored(raw: Uint8Array): number[] {
  const zlib: number[] = [0x78, 0x01];
  for (let at = 0; at < raw.length; at += 0xffff) {
    const block = raw.subarray(at, at + 0xffff);
    const last = at + 0xffff >= raw.length ? 1 : 0;
    zlib.push(
      last,
      block.length & 0xff,
      block.length >>> 8,
      ~block.length & 0xff,
      (~block.length >>> 8) & 0xff,
    );
    for (const byte of block) zlib.push(byte);
  }
  zlib.push(...u32(adler32(raw)));
  return zlib;
}

/** A whole PNG file from its IHDR data and the chunks between it and IEND. */
export function pngFile(
  ihdr: readonly number[],
  chunks: readonly number[][],
  idat: readonly number[],
): Uint8Array {
  return new Uint8Array([
    ...PNG_SIGNATURE,
    ...chunk('IHDR', ihdr),
    ...chunks.flat(),
    ...chunk('IDAT', idat),
    ...chunk('IEND', []),
  ]);
}

/**
 * A PNG of straight (not premultiplied) 8-bit RGBA pixels, `width * height * 4` bytes, row by
 * row from the top.
 */
export function rgbaPng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  if (rgba.length !== width * height * 4)
    throw new Error(`rgbaPng: ${rgba.length} bytes for ${width}x${height}`);
  // One filter byte (none) before every row.
  const raw = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y++)
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  return pngFile([...u32(width), ...u32(height), 8, 6, 0, 0, 0], [], zlibStored(raw));
}

/** The PNG as a `data:` URL, for CSS and `<img>`. */
export function dataUrl(png: Uint8Array): string {
  let text = '';
  for (const byte of png) text += String.fromCharCode(byte);
  return `data:image/png;base64,${btoa(text)}`;
}
