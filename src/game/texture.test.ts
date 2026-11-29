import { describe, expect, it } from 'vitest';
import {
  CANVAS_TEXTURE_LIMIT,
  FALLBACK_TEXTURE_LIMIT,
  fitTextureScale,
  textureColumn,
  textureLimit,
} from './texture';

/** The room background and light layers (art/room/layout.json). */
const LAYERS = [
  { width: 2000, height: 3200 },
  { width: 2000, height: 3200 },
];

describe('textureLimit', () => {
  it('uses the WebGL limit as reported', () => {
    expect(textureLimit(2048)).toBe(2048);
    expect(textureLimit(16384)).toBe(16384);
  });

  it('caps the Canvas renderer', () => {
    expect(textureLimit(null)).toBe(CANVAS_TEXTURE_LIMIT);
  });

  it('falls back when WebGL reports nothing usable', () => {
    expect(textureLimit(0)).toBe(FALLBACK_TEXTURE_LIMIT);
    expect(textureLimit(Number.NaN)).toBe(FALLBACK_TEXTURE_LIMIT);
  });
});

describe('fitTextureScale', () => {
  it('lowers the scale on a 2048 limit so no side exceeds it', () => {
    const scale = fitTextureScale(1, 2048, LAYERS);
    expect(scale).toBeLessThan(1);
    expect(Math.ceil(3200 * scale)).toBeLessThanOrEqual(2048);
    expect(Math.ceil(2000 * scale)).toBeLessThanOrEqual(2048);
    // Not lower than needed: one step more would overflow.
    expect(Math.ceil(3200 * (scale + 1 / 1024))).toBeGreaterThan(2048);
  });

  it('keeps the wanted scale on a 4096 limit', () => {
    expect(fitTextureScale(1, 4096, LAYERS)).toBe(1);
  });

  it('keeps the wanted scale on a 16384 limit', () => {
    expect(fitTextureScale(1, 16384, LAYERS)).toBe(1);
    expect(fitTextureScale(1.25, 16384, LAYERS)).toBe(1.25);
  });

  it('keeps the wanted scale for the Canvas cap', () => {
    expect(fitTextureScale(1, CANVAS_TEXTURE_LIMIT, LAYERS)).toBe(1);
  });

  it('keeps a side that exactly meets the limit', () => {
    expect(fitTextureScale(1, 3200, LAYERS)).toBe(1);
    expect(fitTextureScale(1, 3199, LAYERS)).toBeLessThan(1);
  });

  it('fits a raised wanted scale too', () => {
    const scale = fitTextureScale(1.25, 4096, LAYERS);
    expect(Math.ceil(3200 * scale)).toBeLessThanOrEqual(4096);
  });

  it('returns the wanted scale when there is nothing to fit', () => {
    expect(fitTextureScale(1, 2048, [])).toBe(1);
  });

  it('refuses a limit no scale can meet', () => {
    expect(() => fitTextureScale(1, 1, [{ width: 4000, height: 1 }])).toThrow(/cannot fit/);
  });
});

describe('textureColumn', () => {
  it('maps art columns one to one at scale 1', () => {
    expect(textureColumn(0, 1, 2000)).toBe(0);
    expect(textureColumn(11, 1, 2000)).toBe(11);
    expect(textureColumn(1999, 1, 2000)).toBe(1999);
  });

  it('maps art columns into a smaller texture and stays inside it', () => {
    const scale = fitTextureScale(1, 2048, LAYERS);
    const width = Math.floor(2000 * scale);
    expect(textureColumn(0, scale, width)).toBe(0);
    expect(textureColumn(1999, scale, width)).toBeLessThanOrEqual(width - 1);
    expect(textureColumn(1000, scale, width)).toBe(Math.floor(1000.5 * scale));
  });
});
