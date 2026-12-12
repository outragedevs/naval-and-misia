/**
 * Scene 3, sun and gust, and scene 4, comforting (docs/scenario-preview-1.md,
 * sections 3 and 4): pure rules as story beats (src/game/story.ts). No Phaser
 * imports; RoomScene only plays out what these ask for.
 *
 * Scene 3 plays by itself once Mrs Helenka wears her glasses: she is
 * delighted, walks to the cats and strokes them, walks to the window and
 * reaches up; the curtains open, the window opens, the light turns sunny and
 * the sun patch appears. She walks back to her place, a gust tugs the
 * curtain, and the companion (the cat the child does not play at that
 * moment) is startled and hides in the cardboard box.
 *
 * Scene 4 waits for one tap on the box (or on the companion in it): the
 * child's cat walks over, lies down beside the box and purrs; the companion
 * comes out and gives it a head bump, and free play goes on in the sunny
 * room. Hints come while the child does not tap, as in scene 2 (hints.ts);
 * after two full rounds the comforting starts by itself.
 */
import type { CatName, RoomLayout } from './art';
import { GlassesTiming, STEP_ROW, type Stance } from './glasses';
import { farHand, helenkaRow, HELENKA_POSE_CHANGE, type HelenkaArt } from './helenka';
import { HINT_TIMING, HintRounds, longestHintWait, type HintPlan } from './hints';
import { NO_TAP_REST } from './session';
import type { Rect } from './layout';
import {
  clampToRect,
  FLOOR_TOP,
  HEADBUMP_PRESS,
  MIN_CAT_GAP,
  rigAnchor,
  SAME_ROW,
  tooClose,
  walkRoute,
  walkTarget,
  type Point,
  type WalkRoute,
} from './play';
import { frontProps, insideRect, padded, propRect } from './props';
import {
  headLooks,
  IDENTITY,
  invert,
  multiply,
  resolvePose,
  transformPoint,
  worldMatrices,
  type Matrix,
  type PoseState,
  type Rig,
} from './rig';
import {
  helenkaAnswers,
  QuietBeat,
  type ComfortHint,
  type StoryEffect,
  type StoryReport,
  type StoryTap,
} from './story';

// ---------------------------------------------------------------------------
// Timing

/** All timing of scene 3, in milliseconds of game time. */
export const SunTiming = {
  /**
   * How long she stays delighted at her glasses (scene 2 ends with her
   * `delighted` pose and hum) before she walks to the cats.
   */
  delighted: GlassesTiming.delighted,
  /** Bent down by the cats, stroking them (`bend-down` stands in for patting). */
  stroke: 2_600,
  /** Straightening up from bending down before she walks on (as in her search). */
  straighten: 900,
  /** Reaching up at the window before the curtains move. */
  reachUp: 800,
  /** From the curtains opening until the window opens. */
  curtainsToWindow: 1_000,
  /** From the window opening (the light starts to change) until she lowers her arms. */
  lowerArms: 1_400,
  /** Back at her place: this long until the gust comes. */
  gustAfter: 1_200,
} as const;

/**
 * How long scene 3's sounds are heard as the scene plays them, in
 * milliseconds of their decoded clips (gameSound.heardLength); undefined
 * while audio does not run or a file is not decoded. A stage that waits for
 * a sound to end waits {@link clipWait}: never on audio itself.
 */
export interface SunClips {
  /** Her delighted hum (`hum-helenka-delighted`), which scene 2 ends with. */
  readonly delighted: number | undefined;
  /** The curtains drawn open (`obj-curtains`). */
  readonly curtains: number | undefined;
  /** The window opened (`obj-window`, from its latch click). */
  readonly window: number | undefined;
}

/** No clip known: every stage keeps its fixed timing (no audio). */
export const NO_CLIPS = (): SunClips => ({
  delighted: undefined,
  curtains: undefined,
  window: undefined,
});

/**
 * The longest a stage waits for its sound to end, in milliseconds: a clip
 * longer than this (a damaged or replaced file) never holds the scene.
 */
export const SunWaitMax = {
  delighted: 6_000,
  curtainsToWindow: 3_000,
  lowerArms: 4_000,
  gust: 3_000,
  tremble: 1_800,
} as const;

/**
 * How long a stage that ends with a sound lasts: the fixed timing without
 * a known clip (no audio), else as long as the clip, never shorter than the
 * fixed timing and never longer than `max`.
 */
export function clipWait(fixed: number, clip: number | undefined, max: number): number {
  return clip === undefined ? fixed : Math.min(max, Math.max(fixed, clip));
}

/** How the scene plays out scene 3's changes, in milliseconds of game time. */
export const SunShow = {
  /** The closed curtains cross-fade into the open ones. */
  curtains: 700,
  /** The closed window sash cross-fades into the ajar one. */
  window: 500,
  /** The dim light cross-fades into the sunny one; the sun patch fades in with it. */
  light: 1_600,
  /** The gust tugs the open curtain: out and back, twice. */
  gust: 1_100,
  /** The companion's start, held in `scared` before it runs (with `cat-startled`). */
  startle: 600,
} as const;

/** All timing of scene 4, in milliseconds of game time. */
export const ComfortTiming = {
  /** The hints: the model and numbers of scene 2 (hints.ts). */
  ...HINT_TIMING,
  /** The child's cat lies beside the box and purrs this long before the companion comes out. */
  lie: 2_800,
  /**
   * While the finger that tapped the box stays down, the purr goes on (and
   * plays deeper) up to this much longer; never required.
   */
  holdLonger: 3_000,
  /** Getting up from lying before the head bump. */
  getUp: 300,
  /** Both cats happy after the head bump, before free play goes on. */
  happy: 1_300,
} as const;

