import Phaser from 'phaser';
import type { CatName, RoomLayout } from '../game/art';
import {
  catBodyDepth,
  catDepth,
  FLOOR_TOP,
  jumpPoint,
  rigAnchor,
  shadowOffset,
  walkDuration,
  type FrontProp,
  type Perch,
  type Point,
} from '../game/play';
import {
  addPoseDelta,
  headLooks,
  resolvePose,
  withEyes,
  type PoseState,
  type Poses,
  type Rig,
} from '../game/rig';
import { PendingCompletions } from '../game/completions';
import { drawnUpright } from '../game/shape';
import { behindRim, boxJumpLift, boxRim } from '../game/sun';
import { companionLook, companionLooks } from '../game/glasses';
import { NightShow, pawPose } from '../game/night';
import { POUNCE_LIFT, POUNCE_TIME, runDuration } from '../game/patch';
import type { Motion } from '../game/step-walk';
import { RigView } from './RigView';
import { tweenGait, tweenPose } from './poseTweens';
import { gameSound } from '../sound/sound';

/**
 * `fidgeting`: a small idle motion, which any action may interrupt.
 * `sleeping`: lying asleep on the rug (scene 0) until it wakes.
 */
type Activity = 'idle' | 'fidgeting' | 'walking' | 'jumping' | 'reacting' | 'holding' | 'sleeping';

/** Pose a cat rests in between actions. */
type RestPose = 'stand' | 'sit';

interface WalkOptions {
  readonly facing?: 1 | -1 | undefined;
  readonly onCancel?: (() => void) | undefined;
  readonly doorway?: 'in' | 'out';
  readonly duration?: number;
}

/** Timing of the cat's motions in milliseconds. */
const Timing = {
  poseChange: 260,
  happyHold: 900,
  squash: 130,
  step: 210,
  /** The same while it runs (scene 5). */
  runStep: 110,
  headbumpIn: 380,
  headbumpHold: 750,
  blink: 140,
  idleMin: 1600,
  idleMax: 4200,
  wiggle: 260,
  /** A jump up onto the windowsill and one down from it. */
  jumpUp: 560,
  jumpDown: POUNCE_TIME,
  /** Crouch before the jump and squash at the landing, each way. */
  jumpSquash: 110,
  /** One breath of a sleeping cat: in, then out again. */
  breath: 1_700,
  /** Waking up: easing up from `sleep` into `sit`, the yawn held there, then up into `stand`. */
  wakeUp: 520,
  wakeYawn: 450,
  /** A stir in its sleep: the ear twitch eases in, holds and eases back. */
  stir: 240,
  stirHold: 260,
  /** Licking its lips: the head dips a little, twice (scene 6). */
  lick: 170,
  /** Answering the other cat's stir: the head lifts, holds and sinks back. */
  answer: 420,
  answerHold: 900,
} as const;

/** How much a sleeping cat's body swells with each breath, as a share of its size. */
const BREATH = { x: 0.012, y: 0.028 } as const;

/** How far a jump rises above the straight line between its ends, in art units. */
const JUMP_LIFT = { up: 70, down: POUNCE_LIFT } as const;

/**
 * One cat's behaviour: shows poses through a {@link RigView} and animates
 * between them with tweens. Decisions (what a tap means, where to walk) come
 * from the pure rules in `game/play.ts`; this class only plays them out.
 */
export class CatActor {
  private readonly view: RigView;
  private readonly poses: Record<string, PoseState> = {};
  private current: PoseState;
  private rest: RestPose = 'stand';
  private activity: Activity = 'idle';
  private answeringTap = false;
  /** The pose of the last hold, once it is in it (holds). */
  private held: string | undefined;
  private perch: Perch = 'floor';
  /** After take-off the cardboard box stays busy until the cat lands elsewhere. */
  private leavingBox = false;
  /** Drawn behind the box's front edge: in the box, or jumping in or out below its rim. */
  private behindRim = false;
  /**
   * Head bumps waiting to be over: told when the cat has come to rest, also
   * one cut short by a tap (src/game/completions.ts).
   */
  private readonly pending = new PendingCompletions<'rest'>();
  /** Called if the current walk leg is cut short by another motion (see walkTo). */
  private walkCancelled: (() => void) | undefined;
  private position: Point;
  /** End point of the current walk, if the cat is walking. */
  private target: Point | undefined;
  private poseTween: Phaser.Tweens.Tween | undefined;
  private moveTween: Phaser.Tweens.Tween | undefined;
  private gaitTween: Phaser.Tweens.Tween | undefined;
  private squashTween: Phaser.Tweens.Tween | undefined;
  /** The slow breathing of a sleeping cat (none under reduced motion). */
  private breathTween: Phaser.Tweens.Tween | undefined;
  /** How it lies asleep: `sleep`, Naval's with a paw on Misia in scene 7. */
  private sleepPose: PoseState;
  /** Twitching an ear, or answering the other cat, in its sleep. */
  private stirring = false;
  /**
   * Drawn low since it lay down to sleep (scene 0): asleep, or getting up
   * but not yet drawn upright ({@link drawnUpright}). Follows what is on
   * screen, so whatever cuts the rise short, it lasts until the displayed
   * pose actually reaches standing height.
   */
  private drawnLow = false;
  /** Which motion in its sleep runs now, if any (the stronger hint may replace a twitch). */
  private sleepMotionKind: 'stir' | 'answer' | undefined;
  private actionTimer: Phaser.Time.TimerEvent | undefined;
  private idleTimer: Phaser.Time.TimerEvent | undefined;
  private blinking = false;
  /** Happy face over the gait while a tapped cat keeps walking. */
  private cheering = false;
  /** True while a walk's `onArrive` runs: a walk started then is its next leg. */
  private legEnding = false;
  private cheerTimer: Phaser.Time.TimerEvent | undefined;
  /** Carries something in its mouth (scene 2): stands in `carry`, walks in the carry gait. */
  private carrying = false;
  /** Rests standing for now, wherever it comes to rest on the floor (scene 3). */
  private upright = false;

