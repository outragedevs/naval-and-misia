/**
 * A property test of scene 2's scripted steps under the story's turn: the
 * two cats played through the step sequencer, the planner and its
 * escalation (step-walk.ts) frame by frame, together with a model of free
 * play's floor taps (one intent per cat, newest wins, one cat moving at a
 * time). From the request of a step until its whole visible sequence is
 * over (STEP_TURN: the fetch's only once Mrs Helenka has put the glasses
 * on) the story has the turn: walks under way stop (a tap's walk becomes its intent again), the
 * child's movement taps for either cat are only kept, and after the turn
 * each cat's intent runs once, the child's cat first; a step asked for
 * during another's turn waits for it. Runs start from random places of both
 * cats (anywhere on the floor, in its corners, by the basket in both its
 * places, on the stances, up on the windowsill, stopped at a random point of
 * a random walk) with random tap moments; in some the child taps the other
 * cat every 300 ms, gives either cat a new floor destination every 300–800
 * ms throughout, or sends the cat parked on the push stance back onto it
 * during the turn; in others there is no tap near the dresser at all (the
 * glasses beat starts each step by itself). Invariants: every turn ends
 * within {@link TURN_BOUND} ms of play time; the whole scene finishes within
 * {@link SCENE_BOUND} ms from the first tap (with no tap: within two of the
 * beat's longest waits more); no free-play movement starts during a turn;
 * the cats never come nearer than free play's clearance until a stage-3
 * walk, and never nearer than the relaxed clearance after (relaxed only
 * mid-walk); every walk ends under the full end-point rule (never
 * `tooClose`), and every contact action starts with its stance free under
 * the pose-specific rule (heads.ts); once all is over each cat stands where
 * its newest floor tap sent it (unless that tap had nowhere to go); and
 * Misia ends clear of the glasses in Mrs Helenka's hand.
 */
import { describe, expect, it } from 'vitest';
import heldSvg from '../../art/room/props/glasses-held.svg?raw';
import { HELENKA_POSES, HELENKA_RIG, RIGS, ROOM_LAYOUT, type CatName } from './art';
import {
  fetchStance,
  GlassesBeat,
  GlassesTiming,
  glassesOnAt,
  handOverStance,
  longestWait,
  pushStance,
  stepAwayAllowed,
  stepAwayStance,
  STEP_TURN,
  watchStance,
  type Stance,
  type TurnPart,
} from './glasses';
import { contactStance, FETCH_POSES, HAND_OVER_POSES, PUSH_POSES } from './heads';
import { heldGrip, heldPlacement, heldRect } from './held';
import { helenkaSpot, nearHand } from './helenka';
import {
  catBodyBox,
  catReach,
  clearance,
  MIN_CAT_GAP,
  SAME_ROW,
  startPosition,
  tooClose,
  walkArea,
  walkRoute,
  walkTarget,
  WALK_SPEED,
  type Point,
} from './play';
import { asideRect, insideRect, overlaps, propRect, windowsill } from './props';
import type { GlassesHint, StoryEffect } from './story';
import {
  atStance,
  claimsOther,
  planStep,
  RELAXED_CLEARANCE,
  StepEscalation,
  stepStart,
  type Escalation,
  type Motion,
  type OtherCat,
  type StanceKind,
} from './step-walk';

const FRAME = 16;
/**
 * The play time within which the whole scene must be over, counted from the
 * first tap near the dresser (the second comes at most 6 s after the basket
 * is aside).
 */
const SCENE_BOUND = 60_000;
/**
 * The play time within which every story turn ends, from its start: the
 * step's own moves within 30 s, and the fetch's show after it (she puts the
 * glasses on at most GlassesTiming.handClearMax after taking them).
 */
const TURN_BOUND = 30_000 + GlassesTiming.handClearMax;
/** How long a jump down from the windowsill takes in the simulation, in ms. */
const JUMP = 500;
/** How long a stopped walk takes to settle (CatActor's pose change). */
const SETTLE = 260;
/** How long Naval is kept busy where a run sends him (see play). */
const BUSY_FOR = 6_000;
/** One reaction to a tap on a cat: the happy look held, then settling (CatActor). */
const REACTION = 900 + SETTLE;
/** How often the child taps the other cat in the tapping runs. */
const TAP_EVERY = 300;
/** Slack for frame rounding of the beat's timers (each ask lands on a whole frame). */
const FRAME_SLACK = 3_000;
/** The bound for a run with no tap near the dresser: two waits, then the scene. */
const NO_TAP_BOUND = 2 * (longestWait() + FRAME_SLACK) + SCENE_BOUND;
const AREA: Record<CatName, ReturnType<typeof walkArea>> = {
  naval: walkArea(ROOM_LAYOUT, 'naval', RIGS.naval),
  misia: walkArea(ROOM_LAYOUT, 'misia', RIGS.misia),
};
const SILL = windowsill(ROOM_LAYOUT);
const REACH = { naval: catReach('naval', RIGS.naval), misia: catReach('misia', RIGS.misia) };
const HELENKA = helenkaSpot(ROOM_LAYOUT, { rig: HELENKA_RIG, poses: HELENKA_POSES });
const TAKE = nearHand({ rig: HELENKA_RIG, poses: HELENKA_POSES }, 'take');
const HAND = { x: HELENKA.x + TAKE.x, y: HELENKA.y + TAKE.y };

/** One part of a cat's step: where to stand, how exactly, and how long the action there takes. */
interface Phase {
  readonly stance: Stance;
  readonly kind: StanceKind;
  readonly hold: number;
}

