/**
 * Test support: reads the alpha of the exported cat part textures, so tests can
 * check hit shapes against the painted pixels themselves. Decodes the PNGs with
 * built-in web APIs (no dependency) and is imported by tests only.
 */
import { EXPORT_DIR, rigOf, type CharacterName } from './art';
import { alphaMask, type AlphaMask, type PartMasks } from './mask';

/** Every cat part texture as a base64 data URL, keyed by its path. */
const TEXTURES = import.meta.glob<string>(
  ['../../art/cats/export/*/parts/*.png', '../../art/helenka/export/*/parts/*.png'],
  { query: '?inline', import: 'default', eager: true },
);

/** Alpha (0–255) of every pixel of a texture, row by row. */
export interface AlphaMap {
  readonly width: number;
  readonly height: number;
  readonly alpha: Uint8Array;
}

function bytesOf(dataUrl: string): Uint8Array<ArrayBuffer> {
  const binary = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function inflate(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Samples per pixel of each PNG colour type. */
const CHANNELS: Readonly<Record<number, number>> = {
  0: 1, // grayscale
  2: 3, // RGB
  3: 1, // palette index
  4: 2, // grayscale + alpha
  6: 4, // RGBA
};

/**
 * Decodes a non-interlaced PNG into its alpha, whatever colour type the art
 * exporter chose: palette (1 to 8 bits, alpha from the transparency table),
 * grayscale (1 to 8 bits) and RGB (8 bits), opaque except for an optional
 * transparent colour, and grayscale + alpha and RGBA (8 bits). 16-bit images
 * are not supported.
 */
export async function decodeAlpha(png: Uint8Array<ArrayBuffer>): Promise<AlphaMap> {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 3;
  let transparency = new Uint8Array(0);
  const compressed: Uint8Array[] = [];
  for (let offset = 8; offset < png.length;) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...png.subarray(offset + 4, offset + 8));
    const body = png.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      const [depth = 0, color = 0, , , interlace] = body.subarray(8);
      bitDepth = depth;
      colorType = color;
      const lowDepthOk = colorType === 0 || colorType === 3;
      const supported =
        CHANNELS[colorType] !== undefined &&
        (bitDepth === 8 || (lowDepthOk && [1, 2, 4].includes(bitDepth)));
      if (!supported || interlace !== 0) {
        throw new Error(`unsupported PNG: depth ${bitDepth}, colour ${colorType}`);
      }
    } else if (type === 'tRNS') {
      transparency = body.slice();
    } else if (type === 'IDAT') {
      compressed.push(body);
    }
    offset += 12 + length;
  }
  const channels = CHANNELS[colorType] ?? 1;
  const joined = new Uint8Array(compressed.reduce((sum, part) => sum + part.length, 0));
  compressed.reduce((at, part) => (joined.set(part, at), at + part.length), 0);
  const raw = await inflate(joined);
  // Undo each row's filter. Filters predict a byte from the byte one pixel to
  // the left (at least one byte back), the byte above and the one above-left.
  const stride = Math.ceil((width * channels * bitDepth) / 8);
  const step = Math.max(1, (channels * bitDepth) / 8);
  const bytes = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)] ?? 0;
    for (let x = 0; x < stride; x++) {
      const value = raw[y * (stride + 1) + 1 + x] ?? 0;
      const left = x >= step ? (bytes[y * stride + x - step] ?? 0) : 0;
      const up = y > 0 ? (bytes[(y - 1) * stride + x] ?? 0) : 0;
      const corner = x >= step && y > 0 ? (bytes[(y - 1) * stride + x - step] ?? 0) : 0;
      const predicted = [0, left, up, (left + up) >> 1, paeth(left, up, corner)][filter];
      if (predicted === undefined) {
        throw new Error(`unknown PNG filter ${filter}`);
      }
      bytes[y * stride + x] = (value + predicted) & 0xff;
    }
  }
  /** Sample `channel` of pixel (x, y). */
  const sample = (x: number, y: number, channel: number): number => {
    const bit = (x * channels + channel) * bitDepth;
    const byte = bytes[y * stride + (bit >> 3)] ?? 0;
    return (byte >> (8 - bitDepth - (bit & 7))) & ((1 << bitDepth) - 1);
  };
  /** The 16-bit value at a position of the transparency chunk. */
  const transparent16 = (index: number): number =>
    ((transparency[2 * index] ?? 0) << 8) | (transparency[2 * index + 1] ?? 0);
  const alphaOf = (x: number, y: number): number => {
    switch (colorType) {
      case 3:
        return transparency[sample(x, y, 0)] ?? 255;
      case 4:
        return sample(x, y, 1);
      case 6:
        return sample(x, y, 3);
      case 0:
        return transparency.length >= 2 && sample(x, y, 0) === transparent16(0) ? 0 : 255;
      default: {
        // RGB: one colour may be marked fully transparent.
        const keyed =
          transparency.length >= 6 && [0, 1, 2].every((c) => sample(x, y, c) === transparent16(c));
        return keyed ? 0 : 255;
      }
    }
  };
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      alpha[y * width + x] = alphaOf(x, y);
    }
  }
  return { width, height, alpha };
}

/** The alpha of one part texture of a character. */
export async function partAlpha(cat: CharacterName, part: string): Promise<AlphaMap> {
  const dataUrl = TEXTURES[`../../art/${EXPORT_DIR[cat]}/parts/${part}.png`];
  if (!dataUrl) {
    throw new Error(`no texture ${cat}/${part}`);
  }
  return decodeAlpha(bytesOf(dataUrl));
}

/**
 * The masks of all of a character's part textures, built from the exported
 * PNGs as the room scene builds them from the loaded images.
 */
export async function partMasks(cat: CharacterName): Promise<PartMasks> {
  const entries = await Promise.all(
    rigOf(cat).parts.map(async (part): Promise<[string, AlphaMask]> => {
      const { width, height, alpha } = await partAlpha(cat, part.id);
      return [part.id, alphaMask(width, height, alpha)];
    }),
  );
  return Object.fromEntries(entries);
}
