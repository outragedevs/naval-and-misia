import type { PartMasks } from '../game/mask';
import type { PropPart } from '../game/props';
import type Phaser from 'phaser';
import type { RoomLayout } from '../game/art';
import {
  BOWL_CONTACT,
  BOWL_RIM,
  BOWL_X,
  bowlRect,
  BowlShow,
  NUDGE,
  NUDGE_MAX,
  treatSpots,
  bowlParts,
} from '../game/bowl';
import type { Rect } from '../game/layout';
import type { FrontProp, Point } from '../game/play';
import { floorDepth } from '../game/props';

/** Depth step between the bowl and its treats, far below one ground-line unit (1e-5). */
const ABOVE = 1e-8;

/** Where the bowl is: not in the room yet, in her hand, on the floor. */
export type BowlPlace = 'away' | 'held' | 'floor';

/** Who holds the bowl: the point its opening's middle is at, and the depth it is drawn at. */
export interface BowlHolder {
  readonly at: Point;
  readonly depth: number;
}

/**
 * Scene 6's bowl, its treats and the treat from Mrs Helenka's pocket (the
 * exported `bowl` and `treat` drawings). Only plays out what the scene asks
 * for; where things are comes from src/game/bowl.ts.
 */
export class BowlView {
  private state: BowlPlace = 'away';
  private holder: (() => BowlHolder) | undefined;
  /** The middle of the bowl's opening along the floor (where it goes while it slides). */
  private x = BOWL_X;
  /** The treats still in the bowl, by their place from left to right. */
  private left: number[];
  private readonly spots: readonly Point[];
  private readonly depth: number;
  private tweens: Phaser.Tweens.Tween[] = [];

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly images: {
      readonly bowl: Phaser.GameObjects.Image;
      readonly treats: readonly Phaser.GameObjects.Image[];
      /** The treat from her pocket. */
      readonly loose: Phaser.GameObjects.Image;
    },
    layout: RoomLayout,
    fronts: readonly FrontProp[],
    private readonly reducedMotion: boolean,
  ) {
    this.spots = treatSpots(layout);
    this.left = this.spots.map((_, i) => i);
    this.depth = floorDepth(layout, BOWL_CONTACT, fronts);
    for (const image of [images.bowl, ...images.treats, images.loose]) {
      image.setVisible(false);
    }
  }

  place(): BowlPlace {
    return this.state;
  }

  /** The bowl's drawing on the floor as it is drawn now; undefined before it stands there. */
  rect(): Rect | undefined {
    return this.state === 'floor' ? this.drawn() : undefined;
  }

  /** The bowl's drawing wherever it is drawn now, in her hand too; undefined while it is away. */
  drawn(): Rect | undefined {
    const { bowl } = this.images;
    return this.state === 'away'
      ? undefined
      : { x: bowl.x, y: bowl.y, width: bowl.displayWidth, height: bowl.displayHeight };
  }

  /** The bowl's and its treats' drawings as drawn now, for the tap rules; none while it is away. */
  parts(masks: PartMasks): PropPart[] {
    const { bowl, treats } = this.images;
    return this.state === 'away'
      ? []
      : bowlParts(
          bowl,
          this.left.flatMap((treat) => treats[treat] ?? []),
          masks,
          bowl.depth,
        );
  }

  /** The depth the bowl is drawn at. */
  drawnDepth(): number {
    return this.images.bowl.depth;
  }

  /** Where the middle of its opening is along the floor (where it is going, while it slides). */
  middle(): number {
    return this.x;
  }

  treats(): readonly number[] {
    return this.left;
  }

  /** The bowl is in her hand: it appears there and goes wherever `holder` says (follow). */
  hold(holder: () => BowlHolder): void {
    this.holder = holder;
    if (this.state === 'away') {
      this.state = 'held';
      this.appear();
    }
    this.follow();
  }

  private appear(): void {
    const all = [this.images.bowl, ...this.images.treats];
    for (const image of all) {
      image.setVisible(true).setAlpha(this.reducedMotion ? 1 : 0);
    }
    if (this.reducedMotion) {
      return;
    }
    this.tweens.push(
      this.scene.tweens.add({ targets: all, alpha: 1, duration: BowlShow.appear, ease: 'Linear' }),
    );
  }

  /** Puts the held bowl where its holder's hand is drawn now; once per frame. */
  follow(): void {
    if (this.state !== 'held' || !this.holder) {
      return;
    }
    const { at, depth } = this.holder();
    this.put({ x: at.x - BOWL_RIM.x, y: at.y - BOWL_RIM.y }, depth);
  }

  private put(corner: Point, depth: number): void {
    this.images.bowl.setPosition(corner.x, corner.y).setDepth(depth);
    for (const [i, image] of this.images.treats.entries()) {
      const spot = this.spots[i];
      if (spot) {
        image.setPosition(corner.x + spot.x, corner.y + spot.y).setDepth(depth + (i + 1) * ABOVE);
      }
    }
  }

  /** The bowl stands on the floor. */
  setDown(): void {
    this.state = 'floor';
    this.holder = undefined;
    for (const image of [this.images.bowl, ...this.images.treats]) {
      image.setVisible(true).setAlpha(1);
    }
    this.put(bowlRect(this.x), this.depth);
  }

  /** Whether another nudge may move it. */
  canNudge(): boolean {
    return this.state === 'floor' && this.x + NUDGE <= BOWL_X + NUDGE_MAX;
  }

  /** It slides one nudge to the right, towards the companion (at once under reduced motion). */
  nudge(done: () => void): void {
    const from = this.x;
    this.x = from + NUDGE;
    const to = this.x;
    if (this.reducedMotion) {
      this.put(bowlRect(to), this.depth);
      this.scene.time.delayedCall(BowlShow.slide, done);
      return;
    }
    this.tweens.push(
      this.scene.tweens.addCounter({
        from: 0,
        to: 1,
        duration: BowlShow.slide,
        ease: 'Sine.easeOut',
        onUpdate: (tween) => {
          this.put(bowlRect(from + (to - from) * (tween.getValue() ?? 1)), this.depth);
        },
        onComplete: () => {
          this.put(bowlRect(to), this.depth);
          done();
        },
      }),
    );
  }

  /** A treat is eaten. */
  eat(treat: number): void {
    this.left = this.left.filter((each) => each !== treat);
    this.images.treats[treat]?.setVisible(false);
  }

  /** The treat from her pocket falls from her hand (`from`) to the floor (`to`), both its middle. */
  drop(from: Point, to: Point, depth: number, done: () => void): void {
    const { loose } = this.images;
    loose.setOrigin(0.5, 0.5).setPosition(from.x, from.y).setDepth(depth).setVisible(true);
    this.tweens.push(
      this.scene.tweens.addCounter({
        from: 0,
        to: 1,
        duration: BowlShow.drop,
        ease: 'Linear',
        onUpdate: (tween) => {
          const t = tween.getValue() ?? 1;
          // Falling: slow at her hand, fast at the floor.
          loose.setPosition(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t * t);
        },
        onComplete: () => {
          loose.setPosition(to.x, to.y);
          done();
        },
      }),
    );
  }

  /** That treat is eaten. */
  eatLoose(): void {
    this.images.loose.setVisible(false);
  }

  destroy(): void {
    for (const tween of this.tweens) {
      tween.stop();
    }
    this.tweens = [];
  }
}
