/**
 * How a cat walks to a step of the story (scene 2) without coming too close
 * to the other cat: the same clearance rules as free play (`walkRoute`,
 * `tooClose` in play.ts). Pure; the scene carries the plan out.
 */
import type { Rect } from './layout';
import {
  clearance,
  MIN_CAT_GAP,
  SAME_ROW,
  tooClose,
  walkRoute,
  type Perch,
  type Point,
} from './play';

/**
 * What to do to get a cat to a step's stance:
 * - `walk`: walk this route (it ends at `at`: the stance, or a free spot
 *   right beside it when the stance itself cannot be had);
 * - `make-room`: the other cat first walks `route` to a free spot, then the
 *   plan is made again;
 * - `wait`: nothing fits now (the other cat stands where it cannot be asked
 *   to move); ask again a little later.
 */
export type StepPlan =
  | {
      readonly kind: 'walk';
      readonly route: readonly Point[];
      readonly at: Point;
      /**
       * Escalation (a): it walks only to a better place to start from, not
       * to the stance; the step is planned again once it is there.
       */
      readonly reposition?: true;
      /** Escalation (c): the walk keeps only {@link RELAXED_CLEARANCE}. */
      readonly relaxed?: true;
      /** The escalation stage this plan needed; absent for an ordinary plan. */
      readonly stage?: Escalation;
    }
  | {
      readonly kind: 'make-room';
      readonly route: readonly Point[];
      readonly to: Point;
      /** Escalation (c): the other cat's walk keeps only {@link RELAXED_CLEARANCE}. */
      readonly relaxed?: true;
      /** The escalation stage this plan needed; absent for an ordinary plan. */
      readonly stage?: Escalation;
    }
  | {
      readonly kind: 'wait';
      /**
       * Nothing fits even though the other cat stands still (as opposed to
       * waiting for it to stop moving): the scene escalates (StepEscalation).
       */
      readonly blocked: boolean;
    };

/**
 * How hard the planner tries when a step cannot be planned the ordinary way
 * (no way to the stance, and the other cat cannot make room right by it).
 * Each stage adds to the ones before it:
 * - 0: the ordinary plan (planStep);
 * - 1 (a): the cat at work first moves off its stopping place to a free spot
 *   from which the stance is reachable, or from which the other cat gets a
 *   way to make room;
 * - 2 (b): the other cat (at rest, not on a step) is sent to any free spot
 *   that opens the way, however far;
 * - 3 (c): last resort: the walks keep only {@link RELAXED_CLEARANCE}
 *   instead of free play's clearance, so the cats may brush past each other
 *   but never end overlapping.
 * The scene moves up one stage per retry that found nothing, and to stage 3
 * after {@link RELAX_AFTER} ms of play time without progress
 * ({@link StepEscalation}).
 */
export type Escalation = 0 | 1 | 2 | 3;

/**
 * The clearance (in units of free play's, see `clearance` in play.ts) walks
 * keep in escalation stage 3: the cats may come this close in passing, and
 * never end nearer.
 */
export const RELAXED_CLEARANCE = 0.6;

/** Play time without progress after which a step escalates to stage 3, in ms. */
export const RELAX_AFTER = 3_000;

/**
 * The escalation of one part of a step: no failure yet is stage 0; each
 * retry that found nothing (a `wait` plan with `blocked`) moves one stage up,
 * to 2 at most, and {@link RELAX_AFTER} ms after the first such retry it is
 * stage 3. It starts afresh with every part of a step.
 */
export class StepEscalation {
  private since: number | undefined;
  private failures = 0;
  /** The highest stage a plan actually needed, for tests and the simulation's counts. */
  reached: Escalation = 0;

  /**
   * `startedAt`: when this part of the step was asked for (for its first
   * part, the story's turn's start); the time to the last resort counts from
   * then, waiting for a landing or a settling cat included. Without it, from
   * the first blocked retry.
   */
  constructor(private readonly startedAt?: number) {}