  constructor(
    private readonly scene: Phaser.Scene,
    readonly name: CatName,
    readonly rig: Rig,
    poses: Poses,
    start: Point,
    private readonly layout: RoomLayout,
    private readonly fronts: readonly FrontProp[],
    private readonly reducedMotion: boolean,
    private readonly floorTop = FLOOR_TOP,
  ) {
    for (const [poseName, pose] of Object.entries(poses)) {
      this.poses[poseName] = resolvePose(rig, pose);
    }
    this.view = new RigView(scene, name, rig, {
      anchor: rigAnchor(name, rig),
      shadow: shadowOffset(name, rig),
    });
    this.current = this.pose('stand');
    this.sleepPose = this.pose('sleep');
    this.position = start;
    this.view.place(start, this.depth());
    this.view.show(this.current);
    this.scheduleIdle();
  }

  getPosition(): Point {
    return this.position;
  }

  /** Where the cat will be: its walk's end point while walking, else here. */
  destination(): Point {
    return this.target ?? this.position;
  }

  /** The pose as it is shown right now, including a blink. */
  shownPose(): PoseState {
    if (this.cheering) {
      // happy's head and tail motion on top of the gait, with happy eyes.
      const happy = this.pose('happy');
      return withEyes(
        addPoseDelta(this.current, this.pose('stand'), happy, 1, ['head', 'tail']),
        happy.eyes,
      );
    }
    return this.blinking ? withEyes(this.current, 'eyes-closed') : this.current;
  }

  /**
   * A tap on a walking cat: it shows its happy face while it keeps walking to
   * the end point it already has. One lying down to sleep shows none.
   */
  cheer(): void {
    if (this.activity === 'sleeping') {
      return;
    }
    this.cheering = true;
    this.view.show(this.shownPose());
    this.cheerTimer?.remove();
    this.cheerTimer = this.scene.time.delayedCall(Timing.happyHold, () => {
      this.cheering = false;
      this.view.show(this.shownPose());
    });
  }

  facing(): 1 | -1 {
    return this.view.getFacing();
  }

  /** The resolved head-bump pose, for computing where heads touch. */
  headbumpPose(): PoseState {
    return this.pose('headbump');
  }

  isWalking(): boolean {
    return this.activity === 'walking';
  }

  /** In the middle of a jump onto the windowsill or down from it. */
  isJumping(): boolean {
    return this.activity === 'jumping';
  }

  /**
   * Where the cat is: `sill` from the moment it jumps up until it jumps down
   * again, so the floor rules leave it alone while it is up there.
   */
  getPerch(): Perch {
    return this.perch;
  }

  /** The box is occupied or one of its jumps is still in progress. */
  reservesBox(): boolean {
    return this.perch === 'box' || this.perch === 'box-top' || this.leavingBox;
  }

  /** Resting (small idle motions included), so free for a head bump. */
  isIdle(): boolean {
    return this.activity === 'idle' || this.activity === 'fidgeting';
  }

  /** A direct greeting, like an idle fidget, can give way to a toy tap. */
  isReadyForToy(): boolean {
    return this.isIdle() || this.answeringTap;
  }

  /** Showing a pose or happy expression that a second hint would overlap. */
  isReacting(): boolean {
    return this.activity === 'reacting' || this.cheering;
  }

  /**
   * The depth the cat is drawn and hit at (see catBodyDepth). In the box
   * (and on its way in or out, until its paws clear the rim, behindRim) its
   * own ground line counts, above the floor's first row: so it is drawn in
   * front of the box and behind the box's front edge, which hides its paws.
   */
  depth(): number {
    return this.behindRim
      ? catDepth(this.layout, this.position.y, this.fronts)
      : catBodyDepth(this.layout, this.position.y, this.fronts, this.floorTop);
  }

