import { describe, expect, it } from 'vitest';
import { PerFrame } from './frame';

describe('PerFrame', () => {
  it('hands out the frame on screen until the next frame is drawn', () => {
    // A cat that faces right on screen; the first touch turns it left at
    // once, the second touch of the same event must still see it facing right.
    let facing = 1;
    const drawn = new PerFrame(() => ({ facing }));
    expect(drawn.get().facing).toBe(1);
    facing = -1;
    expect(drawn.get().facing).toBe(1);
    drawn.frameDrawn();
    expect(drawn.get().facing).toBe(-1);
  });

  it('reads at most once per frame', () => {
    let reads = 0;
    const drawn = new PerFrame(() => ++reads);
    drawn.get();
    drawn.get();
    expect(reads).toBe(1);
    drawn.frameDrawn();
    drawn.frameDrawn();
    expect(reads).toBe(1);
    drawn.get();
    expect(reads).toBe(2);
  });
});