  /** The stage to plan with now. */
  stage(now: number): Escalation {
    if (this.since === undefined) {
      return 0;
    }
    const from = this.startedAt ?? this.since;
    return now - from >= RELAX_AFTER ? 3 : this.failures >= 2 ? 2 : 1;
  }

  /** Notes the stage the plan about to be followed needed. */
  used(plan: StepPlan): void {
    if (plan.kind !== 'wait' && plan.stage !== undefined && plan.stage > this.reached) {
      this.reached = plan.stage;
    }
  }

  /** A retry found nothing although the other cat stood still. */
  blocked(now: number): void {
    this.since ??= now;
    this.failures += 1;
  }
}

/**
 * Whether the other cat is claimed for the step (see RoomScene): a step
 * blocked for {@link RELAX_AFTER} (escalation stage 3) by the other cat kept
 * reacting (a child tapping it again and again) asks it to make room as soon
 * as its current reaction ends, before a new reaction may start; meanwhile
 * its taps are answered as a cat at work's are (its voice only). So
 * continuous tapping cannot hold the story forever either.
 */
export function claimsOther(stage: Escalation, other: OtherCat | undefined): boolean {
  return stage >= 3 && other !== undefined && other.motion === 'reacting' && !other.onStep;
}

/**
 * How a cat moves right now, whatever it does it for: `resting` (idle
 * twitches included), `holding` a pose of a step of the story, `reacting`
 * (a hop, a head bump, settling), `walking`, `jumping`.
 */
export type Motion = 'resting' | 'holding' | 'reacting' | 'walking' | 'jumping';

/** Every {@link Motion}, for exhaustive tests. */
export const MOTIONS: readonly Motion[] = ['resting', 'holding', 'reacting', 'walking', 'jumping'];

/**
 * A cat as a step of the story sees it: how it moves and, independently,
 * whether it is busy with a step of its own. Ownership never hides motion.
 */
export interface CatStatus {
  readonly motion: Motion;
  readonly onStep: boolean;
  /**
   * Where it is: on the floor, on the windowsill (from the moment it
   * jumps up) or in the cardboard box (scenes 3 and 4). Perch decides only
   * whether it is an obstacle on the floor for planning, never whether it
   * moves: a cat jumping onto the sill is still moving.
   */
  readonly perch: Perch;
}

/** Whether a cat stands still (it may still be busy with a pose or a reaction). */
export function standsStill(motion: Motion): boolean {
  return motion !== 'walking' && motion !== 'jumping';
}

/** Whether a cat may be asked to walk out of the way: at rest, and not on a step of its own. */
export function canMakeRoom(status: Pick<CatStatus, 'motion' | 'onStep'>): boolean {
  return status.motion === 'resting' && !status.onStep;
}

/** The other cat on the floor, as a step's plan sees it. */
export interface OtherCat extends Omit<CatStatus, 'perch'> {
  readonly at: Point;
  readonly area: Rect;
}

/**
 * How a step begins (the scene asks again after `wait`, on game time). The
 * story's turn (RoomScene) has stopped both cats' walks and keeps the
 * child's movement taps for later, so the only motions left are its own: a
 * jump begun before the turn (never cut short), a cat settling from a
 * stopped walk or a reaction, and a walk made to make room. Invariant:
 * nobody plans while either cat moves, judged by motion alone, and the plan
 * is carried out by one cat at a time. So `wait` while the acting cat walks,
 * jumps or reacts, or the other cat walks or jumps; otherwise `plan`
 * (planStep). The other cat's perch plays no part here: one jumping up onto
 * the sill (already perched there) or down from it is moving all the same.
 */
export function stepStart(acting: Motion, other: CatStatus | undefined): 'wait' | 'plan' {
  if (acting === 'walking' || acting === 'jumping' || acting === 'reacting') {
    return 'wait';
  }
  if (other && !standsStill(other.motion)) {
    return 'wait';
  }
  return 'plan';
}

