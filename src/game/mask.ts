/**
 * Pure alpha masks of part textures: one bit per texture pixel, set where the
 * pixel is painted. No Phaser imports; the scene reads the pixels of the loaded
 * images and hands them in as plain data.
 */

/** Alpha (0–255) from which a pixel counts as painted: half covered. */
export const PAINTED_ALPHA = 128;

/** Painted pixels of one texture, one bit each, row by row. */
export interface AlphaMask {
  readonly width: number;
  readonly height: number;
  /** Bit `y * width + x` is set where pixel (x, y) is painted. */
  readonly bits: Uint8Array;
}

/** Alpha masks of a cat's part textures, keyed by part id. */
export type PartMasks = Readonly<Record<string, AlphaMask>>;

/**
 * Builds a mask from pixel data. `channels` is the number of values per pixel
 * with alpha last: 1 for a plain alpha map, 4 for RGBA image data.
 */
export function alphaMask(
  width: number,
  height: number,
  pixels: ArrayLike<number>,
  channels = 1,
  threshold = PAINTED_ALPHA,
): AlphaMask {
  const bits = new Uint8Array(Math.ceil((width * height) / 8));
  for (let index = 0; index < width * height; index++) {
    if ((pixels[index * channels + channels - 1] ?? 0) >= threshold) {
      bits[index >> 3] = (bits[index >> 3] ?? 0) | (1 << (index & 7));
    }
  }
  return { width, height, bits };
}

/**
 * Whether the mask is painted at a point given as fractions (0–1) of the
 * texture's width and height. Points outside the texture are not painted.
 */
export function maskPainted(mask: AlphaMask, u: number, v: number): boolean {
  const x = Math.floor(u * mask.width);
  const y = Math.floor(v * mask.height);
  if (x < 0 || y < 0 || x >= mask.width || y >= mask.height) {
    return false;
  }
  const index = y * mask.width + x;
  return ((mask.bits[index >> 3] ?? 0) & (1 << (index & 7))) !== 0;
}
