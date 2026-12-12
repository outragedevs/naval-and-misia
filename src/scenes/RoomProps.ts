import type Phaser from 'phaser';
import type { RoomLayout } from '../game/art';
import type { PartMasks } from '../game/mask';
import type { FrontProp, Point } from '../game/play';
import {
  boxOpeningAt,
  boxPivot,
  boxSpot,
  boxTopAt,
  cupContact,
  cupFall,
  cupNudge,
  cupSpot,
  floorDepth,
  PROP_SIZE,
  propReaction,
  propRect,
  shelfSpot,
  sillSpot,
  yarnCentre,
  yarnContact,
  yarnRoll,
  yarnSpot,
  yarnStart,
  YARN_BALL,
  type CupPlace,
  type MovingProp,
  type PropReaction,
  type PropSpot,
  type ShelfTouch,
} from '../game/props';
import { PendingCompletions } from '../game/completions';
import { BOX_TAIL_DRAWING } from '../game/room';
import { gameSound } from '../sound/sound';

/** Timing of the props' motions; speeds in art units per second, times in milliseconds. */
const Timing = {
  rollSpeed: 380,
  rollMin: 360,
  yarnBat: 310,
  cupFall: 520,
  cupRollAway: 700,
  cupNudge: 460,
  boxWobble: 640,
  /** One shiver of the box's tremble (a hint, scene 4), there and back. */
  boxTremble: 60,
  /** Under reduced motion: how long the box stays stepped aside. */
  boxTrembleHold: 500,
} as const;

/** How long the box's tremble lasts without a known sound (three shivers), in milliseconds. */
export const TREMBLE_TIME = Timing.boxTremble * 6;

/** How far the box trembles sideways for a hint, in art units. */
const TREMBLE = { full: 2, reduced: 1 } as const;

/** How far the upright cup turns while it falls: as far as the fallen cup's drawing is turned. */
const CUP_TIP_DEGREES = -82;

/** The toy's joint on its SVG, and where that joint sits on the box drawing. */
const BOX_TAIL = { joint: { x: 39, y: 139 }, anchor: { x: 102, y: 175 } } as const;

/** The props' images this class moves; the scene creates and places them. */
export interface PropImages {
  readonly yarn: Phaser.GameObjects.Image;
  readonly cup: Phaser.GameObjects.Image;
  readonly box: Phaser.GameObjects.Image;
  readonly boxFront: Phaser.GameObjects.Image;
  readonly boxTail: Phaser.GameObjects.Image;
  /** Never moved; its depth decides taps where a cat overlaps it. */
  readonly windowsill: Phaser.GameObjects.Image;
  readonly shelf: Phaser.GameObjects.Image;
}

function size(name: string): { width: number; height: number } {
  const found = PROP_SIZE[name];
  if (!found) {
    throw new Error(`no size for prop ${name}`);
  }
  return found;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Plays out what scene 1's props do when tapped (yarn ball, cup, cardboard
 * box) and tells the tap rules where they are now. What a tap means comes
 * from the pure rules in `game/props.ts`; this class only animates it.
 */