/**
 * What a step's stance is for: `contact`, an action that must read as
 * touching its object (the push, the reach under the dresser, the
 * hand-over), so the cat must stand at the stance itself; `free`, just
 * standing somewhere (stepping out of the way), so a free spot beside it
 * will do.
 */
export type StanceKind = 'contact' | 'free';

/**
 * How near the planned stance a cat must stand for a contact action, in art
 * units: a walk ends exactly on its target, so this only absorbs rounding.
 */
export const CONTACT_TOLERANCE = 4;

/** Whether a cat at `at` stands where an action at `stance` may start. */
export function atStance(at: Point, stance: Point, kind: StanceKind): boolean {
  return kind === 'free' || Math.hypot(at.x - stance.x, at.y - stance.y) <= CONTACT_TOLERANCE;
}

/** A little more than the spacing rule, so a spot never sits right on its edge. */
const ROOM = 12;

/** How far from the stance a free spot beside it may lie, in steps of {@link SHIFT}. */
const SHIFT = 20;
const MAX_SHIFTS = 15;

function inside(rect: Rect, { x, y }: Point): boolean {
  return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
}

/** A walk from `from` to `to` that reaches it while keeping clear of `obstacles`, if any. */
function reachingRoute(
  from: Point,
  to: Point,
  obstacles: readonly Point[],
  area: Rect,
): readonly Point[] | undefined {
  if (!inside(area, to) || obstacles.some((obstacle) => tooClose(to, obstacle))) {
    return undefined;
  }
  const route = walkRoute(from, to, obstacles, area);
  return route.reached ? route.points : undefined;
}

/** Spots the other cat could make room at: beside, in front of or behind the stance. */
function roomSpots(stance: Point, other: OtherCat): Point[] {
  const gap = MIN_CAT_GAP + ROOM;
  const row = SAME_ROW + ROOM;
  const { area } = other;
  const rows = [other.at.y, stance.y, stance.y + row, stance.y - row, area.y + area.height, area.y];
  const spots: Point[] = [];
  for (const y of rows) {
    for (const shift of [1, -1, 1.5, -1.5, 2, -2]) {
      spots.push({ x: stance.x + shift * gap, y });
    }
    spots.push({ x: other.at.x, y });
  }
  const near = (spot: Point) => Math.hypot(spot.x - other.at.x, spot.y - other.at.y);
  return spots.sort((a, b) => near(a) - near(b));
}

/**
 * The plan for a cat at `walker` (walking within `area`) to get to `stance`.
 * `other` is undefined when the other cat is off the floor (on the
 * windowsill). While the other cat walks or jumps: wait (it may end
 * anywhere). Otherwise, in order: walk straight there or round the other
 * cat; else, if the other cat rests, ask it to make room at the nearest spot
 * it can reach without passing the walker, from where the walker can reach
 * the stance; else, for a `free` stance only, walk to the nearest free spot
 * beside it that `allowed` accepts (the step's own rule for where it may
 * end); else wait and plan again later (a `contact` stance is never
 * swapped for a spot short of it). Cats never end {@link tooClose} to each
 * other and never walk through each other. `clearOf`: whether the other cat
 * standing at a point leaves the stance free beyond that (for a contact
 * stance: the heads in the action pose and in the other's reacting poses
 * stay apart, see stanceFreeOf in heads.ts); the cat at work walks to the
 * stance only while it is free, in every stage, and the other cat makes room
 * only to spots that leave it free.
 */
