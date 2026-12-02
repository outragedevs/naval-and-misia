import { describe, expect, it } from 'vitest';
import { MAX_FRAME_MS, PlayClock } from '../game/clock';
import { SCENE_EVENTS, shareFrameTime, type FrameTimeScene } from './frame-time';

type Listener = (time: number, delta: number) => void;

/** A scene as Phaser steps it: PRE_UPDATE, UPDATE (tweens and timers), then `update`. */
function fakeScene() {
  const listeners = new Map<string, { fn: Listener | (() => void); context?: unknown }[]>();
  const timers: number[] = [];
  const time = {
    update(_time: number, delta: number): void {
      timers.push(delta);
    },
  };
  const tweens = {
    time: 0,
    getDelta(): number {
      // Phaser's own: Date.now() based, never what the frame had.
      return 12_345;
    },
  };
  const events = {
    on(event: string, fn: Listener, context?: unknown) {
      listeners.set(event, [...(listeners.get(event) ?? []), { fn, context }]);
    },
    off(event: string, fn: Listener, context?: unknown) {
      listeners.set(
        event,
        (listeners.get(event) ?? []).filter((each) => each.fn !== fn || each.context !== context),
      );
    },
    once(event: string, fn: () => void) {
      listeners.set(event, [...(listeners.get(event) ?? []), { fn }]);
    },
    emit(event: string, ...args: [number, number] | []) {
      for (const { fn, context } of listeners.get(event) ?? []) {
        Reflect.apply(fn, context, args);
      }
    },
  };
  // The time Clock listens on UPDATE as Phaser starts it.
  // oxlint-disable-next-line typescript/unbound-method -- registered with its context, as Phaser does
  events.on(SCENE_EVENTS.update, time.update, time);
  const scene: FrameTimeScene = { events, tweens, time };
  return { scene, events, tweens, timers };
}

describe('one time for the story, the tweens and the timers', () => {
  it('advances the clock, the tweens and the timers by the same step for 16, 190 and 700 ms frames', () => {
    const { scene, events, tweens, timers } = fakeScene();
    shareFrameTime(scene);
    const clock = new PlayClock();
    let at = 0;
    for (const raw of [16, 190, 700, 16, 700, 190]) {
      at += raw;
      const before = clock.now();
      events.emit(SCENE_EVENTS.preUpdate, at, raw);
      events.emit(SCENE_EVENTS.update, at, raw);
      // TweenManager.update asks for its delta in UPDATE.
      const tween = tweens.getDelta();
      clock.tick(raw);
      const step = Math.min(raw, MAX_FRAME_MS);
      expect([clock.now() - before, tween, timers.at(-1)]).toEqual([step, step, step]);
      // A second ask in the same frame gets nothing more.
      expect(tweens.getDelta()).toBe(0);
    }
    expect(timers).toHaveLength(6);
  });

  it('gives Phaser its own time back when the scene shuts down', () => {
    const { scene, events, tweens, timers } = fakeScene();
    shareFrameTime(scene);
    events.emit(SCENE_EVENTS.shutdown);
    events.emit(SCENE_EVENTS.update, 0, 700);
    expect(tweens.getDelta()).toBe(12_345);
    // Phaser adds the Clock's own listener again on start; ours is gone.
    expect(timers).toEqual([]);
  });
});
