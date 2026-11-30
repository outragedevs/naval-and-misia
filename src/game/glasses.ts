/**
 * Scene 2, the glasses (docs/scenario-preview-1.md, section 2): pure rules.
 * Mrs Helenka searches for her glasses; a big red temple arm sticks out from
 * under the dresser and the heavy basket blocks the gap. The first tap near
 * the dresser lets Naval push the basket aside, the second lets Misia bring
 * the glasses out and carry them to Mrs Helenka, who puts them on, delighted.
 * Hints follow when the child does not notice the glasses. No Phaser imports;
 * the scene (RoomScene) only plays out what this asks for.
 */
import { NARRATOR_FILE_WAIT } from '../sound/narrator-wait';
import type { CatName, RoomLayout } from './art';
import type { Rect } from './layout';
import { clampToRect, FLOOR_TOP, type Point, type TapResult } from './play';
import { asideRect, overlaps, propRect } from './props';
import {
  helenkaAnswers,
  QuietBeat,
  type GlassesHint,
  type StoryEffect,
  type StoryReport,
  type StorySound,
  type StoryTap,
} from './story';
import type { HelenkaPose } from './helenka';

/** All timing of scene 2, in milliseconds of game time. */
export const GlassesTiming = {
  /** Mrs Helenka's search: each pose held this long, then standing still. */
  touchNose: 1_900,
  patSpot: 2_200,
  bendDown: 2_400,
  /** Straightening up from bending down, before she turns (longer than a pose change). */
  straighten: 900,
  /** Standing still between two rounds of searching: sparse, never busy. */
  pause: 7_000,
  /**
   * Hints after this long without a tap near the dresser: the temple arm
   * wiggles, then the other cat looks at it, then the narrator's line, each
   * {@link GlassesTiming.nextHint} after the last was shown; after the line, a quiet
   * {@link GlassesTiming.hintsAgain} before they start over.
   */
  firstHint: 9_000,
  nextHint: 9_000,
  hintsAgain: 24_000,
  /**
   * How many full sequences of hints (wiggle, look, narrator, quiet pause) a
   * wait gets: when the last one's quiet pause ends with no tap near the
   * dresser, the step starts by itself, exactly as a tap would start it (a
   * missed choice gently leads onward; the session ends on its own). Hints
   * skipped or given up count, so the sequences end by time.
   */
  hintRounds: 2,
  /**
   * How often a hint that could not be shown yet (the companion busy, the
   * narrator's voice not free) is asked for again; the next one waits.
   */
  hintRetry: 500,
  /**
   * The longest a hint may wait to be shown, from when it was first due; then
   * it is skipped and the next one follows as if it had been given, so
   * nothing (a companion kept busy, a sound that never comes) can stall the
   * hints. Game time: it does not run while the page is hidden.
   */
  hintGiveUp: 6_000,
  /**
   * The same for the narrator's line: exactly as long as its file may take
   * to arrive (NARRATOR_FILE_WAIT, after which the sound engine drops it),
   * so a line whose file comes in time is heard and counted, and one that
   * comes later is never heard at all.
   */
  narratorGiveUp: NARRATOR_FILE_WAIT,
  /** How long the companion holds its look. */
  lookHold: 1_400,
  /**
   * How long she shows the glasses in her hand, uncovered, before she puts
   * them on: counted from when Misia has stepped clear of them.
   */
  takeToWear: 1_000,
  /**
   * The longest she waits, from taking them, for Misia to step clear; then
   * she puts them on all the same (Misia could not get away).
   */
  handClearMax: 3_000,
  /** How long she stays in her delighted pose before she stands, happy. */
  delighted: 2_600,
} as const;

/**
 * One step of her searching: a pose, how long it is held, a sound at its
 * start, and the way she faces (1, towards the dresser, unless given).
 */
export interface SearchStep {
  readonly pose: HelenkaPose;
  readonly hold: number;
  readonly sound?: StorySound;
  readonly facing?: 1 | -1;
}

