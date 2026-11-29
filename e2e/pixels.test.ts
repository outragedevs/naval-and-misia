import { describe, expect, it } from 'vitest';
import { clipAround, type Box } from './pixels';

/** The page pixel an offset into the clip stands for. */
function pixelOf(clip: Box, offset: { x: number; y: number }): { x: number; y: number } {
  return { x: clip.x + offset.x, y: clip.y + offset.y };
}

describe('clipAround', () => {
  const box = { x: 0, y: 0, width: 1280, height: 800 };

  it('captures only the area around the points', () => {
    const { clip } = clipAround(box, [
      { x: 0.25, y: 0.5 },
      { x: 0.3, y: 0.55 },
    ]);
    expect(clip).toEqual({ x: 320, y: 400, width: 65, height: 41 });
  });

  it('keeps every point on the pixel the full screenshot would read', () => {
    const points = [
      { x: 0.1234, y: 0.4321 },
      { x: 0.5, y: 0.5 },
      { x: 0.777, y: 0.1 },
    ];
    const { clip, pixels: inClip } = clipAround(box, points);
    inClip.forEach((point, index) => {
      const source = points[index] ?? { x: 0, y: 0 };
      expect(pixelOf(clip, point)).toEqual({
        x: Math.floor(source.x * box.width),
        y: Math.floor(source.y * box.height),
      });
    });
  });

  it('stays inside the element at its far edges', () => {
    const { clip, pixels } = clipAround(box, [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ]);
    expect(clip).toEqual(box);
    expect(pixelOf(clip, pixels[1] ?? { x: 0, y: 0 })).toEqual({ x: 1279, y: 799 });
  });

  it('follows an element that is not at the page origin', () => {
    const offset = { x: 10, y: 20, width: 100, height: 50 };
    const { clip, pixels } = clipAround(offset, [{ x: 0.5, y: 0.5 }]);
    expect(clip).toEqual({ x: 60, y: 45, width: 1, height: 1 });
    expect(pixelOf(clip, pixels[0] ?? { x: 1, y: 1 })).toEqual({ x: 60, y: 45 });
  });

  it('reads the same pixel for a point whatever is sampled with it', () => {
    // Fractions whose page position sits within rounding error of a pixel edge.
    const point = { x: 640 / 1280, y: 333 / 800 };
    const alone = clipAround(box, [point]);
    const together = clipAround(box, [{ x: 0.07, y: 0.91 }, point, { x: 0.93, y: 0.13 }]);
    expect(pixelOf(together.clip, together.pixels[1] ?? { x: 0, y: 0 })).toEqual(
      pixelOf(alone.clip, alone.pixels[0] ?? { x: 0, y: 0 }),
    );
    for (let i = 0; i < 400; i += 1) {
      const p = { x: (i * 37 + 0.5) / 1280 / 12, y: (i * 53 + 0.25) / 800 / 27 };
      const one = clipAround(box, [p]);
      const many = clipAround(box, [{ x: 0.011, y: 0.987 }, p, { x: 0.999, y: 0.003 }]);
      expect(pixelOf(many.clip, many.pixels[1] ?? { x: 0, y: 0 })).toEqual(
        pixelOf(one.clip, one.pixels[0] ?? { x: 0, y: 0 }),
      );
    }
  });

  it('rejects an empty point list', () => {
    expect(() => clipAround(box, [])).toThrow('no points');
  });
});
