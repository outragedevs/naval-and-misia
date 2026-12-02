/**
 * Scene 5, the sun patch (docs/scenario-preview-1.md, section 5): pure rules
 * as a story beat (src/game/story.ts). No Phaser imports; RoomScene and
 * PatchView only play out what these ask for.
 *
 * Some seconds after scene 4 the patch of sunlight on the floor starts to
 * wander. A tap on it (or near it) sends both cats running; they pounce on
 * it, and it slips away to a new place. After {@link CATCHES} catches the
 * sun dims and scene 6 begins. Nothing here can be missed: a tap that comes
 * late (the patch already slipping away) is kept and still starts a chase,
 * and with no tap at all hints come, then the companion starts by itself.
 */
import type { CatName, RoomLayout } from './art';
import { HINT_TIMING, HintRounds, longestHintWait, type HintPlan } from './hints';
import type { Rect } from './layout';
import { clearance, jumpPoint, MIN_CAT_GAP, otherCat, SAME_ROW, type Point } from './play';
import { centre, insideRect, padded, propRect } from './props';
import { NO_TAP_REST, restAfterPatchWait } from './session';
import { walkClearance } from './step-walk';
import {
  helenkaAnswers,
  keptTap,
  PlayStretch,
  QuietBeat,
  type Interaction,
  type PatchHint,
  type StoryEffect,
  type StoryReport,
  type StoryTap,
} from './story';

// ---------------------------------------------------------------------------
// Timing

/** How often the cats catch the patch before the sun dims. */
export const CATCHES = 4;

/** All timing of scene 5, in milliseconds of game time. */
export const PatchTiming = {
  /** The hints: the model and numbers of scene 2 (hints.ts); no narrator's line. */
  ...HINT_TIMING,
  /**
   * After scene 4: this long until the patch starts to wander, and this long
   * after the child's last real interaction while it plays (PlayStretch).
   */
  begin: 8_000,
  /**
   * Once the companion has started a chase by itself and nobody taps, it
   * goes on by itself this long after each catch (until the child taps the
   * patch).
   */
  selfAgain: 5_000,
  /** After the last catch: the light turns cloudy and the patch fades, then scene 6 begins. */
  dim: 2_400,
} as const;

/** How the scene plays a chase and the patch, in milliseconds of game time. */
export const PatchShow = {
  /** The patch glides along the floor at this speed (art units per second), never shorter than... */
  glideSpeed: 340,
  /** ...this. */
  glideMin: 700,
  /** The patch fading with the sun. */
  fade: 1_600,
  /** A hint: the patch shimmers and slides a little aside and back. */
  shimmer: 1_500,
  /** Under reduced motion: how long the patch stays stepped aside, paler. */
  shimmerHold: 600,
  /** How long a cat crouches on the spot it pounced on. */
  crouch: 420,
} as const;

/** Scene 5's hints as the shared hint model runs them (hints.ts): no line is recorded for them. */
export const PATCH_HINTS: HintPlan<PatchHint> = {
  order: ['shimmer', 'patch-look'],
  timing: PatchTiming,
};

/** The longest scene 5 waits for the first tap on the patch, in play time. */
export function longestPatchWait(): number {
  return longestHintWait(PATCH_HINTS);
}

// ---------------------------------------------------------------------------
// Where the patch is

/**
 * The middles of the places the patch wanders to, in turn: spread over the
 * floor, each with room for both cats to run up on either side of it.
 */
export const PATCH_STOPS: readonly Point[] = [
  { x: 780, y: 800 },
  { x: 1_240, y: 815 },
  { x: 760, y: 825 },
  { x: 1_200, y: 795 },
];

/** How far around the patch's drawing a tap still counts as a tap on it. */
export const PATCH_TAP_MARGIN = 36;

/** The middle of the patch where the art puts it (layout.json `sun-patch`). */
export function patchHome(layout: RoomLayout): Point {
  return centre(propRect(layout, 'sun-patch'));
}

/** How long the patch takes to glide from one middle to another. */
export function glideTime(from: Point, to: Point): number {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  return Math.max(PatchShow.glideMin, (length / PatchShow.glideSpeed) * 1000);
}

