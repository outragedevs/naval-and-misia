import type Phaser from 'phaser';
import { blendPoses, type PoseState } from '../game/rig';

/**
 * The tweens every rigged character is animated with (the cats and Mrs
 * Helenka): easing from one resolved pose into another, and a gait that
 * swings between two walk poses. `show` displays a blended pose.
 */

/** Eases from `from` into `to` over `duration` milliseconds. */
export function tweenPose(
  scene: Phaser.Scene,
  from: PoseState,
  to: PoseState,
  duration: number,
  show: (pose: PoseState) => void,
  onComplete?: () => void,
): Phaser.Tweens.Tween {
  return scene.tweens.addCounter({
    from: 0,
    to: 1,
    duration,
    ease: 'Sine.easeInOut',
    onUpdate: (tween) => {
      show(blendPoses(from, to, tween.getValue() ?? 1));
    },
    onComplete: () => {
      onComplete?.();
    },
  });
}

/** Swings between two walk poses, one step every `step` milliseconds, until stopped. */
export function tweenGait(
  scene: Phaser.Scene,
  stepA: PoseState,
  stepB: PoseState,
  step: number,
  show: (pose: PoseState) => void,
): Phaser.Tweens.Tween {
  return scene.tweens.addCounter({
    from: 0,
    to: 1,
    duration: step,
    ease: 'Sine.easeInOut',
    yoyo: true,
    repeat: -1,
    onUpdate: (tween) => {
      show(blendPoses(stepA, stepB, tween.getValue() ?? 0));
    },
  });
}