  private pose(name: string): PoseState {
    const pose = this.poses[name];
    if (!pose) {
      throw new Error(`${this.name} has no pose ${name}`);
    }
    return pose;
  }

  private display(pose: PoseState): void {
    this.current = pose;
    if (this.drawnLow && this.activity !== 'sleeping') {
      this.drawnLow = !drawnUpright(this.rig, pose, this.pose('stand'));
    }
    this.view.show(this.shownPose());
  }

  /**
   * Stops whatever the cat is doing, keeping its current pose. `sound`: also
   * stop its footsteps; a walk that goes on (`walkTo`) keeps them running.
   */
  private interrupt(sound = true): void {
    this.answeringTap = false;
    // A walk leg still going is cut short: whoever owns it is told, once.
    const cancelled = this.walkCancelled;
    this.walkCancelled = undefined;
    cancelled?.();
    for (const tween of [this.poseTween, this.moveTween, this.gaitTween, this.squashTween]) {
      tween?.stop();
    }
    this.poseTween = this.moveTween = this.gaitTween = this.squashTween = undefined;
    this.leavingBox = false;
    this.target = undefined;
    this.actionTimer?.remove();
    this.actionTimer = undefined;
    this.view.setSquash(1, 1);
    // No shadow on the floor while it sits in the box.
    this.view.setShadowVisible(this.perch !== 'box');
    if (sound) {
      gameSound.catStopped(this.name);
    }
  }

  /** Eases from the current pose into `target`. */
  private animateTo(target: PoseState, duration: number, onComplete?: () => void): void {
    this.poseTween?.stop();
    this.poseTween = tweenPose(
      this.scene,
      this.current,
      target,
      duration,
      (pose) => {
        this.display(pose);
      },
      () => {
        this.poseTween = undefined;
        onComplete?.();
      },
    );
  }

  private settle(): void {
    this.animateTo(this.pose(this.carrying ? 'carry' : this.rest), Timing.poseChange, () => {
      this.activity = 'idle';
      this.answeringTap = false;
      // At rest: a head bump waiting to be over is, even one cut short.
      this.pending.rest('rest');
    });
  }

  face(facing: 1 | -1): void {
    this.view.setFacing(facing);
  }

  /**
   * A tap on the cat: a happy look with a small hop, then back to rest:
   * standing on the floor, sitting on the windowsill.
   */
  react(): void {
    this.interrupt();
    this.activity = 'reacting';
    this.answeringTap = true;
    this.rest = this.perch === 'floor' ? 'stand' : 'sit';
    this.animateTo(this.pose('happy'), Timing.poseChange);
    if (!this.reducedMotion) {
      const squash = { t: 0 };
      this.squashTween = this.scene.tweens.add({
        targets: squash,
        t: 1,
        duration: Timing.squash,
        ease: 'Sine.easeOut',
        yoyo: true,
        repeat: 1,
        onUpdate: () => {
          this.view.setSquash(1 + 0.07 * squash.t, 1 - 0.07 * squash.t);
        },
        onComplete: () => {
          this.view.setSquash(1, 1);
        },
      });
    }
    this.actionTimer = this.scene.time.delayedCall(Timing.happyHold, () => {
      this.settle();
    });
  }

  /**
   * Walks to `target`, stepping between the two walk poses. On arrival
   * `onArrive` may start the next action and return true; otherwise the cat
   * sits or stands. `facing` keeps the cat turned one way (for a short step
   * back towards a head bump); by default it faces where it walks.
   * `onCancel` is called instead of `onArrive` if another motion cuts the
   * walk short (a new walk, a jump, a reaction), never both.
   */
  walkTo(target: Point, onArrive?: () => boolean, facing?: 1 | -1, onCancel?: () => void): void {
    this.travel(target, 'walk', onArrive, { facing, onCancel });
  }

  /** Runs to `target` (scene 5's chase): faster than a walk and at an even pace. */
  runTo(target: Point, onArrive: () => boolean): void {
    this.travel(target, 'run', onArrive);
  }

  /** Match the companion's pace on a joint approach to a doorway. */
  runToDoor(target: Point, duration: number, onArrive: () => boolean): void {
    this.travel(target, 'run', onArrive, { duration });
  }

  /** Begin an entrance while the cat is still out of sight in the doorway. */
  readyAtDoor(at: Point): void {
    this.interrupt();
    this.stopBreathing();
    this.pending.clear();
    this.activity = 'idle';
    this.perch = 'floor';
    this.behindRim = false;
    this.carrying = false;
    this.blinking = this.cheering = this.drawnLow = false;
    this.position = at;
    this.view.setAlpha(0);
    this.view.place(at, this.depth());
    this.view.setShadowVisible(true);
    this.display(this.pose('stand'));
  }