/**
 * A tap as scene 5 sees it, the patch's drawing being the rectangle `patch`
 * now. On its painted pixels (`drawn`) it is the patch's, also where it fell
 * into the generous margin of a cat or a toy. Everywhere else within the
 * margin round the rectangle, its transparent corners included, only a tap
 * on bare floor or wall is. What else is drawn there (`painted`; everything
 * is drawn in front of the patch) keeps its taps.
 */
export function patchTap(
  told: StoryTap,
  point: Point,
  patch: Rect,
  { drawn, painted }: { readonly drawn: boolean; readonly painted: boolean },
): StoryTap | undefined {
  if (painted) {
    return undefined;
  }
  const bare = told.kind === 'floor' || told.kind === 'none';
  const near = insideRect(padded(patch, PATCH_TAP_MARGIN), point);
  return drawn || (bare && near) ? { kind: 'sun-patch' } : undefined;
}

/**
 * Alpha (0–255) from which a pixel of the patch counts as painted: it is
 * light, see-through all over (faintest at its edge, 0.21), so half covered,
 * as for solid drawings, would leave out most of it.
 */
export const PATCH_PAINTED_ALPHA = 26;

// ---------------------------------------------------------------------------
// The chase

/** How far either side of the patch's middle the cats land, in art units. */
export const CATCH_HALF_GAP = MIN_CAT_GAP / 2 + 3;

/** How far in front of its landing a cat takes off for its pounce, at most. */
export const POUNCE = 90;

/** How far below the patch's middle the cats' paws land. */
export const CATCH_BELOW = 6;

/** Running speed in the chase, in art units per second. */
export const RUN_SPEED = 420;

/** How long the pounce takes, in milliseconds (CatActor's jump to the floor). */
export const POUNCE_TIME = 480;

/** How high the arc of a jump to the floor goes, in art units (CatActor's jump to the floor). */
export const POUNCE_LIFT = 36;

export function runDuration(from: Point, to: Point): number {
  return Math.max(120, (Math.hypot(to.x - from.x, to.y - from.y) / RUN_SPEED) * 1000);
}

export type Side = 'left' | 'right';

/**
 * Where a cat lands on its side of the patch (middle `patch`), and where it
 * takes off, running up from `from`: {@link POUNCE} away, or nearer when it
 * already is (it never runs away from the patch to take off).
 */
export function catchSpot(
  patch: Point,
  side: Side,
  from: Point,
): { readonly land: Point; readonly launch: Point; readonly facing: 1 | -1 } {
  const sign = side === 'left' ? -1 : 1;
  const y = patch.y + CATCH_BELOW;
  const x = patch.x + sign * CATCH_HALF_GAP;
  const ahead = Math.min(POUNCE, Math.max(0, sign * (from.x - x)));
  return {
    land: { x, y },
    launch: { x: x + sign * ahead, y },
    facing: side === 'left' ? 1 : -1,
  };
}

/** Whether a cat standing at `at` stands on the patch (drawn at `patch`): what a catch needs. */
export function onPatch(at: Point, patch: Rect): boolean {
  return insideRect({ ...patch, height: patch.height + 2 * CATCH_BELOW }, at);
}

/** The side of the patch a cat at `x` takes. */
export function nearSide(x: number, patch: Point): Side {
  return x <= patch.x ? 'left' : 'right';
}

/**
 * Whether a cat hopping on the spot at `at` keeps free play's clearance from
 * the other cat standing at `other` all the way up its arc and down again
 * (the arc goes straight up and down, so its two ends and what lies between
 * them are one line).
 */
export function hopClear(at: Point, other: Point): boolean {
  return walkClearance(at, { x: at.x, y: at.y - POUNCE_LIFT }, other) >= 1 - 1e-6;
}

/**
 * Where a cat pounces on the spot when the cats chase one after the other,
 * on its side of the patch (middle `patch`): free only while its hop there
 * keeps clear of the other cat (`clearOf`). `other`: where the cat that has
 * pounced already stands, for the second cat, which may end beside its spot.
 */