/**
 * Her search, as gentle idle acting: she touches her nose, pats the spot on
 * the dresser where her glasses usually lie, hums puzzled, bends down by the
 * dresser, looking the wrong way (towards the room: bending towards the
 * dresser, her hand would cover the temple arm the child is to find),
 * straightens up, then stands a while, facing the dresser again.
 */
export const SEARCH: readonly SearchStep[] = [
  { pose: 'touch-nose', hold: GlassesTiming.touchNose },
  { pose: 'pat-spot', hold: GlassesTiming.patSpot, sound: 'helenka-puzzled' },
  { pose: 'bend-down', hold: GlassesTiming.bendDown, facing: -1 },
  // She straightens up before she turns back: turning while still bent,
  // her hand would sweep over the temple arm.
  { pose: 'stand', hold: GlassesTiming.straighten, facing: -1 },
  { pose: 'stand', hold: GlassesTiming.pause },
];

/** The hints in the order they come (design principle 11). */
export const HINTS: readonly GlassesHint[] = ['wiggle', 'look', 'narrator'];

/**
 * The longest a wait for a tap near the dresser lasts, in play time, before
 * its step starts by itself: every hint of every sequence given up as late
 * as it may be (its give-up time plus one last ask), the gaps between them
 * and each sequence's quiet pause. With every hint shown at once it is
 * firstHint + hintRounds × (2 × nextHint + hintsAgain) instead.
 */
export function longestWait(): number {
  const t = GlassesTiming;
  const hints = HINTS.reduce((sum, hint) => sum + hintGiveUp(hint) + t.hintRetry, 0);
  return t.firstHint + t.hintRounds * (hints + (HINTS.length - 1) * t.nextHint + t.hintsAgain);
}

/** How long a hint may wait to be shown before it is given up (see GlassesTiming). */
export function hintGiveUp(hint: GlassesHint): number {
  return hint === 'narrator' ? GlassesTiming.narratorGiveUp : GlassesTiming.hintGiveUp;
}

// ---------------------------------------------------------------------------
// Where things are

/** How far around the dresser, the basket and the glasses a tap still counts. */
export const DRESSER_TAP_PADDING = 40;

/** How far below them: little, so the floor in front stays for walking. */
export const DRESSER_TAP_BELOW = 20;

/**
 * Where a tap counts as a tap near the dresser: the dresser, the basket in
 * front of the gap and where it is pushed to, and the glasses under the
 * dresser, with a generous margin for a small finger (less below them).
 */
export function dresserZone(layout: RoomLayout): Rect {
  const rects = [
    propRect(layout, 'dresser'),
    propRect(layout, 'basket'),
    asideRect(layout, 'basket'),
    propRect(layout, 'glasses'),
  ];
  const left = Math.min(...rects.map((rect) => rect.x)) - DRESSER_TAP_PADDING;
  const top = Math.min(...rects.map((rect) => rect.y)) - DRESSER_TAP_PADDING;
  const right = Math.max(...rects.map((rect) => rect.x + rect.width)) + DRESSER_TAP_PADDING;
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.height)) + DRESSER_TAP_BELOW;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * A tap as the story sees it: a tap in the {@link dresserZone} that hit no
 * one (the furniture, the gap, the floor right in front) is `dresser`; a tap
 * on a cat, on Mrs Helenka or on a toy stays what it hit.
 */
export function storyTap(result: TapResult, point: Point, zone: Rect): StoryTap {
  const inside =
    point.x >= zone.x &&
    point.x <= zone.x + zone.width &&
    point.y >= zone.y &&
    point.y <= zone.y + zone.height;
  return inside && (result.kind === 'none' || result.kind === 'floor')
    ? { kind: 'dresser' }
    : result;
}

/** A cat's ground point and the way it faces, for a step of the scene. */
export interface Stance {
  readonly at: Point;
  readonly facing: 1 | -1;
  /**
   * Where the cat may end this part of its step, if not just anywhere: the
   * stance itself passes it, and so must any spot the planner falls back to
   * beside it (planStep).
   */
  readonly allowed?: (at: Point) => boolean;
  /**
   * Whether the other cat standing at a point leaves this stance free (for
   * a contact stance, the pose-specific end-point rule: contactStance in
   * heads.ts); `tooClose` applies in any case (planStep).
   */
  readonly clearOf?: (other: Point) => boolean;
}