/** Scene 4's hints as the shared hint model runs them (hints.ts). */
export const COMFORT_HINTS: HintPlan<ComfortHint> = {
  order: ['tremble', 'box-look', 'scared-line'],
  narrator: 'scared-line',
  timing: ComfortTiming,
};

/**
 * The longest scene 4 waits for a tap on the box before the comforting
 * starts by itself, in play time (every hint given up as late as it may be).
 */
export function longestComfortWait(): number {
  return longestHintWait(COMFORT_HINTS);
}

// ---------------------------------------------------------------------------
// Where things are

/** The middle of the window (its sash drawing). */
export function windowMiddle(layout: RoomLayout): number {
  const sash = propRect(layout, 'window-sash-closed');
  return sash.x + sash.width / 2;
}

/**
 * The handle of the window's right casement where it stands open, relative
 * to the sash drawing's top left corner: the small brown bar on the open
 * casement's free edge in art/room/props/window-sash-ajar.svg
 * (`rect x=277 y=169 width=12 height=6`), at its middle.
 */
export const SASH_HANDLE: Point = { x: 283, y: 172 };

/** The open casement's handle in art coordinates (see {@link SASH_HANDLE}). */
export function windowHandle(layout: RoomLayout): Point {
  const sash = propRect(layout, 'window-sash-ajar');
  return { x: sash.x + SASH_HANDLE.x, y: sash.y + SASH_HANDLE.y };
}

/**
 * Where Mrs Helenka stands to open the window: on her row, so that her
 * raised hand in `reach-up` (the far one; the near one stays low, by her
 * chest), facing right, holds the handle of the casement as it opens.
 */
export function windowSpot(layout: RoomLayout, art: HelenkaArt): Point {
  const hand = farHand(art, 'reach-up');
  return { x: windowHandle(layout).x - hand.x, y: helenkaRow(frontProps(layout)) };
}

/** A cat as scene 3 sees it when she walks over to stroke the cats. */
export interface CatPlace {
  readonly name: CatName;
  /** Where it is (where it will be, while it walks). */
  readonly at: Point;
  /** The way it faces (1: right). */
  readonly facing: 1 | -1;
  /** On the floor (not on the windowsill or in the air). */
  readonly onFloor: boolean;
  /**
   * Its rig and the pose it is drawn in. Left out: standing, as her stance
   * is planned for (a cat resting on the floor stands up as she arrives).
   */
  readonly drawn?: { readonly rig: Rig; readonly pose: PoseState };
}

/**
 * A cat's back as drawn in `stand`, relative to its anchor with the cat
 * facing right (mirrored when it faces left): the stretch of its back
 * between the hind legs and the shoulders (`from` to `to` along the floor,
 * negative: behind the anchor, towards the tail) and the highest point of
 * its fur line there (`top`, negative: above the ground line). Measured on
 * the exported art (the painted pixels of art/cats/export/<cat>/parts in
 * `stand`), checked by src/game/stroke.test.ts.
 */
export interface CatBack {
  readonly from: number;
  readonly to: number;
  readonly top: number;
}

export const CAT_BACK: Readonly<Record<CatName, CatBack>> = {
  naval: { from: -65, to: -25, top: -139 },
  misia: { from: -55, to: -15, top: -98 },
};

/**
 * Her hand counts as on a cat's back when its holding point is over the
 * back's stretch and at most this far above its top fur line (the hand is
 * drawn round that point, so its lower half lies on the fur)...
 */
export const BACK_ABOVE = 14;

/** ...or at most this far below it (on the fur, still showing over the back). */
export const BACK_BELOW = 34;

/** Where her hand aims: this far below the back's top fur line. */
export const BACK_AIM = 12;

/** The part that carries a cat's back. */
const BACK_PART = 'torso';

/**
 * Takes points near a cat (relative to its anchor, the cat facing right) to
 * where they lie on the standing cat: its torso, which carries the back, is
 * moved from how `pose` draws it to how `stand` does. So the one measured
 * {@link CAT_BACK} holds in every pose and between two of them.
 */
function toStanding(name: CatName, rig: Rig, pose: PoseState): Matrix | undefined {
  const [x, y] = rigAnchor(name, rig);
  const drawn = worldMatrices(rig, pose)[BACK_PART];
  const standing = worldMatrices(rig, resolvePose(rig, { parts: {}, eyes: pose.eyes }))[BACK_PART];
  const inverse = drawn && invert(drawn);
  return inverse && standing
    ? multiply([1, 0, 0, 1, -x, -y], multiply(multiply(standing, inverse), [1, 0, 0, 1, x, y]))
    : undefined;
}

/**
 * Whether a hand (its holding point, in art coordinates) lies on a cat's
 * back, in both axes, in the pose the cat is drawn in: the back's fur (from
 * {@link BACK_AIM} below its top line on it is fur all along) is at the
 * point itself or straight below it, as far as the hand reaches down to it.
 * Never on one curled up asleep: its head lies over its back.
 */
export function onBack(cat: CatPlace, hand: Point): boolean {
  const { name, drawn, facing } = cat;
  if (!cat.onFloor || (drawn && headLooks(drawn.rig, drawn.pose, facing) !== facing)) {
    return false;
  }
  const back = CAT_BACK[name];
  const matrix = drawn ? toStanding(name, drawn.rig, drawn.pose) : IDENTITY;
  if (!matrix) {
    return false;
  }
  for (let down = 0; down <= BACK_ABOVE + BACK_AIM; down += 1) {
    const [along, up] = transformPoint(matrix, [
      (hand.x - cat.at.x) * facing,
      hand.y - cat.at.y + down,
    ]);
    if (
      along >= back.from &&
      along <= back.to &&
      up >= back.top + BACK_AIM &&
      up <= back.top + BACK_BELOW
    ) {
      return true;
    }
  }
  return false;
}