  /** The last steps through a threshold make the cat disappear, or come into view. */
  crossDoor(target: Point, entering: boolean, onArrive: () => boolean): void {
    this.travel(target, 'walk', onArrive, { doorway: entering ? 'in' : 'out', duration: 380 });
  }

  private travel(
    target: Point,
    pace: 'walk' | 'run',
    onArrive?: () => boolean,
    { facing, onCancel, doorway, duration }: WalkOptions = {},
  ): void {
    const run = pace === 'run';
    const step = run ? Timing.runStep : Timing.step;
    // The next leg of a walk (started while the last one ends) or a new
    // target for a walking cat: the cat walks on, and so do its footsteps.
    const continuing = this.legEnding || this.activity === 'walking';
    this.interrupt(false);
    this.walkCancelled = onCancel;
    this.activity = 'walking';
    gameSound.catWalking(this.name, continuing);
    this.target = target;
    const start = this.position;
    if (facing !== undefined) {
      this.face(facing);
    } else if (target.x !== start.x) {
      this.face(target.x < start.x ? -1 : 1);
    }

    const stepA = this.pose(this.carrying ? 'carry-walk-a' : 'walk-a');
    const stepB = this.pose(this.carrying ? 'carry-walk-b' : 'walk-b');
    this.animateTo(stepA, step / 2, () => {
      this.gaitTween = tweenGait(this.scene, stepA, stepB, step, (pose) => {
        this.display(pose);
      });
    });

    const travel = { t: 0 };
    this.moveTween = this.scene.tweens.add({
      targets: travel,
      t: 1,
      duration: duration ?? (run ? runDuration(start, target) : walkDuration(start, target)),
      ease: run ? 'Linear' : 'Sine.easeInOut',
      onUpdate: () => {
        this.position = {
          x: start.x + (target.x - start.x) * travel.t,
          y: start.y + (target.y - start.y) * travel.t,
        };
        this.view.place(this.position, this.depth());
        if (doorway) {
          this.view.setAlpha(
            doorway === 'in' ? Math.min(1, travel.t * 2) : Math.min(1, (1 - travel.t) * 2),
          );
        }
      },
      onComplete: () => {
        // Arrived: this leg is no longer cut short by anything.
        this.walkCancelled = undefined;
        this.moveTween = undefined;
        this.target = undefined;
        this.gaitTween?.stop();
        this.gaitTween = undefined;
        this.poseTween?.stop();
        this.poseTween = undefined;
        this.activity = 'reacting';
        this.legEnding = true;
        let goesOn = false;
        try {
          goesOn = onArrive?.() ?? false;
        } finally {
          this.legEnding = false;
        }
        if (goesOn) {
          return;
        }
        this.rest = !this.upright && Math.random() < 0.5 ? 'sit' : 'stand';
        gameSound.catArrived(this.name, this.rest);
        this.settle();
      },
    });
  }

  /**
   * Jumps in an arc to `target`: onto the windowsill (`to` sill), where it
   * sits, into the cardboard box (`to` box, over its rim) or down to the floor
   * (`to` floor). On landing `onLand` may start
   * the next action and return true; otherwise the cat settles. A jump is
   * never cut short by a tap: the scene keeps taps for a cat in the air until
   * it has landed (see planTap in src/game/play.ts).
   */
  jumpTo(target: Point, to: Perch, onLand?: () => boolean): void {
    this.interrupt();
    this.activity = 'jumping';
    const from = this.perch;
    const box = to === 'box' || from === 'box';
    const leavingInterior = to === 'floor' && from === 'box';
    this.leavingBox = (from === 'box' || from === 'box-top') && to !== from;
    this.perch = to;
    this.target = target;
    gameSound.catJumped(this.name);
    const start = this.position;
    if (target.x !== start.x) {
      this.face(target.x < start.x ? -1 : 1);
    }
    // Legs stretched out in the air; its shadow stays on the ground it left.
    this.animateTo(this.pose('walk-a'), Timing.jumpSquash);
    this.view.setShadowVisible(false);
    const up = to === 'sill' || to === 'shelf' || (to === 'box-top' && target.y < start.y);
    const rim = boxRim(this.layout);
    const lift = box ? boxJumpLift(start, target, rim) : up ? JUMP_LIFT.up : JUMP_LIFT.down;
    const travel = { t: 0 };
    this.moveTween = this.scene.tweens.add({
      targets: travel,
      t: 1,
      duration: up ? Timing.jumpUp : Timing.jumpDown,
      ease: 'Linear',
      onUpdate: () => {
        const t = travel.t;
        this.position = jumpPoint(start, target, lift, t);
        if (box) {
          this.behindRim = behindRim(this.behindRim, to === 'box', this.position.y, rim);
        }
        this.view.place(this.position, this.depth());
        if (!this.reducedMotion) {
          // Stretched in the middle of the flight, plain at both ends.
          const stretch = 0.06 * Math.sin(Math.PI * t);
          this.view.setSquash(1 - stretch, 1 + stretch);
        }
      },
      onComplete: () => {
        this.moveTween = undefined;
        this.position = target;
        this.target = undefined;
        this.behindRim = to === 'box';
        this.leavingBox = false;
        this.view.place(target, this.depth());
        this.view.setSquash(1, 1);
        this.view.setShadowVisible(to !== 'box');
        this.landingSquash();
        this.activity = 'reacting';
        if (leavingInterior) {
          gameSound.jumpEnded(this.name);
        }
        // Not a leg of a walk: a walk started now is a fresh one, with its
        // own footsteps (the jump stopped the last ones).
        if (onLand?.()) {
          return;
        }
        this.rest = to === 'floor' ? 'stand' : 'sit';
        gameSound.catArrived(this.name, this.rest);
        this.settle();
      },
    });
  }