export class RoomProps {
  /** Top-left corner of the yarn drawing, and how far it has turned (radians). */
  private yarnAt: Point;
  private yarnTurn = 0;
  private yarnDestination: Point | undefined;
  /** Top-left corner of the cup's drawing: upright on the shelf, else fallen. */
  private cupAt: Point;
  private cupPlace: CupPlace = 'shelf';
  private yarnTween: Phaser.Tweens.Tween | undefined;
  private cupTween: Phaser.Tweens.Tween | undefined;
  private boxTween: Phaser.Tweens.Tween | undefined;
  /** The toy's joint relative to the box's wobble pivot. */
  private readonly tailOffset: Point;
  /** The box's tremble (a hint, scene 4), while it runs. */
  private trembleTween: { stop(): void } | undefined;
  /**
   * Per prop, the reactions waiting to be over: told when the prop has come
   * to rest, also those a newer tap replaced (src/game/completions.ts).
   */
  private readonly pending = new PendingCompletions<MovingProp>();

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly images: PropImages,
    private readonly layout: RoomLayout,
    private readonly fronts: readonly FrontProp[],
    private readonly fallenFrame: { readonly key: string; readonly frame: string },
    /** Alpha masks of the tappable drawings (HIT_DRAWINGS in src/game/props.ts). */
    private readonly masks: PartMasks,
    private readonly reducedMotion: boolean,
    /** The toy stays hidden while the story reserves the box for the companion. */
    private readonly toyTailAvailable: () => boolean,
    private readonly shelfTouch?: ShelfTouch,
  ) {
    // The yarn turns around its ball, the cup around its middle, the box and
    // its front edge together around the middle of the box's bottom edge.
    this.yarnAt = yarnStart(layout);
    images.yarn.setOrigin(YARN_BALL.x / size('yarn').width, YARN_BALL.y / size('yarn').height);
    this.placeYarn(this.yarnAt, 0);

    const cup = propRect(layout, 'cup');
    this.cupAt = { x: cup.x, y: cup.y };
    images.cup.setOrigin(0.5, 0.5).setPosition(cup.x + cup.width / 2, cup.y + cup.height / 2);

    const pivot = boxPivot(layout);
    for (const [image, name] of [
      [images.box, 'box'],
      [images.boxFront, 'box-front'],
    ] as const) {
      const rect = propRect(layout, name);
      image.setOrigin((pivot.x - rect.x) / rect.width, (pivot.y - rect.y) / rect.height);
      image.setPosition(pivot.x, pivot.y);
    }

    const box = propRect(layout, 'box');
    this.tailOffset = {
      x: box.x + BOX_TAIL.anchor.x - pivot.x,
      y: box.y + BOX_TAIL.anchor.y - pivot.y,
    };
    const tail = size(BOX_TAIL_DRAWING);
    images.boxTail
      .setOrigin(BOX_TAIL.joint.x / tail.width, BOX_TAIL.joint.y / tail.height)
      .setDepth(images.box.depth + 0.01)
      .setVisible(false);
  }

  /** How far aside the box and its front edge are drawn now (they tremble for a hint, scene 4). */
  boxShift(): number {
    return this.images.box.x - boxPivot(this.layout).x;
  }

  /** Whether a tap on the cardboard drawing lands inside its opening as drawn now. */
  boxOpeningAt(point: Point): boolean {
    return boxOpeningAt(this.layout, this.masks, point, this.images.box.rotation, this.boxShift());
  }

  /** The roof uses the same rotation and shift as the opening. */
  boxTopAt(point: Point): boolean {
    return boxTopAt(this.layout, point, this.images.box.rotation, this.boxShift());
  }

  /** Settle the toy early as a cat jumps in or both cats fall asleep. */
  steadyBox(): void {
    if (this.boxTween) {
      this.boxTween.stop();
      this.finishWobble();
    }
  }

  /** The props that answer taps, as drawn now and at the depths drawn with, for the tap rules. */
  spots(): PropSpot[] {
    return [
      // Each drawing with the depth and the turn it is drawn with now.
      yarnSpot(this.yarnAt, this.images.yarn.depth, this.masks, this.images.yarn.rotation),
      cupSpot(
        this.cupAt,
        this.cupPlace,
        this.images.cup.depth,
        this.masks,
        this.images.cup.rotation,
      ),
      boxSpot(
        this.layout,
        this.masks,
        { box: this.images.box.depth, front: this.images.boxFront.depth },
        this.images.box.rotation,
        this.boxShift(),
      ),
      sillSpot(this.layout, this.masks, this.images.windowsill.depth),
      shelfSpot(this.layout, this.masks, this.images.shelf.depth, this.shelfTouch),
    ];
  }

  /**
   * A tap on a prop at `point` (see propReaction in src/game/props.ts).
   * `over` is called once the reaction it starts is over: when the prop has
   * come to rest (the yarn has stopped rolling, the cup has landed and
   * stopped rolling, the box has stopped wobbling). A newer tap that replaces
   * the reaction mid-motion does not end it: both are over together, oldest
   * first, when the prop rests. A tap the busy prop swallows (`busy`) starts
   * nothing and never calls it.
   */
  tap(prop: MovingProp, point: Point, over?: () => void): PropReaction['kind'] {
    const reaction = propReaction(prop, {
      cup: this.cupPlace,
      boxWobbling: this.boxTween !== undefined,
    });
    if (reaction.kind !== 'busy' && over) {
      this.pending.add(prop, over);
    }
    switch (reaction.kind) {
      case 'yarn-roll':
        this.rollYarn(point);
        gameSound.yarnRolled();
        break;
      case 'cup-fall':
        this.dropCup();
        gameSound.cupFell();
        break;
      case 'cup-roll':
        // Silent: no cue fits a fallen cup rolling a little (obj-cup-fall
        // holds a fall and a clink), and the game makes no new sounds.
        this.nudgeCup(point);
        break;
      case 'box-wobble':
        this.wobbleBox();
        gameSound.boxTapped();
        break;
      case 'busy':
        break;
    }
    return reaction.kind;
  }

  private placeYarn(at: Point, turn: number): void {
    this.yarnAt = at;
    this.yarnTurn = turn;
    this.images.yarn
      .setPosition(at.x + YARN_BALL.x, at.y + YARN_BALL.y)
      .setRotation(turn)
      .setDepth(floorDepth(this.layout, yarnContact(at).y, this.fronts));
  }

  /** The centre where the ball is headed (its current centre when it stays in place). */
  yarnTarget(): Point {
    return yarnCentre(this.yarnDestination ?? this.yarnAt);
  }

  isYarnMoving(): boolean {
    return this.yarnTween !== undefined;
  }

  /** A paw sends the ball a little further, without counting another tap. */
  batYarn(target: Point): void {
    const to = { x: target.x - YARN_BALL.x, y: target.y - YARN_BALL.y };
    const dx = to.x - this.yarnAt.x;
    const travel = Math.hypot(dx, to.y - this.yarnAt.y);
    if (travel < 1) {
      this.rockYarn(this.reducedMotion ? 0.1 : 0.3);
    } else {
      this.animateYarnRoll(to, (dx < 0 ? -1 : 1) * (travel / YARN_BALL.radius), Timing.yarnBat);
    }
    gameSound.yarnRolled();
  }

  /** A lull in free play: the yarn rocks in place, ready to roll at a tap. */
  inviteYarn(): void {
    if (!this.yarnTween) {
      this.rockYarn(this.reducedMotion ? 0.1 : 0.3);
    }
  }

  private rockYarn(amplitude: number): void {
    const from = this.yarnAt;
    const startTurn = this.yarnTurn;
    this.yarnDestination = undefined;
    this.yarnTween = this.counter(
      Timing.rollMin,
      'Sine.easeInOut',
      (t) => {
        this.placeYarn(from, startTurn + amplitude * Math.sin(Math.PI * 2 * t));
      },
      () => {
        this.yarnTween = undefined;
        this.over('yarn');
      },
    );
  }

  /** Rolls the yarn ball away from the finger, from wherever it is now. */
  private rollYarn(tap: Point): void {
    this.yarnTween?.stop();
    const roll = yarnRoll(this.layout, this.yarnAt, tap);
    if (roll.travel < 1) {
      // Nowhere to roll: it rocks where it lies, so the tap still shows.
      this.rockYarn(0.3);
      return;
    }
    const duration = Math.max(Timing.rollMin, (roll.travel / Timing.rollSpeed) * 1000 * 1.6);
    this.animateYarnRoll(roll.to, roll.turn, duration);
  }

  private animateYarnRoll(to: Point, turn: number, duration: number): void {
    const from = this.yarnAt;
    const startTurn = this.yarnTurn;
    this.yarnDestination = to;
    this.yarnTween = this.counter(
      duration,
      'Quad.easeOut',
      (t) => {
        this.placeYarn(
          { x: lerp(from.x, to.x, t), y: lerp(from.y, to.y, t) },
          startTurn + turn * t,
        );
      },
      () => {
        this.yarnTween = undefined;
        this.yarnDestination = undefined;
        this.over('yarn');
      },
    );
  }

  /** The cup falls off the front of the shelf, lands on the floor and rolls away. */
  private dropCup(): void {
    const plan = cupFall(this.layout);
    const upright = size('cup');
    const fallen = size('cup-fallen');
    const from = { x: plan.from.x + upright.width / 2, y: plan.from.y + upright.height / 2 };
    const to = { x: plan.landing.x + fallen.width / 2, y: plan.landing.y + fallen.height / 2 };
    const image = this.images.cup;
    this.cupPlace = 'falling';
    // In front of the box it falls past and behind the cats, as where it lands.
    image.setDepth(floorDepth(this.layout, cupContact(plan.landing).y, this.fronts));
    this.cupTween = this.counter(
      Timing.cupFall,
      'Linear',
      (t) => {
        const x = lerp(from.x, to.x, t);
        // Falling: slow at the edge of the shelf, fast at the floor.
        const y = lerp(from.y, to.y, t * t);
        image.setPosition(x, y).setAngle(CUP_TIP_DEGREES * Math.sin((Math.PI / 2) * t));
        this.cupAt = { x: x - upright.width / 2, y: y - upright.height / 2 };
      },
      () => {
        image
          .setTexture(this.fallenFrame.key, this.fallenFrame.frame)
          .setOrigin(0.5, 0.5)
          .setAngle(0);
        this.cupAt = plan.landing;
        this.rollCup(plan.rest, Timing.cupRollAway, 8);
      },
    );
  }

  /** A tap on the fallen cup rolls it a little, from wherever it is now. */
  private nudgeCup(tap: Point): void {
    this.cupTween?.stop();
    const roll = cupNudge(this.layout, this.cupAt, tap);
    this.rollCup(roll.to, Timing.cupNudge, 5);
  }

  /** Rolls the fallen cup along the floor to `to`, rocking a little as it goes. */
  private rollCup(to: Point, duration: number, rock: number): void {
    const from = this.cupAt;
    const fallen = size('cup-fallen');
    const image = this.images.cup;
    this.cupPlace = 'rolling';
    image.setDepth(floorDepth(this.layout, cupContact(from).y, this.fronts));
    this.cupTween = this.counter(
      duration,
      'Quad.easeOut',
      (t) => {
        const at = { x: lerp(from.x, to.x, t), y: lerp(from.y, to.y, t) };
        this.cupAt = at;
        image
          .setPosition(at.x + fallen.width / 2, at.y + fallen.height / 2)
          .setAngle(rock * Math.sin(Math.PI * 3 * t) * (1 - t));
      },
      () => {
        this.cupTween = undefined;
        this.cupPlace = 'floor';
        image.setAngle(0);
        this.over('cup');
      },
    );
  }

  /** The box wobbles on its bottom edge while the toy tail peeks over the rim. */
  private wobbleBox(): void {
    const amplitude = this.reducedMotion ? 1 : 3.5;
    const { box, boxFront } = this.images;
    this.boxTween = this.counter(
      Timing.boxWobble,
      'Linear',
      (t) => {
        const angle = amplitude * Math.sin(Math.PI * 4 * t) * (1 - t);
        box.setAngle(angle);
        boxFront.setAngle(angle);
        this.showBoxTail(t);
      },
      () => this.finishWobble(),
    );
  }

  private finishWobble(): void {
    this.boxTween = undefined;
    this.images.box.setAngle(0);
    this.images.boxFront.setAngle(0);
    this.images.boxTail.setVisible(false);
    gameSound.boxTailEnded();
    this.over('box');
  }

  private showBoxTail(t: number): void {
    const { box, boxTail } = this.images;
    if (!this.toyTailAvailable()) {
      boxTail.setVisible(false);
      return;
    }

    // Reveal from the joint behind the lip. Reduced motion shows one pose.
    const rise = Math.min(t / 0.28, (1 - t) / 0.32, 1);
    const extension = this.reducedMotion ? 0.8 : rise * rise * (3 - 2 * rise);
    const swish = this.reducedMotion ? 0 : 10 * Math.sin(Math.PI * 4 * (t - 0.12)) * extension;
    const cos = Math.cos(box.rotation);
    const sin = Math.sin(box.rotation);
    const { x, y } = this.tailOffset;
    boxTail
      .setPosition(box.x + x * cos - y * sin, box.y + x * sin + y * cos)
      .setAngle(box.angle + swish)
      .setVisible(extension > 0);
    boxTail.scaleY = boxTail.scaleX * extension;
  }

  /**
   * A hint (scene 4): the box and its front edge tremble slightly, as if
   * someone inside shivered. Under reduced motion a small step aside, held
   * for a moment. Returns whether it did (not while the box wobbles or
   * already trembles).
   */
  tremble(duration: number = TREMBLE_TIME): boolean {
    if (this.boxTween !== undefined || this.trembleTween !== undefined) {
      return false;
    }
    const { box, boxFront } = this.images;
    const home = box.x;
    const place = (x: number): void => {
      box.x = x;
      boxFront.x = x;
    };
    const done = (): void => {
      place(home);
      this.trembleTween = undefined;
    };
    if (this.reducedMotion) {
      place(home + TREMBLE.reduced);
      const timer = this.scene.time.delayedCall(Math.max(Timing.boxTrembleHold, duration), done);
      this.trembleTween = { stop: () => timer.remove() };
      return true;
    }
    // Shivers to the side and back, three at least, as long as its rattle lasts.
    const shivers = Math.max(3, Math.round(duration / (Timing.boxTremble * 2)));
    this.trembleTween = this.counter(
      duration,
      'Linear',
      (t) => {
        place(home + TREMBLE.full * Math.abs(Math.sin(Math.PI * shivers * t)));
      },
      done,
    );
    return true;
  }

  /** The prop has come to rest: every reaction waiting on it is over. */
  private over(prop: MovingProp): void {
    this.pending.rest(prop);
  }

  /** A 0-to-1 counter tween. */
  private counter(
    duration: number,
    ease: string,
    update: (t: number) => void,
    complete: () => void,
  ): Phaser.Tweens.Tween {
    return this.scene.tweens.addCounter({
      from: 0,
      to: 1,
      duration,
      ease,
      onUpdate: (tween) => {
        update(tween.getValue() ?? 1);
      },
      onComplete: complete,
    });
  }

  destroy(): void {
    for (const tween of [this.yarnTween, this.cupTween, this.boxTween, this.trembleTween]) {
      tween?.stop();
    }
    this.yarnTween = this.cupTween = this.boxTween = this.trembleTween = undefined;
    // The room is left: nothing is over, nobody is told.
    this.pending.clear();
  }
}