/** Her two hands in `bend-down`, relative to her anchor, facing right (nearHand, farHand). */
export interface StrokeHands {
  readonly near: Point;
  readonly far: Point;
}

/**
 * How far her drawing reaches either side of her anchor, facing right, in
 * the poses she shows while she goes to the cats and strokes them (`stand`,
 * both walking poses, `bend-down`): `back` behind her, `front` in front (her
 * head leaning over in `bend-down`). Measured on her painted pixels, checked
 * by src/game/stroke.test.ts. Her whole drawing stays on the stage.
 */
export const HELENKA_STROKE_EXTENT = { back: 122, front: 252 } as const;

/**
 * How far her body reaches either side of her anchor at a cat's height (up
 * to 250 above her ground line), facing right, in the same poses: her
 * skirt, body and head leaning over in `bend-down`, not her arms. A cat
 * behind her inside it would be hidden. Measured on her painted pixels,
 * checked by src/game/stroke.test.ts.
 */
export const HELENKA_BODY = { back: 114, front: 226 } as const;

/**
 * How far her drawing reaches either side of her anchor at the height of a
 * cat on the windowsill (more than 240 above her ground line), facing
 * right, bent down: her head and shoulders leaning forward. Drawn in front
 * of the windowsill, she hides a cat sitting there behind this. Measured on
 * her painted pixels in `bend-down`, checked by src/game/stroke.test.ts.
 */
export const HELENKA_LEAN = { back: 12, front: 252 } as const;

/** Whether a cat is up on the windowsill (or on its way there): off the floor, above it. */
function perched(cat: CatPlace): boolean {
  return !cat.onFloor && cat.at.y < FLOOR_TOP;
}

/**
 * Whether her leaning head and shoulders, standing at `at` and facing
 * `facing`, would hide a cat on the windowsill: they cover more than half
 * of its width (`reach`: its half width).
 */
function hidesPerched(cat: CatPlace, reach: number, at: Point, facing: 1 | -1): boolean {
  const left = facing === 1 ? at.x - HELENKA_LEAN.back : at.x - HELENKA_LEAN.front;
  const right = facing === 1 ? at.x + HELENKA_LEAN.front : at.x + HELENKA_LEAN.back;
  const covered = Math.min(right, cat.at.x + reach) - Math.max(left, cat.at.x - reach);
  return covered > reach;
}

/** Where she stands to stroke, the way she faces there, and the cats her hands reach there. */
export interface StrokePlan {
  readonly at: Point;
  readonly facing: 1 | -1;
  /** The cats one of her hands lands on, as planned (the child's cat first). */
  readonly stroked: readonly CatName[];
}

/**
 * The steps, in art units, at which strokeSpot tries where along a cat's
 * back her hand lands and how deep she stands, when the first stance would
 * hide the other cat.
 */
const STANCE_STEP = { along: 5, depth: 4 } as const;

/** `from`, `to` and the values `step` apart between them. */
function steps(from: number, to: number, step: number): number[] {
  const values = [to];
  for (let value = from; value < to; value += step) {
    values.push(value);
  }
  return values;
}

/** How far her ground line stays behind the cat she strokes, so she is drawn behind it. */
const BEHIND_CAT = 1;

/**
 * Where she walks to stroke the cats, and the way she faces there: placed
 * so that one of her hands (`hands`, in `bend-down`) lands on a cat's back
 * ({@link onBack}), in both axes. She strokes one cat: the child's cat
 * (`active`) when it is on the floor and she can reach it, else the other.
 *
 * - Depth: from her row (`row`, behind every cat) she steps forward as far
 *   as the hand needs (a cat further forward, nearer the viewer, has its
 *   back lower), but always stays behind that cat, so it is drawn in front
 *   of her and she never stands on it.
 * - Side: she prefers the cat's tail side (she faces the way it faces, her
 *   hand comes down on its back, not over its face), then its head side;
 *   the near hand before the far one (it is drawn in front of her).
 * - Her whole drawing stays on `stage` ({@link HELENKA_STROKE_EXTENT}), and
 *   she never stands in front of the other cat where her body would hide
 *   it ({@link HELENKA_BODY}; `reaches`: each cat's half width, catReach),
 *   nor where her leaning head and shoulders would hide a cat on the
 *   windowsill ({@link HELENKA_LEAN}; such a cat is never stroked).
 * - No cat on the floor (one up on the windowsill, the other in the air):
 *   she goes to `fallbackX` (below the window) on her row and strokes
 *   nobody. No stance reaches a cat on the floor (only when the other cat
 *   blocks every one of them, see stroke.test.ts): she goes to the child's cat
 *   on her row as near as she can and may stroke nobody.
 *
 * Wherever the cats are, she gets there: the story never waits for them, so
 * the scene checks again on her arrival which cats her hands reach
 * ({@link strokedCats}).
 */
