import type Phaser from 'phaser';
import type { RoomLayout } from '../game/art';
import { basketPush } from '../game/glasses';
import { heldGrip, heldPlacement, heldRect } from '../game/held';
import type { Rect } from '../game/layout';
import type { Point } from '../game/play';
import type { DresserStaging } from '../game/props';

/** Timing of the dresser's props in milliseconds. */
const Timing = {
  /** The basket sliding aside under Naval's push. */
  push: 900,
  /** One jiggle of the temple arm, there and back. */
  jiggle: 70,
  /** Under reduced motion: how long the arm stays stepped aside. */
  jiggleHold: 500,
  /** The glasses passing from Misia to Mrs Helenka's hand. */
  handOver: 450,
} as const;

/** How far the temple arm jiggles sideways for a hint, in art units. */
const JIGGLE = { full: 3, reduced: 1.5 } as const;

/** The drawing of the glasses held by one temple arm (layout.json `held`). */
const HELD = 'glasses-held';

/**
 * Who holds the glasses, as drawn now: the anchor their grip goes on (a
 * cat's `mouth`, Mrs Helenka's `hold-near`), the way the holder faces and
 * the depth they are drawn at.
 */
export interface Holding {
  readonly at: Point;
  readonly facing: 1 | -1;
  readonly depth: number;
}

/**
 * Scene 2's props by the dresser: the heavy basket, the temple arm peeking
 * out under the dresser and the whole glasses. Only plays out what the scene
 * asks for; where things go comes from `src/game/glasses.ts`.
 */