const NAVAL_STEP: readonly Phase[] = [
  {
    stance: contactStance('naval', pushStance(ROOM_LAYOUT, REACH.naval, AREA.naval), PUSH_POSES),
    kind: 'contact',
    hold: 1_150,
  },
  { stance: watchStance(ROOM_LAYOUT, REACH.naval, AREA.naval), kind: 'free', hold: 0 },
];
/** The held glasses' size, from the drawing, and where they hang in her hand (she faces right). */
const HELD_SIZE = {
  width: Number(/width="([\d.]+)"/.exec(heldSvg)?.[1]),
  height: Number(/height="([\d.]+)"/.exec(heldSvg)?.[1]),
};
const HELD = heldRect(
  heldPlacement(HAND, heldGrip(ROOM_LAYOUT, 'glasses-held'), HELD_SIZE, 1),
  HELD_SIZE,
);
const HAND_OVER = contactStance(
  'misia',
  handOverStance(HAND, REACH.misia, AREA.misia),
  HAND_OVER_POSES,
);
/** Where Misia may end her stepping clear (the step's own rule, from glasses.ts). */
const AWAY_ALLOWED = stepAwayAllowed(
  HELD,
  [asideRect(ROOM_LAYOUT, 'basket')],
  (at) => catBodyBox(at, 'misia', RIGS.misia),
  AREA.misia,
);
const MISIA_STEP: readonly Phase[] = [
  {
    stance: contactStance('misia', fetchStance(ROOM_LAYOUT, REACH.misia, AREA.misia), FETCH_POSES),
    kind: 'contact',
    hold: 1_400,
  },
  // Lifting them (200), offering them (300) and the hand-over (450).
  { stance: HAND_OVER, kind: 'contact', hold: 950 },
  // Stepping clear of the glasses in the hand.
  {
    stance: stepAwayStance(
      HAND_OVER.at,
      HELD,
      [asideRect(ROOM_LAYOUT, 'basket')],
      (at) => catBodyBox(at, 'misia', RIGS.misia),
      AREA.misia,
    ),
    kind: 'free',
    hold: 0,
  },
];

/** A floor tap of the child for a cat, numbered in the order taps were made. */
interface FloorTap {
  readonly seq: number;
  readonly target: Point;
}

interface SimCat {
  readonly name: CatName;
  at: Point;
  perch: 'floor' | 'sill';
  route: Point[];
  motion: Motion;
  /** The walk under way keeps only the relaxed clearance (escalation stage 3). */
  relaxed: boolean;
  /** The walk under way only moves it to a better place to start from (stage 1). */
  reposition: boolean;
  /** The walk under way is its own step's (never cut short), not free play or making room. */
  stepWalk: boolean;
  /** When a jump down from the sill lands, and where. */
  jumpUntil: number;
  landing: Point;
  /** Its step's parts still to do; empty when it is not on a step. */
  phases: Phase[];
  /** The escalation of the part under way. */
  escalation: StepEscalation;
  /** The highest escalation stage any part of its step needed. */
  stage: Escalation;
  /** When the action under way ends; -1 once it has ended (the next part is due). */
  holdUntil: number;
  /** It has walked its step's route and must now stand at the stance to act. */
  arrived: boolean;
  /** What happened, per part of its step (0: first part), to prove each part ran. */
  readonly log: PhaseLog[];
  /** When the reaction under way ends. */
  reactUntil: number;
  /** Claimed for the other cat's step (claimsOther): its taps are answered with its voice only. */
  claimed: boolean;
  /** How often it was claimed in this run. */
  claims: number;
  /** The walk under way must end under the full end-point rule. */
  checkEnd: boolean;
  /** Walks that ended `tooClose` to the other cat standing still. */
  badEnds: number;
  /** Its pending floor tap (TapQueue's intent): newest wins. */
  intent: FloorTap | undefined;
  /** The floor tap whose walk is under way. */
  walkTap: FloorTap | undefined;
  /** The newest floor tap it got, and where the last walk for a tap was planned to end. */
  newest: number;
  planned: { readonly seq: number; readonly at: Point } | undefined;
  /** Its newest tap had nowhere to go. */
  blocked: number;
  /** A later turn made it make room after its last walk for a tap. */
  displaced: boolean;
  /** Free-play walks that started during a story turn (must stay 0). */
  freeInTurn: number;
}

/** What one part of a step did in one run. */
interface PhaseLog {
  walksStarted: number;
  walksEnded: number;
  actionsStarted: number;
  /** Whether every action of the part started with the cat at its stance (atStance). */
  actionsAtStance: boolean;
  /** Whether every action started with its stance free (tooClose and the stance's own rule). */
  stanceFree: boolean;
}

function newCat(name: CatName, at: Point, perch: 'floor' | 'sill'): SimCat {
  return {
    name,
    at,
    perch,
    route: [],
    motion: 'resting',
    relaxed: false,
    reposition: false,
    stepWalk: false,
    jumpUntil: -1,
    landing: at,
    phases: [],
    escalation: new StepEscalation(),
    stage: 0,
    holdUntil: -1,
    arrived: false,
    log: [],
    reactUntil: -1,
    claimed: false,
    claims: 0,
    checkEnd: false,
    badEnds: 0,
    intent: undefined,
    walkTap: undefined,
    newest: -1,
    planned: undefined,
    blocked: -1,
    displaced: false,
    freeInTurn: 0,
  };
}

/** The index of the part a cat is at, counted from its step's first. */
function partOf(cat: SimCat): number {
  const total = cat.name === 'naval' ? NAVAL_STEP.length : MISIA_STEP.length;
  return total - cat.phases.length;
}

function logOf(cat: SimCat): PhaseLog {
  const index = partOf(cat);
  let log = cat.log[index];
  if (!log) {
    log = {
      walksStarted: 0,
      walksEnded: 0,
      actionsStarted: 0,
      actionsAtStance: true,
      stanceFree: true,
    };
    cat.log[index] = log;
  }
  return log;
}

/** A small deterministic PRNG (mulberry32). */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * Moves a walking cat one frame along its route; lands a jumping one when
 * its jump is over; ends a reaction when its time is up. Returns whether a
 * free-play walk (for a floor tap) ended this frame.
 */
function move(cat: SimCat, other: SimCat, now: number): boolean {
  if (cat.motion === 'reacting' && now >= cat.reactUntil) {
    cat.motion = 'resting';
    return false;
  }
  if (cat.motion === 'jumping') {
    if (now >= cat.jumpUntil) {
      cat.at = cat.landing;
      cat.perch = 'floor';
      cat.motion = 'resting';
    }
    return false;
  }
  if (cat.motion !== 'walking') {
    return false;
  }
  let left = (WALK_SPEED * FRAME) / 1_000;
  while (left > 0 && cat.route.length > 0) {
    const [next] = cat.route;
    if (!next) {
      break;
    }
    const d = Math.hypot(next.x - cat.at.x, next.y - cat.at.y);
    if (d <= left) {
      cat.at = next;
      cat.route.shift();
      left -= d;
    } else {
      cat.at = {
        x: cat.at.x + ((next.x - cat.at.x) / d) * left,
        y: cat.at.y + ((next.y - cat.at.y) / d) * left,
      };
      left = 0;
    }
  }
  if (cat.route.length > 0) {
    return false;
  }
  cat.motion = 'resting';
  cat.relaxed = false;
  if (
    cat.checkEnd &&
    other.perch === 'floor' &&
    other.motion !== 'walking' &&
    other.motion !== 'jumping' &&
    tooClose(cat.at, other.at)
  ) {
    cat.badEnds += 1;
  }
  cat.checkEnd = false;
  cat.arrived = cat.stepWalk;
  cat.stepWalk = false;
  if (cat.arrived) {
    logOf(cat).walksEnded += 1;
  }
  const free = cat.walkTap !== undefined;
  cat.walkTap = undefined;
  return free;
}

