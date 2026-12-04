import type Phaser from 'phaser';
import type { RoomLayout } from '../game/art';
import type { Rect } from '../game/layout';
import type { PartMasks } from '../game/mask';
import { heldBox, isToyTap, KEEPSAKE_HIT, NightShow, sillBox, toyBox } from '../game/night';
import type { ArtSpot, Point, TapResult } from '../game/play';
import { insideRect, placedPart } from '../game/props';

/** The drawing's name in art/room/props. */
const BOX = 'box-two-holes';

/** On the dresser: in front of it and the geranium (layout.json z 18 and 21), behind everyone. */
const TOY_DEPTH = 22;

/** How far the toy box rocks at a tap, in degrees. */
const WOBBLE = { full: 4, reduced: 1 } as const;

/** Where the box is: not in the room, a toy on the dresser, in her hands, on the windowsill. */
export type KeepsakePlace = 'away' | 'toy' | 'held' | 'sill';

/** Who holds the box: where the hand is, and the depth the box is drawn at. */
export interface KeepsakeHolder {
  readonly hand: Point;
  readonly depth: number;
}

/**
 * The cardboard box with two holes (the exported `box-two-holes` drawing):
 * Mrs Helenka puts it on the windowsill in scene 7. When play resumes or
 * the game starts again, it stands on the dresser as a toy. Plays out what the scene asks
 * for; where things are comes from src/game/night.ts.
 */
export class KeepsakeView {
  private state: KeepsakePlace;
  private holder: (() => KeepsakeHolder) | undefined;
  /** She lowers it onto the windowsill: told the moment it stands there. */
  private landed: (() => void) | undefined;
  private wobbleTween: Phaser.Tweens.Tween | undefined;
  private appearTween: Phaser.Tweens.Tween | undefined;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly image: Phaser.GameObjects.Image,
    private readonly layout: RoomLayout,
    private readonly masks: PartMasks,
    private readonly reducedMotion: boolean,
    /** Whether an earlier day has left it as a toy. */
    toy: boolean,
  ) {
    // It stands and rocks on the middle of its bottom edge.
    image.setOrigin(0.5, 1);
    this.state = 'away';
    image.setVisible(false);
    if (toy) {
      this.makeToy();
    }
  }

  place(): KeepsakePlace {
    return this.state;
  }

  private put({ x, y }: Point, depth: number): void {
    const { displayWidth, displayHeight } = this.image;
    this.image.setPosition(x + displayWidth / 2, y + displayHeight).setDepth(depth);
  }

  /** The box is ready to play with on the dresser. */
  makeToy(): void {
    this.state = 'toy';
    this.holder = undefined;
    this.image.setVisible(true);
    this.put(toyBox(this.layout), TOY_DEPTH);
  }

  /** The box's drawing as it is placed now (unturned). */
  rect(): Rect {
    const { x, y, displayWidth: width, displayHeight: height } = this.image;
    return { x: x - width / 2, y: y - height, width, height };
  }

  /**
   * The box for the tap rules, wherever it is drawn now, so it hides what is
   * behind it: the toy answers itself, in her hands it is hers, and on the
   * windowsill it is nobody's.
   */
  spots(): ArtSpot[] {
    if (this.state === 'away') {
      return [];
    }
    const { x, y, displayWidth, displayHeight, depth, rotation } = this.image;
    return [
      {
        result: KEEPSAKE_HIT[this.state],
        parts: [
          placedPart(
            BOX,
            depth,
            this.masks,
            { x, y },
            { x: displayWidth / 2, y: displayHeight },
            rotation,
          ),
        ],
        masks: this.masks,
      },
    ];
  }

  /** Whether a tap is the toy's (isToyTap); `painted`: something is painted under the finger. */
  takes(tapped: TapResult, point: Point, painted: boolean): boolean {
    return this.state === 'toy' && isToyTap(this.layout, tapped, point, painted);
  }

  /** The toy rocks on its bottom edge; returns whether it did (not while it still rocks). */
  wobble(): boolean {
    if (this.state !== 'toy' || this.wobbleTween) {
      return false;
    }
    const amplitude = this.reducedMotion ? WOBBLE.reduced : WOBBLE.full;
    this.wobbleTween = this.scene.tweens.addCounter({
      from: 0,
      to: 1,
      duration: NightShow.wobble,
      ease: 'Linear',
      onUpdate: (tween) => {
        const t = tween.getValue() ?? 1;
        this.image.setAngle(amplitude * Math.sin(Math.PI * 4 * t) * (1 - t));
      },
      onComplete: () => {
        this.wobbleTween = undefined;
        this.image.setAngle(0);
      },
    });
    return true;
  }

  /** The box is in her hands: it appears there and goes wherever `holder` says (follow). */
  take(holder: () => KeepsakeHolder): void {
    this.wobbleTween?.stop();
    this.wobbleTween = undefined;
    this.state = 'held';
    this.holder = holder;
    this.image.setAngle(0).setVisible(true);
    this.follow();
    if (this.reducedMotion) {
      return;
    }
    this.image.setAlpha(0);
    this.appearTween = this.scene.tweens.add({
      targets: this.image,
      alpha: 1,
      duration: NightShow.appear,
      ease: 'Linear',
      onComplete: () => {
        this.appearTween = undefined;
      },
    });
  }

  /** Whether it is still appearing in her hands. */
  isAppearing(): boolean {
    return this.appearTween !== undefined;
  }

  /** She lowers it: the moment it meets the windowsill it stands there, and `landed` is told. */
  lower(landed: () => void): void {
    this.landed = landed;
  }

  /**
   * Puts the held box where her hands are drawn now; once per frame. Set down,
   * it stays in front of her arms until her hand has let go of it, so nothing
   * of her jumps in front of it.
   */
  follow(): void {
    if (!this.holder) {
      return;
    }
    const { hand, depth } = this.holder();
    if (this.state === 'sill') {
      if (!insideRect(this.rect(), hand)) {
        this.holder = undefined;
        this.image.setDepth(this.layout.props[BOX]?.z ?? 0);
      }
      return;
    }
    const corner = heldBox(hand);
    if (this.landed && corner.y >= sillBox(this.layout).y) {
      const { landed } = this;
      this.set();
      landed();
      return;
    }
    this.put(corner, depth);
  }

  /** The box stands on the windowsill. */
  set(): void {
    this.state = 'sill';
    this.landed = undefined;
    this.appearTween?.stop();
    this.appearTween = undefined;
    this.image.setVisible(true).setAlpha(1).setAngle(0);
    this.put(sillBox(this.layout), this.image.depth);
  }

  destroy(): void {
    this.wobbleTween?.stop();
    this.appearTween?.stop();
  }
}