  /** A soft squash as the paws meet the sill or the floor. */
  private landingSquash(): void {
    if (this.reducedMotion) {
      return;
    }
    const squash = { t: 0 };
    this.squashTween = this.scene.tweens.add({
      targets: squash,
      t: 1,
      duration: Timing.jumpSquash,
      ease: 'Sine.easeOut',
      yoyo: true,
      onUpdate: () => {
        this.view.setSquash(1 + 0.06 * squash.t, 1 - 0.06 * squash.t);
      },
      onComplete: () => {
        this.squashTween = undefined;
        this.view.setSquash(1, 1);
      },
    });
  }

  /** Leans in for a head bump, facing the given way, then rests. */
  headbump(facing: 1 | -1, over?: () => void): void {
    this.interrupt();
    if (over) {
      this.pending.add('rest', over);
    }
    this.activity = 'reacting';
    this.rest = 'stand';
    this.face(facing);
    this.animateTo(this.pose('headbump'), Timing.headbumpIn, () => {
      this.actionTimer = this.scene.time.delayedCall(Timing.headbumpHold, () => {
        this.settle();
      });
    });
  }

  /**
   * A step of the story (scene 2): the cat eases into `pose` (`push`,
   * `reach-under` for reaching under the dresser, `carry`) and holds it for `ms`, then
   * `done` runs with the cat still in the pose; the story's next step (a
   * walk, or {@link CatActor.endStep}) takes it from there. `reached` runs
   * the moment the pose is in (a head at the bowl, scene 6).
   */
  hold(pose: string, ms: number, done: () => void, reached?: () => void): void {
    this.interrupt();
    this.activity = 'holding';
    this.held = undefined;
    this.animateTo(this.pose(pose), Timing.poseChange, () => {
      this.held = pose;
      reached?.();
      this.actionTimer = this.scene.time.delayedCall(ms, done);
    });
  }

  /** Whether the cat now holds `pose` for a step (hold), having got into it. */
  holds(pose: string): boolean {
    return this.activity === 'holding' && this.held === pose;
  }

  /**
   * A step of the story (scenes 3 and 4): the cat eases into `pose` (`scared`
   * in the box) and stays in it until its next action.
   */
  stay(pose: string): void {
    this.interrupt();
    this.activity = 'holding';
    this.held = undefined;
    this.animateTo(this.pose(pose), Timing.poseChange);
  }

  /** A step of the story (scene 6): the cat sits down and rests so, until its next action. */
  sitDown(): void {
    this.legEnding = false;
    this.interrupt();
    this.activity = 'reacting';
    this.rest = 'sit';
    this.settle();
  }

  /**
   * Scene 6: the cat licks its lips: its eyes closed happily, its head dips a
   * little towards `eat`, twice, and goes back (a stand-in: no drawing shows
   * a tongue). Under reduced motion one dip, switched and held. `licked`
   * runs as the first dip is seen. Only a resting cat does it; returns
   * whether it did.
   */
  lick(licked: () => void): boolean {
    if (this.activity !== 'idle') {
      return false;
    }
    const base = this.current;
    const dip = withEyes(
      addPoseDelta(base, this.pose('stand'), this.pose('eat'), 0.16, ['head']),
      'eyes-happy',
    );
    this.activity = 'reacting';
    const rested = (): void => {
      this.display(base);
      this.activity = 'idle';
    };
    if (this.reducedMotion) {
      this.display(dip);
      licked();
      this.actionTimer = this.scene.time.delayedCall(Timing.lick * 4, rested);
      return true;
    }
    this.animateTo(dip, Timing.lick, () => {
      licked();
      this.animateTo(base, Timing.lick, () => {
        this.animateTo(dip, Timing.lick, () => {
          this.animateTo(base, Timing.lick, rested);
        });
      });
    });
    return true;
  }

  /** What the cat is doing, as a step of the story sees it (stepStart). */
  motion(): Motion {
    switch (this.activity) {
      case 'idle':
      case 'fidgeting':
      case 'sleeping':
        return 'resting';
      case 'holding':
      case 'reacting':
      case 'walking':
      case 'jumping':
        return this.activity;
    }
    return 'reacting';
  }