/** The row the cats stand on for scene 2's steps: the floor's front row. */
const STEP_ROW = FLOOR_TOP + 8;

/**
 * Where Naval stands to push the basket: left of it, facing it, his front
 * `reach` (art units from his anchor to his head) at its left side; kept
 * inside his walk area.
 */
export function pushStance(layout: RoomLayout, reach: number, area: Rect): Stance {
  const basket = propRect(layout, 'basket');
  return { at: clampToRect({ x: basket.x - reach * 0.55, y: STEP_ROW }, area), facing: 1 };
}

/** How far the basket goes: from in front of the gap to its aside place. */
export function basketPush(layout: RoomLayout): { readonly from: Point; readonly to: Point } {
  const from = propRect(layout, 'basket');
  const to = asideRect(layout, 'basket');
  return { from: { x: from.x, y: from.y }, to: { x: to.x, y: to.y } };
}

/**
 * Where Misia reaches under the dresser for the glasses: in front of them,
 * facing them (right), her head over their middle; kept inside her walk area.
 */
export function fetchStance(layout: RoomLayout, reach: number, area: Rect): Stance {
  const glasses = propRect(layout, 'glasses');
  return {
    at: clampToRect({ x: glasses.x + glasses.width / 2 - reach * 0.55, y: STEP_ROW }, area),
    facing: 1,
  };
}

/**
 * Where Naval goes once the basket is aside: back from where he pushed,
 * towards the viewer and to the left, facing the dresser, so the floor in
 * front of the gap and of Mrs Helenka stays free for Misia's step and he
 * does not stand in front of it.
 */
export function watchStance(layout: RoomLayout, reach: number, area: Rect): Stance {
  const push = pushStance(layout, reach, area);
  return {
    at: clampToRect({ x: push.at.x - WATCH_BACK, y: area.y + area.height - WATCH_ROW_GAP }, area),
    facing: 1,
  };
}

/** How far left of his push stance Naval watches from. */
const WATCH_BACK = 280;

/** How far above the walk area's front edge Naval watches from. */
const WATCH_ROW_GAP = 24;

/**
 * Where Misia hands the glasses over: right of Mrs Helenka's holding hand
 * (`hand`, art coordinates), facing her, her head below it; kept inside her
 * walk area.
 */
export function handOverStance(hand: Point, reach: number, area: Rect): Stance {
  return { at: clampToRect({ x: hand.x + reach * 0.55, y: STEP_ROW }, area), facing: -1 };
}

/** Rows and columns tried for Misia's spot clear of the glasses in the hand. */
const AWAY_STEP = 20;

/**
 * Where Misia goes once the glasses are in Mrs Helenka's hand: the spot
 * nearest her hand-over stance `from`, towards the viewer and to the right
 * (never left, towards Mrs Helenka), where her standing silhouette (`body`)
 * does not cover the glasses in the hand (`held`) and she does not stand in
 * front of anything in `avoid` (the pushed-aside basket: her ground point not
 * within its width, so she never steps onto its place); she faces Mrs
 * Helenka there. Kept inside her walk area; if no spot there is clear, the
 * far front corner on her side of `avoid`.
 */
export function stepAwayStance(
  from: Point,
  held: Rect,
  avoid: readonly Rect[],
  body: (at: Point) => Rect,
  area: Rect,
): Stance {
  const right = area.x + area.width;
  const front = area.y + area.height;
  const spots: Point[] = [];
  for (let y = Math.max(from.y, area.y); y <= front; y += AWAY_STEP) {
    for (let x = Math.max(from.x, area.x); x <= right; x += AWAY_STEP) {
      spots.push({ x, y });
    }
  }
  const near = (spot: Point): number => Math.hypot(spot.x - from.x, spot.y - from.y);
  spots.sort((a, b) => near(a) - near(b));
  const allowed = stepAwayAllowed(held, avoid, body, area);
  const clear = spots.find(allowed);
  if (clear) {
    return { at: clear, facing: -1, allowed };
  }
  // Nowhere clear of the glasses: the far front corner, still not before the basket.
  const placeable = stepAwayAllowed(undefined, avoid, body, area);
  const corner = spots
    .filter(placeable)
    .reduce<Point | undefined>(
      (best, spot) =>
        !best || spot.y > best.y || (spot.y === best.y && spot.x > best.x) ? spot : best,
      undefined,
    );
  return { at: corner ?? from, facing: -1, allowed: placeable };
}

