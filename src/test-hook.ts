import type Phaser from 'phaser';

/** Query parameter that installs the hook (see {@link installTestHook}). */
export const TEST_HOOK_PARAM = 'e2e-step';

/**
 * Test hook for the e2e smoke tests (e2e/smoke.spec.ts), installed only when
 * the page URL carries `?e2e-step`; a normal page load never has it.
 *
 * `window.e2eDrawing(false)` stops drawing the scenes, `true` draws them
 * again. The game keeps running frame by frame meanwhile: input, scenes,
 * tweens and timers update as usual. The tests let seconds of game time pass
 * on the stopped page clock this way at the cost of the game logic only, and
 * draw just the frame they sample; drawing every frame costs about 0.3 s per
 * frame on a software-GL CI runner. (Phaser's headlessStep cannot replace
 * the clock: tweens take their time from `Date.now()`, which only the page
 * clock moves.)
 */
export function installTestHook(game: Phaser.Game): void {
  if (!new URLSearchParams(window.location.search).has(TEST_HOOK_PARAM)) {
    return;
  }
  Object.assign(window, {
    e2eDrawing(on: boolean): void {
      for (const scene of game.scene.getScenes(false)) {
        scene.sys.setVisible(on);
      }
    },
  });
}