export function chaseStance(
  patch: Point,
  side: Side,
  other?: Point,
): {
  readonly at: Point;
  readonly facing: 1 | -1;
  readonly clearOf: (other: Point) => boolean;
  readonly allowed?: (at: Point) => boolean;
} {
  const { land, facing } = catchSpot(patch, side, patch);
  return {
    at: land,
    facing,
    clearOf: (at) => hopClear(land, at),
    ...(other && { allowed: (at: Point) => hopClear(at, other) }),
  };
}

/** The sides both cats take when they run together. */
export type ChasePlan = Readonly<Record<CatName, Side>>;

/** One straight, even stretch of a cat's way: from when to when, from where to where. */
interface Leg {
  readonly from: number;
  readonly to: number;
  readonly a: Point;
  readonly b: Point;
  /** A jump's leg: how high its arc goes in the middle (jumpPoint). */
  readonly lift?: number;
}

function legs(start: Point, spot: { readonly land: Point; readonly launch: Point }): Leg[] {
  const run = runDuration(start, spot.launch);
  return [
    { from: 0, to: run, a: start, b: spot.launch },
    { from: run, to: run + POUNCE_TIME, a: spot.launch, b: spot.land, lift: POUNCE_LIFT },
    { from: run + POUNCE_TIME, to: Infinity, a: spot.land, b: spot.land },
  ];
}

/** Where a cat on one of `way`'s legs is at `time`. */
function placeAt(way: readonly Leg[], time: number): Point {
  const leg = way.find(({ from, to }) => time >= from && time <= to) ?? way[way.length - 1];
  if (!leg) {
    throw new Error('a way has legs');
  }
  const span = leg.to - leg.from;
  const t = Number.isFinite(span) ? (time - leg.from) / span : 0;
  return jumpPoint(leg.a, leg.b, leg.lift ?? 0, t);
}

/** The jumps' arcs are checked in straight pieces this long, in milliseconds. */
const ARC_PIECE = 4;

/** How far an arc leaves the straight piece of it checked, in art units (a parabola's sagitta), both cats in the air. */
const ARC_SAG = 2 * POUNCE_LIFT * (ARC_PIECE / POUNCE_TIME) ** 2;

/**
 * Whether both cats, setting off together on their ways, keep free play's
 * clearance all the time (a pair that starts nearer gets no nearer), in the
 * air too: along the arc the jump really takes. While both move evenly along
 * straight legs one moves past the other along a straight line, which is
 * checked exactly; while one is in the air, piece by piece (ARC_PIECE), with
 * room for how far the arc leaves the piece.
 */
function keepApart(first: readonly Leg[], second: readonly Leg[]): boolean {
  const times = [...first, ...second]
    .flatMap(({ from, to }) => [from, to])
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  const relative = (time: number): Point => {
    const a = placeAt(first, time);
    const b = placeAt(second, time);
    return { x: a.x - b.x, y: a.y - b.y };
  };
  const origin = { x: 0, y: 0 };
  const limit = Math.min(1, clearance(relative(0), origin)) - 1e-6;
  const flies = (way: readonly Leg[], time: number): boolean =>
    way.some((leg) => leg.lift !== undefined && leg.from <= time && time < leg.to);
  return times.every((time, i) => {
    const end = times[i + 1] ?? time;
    const middle = (time + end) / 2;
    const inAir = flies(first, middle) || flies(second, middle);
    const pieces = inAir ? Math.ceil((end - time) / ARC_PIECE) : 1;
    const needed = limit + (inAir ? ARC_SAG / SAME_ROW : 0);
    return Array.from({ length: pieces }, (_, piece) => piece).every((piece) => {
      const from = time + ((end - time) * piece) / pieces;
      const to = time + ((end - time) * (piece + 1)) / pieces;
      return walkClearance(relative(from), relative(to), origin) >= needed;
    });
  });
}

/**
 * The sides both cats, standing on the floor at `at`, take to run for the
 * patch (middle `patch`) together, or undefined when their ways would cross
 * or a spot lies outside a cat's walk area: the scene then sends them one
 * after the other (planStep). The cat further left takes the left side when
 * it can.
 */