export class DresserView {
  private glassesState: DresserStaging['glasses'] = 'peek';
  private readonly glassesHome: Point;
  private tweens: Phaser.Tweens.Tween[] = [];
  /** A hint's jiggle is running. */
  private jiggling = false;
  /** The held step aside under reduced motion. */
  private timer: Phaser.Time.TimerEvent | undefined;
  /** Who holds the glasses now, read every frame (see follow). */
  private holder: (() => Holding) | undefined;
  /** The glasses passing from one holder to the next: where they left, how far they are. */
  private passing: { readonly from: Holding; readonly progress: { t: number } } | undefined;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly images: {
      readonly basket: Phaser.GameObjects.Image;
      readonly peek: Phaser.GameObjects.Image;
      readonly glasses: Phaser.GameObjects.Image;
      /** The glasses as a cat or Mrs Helenka holds them (`glasses-held`). */
      readonly held: Phaser.GameObjects.Image;
    },
    private readonly layout: RoomLayout,
    /** Texture pixels per art unit of the prop drawings. */
    private readonly textureScale: number,
    private readonly reducedMotion: boolean,
  ) {
    this.glassesHome = { x: images.glasses.x, y: images.glasses.y };
    images.glasses.setVisible(false);
    images.held.setVisible(false);
  }

  /** What the tap rules need to know, as drawn now (see frontFurniture). */
  staging(): DresserStaging {
    const { basket, peek, glasses } = this.images;
    // The drawing on show, where it is drawn now (aside while it wiggles).
    const shown = this.glassesState === 'peek' ? peek : glasses;
    return {
      basket: { x: basket.x, y: basket.y },
      glasses: this.glassesState,
      glassesAt: { x: shown.x, y: shown.y },
    };
  }

  /** The basket slides aside; the whole glasses lie in view after it. */
  pushBasket(done: () => void): void {
    const { to } = basketPush(this.layout);
    this.tweens.push(
      this.scene.tweens.add({
        targets: this.images.basket,
        x: to.x,
        y: to.y,
        duration: Timing.push,
        ease: 'Sine.easeInOut',
        onComplete: () => {
          this.images.peek.setVisible(false);
          this.images.glasses.setVisible(true);
          this.glassesState = 'out';
          done();
        },
      }),
    );
  }

  /**
   * A hint: the temple arm (or the glasses, once in view) jiggles a little.
   * Returns whether it did (not once they are picked up, nor while a jiggle
   * still runs).
   */
  wiggle(): boolean {
    if (this.glassesState === 'gone' || this.jiggling) {
      return false;
    }
    this.jiggling = true;
    const image = this.glassesState === 'peek' ? this.images.peek : this.images.glasses;
    const home = image.x;
    const done = (): void => {
      image.x = home;
      this.jiggling = false;
    };
    if (this.reducedMotion) {
      // No animation: a small step aside, held for a moment, and back.
      image.x = home + JIGGLE.reduced;
      this.timer = this.scene.time.delayedCall(Timing.jiggleHold, done);
      return true;
    }
    this.tweens.push(
      this.scene.tweens.add({
        targets: image,
        x: home + JIGGLE.full,
        duration: Timing.jiggle,
        ease: 'Sine.easeInOut',
        yoyo: true,
        repeat: 2,
        onComplete: done,
      }),
    );
    return true;
  }

  /**
   * A cat takes the glasses in its mouth: the ones on the floor are gone and
   * the held drawing goes wherever `holder` says, every frame (see follow).
   */
  pickUp(holder: () => Holding): void {
    this.glassesState = 'gone';
    this.images.glasses.setVisible(false).setPosition(this.glassesHome.x, this.glassesHome.y);
    this.holder = holder;
    this.passing = undefined;
    this.images.held.setVisible(true);
    this.follow();
  }

  /**
   * The glasses pass to the next holder (Mrs Helenka's hand): the same
   * drawing moves from where it is to the new holder's anchor as that is
   * drawn on the way; once there it takes the new holder's facing and depth.
   */
  handTo(holder: () => Holding, onArrive?: () => void): void {
    const from = this.holder?.();
    this.holder = holder;
    if (!from) {
      this.passing = undefined;
      this.follow();
      onArrive?.();
      return;
    }
    const progress = { t: 0 };
    this.passing = { from, progress };
    this.tweens.push(
      this.scene.tweens.add({
        targets: progress,
        t: 1,
        duration: Timing.handOver,
        ease: 'Sine.easeOut',
        onComplete: () => {
          this.passing = undefined;
          this.follow();
          onArrive?.();
        },
      }),
    );
    this.follow();
  }

  /** The held drawing's size in art units. */
  private heldSize(): { readonly width: number; readonly height: number } {
    const { held } = this.images;
    return { width: held.width / this.textureScale, height: held.height / this.textureScale };
  }

  /** The room rectangle the held glasses cover with their grip on `at`, held facing `facing`. */
  heldRectAt(at: Point, facing: 1 | -1): Rect {
    const size = this.heldSize();
    return heldRect(heldPlacement(at, heldGrip(this.layout, HELD), size, facing), size);
  }

  /** The room rectangle the held glasses cover as drawn now, if they are shown. */
  heldRectNow(): Rect | undefined {
    const { held } = this.images;
    if (!held.visible) {
      return undefined;
    }
    return this.heldRectAt({ x: held.x, y: held.y }, held.scaleX < 0 ? -1 : 1);
  }

  /** Whether the held glasses rest in their holder's hand, not passing between holders. */
  heldAtRest(): boolean {
    return this.holder !== undefined && this.passing === undefined;
  }

  /** Puts the held glasses on their holder's anchor as it is drawn now; once per frame. */
  follow(): void {
    const holder = this.holder;
    if (!holder) {
      return;
    }
    let { at, facing, depth } = holder();
    const passing = this.passing;
    if (passing) {
      const { from, progress } = passing;
      const t = progress.t;
      at = { x: from.at.x + (at.x - from.at.x) * t, y: from.at.y + (at.y - from.at.y) * t };
      // Turned and drawn as the cat had them until they arrive, so they
      // neither swing over her face nor vanish behind her on the way; then
      // as the hand holds them, behind its fingers.
      facing = from.facing;
      depth = from.depth;
    }
    const { held } = this.images;
    const placed = heldPlacement(at, heldGrip(this.layout, HELD), this.heldSize(), facing);
    held
      .setOrigin(placed.originX, placed.originY)
      .setScale(placed.flip / this.textureScale, 1 / this.textureScale)
      .setPosition(placed.x, placed.y)
      .setDepth(depth);
  }

  /** She has put them on: the prop is gone. */
  putAway(): void {
    this.holder = undefined;
    this.passing = undefined;
    this.images.held.setVisible(false);
  }

  destroy(): void {
    for (const tween of this.tweens) {
      tween.stop();
    }
    this.tweens = [];
    this.timer?.remove();
  }
}