/**
 * The one rule for where Misia may end her stepping clear, for the stance
 * and for every spot the planner falls back to: on her walk area (the floor
 * band inside the safe area), not in front of anything in `avoid` (the
 * pushed-aside basket: her ground point not within its width) and, given
 * `held`, with her standing silhouette (`body`) clear of the glasses in the
 * hand.
 */
export function stepAwayAllowed(
  held: Rect | undefined,
  avoid: readonly Rect[],
  body: (at: Point) => Rect,
  area: Rect,
): (at: Point) => boolean {
  return (at) =>
    at.x >= area.x &&
    at.x <= area.x + area.width &&
    at.y >= area.y &&
    at.y <= area.y + area.height &&
    !avoid.some((rect) => at.x >= rect.x && at.x <= rect.x + rect.width) &&
    (held === undefined || !overlaps(body(at), held));
}

/**
 * When she puts the glasses on, having taken them at `takenAt`: one
 * {@link GlassesTiming.takeToWear} after Misia stepped clear of them
 * (`clearedAt`), or {@link GlassesTiming.handClearMax} after taking them if
 * she has not stepped clear by then.
 */
export function glassesOnAt(takenAt: number, clearedAt: number | undefined): number {
  const latest = takenAt + GlassesTiming.handClearMax;
  return clearedAt !== undefined && clearedAt < latest
    ? clearedAt + GlassesTiming.takeToWear
    : latest;
}

/**
 * What a step's story turn lasts for: its whole visible sequence. Naval's
 * push ends with his stepping away, after the basket has slid aside (Mrs
 * Helenka's search resumes meanwhile: that is the next wait, not the
 * step). Misia's fetch ends only once both her stepping clear is over and
 * Mrs Helenka has put the glasses on (`glasses-on`): until then nobody may
 * walk in front of them. The turn ends when the last of its parts is over.
 */
export type TurnPart = CatName | 'glasses-on';
export const STEP_TURN: Record<'push-basket' | 'fetch-glasses', readonly TurnPart[]> = {
  'push-basket': ['naval'],
  'fetch-glasses': ['misia', 'glasses-on'],
};

/**
 * One ask for a hint, answered by the scene. An ordinary ask may start the
 * hint (`start`); the attempt's last ask (`final`) only confirms one that
 * has already begun (`begun`), so nothing new can start between it and the
 * attempt being given up. The same rule for every kind of hint.
 */
export function answerHint(
  final: boolean,
  hint: { readonly begun: () => boolean; readonly start: () => boolean },
): boolean {
  return final ? hint.begun() : hint.start();
}

/** What the companion cat is doing when its hint is due. */
export interface Companion {
  /** Resting: no walk, jump, reaction, head bump or idle twitch going on. */
  readonly resting: boolean;
  /** Doing a step of the story. */
  readonly scripted: boolean;
}

/**
 * Whether the companion can give its look now: when it rests, on the floor
 * or on the windowsill alike. Otherwise the hint waits (and the ones after
 * it) until it can.
 */
export function companionLooks(companion: Companion): boolean {
  return companion.resting && !companion.scripted;
}

/**
 * How the companion gives its look: it turns towards the dresser if it faces
 * away, and in every case shows a held change from its art for
 * {@link LookPlan.hold} ms, then goes back. On the floor that is its `look`
 * pose (head down and to the side it faces); up on the windowsill, where it
 * sits and `look` (a standing floor pose) would make it stand up on the
 * sill, it is wide eyes and pricked ears over its sitting pose. So the look
 * is a visible change also when the cat already faces the dresser, and also
 * under reduced motion, where the change is shown and taken back at once
 * instead of eased (no animation, but still a change one can see).
 */
