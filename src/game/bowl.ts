/**
 * Scene 6, one bowl (docs/scenario-preview-1.md, section 6): pure rules as a
 * story beat (src/game/story.ts). No Phaser imports; RoomScene and BowlView
 * only play out what these ask for.
 *
 * Mrs Helenka sets down one bowl with six treats. The companion (the cat
 * the child does not play then) sits at a clear distance and licks its lips;
 * the child's cat nudges the bowl a little towards it. A tap on the bowl:
 * the child's cat takes one bite. A tap on the companion, at any moment: the
 * cats bump noses and eat what is left together, turn by turn. When the
 * child's cat has eaten everything, Mrs Helenka silently gives the companion
 * a treat from her pocket. With no tap at all hints come, then the sharing
 * starts by itself.
 */
import type { CatName, RoomLayout } from './art';
import { farHand, HELENKA_POSE_CHANGE, nearHand, type HelenkaArt } from './helenka';
import { HINT_TIMING, HintRounds, longestHintWait, type HintPlan } from './hints';
import type { Rect } from './layout';
import { LineAsker } from './lines';
import {
  HEADBUMP_PRESS,
  MIN_CAT_GAP,
  otherCat,
  rigAnchor,
  tooClose,
  type Point,
  type TapResult,
} from './play';
import type { PartMasks } from './mask';
import { paintedAt, type DrawnPart } from './shape';
import { insideRect, padded, placedPart, PROP_SIZE, type PropPart } from './props';
import { resolvePose, transformPoint, worldMatrices, type Poses, type Rig } from './rig';
import { NO_TAP_REST } from './session';
import {
  helenkaAnswers,
  keptTap,
  QuietBeat,
  type BowlHint,
  type StoryEffect,
  type StoryReport,
  type StoryTap,
} from './story';
import type { Stance } from './glasses';
import { clipWait } from './sun';
import { NARRATOR_FILE_WAIT } from '../sound/narrator-wait';

// ---------------------------------------------------------------------------
// Timing

/** All timing of scene 6, in milliseconds of game time. */
export const BowlTiming = {
  /** The hints: the model and numbers of scene 2 (hints.ts); no narrator's line. */
  ...HINT_TIMING,
  /** Reaching to the dresser for the bowl, until it is in her hand. */
  reach: 1_000,
  /** With the bowl in her hand, until she sets off. */
  lift: 700,
  /** Bent down by the bowl after setting it down (as long as it is heard, see BowlWaitMax). */
  setting: 1_000,
  /** Straightening up (as in her search). */
  straighten: 900,
  /** From the companion licking its lips until the child's cat nudges the bowl. */
  nudgeAfter: 1_600,
  /** Her hand in her pocket (as long as its rustle is heard, see BowlWaitMax). */
  pocket: 1_800,
  /** The file may arrive while the cats still share; a stalled request gives up at this bound. */
  lineGiveUp: NARRATOR_FILE_WAIT,
} as const;

/** The longest a stage waits for its sound to end, in milliseconds (clipWait). */
export const BowlWaitMax = { setting: 2_800, pocket: 4_000, bite: 2_200 } as const;

/** How the scene plays scene 6, in milliseconds of game time. */
export const BowlShow = {
  /** The bowl appearing in her hand. */
  appear: 220,
  /** A bite: head down in the bowl (as long as it is heard, see BowlWaitMax). */
  bite: 1_500,
  /** Sharing: one cat's turn at the bowl, from dipping its head to the other's turn. */
  turn: 1_250,
  /** Of a turn, how long the head stays down. */
  dip: 480,
  /** Leaning into the bowl before it slides, and the bowl sliding. */
  lean: 200,
  slide: 520,
  /** The treat falling from her hand to the floor. */
  drop: 360,
  /** Both cats happy at the end. */
  happy: 1_300,
} as const;

/** How long scene 6's sounds are heard (gameSound.heardLength); undefined without audio. */
export interface BowlClips {
  readonly bowlDown: number | undefined;
  readonly pocket: number | undefined;
}

export const NO_BOWL_CLIPS = (): BowlClips => ({ bowlDown: undefined, pocket: undefined });

/** Scene 6's hints as the shared hint model runs them (hints.ts): no line is recorded for them. */
export const BOWL_HINTS: HintPlan<BowlHint> = { order: ['nudge', 'lick'], timing: BowlTiming };

