import { expect, type Page } from '@playwright/test';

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
 * Waits, on the game's own state rather than a fixed time, until the
 * wake-up is over ({@link wakeUpOver}); however slow the machine.
 */
export async function untilWakeUpOver(page: Page, timeout = 30_000): Promise<void> {
  await expect.poll(async () => wakeUpOver(page), { timeout }).toBe(true);
}