export interface LookPlan {
  /** The way to turn, or undefined when it already faces the dresser. */
  readonly turn: 1 | -1 | undefined;
  /** What it shows while it looks. */
  readonly expression: LookExpression;
  /** Ease in and out (false under reduced motion: switch at once). */
  readonly animate: boolean;
  readonly hold: number;
}

/** The held change of a look: a whole pose, or an expression over the resting pose. */
export type LookExpression =
  | { readonly kind: 'pose'; readonly pose: 'look' }
  | {
      readonly kind: 'face';
      /** The eye variant held (rig.json `variants.eyes`). */
      readonly eyes: 'eyes-wide';
      /** How far the ears go towards their `scared` pose (0–1). */
      readonly ears: number;
    };

/**
 * The look for a companion standing at `x` on `perch`, facing `facing`,
 * towards `towards`.
 */
export function companionLook(
  facing: 1 | -1,
  x: number,
  towards: number,
  perch: 'floor' | 'sill',
  reducedMotion: boolean,
): LookPlan {
  const side = towards === x ? facing : towards < x ? -1 : 1;
  return {
    turn: side === facing ? undefined : side,
    expression:
      perch === 'floor'
        ? { kind: 'pose', pose: 'look' }
        : { kind: 'face', eyes: 'eyes-wide', ears: 0.4 },
    animate: !reducedMotion,
    hold: GlassesTiming.lookHold,
  };
}

// ---------------------------------------------------------------------------
// The beat

type Stage = 'blocked' | 'pushing' | 'open' | 'fetching' | 'taking' | 'happy';

/**
 * Scene 2 as a beat after Mrs Helenka has entered. While the glasses wait
 * (`blocked`: behind the basket, `open`: in view), she searches (see
 * {@link SEARCH}) and hints come when no tap near the dresser came for a
 * while ({@link GlassesTiming}). A tap near the dresser starts the next step:
 * Naval pushes the basket aside, then Misia fetches the glasses; each cat
 * does its own part, whichever cat the child plays. A tap near the dresser
 * while a step goes on is heard but skips nothing. Once she has the glasses
 * she puts them on, delighted, and is happy; the beat is done then (scene 3
 * follows in a later beat). A tap on her is answered with a tender hum and a
 * nod throughout.
 */
export class GlassesBeat extends QuietBeat {
  readonly id = 'glasses';
  private stage: Stage = 'blocked';
  private searchStep = 0;
  private nextSearch = Infinity;
  private hint = 0;
  private nextHint = Infinity;
  /** When the hint due now was first asked for; Infinity before that. */
  private hintDueSince = Infinity;
  /** The current hint attempt's number (see the `glasses-hint` effect). */
  private attempt = 0;
  /** Whether the current attempt has been asked for and is not over yet. */
  private asking = false;
  /** The current attempt's last ask (`final`) went out and was not answered yet. */
  private finalAsked = false;
  /** Full hint sequences over in this wait (see GlassesTiming.hintRounds). */
  private rounds = 0;
  private nextTake = Infinity;
  /** When she took the glasses (stage `taking`). */
  private takenAt = Infinity;
  /** Misia has stepped clear of the glasses in her hand (reported once). */
  private cleared = false;
  private nextStand = Infinity;
  /** The way she faces, as this beat last turned her (she arrives facing the dresser). */
  private facing: 1 | -1 = 1;
  /**
   * When she turns to the dresser to watch a step, having straightened up
   * first (she was turned to the room); Infinity when no turn is due.
   */
  private turnAt = Infinity;

  constructor(
    /**
     * `repeat`: search again and again (default); false plays one round per
     * wait, then she stands still (reduced motion: no decorative loops).
     */
    private readonly options: { readonly repeat?: boolean } = {},
  ) {
    super();
  }

  override enter(now: number): StoryEffect[] {
    this.stage = 'blocked';
    this.facing = 1;
    this.turnAt = Infinity;
    this.waitFrom(now);
    return [];
  }