/** The longest scene 6 waits for a tap before the sharing starts by itself, in play time. */
export function longestBowlWait(): number {
  return longestHintWait(BOWL_HINTS);
}

// ---------------------------------------------------------------------------
// Where things are

/** How many treats the bowl holds. */
export const TREATS = 6;

/** The row the cats stand on at the bowl (their ground line). */
export const BOWL_ROW = 750;

/** How far below that row the bowl's bottom edge is: a head bent down in `eat` then ends in its opening. */
const BOWL_BELOW = 20;

/** The bowl's drawing: the middle of its opening, and the opening's half width (bowl.svg, its dark ellipse). */
export const BOWL_RIM = { x: 63, y: 12, half: 40 } as const;

/** Where the middle of the bowl's opening is along the floor when she sets it down. */
export const BOWL_X = 960;

/** How far one nudge moves the bowl, and how far all of them together at most. */
export const NUDGE = 24;
export const NUDGE_MAX = 72;

/** Where the companion sits: at a clear distance, on the bowl's right, on its row, facing it. */
export const SEAT: Point = { x: 1_330, y: BOWL_ROW };

function size(name: string): { readonly width: number; readonly height: number } {
  const found = PROP_SIZE[name];
  if (!found) {
    throw new Error(`no size for prop ${name}`);
  }
  return found;
}

/** The bowl's drawing on the floor, its opening's middle at `x`. */
export function bowlRect(x: number): Rect {
  const { width, height } = size('bowl');
  return { x: x - BOWL_RIM.x, y: BOWL_ROW + BOWL_BELOW - height, width, height };
}

/** The line the bowl is sorted by: a cat eating on {@link BOWL_ROW} is drawn in front of it. */
export const BOWL_CONTACT = BOWL_ROW - 1;

/**
 * Where the treats lie in the bowl (their drawings' top left corners,
 * relative to the bowl's), left to right: the six compose.py puts there.
 */
export function treatSpots(layout: RoomLayout): Point[] {
  const bowl = layout.props.bowl;
  const treat = layout.props.treat;
  if (!bowl || !treat) {
    throw new Error('layout.json has no bowl or treat');
  }
  return (
    [
      [0, -2],
      [20, -5],
      [39, -3],
      [55, 0],
      [15, 2],
      [36, 2],
    ] as const
  )
    .map(([dx, dy]) => ({ x: treat.x - bowl.x + dx, y: treat.y - bowl.y + dy }))
    .sort((a, b) => a.x - b.x);
}

/** Where a cat's mouth is in `eat`, relative to its anchor, facing right (rig.json `anchors.mouth`). */
export function eatingMouth(cat: CatName, rig: Rig, poses: Poses): Point {
  const anchor = rig.anchors?.mouth;
  const pose = poses.eat;
  const matrix = anchor && pose && worldMatrices(rig, resolvePose(rig, pose))[anchor.part];
  if (!anchor || !matrix) {
    throw new Error(`${cat} has no mouth in eat`);
  }
  const [x, y] = transformPoint(matrix, anchor.offset);
  const [ax, ay] = rigAnchor(cat, rig);
  return { x: x - ax, y: y - ay };
}

/** Where both cats stand at the bowl, facing each other over it. */
export interface BowlStances {
  readonly left: Stance;
  readonly right: Stance;
}

/**
 * Where the cats stand at a bowl whose opening's middle is at `x`: as far
 * apart as their heads touch in the head bump (`contact`; never nearer than
 * the spacing rule), so they bump noses over the bowl without a step, and
 * shared out by how far their mouths reach (`reach`: {@link eatingMouth}),
 * so each bent head ends in its half of the opening.
 */
export function bowlStances(
  x: number,
  reach: { readonly left: number; readonly right: number },
  contact: number,
): BowlStances {
  const gap = Math.max(MIN_CAT_GAP, contact - HEADBUMP_PRESS);
  const left = x - (gap * reach.left) / (reach.left + reach.right);
  return {
    left: { at: { x: left, y: BOWL_ROW }, facing: 1 },
    right: { at: { x: left + gap, y: BOWL_ROW }, facing: -1 },
  };
}

/** Whether a mouth (art coordinates) is at the bowl's opening: what a bite needs. */
export function mouthAtBowl(mouth: Point, bowl: Rect): boolean {
  return (
    Math.abs(mouth.x - (bowl.x + BOWL_RIM.x)) <= BOWL_RIM.half + 6 &&
    Math.abs(mouth.y - (bowl.y + BOWL_RIM.y)) <= 20
  );
}

