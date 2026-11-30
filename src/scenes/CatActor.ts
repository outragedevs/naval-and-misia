import Phaser from 'phaser';
import type { CatName, RoomLayout } from '../game/art';
import { catDepth, walkDuration, type FrontProp, type Point } from '../game/play';
import {
  addPoseDelta,
  blendPoses,
  resolvePose,
  withEyes,
  type PoseState,
  type Poses,
  type Rig,
} from '../game/rig';
import { CatView } from './CatView';
import { gameSound } from '../sound/sound';

/** `fidgeting`: a small idle motion, which any action may interrupt. */
type Activity = 'idle' | 'fidgeting' | 'walking' | 'jumping' | 'reacting';

/** Pose a cat rests in between actions. */
type RestPose = 'stand' | 'sit';

/** Where a cat is: on the floor or up on the windowsill. */
export type Perch = 'floor' | 'sill';

/** Timing of the cat's motions in milliseconds. */
const Timing = {
  poseChange: 260,
  happyHold: 900,
  squash: 130,
  step: 210,
  headbumpIn: 380,
  headbumpHold: 750,
  blink: 140,
  idleMin: 1600,
  idleMax: 4200,
  wiggle: 260,
  /** A jump up onto the windowsill and one down from it. */
  jumpUp: 560,
  jumpDown: 480,
  /** Crouch before the jump and squash at the landing, each way. */
  jumpSquash: 110,
} as const;

/** How far a jump rises above the straight line between its ends, in art units. */
const JUMP_LIFT = { up: 70, down: 36 } as const;

/**
 * One cat's behaviour: shows poses through a {@link CatView} and animates
 * between them with tweens. Decisions (what a tap means, where to walk) come
 * from the pure rules in `game/play.ts`; this class only plays them out.
 */
export class CatActor {
  private readonly view: CatView;
  private readonly poses: Record<string, PoseState> = {};
  private current: PoseState;
  private rest: RestPose = 'stand';
  private activity: Activity = 'idle';
  private perch: Perch = 'floor';
  private position: Point;
  /** End point of the current walk, if the cat is walking. */
  private target: Point | undefined;
  private poseTween: Phaser.Tweens.Tween | undefined;
  private moveTween: Phaser.Tweens.Tween | undefined;
  private gaitTween: Phaser.Tweens.Tween | undefined;
  private squashTween: Phaser.Tweens.Tween | undefined;
  private actionTimer: Phaser.Time.TimerEvent | undefined;
  private idleTimer: Phaser.Time.TimerEvent | undefined;
  private blinking = false;
  /** Happy face over the gait while a tapped cat keeps walking. */
  private cheering = false;
  /** True while a walk's `onArrive` runs: a walk started then is its next leg. */
  private legEnding = false;
  private cheerTimer: Phaser.Time.TimerEvent | undefined;