  /** A wait for a tap near the dresser begins: she searches, hints are due later. */
  private waitFrom(now: number): void {
    this.searchStep = 0;
    this.nextSearch = now;
    this.hint = 0;
    this.rounds = 0;
    this.nextHint = now + GlassesTiming.firstHint;
    this.hintDueSince = Infinity;
    this.attempt += 1;
    this.asking = false;
    this.finalAsked = false;
  }

  private waiting(): boolean {
    return this.stage === 'blocked' || this.stage === 'open';
  }

  override update(now: number): StoryEffect[] {
    const effects: StoryEffect[] = [];
    if (now >= this.turnAt) {
      this.turnAt = Infinity;
      effects.push(...this.turn(1));
    }
    if (this.waiting() && now >= this.nextSearch) {
      effects.push(...this.search(now));
    }
    if (this.waiting() && now >= this.nextHint && this.rounds >= GlassesTiming.hintRounds) {
      // The last sequence's quiet pause is over: the step starts by itself,
      // as a tap near the dresser would start it (nothing else is said).
      return [...effects, ...this.startWaitedStep(now)];
    }
    if (this.waiting() && now >= this.nextHint) {
      this.hintDueSince = Math.min(this.hintDueSince, now);
      if (this.finalAsked) {
        // The last ask was never answered (no scene to answer it): skipped
        // all the same, so nothing can stall the hints.
        effects.push(...this.cancelAsking());
        this.hintGiven(now);
      } else if (now - this.hintDueSince >= hintGiveUp(this.dueHint())) {
        // Waited long enough: one last ask, confirm only. The scene answers
        // at once, `hint-shown` (a line that started since the last ask
        // counts) or `hint-given-up` (skipped, what it set going dropped),
        // so nothing can start between this ask and the drop.
        this.asking = true;
        this.finalAsked = true;
        effects.push({
          kind: 'glasses-hint',
          hint: this.dueHint(),
          attempt: this.attempt,
          final: true,
        });
        this.nextHint = now;
      } else {
        // Asked for again and again until the scene reports it shown (see
        // report): a hint counts only once it was given.
        this.asking = true;
        effects.push({ kind: 'glasses-hint', hint: this.dueHint(), attempt: this.attempt });
        this.nextHint = now + GlassesTiming.hintRetry;
      }
    }
    if (this.stage === 'taking' && now >= this.nextTake) {
      this.stage = 'happy';
      this.nextTake = Infinity;
      this.nextStand = now + GlassesTiming.delighted;
      effects.push(
        { kind: 'helenka-glasses-on' },
        { kind: 'sound', sound: 'glasses-on' },
        { kind: 'helenka-pose', pose: 'delighted' },
        { kind: 'sound', sound: 'helenka-delighted' },
      );
    }
    if (this.stage === 'happy' && now >= this.nextStand) {
      this.nextStand = Infinity;
      effects.push({ kind: 'helenka-pose', pose: 'stand' });
    }
    return effects;
  }

  private search(now: number): StoryEffect[] {
    const step = SEARCH[this.searchStep % SEARCH.length];
    if (!step || (this.options.repeat === false && this.searchStep >= SEARCH.length)) {
      this.nextSearch = Infinity;
      return [];
    }
    this.searchStep += 1;
    this.nextSearch = now + step.hold;
    const effects: StoryEffect[] = [
      ...this.turn(step.facing ?? 1),
      { kind: 'helenka-pose', pose: step.pose },
    ];
    if (step.sound) {
      effects.push({ kind: 'sound', sound: step.sound });
    }
    return effects;
  }

  /** Turns her to face `facing`, if she does not already. */
  private turn(facing: 1 | -1): StoryEffect[] {
    if (facing === this.facing) {
      return [];
    }
    this.facing = facing;
    return [{ kind: 'helenka-face', facing }];
  }

  /**
   * A step begins: no more searching or hints until it is over; she watches,
   * facing the dresser. Turned to the room (bending down, or straightening
   * up from it), she straightens up first and turns only once upright, as
   * her search does: turned while still bent, her hand would cover the
   * temple arm.
   */
  private startStep(stage: Stage, now: number): StoryEffect[] {
    // The wait is over: a hint still asked for is dropped.
    const cancel = this.cancelAsking();
    this.stage = stage;
    this.nextSearch = Infinity;
    this.nextHint = Infinity;
    if (this.facing !== 1) {
      this.turnAt = now + GlassesTiming.straighten;
    }
    return [...cancel, { kind: 'helenka-pose', pose: 'stand' }];
  }