export function strokeSpot(
  cats: readonly CatPlace[],
  active: CatName,
  row: number,
  stage: Rect,
  fallbackX: number,
  hands: StrokeHands,
  reaches: Readonly<Record<CatName, number>>,
): StrokePlan {
  const { back, front } = HELENKA_STROKE_EXTENT;
  // Where her anchor may stand, facing `facing`, with her whole drawing on the stage.
  const span = (facing: 1 | -1): { min: number; max: number } =>
    facing === 1
      ? { min: stage.x + back, max: stage.x + stage.width - front }
      : { min: stage.x + front, max: stage.x + stage.width - back };
  const floor = cats.filter((cat) => cat.onFloor);
  const ordered = [...floor].sort((a, b) => Number(b.name === active) - Number(a.name === active));
  // A cat on the windowsill is never stroked, but must stay in view.
  const up = cats.filter(perched);
  const hidesUp = (at: Point, facing: 1 | -1): boolean =>
    up.some((cat) => hidesPerched(cat, reaches[cat.name], at, facing));
  // She would hide `cat` standing at `at`: it is behind her and under her body.
  const hides = (cat: CatPlace, at: Point, facing: 1 | -1): boolean => {
    const left = facing === 1 ? at.x - HELENKA_BODY.back : at.x - HELENKA_BODY.front;
    const right = facing === 1 ? at.x + HELENKA_BODY.front : at.x + HELENKA_BODY.back;
    const half = reaches[cat.name];
    return cat.at.y < at.y && cat.at.x + half > left && cat.at.x - half < right;
  };
  for (const target of ordered) {
    const others = floor.filter((cat) => cat !== target);
    const spot = CAT_BACK[target.name];
    const middle = (spot.from + spot.to) / 2;
    for (const facing of [target.facing, target.facing === 1 ? -1 : 1] as const) {
      for (const hand of [hands.near, hands.far]) {
        const { min, max } = span(facing);
        const ideal = target.at.y + spot.top + BACK_AIM - hand.y;
        const lowest = Math.max(row, target.at.y + spot.top - BACK_ABOVE - hand.y);
        const highest = Math.min(
          target.at.y - BEHIND_CAT,
          target.at.y + spot.top + BACK_BELOW - hand.y,
        );
        if (lowest > highest) {
          continue;
        }
        // Where along its back the hand may land: the middle first, then
        // the point a wall leaves her, then every few units of the stretch.
        const toAlong = (x: number): number => (x + facing * hand.x - target.at.x) * target.facing;
        const fromAlong = (along: number): number =>
          target.at.x + target.facing * along - facing * hand.x;
        const byWall = toAlong(Math.min(max, Math.max(min, fromAlong(middle))));
        const alongs = [middle, byWall, ...steps(spot.from, spot.to, STANCE_STEP.along)].sort(
          (a, b) => Math.abs(a - middle) - Math.abs(b - middle),
        );
        // How deep she stands: as the hand aims first, then nearer and further.
        const aimed = Math.min(highest, Math.max(lowest, ideal));
        const depths = [aimed, ...steps(lowest, highest, STANCE_STEP.depth)].sort(
          (a, b) => Math.abs(a - aimed) - Math.abs(b - aimed),
        );
        for (const along of alongs) {
          const x = fromAlong(along);
          if (along < spot.from || along > spot.to || x < min - 0.001 || x > max + 0.001) {
            continue;
          }
          for (const y of depths) {
            const at = { x, y };
            if (others.some((cat) => hides(cat, at, facing)) || hidesUp(at, facing)) {
              continue;
            }
            return { at, facing, stroked: strokedCats(floor, at, facing, hands, active) };
          }
        }
      }
    }
  }
  const target = ordered[0];
  if (!target) {
    const x = Math.min(stage.x + stage.width - front, Math.max(stage.x + back, fallbackX));
    return { at: { x, y: row }, facing: 1, stroked: [] };
  }
  // No stance reaches a cat without hiding the other one: as near as she
  // can on her row, still never hiding a cat on the windowsill.
  const preferred: 1 | -1 = target.at.x >= stage.x + stage.width / 2 ? 1 : -1;
  const near = (facing: 1 | -1): Point => {
    const { min, max } = span(facing);
    const wanted = target.at.x - facing * hands.near.x;
    // Nearest first, stepping away until her lean leaves the windowsill cat in view.
    for (let shift = 0; shift <= stage.width; shift += 10) {
      for (const x of [wanted - shift, wanted + shift]) {
        const at = { x: Math.min(max, Math.max(min, x)), y: row };
        if (!hidesUp(at, facing)) {
          return at;
        }
      }
    }
    return { x: Math.min(max, Math.max(min, wanted)), y: row };
  };
  const options = [preferred, preferred === 1 ? -1 : 1] as const;
  const [first, second] = options.map((facing) => ({ facing, at: near(facing) }));
  const pick =
    first && second && Math.abs(second.at.x - target.at.x) < Math.abs(first.at.x - target.at.x)
      ? second
      : (first ?? { facing: preferred, at: { x: target.at.x, y: row } });
  return {
    at: pick.at,
    facing: pick.facing,
    stroked: strokedCats(floor, pick.at, pick.facing, hands, active),
  };
}

/** Where one of her hands is, standing at `at` and facing `facing`, in art coordinates. */
function handAt(at: Point, facing: 1 | -1, hand: Point): Point {
  return { x: at.x + facing * hand.x, y: at.y + hand.y };
}

/**
 * The cats one of her hands lands on (on its back, in both axes,
 * {@link onBack}), standing at `at` and facing `facing` in `bend-down`; the
 * child's cat (`active`) first.
 */
export function strokedCats(
  cats: readonly CatPlace[],
  at: Point,
  facing: 1 | -1,
  hands: StrokeHands,
  active: CatName,
): CatName[] {
  const near = handAt(at, facing, hands.near);
  const far = handAt(at, facing, hands.far);
  return cats
    .filter((cat) => onBack(cat, near) || onBack(cat, far))
    .map((cat) => cat.name)
    .sort((a, b) => Number(b === active) - Number(a === active));
}

/** How far around the box (and its front edge) a tap still counts as a tap on the box. */
export const BOX_TAP_MARGIN = 44;

/**
 * Where a tap counts as a tap on the box in scene 4: the box and its front
 * edge with a generous margin for a small finger.
 */
