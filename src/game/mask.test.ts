import { describe, expect, it } from 'vitest';
import { alphaMask, maskPainted, PAINTED_ALPHA } from './mask';

/** Every pixel centre of a 3 x 2 mask, as painted or not. */
function pixels(mask: ReturnType<typeof alphaMask>): boolean[] {
  return [0, 1].flatMap((y) =>
    [0, 1, 2].map((x) => maskPainted(mask, (x + 0.5) / 3, (y + 0.5) / 2)),
  );
}

describe('alphaMask', () => {
  // 3 x 2 pixels; alpha row by row: 0 255 127 / 128 0 200.
  const alpha = [0, 255, PAINTED_ALPHA - 1, PAINTED_ALPHA, 0, 200];
  const painted = [false, true, false, true, false, true];

  it('marks pixels from half alpha up as painted', () => {
    expect(pixels(alphaMask(3, 2, alpha))).toEqual(painted);
  });

  it('reads the alpha channel of RGBA image data', () => {
    const rgba = alpha.flatMap((a) => [255, 255, 255, a]);
    expect(pixels(alphaMask(3, 2, rgba, 4))).toEqual(painted);
  });

  it('stores one bit per pixel', () => {
    expect(alphaMask(52, 69, new Uint8Array(52 * 69)).bits.byteLength).toBe(
      Math.ceil((52 * 69) / 8),
    );
  });

  it('treats points outside the texture as not painted', () => {
    const full = alphaMask(2, 2, [255, 255, 255, 255]);
    expect(maskPainted(full, 0, 0)).toBe(true);
    expect(maskPainted(full, 0.99, 0.99)).toBe(true);
    for (const [u, v] of [
      [-0.01, 0.5],
      [1, 0.5],
      [0.5, -0.01],
      [0.5, 1],
    ] as const) {
      expect(maskPainted(full, u, v)).toBe(false);
    }
  });
});
