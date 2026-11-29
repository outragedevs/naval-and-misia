import { describe, expect, it } from 'vitest';
import { packShelves, type Placement } from './atlas';

function overlaps(a: Placement, b: Placement, padding: number): boolean {
  return (
    a.x < b.x + b.width + padding &&
    b.x < a.x + a.width + padding &&
    a.y < b.y + b.height + padding &&
    b.y < a.y + a.height + padding
  );
}

describe('packShelves', () => {
  const items = Array.from({ length: 40 }, (_, i) => ({
    key: `item-${i}`,
    width: 20 + ((i * 37) % 180),
    height: 10 + ((i * 53) % 140),
  }));

  it('places every item once, padded apart and inside the atlas', () => {
    const padding = 2;
    const packing = packShelves(items, 512, padding);

    expect(packing.placements.map((p) => p.key).toSorted()).toEqual(
      items.map((item) => item.key).toSorted(),
    );
    for (const [i, a] of packing.placements.entries()) {
      expect(a.x).toBeGreaterThanOrEqual(padding);
      expect(a.y).toBeGreaterThanOrEqual(padding);
      expect(a.x + a.width + padding).toBeLessThanOrEqual(packing.width);
      expect(a.y + a.height + padding).toBeLessThanOrEqual(packing.height);
      expect(packing.width).toBeLessThanOrEqual(512);
      for (const b of packing.placements.slice(i + 1)) {
        expect(overlaps(a, b, padding), `${a.key} / ${b.key}`).toBe(false);
      }
    }
  });

  it('keeps sizes unchanged', () => {
    const packing = packShelves(items, 512, 2);
    for (const placement of packing.placements) {
      const item = items.find((candidate) => candidate.key === placement.key);
      expect(placement.width).toBe(item?.width);
      expect(placement.height).toBe(item?.height);
    }
  });

  it('refuses items wider than the atlas', () => {
    expect(() => packShelves([{ key: 'wide', width: 600, height: 4 }], 512, 2)).toThrow(/wider/);
  });

  it('refuses a packing taller than allowed', () => {
    const tall = packShelves(items, 512, 2);
    expect(packShelves(items, 512, 2, tall.height).height).toBe(tall.height);
    expect(() => packShelves(items, 512, 2, tall.height - 1)).toThrow(/taller/);
  });
});
