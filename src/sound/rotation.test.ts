import { describe, expect, it } from 'vitest';
import { VariantRotation } from './rotation';

/** A repeatable pseudo-random sequence in [0, 1). */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

/** Picks a variant and, as the engine does once its file starts, records it. */
function play(
  rotation: VariantRotation,
  key: string,
  count: number,
  available?: (index: number) => boolean,
): number {
  const index = rotation.pick(key, count, available);
  if (index >= 0) {
    rotation.started(key, index);
  }
  return index;
}

describe('VariantRotation', () => {
  it('never picks the same variant twice in a row', () => {
    for (const count of [2, 3, 5]) {
      const rotation = new VariantRotation(seeded(count));
      let previous = -1;
      const seen = new Set<number>();
      for (let i = 0; i < 500; i++) {
        const index = play(rotation, 'pool', count);
        expect(index).toBeGreaterThanOrEqual(0);
        expect(index).toBeLessThan(count);
        expect(index).not.toBe(previous);
        seen.add(index);
        previous = index;
      }
      expect(seen.size).toBe(count);
    }
  });

  it('alternates between two variants', () => {
    const rotation = new VariantRotation(() => 0.99);
    const picks = Array.from({ length: 6 }, () => play(rotation, 'purr', 2));
    expect(picks).toEqual([1, 0, 1, 0, 1, 0]);
  });

  it('copes with the extremes of the random source', () => {
    for (const value of [0, 0.999_999_999]) {
      const rotation = new VariantRotation(() => value);
      let previous = -1;
      for (let i = 0; i < 10; i++) {
        const index = play(rotation, 'pool', 3);
        expect(index).not.toBe(previous);
        expect(index).toBeLessThan(3);
        previous = index;
      }
    }
  });

  it('keeps pools apart', () => {
    const rotation = new VariantRotation(() => 0);
    expect(play(rotation, 'a', 3)).toBe(0);
    expect(play(rotation, 'b', 3)).toBe(0);
    expect(play(rotation, 'a', 3)).toBe(1);
  });

  it('repeats a single variant and gives -1 for an empty pool', () => {
    const rotation = new VariantRotation(() => 0.5);
    expect([play(rotation, 'one', 1), play(rotation, 'one', 1)]).toEqual([0, 0]);
    expect(play(rotation, 'none', 0)).toBe(-1);
  });

  it('starts afresh when the pool shrinks below the last pick', () => {
    const rotation = new VariantRotation(() => 0.99);
    expect(play(rotation, 'pool', 4)).toBe(3);
    expect(play(rotation, 'pool', 2)).toBe(1);
  });

  it('picks only among the variants still available', () => {
    const rotation = new VariantRotation(seeded(7));
    const broken = new Set([1]);
    for (let i = 0; i < 50; i++) {
      expect(play(rotation, 'steps', 3, (index) => !broken.has(index))).not.toBe(1);
    }
  });

  it('repeats the last available variant rather than giving up, and gives -1 when none is left', () => {
    const rotation = new VariantRotation(() => 0.5);
    expect(play(rotation, 'steps', 2, (index) => index === 0)).toBe(0);
    expect(play(rotation, 'steps', 2, (index) => index === 0)).toBe(0);
    expect(play(rotation, 'steps', 2, () => false)).toBe(-1);
  });

  it('counts only a variant that started as the last one', () => {
    // Variant 0 played; variant 1 is picked but its file fails to load, so the
    // retry must not fall back to 0 while 2 is still there.
    const rotation = new VariantRotation(() => 0);
    expect(play(rotation, 'purr', 3)).toBe(0);
    expect(rotation.pick('purr', 3)).toBe(1);
    expect(rotation.pick('purr', 3, (index) => index !== 1)).toBe(2);
    rotation.started('purr', 2);
    expect(rotation.pick('purr', 3, (index) => index !== 1)).toBe(0);
  });

  it('lets a pick overtaken by another channel be caught before it starts', () => {
    // Both cats start walking before the step files arrive: both pick 0.
    const rotation = new VariantRotation(() => 0);
    const first = rotation.pick('steps', 3);
    const second = rotation.pick('steps', 3);
    expect([first, second]).toEqual([0, 0]);
    // The first cat's file arrives and starts.
    expect(rotation.fits('steps', first, 3)).toBe(true);
    rotation.started('steps', first);
    // The second pick would now repeat it, so the second cat picks again.
    expect(rotation.fits('steps', second, 3)).toBe(false);
    const again = rotation.pick('steps', 3);
    expect(again).toBe(1);
    expect(rotation.fits('steps', again, 3)).toBe(true);
  });

  it('still fits a repeat when no other variant is available', () => {
    const rotation = new VariantRotation(() => 0);
    rotation.started('steps', 0);
    expect(rotation.fits('steps', 0, 1)).toBe(true);
    // A failed variant does not count as another choice, nor as played.
    expect(rotation.fits('steps', 0, 2, (index) => index !== 1)).toBe(true);
    expect(rotation.fits('steps', 1, 2, (index) => index !== 1)).toBe(false);
    expect(rotation.fits('steps', 0, 2)).toBe(false);
  });

  it('does not record a pick that never starts', () => {
    const rotation = new VariantRotation(() => 0);
    expect(rotation.pick('meow', 2)).toBe(0);
    expect(rotation.pick('meow', 2)).toBe(0);
  });

  it('does not count a variant cancelled before it was heard', () => {
    const rotation = new VariantRotation(() => 0);
    // A played; B was planned and then cancelled before it began.
    rotation.started('purr', 0);
    expect(rotation.pick('purr', 2)).toBe(1);
    rotation.started('purr', 1);
    rotation.cancelled('purr', 1);
    // The next audible purr is B, not A again.
    expect(rotation.pick('purr', 2)).toBe(1);
  });

  it('forgets a cancelled first pick entirely, and ignores a cancel overtaken by another start', () => {
    const rotation = new VariantRotation(() => 0);
    rotation.started('purr', 0);
    rotation.cancelled('purr', 0);
    expect(rotation.fits('purr', 0, 2)).toBe(true);
    rotation.started('purr', 0);
    rotation.started('purr', 1);
    rotation.cancelled('purr', 0);
    expect(rotation.pick('purr', 2)).toBe(0);
  });

  it('counts a variant scheduled ahead only once it is heard', () => {
    const rotation = new VariantRotation(() => 0);
    // Naval's footsteps: file 0 started at 10 s, file 1 scheduled ahead for
    // 11.2 s. Misia starts walking at 10.5 s: what was heard last is file 0.
    rotation.started('cat-steps', 0, 10);
    rotation.started('cat-steps', 1, 11.2);
    expect(rotation.lastHeard('cat-steps', 10.5)).toBe(0);
    expect(rotation.pick('cat-steps', 2, () => true, 10.5)).toBe(1);
    // Once file 1 starts, it is the one heard last; Naval's chain picks its
    // successor from the others.
    expect(rotation.lastHeard('cat-steps', 11.2)).toBe(1);
    expect(rotation.pick('cat-steps', 2, () => true, 11.2)).toBe(0);
  });

  it('forgets a variant cancelled before its start, by its start time', () => {
    const rotation = new VariantRotation(() => 0);
    rotation.started('purr', 0, 1);
    rotation.started('purr', 1, 5);
    rotation.cancelled('purr', 1, 5);
    expect(rotation.lastHeard('purr', 6)).toBe(0);
  });
});
