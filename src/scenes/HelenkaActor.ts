import type Phaser from 'phaser';
import { HELENKA_POSES, HELENKA_RIG, type RoomLayout } from '../game/art';
import {
  HAND_OVER_FACING,
  helenkaAnchor,
  helenkaRow,
  helenkaWalkDuration,
  HELENKA_EXIT_FADE,
  HELENKA_FADE_WALK,
  HELENKA_POSE_CHANGE,
  HELENKA_SHADOW,
  type HelenkaPose,
} from '../game/helenka';
import { catDepth, type FrontProp, type Point } from '../game/play';
import { addPoseDelta, resolvePose, type PoseState } from '../game/rig';
import type { DrawnPart } from '../game/shape';
import { gameSound } from '../sound/sound';
import { tweenGait, tweenPose } from './poseTweens';
import { RigView } from './RigView';

/** A pose with the glasses-on member of her glasses set shown instead of the off one. */
function withGlasses(pose: PoseState): PoseState {
  const on = pose.parts['glasses-on'];
  const off = pose.parts['glasses-off'];
  if (!on || !off) {
    throw new Error('Mrs Helenka has no glasses parts');
  }
  return {
    ...pose,
    parts: {
      ...pose.parts,
      'glasses-on': { ...on, visible: true },
      'glasses-off': { ...off, visible: false },
    },
  };
}

/** Timing of her motions in milliseconds: calm and unhurried. */
const Timing = {
  poseChange: HELENKA_POSE_CHANGE,
  step: 380,
  nodIn: 260,
  nodHold: 220,
} as const;

/** How far a nod tips her head: this share of the head's motion into `bend-down`. */
const NOD = 0.9;

/**
 * Mrs Helenka's behaviour in the room: she appears, walks, eases into poses
 * and nods, drawn through a {@link RigView} like the cats. What she does and
 * when comes from the story (`src/game/story.ts`); this class only plays it
 * out. She is hidden until she enters.
 */