/** The other cat as a plan sees it: undefined while it is up on the windowsill. */
function asOther(cat: SimCat): OtherCat | undefined {
  return cat.perch === 'floor'
    ? { at: cat.at, area: AREA[cat.name], motion: cat.motion, onStep: cat.phases.length > 0 }
    : undefined;
}

/** On to the next part of a cat's step: its escalation starts afresh, timed from now. */
function nextPart(cat: SimCat, now: number): void {
  if (cat.escalation.reached > cat.stage) {
    cat.stage = cat.escalation.reached;
  }
  cat.phases.shift();
  cat.escalation = new StepEscalation(now);
  cat.holdUntil = -1;
}

/**
 * Whether the other cat leaves the cat at work standing free: not
 * `tooClose` to where it stands, and for a contact stance the stance's own
 * pose rule.
 */
function standsFree(cat: SimCat, phase: Phase, other: SimCat): boolean {
  return (
    other.perch !== 'floor' ||
    (!tooClose(other.at, cat.at) &&
      (phase.kind !== 'contact' || (phase.stance.clearOf?.(other.at) ?? true)))
  );
}

/**
 * One frame of a cat's step, as RoomScene plays it: jump down from the sill
 * first, walk to the stance (sendOnStep) with the escalation stage of this
 * part, start the action only at the stance (atStance) with the stance
 * free, hold it, then go straight on to the next part from the pose, until
 * the last part is over. Returns whether its step ended this frame.
 */
function stepFrame(cat: SimCat, other: SimCat, now: number): boolean {
  if (cat.phases.length === 0) {
    return false;
  }
  if (cat.motion === 'holding' && cat.holdUntil !== -1) {
    if (now < cat.holdUntil) {
      return false;
    }
    // The action is over: on to the next part, from the pose.
    nextPart(cat, now);
    if (cat.phases.length === 0) {
      cat.motion = 'resting';
      other.claimed = false;
      return true;
    }
  }
  const phase = cat.phases[0];
  if (!phase) {
    return false;
  }
  if (cat.motion === 'walking' && cat.stepWalk) {
    // Its own step's walk is never cut short: it is over when it arrives.
    return false;
  }
  if (cat.arrived) {
    cat.arrived = false;
    const reposition = cat.reposition;
    cat.reposition = false;
    // The one place an action starts: only at its stance, and only while
    // the stance is free.
    if (
      !reposition &&
      atStance(cat.at, phase.stance.at, phase.kind) &&
      standsFree(cat, phase, other)
    ) {
      const log = logOf(cat);
      log.actionsStarted += 1;
      log.actionsAtStance &&= atStance(cat.at, phase.stance.at, phase.kind);
      log.stanceFree &&= standsFree(cat, phase, other);
      cat.motion = 'holding';
      cat.holdUntil = now + phase.hold;
      return false;
    }
    cat.motion = 'resting';
  }
  const start = stepStart(cat.motion, {
    motion: other.motion,
    onStep: other.phases.length > 0,
    perch: other.perch,
  });
  if (start !== 'plan') {
    return false;
  }
  const stage = cat.escalation.stage(now);
  const plan =
    cat.perch === 'sill'
      ? planStep(SILL.floor, SILL.floor, AREA[cat.name], asOther(other), 'free', undefined, stage)
      : planStep(
          cat.at,
          phase.stance.at,
          AREA[cat.name],
          asOther(other),
          phase.kind,
          phase.stance.allowed,
          stage,
          phase.stance.clearOf,
        );
  if (claimsOther(stage, asOther(other))) {
    // Kept reacting by the child for too long: claimed, so its reaction ends.
    other.claims += other.claimed ? 0 : 1;
    other.claimed = true;
  }
  if (plan.kind === 'wait') {
    if (plan.blocked) {
      cat.escalation.blocked(now);
    }
    return false;
  }
  cat.escalation.used(plan);
  if (plan.kind === 'make-room') {
    other.route = [...plan.route];
    other.motion = 'walking';
    other.relaxed = plan.relaxed === true;
    other.checkEnd = true;
    other.displaced = true;
    return false;
  }
  if (plan.reposition !== true) {
    other.claimed = false;
  }
  if (cat.perch === 'sill') {
    if (plan.reposition !== true) {
      cat.motion = 'jumping';
      cat.landing = plan.at;
      cat.jumpUntil = now + JUMP;
    }
    return false;
  }
  const moves = plan.route.some((point) => point.x !== cat.at.x || point.y !== cat.at.y);
  cat.reposition = plan.reposition === true;
  if (moves) {
    cat.route = [...plan.route];
    cat.motion = 'walking';
    cat.stepWalk = true;
    cat.checkEnd = true;
    cat.relaxed = plan.relaxed === true;
    logOf(cat).walksStarted += 1;
  } else {
    // Already there.
    cat.motion = 'resting';
    cat.arrived = true;
  }
  return false;
}

/** Where a cat starts a run. */
interface Start {
  readonly at: Point;
  readonly perch: 'floor' | 'sill';
  /** A free walk it is on when the run starts (stopped by the turn, should it come). */
  readonly walkTo?: Point;
}

/** How a run is played besides the two cats' starts. */
interface RunOptions {
  /**
   * Once his own step is over, the child sends Naval there (a floor tap,
   * kept while a turn runs) and keeps him busy there (one long reaction, so
   * he cannot be asked to make room) for {@link BUSY_FOR} ms.
   */
  readonly busyAt?: Point | undefined;
  /** The child taps the other cat (the one not at work) every {@link TAP_EVERY} ms. */
  readonly tapping?: boolean;
  /**
   * The child gives a cat a new floor destination every 300–800 ms until the
   * scene is over (the cat and the spot drawn by `next`).
   */
  readonly floorTaps?: (() => number) | undefined;
  /**
   * During Naval's turn, the cat parked on the push stance is sent back onto
   * it (its tap is kept for after the turn).
   */
  readonly stanceTap?: boolean;
  /** The cat the child plays (its intent runs first after a turn). */
  readonly active?: CatName;
  /** A play time at which to note where the cats stand (`snapshot` in the result). */
  readonly snapshotAt?: number;
  /**
   * No tap near the dresser at all: the glasses beat starts each step by
   * itself after its hint sequences (`firstTap`, `secondTap` are ignored);
   * `shown` says whether the scene could show a hint asked for.
   */
  readonly noTap?: { readonly shown: (hint: GlassesHint) => boolean } | undefined;
}

