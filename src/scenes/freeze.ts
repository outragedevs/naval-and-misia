import Phaser from 'phaser';

/** Whether the page is shown: the one visibility check the room goes by. */
export function pageShown(): boolean {
  return document.visibilityState === 'visible';
}

/**
 * The room's one rule for a page that is not shown: nothing in it advances.
 * The scene is paused while the page is hidden and resumed when it is shown
 * again, so its tweens (walks, hops, rolling props, Mrs Helenka), its timers
 * (idles, holds), its `update` (the story clock) and its input all wait and go
 * on from the same point. Drawing goes on, so the frame stays as it was.
 *
 * The check runs at the start of every game step (before the scenes update)
 * and on `visibilitychange`, so it holds whether or not the browser still
 * delivers frames to a hidden page, and does not depend on what Phaser's own
 * loop does on a visibility change (in Phaser 4 that only resets the frame
 * delta; frames that still come step every scene as usual).
 *
 * Why pausing the scene freezes everything, from the Phaser 4.2 sources:
 * `SceneManager.update` steps only scenes whose status is at most RUNNING,
 * and `Systems.pause` sets PAUSED, so the scene's PRE_UPDATE and UPDATE
 * events stop; the time `Clock` and the `TweenManager` advance only from
 * those events. Timers add the frame delta, so they resume exactly. Tweens
 * measure time with `Date.now()` from `TweenManager.prevTime` (and would
 * skip a gap over 500 ms down to 33 ms, but take a shorter one in full; the
 * tween time is `prevTime - startTime`), so both are moved on by the hidden
 * span on resuming: it adds nothing.
 */
export function freezeWhileHidden(scene: Phaser.Scene, shown: () => boolean = pageShown): void {
  let frozen = false;
  const follow = (): void => {
    const isShown = shown();
    if (!isShown && !frozen && scene.sys.isActive()) {
      frozen = true;
      scene.sys.pause();
    } else if (isShown && frozen) {
      frozen = false;
      // Tween time is `prevTime - startTime`: move both past the hidden span.
      const tweens = scene.tweens;
      const hiddenFor = Math.max(0, Date.now() - tweens.prevTime);
      tweens.startTime += hiddenFor;
      tweens.prevTime += hiddenFor;
      scene.sys.resume();
    }
  };
  scene.game.events.on(Phaser.Core.Events.PRE_STEP, follow);
  document.addEventListener('visibilitychange', follow);
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
    scene.game.events.off(Phaser.Core.Events.PRE_STEP, follow);
    document.removeEventListener('visibilitychange', follow);
  });
}