export function boxZone(layout: RoomLayout): Rect {
  const box = propRect(layout, 'box');
  const front = propRect(layout, 'box-front');
  const x = Math.min(box.x, front.x);
  const y = Math.min(box.y, front.y);
  const right = Math.max(box.x + box.width, front.x + front.width);
  const bottom = Math.max(box.y + box.height, front.y + front.height);
  return padded({ x, y, width: right - x, height: bottom - y }, BOX_TAP_MARGIN);
}

/**
 * A tap as scene 4 sees it: inside the {@link boxZone}, a tap on the box
 * itself, on bare floor or wall, or on nothing is `box`; a tap on a cat
 * (the companion hiding in the box is answered by the beat), Mrs Helenka or
 * another toy stays what it hit. A tap already taken as `dresser` stays so.
 */
export function boxTap(told: StoryTap, point: Point, zone: Rect): StoryTap {
  const inside =
    point.x >= zone.x &&
    point.x <= zone.x + zone.width &&
    point.y >= zone.y &&
    point.y <= zone.y + zone.height;
  const onBox =
    told.kind === 'none' || told.kind === 'floor' || (told.kind === 'prop' && told.prop === 'box');
  return inside && onBox ? { kind: 'box' } : told;
}

/**
 * Where the hiding cat's anchor (its feet) is while it sits in the box:
 * inside the open side, on the box's floor behind its front edge, placed so
 * its crouched (`scared`) drawing, facing the room, sits as much inside the
 * opening as it can (Naval is bigger than the opening: his ears and back
 * show over its top and left edge; see BOX_SEAT_SHARE). Never so near the
 * floor's first row that the spacing rule would see it there: the floor
 * rules leave it alone (as `tooClose` and the walks' clearance measure).
 */
export function boxSeat(layout: RoomLayout, cat: CatName): Point {
  const box = propRect(layout, 'box');
  const front = propRect(layout, 'box-front');
  return {
    x: box.x + box.width * BOX_SEAT_SHARE[cat],
    y: Math.min(front.y + front.height * 0.6, FLOOR_TOP - SAME_ROW - 1),
  };
}

/**
 * How far along the box's width each cat's anchor is while it hides there:
 * measured on the exported `scared` pose, so its drawing is centred on the
 * box's opening.
 */
const BOX_SEAT_SHARE: Readonly<Record<CatName, number>> = { naval: 0.46, misia: 0.36 };

/**
 * How far along its row from {@link boxLaunch} the companion may jump into
 * the box from, when the launch spot itself is taken (the other cat stands
 * or reacts there): a short hop still reads as jumping in, a long sideways
 * jump does not. Anything further and it waits for the other cat to make
 * room (planStep's escalation).
 */
export const BOX_LAUNCH_NEAR = 40;

/**
 * How far the jump into the box and out of it rises: high enough that the
 * paws clear the box's rim both ways ({@link behindRim}; sun.test.ts).
 */
export const BOX_JUMP_LIFT = 70;

/** A hop from a deeper row needs more lift to clear the rim before crossing it. */
export function boxJumpLift(start: Point, target: Point, rim: number): number {
  const near = Math.min(start.y, target.y);
  const far = Math.max(start.y, target.y);
  // At a quarter of the arc measured from the box, jumpPoint raises the paws by ¾ of the lift.
  return Math.max(BOX_JUMP_LIFT, (near + (far - near) / 4 - rim + 4) / 0.75);
}

/** The box's rim: the top of its front edge (`box-front`). */
export function boxRim(layout: RoomLayout): number {
  return propRect(layout, 'box-front').y;
}

/**
 * Whether a cat jumping into the box (`into`) or out of it is drawn behind
 * the box's front edge now, given whether it was `before`: it changes sides
 * only while its paws (`pawsY`) are above the `rim`, where the two do not
 * overlap. So coming out it stays behind the cardboard until it clears the
 * rim, and going in it stays in front of it until then.
 */
export function behindRim(before: boolean, into: boolean, pawsY: number, rim: number): boolean {
  return pawsY <= rim ? into : before;
}

/**
 * Where the companion jumps into the box from, and lands when it comes out:
 * on the floor's front row right in front of the box, facing it, kept inside
 * its walk area. A `free` stance whose fallback spots (`allowed`) stay on
 * that row within {@link BOX_LAUNCH_NEAR} of it.
 */
export function boxLaunch(layout: RoomLayout, area: Rect): Stance {
  const box = propRect(layout, 'box');
  const at = clampToRect({ x: box.x + box.width / 2, y: STEP_ROW }, area);
  return {
    at,
    facing: -1,
    allowed: (spot) => spot.y === at.y && Math.abs(spot.x - at.x) <= BOX_LAUNCH_NEAR,
  };
}

/** A little extra space beyond the cats' row separation for a hop around the companion. */
const BOX_ROW_CLEARANCE = SAME_ROW + 6;
/** A roof jump can take off beside the cardboard when the front is blocked. */
const ROOF_SIDE_REACH = 320;

/**
 * An optional hop uses the same spot as the story, or a nearby spot that
 * leaves the other cat where it is. If the companion is still standing
 * in front of the box, check the clear rows on either side of it.
 */