export function planChase(
  at: Readonly<Record<CatName, Point>>,
  patch: Point,
  areas: Readonly<Record<CatName, Rect>>,
): ChasePlan | undefined {
  const leftCat: CatName = at.naval.x <= at.misia.x ? 'naval' : 'misia';
  for (const left of [leftCat, otherCat(leftCat)]) {
    const sides: ChasePlan = {
      naval: left === 'naval' ? 'left' : 'right',
      misia: left === 'misia' ? 'left' : 'right',
    };
    const spots = {
      naval: catchSpot(patch, sides.naval, at.naval),
      misia: catchSpot(patch, sides.misia, at.misia),
    };
    const fits = (['naval', 'misia'] as const).every(
      (cat) => insideRect(areas[cat], spots[cat].land) && insideRect(areas[cat], spots[cat].launch),
    );
    if (fits && keepApart(legs(at.naval, spots.naval), legs(at.misia, spots.misia))) {
      return sides;
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// The beat

type PatchStage =
  'resting' | 'gliding' | 'waiting' | 'chasing' | 'slipping' | 'last-catch' | 'dimming' | 'done';

/**
 * Scene 5 as a beat after scene 4. The patch lies still for a while, then
 * glides to its first place. While it lies there (`waiting`) hints come
 * (PATCH_HINTS); a tap on it, or the end of the second round, starts a
 * chase (`chase`). The scene reports `patch-caught` the moment a pounce
 * lands on it: the catch is heard and the patch slips to its next place, and
 * once it has settled there and the chase is over the next wait begins. A
 * tap on the patch meanwhile is never lost: before the catch it is heard
 * (the chase it asks for is under way), after it it starts the next chase.
 * After the last catch the light turns cloudy, the patch fades with it and
 * the beat is done.
 */
export class SunPatchBeat extends QuietBeat {
  readonly id = 'sun-patch';
  private stage: PatchStage = 'resting';
  private next = Infinity;
  private catches = 0;
  /** The next of PATCH_STOPS to glide to. */
  private stop = 0;
  /** A tap on the patch that came while it was slipping away. */
  private kept = false;
  /** The patch has come to rest, the chase is over: both, and the next wait begins. */
  private settled = true;
  private over = true;
  /** The companion started the last chase by itself. */
  private bySelf = false;
  /** Each wait obeys the session's gate: the self-started catches to come and the rest after them. */
  private readonly hints = new HintRounds(PATCH_HINTS, () =>
    restAfterPatchWait(this.catches, CATCHES, PatchTiming.selfAgain),
  );
  /** The free play before the patch wanders, held while the child plays. */
  private readonly stretch = new PlayStretch({
    quiet: PatchTiming.begin,
    rest: NO_TAP_REST.afterPatchRest,
  });

  constructor(private readonly stops: readonly Point[] = PATCH_STOPS) {
    super();
  }

  /** A real interaction of free play: while the patch still lies still, it holds the stretch. */
  override notice(_thing: Interaction, now: number): void {
    if (this.stage === 'resting') {
      this.stretch.notice(now);
    }
  }

  override enter(now: number): StoryEffect[] {
    this.stage = 'resting';
    this.next = now + PatchTiming.begin;
    this.stretch.begin(now);
    this.catches = 0;
    this.stop = 0;
    this.kept = false;
    this.settled = true;
    this.over = true;
    this.bySelf = false;
    return [];
  }

  override update(now: number): StoryEffect[] {
    switch (this.stage) {
      case 'resting':
        if (!this.stretch.over(now)) {
          return [];
        }
        this.stage = 'gliding';
        return this.glide();
      case 'waiting': {
        if (this.bySelf) {
          // It goes on by itself until the child taps; at the latest at the
          // session's gate, as every wait does.
          return now < this.next && !this.hints.pastGate(now) ? [] : this.chase('companion');
        }
        const { over, effects } = this.hints.update(now);
        return over ? [...effects, ...this.chase('companion')] : effects;
      }
      case 'dimming':
        if (now >= this.next) {
          this.stage = 'done';
        }
        return [];
      case 'gliding':
      case 'chasing':
      case 'slipping':
      case 'last-catch':
      case 'done':
        return [];
    }
    return [];
  }

  /** The patch sets off to its next place. */
  private glide(): StoryEffect[] {
    const to = this.stops[this.stop % this.stops.length];
    this.stop += 1;
    if (!to) {
      throw new Error('the patch needs places to go');
    }
    this.settled = false;
    return [{ kind: 'patch-glide', to }];
  }

  private chase(lead: 'child' | 'companion'): StoryEffect[] {
    this.stage = 'chasing';
    this.kept = false;
    this.over = false;
    this.bySelf = lead === 'companion';
    return [...this.hints.stop(), { kind: 'chase', lead }];
  }

  /** The chase has caught the patch, or (`heard` false) ended without touching it. */
  private caught(heard: boolean): StoryEffect[] {
    this.catches += 1;
    const effects: StoryEffect[] = heard ? [{ kind: 'sound', sound: 'sun-catch' }] : [];
    if (this.catches >= CATCHES) {
      this.stage = 'last-catch';
      return effects;
    }
    this.stage = 'slipping';
    return [...effects, ...this.glide()];
  }

  /** Waits for the next tap once the patch lies still and the cats are free again. */
  private goOn(now: number): StoryEffect[] {
    if (!this.settled || !this.over) {
      return [];
    }
    if (this.stage === 'last-catch') {
      this.stage = 'dimming';
      this.next = now + PatchTiming.dim;
      return [{ kind: 'light', light: 'cloudy' }];
    }
    if (this.kept) {
      // A kept tap was taken before the session's gate: it is carried out
      // (it is never later than the chase by itself would come).
      return this.chase('child');
    }
    this.stage = 'waiting';
    this.next = now + PatchTiming.selfAgain;
    if (!this.bySelf) {
      this.hints.begin(now);
    }
    return [];
  }

  override report(event: StoryReport, now: number): StoryEffect[] {
    const hinted = this.stage === 'waiting' ? this.hints.report(event, now) : undefined;
    if (hinted) {
      return hinted;
    }
    if (event.kind === 'patch-settled') {
      this.settled = true;
      return this.stage === 'gliding' || this.stage === 'slipping' ? this.goOn(now) : [];
    }
    if (event.kind === 'patch-caught') {
      return this.stage === 'chasing' ? this.caught(true) : [];
    }
    if (event.kind === 'chase-over') {
      this.over = true;
      // A chase that touched nothing counts all the same: no failure.
      const effects = this.stage === 'chasing' ? this.caught(false) : [];
      return [...effects, ...this.goOn(now)];
    }
    return [];
  }

  override handlesTap(tap: StoryTap): boolean {
    return (
      tap.kind === 'helenka' ||
      (tap.kind === 'sun-patch' && this.stage !== 'dimming' && this.stage !== 'done')
    );
  }

  override tap(tap: StoryTap, now: number): StoryEffect[] {
    if (tap.kind === 'helenka') {
      return helenkaAnswers();
    }
    if (tap.kind !== 'sun-patch') {
      return [];
    }
    switch (this.stage) {
      case 'resting':
        return this.chase('child');
      case 'waiting':
        // Past the session's gate the tap is only heard: the companion
        // chases by itself, as with no tap (keptTap's rule).
        return this.hints.pastGate(now) ? [{ kind: 'child-voice' }] : this.chase('child');
      case 'gliding':
      case 'slipping':
        // Late, the patch already on its way: still a chase, once it lies
        // still; past the session's gate only heard (keptTap's rule).
        this.kept ||= !this.hints.pastGate(now);
        return [...keptTap(!this.hints.pastGate(now), 'both'), { kind: 'child-voice' }];
      case 'chasing':
      case 'last-catch':
        return [{ kind: 'child-voice' }];
      case 'dimming':
      case 'done':
        return [];
    }
    return [];
  }

  /** A kept chase comes next: newer walks wait until it is over. */
  owesStep(): boolean {
    return this.kept;
  }

  /** What has happened so far, for tests. */
  progress(): { readonly stage: PatchStage; readonly catches: number } {
    return { stage: this.stage, catches: this.catches };
  }

  done(_now: number): boolean {
    return this.stage === 'done';
  }
}