/** Which treat (of the ones `left`, by their place left to right) a cat on `side` eats next. */
export function nextTreat(left: readonly number[], side: 'left' | 'right'): number | undefined {
  return side === 'left' ? left[0] : left[left.length - 1];
}

/**
 * Whose turn each of `treats` left is when the cats share: Naval and Misia
 * in turn, Naval first (as the narrator counts: one for Naval, one for
 * Misia). An odd last one is the companion's.
 */
export function sharing(treats: number, companion: CatName): CatName[] {
  return Array.from({ length: treats }, (_, i) =>
    i === treats - 1 && treats % 2 === 1 ? companion : i % 2 === 0 ? 'naval' : 'misia',
  );
}

/** Where Mrs Helenka stands to set the bowl down: her far hand, bent down facing left, holds its rim. */
export function setDownSpot(art: HelenkaArt): Point {
  const hand = farHand(art, 'bend-down');
  const rect = bowlRect(BOWL_X);
  return { x: BOWL_X + hand.x, y: rect.y + BOWL_RIM.y - hand.y };
}

/**
 * Where the treat from her pocket lands: on the floor under the mouth of the
 * companion bent down in `eat` (`reach`: {@link eatingMouth}), where it sits;
 * the middle of its drawing.
 */
export function droppedTreat(seat: Point, facing: 1 | -1, reach: number): Point {
  return { x: seat.x + facing * reach, y: seat.y - size('treat').height / 2 };
}

/** Where she stands (on her row) to let that treat fall from her near hand in `give`, facing left. */
export function giveSpot(art: HelenkaArt, treat: Point, row: number): Point {
  return { x: treat.x + nearHand(art, 'give').x, y: row };
}

/** How far around the bowl a tap still counts as a tap on it. */
export const BOWL_TAP_MARGIN = 44;

/**
 * Whether the frontmost drawing under the finger (`painted`, drawnHit) covers
 * the bowl, drawn at `depth`: whatever is drawn in front of it keeps its
 * taps, as everywhere, except a head lowered into it: `eater` is the child's
 * cat if it really eats there now and its head is what is under the finger
 * ({@link headAt}).
 */
export function coversBowl(
  painted: { readonly result: TapResult; readonly depth: number } | undefined,
  depth: number,
  eater: CatName | undefined,
): boolean {
  if (!painted || painted.depth <= depth) {
    return false;
  }
  return painted.result.kind !== 'cat' || painted.result.cat !== eater;
}

/** Whether the frontmost painted part of a cat's drawing (`parts`, back to front) at `point` is of its head. */
export function headAt(
  rig: Rig,
  parts: readonly DrawnPart[],
  masks: PartMasks,
  point: Point,
): boolean {
  const under = parts.filter((part) => paintedAt([part], masks, [point.x, point.y]));
  const top = under[under.length - 1];
  let part = rig.parts.find(({ id }) => id === top?.id);
  while (part && part.id !== 'head') {
    const { parent } = part;
    part = rig.parts.find(({ id }) => id === parent);
  }
  return part !== undefined;
}

/**
 * The bowl (its top left corner at `bowl`) and the treats in it (`treats`:
 * theirs) as the tap rules see them: hit on their painted pixels.
 */
export function bowlParts(
  bowl: Point,
  treats: readonly Point[],
  masks: PartMasks,
  depth: number,
): PropPart[] {
  const corner = { x: 0, y: 0 };
  return [
    placedPart('bowl', depth, masks, bowl, corner),
    ...treats.map((treat) => placedPart('treat', depth, masks, treat, corner)),
  ];
}

/** What lies under a finger at the bowl. */
export interface AtBowl {
  /** A painted pixel of the bowl or a treat in it ({@link bowlParts}). */
  readonly drawn: boolean;
  /** A painted pixel of anything else (drawnHit). */
  readonly painted: boolean;
  /** Something drawn in front of the bowl ({@link coversBowl}). */
  readonly covered: boolean;
}

/**
 * A tap as scene 6 sees it, the bowl's drawing being the rectangle `bowl`
 * now. On its painted pixels it is the bowl's, except where something is
 * drawn in front of it. Everywhere else within the margin round the
 * rectangle, its transparent corners included, only a tap that means nothing
 * else is: bare floor or wall, no drawing and no other thing's margin.
 */