export function boxApproach(
  from: Point,
  launch: Point,
  other: Point | undefined,
  area: Rect,
  roof?: Point,
): WalkRoute | undefined {
  const obstacles = other ? [other] : [];
  const rows = other
    ? [
        launch.y,
        clampToRect({ x: launch.x, y: other.y + BOX_ROW_CLEARANCE }, area).y,
        clampToRect({ x: launch.x, y: other.y - BOX_ROW_CLEARANCE }, area).y,
      ]
    : [launch.y];
  const approach = (columns: readonly number[]): WalkRoute | undefined => {
    for (const y of rows) {
      for (const x of columns) {
        const target = { x, y };
        if (insideRect(area, target) && (!other || !tooClose(target, other))) {
          const route = walkRoute(from, target, obstacles, area);
          if (route.reached) {
            return route;
          }
        }
      }
    }
    return undefined;
  };
  const front = approach(
    [0, 20, -20, BOX_LAUNCH_NEAR, -BOX_LAUNCH_NEAR].map((dx) => launch.x + dx),
  );
  if (front || !roof || !other) {
    return front;
  }
  const sideColumns = (gap: number): number[] =>
    [other.x - gap, other.x + gap]
      .filter((x) => Math.abs(x - roof.x) <= ROOF_SIDE_REACH)
      .sort((a, b) => Math.abs(a - from.x) - Math.abs(b - from.x));
  return approach(sideColumns(MIN_CAT_GAP + 16)) ?? approach(sideColumns(MIN_CAT_GAP));
}

/** A free-play hop out prefers landing directly in front, on a clear row. */
export function boxLanding(
  from: Point,
  launch: Point,
  other: Point | undefined,
  area: Rect,
): Point | undefined {
  if (!other || !tooClose(launch, other)) {
    return launch;
  }
  const nearer = { x: launch.x, y: other.y + BOX_ROW_CLEARANCE };
  if (insideRect(area, nearer)) {
    return nearer;
  }
  return walkTarget(launch, from, other, area);
}

/**
 * Where the child's cat lies down beside the box to comfort the companion:
 * on the front row, right of where the companion will land when it comes
 * out ({@link boxLaunch}), by `gap` (the anchor distance at which their
 * heads touch in the head bump, `HEADBUMP_PRESS` pressed in, never less than
 * the spacing rule), facing the box. Kept inside its walk area.
 */
export function comfortStance(landing: Point, gap: number, area: Rect): Stance {
  const at = clampToRect(
    { x: landing.x + Math.max(MIN_CAT_GAP, gap - HEADBUMP_PRESS), y: landing.y },
    area,
  );
  return { at, facing: -1 };
}

/**
 * One press of a finger (or mouse button): its pointer's id, the moment it
 * went down and which button it was (`MouseEvent.button`: 0 the primary
 * button, also for a finger or a pen).
 */
export interface Press {
  readonly id: number;
  readonly downTime: number;
  readonly button: number;
}

/** A pointer as it is now. */
export interface PointerNow {
  readonly id: number;
  readonly downTime: number;
  readonly isDown: boolean;
  /** Its last press ended in a cancellation (a touch the system took away). */
  readonly canceled: boolean;
  /**
   * The buttons held now (`MouseEvent.buttons`: 1 primary, 2 secondary, 4
   * middle, 8 and 16 the side buttons; 1 while a finger touches).
   */
  readonly buttons: number;
}

/** The `MouseEvent.buttons` bit of a `MouseEvent.button` (the middle and secondary buttons swap places). */
function buttonBit(button: number): number {
  if (button === 1) {
    return 4;
  }
  if (button === 2) {
    return 2;
  }
  return 1 << button;
}

/**
 * Whether the press that tapped the box (`press`) is still held: the same
 * pointer, down since that very moment, neither released nor cancelled in
 * between, and its own button still among the buttons held. A pointer
 * object may be reused for a later press elsewhere (another `downTime`),
 * and a mouse keeps one pointer down while any button is: releasing the
 * button that tapped while another one stays down ends the press too.
 */
export function stillPressed(press: Press, now: PointerNow): boolean {
  return (
    now.id === press.id &&
    now.downTime === press.downTime &&
    now.isDown &&
    !now.canceled &&
    (now.buttons & buttonBit(press.button)) !== 0
  );
}

/**
 * The press that tapped the box, from its tap until its release (scene 4):
 * whether it still holds the purr deep. A mouse keeps one pointer down,
 * with the same `downTime`, while any of its buttons is: so the release of
 * the press's own button (its pointer-up, `released`) ends it for good, and
 * a later press of that button, made while another one stayed down, never
 * counts as the same press.
 */
export class HeldPress {
  private ended = false;

  constructor(readonly press: Press) {}

  /**
   * A button of a pointer went up (`button`: MouseEvent.button, 0 for a
   * finger): whether this release ended the press just now (its own button,
   * the first time), so the purr can settle at once instead of at its next check.
   */
  released(up: { readonly id: number; readonly button: number }): boolean {
    if (this.ended || up.id !== this.press.id || up.button !== this.press.button) {
      return false;
    }
    this.ended = true;
    return true;
  }

  /** Whether the press is still held, as the pointer is now. */
  held(now: PointerNow): boolean {
    return !this.ended && stillPressed(this.press, now);
  }
}

// ---------------------------------------------------------------------------
// Scene 3: sun and gust

/** Where Mrs Helenka goes in scene 3, worked out when she sets off. */
export interface SunPlaces {
  /** Beside the cats, to stroke them, worked out as she sets off (see {@link strokeSpot}). */
  readonly stroke: () => { readonly at: Point; readonly facing: 1 | -1 };
  /**
   * The cats one of her hands lies on now, where she stands bent down
   * (strokedCats on the cats as they are now): asked the moment her hand
   * comes down, since a cat may walk off while she bends.
   */
  readonly strokes: () => readonly CatName[];
  /** Below the window, to open it (see {@link windowSpot}). */
  readonly window: Point;
  /** Back at her place by the dresser. */
  readonly home: Point;
}

