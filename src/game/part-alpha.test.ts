import { describe, expect, it } from 'vitest';
import { decodeAlpha } from './part-alpha.testing';

/** CRC-32 of PNG chunks (type and data). */
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(
    Array.from(type, (char) => char.charCodeAt(0)),
    4,
  );
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

async function deflate(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/**
 * Encodes an 8-bit PNG from rows of pixel samples. Row y uses filter y % 5,
 * so five rows exercise every filter type.
 */
async function encodePng(options: {
  colorType: number;
  pixels: readonly (readonly (readonly number[])[])[];
  palette?: readonly number[];
  transparency?: readonly number[];
}): Promise<Uint8Array<ArrayBuffer>> {
  const { colorType, pixels } = options;
  const height = pixels.length;
  const width = pixels[0]?.length ?? 0;
  const rows = pixels.map((row) => row.flat());
  const step = pixels[0]?.[0]?.length ?? 1;
  const raw: number[] = [];
  rows.forEach((row, y) => {
    const filter = y % 5;
    raw.push(filter);
    row.forEach((value, x) => {
      const left = x >= step ? (row[x - step] ?? 0) : 0;
      const up = y > 0 ? (rows[y - 1]?.[x] ?? 0) : 0;
      const corner = x >= step && y > 0 ? (rows[y - 1]?.[x - step] ?? 0) : 0;
      const predicted = [0, left, up, (left + up) >> 1, paeth(left, up, corner)][filter] ?? 0;
      raw.push((value - predicted) & 0xff);
    });
  });
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, colorType, 0, 0, 0], 8);
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    ...(options.palette ? [chunk('PLTE', new Uint8Array(options.palette))] : []),
    ...(options.transparency ? [chunk('tRNS', new Uint8Array(options.transparency))] : []),
    chunk('IDAT', await deflate(new Uint8Array(raw))),
    chunk('IEND', new Uint8Array(0)),
  ];
  const png = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  parts.reduce((at, part) => (png.set(part, at), at + part.length), 0);
  return png;
}

const WIDTH = 7;
const HEIGHT = 5;

/** A varied value per pixel and channel, so every filter predicts something. */
const value = (x: number, y: number, channel: number): number =>
  (x * 37 + y * 53 + channel * 91) % 256;

/** Pixels of a WIDTH x HEIGHT image with `channels` samples each. */
function image(sample: (x: number, y: number) => number[]): number[][][] {
  return Array.from({ length: HEIGHT }, (_, y) =>
    Array.from({ length: WIDTH }, (_unused, x) => sample(x, y)),
  );
}

/** A palette index per pixel, for the palette image. */
const index = (x: number, y: number): number => (x + 2 * y) % 4;

/** Expected alpha, row by row. */
function alphaOf(alpha: (x: number, y: number) => number): number[] {
  return image((x, y) => [alpha(x, y)]).flat(2);
}

describe('decodeAlpha', () => {
  it('reads the alpha channel of RGBA images', async () => {
    const png = await encodePng({
      colorType: 6,
      pixels: image((x, y) => [0, 1, 2, 3].map((c) => value(x, y, c))),
    });
    const decoded = await decodeAlpha(png);
    expect([decoded.width, decoded.height]).toEqual([WIDTH, HEIGHT]);
    expect(Array.from(decoded.alpha)).toEqual(alphaOf((x, y) => value(x, y, 3)));
  });

  it('reads the alpha channel of grayscale + alpha images', async () => {
    const png = await encodePng({
      colorType: 4,
      pixels: image((x, y) => [value(x, y, 0), value(x, y, 1)]),
    });
    expect(Array.from((await decodeAlpha(png)).alpha)).toEqual(alphaOf((x, y) => value(x, y, 1)));
  });

  it('treats RGB images as opaque, except a transparent key colour', async () => {
    const pixels = image((x, y) => [0, 1, 2].map((c) => value(x, y, c)));
    const opaque = await decodeAlpha(await encodePng({ colorType: 2, pixels }));
    expect(Array.from(opaque.alpha)).toEqual(alphaOf(() => 255));
    // Key on the colour of pixel (3, 2), as 16-bit values.
    const key = [0, 1, 2].flatMap((c) => [0, value(3, 2, c)]);
    const keyed = await decodeAlpha(await encodePng({ colorType: 2, pixels, transparency: key }));
    expect(Array.from(keyed.alpha)).toEqual(alphaOf((x, y) => (x === 3 && y === 2 ? 0 : 255)));
  });

  it('treats grayscale images as opaque, except a transparent key gray', async () => {
    const pixels = image((x, y) => [value(x, y, 0)]);
    const opaque = await decodeAlpha(await encodePng({ colorType: 0, pixels }));
    expect(Array.from(opaque.alpha)).toEqual(alphaOf(() => 255));
    const keyed = await decodeAlpha(
      await encodePng({ colorType: 0, pixels, transparency: [0, value(1, 4, 0)] }),
    );
    expect(Array.from(keyed.alpha)).toEqual(
      alphaOf((x, y) => (value(x, y, 0) === value(1, 4, 0) ? 0 : 255)),
    );
  });

  it('reads the alpha of palette images from the transparency table', async () => {
    // Four palette entries; the table gives the first three an alpha.
    const png = await encodePng({
      colorType: 3,
      pixels: image((x, y) => [index(x, y)]),
      palette: Array.from({ length: 12 }, (_, i) => i * 20),
      transparency: [0, 100, 200],
    });
    expect(Array.from((await decodeAlpha(png)).alpha)).toEqual(
      alphaOf((x, y) => [0, 100, 200, 255][index(x, y)] ?? 255),
    );
  });

  it('rejects 16-bit images instead of misreading them', async () => {
    const png = await encodePng({ colorType: 6, pixels: image(() => [0, 0, 0, 0]) });
    png[24] = 16;
    await expect(decodeAlpha(png)).rejects.toThrow(/unsupported PNG/);
  });
});
