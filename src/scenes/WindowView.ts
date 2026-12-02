import type Phaser from 'phaser';
import { PatchShow } from '../game/patch';
import { SunShow } from '../game/sun';

/** How far the gust swings an open curtain, in degrees (around its top edge). */
const GUST_SWING = { full: 5, reduced: 2 } as const;

/** Under reduced motion: how long a curtain stays swung for the gust, in ms. */
const GUST_HOLD = 500;

/** The window's drawings as the room shows them (all exported art, placed by the scene). */
export interface WindowImages {
  readonly curtainLeftClosed: Phaser.GameObjects.Image;
  readonly curtainLeftOpen: Phaser.GameObjects.Image;
  readonly curtainRightClosed: Phaser.GameObjects.Image;
  readonly curtainRightOpen: Phaser.GameObjects.Image;
  readonly sashClosed: Phaser.GameObjects.Image;
  readonly sashAjar: Phaser.GameObjects.Image;
  readonly sunPatch: Phaser.GameObjects.Image;
}

/** What the window shows now, for tests. */
export interface WindowState {
  readonly curtains: 'closed' | 'open';
  readonly window: 'closed' | 'ajar';
  readonly sun: boolean;
}

/**
 * Scene 3's window: the curtains drawn open, the sash opened, the sun patch
 * on the floor and the gust tugging the open curtains. Swaps between the
 * exported drawings of each state with a short cross-fade (at once under
 * reduced motion); the gust swings the open curtain drawings a little round
 * their top edge. Only plays out what the scene asks for (src/game/sun.ts).
 */
export class WindowView {
  private curtains: WindowState['curtains'] = 'closed';
  private sash: WindowState['window'] = 'closed';
  private sun = false;
  private tweens: Phaser.Tweens.Tween[] = [];
  private timer: Phaser.Time.TimerEvent | undefined;
  private gusting = false;
  /** The sash is still closing (scene 7). */
  private closing = false;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly images: WindowImages,
    private readonly reducedMotion: boolean,
  ) {
    // The room opens in the morning: the sunny drawings wait unseen.
    for (const image of [images.curtainLeftOpen, images.curtainRightOpen, images.sashAjar]) {
      image.setAlpha(0).setVisible(false);
    }
    images.sunPatch.setAlpha(0).setVisible(false);
    // The open curtains swing round the middle of their top edge.
    for (const image of [images.curtainLeftOpen, images.curtainRightOpen]) {
      const { displayWidth } = image;
      image.setOrigin(0.5, 0).setX(image.x + displayWidth / 2);
    }
  }

  state(): WindowState {
    return { curtains: this.curtains, window: this.sash, sun: this.sun };
  }

  /** The curtains are drawn open. */
  openCurtains(): void {
    if (this.curtains === 'open') {
      return;
    }
    this.curtains = 'open';
    const { curtainLeftClosed, curtainLeftOpen, curtainRightClosed, curtainRightOpen } =
      this.images;
    this.swap(
      [curtainLeftClosed, curtainRightClosed],
      [curtainLeftOpen, curtainRightOpen],
      SunShow.curtains,
    );
  }

  /** The window sash opens. */
  openWindow(): void {
    if (this.sash === 'ajar') {
      return;
    }
    this.sash = 'ajar';
    this.swap([this.images.sashClosed], [this.images.sashAjar], SunShow.window);
  }

  /** The window sash closes again (scene 7). */
  closeWindow(): void {
    if (this.sash === 'closed') {
      return;
    }
    this.sash = 'closed';
    this.closing = true;
    this.swap([this.images.sashAjar], [this.images.sashClosed], SunShow.window, () => {
      this.closing = false;
    });
  }

  /** Whether the sash is still closing. */
  isClosing(): boolean {
    return this.closing;
  }

  /** The sun patch appears on the floor, as the light turns sunny. */
  sunIn(): void {
    if (this.sun) {
      return;
    }
    this.sun = true;
    this.swap([], [this.images.sunPatch], SunShow.light);
  }

  /** The sun patch fades as the sun dims (scene 5). */
  sunOut(): void {
    if (!this.sun) {
      return;
    }
    this.sun = false;
    this.swap([this.images.sunPatch], [], PatchShow.fade);
  }

  /**
   * A gust from the open window tugs both open curtains outwards, out and
   * back twice (under reduced motion a small swing held for a moment).
   * Returns whether it did (not with the curtains closed, nor twice at once).
   */
  gust(duration: number = SunShow.gust): boolean {
    if (this.curtains !== 'open' || this.gusting) {
      return false;
    }
    this.gusting = true;
    const { curtainLeftOpen: left, curtainRightOpen: right } = this.images;
    const swing = (amount: number): void => {
      // The left curtain's hem swings left, the right one's right.
      left.setAngle(amount);
      right.setAngle(-amount);
    };
    const done = (): void => {
      swing(0);
      this.gusting = false;
    };
    if (this.reducedMotion) {
      swing(GUST_SWING.reduced);
      this.timer = this.scene.time.delayedCall(Math.max(GUST_HOLD, duration), done);
      return true;
    }
    this.tweens.push(
      this.scene.tweens.addCounter({
        from: 0,
        to: 1,
        duration,
        ease: 'Linear',
        onUpdate: (tween) => {
          const t = tween.getValue() ?? 1;
          // Two puffs, the second weaker, easing out.
          swing(GUST_SWING.full * Math.sin(Math.PI * 2 * t) ** 2 * (1 - 0.5 * t));
        },
        onComplete: done,
      }),
    );
    return true;
  }

  /** Cross-fades from the drawings `from` to `to` over `ms` (at once under reduced motion). */
  private swap(
    from: readonly Phaser.GameObjects.Image[],
    to: readonly Phaser.GameObjects.Image[],
    ms: number,
    done?: () => void,
  ): void {
    for (const image of to) {
      image.setVisible(true);
    }
    const end = (): void => {
      for (const image of from) {
        image.setAlpha(0).setVisible(false);
      }
      for (const image of to) {
        image.setAlpha(1);
      }
      done?.();
    };
    if (this.reducedMotion) {
      end();
      return;
    }
    this.tweens.push(
      this.scene.tweens.addCounter({
        from: 0,
        to: 1,
        duration: ms,
        ease: 'Sine.easeInOut',
        onUpdate: (tween) => {
          const t = tween.getValue() ?? 1;
          for (const image of from) {
            image.setAlpha(1 - t);
          }
          for (const image of to) {
            image.setAlpha(t);
          }
        },
        onComplete: end,
      }),
    );
  }

  destroy(): void {
    for (const tween of this.tweens) {
      tween.stop();
    }
    this.tweens = [];
    this.timer?.remove();
  }
}