type SunStage =
  | 'delighted'
  | 'to-cats'
  | 'bending'
  | 'stroking'
  | 'straighten'
  | 'to-window'
  | 'reaching'
  | 'curtains'
  | 'window'
  | 'lowering'
  | 'to-home'
  | 'gust-wait'
  | 'hiding'
  | 'done';

/**
 * Scene 3 as a beat after scene 2. Plays by itself, on game time and her
 * arrivals only (never on a sound, so it runs the same without audio), and
 * never waits for the cats: they may play meanwhile (taps on them are free
 * play's until the gust). At the gust the companion is fixed: the cat the
 * child does not play at that moment, named by the scene's
 * `companion-hiding` report; from then on a tap on it is answered with its
 * voice only. Done once it sits in the box (`companion-hidden`).
 */
export class SunBeat extends QuietBeat {
  readonly id = 'sun-and-gust';
  private stage: SunStage = 'delighted';
  private next = Infinity;
  private hider: CatName | undefined;
  /** The way she faces to stroke, fixed with her stance as she sets off to the cats. */
  private strokeFacing: 1 | -1 = 1;
  /** Her strokes are heard: from her hand coming down on a cat until they fade. */
  private stroking = false;

  constructor(
    private readonly places: SunPlaces,
    private readonly clips: () => SunClips = NO_CLIPS,
  ) {
    super();
  }

  override enter(now: number): StoryEffect[] {
    this.stage = 'delighted';
    this.hider = undefined;
    this.stroking = false;
    // Delighted while her delighted hum lasts, so the tender hum at the
    // cats never cuts it short.
    this.next = now + clipWait(SunTiming.delighted, this.clips().delighted, SunWaitMax.delighted);
    // Delighted at her glasses: the pose scene 2 ended with, held on.
    return [{ kind: 'helenka-pose', pose: 'delighted' }];
  }

  override update(now: number): StoryEffect[] {
    if (now < this.next) {
      // While she strokes, a cat may walk away from under her hand (it is
      // never held): the strokes fade then, once.
      if (this.stage === 'stroking' && this.stroking && this.places.strokes().length === 0) {
        this.stroking = false;
        return [{ kind: 'sound-end', sound: 'stroke' }];
      }
      return [];
    }
    switch (this.stage) {
      case 'delighted': {
        this.stage = 'to-cats';
        this.next = Infinity;
        const { at, facing } = this.places.stroke();
        this.strokeFacing = facing;
        return [
          { kind: 'helenka-pose', pose: 'stand' },
          { kind: 'helenka-walk', to: at },
        ];
      }
      case 'bending': {
        this.stage = 'stroking';
        this.next = now + SunTiming.stroke;
        // Her hand has come down: whoever it lies on now is stroked (and
        // heard); a cat that walked off meanwhile, or none, only looks.
        const cats = this.places.strokes();
        this.stroking = cats.length > 0;
        return cats.length > 0
          ? [
              { kind: 'sound', sound: 'stroke' },
              { kind: 'cats-stroked', cats },
            ]
          : [{ kind: 'cats-stroked', cats }];
      }
      case 'stroking': {
        this.stage = 'straighten';
        this.next = now + SunTiming.straighten;
        // Her hand leaves the fur: the strokes end with it (unless they
        // already have, the cat gone from under her hand).
        const sounding = this.stroking;
        this.stroking = false;
        return [
          { kind: 'helenka-pose', pose: 'stand' },
          { kind: 'cats-upright', on: false },
          ...(sounding ? [{ kind: 'sound-end', sound: 'stroke' } as const] : []),
        ];
      }
      case 'straighten':
        this.stage = 'to-window';
        this.next = Infinity;
        return [
          { kind: 'helenka-walk', to: this.places.window },
          { kind: 'sound-end', sound: 'stroke-hum' },
        ];
      case 'reaching':
        this.stage = 'curtains';
        // The window opens once the curtains' sound has ended (it would cut it).
        this.next =
          now +
          clipWait(SunTiming.curtainsToWindow, this.clips().curtains, SunWaitMax.curtainsToWindow);
        return [{ kind: 'curtains-open' }, { kind: 'sound', sound: 'curtains' }];
      case 'curtains':
        this.stage = 'window';
        // Her arms stay up while the window clicks and creaks open.
        this.next = now + clipWait(SunTiming.lowerArms, this.clips().window, SunWaitMax.lowerArms);
        return [
          { kind: 'window-open' },
          { kind: 'sound', sound: 'window' },
          { kind: 'light', light: 'sunny' },
        ];
      case 'window':
        this.stage = 'lowering';
        this.next = now + SunTiming.straighten;
        return [{ kind: 'helenka-pose', pose: 'stand' }];
      case 'lowering':
        this.stage = 'to-home';
        this.next = Infinity;
        return [{ kind: 'helenka-walk', to: this.places.home }];
      case 'gust-wait':
        this.stage = 'hiding';
        this.next = Infinity;
        return [{ kind: 'gust' }, { kind: 'sound', sound: 'gust' }];
      case 'to-cats':
      case 'to-window':
      case 'to-home':
      case 'hiding':
      case 'done':
        return [];
    }
    return [];
  }

  override report(event: StoryReport, now: number): StoryEffect[] {
    if (event.kind === 'helenka-arrived') {
      return this.arrived(now);
    }
    if (event.kind === 'companion-hiding' && this.stage === 'hiding') {
      this.hider = event.cat;
    }
    if (event.kind === 'companion-hidden' && this.stage === 'hiding') {
      this.stage = 'done';
    }
    return [];
  }