  /**
   * A step of the story is due while the cat walks: it stops where it is (a
   * point of its walk, clear of the other cat) and comes to rest.
   */
  stopWalk(): void {
    if (this.activity !== 'walking') {
      return;
    }
    this.interrupt();
    this.activity = 'reacting';
    this.rest = 'stand';
    this.settle();
  }

  /**
   * Scene 3, while Mrs Helenka bends down and strokes: resting on the floor
   * it stands (one sitting, or just sitting down, gets up now), so her hand
   * finds its back where her stance was planned for. It stays free: a tap
   * takes it from there as ever.
   */
  keepUpright(on: boolean): void {
    this.upright = on;
    const resting = this.isIdle() || this.activity === 'reacting';
    if (on && this.perch === 'floor' && this.rest === 'sit' && resting) {
      this.interrupt(false);
      this.activity = 'reacting';
      this.rest = 'stand';
      this.settle();
    }
  }

  /** After a step of the story: the cat stands and comes to rest. */
  endStep(): void {
    // A step can end inside its last walk's arrival: what starts next (a
    // kept tap's walk, endStep in RoomScene) is a new walk, not that walk's
    // next leg, so its footsteps start afresh.
    this.legEnding = false;
    this.interrupt();
    this.activity = 'reacting';
    this.rest = 'stand';
    this.settle();
  }

  /**
   * A hint (scene 2, and the child's cat in scene 4): the cat gives its look
   * towards `x` (companionLook):
   * it turns if it faces away and holds its look for a moment, then goes
   * back: the `look` pose on the floor, wide eyes and pricked ears over its
   * sitting pose on the windowsill. Under reduced motion the change switches
   * at once instead of easing. Only a resting cat gives it (companionLooks);
   * returns whether it did.
   */
  lookAt(x: number, scripted: boolean): boolean {
    if (!companionLooks({ resting: this.activity === 'idle', scripted })) {
      return false;
    }
    const perch = this.perch === 'floor' ? 'floor' : 'sill';
    const plan = companionLook(this.facing(), this.position.x, x, perch, this.reducedMotion);
    if (plan.turn !== undefined) {
      this.face(plan.turn);
    }
    const base = this.current;
    const { expression } = plan;
    const look =
      expression.kind === 'pose'
        ? this.pose(expression.pose)
        : withEyes(
            addPoseDelta(base, this.pose('stand'), this.pose('scared'), expression.ears, [
              'ear-l',
              'ear-r',
            ]),
            expression.eyes,
          );
    this.activity = 'reacting';
    const rested = (): void => {
      this.activity = 'idle';
    };
    const back = (): void => {
      if (plan.animate) {
        this.animateTo(base, Timing.poseChange, rested);
      } else {
        this.display(base);
        rested();
      }
    };
    const hold = (): void => {
      this.actionTimer = this.scene.time.delayedCall(plan.hold, back);
    };
    if (plan.animate) {
      this.animateTo(look, Timing.poseChange, hold);
    } else {
      this.display(look);
      hold();
    }
    return true;
  }

  /**
   * Scene 0: the cat lies asleep on the rug in `sleep`, breathing slowly
   * (a gentle swell of its body; still under reduced motion, where no
   * decorative loop runs). Shown at once: the room opens with the cats asleep.
   */
  sleep(): void {
    this.interrupt(false);
    this.activity = 'sleeping';
    this.drawnLow = true;
    this.display(this.pose('sleep'));
    this.breathe();
  }

  /** The slow breathing of a sleeping cat; none under reduced motion. */
  private breathe(): void {
    if (this.reducedMotion) {
      return;
    }
    const breath = { t: 0 };
    this.breathTween = this.scene.tweens.add({
      targets: breath,
      t: 1,
      duration: Timing.breath,
      ease: 'Sine.easeInOut',
      yoyo: true,
      repeat: -1,
      onUpdate: () => {
        this.view.setSquash(1 + BREATH.x * breath.t, 1 + BREATH.y * breath.t);
      },
    });
  }

  /**
   * Scene 7: the cat lies down to sleep, sliding to `at` (against the other
   * cat) as it does; `asleep` runs once it lies. From the first moment its
   * touch target follows how low it is drawn, and no tap makes it look up.
   */
  lieDown(at: Point, asleep: () => void): void {
    this.legEnding = false;
    this.interrupt();
    this.activity = 'sleeping';
    this.drawnLow = true;
    this.blinking = this.cheering = false;
    this.sleepPose = this.pose('sleep');
    this.face(1);
    // It lies once it has both settled and slid, whichever ends last.
    let left = 2;
    const part = (): void => {
      left -= 1;
      if (left === 0) {
        this.breathe();
        asleep();
      }
    };
    this.settleAsleep(this.sleepPose, NightShow.lie, part);
    this.slideTo(at, NightShow.lie, part);
  }