export function planStep(
  walker: Point,
  stance: Point,
  area: Rect,
  other: OtherCat | undefined,
  kind: StanceKind,
  allowed: (at: Point) => boolean = () => true,
  stage: Escalation = 0,
  clearOf: (other: Point) => boolean = () => true,
): StepPlan {
  if (other && !standsStill(other.motion)) {
    return { kind: 'wait', blocked: false };
  }
  // The full end-point rule for the other cat round the stance.
  const free = (at: Point): boolean => !tooClose(at, stance) && clearOf(at);
  const ordinary = ordinaryPlan(walker, stance, area, other, kind, allowed, free);
  if (ordinary || !other) {
    return ordinary ?? { kind: 'wait', blocked: true };
  }
  if (other.onStep && other.motion === 'holding') {
    // It holds a pose of its own step, which ends within that step's fixed
    // time: waiting for it is progress, not a failure to escalate.
    return { kind: 'wait', blocked: false };
  }
  if (stage >= 1) {
    const moveOff = repositionPlan(walker, stance, area, other, free);
    if (moveOff) {
      return moveOff;
    }
  }
  if (stage >= 2 && canMakeRoom(other)) {
    const far = farRoomPlan(walker, stance, area, other, free);
    if (far) {
      return far;
    }
  }
  if (stage >= 3) {
    const relaxed = relaxedPlan(walker, stance, area, other, free);
    if (relaxed) {
      return relaxed;
    }
  }
  return { kind: 'wait', blocked: true };
}

/** Stage 0: straight there or round the other cat, room made right by the stance, or a spot beside it. */
function ordinaryPlan(
  walker: Point,
  stance: Point,
  area: Rect,
  other: OtherCat | undefined,
  kind: StanceKind,
  allowed: (at: Point) => boolean,
  free: (at: Point) => boolean,
): StepPlan | undefined {
  const obstacles = other ? [other.at] : [];
  const direct = (!other || free(other.at)) && reachingRoute(walker, stance, obstacles, area);
  if (direct) {
    return { kind: 'walk', route: direct, at: stance };
  }
  if (other && canMakeRoom(other)) {
    for (const spot of roomSpots(stance, other)) {
      if (!free(spot) || tooClose(spot, walker)) {
        continue;
      }
      const away = reachingRoute(other.at, spot, [walker], other.area);
      if (away && reachingRoute(walker, stance, [spot], area)) {
        return { kind: 'make-room', route: away, to: spot };
      }
    }
  }
  if (kind === 'contact') {
    return undefined;
  }
  for (const dy of [0, -(SAME_ROW + ROOM)]) {
    for (let i = 1; i <= MAX_SHIFTS; i++) {
      for (const dx of [i * SHIFT, -i * SHIFT]) {
        const spot = { x: stance.x + dx, y: stance.y + dy };
        if (!allowed(spot)) {
          continue;
        }
        const route = reachingRoute(walker, spot, obstacles, area);
        if (route) {
          return { kind: 'walk', route, at: spot };
        }
      }
    }
  }
  return undefined;
}

/** Grid step of the free spots the escalation stages consider, in art units. */
const GRID = { x: 40, y: 24 } as const;

/** Free spots of `area` on a grid, nearest to `from` first. */
function gridSpots(area: Rect, from: Point): Point[] {
  const spots: Point[] = [];
  for (let y = area.y; y <= area.y + area.height; y += GRID.y) {
    for (let x = area.x; x <= area.x + area.width; x += GRID.x) {
      spots.push({ x, y });
    }
  }
  const near = (spot: Point) => Math.hypot(spot.x - from.x, spot.y - from.y);
  return spots.sort((a, b) => near(a) - near(b));
}

/** How many of the nearest grid spots a stage tries for the other cat from each candidate. */
const ROOM_CANDIDATES = 40;

/**
 * Stage 1 (a): the cat at work walks to the nearest free spot from which the
 * stance is reachable, or from which the other cat (at rest, not on a step)
 * gets a way to make room so that it is.
 */
function repositionPlan(
  walker: Point,
  stance: Point,
  area: Rect,
  other: OtherCat,
  free: (at: Point) => boolean,
): StepPlan | undefined {
  const room = canMakeRoom(other) ? gridSpots(other.area, other.at).slice(0, ROOM_CANDIDATES) : [];
  const stanceFree = free(other.at);
  for (const spot of gridSpots(area, walker)) {
    if (tooClose(spot, other.at) || (spot.x === walker.x && spot.y === walker.y)) {
      continue;
    }
    const there = reachingRoute(walker, spot, [other.at], area);
    if (!there) {
      continue;
    }
    const opens =
      (stanceFree && reachingRoute(spot, stance, [other.at], area) !== undefined) ||
      room.some(
        (to) =>
          !tooClose(to, spot) &&
          free(to) &&
          reachingRoute(other.at, to, [spot], other.area) !== undefined &&
          reachingRoute(spot, stance, [to], area) !== undefined,
      );
    if (opens) {
      return { kind: 'walk', route: there, at: spot, reposition: true, stage: 1 };
    }
  }
  return undefined;
}

