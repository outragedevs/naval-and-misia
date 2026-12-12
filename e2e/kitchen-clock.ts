import { expect, type Page } from '@playwright/test';
import type Phaser from 'phaser';

/**
 * Uses Phaser's update-only step on the stopped browser clock. Hiding scenes
 * still lets the renderer clear the full canvas on every frame, which is
 * expensive with a high-DPR viewport and software WebGL. The normal step is
 * restored before rendering the sampled frame and sending the next touch.
 */
export async function withoutKitchenRendering<T>(
  page: Page,
  advance: () => Promise<T>,
): Promise<T> {
  const normalStep = await page.evaluateHandle(() => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Read the running Phaser game captured by the test.
    const game = Reflect.get(window, 'capturedGame') as Phaser.Game;
    const callback = game.loop.callback;
    game.loop.callback = game.headlessStep.bind(game);
    return callback;
  });
  try {
    return await advance();
  } finally {
    try {
      await page.evaluate((callback) => {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Restore the captured game's bound render step.
        const game = Reflect.get(window, 'capturedGame') as Phaser.Game;
        game.loop.callback = callback;
      }, normalStep);
    } finally {
      await normalStep.dispose();
    }
  }
}

export async function stepKitchenClock(page: Page, ms: number): Promise<void> {
  await withoutKitchenRendering(page, () => page.clock.runFor(ms));
  await page.clock.runFor(20);
}

export async function stepKitchenUntil(
  page: Page,
  condition: () => Promise<boolean>,
  limit: number,
  interval: number,
): Promise<boolean> {
  const done = await withoutKitchenRendering(page, async () => {
    for (let elapsed = 0; elapsed < limit; elapsed += interval) {
      // oxlint-disable-next-line no-await-in-loop -- Advance the real paused scene a step at a time.
      await page.clock.runFor(interval);
      // oxlint-disable-next-line no-await-in-loop -- Sample before the scene can move on.
      if (await condition()) {
        return true;
      }
    }
    return false;
  });
  await page.clock.runFor(20);
  return done;
}

/** Let network artwork load and the living room create both cats on the running clock. */
export async function waitForLivingRoom(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Read the real scene captured by E2E.
          const game = Reflect.get(window, 'capturedGame') as Phaser.Game | undefined;
          const room = game?.scene.getScene('Room');
          if (!room?.sys.isActive() || Reflect.get(room, 'crossingDoor')) {
            return false;
          }
          const cats: unknown = Reflect.get(room, 'cats');
          return Array.isArray(cats) && cats.length === 2;
        }),
      { timeout: 30_000 },
    )
    .toBe(true);
}

/** Wait for the cats' actual arrival, including any movement that had to finish first. */
export async function finishDoorTravel(page: Page, destination: 'Room' | 'Kitchen'): Promise<void> {
  const arrived = () =>
    page.evaluate((name) => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Read the real scenes captured by E2E.
      const game = Reflect.get(window, 'capturedGame') as Phaser.Game;
      const scene = game.scene.getScene(name);
      return (
        scene.sys.isActive() && !Reflect.get(scene, name === 'Room' ? 'crossingDoor' : 'crossing')
      );
    }, destination);
  const done = await stepKitchenUntil(page, arrived, 25_000, 240);
  if (!done) {
    throw new Error(`The cats did not finish their visit to ${destination}`);
  }
}
