import type Phaser from 'phaser';

/** A sound event as the hook records it (SoundEvent in src/sound/events.ts). */
interface RecordedSoundEvent {
  readonly type: string;
}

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
 * clock moves.) `window.e2eSoundEvents` lists every sound event the game
 * dispatched, in order (whether or not audio has started).
 */
export function installTestHook(
  game: Phaser.Game,
  /** listenToSoundEvents in src/sound/sound.ts, passed in so this file stays free of it. */
  listenToSounds?: (listener: (event: RecordedSoundEvent) => void) => void,
): void {
  if (!new URLSearchParams(window.location.search).has(TEST_HOOK_PARAM)) {
    return;
  }
  const soundEvents: RecordedSoundEvent[] = [];
  listenToSounds?.((event) => {
    soundEvents.push(event);
  });
  Object.assign(window, {
    e2eSoundEvents: soundEvents,
    e2eDrawing(on: boolean): void {
      for (const scene of game.scene.getScenes(false)) {
        scene.sys.setVisible(on);
      }
    },
  });
}
