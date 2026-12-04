import type { Page } from '@playwright/test';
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
