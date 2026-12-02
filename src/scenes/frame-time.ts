/**
 * One source of time for the room: its story clock (PlayClock), its tweens
 * and its timers all advance by the same step per frame, `frameStep` of the
 * frame delta Phaser hands the scene (src/game/clock.ts). Left alone, Phaser's
 * TweenManager measures its own time with `Date.now()` (and skips a gap over
 * 500 ms down to 33 ms) and its time Clock adds the full frame delta, so with
 * uneven frames the animations ran on a different time from the story, and
 * the story's bounds (the session budget, src/game/session.ts) did not hold
 * in the time the child sees. Here the tweens take their step from the
 * frame's delta instead, and the timers the capped one.
 *
 * Phaser's order within a frame (Systems.step): PRE_UPDATE, UPDATE (the
 * TweenManager and the time Clock step on it), then the scene's `update`
 * (which ticks the PlayClock with the same delta). Typed structurally, so it
 * can be tested without Phaser.
 */
import { frameStep } from '../game/clock';

/** The parts of a Phaser scene this touches. */
export interface FrameTimeScene {
  readonly events: {
    on(event: string, listener: (time: number, delta: number) => void, context?: unknown): unknown;
    off(event: string, listener: (time: number, delta: number) => void, context?: unknown): unknown;
    once(event: string, listener: () => void): unknown;
  };
  readonly tweens: { getDelta(tick?: boolean): number; time: number };
  readonly time: { update(time: number, delta: number): void };
}

/** Phaser's scene event names (Phaser.Scenes.Events), kept here so tests need no Phaser. */
export const SCENE_EVENTS = {
  preUpdate: 'preupdate',
  update: 'update',
  shutdown: 'shutdown',
} as const;

/**
 * Makes the scene's tweens and timers advance by the frame's `frameStep`, as
 * its PlayClock does. Call in the scene's `create`, after its plugins have
 * started; undone when the scene shuts down (a restart calls it again).
 */
export function shareFrameTime(scene: FrameTimeScene): void {
  let step = 0;
  const preUpdate = (_time: number, delta: number): void => {
    step = frameStep(delta);
  };
  scene.events.on(SCENE_EVENTS.preUpdate, preUpdate);
  const tweens = scene.tweens;
  const ownDelta = tweens.getDelta.bind(tweens);
  // TweenManager.step asks for its delta once per frame: this frame's step,
  // once (a second ask in the same frame gets nothing more).
  tweens.getDelta = () => {
    const delta = step;
    step = 0;
    tweens.time += delta / 1000;
    return delta;
  };
  const clock = scene.time;
  const update = clock.update.bind(clock);
  const timers = (time: number, delta: number): void => {
    update(time, frameStep(delta));
  };
  // oxlint-disable-next-line typescript/unbound-method -- removed by identity, with its context
  scene.events.off(SCENE_EVENTS.update, clock.update, clock);
  scene.events.on(SCENE_EVENTS.update, timers);
  scene.events.once(SCENE_EVENTS.shutdown, () => {
    // The Clock removes its own listener on shutdown and adds it again on start.
    scene.events.off(SCENE_EVENTS.preUpdate, preUpdate);
    scene.events.off(SCENE_EVENTS.update, timers);
    tweens.getDelta = ownDelta;
  });
}
