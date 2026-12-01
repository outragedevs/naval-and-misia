import { expect, type Page } from '@playwright/test';
import { WakeTiming } from '../src/game/wake';

/** Pages whose game is captured already (captureGame runs once per page). */
const captured = new WeakSet<Page>();

/**
 * Makes the page store its Phaser game as `window.capturedGame` as it boots
 * (on every load of the page), for tests that read the game's state; the
 * production code does not expose it. Before any page script runs, a
 * temporary setter on `Object.prototype` records the object on which
 * Phaser's Game constructor first assigns `pendingDestroy` (only Game and
 * the unused Arcade physics world have that property), turns the property
 * into a plain own property and removes itself. Call before the page loads;
 * a second call for the same page does nothing.
 */
export async function captureGame(page: Page): Promise<void> {
  if (captured.has(page)) {
    return;
  }
  captured.add(page);
  await page.addInitScript(() => {
    // The only way to reach the game without a hook in production code.
    // oxlint-disable-next-line no-extend-native
    Object.defineProperty(Object.prototype, 'pendingDestroy', {
      configurable: true,
      set(this: object, value: unknown) {
        Object.defineProperty(this, 'pendingDestroy', {
          configurable: true,
          enumerable: true,
          writable: true,
          value,
        });
        // Inlined: the init script runs in the page and cannot see outer helpers.
        if ('isBooted' in this && 'scene' in this && 'textures' in this) {
          // Stored untyped; `Window.capturedGame` declares the Game members used.
          Reflect.set(window, 'capturedGame', this);
          Reflect.deleteProperty(Object.prototype, 'pendingDestroy');
        }
      },
    });
  });
}

/**
 * Whether the wake-up is over (scene 0): the story has gone on to free play
 * and both cats stand at rest (an idle fidget included). Needs captureGame.
 */
export async function wakeUpOver(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const game: unknown = Reflect.get(window, 'capturedGame');
    if (game === undefined) {
      throw new Error('no captured game: call captureGame before the page loads');
    }
    const scenes: unknown = Reflect.get(Object(game), 'scene');
    const getScene: unknown = Reflect.get(Object(scenes), 'getScene');
    if (typeof getScene !== 'function') {
      return false;
    }
    const scene: unknown = Reflect.apply(getScene, scenes, ['Room']);
    const story: unknown = Reflect.get(Object(scene), 'story');
    const index: unknown = Reflect.get(Object(story), 'index');
    const cats: unknown = Reflect.get(Object(scene), 'cats');
    return (
      typeof index === 'number' &&
      index >= 1 &&
      Array.isArray(cats) &&
      cats.length === 2 &&
      cats.every((cat: unknown) =>
        ['idle', 'fidgeting'].includes(String(Reflect.get(Object(cat), 'activity'))),
      )
    );
  });
}

/**
 * Game time Phaser needs on the stopped clock to forget the frames before it:
 * it smooths each frame's delta over its last 10 deltas (TimeStep
 * `smoothStep`, `deltaHistory`), so the real-time frames before the pause,
 * long on a busy machine, would otherwise stretch the game time of the
 * first stepped frames by a load-dependent amount (measured up to 240 ms).
 * 10 frames of 16 ms, with room to spare.
 */
export const SMOOTHING_FLUSH = 250;

/**
 * Stops the page clock (installed with `page.clock.install()`) a moment from
 * now, then lets {@link SMOOTHING_FLUSH} pass, so from then on game time
 * follows the test's clock exactly. `pauseAt` only moves forward, and on a
 * busy machine the moment read from the page may have passed by the time it
 * arrives; then it reads again.
 */
export async function pauseClock(page: Page): Promise<void> {
  const now = await page.evaluate(() => Date.now());
  try {
    await page.clock.pauseAt(now + 100);
  } catch (error) {
    if (!String(error).includes('to the past')) {
      throw error;
    }
    await pauseClock(page);
    return;
  }
  await page.clock.runFor(SMOOTHING_FLUSH);
}

/**
 * Most game time the wake-up may take after the tap that picks a cat: the
 * other cat wakes {@link WakeTiming.otherWakes} later, and both stand at rest
 * within 1.9 s of that (the self-start test in e2e/smoke.spec.ts); the rest
 * is room to spare.
 */
export const WAKE_UP_MAX = WakeTiming.otherWakes + 5_000;

/**
 * Lets game time pass on the stopped page clock (see {@link pauseClock}),
 * `step` ms at a time, until the wake-up is over ({@link wakeUpOver}); fails
 * if it is not over within {@link WAKE_UP_MAX} of game time. Nothing here
 * waits on the wall clock: in real time the wake-up runs far slower than
 * real time on a slow machine (for its first 120 frames Phaser counts at most
 * 16.7 ms of game time per frame, TimeStep's cool-down), and on a
 * software-GL CI runner, at about 0.3 s per frame on a tablet-sized canvas, it
 * did not end within 30 s.
 */
export async function runUntilWakeUpOver(page: Page, step = 100): Promise<void> {
  for (let passed = 0; ; passed += step) {
    // oxlint-disable-next-line no-await-in-loop -- read after each step of the stopped clock
    if (await wakeUpOver(page)) {
      return;
    }
    expect(passed, `the wake-up is not over after ${passed} ms of game time`).toBeLessThan(
      WAKE_UP_MAX,
    );
    // oxlint-disable-next-line no-await-in-loop -- one step of the stopped clock at a time
    await page.clock.runFor(step);
  }
}

/** The wake-up's progress (scene 0, the story's first beat): its stage, and whether a touch was held. */
export async function wakeProgress(page: Page): Promise<{ stage: string; held: boolean }> {
  return page.evaluate(() => {
    const game: unknown = Reflect.get(window, 'capturedGame');
    if (game === undefined) {
      throw new Error('no captured game: call captureGame before the page loads');
    }
    const scenes: unknown = Reflect.get(Object(game), 'scene');
    const getScene: unknown = Reflect.get(Object(scenes), 'getScene');
    const scene: unknown =
      typeof getScene === 'function' ? Reflect.apply(getScene, scenes, ['Room']) : undefined;
    const beats: unknown = Reflect.get(Object(Reflect.get(Object(scene), 'story')), 'beats');
    const wake: unknown = Array.isArray(beats) ? beats[0] : undefined;
    const progress: unknown = Reflect.get(Object(wake), 'progress');
    const state: unknown = typeof progress === 'function' ? Reflect.apply(progress, wake, []) : {};
    return {
      stage: String(Reflect.get(Object(state), 'stage')),
      held: Reflect.get(Object(state), 'held') === true,
    };
  });
}

/**
 * Picks a sleeping cat the way a child does, `tap` being the tap on it.
 * While sound exists but is still locked (a build with the sound export,
 * before any touch), the first touch is held for the narrator's greeting:
 * it picks nobody, the cat stirs and the greeting starts (`holdsTouch` in
 * src/game/wake.ts). Then the tap is made once more, which picks the cat.
 * In a build without sound the first tap picks it. Fails if no cat is
 * picked. Needs captureGame; the cat must still sleep.
 */
export async function pickSleepingCat(page: Page, tap: () => Promise<void>): Promise<void> {
  const before = await wakeProgress(page);
  expect(before.stage, 'the cats still sleep').toBe('asleep');
  await tap();
  const after = await wakeProgress(page);
  if (after.stage === 'asleep' && after.held && !before.held) {
    await tap();
  }
  expect((await wakeProgress(page)).stage, 'a cat is picked').not.toBe('asleep');
}