export class HelenkaActor {
  private readonly view: RigView;
  private readonly poses = new Map<string, PoseState>();
  private current: PoseState;
  private position: Point = { x: 0, y: 0 };
  private shown = false;
  private poseTween: Phaser.Tweens.Tween | undefined;
  private fadeTween: Phaser.Tweens.Tween | undefined;
  private gaitTween: Phaser.Tweens.Tween | undefined;
  private moveTween: Phaser.Tweens.Tween | undefined;
  private nodTween: Phaser.Tweens.Tween | undefined;
  /** How far a nod has tipped her head now (0–1). */
  private nodAmount = 0;
  /** Whether she wears her glasses (scene 2), kept through every pose. */
  private wearing = false;
  /** Drawn behind every cat although she has stepped forward (scene 6). */
  private behindCats = false;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly layout: RoomLayout,
    private readonly fronts: readonly FrontProp[],
  ) {
    for (const [name, pose] of Object.entries(HELENKA_POSES)) {
      this.poses.set(name, resolvePose(HELENKA_RIG, pose));
    }
    this.view = new RigView(scene, 'helenka', HELENKA_RIG, {
      anchor: helenkaAnchor(HELENKA_RIG),
      shadow: HELENKA_SHADOW,
    });
    this.current = this.pose('stand');
    this.view.show(this.current);
    this.view.setVisible(false);
  }

  private pose(name: HelenkaPose): PoseState {
    const pose = this.poses.get(name);
    if (!pose) {
      throw new Error(`Mrs Helenka has no pose ${name}`);
    }
    return pose;
  }

  /** Whether she is in the room (visible). */
  isShown(): boolean {
    return this.shown;
  }

  getPosition(): Point {
    return this.position;
  }

  /**
   * Display depth by the cats' floor rule (catDepth); while she is kept
   * behind the cats, never nearer than her row (helenkaRow).
   */
  depth(): number {
    const { y } = this.position;
    const ground = this.behindCats ? Math.min(y, helenkaRow(this.fronts)) : y;
    return catDepth(this.layout, ground, this.fronts);
  }

  /** Her visible parts as drawn now, for the tap rules (none while she is hidden). */
  drawnParts(): DrawnPart[] {
    return this.view.drawnParts();
  }

  private display(pose: PoseState): void {
    this.current = pose;
    this.view.show(this.shownPose());
  }

  /**
   * The pose as shown: the current one, with a nod on top while she nods,
   * and her glasses on once she wears them (no exported pose selects them;
   * the game picks the glasses member, art/helenka/REPORT.md).
   */
  private shownPose(): PoseState {
    const posed =
      this.nodAmount === 0
        ? this.current
        : addPoseDelta(
            this.current,
            this.pose('stand'),
            this.pose('bend-down'),
            NOD * this.nodAmount,
            ['head'],
          );
    return this.wearing ? withGlasses(posed) : posed;
  }

  /** She puts her glasses on and keeps them on. */
  putOnGlasses(): void {
    this.wearing = true;
    this.view.show(this.shownPose());
  }

  /** Whether she wears her glasses, for tests. */
  wearsGlasses(): boolean {
    return this.wearing;
  }

  /**
   * Whether she can take something handed to her now: in the room, facing
   * the hand-over side and standing still, with no turn or pose change
   * under way.
   */
  readyToTake(): boolean {
    return (
      this.shown &&
      this.view.getFacing() === HAND_OVER_FACING &&
      this.poseTween === undefined &&
      this.moveTween === undefined
    );
  }

  /** Whether she stands in her pose, no change of it under way. */
  isPosed(): boolean {
    return this.poseTween === undefined;
  }

  /** Where her near hand holds something as she is drawn now (rig.json `anchors.hold-near`). */
  hand(): Point {
    return this.view.anchorPoint('hold-near');
  }

  /** The same for her far hand (rig.json `anchors.hold-far`). */
  farHand(): Point {
    return this.view.anchorPoint('hold-far');
  }

  facing(): 1 | -1 {
    return this.view.getFacing();
  }

  /** The depth she is drawn at now; something she holds goes just below it, behind her fingers. */
  drawnDepth(): number {
    return this.view.drawnDepth();
  }

  private place(at: Point): void {
    this.position = at;
    this.view.place(at, this.depth());
  }

  /** She steps into the room at `at`, facing that way, standing. */
  appear(at: Point, facing: 1 | -1): void {
    this.shown = true;
    this.view.setFacing(facing);
    this.display(this.pose('stand'));
    this.place(at);
    this.fadeTween?.stop();
    this.view.setAlpha(1);
    this.view.setVisible(true);
  }

  /**
   * She walks on a few steps to the right and fades out as she goes
   * (helenkaExit: where the view reaches past the room art); `onGone` runs
   * when she is no longer seen.
   */
  fadeOut(onGone: () => void): void {
    this.fadeTween?.stop();
    const fade = { alpha: 1 };
    this.fadeTween = this.scene.tweens.add({
      targets: fade,
      alpha: 0,
      duration: HELENKA_EXIT_FADE,
      onUpdate: () => {
        this.view.setAlpha(fade.alpha);
      },
    });
    const { x, y } = this.position;
    this.walkTo({ x: x + HELENKA_FADE_WALK, y }, onGone, this.behindCats);
  }

  /** She has left the room (scene 7): nothing of her is drawn or tapped any more. */
  leave(): void {
    this.shown = false;
    this.view.setVisible(false);
  }

  face(facing: 1 | -1): void {
    this.view.setFacing(facing);
  }

  /**
   * Walks to `to` with her steps' sound; `onArrive` runs when she is there.
   * `behindCats`: from now until her next walk she is drawn behind every cat.
   */
  walkTo(to: Point, onArrive: () => void, behindCats = false): void {
    this.behindCats = behindCats;
    this.moveTween?.stop();
    this.gaitTween?.stop();
    const from = this.position;
    if (to.x !== from.x) {
      this.face(to.x < from.x ? -1 : 1);
    }
    gameSound.helenkaWalking();
    const stepA = this.pose('walk-a');
    const stepB = this.pose('walk-b');
    this.poseTween?.stop();
    this.poseTween = tweenPose(
      this.scene,
      this.current,
      stepA,
      Timing.step / 2,
      (pose) => {
        this.display(pose);
      },
      () => {
        this.gaitTween = tweenGait(this.scene, stepA, stepB, Timing.step, (pose) => {
          this.display(pose);
        });
      },
    );
    const travel = { t: 0 };
    this.moveTween = this.scene.tweens.add({
      targets: travel,
      t: 1,
      duration: helenkaWalkDuration(from, to),
      ease: 'Sine.easeOut',
      onUpdate: () => {
        this.place({
          x: from.x + (to.x - from.x) * travel.t,
          y: from.y + (to.y - from.y) * travel.t,
        });
      },
      onComplete: () => {
        this.moveTween = undefined;
        this.gaitTween?.stop();
        this.gaitTween = undefined;
        this.poseTween?.stop();
        this.poseTween = undefined;
        gameSound.helenkaStopped();
        onArrive();
      },
    });
  }

  /** Eases into a pose and holds it. */
  act(name: HelenkaPose): void {
    this.poseTween?.stop();
    this.poseTween = tweenPose(
      this.scene,
      this.current,
      this.pose(name),
      Timing.poseChange,
      (pose) => {
        this.display(pose);
      },
      () => {
        this.poseTween = undefined;
      },
    );
  }

  /**
   * A small nod: her head tips forward a little and back, over whatever she
   * is doing (part of the head's motion into `bend-down`). A walk or a pose
   * change going on carries on underneath.
   */
  nod(): void {
    if (this.nodTween) {
      return;
    }
    const amount = { t: 0 };
    this.nodTween = this.scene.tweens.add({
      targets: amount,
      t: 1,
      duration: Timing.nodIn,
      hold: Timing.nodHold,
      yoyo: true,
      ease: 'Sine.easeInOut',
      onUpdate: () => {
        this.nodAmount = amount.t;
        this.view.show(this.shownPose());
      },
      onComplete: () => {
        this.nodTween = undefined;
        this.nodAmount = 0;
        this.view.show(this.shownPose());
      },
    });
  }

  destroy(): void {
    const tweens = [this.poseTween, this.gaitTween, this.moveTween, this.nodTween, this.fadeTween];
    for (const tween of tweens) {
      tween?.stop();
    }
    gameSound.helenkaStopped();
  }
}