  /** A short slide along the rug while the cat lies down or gets up. */
  private slideTo(at: Point, duration: number, done?: () => void): void {
    const from = this.position;
    const slide = { t: 0 };
    this.moveTween = this.scene.tweens.add({
      targets: slide,
      t: 1,
      duration,
      ease: 'Sine.easeInOut',
      onUpdate: () => {
        this.position = {
          x: from.x + (at.x - from.x) * slide.t,
          y: from.y + (at.y - from.y) * slide.t,
        };
        this.view.place(this.position, this.depth());
      },
      onComplete: () => {
        this.moveTween = undefined;
        done?.();
      },
    });
  }

  /**
   * Scene 7: Naval, asleep, puts a paw on Misia (pawPose in night.ts) and
   * keeps it there. Under reduced motion it lies there at once.
   */
  layPaw(): void {
    if (this.activity !== 'sleeping') {
      return;
    }
    const poses = {
      sleep: this.pose('sleep'),
      stand: this.pose('stand'),
      push: this.pose('push'),
      reach: this.pose('reach-under'),
    };
    this.sleepPose = pawPose(poses, 1);
    if (this.reducedMotion) {
      this.display(this.sleepPose);
      return;
    }
    this.display(pawPose(poses, 0));
    this.settleAsleep(this.sleepPose, NightShow.paw);
  }

  /** Eases into how it lies asleep; meanwhile it neither stirs nor answers. */
  private settleAsleep(pose: PoseState, ms: number, done?: () => void): void {
    this.actionTimer?.remove();
    this.actionTimer = undefined;
    this.stirring = true;
    this.sleepMotionKind = 'answer';
    this.animateTo(pose, ms, () => {
      this.stirring = false;
      this.sleepMotionKind = undefined;
      done?.();
    });
  }

  /**
   * Which way its head looks as drawn while it sleeps (1 right, -1 left):
   * curled back, the other way from its body (see headLooks).
   */
  sleepingHeadLooks(): 1 | -1 {
    return headLooks(this.rig, this.pose('sleep'), this.facing());
  }

  /**
   * Whether it lies asleep or is still getting up (scene 0): drawn lower
   * than upright, however its rise went, so its touch target follows its
   * drawing, not its standing box.
   */
  isLying(): boolean {
    return this.activity === 'sleeping' || this.drawnLow;
  }

  /** Whether it lies asleep (scene 0). */
  isAsleep(): boolean {
    return this.activity === 'sleeping';
  }

  /** The breathing stops and the body is as drawn. */
  private stopBreathing(): void {
    this.breathTween?.stop();
    this.breathTween = undefined;
    this.view.setSquash(1, 1);
  }

  /**
   * A sleeping cat yawns into `sit`, then stands. After good night it
   * slides away from its companion as it sits up, leaving room to play.
   * Calls `awake` when the cat is ready to act again.
   */
  wake(at?: Point, awake?: () => void): void {
    if (this.activity !== 'sleeping') {
      awake?.();
      return;
    }
    this.stopBreathing();
    // A stir still under way ends here.
    this.interrupt(false);
    this.stirring = false;
    this.sleepMotionKind = undefined;
    this.activity = 'reacting';
    this.rest = 'stand';
    gameSound.catWakes(this.name);
    if (at) {
      this.slideTo(at, Timing.wakeUp);
    }
    this.animateTo(this.pose('sit'), Timing.wakeUp, () => {
      this.actionTimer = this.scene.time.delayedCall(Timing.wakeYawn, () => {
        this.animateTo(this.pose('stand'), Timing.poseChange, () => {
          this.activity = 'idle';
          this.pending.rest('rest');
          awake?.();
        });
      });
    });
  }

  /**
   * Scene 0: the cat stirs in its sleep, a small ear twitch and back (a
   * hint, and the answer to a tap that wakes nobody). Under reduced motion
   * the twitch switches at once instead of easing. Returns whether it did
   * (only a sleeping cat, not one already stirring).
   */
  stir(): boolean {
    if (this.activity !== 'sleeping' || this.stirring) {
      return false;
    }
    const base = this.sleepPose;
    const twitch = addPoseDelta(base, this.pose('stand'), this.pose('scared'), 0.4, [
      'ear-l',
      'ear-r',
    ]);
    this.sleepMotion('stir', base, twitch, Timing.stir, Timing.stirHold);
    return true;
  }

