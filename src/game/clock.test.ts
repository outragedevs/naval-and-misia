import { describe, expect, it } from 'vitest';
import { MAX_FRAME_MS, PlayClock } from './clock';

describe('the play clock', () => {
  it('adds the frames the child sees', () => {
    const clock = new PlayClock();
    for (let frame = 0; frame < 60; frame++) {
      clock.tick(16);
    }
    expect(clock.now()).toBe(960);
  });

  it('adds at most one short frame for a long stall or the first frame back', () => {
    const clock = new PlayClock();
    clock.tick(65_000);
    expect(clock.now()).toBe(MAX_FRAME_MS);
    expect(MAX_FRAME_MS).toBeLessThanOrEqual(100);
  });

  it('ignores deltas that are no time at all', () => {
    const clock = new PlayClock();
    for (const delta of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      clock.tick(delta);
    }
    expect(clock.now()).toBe(0);
  });
});
