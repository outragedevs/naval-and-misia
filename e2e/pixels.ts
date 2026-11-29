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

/** A rectangle in CSS pixels of the page. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The smallest whole-pixel page rectangle inside `box` that holds all
 * `points` (fractions of `box`), and each point as a whole-pixel offset into
 * that rectangle. The pixel of a point is fixed before cropping, so a point
 * reads the same pixel whatever else is sampled with it. Screenshotting only this rectangle instead of the whole element
 * keeps each sample cheap on slow, software-rendered machines (CI), where a
 * full-canvas screenshot plus decode took longer than some polls allow.
 */
export function clipAround(
  box: Box,
  points: readonly RelativePoint[],
): { clip: Box; pixels: { x: number; y: number }[] } {
  if (points.length === 0) {
    throw new Error('no points to sample');
  }
  const xs = points.map(({ x }) => box.x + x * box.width);
  const ys = points.map(({ y }) => box.y + y * box.height);
  // One pixel past the largest point so that point's pixel is inside, but
  // never past the element.
  const left = Math.max(Math.floor(box.x), Math.floor(Math.min(...xs)));
  const top = Math.max(Math.floor(box.y), Math.floor(Math.min(...ys)));
  const right = Math.min(box.x + box.width, Math.floor(Math.max(...xs)) + 1);
  const bottom = Math.min(box.y + box.height, Math.floor(Math.max(...ys)) + 1);
  const clip = {
    x: left,
    y: top,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  };
  return {
    clip,
    pixels: xs.map((x, index) => ({
      x: Math.min(clip.width - 1, Math.floor(x) - clip.x),
      y: Math.min(clip.height - 1, Math.floor(ys[index] ?? clip.y) - clip.y),
    })),
  };
}

/**
 * Reads pixel colours of an element as they appear on screen.
 *
 * Uses a screenshot instead of reading the canvas directly, so it works the
 * same for WebGL (whose drawing buffer is cleared after each frame) and
 * Canvas 2D. Only the part of the page around the points is captured (see
 * `clipAround`). The PNG is decoded in the page to avoid a PNG dependency.
 */
export async function samplePixels(
  page: Page,
  element: Locator,
  points: readonly RelativePoint[],
): Promise<Rgb[]> {
  const box = await element.boundingBox();
  if (!box) {
    throw new Error('element has no box');
  }
  const { clip, pixels: inClip } = clipAround(box, points);
  // One pixel per CSS pixel: on a high-density screen (the touch tests run
  // at device pixel ratio 3) a device-pixel screenshot has nine times the
  // pixels to render, encode and decode, which on a software-GL runner made
  // a single sample take over 15 s. Points are given in CSS pixels anyway.
  const png = await page.screenshot({ clip, animations: 'disabled', scale: 'css' });
  return page.evaluate(
    async ({ data, pixels: offsets, clipWidth, clipHeight }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const scratch = document.createElement('canvas');
      scratch.width = image.width;
      scratch.height = image.height;
      const context = scratch.getContext('2d', { willReadFrequently: true });
      if (!context) {
        throw new Error('2D canvas context unavailable');
      }
      context.drawImage(image, 0, 0);
      // One read for all points instead of one per point.
      const pixels = context.getImageData(0, 0, image.width, image.height).data;
      // The offsets are in CSS pixels; scale in case the image is not.
      const scaleX = image.width / clipWidth;
      const scaleY = image.height / clipHeight;
      return offsets.map(({ x, y }) => {
        const px = Math.min(image.width - 1, Math.floor(x * scaleX));
        const py = Math.min(image.height - 1, Math.floor(y * scaleY));
        const offset = (py * image.width + px) * 4;
        return { r: pixels[offset] ?? 0, g: pixels[offset + 1] ?? 0, b: pixels[offset + 2] ?? 0 };
      });
    },
    {
      data: png.toString('base64'),
      pixels: inClip,
      clipWidth: clip.width,
      clipHeight: clip.height,
    },
  );
}