/**
 * One run: the cats start as given; the taps near the dresser after
 * `firstTap` ms and `secondTap` ms after the basket is aside (see
 * {@link RunOptions} for the rest).
 */
function play(
  navalStart: Start,
  misiaStart: Start,
  firstTap: number,
  secondTap: number,
  options: RunOptions = {},
) {
  const {
    busyAt,
    tapping = false,
    floorTaps,
    stanceTap = false,
    active = 'naval',
    noTap,
    snapshotAt,
  } = options;
  let snapshot: { misia: Point; misiaPlanned: Point | undefined; turn: boolean } | undefined;
  const naval = newCat('naval', navalStart.at, navalStart.perch);
  const misia = newCat('misia', misiaStart.at, misiaStart.perch);
  const cats = { naval, misia };
  const otherOf = (cat: SimCat): SimCat => (cat === naval ? misia : naval);
  let seq = 0;
  /** Free walks started between the hand-over and the put-on (must stay 0). */
  let walksBeforeGlassesOn = 0;

  /** Free play carries out a floor tap for `cat` now (both cats at rest, no turn). */
  const execute = (cat: SimCat, tap: FloorTap): void => {
    const other = otherOf(cat);
    const target = walkTarget(
      tap.target,
      cat.at,
      other.perch === 'floor' ? other.at : undefined,
      AREA[cat.name],
    );
    const route = target
      ? walkRoute(cat.at, target, other.perch === 'floor' ? [other.at] : [], AREA[cat.name]).points
      : [];
    const end = route[route.length - 1];
    if (!end) {
      // Nowhere to go: nothing happens.
      cat.blocked = tap.seq;
      return;
    }
    if (turn) {
      cat.freeInTurn += 1;
    }
    if (delivered && !glassesOn) {
      // A free walk between the hand-over and the put-on: the fetch's show
      // is part of its turn, so none may start.
      walksBeforeGlassesOn += 1;
    }
    cat.route = [...route];
    cat.motion = 'walking';
    cat.walkTap = tap;
    cat.checkEnd = true;
    cat.planned = { seq: tap.seq, at: end };
    cat.displaced = false;
  };
  /** A cat's intent gets its turn (TapQueue's turn): nothing during the story's turn. */
  const release = (cat: SimCat): void => {
    const tap = cat.intent;
    const other = otherOf(cat);
    if (!tap || turn || cat.perch !== 'floor' || cat.motion !== 'resting') {
      return;
    }
    if (other.motion === 'walking' || other.motion === 'jumping') {
      return;
    }
    cat.intent = undefined;
    execute(cat, tap);
  };
  /** A floor tap of the child for `cat`. */
  const floorTap = (cat: SimCat, target: Point): void => {
    seq += 1;
    const tap = { seq, target };
    cat.newest = seq;
    const other = otherOf(cat);
    if (
      turn ||
      cat.perch !== 'floor' ||
      cat.motion === 'jumping' ||
      other.motion === 'walking' ||
      other.motion === 'jumping'
    ) {
      // Kept (answered with its voice): newest wins.
      cat.intent = tap;
      return;
    }
    cat.intent = undefined;
    execute(cat, tap);
  };

  // The story's turn and the steps asked for during it.
  let turn:
    | {
        readonly cat: SimCat;
        readonly at: number;
        readonly asked: number;
        /** What the turn still waits for (STEP_TURN), as in the scene. */
        readonly left: Set<TurnPart>;
      }
    | undefined;
  const pending: { readonly cat: SimCat; readonly asked: number }[] = [];
  let longestTurn = 0;
  let longestAsked = 0;
  const beginTurn = (cat: SimCat, asked: number, now: number): void => {
    turn = {
      cat,
      at: now,
      asked,
      left: new Set(STEP_TURN[cat === naval ? 'push-basket' : 'fetch-glasses']),
    };
    for (const each of [naval, misia]) {
      if (each.motion === 'walking') {
        // Stops where it is; a tap's walk becomes its intent again (newest wins).
        if (each.walkTap && (each.intent === undefined || each.intent.seq < each.walkTap.seq)) {
          each.intent = each.walkTap;
        }
        each.walkTap = undefined;
        each.route = [];
        each.checkEnd = false;
        each.motion = 'reacting';
        each.reactUntil = now + SETTLE;
      }
    }
    cat.phases = cat === naval ? [...NAVAL_STEP] : [...MISIA_STEP];
    cat.escalation = new StepEscalation(now);
    // Its own step moves it from where its last tap sent it.
    cat.displaced = true;
  };
  const requestStep = (cat: SimCat, now: number): void => {
    if (turn) {
      pending.push({ cat, asked: now });
    } else {
      beginTurn(cat, now, now);
    }
  };
  /** A part of the turn is over; the turn ends once nothing of it is left (turnPartOver). */
  const partOver = (part: TurnPart, now: number): void => {
    turn?.left.delete(part);
    if (!turn || turn.left.size > 0) {
      return;
    }
    longestTurn = Math.max(longestTurn, now - turn.at);
    longestAsked = Math.max(longestAsked, now - turn.asked);
    turn = undefined;
    const next = pending.shift();
    if (next) {
      beginTurn(next.cat, next.asked, now);
      return;
    }
    const first = cats[active];
    release(first);
    release(otherOf(first));
  };

  // Free walks under way when the run starts: at most one, round the other at rest.
  for (const [cat, start, other] of [
    [naval, navalStart, misia],
    [misia, misiaStart, naval],
  ] as const) {
    if (start.walkTo && start.perch === 'floor' && other.motion !== 'walking') {
      const obstacles = other.perch === 'floor' ? [other.at] : [];
      cat.route = [...walkRoute(cat.at, start.walkTo, obstacles, AREA[cat.name]).points];
      cat.motion = cat.route.length > 0 ? 'walking' : 'resting';
    }
  }

  const beat = noTap ? new GlassesBeat() : undefined;
  beat?.enter(0);
  let pushAt = noTap ? Infinity : firstTap;
  let fetchDelay = noTap ? Infinity : secondTap;
  let uncovered = Infinity;
  let delivered = false;
  let cleared = false;
  let deliveredAt = Infinity;
  let clearedAt: number | undefined;
  /** Mrs Helenka has put the glasses on (the beat's effect, or its timing with no beat). */
  let glassesOn = false;
  let sceneOver = false;
  let nextFloorTap = floorTaps ? 300 + floorTaps() * 500 : Infinity;
  let stanceTapDone = !stanceTap;
  const parkedOnStance = (() => {
    const push = NAVAL_STEP[0]?.stance.at;
    return push && clearance(misia.at, push) < 0.01 ? misia : undefined;
  })();
  const apply = (effects: readonly StoryEffect[], now: number): void => {
    for (const effect of effects) {
      if (effect.kind === 'glasses-hint' && beat && noTap) {
        const answer = noTap.shown(effect.hint)
          ? beat.report({ kind: 'hint-shown', hint: effect.hint, attempt: effect.attempt }, now)
          : effect.final === true
            ? beat.report({ kind: 'hint-given-up', attempt: effect.attempt }, now)
            : [];
        apply(answer, now);
      } else if (effect.kind === 'push-basket') {
        pushAt = now;
      } else if (effect.kind === 'fetch-glasses') {
        fetchDelay = now - uncovered;
      } else if (effect.kind === 'helenka-glasses-on') {
        glassesOn = true;
        partOver('glasses-on', now);
      }
    }
  };

  let strict = Infinity;
  let relaxed = Infinity;
  let relaxedSeen = false;
  let busy: 'no' | 'going' | 'there' | 'done' = busyAt ? 'no' : 'done';
  let busyUntil = Infinity;
  const limit = noTap ? NO_TAP_BOUND * 2 : firstTap + SCENE_BOUND * 2;
  const result = (done: boolean, took: number) => ({
    done,
    took,
    strict,
    relaxed,
    relaxedSeen,
    naval,
    misia,
    longestTurn,
    longestAsked,
    walksBeforeGlassesOn,
    snapshot,
    stage: Math.max(naval.stage, misia.stage),
  });
  for (let now = 0; now < limit; now += FRAME) {
    if (beat) {
      apply(beat.update(now), now);
    }
    if (tapping && !sceneOver && now % TAP_EVERY < FRAME) {
      // The child taps the cat not at work (before any step: Misia; between
      // the steps: Naval). A claimed cat or one walking only shows its happy
      // face (voice only); otherwise it reacts afresh.
      const target =
        misia.phases.length > 0 || (naval.phases.length === 0 && uncovered !== Infinity)
          ? naval
          : misia;
      if (
        target.perch === 'floor' &&
        target.phases.length === 0 &&
        !target.claimed &&
        (target.motion === 'resting' || target.motion === 'reacting')
      ) {
        target.motion = 'reacting';
        target.reactUntil = Math.max(target.reactUntil, now + REACTION);
      }
    }
    if (floorTaps && !sceneOver && now >= nextFloorTap) {
      // A new floor destination for either cat.
      const cat = floorTaps() < 0.5 ? naval : misia;
      floorTap(cat, anywhere(floorTaps, cat.name));
      nextFloorTap = now + 300 + floorTaps() * 500;
    }
    if (!stanceTapDone && turn?.cat === naval && parkedOnStance && now >= turn.at + 200) {
      // Misia, parked on the push stance, is sent back onto it.
      stanceTapDone = true;
      floorTap(misia, parkedOnStance === misia ? (NAVAL_STEP[0]?.stance.at ?? misia.at) : misia.at);
    }
    if (busy === 'no' && busyAt && uncovered !== Infinity && naval.phases.length === 0) {
      // Once his step is over the child sends Naval there (a floor tap, kept
      // while a turn runs) and then keeps him busy there.
      floorTap(naval, busyAt);
      busy = 'going';
    } else if (
      busy === 'going' &&
      naval.motion !== 'walking' &&
      (naval.intent === undefined || naval.perch !== 'floor')
    ) {
      naval.motion = 'reacting';
      busyUntil = now + BUSY_FOR;
      naval.reactUntil = Math.max(naval.reactUntil, busyUntil);
      busy = 'there';
    } else if (busy === 'there' && now >= busyUntil) {
      busy = 'done';
    }
    if (now === pushAt) {
      requestStep(naval, now);
    }
    // The basket is aside once Naval's push is over.
    if (uncovered === Infinity && naval.phases.length === 1) {
      uncovered = now;
      if (beat) {
        apply(beat.report({ kind: 'basket-pushed' }, now), now);
      }
    }
    if (now === uncovered + fetchDelay) {
      requestStep(misia, now);
    }
    // Delivered once the hand-over is over; clear once she has stepped clear.
    if (!delivered && misia.phases.length === 1) {
      delivered = true;
      deliveredAt = now;
      if (beat) {
        apply(beat.report({ kind: 'glasses-delivered' }, now), now);
      }
    }
    if (delivered && !cleared && misia.phases.length === 0) {
      cleared = true;
      clearedAt = now;
      if (beat) {
        apply(beat.report({ kind: 'glasses-clear' }, now), now);
      }
    }
    if (!beat && delivered && !glassesOn && now >= glassesOnAt(deliveredAt, clearedAt)) {
      // With no beat in the run: she puts them on on the beat's timing.
      glassesOn = true;
      partOver('glasses-on', now);
    }
    for (const cat of [naval, misia]) {
      if (move(cat, otherOf(cat), now)) {
        // A free walk ended: the other cat's intent gets its turn.
        release(otherOf(cat));
      }
    }
    for (const cat of [naval, misia]) {
      if (stepFrame(cat, otherOf(cat), now)) {
        sceneOver ||= cat === misia;
        partOver(cat.name, now);
      }
    }
    // At rest outside a turn, whatever is pending gets its turn.
    if (!turn) {
      release(cats[active]);
      release(otherOf(cats[active]));
    }
    if (now === snapshotAt) {
      snapshot = { misia: misia.at, misiaPlanned: misia.planned?.at, turn: turn !== undefined };
    }
    relaxedSeen ||= naval.relaxed || misia.relaxed;
    if (naval.perch === 'floor' && misia.perch === 'floor') {
      const c = clearance(naval.at, misia.at);
      if (relaxedSeen) {
        relaxed = Math.min(relaxed, c);
      } else {
        strict = Math.min(strict, c);
      }
    }
    const still = (cat: SimCat) => cat.motion === 'resting' || cat.motion === 'reacting';
    if (
      sceneOver &&
      !turn &&
      busy === 'done' &&
      still(naval) &&
      still(misia) &&
      (naval.intent === undefined || naval.perch !== 'floor') &&
      (misia.intent === undefined || misia.perch !== 'floor') &&
      (!beat || beat.done(now))
    ) {
      // From the first tap near the dresser; with none, from the start.
      return result(true, noTap ? now : now - firstTap);
    }
  }
  return result(false, Infinity);
}