  /** The hint due is over (shown or skipped): the next one is timed from now. */
  private hintGiven(now: number): void {
    this.hint = (this.hint + 1) % HINTS.length;
    if (this.hint === 0) {
      // A whole sequence is over; its quiet pause follows.
      this.rounds += 1;
    }
    this.nextHint = now + (this.hint === 0 ? GlassesTiming.hintsAgain : GlassesTiming.nextHint);
    this.hintDueSince = Infinity;
    this.attempt += 1;
    this.asking = false;
    this.finalAsked = false;
  }

  /** The attempt asked for ends unshown: what it set going is dropped. */
  private cancelAsking(): StoryEffect[] {
    this.finalAsked = false;
    if (!this.asking) {
      return [];
    }
    this.asking = false;
    this.attempt += 1;
    return [{ kind: 'hint-cancel' }];
  }

  /** The hint due next. */
  private dueHint(): GlassesHint {
    return HINTS[this.hint] ?? 'wiggle';
  }

  override report(event: StoryReport, now: number): StoryEffect[] {
    if (
      event.kind === 'hint-shown' &&
      this.waiting() &&
      event.attempt === this.attempt &&
      event.hint === this.dueHint()
    ) {
      this.hintGiven(now);
      return [];
    }
    if (
      event.kind === 'hint-given-up' &&
      this.waiting() &&
      this.finalAsked &&
      event.attempt === this.attempt
    ) {
      const effects = this.cancelAsking();
      this.hintGiven(now);
      return effects;
    }
    if (event.kind === 'basket-pushed' && this.stage === 'pushing') {
      this.stage = 'open';
      this.waitFrom(now);
      return [];
    }
    if (event.kind === 'glasses-delivered' && this.stage === 'fetching') {
      this.stage = 'taking';
      this.takenAt = now;
      this.cleared = false;
      // She holds them until Misia has stepped clear (reported), at most this long.
      this.nextTake = glassesOnAt(now, undefined);
      return [{ kind: 'helenka-pose', pose: 'take' }, { kind: 'helenka-take-glasses' }];
    }
    if (event.kind === 'glasses-clear' && this.stage === 'taking' && !this.cleared) {
      this.cleared = true;
      this.nextTake = glassesOnAt(this.takenAt, now);
      return [];
    }
    return [];
  }

  /** Taps on her, and taps near the dresser until she has her glasses. */
  override handlesTap(tap: StoryTap): boolean {
    return tap.kind === 'helenka' || (tap.kind === 'dresser' && this.stage !== 'happy');
  }

  override tap(tap: StoryTap, now: number): StoryEffect[] {
    if (tap.kind === 'helenka') {
      return helenkaAnswers();
    }
    if (tap.kind !== 'dresser') {
      return [];
    }
    switch (this.stage) {
      case 'blocked':
      case 'open':
        return this.startWaitedStep(now);
      case 'pushing':
      case 'fetching':
      case 'taking':
        return [{ kind: 'glasses-heard' }];
      case 'happy':
        return [];
    }
    return [];
  }

  /**
   * The step the story waits for starts: Naval pushes the basket aside, or
   * Misia fetches the glasses. The one way in, for a tap near the dresser
   * and for the step starting by itself after the last hint sequence.
   */
  private startWaitedStep(now: number): StoryEffect[] {
    if (this.stage === 'blocked') {
      return [...this.startStep('pushing', now), { kind: 'push-basket' }];
    }
    if (this.stage === 'open') {
      return [...this.startStep('fetching', now), { kind: 'fetch-glasses' }];
    }
    return [];
  }

  /** What has happened so far, for tests. */
  progress(): Stage {
    return this.stage;
  }

  done(_now: number): boolean {
    return this.stage === 'happy';
  }
}