/** Stage 2 (b): the other cat is sent to any free spot, however far, that opens the way. */
function farRoomPlan(
  walker: Point,
  stance: Point,
  area: Rect,
  other: OtherCat,
  free: (at: Point) => boolean,
): StepPlan | undefined {
  for (const spot of gridSpots(other.area, other.at)) {
    if (tooClose(spot, walker) || !free(spot)) {
      continue;
    }
    const away = reachingRoute(other.at, spot, [walker], other.area);
    if (away && reachingRoute(walker, stance, [spot], area)) {
      return { kind: 'make-room', route: away, to: spot, stage: 2 };
    }
  }
  return undefined;
}

/**
 * The least clearance a straight walk from `from` to `to` keeps from
 * `obstacle`, exactly: in clearance units the distance along the walk is
 * smallest at the foot of the perpendicular from the obstacle, or at an end.
 */
export function walkClearance(from: Point, to: Point, obstacle: Point): number {
  const ax = (from.x - obstacle.x) / MIN_CAT_GAP;
  const ay = (from.y - obstacle.y) / SAME_ROW;
  const dx = (to.x - from.x) / MIN_CAT_GAP;
  const dy = (to.y - from.y) / SAME_ROW;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / length));
  return Math.hypot(ax + t * dx, ay + t * dy);
}

/**
 * A walk from `from` to `to` that keeps {@link RELAXED_CLEARANCE} from
 * `obstacle` while passing and ends under the full end-point rule (never
 * {@link tooClose}): straight, or through one free spot of the area.
 */
function relaxedRoute(
  from: Point,
  to: Point,
  obstacle: Point,
  area: Rect,
): readonly Point[] | undefined {
  if (!inside(area, to) || tooClose(to, obstacle) || clearance(to, obstacle) < RELAXED_CLEARANCE) {
    return undefined;
  }
  const keeps = (a: Point, b: Point): boolean =>
    walkClearance(a, b, obstacle) >= Math.min(RELAXED_CLEARANCE, clearance(a, obstacle));
  if (keeps(from, to)) {
    return [to];
  }
  for (const via of gridSpots(area, from)) {
    if (clearance(via, obstacle) >= RELAXED_CLEARANCE && keeps(from, via) && keeps(via, to)) {
      return [via, to];
    }
  }
  return undefined;
}

/**
 * Stage 3 (c): the last resort. The cat at work walks to the stance keeping
 * only the relaxed clearance while passing, when the stance is free; else
 * the other cat (at rest, not on a step) first walks the same way to the
 * nearest spot that leaves the stance free. Relaxed only mid-walk: every
 * end point keeps the full end-point rule.
 */
function relaxedPlan(
  walker: Point,
  stance: Point,
  area: Rect,
  other: OtherCat,
  free: (at: Point) => boolean,
): StepPlan | undefined {
  const route = free(other.at) ? relaxedRoute(walker, stance, other.at, area) : undefined;
  if (route) {
    return { kind: 'walk', route, at: stance, relaxed: true, stage: 3 };
  }
  if (!canMakeRoom(other)) {
    return undefined;
  }
  for (const spot of gridSpots(other.area, other.at)) {
    if (!free(spot)) {
      continue;
    }
    const away = relaxedRoute(other.at, spot, walker, other.area);
    if (away && relaxedRoute(walker, stance, spot, area)) {
      return { kind: 'make-room', route: away, to: spot, relaxed: true, stage: 3 };
    }
  }
  return undefined;
}