/** A random point of a cat's walk area. */
function anywhere(next: () => number, cat: CatName): Point {
  const area = AREA[cat];
  return { x: area.x + next() * area.width, y: area.y + next() * area.height };
}

/**
 * Where the companion likes to sit about: the corners (of both cats' walk
 * areas, as far as they lie in its own), by the basket in both its places,
 * the stances.
 */
function parkingSpots(cat: CatName): Point[] {
  const area = AREA[cat];
  const right = area.x + area.width;
  const clamp = (at: Point): Point => ({
    x: Math.min(Math.max(at.x, area.x), right),
    y: Math.min(Math.max(at.y, area.y), area.y + area.height),
  });
  const basketFront = (rect: { x: number; width: number }) =>
    clamp({ x: rect.x + rect.width / 2, y: area.y });
  return [
    ...[AREA.naval, AREA.misia].flatMap((a) =>
      [
        { x: a.x, y: a.y },
        { x: a.x + a.width, y: a.y },
        { x: a.x, y: a.y + a.height },
        { x: a.x + a.width, y: a.y + a.height },
      ].map(clamp),
    ),
    basketFront(propRect(ROOM_LAYOUT, 'basket')),
    basketFront(asideRect(ROOM_LAYOUT, 'basket')),
    ...[...NAVAL_STEP, ...MISIA_STEP].map((phase) => phase.stance.at),
  ];
}