export function bowlTap(
  told: StoryTap,
  point: Point,
  bowl: Rect,
  { drawn, painted, covered }: AtBowl,
): StoryTap | undefined {
  if (drawn) {
    return covered ? undefined : { kind: 'bowl' };
  }
  const near = insideRect(padded(bowl, BOWL_TAP_MARGIN), point);
  const bare = !painted && (told.kind === 'floor' || told.kind === 'none');
  return near && bare ? { kind: 'bowl' } : undefined;
}

/** A cat this near the bowl's middle along the floor, in front of it, hides much of it. */
const HIDES = 143;

/**
 * A floor tap's point with the bowl standing on the floor: one that would
 * end a walk right in front of the bowl (hiding it) ends just behind it
 * instead, where the bowl is drawn in front of the cat.
 */
export function besideBowl(point: Point, bowl: Rect): Point {
  return hidesBowl(point, bowl) ? { x: point.x, y: BOWL_CONTACT - 1 } : point;
}

/** Whether a cat standing at `point` stands right in front of the bowl. */
function hidesBowl(point: Point, bowl: Rect): boolean {
  return point.y >= BOWL_CONTACT && Math.abs(point.x - (bowl.x + BOWL_RIM.x)) < HIDES;
}

/** A cat this near the seated companion along the floor, in front of it, hides much of it. */
const HIDES_COMPANION = 210;

/** Whether a cat standing at `point` stands right in front of the companion at `seat`. */
function hidesCompanion(point: Point, seat: Point): boolean {
  return point.y > seat.y && Math.abs(point.x - seat.x) < HIDES_COMPANION;
}

/**
 * A floor tap's point with the companion resting at `seat`: one that would
 * end a walk right in front of it (hiding it, the thing to tap) ends to the
 * side of it instead: the nearer one, or the other where `area` (the walking
 * cat's) ends first.
 */
export function besideCompanion(point: Point, seat: Point, area: Rect): Point {
  if (!hidesCompanion(point, seat)) {
    return point;
  }
  const aside = point.x - seat.x;
  const right = seat.x + HIDES_COMPANION;
  const fits = right <= area.x + area.width;
  return { x: aside >= 0 && fits ? right : seat.x - HIDES_COMPANION, y: point.y };
}

/** What no cat may come to rest in front of: the bowl (as drawn), the companion's seat. */
export interface InView {
  readonly bowl?: Rect | undefined;
  readonly seat?: Point | undefined;
}

/** Whether a cat standing at `point` hides something of `view`. */
export function hides(point: Point, { bowl, seat }: InView): boolean {
  return (
    (bowl !== undefined && hidesBowl(point, bowl)) ||
    (seat !== undefined && hidesCompanion(point, seat))
  );
}

/** A floor tap's point that hides nothing of `view` (besideCompanion, then besideBowl). */
export function besideView(point: Point, { bowl, seat }: InView, area: Rect): Point {
  const aside = seat ? besideCompanion(point, seat, area) : point;
  return bowl ? besideBowl(aside, bowl) : aside;
}

/**
 * Where a walk to `target` ends instead when its end (the spacing rule may
 * have moved it, walkTarget) would hide something of `view`: beside it, still
 * allowed by the spacing rule against the other cat at `other`; undefined
 * when there is no such place.
 */
export function clearEnd(
  target: Point,
  view: InView,
  other: Point | undefined,
  area: Rect,
): Point | undefined {
  if (!hides(target, view)) {
    return target;
  }
  const { bowl, seat } = view;
  const middle = bowl && bowl.x + BOWL_RIM.x;
  const ends: Point[] = [
    besideView(target, view, area),
    ...(seat ? [1, -1].map((side) => ({ x: seat.x + side * HIDES_COMPANION, y: target.y })) : []),
    ...(middle === undefined
      ? []
      : [1, -1].map((side) => ({ x: middle + side * HIDES, y: target.y }))),
    { x: target.x, y: area.y },
  ];
  return ends.find(
    (end) => insideRect(area, end) && !hides(end, view) && !(other && tooClose(end, other)),
  );
}

// ---------------------------------------------------------------------------
// The beat

/** Where Mrs Helenka goes in scene 6. */
export interface BowlPlaces {
  /** Where she sets the bowl down ({@link setDownSpot}). */
  readonly bowl: Point;
  /** Where she gives the companion its treat, worked out as she sets off ({@link giveSpot}). */
  readonly give: () => Point;
  /** Her place by the dresser. */
  readonly home: Point;
}