  constructor(
    private readonly scene: Phaser.Scene,
    readonly name: CatName,
    readonly rig: Rig,
    poses: Poses,
    start: Point,
    private readonly layout: RoomLayout,
    private readonly fronts: readonly FrontProp[],
    private readonly reducedMotion: boolean,
  ) {
    for (const [poseName, pose] of Object.entries(poses)) {
      this.poses[poseName] = resolvePose(rig, pose);
    }
    this.view = new CatView(scene, name, rig);
    this.current = this.pose('stand');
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
   * the end point it already has.
   */
  cheer(): void {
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

  /** Resting (small idle motions included), so free for a head bump. */
  isIdle(): boolean {
    return this.activity === 'idle' || this.activity === 'fidgeting';
  }

  depth(): number {
    return catDepth(this.layout, this.position.y, this.fronts);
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
    this.view.show(this.shownPose());
  }

  /**
   * Stops whatever the cat is doing, keeping its current pose. `sound`: also
   * stop its footsteps; a walk that goes on (`walkTo`) keeps them running.
   */
  private interrupt(sound = true): void {
    for (const tween of [this.poseTween, this.moveTween, this.gaitTween, this.squashTween]) {
      tween?.stop();
    }
    this.poseTween = this.moveTween = this.gaitTween = this.squashTween = undefined;
    this.target = undefined;
    this.actionTimer?.remove();
    this.actionTimer = undefined;
    this.view.setSquash(1, 1);
    this.view.setShadowVisible(true);
    if (sound) {
      gameSound.catStopped(this.name);
    }
  }

  /** Eases from the current pose into `target`. */
  private animateTo(target: PoseState, duration: number, onComplete?: () => void): void {
    this.poseTween?.stop();
    const from = this.current;
    this.poseTween = this.scene.tweens.addCounter({
      from: 0,
      to: 1,
      duration,
      ease: 'Sine.easeInOut',
      onUpdate: (tween) => {
        this.display(blendPoses(from, target, tween.getValue() ?? 1));
      },
      onComplete: () => {
        this.poseTween = undefined;
        onComplete?.();
      },
    });
  }

  private settle(): void {
    this.animateTo(this.pose(this.rest), Timing.poseChange, () => {
      this.activity = 'idle';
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
    this.rest = this.perch === 'sill' ? 'sit' : 'stand';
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
   */
  walkTo(target: Point, onArrive?: () => boolean, facing?: 1 | -1): void {
    // The next leg of a walk (started while the last one ends) or a new
    // target for a walking cat: the cat walks on, and so do its footsteps.
    const continuing = this.legEnding || this.activity === 'walking';
    this.interrupt(false);
    this.activity = 'walking';
    gameSound.catWalking(this.name, continuing);
    this.target = target;
    const start = this.position;
    if (facing !== undefined) {
      this.face(facing);
    } else if (target.x !== start.x) {
      this.face(target.x < start.x ? -1 : 1);
    }

    const stepA = this.pose('walk-a');
    const stepB = this.pose('walk-b');
    this.animateTo(stepA, Timing.step / 2, () => {
      this.gaitTween = this.scene.tweens.addCounter({
        from: 0,
        to: 1,
        duration: Timing.step,
        ease: 'Sine.easeInOut',
        yoyo: true,
        repeat: -1,
        onUpdate: (tween) => {
          this.display(blendPoses(stepA, stepB, tween.getValue() ?? 0));
        },
      });
    });

    const travel = { t: 0 };
    this.moveTween = this.scene.tweens.add({
      targets: travel,
      t: 1,
      duration: walkDuration(start, target),
      ease: 'Sine.easeInOut',
      onUpdate: () => {
        this.position = {
          x: start.x + (target.x - start.x) * travel.t,
          y: start.y + (target.y - start.y) * travel.t,
        };
        this.view.place(this.position, this.depth());
      },
      onComplete: () => {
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
        this.rest = Math.random() < 0.5 ? 'sit' : 'stand';
        gameSound.catArrived(this.name, this.rest);
        this.settle();
      },
    });
  }

  /**
   * Jumps in an arc to `target`: onto the windowsill (`to` sill), where it
   * sits, or down to the floor (`to` floor). On landing `onLand` may start
   * the next action and return true; otherwise the cat settles. A jump is
   * never cut short by a tap: the scene keeps taps for a cat in the air until
   * it has landed (see planTap in src/game/play.ts).
   */
  jumpTo(target: Point, to: Perch, onLand?: () => boolean): void {
    this.interrupt();
    this.activity = 'jumping';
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
    const up = to === 'sill';
    const lift = up ? JUMP_LIFT.up : JUMP_LIFT.down;
    const travel = { t: 0 };
    this.moveTween = this.scene.tweens.add({
      targets: travel,
      t: 1,
      duration: up ? Timing.jumpUp : Timing.jumpDown,
      ease: 'Linear',
      onUpdate: () => {
        const t = travel.t;
        this.position = {
          x: start.x + (target.x - start.x) * t,
          y: start.y + (target.y - start.y) * t - lift * 4 * t * (1 - t),
        };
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
        this.view.place(target, this.depth());
        this.view.setSquash(1, 1);
        this.view.setShadowVisible(true);
        this.landingSquash();
        this.activity = 'reacting';
        // Not a leg of a walk: a walk started now is a fresh one, with its
        // own footsteps (the jump stopped the last ones).
        if (onLand?.()) {
          return;
        }
        this.rest = up ? 'sit' : 'stand';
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
  headbump(facing: 1 | -1): void {
    this.interrupt();
    this.activity = 'reacting';
    this.rest = 'stand';
    this.face(facing);
    this.animateTo(this.pose('headbump'), Timing.headbumpIn, () => {
      this.actionTimer = this.scene.time.delayedCall(Timing.headbumpHold, () => {
        this.settle();
      });
    });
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
    this.interrupt();
    this.cheerTimer?.remove();
    this.idleTimer?.remove();
  }
}