/** A random start for a cat: anywhere, parked somewhere it likes, on the sill, or mid-walk. */
function startFor(next: () => number, cat: CatName): Start {
  const roll = next();
  if (roll < 0.1) {
    return { at: SILL.seat, perch: 'sill' };
  }
  if (roll < 0.35) {
    const spots = parkingSpots(cat);
    return { at: spots[Math.floor(next() * spots.length)] ?? anywhere(next, cat), perch: 'floor' };
  }
  if (roll < 0.55) {
    return { at: anywhere(next, cat), perch: 'floor', walkTo: anywhere(next, cat) };
  }
  if (roll < 0.65) {
    return { at: startPosition(cat, RIGS[cat]), perch: 'floor' };
  }
  return { at: anywhere(next, cat), perch: 'floor' };
}

/**
 * A spot near the edge of free play's clearance round `other` (the ellipse
 * walks keep): where a walk that passed it closely stops when a turn cuts it
 * short. Such a spot may lie inside the end-point spacing rule (`tooClose`,
 * a rectangle), which no ordinary walk may end in: the case that once
 * deadlocked the planner. Undefined when it falls off the walk area.
 */
function brushing(next: () => number, cat: CatName, other: Point): Point | undefined {
  const angle = next() * 2 * Math.PI;
  const r = 1 + next() * 0.4;
  const at = {
    x: other.x + Math.cos(angle) * MIN_CAT_GAP * r,
    y: other.y + Math.sin(angle) * SAME_ROW * r,
  };
  return insideRect(AREA[cat], at) && clearance(at, other) >= 1 ? at : undefined;
}

/** A random spot of a cat's walk area within 300 art units of one of the stances. */
function nearAStance(next: () => number, cat: CatName): Point {
  const stances = [...NAVAL_STEP, ...MISIA_STEP].map((phase) => phase.stance.at);
  const stance = stances[Math.floor(next() * stances.length)] ?? anywhere(next, cat);
  const area = AREA[cat];
  return {
    x: Math.min(Math.max(stance.x + (next() - 0.5) * 600, area.x), area.x + area.width),
    y: area.y + next() * area.height,
  };
}

/**
 * A start where the first ordinary plan is blocked (as in the reported
 * deadlock), drawn from that set: the cat at work right on the edge of the
 * other's clearance, the other at rest where its step's first stance is
 * planned against it (Naval: Misia parked or near a stance; Misia: Naval
 * where his step ends). Undefined when no such start was found in a few hundred tries.
 */
function blockedStart(
  next: () => number,
  cat: CatName,
): { naval: Start; misia: Start } | undefined {
  const otherName: CatName = cat === 'naval' ? 'misia' : 'naval';
  const [first] = cat === 'naval' ? NAVAL_STEP : MISIA_STEP;
  const otherEnd = NAVAL_STEP[NAVAL_STEP.length - 1]?.stance.at;
  if (!first || !otherEnd) {
    return undefined;
  }
  for (let attempt = 0; attempt < 400; attempt++) {
    const parked = parkingSpots(otherName);
    const otherAt =
      cat === 'misia'
        ? otherEnd
        : next() < 0.5
          ? (parked[Math.floor(next() * parked.length)] ?? otherEnd)
          : nearAStance(next, otherName);
    const at = brushing(next, cat, otherAt);
    if (!at || clearance(at, otherAt) < 1 || !insideRect(AREA[cat], at)) {
      continue;
    }
    const rest: OtherCat = { at: otherAt, area: AREA[otherName], motion: 'resting', onStep: false };
    const plan = planStep(at, first.stance.at, AREA[cat], rest, first.kind, first.stance.allowed);
    if (plan.kind === 'wait' && plan.blocked) {
      const mine: Start = { at, perch: 'floor' };
      const theirs: Start = { at: otherAt, perch: 'floor' };
      return cat === 'naval' ? { naval: mine, misia: theirs } : { naval: theirs, misia: mine };
    }
  }
  return undefined;
}

/** The reported deadlock: Misia by the right wall, Naval stopped close by on his way. */
const REPORTED = {
  naval: { at: { x: 1316, y: 783 }, perch: 'floor' },
  misia: { at: { x: 1475, y: 728 }, perch: 'floor' },
} as const;

/**
 * Each cat stands where its newest floor tap sent it, unless that tap had
 * nowhere to go or a later turn made it make room after that walk.
 */