type BowlStage = 'serving' | 'waiting' | 'biting' | 'sharing' | 'giving' | 'done';

/** What Mrs Helenka does, beside the cats. */
type Serving =
  | 'reach'
  | 'lift'
  | 'to-bowl'
  | 'bending'
  | 'setting'
  | 'straighten'
  | 'to-home'
  | 'home'
  | 'to-companion'
  | 'pocket'
  | 'give'
  | 'watching';

/**
 * Scene 6 as a beat after scene 5. Mrs Helenka takes the bowl from the
 * dresser and sets it down while both cats come to their places (`gather`:
 * the companion's seat, the child's cat by the bowl's place; the companion
 * is fixed then, `companion-seated`). Once the bowl stands and both are
 * there, the companion licks its lips, the child's cat nudges the bowl, and
 * the beat waits: for a tap on the bowl (a bite), a tap on the companion
 * (sharing, at any moment: one that comes during a bite or before the bowl
 * stands is kept), or the end of the hints (sharing by itself).
 *
 * Nothing ever stands still on a missing sound; every stage ends by game
 * time or by a report the scene always gives.
 */
export class ShareBeat extends QuietBeat {
  readonly id = 'one-bowl';
  private stage: BowlStage = 'serving';
  private serving: Serving = 'reach';
  private next = Infinity;
  private companionCat: CatName | undefined;
  private gathered = false;
  private bowlSet = false;
  private left = TREATS;
  /** Taps kept for when they can be carried out: one bite, the sharing. */
  private wantBite = false;
  private wantShare = false;
  /** A pending visit can ask for sharing before departure; a later movement can replace it. */
  private shareForDoor = false;
  /** Whether the running bite has eaten its treat. */
  private bitten = false;
  /** When the child's cat gives the bowl its first nudge (once); Infinity: not due. */
  private nudgeAt = Infinity;
  private nudged = false;
  /** Every wait, however often it starts again, obeys the session's gate. */
  private readonly hints = new HintRounds(BOWL_HINTS, () => NO_TAP_REST.afterBowlWait);
  private readonly lines = new LineAsker();

  constructor(
    private readonly places: BowlPlaces,
    private readonly clips: () => BowlClips = NO_BOWL_CLIPS,
    /** Whether Mrs Helenka's change of pose has ended, however late the frames come. */
    private readonly posed: () => boolean = () => true,
  ) {
    super();
  }

  override enter(now: number): StoryEffect[] {
    this.stage = 'serving';
    this.serving = 'reach';
    this.next = now + BowlTiming.reach;
    this.companionCat = undefined;
    this.gathered = this.bowlSet = false;
    this.left = TREATS;
    this.wantBite = this.wantShare = this.shareForDoor = this.nudged = false;
    this.nudgeAt = Infinity;
    return [
      { kind: 'helenka-face', facing: 1 },
      { kind: 'helenka-pose', pose: 'pat-spot' },
    ];
  }

  override update(now: number): StoryEffect[] {
    const effects = [...this.lines.update(now), ...this.serve(now)];
    if (this.stage === 'serving' && this.ready()) {
      effects.push(...this.wait(now, true));
    }
    if (this.stage === 'waiting') {
      if (now >= this.nudgeAt) {
        this.nudgeAt = Infinity;
        effects.push({ kind: 'bowl-nudge' });
      }
      const { over, effects: hinted } = this.hints.update(now);
      effects.push(...hinted);
      if (over) {
        // No tap after the last round: the cats share by themselves.
        effects.push(...this.share());
      }
    }
    return effects;
  }

  /** The bowl stands, she is upright again and both cats are at their places. */
  private ready(): boolean {
    return this.gathered && this.bowlSet && (this.serving === 'to-home' || this.serving === 'home');
  }