  /** She has arrived where the current stage sent her. */
  private arrived(now: number): StoryEffect[] {
    switch (this.stage) {
      case 'to-cats': {
        // She bends down; her hand reaches the fur once the pose is in
        // (HELENKA_POSE_CHANGE): the strokes start then, if a cat is still there.
        this.stage = 'bending';
        this.next = now + HELENKA_POSE_CHANGE;
        // Faces the way her stance was planned for, so the hand is where it was meant to be.
        return [
          { kind: 'helenka-face', facing: this.strokeFacing },
          { kind: 'helenka-pose', pose: 'bend-down' },
          // A sitting cat gets up while she bends: her stance is for a standing one.
          { kind: 'cats-upright', on: true },
          { kind: 'sound', sound: 'stroke-hum' },
        ];
      }
      case 'to-window':
        this.stage = 'reaching';
        this.next = now + SunTiming.reachUp;
        return [
          { kind: 'helenka-face', facing: 1 },
          { kind: 'helenka-pose', pose: 'reach-up' },
        ];
      case 'to-home':
        this.stage = 'gust-wait';
        this.next = now + SunTiming.gustAfter;
        return [
          { kind: 'helenka-face', facing: 1 },
          { kind: 'helenka-pose', pose: 'stand' },
        ];
      case 'delighted':
      case 'bending':
      case 'stroking':
      case 'straighten':
      case 'reaching':
      case 'curtains':
      case 'window':
      case 'lowering':
      case 'gust-wait':
      case 'hiding':
      case 'done':
        return [];
    }
    return [];
  }

  /** The companion hiding in the box, once the gust has fixed it. */
  companion(): CatName | undefined {
    return this.hider;
  }

  /** Taps on her (a tender hum and a nod) and, after the gust, on the hiding companion. */
  override handlesTap(tap: StoryTap): boolean {
    return tap.kind === 'helenka' || (tap.kind === 'cat' && tap.cat === this.hider);
  }

  override tap(tap: StoryTap, _now: number): StoryEffect[] {
    if (tap.kind === 'helenka') {
      return helenkaAnswers();
    }
    if (tap.kind === 'cat' && tap.cat === this.hider) {
      return [{ kind: 'cat-voice', cat: tap.cat }];
    }
    return [];
  }

  /** What has happened so far, for tests. */
  progress(): SunStage {
    return this.stage;
  }

  done(_now: number): boolean {
    return this.stage === 'done';
  }
}

// ---------------------------------------------------------------------------
// Scene 4: comforting

/** Whether a tap is on the box: the box zone (`box`), or the companion hiding in it. */
function onTheBox(tap: StoryTap, companion: CatName | undefined): boolean {
  return tap.kind === 'box' || (tap.kind === 'cat' && tap.cat === companion);
}

type ComfortStage = 'waiting' | 'comforting' | 'done';

/**
 * Scene 4 as a beat after scene 3. While the companion hides (`waiting`),
 * hints come (COMFORT_HINTS); one tap on the box (the box itself, the
 * ground around it, or the companion in it: `box`, see {@link boxTap}) or
 * the end of the second hint round starts the comforting (`comfort`). Taps
 * there while it plays are heard (the companion's voice) and change
 * nothing. Done once the scene reports `comforted`; then the room is free
 * play's again (the box answers its taps as in scene 1). A tap on Mrs
 * Helenka is answered with a tender hum and a nod throughout.
 */
export class ComfortBeat extends QuietBeat {
  readonly id = 'comforting';
  private stage: ComfortStage = 'waiting';
  /** The wait obeys the session's gate. */
  private readonly hints = new HintRounds(COMFORT_HINTS, () => NO_TAP_REST.afterComfortWait);

  constructor(
    /** The companion hiding in the box (scene 3 fixed it at the gust). */
    private readonly companion: () => CatName | undefined,
  ) {
    super();
  }

  override enter(now: number): StoryEffect[] {
    this.stage = 'waiting';
    this.hints.begin(now);
    return [];
  }

  override update(now: number): StoryEffect[] {
    if (this.stage !== 'waiting') {
      return [];
    }
    const { over, effects } = this.hints.update(now);
    // No tap after the last round: the child's cat goes to comfort by itself.
    return over ? [...effects, ...this.comfort()] : effects;
  }

  /** The comforting starts: the hints stop, a hint still asked for is dropped. */
  private comfort(): StoryEffect[] {
    this.stage = 'comforting';
    return [...this.hints.stop(), { kind: 'comfort' }];
  }

  override report(event: StoryReport, now: number): StoryEffect[] {
    if (event.kind === 'door-request' && this.stage === 'waiting') {
      return this.comfort();
    }
    const hinted = this.stage === 'waiting' ? this.hints.report(event, now) : undefined;
    if (hinted) {
      return hinted;
    }
    if (event.kind === 'comforted' && this.stage === 'comforting') {
      this.stage = 'done';
    }
    return [];
  }

  /** Whether `tap` is a tap on the box: the box zone, or the companion hiding in it. */
  private onBox(tap: StoryTap): boolean {
    return onTheBox(tap, this.companion());
  }

  override handlesTap(tap: StoryTap): boolean {
    return tap.kind === 'helenka' || (this.stage !== 'done' && this.onBox(tap));
  }

  override tap(tap: StoryTap, _now: number): StoryEffect[] {
    if (tap.kind === 'helenka') {
      return helenkaAnswers();
    }
    if (!this.onBox(tap)) {
      return [];
    }
    switch (this.stage) {
      case 'waiting':
        return this.comfort();
      case 'comforting': {
        const cat = this.companion();
        return cat ? [{ kind: 'cat-voice', cat }] : [];
      }
      case 'done':
        return [];
    }
    return [];
  }

  /** What has happened so far, for tests. */
  progress(): ComfortStage {
    return this.stage;
  }

  done(_now: number): boolean {
    return this.stage === 'done';
  }
}