function atNewest(cat: SimCat): boolean {
  if (cat.newest < 0 || cat.blocked === cat.newest || cat.perch !== 'floor') {
    return true;
  }
  if (cat.planned?.seq === cat.newest && cat.displaced) {
    return true;
  }
  return (
    cat.planned?.seq === cat.newest &&
    Math.hypot(cat.at.x - cat.planned.at.x, cat.at.y - cat.planned.at.y) < 1e-6
  );
}

describe('scene 2 played through the planner under the story turn', () => {
  it('plays the reported deadlock through: Naval stopped at (1316, 783), Misia at (1475, 728)', () => {
    const result = play(REPORTED.naval, REPORTED.misia, 0, 0);
    expect(result.done).toBe(true);
    expect(result.took).toBeLessThanOrEqual(SCENE_BOUND);
    // It needed stage 1 (a): Naval first moved off his stopping place.
    expect(result.naval.stage).toBe(1);
    expect(result.strict).toBeGreaterThanOrEqual(1 - 1e-6);
  });

  it('plays the review case through: Misia at (1410, 760) tapped every 300 ms for the whole scene', () => {
    const result = play(
      { at: startPosition('naval', RIGS.naval), perch: 'floor' },
      { at: { x: 1410, y: 760 }, perch: 'floor' },
      0,
      0,
      { tapping: true },
    );
    expect(result.done).toBe(true);
    expect(result.took).toBeLessThanOrEqual(SCENE_BOUND);
    const [push] = result.naval.log;
    // The push started only with the stance free, after Misia was claimed
    // and had made room; no walk ended too close.
    expect(push).toMatchObject({ actionsStarted: 1, stanceFree: true });
    expect(result.misia.claims).toBeGreaterThan(0);
    expect(result.naval.badEnds + result.misia.badEnds).toBe(0);
    expect(tooClose(result.naval.at, result.misia.at)).toBe(false);
  });

  it('round 12, case 1: Misia given a new floor destination again and again does not hold the push', () => {
    // Misia walks, the dresser is tapped, and the child goes on sending her
    // somewhere new: the turn stops her and keeps only her newest tap.
    const next = random(12);
    const result = play(
      { at: startPosition('naval', RIGS.naval), perch: 'floor' },
      { at: { x: 1300, y: 860 }, perch: 'floor', walkTo: { x: 700, y: 760 } },
      // On the frame grid, while Misia walks.
      208,
      0,
      { floorTaps: next, active: 'misia' },
    );
    expect(result.done).toBe(true);
    expect(result.longestTurn).toBeLessThanOrEqual(TURN_BOUND);
    expect(result.naval.freeInTurn + result.misia.freeInTurn).toBe(0);
    expect(atNewest(result.naval) && atNewest(result.misia)).toBe(true);
  });

  it('round 12, case 2: a tap sending Misia back onto the stance waits for the turn, then she goes there', () => {
    const push = NAVAL_STEP[0]?.stance.at ?? { x: 0, y: 0 };
    // The second tap near the dresser comes late, so between the two turns
    // free play has its say.
    const result = play(
      { at: startPosition('naval', RIGS.naval), perch: 'floor' },
      { at: push, perch: 'floor' },
      0,
      20_000,
      { stanceTap: true, snapshotAt: 19_008 },
    );
    expect(result.done).toBe(true);
    // Naval pushed from the stance with it free: Misia made room first.
    expect(result.naval.log[0]).toMatchObject({ actionsStarted: 1, stanceFree: true });
    expect(result.misia.freeInTurn).toBe(0);
    // Between the turns she stands where her kept tap sent her: back on the stance.
    const snap = result.snapshot;
    expect(snap?.turn).toBe(false);
    expect(snap?.misiaPlanned).toBeDefined();
    expect(Math.hypot((snap?.misia.x ?? 0) - push.x, (snap?.misia.y ?? 0) - push.y)).toBeLessThan(
      1e-6,
    );
  });

  it('plays the whole scene with no tap near the dresser: each step starts by itself', () => {
    for (const shown of [() => true, () => false]) {
      const result = play(
        { at: startPosition('naval', RIGS.naval), perch: 'floor' },
        { at: startPosition('misia', RIGS.misia), perch: 'floor' },
        0,
        0,
        { noTap: { shown } },
      );
      expect(result.done).toBe(true);
      expect(result.took).toBeLessThanOrEqual(NO_TAP_BOUND);
      expect(result.naval.log[0]).toMatchObject({ actionsStarted: 1 });
      expect(result.misia.log[2]).toMatchObject({ actionsStarted: 1 });
    }
  });

  it('always ends each turn and the scene within the bounds, keeps the clearance and the taps', () => {
    const next = random(20_261_130);
    const runs = 5_000;
    const stages = [0, 0, 0, 0];
    const counts = { tapping: 0, floorTaps: 0, stanceTap: 0, noTap: 0, claimed: 0, hard: 0 };
    let longest = 0;
    let longestNoTap = 0;
    let longestTurn = 0;
    let longestAsked = 0;
    for (let run = 0; run < runs; run++) {
      let navalStart: Start;
      let misiaStart: Start;
      do {
        navalStart = startFor(next, 'naval');
        misiaStart = startFor(next, 'misia');
        // A fifth of runs: one cat right on the edge of the other's clearance.
        // Half of those with the other cat near one of the stances, where
        // the steps crowd in.
        if (next() < 0.2 && navalStart.perch === 'floor' && misiaStart.perch === 'floor') {
          const nearStance = next() < 0.5;
          if (next() < 0.5) {
            if (nearStance) {
              misiaStart = { at: nearAStance(next, 'misia'), perch: 'floor' };
            }
            const at = brushing(next, 'naval', misiaStart.at);
            navalStart = at ? { at, perch: 'floor' } : navalStart;
          } else {
            if (nearStance) {
              navalStart = { at: nearAStance(next, 'naval'), perch: 'floor' };
            }
            const at = brushing(next, 'misia', navalStart.at);
            misiaStart = at ? { at, perch: 'floor' } : misiaStart;
          }
        }
        // A tenth of runs: a start where the first ordinary plan is blocked.
        const roll = next();
        const blocked =
          roll < 0.05
            ? blockedStart(next, 'naval')
            : roll < 0.1
              ? blockedStart(next, 'misia')
              : undefined;
        if (blocked) {
          counts.hard += 1;
          navalStart = blocked.naval;
          misiaStart = blocked.misia;
        }
      } while (
        (navalStart.perch === 'sill' && misiaStart.perch === 'sill') ||
        (navalStart.perch === 'floor' &&
          misiaStart.perch === 'floor' &&
          clearance(navalStart.at, misiaStart.at) < 1)
      );
      // Tap moments on the frame grid; the second often right after the
      // glasses are uncovered, while Naval still steps away (it then waits
      // for his turn to end).
      const firstTap = Math.floor((next() * 2_000) / FRAME) * FRAME;
      const secondTap = Math.floor((next() < 0.5 ? next() * 600 : next() * 6_000) / FRAME) * FRAME;
      // A sixth of runs: once his step is over, Naval is sent (free play)
      // right next to where Misia steps clear and kept busy there.
      const awaySpot = MISIA_STEP[2]?.stance.at;
      const busyAt =
        awaySpot && next() < 0.16
          ? {
              x: Math.min(
                Math.max(awaySpot.x + (next() - 0.5) * 300, AREA.naval.x),
                AREA.naval.x + AREA.naval.width,
              ),
              y: Math.min(
                Math.max(awaySpot.y + (next() - 0.5) * 120, AREA.naval.y),
                AREA.naval.y + AREA.naval.height,
              ),
            }
          : undefined;
      // A sixth: the child taps the other cat every 300 ms throughout. A
      // fifth: new floor destinations for either cat every 300–800 ms. A
      // tenth: Misia parked on the push stance is sent back onto it during
      // Naval's turn. One in twenty: no tap near the dresser at all.
      const tapping = next() < 1 / 6;
      const floorTaps = next() < 0.2 ? random(run + 1) : undefined;
      const stanceTap = next() < 0.1;
      if (stanceTap) {
        misiaStart = { at: NAVAL_STEP[0]?.stance.at ?? misiaStart.at, perch: 'floor' };
        if (navalStart.perch === 'floor' && clearance(navalStart.at, misiaStart.at) < 1) {
          navalStart = { at: startPosition('naval', RIGS.naval), perch: 'floor' };
        }
      }
      const noTapRoll = next();
      const noTap =
        noTapRoll < 0.05 ? { shown: noTapRoll < 0.025 ? () => true : () => false } : undefined;
      const active: CatName = next() < 0.5 ? 'naval' : 'misia';
      counts.tapping += tapping ? 1 : 0;
      counts.floorTaps += floorTaps ? 1 : 0;
      counts.stanceTap += stanceTap ? 1 : 0;
      counts.noTap += noTap ? 1 : 0;
      const result = play(navalStart, misiaStart, firstTap, secondTap, {
        busyAt,
        tapping,
        floorTaps,
        stanceTap,
        active,
        noTap,
      });
      const context = JSON.stringify({
        run,
        navalStart,
        misiaStart,
        firstTap,
        secondTap,
        busyAt,
        tapping,
        floorTaps: floorTaps !== undefined,
        stanceTap,
        active,
        noTap: noTap && noTapRoll < 0.025 ? 'shown' : noTap ? 'never shown' : false,
      });
      stages[result.stage] = (stages[result.stage] ?? 0) + 1;
      counts.claimed += result.naval.claims + result.misia.claims > 0 ? 1 : 0;
      longestTurn = Math.max(longestTurn, result.longestTurn);
      longestAsked = Math.max(longestAsked, result.longestAsked);
      if (noTap) {
        longestNoTap = Math.max(longestNoTap, result.took);
      } else {
        longest = Math.max(longest, result.took);
      }
      // Every turn and the whole scene are over within their bounds.
      const bound = noTap ? NO_TAP_BOUND : SCENE_BOUND;
      expect({
        context,
        done: result.done,
        inTime: result.took <= bound,
        turnInTime: result.longestTurn <= TURN_BOUND,
      }).toEqual({ context, done: true, inTime: true, turnInTime: true });
      // Every part ran, each action at its stance with the stance free.
      const [push, away] = result.naval.log;
      const [reach, carry, clear] = result.misia.log;
      const done = { actionsStarted: 1, actionsAtStance: true, stanceFree: true };
      expect({ context, push, away, reach, carry, clear }).toMatchObject({
        push: done,
        away: done,
        reach: done,
        carry: done,
        clear: done,
      });
      // Clearance: free play's until a stage-3 walk, the relaxed one after
      // (relaxed only while passing); every walk ends under the full
      // end-point rule, and so do the cats; no free-play movement in a turn;
      // each cat ends where its newest floor tap sent it.
      expect({
        context,
        strict: result.strict >= 1 - 1e-6,
        relaxed: result.relaxed >= RELAXED_CLEARANCE - 1e-6,
        badEnds: result.naval.badEnds + result.misia.badEnds,
        endApart: !tooClose(result.naval.at, result.misia.at),
        freeInTurn: result.naval.freeInTurn + result.misia.freeInTurn,
        walksBeforeGlassesOn: result.walksBeforeGlassesOn,
        atNewest: atNewest(result.naval) && atNewest(result.misia),
      }).toEqual({
        context,
        strict: true,
        relaxed: true,
        badEnds: 0,
        endApart: true,
        freeInTurn: 0,
        walksBeforeGlassesOn: 0,
        atNewest: true,
      });
      // Misia ends her step where her stepping clear may end: clear of the
      // glasses in the hand, not before the basket, on the floor band (unless
      // a floor tap sent her elsewhere afterwards).
      const tappedAway = result.misia.newest >= 0;
      expect({
        context,
        clearOfGlasses:
          tappedAway || !overlaps(catBodyBox(result.misia.at, 'misia', RIGS.misia), HELD),
        allowed: tappedAway || AWAY_ALLOWED(result.misia.at),
      }).toEqual({ context, clearOfGlasses: true, allowed: true });
    }
    // The report: how many runs needed each escalation stage at most.
    console.warn(
      `step-sim: ${runs} runs (${counts.tapping} with the other cat tapped every ${TAP_EVERY} ms, ${counts.floorTaps} with new floor destinations every 300-800 ms, ${counts.stanceTap} with a tap back onto the stance, ${counts.noTap} with no tap near the dresser); ${counts.hard} started where the first ordinary plan is blocked; ${counts.claimed} claimed a cat kept reacting; highest escalation stage per run: 0: ${stages[0]}, 1 (a): ${stages[1]}, 2 (b): ${stages[2]}, 3 (c): ${stages[3]}; longest turn ${longestTurn} ms (bound ${TURN_BOUND} ms), longest from a step's request to its end ${longestAsked} ms; longest scene ${longest} ms from the first tap (bound ${SCENE_BOUND} ms); longest with no tap ${longestNoTap} ms (bound ${NO_TAP_BOUND} ms)`,
    );
  }, 900_000);
});