  /** Mrs Helenka's part, on game time and her arrivals. */
  private serve(now: number): StoryEffect[] {
    if (now < this.next || !this.posed()) {
      return [];
    }
    switch (this.serving) {
      case 'reach':
        this.serving = 'lift';
        this.next = now + BowlTiming.lift;
        return [
          { kind: 'bowl-take' },
          { kind: 'helenka-pose', pose: 'stand' },
          // The cats have seen it: they come to their places.
          { kind: 'gather' },
        ];
      case 'lift':
        this.serving = 'to-bowl';
        this.next = Infinity;
        return [{ kind: 'helenka-walk', to: this.places.bowl, behindCats: true }];
      case 'bending':
        // Her hand is down: the bowl stands on the floor, and is heard.
        this.serving = 'setting';
        this.next = now + clipWait(BowlTiming.setting, this.clips().bowlDown, BowlWaitMax.setting);
        this.bowlSet = true;
        return [{ kind: 'bowl-set' }, { kind: 'sound', sound: 'bowl-down' }];
      case 'setting':
        this.serving = 'straighten';
        this.next = now + BowlTiming.straighten;
        return [{ kind: 'helenka-pose', pose: 'stand' }];
      case 'straighten':
        this.serving = 'to-home';
        this.next = Infinity;
        return [{ kind: 'helenka-walk', to: this.places.home, behindCats: true }];
      case 'pocket':
        this.serving = 'give';
        this.next = now + HELENKA_POSE_CHANGE;
        return [{ kind: 'helenka-pose', pose: 'give' }];
      case 'give':
        // Her hand is out: the treat falls; the companion eats it.
        this.serving = 'watching';
        this.next = Infinity;
        return [{ kind: 'treat-drop' }];
      case 'home':
        this.next = Infinity;
        return [];
      case 'to-bowl':
      case 'to-home':
      case 'to-companion':
      case 'watching':
        return [];
    }
    return [];
  }

  /** She has arrived where she was sent. */
  private arrived(now: number): StoryEffect[] {
    switch (this.serving) {
      case 'to-bowl':
        this.serving = 'bending';
        this.next = now + HELENKA_POSE_CHANGE;
        return [
          { kind: 'helenka-face', facing: -1 },
          { kind: 'helenka-pose', pose: 'bend-down' },
          { kind: 'bowl-lower' },
        ];
      case 'to-home':
        this.serving = 'home';
        this.next = Infinity;
        return [
          { kind: 'helenka-face', facing: 1 },
          { kind: 'helenka-pose', pose: 'stand' },
          // The child's cat may have eaten everything while she walked.
          ...(this.stage === 'giving' ? this.give() : []),
        ];
      case 'to-companion':
        this.serving = 'pocket';
        this.next = now + clipWait(BowlTiming.pocket, this.clips().pocket, BowlWaitMax.pocket);
        return [
          { kind: 'helenka-face', facing: -1 },
          { kind: 'helenka-pose', pose: 'pocket' },
          { kind: 'sound', sound: 'pocket' },
        ];
      case 'reach':
      case 'lift':
      case 'bending':
      case 'setting':
      case 'straighten':
      case 'home':
      case 'pocket':
      case 'give':
      case 'watching':
        return [];
    }
    return [];
  }

  /** She sets off to the companion with a treat for it. */
  private give(): StoryEffect[] {
    this.serving = 'to-companion';
    this.next = Infinity;
    return [{ kind: 'helenka-walk', to: this.places.give() }];
  }

  /** The next thing after the serving or a bite: what was tapped meanwhile, else a wait. */
  private wait(now: number, first = false): StoryEffect[] {
    if (this.wantShare || this.shareForDoor) {
      return this.share();
    }
    if (this.wantBite) {
      // A kept bite was taken before the session's gate: it is carried out
      // (NO_TAP_REST.afterBowlWait leaves room for one).
      return this.bite();
    }
    this.stage = 'waiting';
    this.hints.begin(now);
    if (!first || this.nudged) {
      return [];
    }
    this.nudged = true;
    this.nudgeAt = now + BowlTiming.nudgeAfter;
    return [{ kind: 'lick' }];
  }

  private bite(): StoryEffect[] {
    this.stage = 'biting';
    this.wantBite = this.bitten = false;
    this.nudgeAt = Infinity;
    return [...this.hints.stop(), { kind: 'bite' }];
  }

  private share(): StoryEffect[] {
    this.stage = 'sharing';
    this.wantBite = this.wantShare = this.shareForDoor = false;
    this.nudgeAt = Infinity;
    return [...this.hints.stop(), { kind: 'share' }];
  }

