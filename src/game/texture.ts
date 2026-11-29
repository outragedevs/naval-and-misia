/**
 * Pure texture size math. No Phaser imports.
 *
 * The room SVGs are rasterised into textures at load time. A GPU refuses any
 * texture with a side longer than its `MAX_TEXTURE_SIZE` (2048 on some older
 * tablets), so the rasterising scale must keep every texture inside the limit
 * of the renderer the game actually runs on.
 */

import type { Size } from './layout';

/**
 * Longest texture side used with the Canvas renderer. Canvas 2D has no hard
 * texture limit, but huge canvases cost memory and some browsers cap their
 * area; this cap is large enough for the room art at full scale.
 */
export const CANVAS_TEXTURE_LIMIT = 4096;

/**
 * Longest texture side assumed when WebGL reports no usable limit. Every
 * WebGL device the game targets supports at least this size.
 */
export const FALLBACK_TEXTURE_LIMIT = 2048;

/**
 * Lowered scales are rounded down to a multiple of 1/1024. A power-of-two
 * step keeps `side * scale` exact in floating point, so rounding can never
 * push a side one pixel over the limit.
 */
const SCALE_STEP = 1024;

/**
 * The longest texture side to allow.
 *
 * @param webglLimit The WebGL renderer's `MAX_TEXTURE_SIZE`, or `null` for the
 *   Canvas renderer.
 */
export function textureLimit(webglLimit: number | null): number {
  if (webglLimit === null) {
    return CANVAS_TEXTURE_LIMIT;
  }
  return Number.isFinite(webglLimit) && webglLimit >= 1
    ? Math.floor(webglLimit)
    : FALLBACK_TEXTURE_LIMIT;
}

/**
 * Texture pixels per art unit for rasterising art of the given sizes: the
 * wanted scale where every side fits the limit, otherwise the largest lower
 * scale (a multiple of 1/1024) where the longest side fits.
 *
 * @param wanted Texture pixels per art unit on an unlimited device.
 * @param limit Longest texture side allowed, from `textureLimit()`.
 * @param sizes Sizes of the art in art units.
 */
export function fitTextureScale(wanted: number, limit: number, sizes: readonly Size[]): number {
  const longest = Math.max(0, ...sizes.map(({ width, height }) => Math.max(width, height)));
  if (longest === 0 || Math.ceil(longest * wanted) <= limit) {
    return wanted;
  }
  const scale = Math.floor((limit / longest) * SCALE_STEP) / SCALE_STEP;
  if (scale <= 0) {
    throw new Error(`art of ${longest} units cannot fit a ${limit} px texture`);
  }
  return scale;
}

/**
 * The texture column that holds art column `artX` of a layer rasterised at
 * `scale` into a texture `textureWidth` pixels wide.
 */
export function textureColumn(artX: number, scale: number, textureWidth: number): number {
  const column = Math.floor((artX + 0.5) * scale);
  return Math.min(Math.max(column, 0), Math.max(textureWidth - 1, 0));
}
