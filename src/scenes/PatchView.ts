import type Phaser from 'phaser';
import type { PartMasks } from '../game/mask';
import { placedPart, type PropPart } from '../game/props';
import type { Rect } from '../game/layout';
import type { Point } from '../game/play';
import { glideTime, PatchShow } from '../game/patch';

/** How a hint shimmers: how pale the patch gets, how far it slides aside (art units). */
const SHIMMER = { pale: 0.4, slide: 26, reducedSlide: 10, reducedPale: 0.6 } as const;

/**
 * Scene 5's patch of sunlight (the exported `sun-patch` drawing the window
 * brought in): it glides along the floor, shimmers for a hint and is read
 * where it is drawn now. Under reduced motion it changes places at once.
 * Its fading in and out with the light is WindowView's.
 */
export class PatchView {
  private glideTween: Phaser.Tweens.Tween | undefined;
  private shimmerTween: { stop(): void } | undefined;
  /** Where the patch lies when nothing moves it (its drawing's corner). */
  private home: Point;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly image: Phaser.GameObjects.Image,
    private readonly reducedMotion: boolean,
  ) {
    this.home = { x: image.x, y: image.y };
  }

  /** The patch's drawing where it is now. */
  rect(): Rect {
    const { x, y, displayWidth: width, displayHeight: height } = this.image;
    return { x, y, width, height };
  }

  /** Its drawing as the tap rules see it, hit on its painted pixels. */
  parts(masks: PartMasks): PropPart[] {
    const { x, y } = this.image;
    return [placedPart('sun-patch', this.image.depth, masks, { x, y }, { x: 0, y: 0 })];
  }

  /** Whether the patch is drawn at all now. */
  shown(): boolean {
    return this.image.visible && this.image.alpha > 0;
  }

  middle(): Point {
    const { x, y, width, height } = this.rect();
    return { x: x + width / 2, y: y + height / 2 };
  }

  /** Glides until its middle is at `to`, then `done`. */
  glideTo(to: Point, done: () => void): void {
    this.settle();
    const { width, height } = this.rect();
    const from = this.home;
    this.home = { x: to.x - width / 2, y: to.y - height / 2 };
    const target = this.home;
    if (this.reducedMotion) {
      this.image.setPosition(target.x, target.y);
      // Never within the call that asked for it.
      this.scene.time.delayedCall(PatchShow.glideMin, done);
      return;
    }
    this.glideTween = this.scene.tweens.addCounter({
      from: 0,
      to: 1,
      duration: glideTime(from, target),
      ease: 'Sine.easeInOut',
      onUpdate: (tween) => {
        const t = tween.getValue() ?? 1;
        this.image.setPosition(from.x + (target.x - from.x) * t, from.y + (target.y - from.y) * t);
      },
      onComplete: () => {
        this.glideTween = undefined;
        this.image.setPosition(target.x, target.y);
        done();
      },
    });
  }

  /**
   * A hint: the patch grows paler and brighter twice and slides a little
   * aside and back (under reduced motion a small step aside, paler, held for
   * a moment). Returns whether it did (not while it glides or shimmers).
   */
  shimmer(): boolean {
    if (this.glideTween || this.shimmerTween || !this.shown()) {
      return false;
    }
    const { image, home } = this;
    if (this.reducedMotion) {
      image.setPosition(home.x + SHIMMER.reducedSlide, home.y).setAlpha(SHIMMER.reducedPale);
      const timer = this.scene.time.delayedCall(PatchShow.shimmerHold, () => {
        this.settle();
      });
      this.shimmerTween = { stop: () => timer.remove() };
      return true;
    }
    this.shimmerTween = this.scene.tweens.addCounter({
      from: 0,
      to: 1,
      duration: PatchShow.shimmer,
      ease: 'Linear',
      onUpdate: (tween) => {
        const t = tween.getValue() ?? 1;
        image.setAlpha(1 - (1 - SHIMMER.pale) * Math.sin(Math.PI * 2 * t) ** 2);
        image.x = home.x + SHIMMER.slide * Math.sin(Math.PI * t);
      },
      onComplete: () => {
        this.settle();
      },
    });
    return true;
  }

  /** A shimmer still going on ends: the patch lies where it belongs, fully lit. */
  settle(): void {
    if (!this.shimmerTween) {
      return;
    }
    this.shimmerTween.stop();
    this.shimmerTween = undefined;
    this.image.setPosition(this.home.x, this.home.y).setAlpha(1);
  }

  destroy(): void {
    this.glideTween?.stop();
    this.shimmerTween?.stop();
    this.glideTween = this.shimmerTween = undefined;
  }
}