  override report(event: StoryReport, now: number): StoryEffect[] {
    if (event.kind === 'door-request') {
      if (this.stage === 'waiting') {
        return this.share();
      }
      this.shareForDoor ||= this.keeps();
      return [];
    }
    if (event.kind === 'door-request-ended') {
      this.shareForDoor = false;
      return [];
    }
    const hinted = this.stage === 'waiting' ? this.hints.report(event, now) : undefined;
    if (hinted) {
      return hinted;
    }
    if (event.kind === 'helenka-arrived') {
      return this.arrived(now);
    }
    if (event.kind === 'companion-seated') {
      this.companionCat = event.cat;
    }
    if (event.kind === 'gathered') {
      this.gathered = true;
    }
    if (event.kind === 'treat-eaten') {
      this.left = event.left;
      this.bitten = true;
      if (this.stage === 'sharing' && this.left === 0) {
        return this.lines.drop(now);
      }
    }
    if (event.kind === 'bite-over' && this.stage === 'biting') {
      if (this.left > 0) {
        return this.wait(now);
      }
      // All eaten: Mrs Helenka has a treat for the companion.
      this.stage = 'giving';
      this.wantBite = this.wantShare = this.shareForDoor = false;
      return this.serving === 'home' ? this.give() : [];
    }
    if (event.kind === 'eating' && this.stage === 'sharing' && event.treats >= 2) {
      // The narrator counts one pair: only where there is one for each.
      return this.lines.ask(
        { line: 'share', giveUp: BowlTiming.lineGiveUp, waitsForAudio: true },
        now,
      );
    }
    if (event.kind === 'shared' && this.stage === 'sharing') {
      this.stage = 'done';
      return this.lines.drop(now);
    }
    if (event.kind === 'companion-fed' && this.stage === 'giving' && this.serving === 'watching') {
      // She straightens up and goes back to her place.
      this.stage = 'done';
      this.serving = 'straighten';
      this.next = now + BowlTiming.straighten;
      return [{ kind: 'helenka-pose', pose: 'stand' }];
    }
    return event.kind === 'line-answer' ? this.lines.report(event, now) : [];
  }

  /** The companion, once it has been fixed (it is called to its seat). */
  companion(): CatName | undefined {
    return this.companionCat;
  }

  override handlesTap(tap: StoryTap): boolean {
    return (
      tap.kind === 'helenka' ||
      (this.stage !== 'done' &&
        (tap.kind === 'bowl' || (tap.kind === 'cat' && tap.cat === this.companionCat)))
    );
  }

  override tap(tap: StoryTap, now: number): StoryEffect[] {
    if (tap.kind === 'helenka') {
      return helenkaAnswers();
    }
    const companion = this.companionCat;
    if (tap.kind === 'cat' && tap.cat === companion) {
      if (this.stage === 'waiting') {
        return [{ kind: 'cat-voice', cat: companion }, ...this.share()];
      }
      // Kept: it starts as soon as it can.
      const kept = this.keeps();
      this.wantShare ||= kept;
      return [...keptTap(kept, 'child'), { kind: 'cat-voice', cat: companion }];
    }
    if (tap.kind !== 'bowl') {
      return [];
    }
    if (this.stage === 'waiting') {
      // Past the session's gate the tap is only heard: the cats share by
      // themselves, as with no tap (keptTap's rule).
      if (this.hints.pastGate(now)) {
        return companion ? [{ kind: 'cat-voice', cat: otherCat(companion) }] : [];
      }
      return this.bite();
    }
    // With the sharing kept already the bowl is eaten empty anyway: no bite
    // comes before it; past the session's gate no bite is taken any more.
    // Refused, the tap is only heard and keeps nothing.
    const kept = this.keeps() && !this.wantShare && !this.hints.pastGate(now);
    this.wantBite ||= kept;
    const heard: StoryEffect[] = companion ? [{ kind: 'cat-voice', cat: otherCat(companion) }] : [];
    return [...keptTap(kept, 'child'), ...heard];
  }

  /**
   * Whether a tap now is kept for later: before the wait, and during a bite
   * that leaves a treat. With nothing left after it there is nothing to ask
   * for: the tap is heard and changes nothing.
   */
  private keeps(): boolean {
    const after = this.left - (this.bitten ? 0 : 1);
    return this.stage === 'serving' || (this.stage === 'biting' && after > 0);
  }

  /** A kept bite or sharing comes next: newer walks wait until it is over. */
  owesStep(): boolean {
    return this.wantBite || this.wantShare || this.shareForDoor;
  }

  /** What has happened so far, for tests. */
  progress(): { readonly stage: BowlStage; readonly serving: Serving; readonly left: number } {
    return { stage: this.stage, serving: this.serving, left: this.left };
  }

  done(_now: number): boolean {
    return this.stage === 'done' && this.serving === 'home';
  }
}
