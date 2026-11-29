import type { Locator, Page } from '@playwright/test';

export interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/** A point given as fractions (0–1) of the element's width and height. */
export interface RelativePoint {
  readonly x: number;
  readonly y: number;
}

/** Splits a 0xRRGGBB number into channels. */
export function rgb(hex: number): Rgb {
  return { r: (hex >> 16) & 0xff, g: (hex >> 8) & 0xff, b: hex & 0xff };
}

/** Largest per-channel difference between two colours. */
export function colorDistance(a: Rgb, b: Rgb): number {
  return Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b));
}

/**
 * Reads pixel colours of an element as they appear on screen.
 *
 * Uses a screenshot instead of reading the canvas directly, so it works the
 * same for WebGL (whose drawing buffer is cleared after each frame) and
 * Canvas 2D. The PNG is decoded in the page to avoid a PNG dependency.
 */
export async function samplePixels(
  page: Page,
  element: Locator,
  points: readonly RelativePoint[],
): Promise<Rgb[]> {
  const png = await element.screenshot({ animations: 'disabled' });
  return page.evaluate(
    async ({ data, points: relative }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const scratch = document.createElement('canvas');
      scratch.width = image.width;
      scratch.height = image.height;
      const context = scratch.getContext('2d');
      if (!context) {
        throw new Error('2D canvas context unavailable');
      }
      context.drawImage(image, 0, 0);
      return relative.map(({ x, y }) => {
        const px = Math.min(image.width - 1, Math.floor(x * image.width));
        const py = Math.min(image.height - 1, Math.floor(y * image.height));
        const [r = 0, g = 0, b = 0] = context.getImageData(px, py, 1, 1).data;
        return { r, g, b };
      });
    },
    { data: png.toString('base64'), points },
  );
}
