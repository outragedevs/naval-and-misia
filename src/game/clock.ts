/**
 * The story's clock: play time the child has actually seen. Pure, no Phaser.
 *
 * It adds each frame's delta, at most {@link MAX_FRAME_MS} per frame, so a
 * long stall adds at most one short frame, whatever the browser's frame
 * timestamps or Phaser's loop do (Phaser 4 hands `update` the raw frame
 * timestamp, which after a return to the tab includes the time spent in the
 * background). The room is not stepped at all while the page is hidden
 * (src/scenes/freeze.ts), so no frame of that time reaches the clock.
 */

/** The most one frame may add, in milliseconds (a few frames' worth). */
export const MAX_FRAME_MS = 100;

/**
 * The room's one time step for a frame whose delta (Phaser's frame delta,
 * after its own smoothing) is `delta` ms: at most {@link MAX_FRAME_MS}, never
 * negative. The story's clock, the room's tweens and its timers all advance
 * by exactly this (src/scenes/frame-time.ts), so every bound the story keeps
 * is in the same time the animations live in, whatever the frame rate.
 */
export function frameStep(delta: number): number {
  return Number.isFinite(delta) && delta > 0 ? Math.min(delta, MAX_FRAME_MS) : 0;
}

export class PlayClock {
  private elapsed = 0;

  /** One frame of the room: `delta` milliseconds passed ({@link frameStep}). */
  tick(delta: number): number {
    this.elapsed += frameStep(delta);
    return this.elapsed;
  }

  /** Play time so far, in milliseconds. */
  now(): number {
    return this.elapsed;
  }
}