  /**
   * Scene 0: the cat answers the other's stir in its sleep (the second hint,
   * more than a twitch): it lifts its head a third of the way from `sleep`
   * towards `stand`, its ears pricked and its eyes half open (`eyes-half`),
   * holds it and sinks back to sleep. Under reduced motion the change
   * switches at once instead of easing. It is the stronger hint, so it
   * replaces an ear twitch still under way (a tap beside the cat a moment
   * earlier). Returns whether it did (only a sleeping cat, not one already
   * answering).
   */
  answer(): boolean {
    if (this.activity !== 'sleeping' || this.sleepMotionKind === 'answer') {
      return false;
    }
    if (this.stirring) {
      // The twitch ends where it is; the head lift takes over from there.
      this.poseTween?.stop();
      this.poseTween = undefined;
      this.actionTimer?.remove();
      this.actionTimer = undefined;
    }
    const base = this.sleepPose;
    const head = base.parts.head;
    const lifted = addPoseDelta(
      addPoseDelta(base, base, this.pose('stand'), 0.35, ['head']),
      this.pose('stand'),
      this.pose('scared'),
      0.5,
      ['ear-l', 'ear-r'],
    );
    // The head rises and turns up, but keeps its size and its sleeping side.
    const liftedHead = lifted.parts.head;
    const up =
      head && liftedHead
        ? withEyes(
            {
              ...lifted,
              parts: {
                ...lifted.parts,
                head: { ...liftedHead, scaleX: head.scaleX, scaleY: head.scaleY },
              },
            },
            'eyes-half',
          )
        : lifted;
    this.sleepMotion('answer', base, up, Timing.answer, Timing.answerHold);
    return true;
  }

  /**
   * A motion in its sleep: from `base` into `peak`, held for `hold`, and
   * back (switched at once under reduced motion); a wake-up ends it.
   */
  private sleepMotion(
    kind: 'stir' | 'answer',
    base: PoseState,
    peak: PoseState,
    ease: number,
    hold: number,
  ): void {
    this.stirring = true;
    this.sleepMotionKind = kind;
    const done = (): void => {
      this.stirring = false;
      this.sleepMotionKind = undefined;
    };
    const back = (): void => {
      if (this.activity !== 'sleeping') {
        return;
      }
      if (this.reducedMotion) {
        this.display(base);
        done();
      } else {
        this.animateTo(base, ease, done);
      }
    };
    const held = (): void => {
      this.actionTimer = this.scene.time.delayedCall(hold, back);
    };
    if (this.reducedMotion) {
      this.display(peak);
      held();
    } else {
      this.animateTo(peak, ease, held);
    }
  }

  /**
   * Scene 2: the cat takes something in its mouth (on) or gives it away
   * (off). While it carries, it rests in `carry` and walks in
   * `carry-walk-a`/`carry-walk-b`, also under reduced motion.
   */
  setCarrying(on: boolean): void {
    this.carrying = on;
  }

  /** Whether it carries something in its mouth. */
  isCarrying(): boolean {
    return this.carrying;
  }

  /** Where it holds something in its mouth as drawn now (rig.json `anchors.mouth`). */
  mouth(): Point {
    return this.view.anchorPoint('mouth');
  }

  /** The depth it is drawn at now; what it carries goes just above, in front of its lip. */
  drawnDepth(): number {
    return this.view.drawnDepth();
  }

  /** Small signs of life while the cat rests: blinks, tail flicks, ear twitches. */
  private scheduleIdle(): void {
    const delay = Phaser.Math.Between(Timing.idleMin, Timing.idleMax);
    this.idleTimer = this.scene.time.delayedCall(delay, () => {
      if (this.activity === 'idle') {
        this.idleAction();
      }
      this.scheduleIdle();
    });
  }

  private idleAction(): void {
    const roll = Math.random();
    if (roll < 0.5 || this.reducedMotion) {
      this.blink();
    } else if (roll < 0.8) {
      // Tail flick: part of the tail motion from stand to happy.
      this.wiggle(this.pose('happy'), 0.45, ['tail']);
    } else {
      // Ear twitch: part of the ear motion from stand to scared.
      this.wiggle(this.pose('scared'), 0.25, ['ear-l', 'ear-r']);
    }
  }

  private blink(): void {
    if (this.current.eyes !== 'eyes-open') {
      return;
    }
    this.blinking = true;
    this.display(this.current);
    this.scene.time.delayedCall(Timing.blink, () => {
      this.blinking = false;
      this.display(this.current);
    });
  }

  /** Moves some parts a little towards another pose and back. */
  private wiggle(towards: PoseState, amount: number, parts: readonly string[]): void {
    const base = this.current;
    const peak = addPoseDelta(base, this.pose('stand'), towards, amount, parts);
    this.activity = 'fidgeting';
    this.animateTo(peak, Timing.wiggle, () => {
      this.animateTo(base, Timing.wiggle, () => {
        this.activity = 'idle';
      });
    });
  }

  destroy(): void {
    // The room is left: nothing is over, nobody is told.
    this.pending.clear();
    this.walkCancelled = undefined;
    this.interrupt();
    this.cheerTimer?.remove();
    this.idleTimer?.remove();
    this.stopBreathing();
  }
}
