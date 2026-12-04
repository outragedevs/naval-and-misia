/**
 * Pure rules for the props of scene 1, "Free cat play" (docs/scenario-preview-1.md):
 * which props answer a tap, their touch targets, how the yarn ball and the
 * fallen cup roll, how the cup falls off the shelf, and where a cat sits on
 * the windowsill. No Phaser imports. All coordinates are art coordinates (see
 * `room.ts`).
 */
import type { RoomLayout } from './art';
import type { Rect, Size } from './layout';
import { maskPainted, type PartMasks } from './mask';
import {
  catDepth,
  FLOOR_BOTTOM_GAP,
  FLOOR_LINE,
  FLOOR_TOP,
  type ArtSpot,
  type FrontProp,
  type Point,
} from './play';
import { artSafeArea, asidePosition, propPosition, roomProps } from './room';
import type { DrawnPart } from './shape';

/** The props that answer a tap in scene 1. */
export type MovingProp = 'yarn' | 'cup' | 'box';
export type PropId = MovingProp | 'windowsill' | 'shelf';

/**
 * Size of every prop drawing in art units: the `width` and `height` of its
 * SVG in `art/room/props/` (checked against the files in props.test.ts). The
 * scene draws each prop at exactly this size.
 */
export const PROP_SIZE: Readonly<Record<string, Size>> = {
  basket: { width: 162, height: 125 },
  bowl: { width: 126, height: 62 },
  'box-front': { width: 218, height: 32 },
  'box-tail': { width: 100, height: 148 },
  'box-two-holes': { width: 196, height: 113 },
  box: { width: 232, height: 192 },
  'cup-fallen': { width: 86, height: 98 },
  cup: { width: 100, height: 70 },
  'curtain-left-closed': { width: 215, height: 348 },
  'curtain-left-open': { width: 101, height: 348 },
  'curtain-right-closed': { width: 215, height: 348 },
  'curtain-right-open': { width: 101, height: 348 },
  'curtain-rod': { width: 449, height: 8 },
  'dresser-front': { width: 390, height: 205 },
  dresser: { width: 390, height: 373 },
  geranium: { width: 101, height: 111 },
  'glasses-peek': { width: 110, height: 50 },
  glasses: { width: 158, height: 71 },
  'pear-print': { width: 92, height: 112 },
  rug: { width: 574, height: 140 },
  shelf: { width: 262, height: 53 },
  'sun-patch': { width: 393, height: 74 },
  treat: { width: 19, height: 15 },
  'window-sash-ajar': { width: 364, height: 335 },
  'window-sash-closed': { width: 364, height: 335 },
  windowsill: { width: 425, height: 21 },
  yarn: { width: 129, height: 68 },
};

function sizeOf(name: string): Size {
  const size = PROP_SIZE[name];
  if (!size) {
    throw new Error(`no size for prop ${name}`);
  }
  return size;
}

/** Where a prop's drawing lies in the room (see `propPosition` in room.ts) and its size. */
export function propRect(layout: RoomLayout, name: string): Rect {
  const [x, y] = propPosition(layout, name);
  return { x, y, ...sizeOf(name) };
}

/** Where a blocking prop's drawing lies once moved aside (see `asidePosition`). */
export function asideRect(layout: RoomLayout, name: string): Rect {
  const [x, y] = asidePosition(layout, name);
  return { x, y, ...sizeOf(name) };
}

/** A rectangle grown by `margin` on every side. */
export function padded(rect: Rect, margin: number): Rect {
  return {
    x: rect.x - margin,
    y: rect.y - margin,
    width: rect.width + 2 * margin,
    height: rect.height + 2 * margin,
  };
}

export function insideRect(rect: Rect, { x, y }: Point): boolean {
  return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
}

/** Whether two rectangles share any area (touching edges do not count). */
export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** The middle of a rectangle. */
export function centre(rect: Rect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

/** One drawing of a prop as it is shown: its texture's matrix to art, and its display depth. */
export interface PropPart extends DrawnPart {
  readonly depth: number;
}

/**
 * A prop as the tap rules see it (see `resolveTap` in `play.ts`): its
 * drawings as shown now, hit on their painted pixels exactly as the cats are
 * (`paintedAt` in `shape.ts`), and the generous touch target around it.
 */
export interface PropSpot {
  readonly id: PropId;
  /** Every drawing of the prop as drawn now (the box has two). */
  readonly art: readonly PropPart[];
  /** Alpha masks of the prop textures, keyed by drawing name (`id` of a part). */
  readonly masks: PartMasks;
  /**
   * The drawing's box: for the margin and the distance to the finger only,
   * never a hit by itself. For the turning cup, the square it can sweep.
   */
  readonly bounds: Rect;
  /** The generous touch target: the bounds plus a margin. */
  readonly target: Rect;
}

/**
 * A prop drawing placed in the room: the point `origin` of the drawing (in
 * its own units, from its top-left corner) sits at the art point `pivot`, and
 * the drawing is turned by `angle` radians around it, as Phaser draws an
 * image with that origin, position and rotation. Texture pixels map through
 * the drawing's mask size, so the matrix fits the texture at whatever scale
 * it was rasterised.
 */
export function placedPart(
  name: string,
  depth: number,
  masks: PartMasks,
  pivot: Point,
  origin: Point,
  angle = 0,
): PropPart {
  const size = sizeOf(name);
  const mask = masks[name];
  const sx = mask ? mask.width / size.width : 1;
  const sy = mask ? mask.height / size.height : 1;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    id: name,
    depth,
    toArt: [
      cos / sx,
      sin / sx,
      -sin / sy,
      cos / sy,
      pivot.x - (cos * origin.x - sin * origin.y),
      pivot.y - (sin * origin.x + cos * origin.y),
    ],
  };
}

/**
 * Margin around a small prop's drawing for its touch target: a five-year-old's
 * finger lands near the yarn or the cup, not exactly on it. The cats' own
 * touch targets use a similar margin (`TOUCH_PADDING` in `play.ts`).
 */
export const PROP_TOUCH_MARGIN = 44;

/** Margin around the cardboard box, which is large already. */
export const BOX_TOUCH_MARGIN = 24;

/** The front props of the room as `catDepth` needs them (the same in both light states). */
export function frontProps(layout: RoomLayout): FrontProp[] {
  return roomProps(layout)
    .filter((prop) => prop.front)
    .map((prop) => ({ z: prop.z, bottom: prop.y + sizeOf(prop.name).height }));
}

/** The front props of the room with the boxes they cover. */
function frontRects(layout: RoomLayout): { rect: Rect; prop: FrontProp }[] {
  return roomProps(layout)
    .filter((prop) => prop.front)
    .map((prop) => {
      const rect: Rect = { x: prop.x, y: prop.y, ...sizeOf(prop.name) };
      return { rect, prop: { z: prop.z, bottom: rect.y + rect.height } };
    });
}

/**
 * Depth of a prop lying on the floor, by the point where it touches the
 * floor: the same rule as for the cats (`catDepth`), so whatever stands
 * nearer the viewer is drawn in front, a cat or a prop.
 */
export function floorDepth(
  layout: RoomLayout,
  contactY: number,
  fronts: readonly FrontProp[],
): number {
  return catDepth(layout, contactY, fronts);
}

/** Gap kept between a rolling prop and the sides of the safe area. */
export const ROLL_SIDE_GAP = 16;

/** Art units between the points at which a roll is checked. */
const ROLL_STEP = 4;

/**
 * How far a prop rolls from `from` along the unit vector `direction`, up to
 * `distance`: the furthest point before the first sample at which it would no
 * longer `fit`. 0 when the first step already leaves the allowed floor.
 */
export function rollTravel(
  from: Point,
  direction: Point,
  distance: number,
  fits: (at: Point) => boolean,
): number {
  const steps = Math.max(1, Math.ceil(distance / ROLL_STEP));
  let travel = 0;
  for (let i = 1; i <= steps; i++) {
    const length = (distance * i) / steps;
    if (!fits({ x: from.x + direction.x * length, y: from.y + direction.y * length })) {
      break;
    }
    travel = length;
  }
  return travel;
}

function unit({ x, y }: Point): Point {
  const length = Math.hypot(x, y);
  return length < 1e-9 ? { x: 1, y: 0 } : { x: x / length, y: y / length };
}

/** A roll: where the prop ends (its top-left corner) and how far it travelled. */
export interface Roll {
  readonly to: Point;
  readonly travel: number;
}

/**
 * Rolls a prop as far as `distance` along the first of `directions` that
 * lets it travel at least `minimum`; otherwise along the one that lets it
 * travel furthest (possibly not at all). `fits` judges the prop's top-left
 * corner.
 */
function rollAlong(
  from: Point,
  directions: readonly Point[],
  distance: number,
  minimum: number,
  fits: (at: Point) => boolean,
): Roll & { direction: Point } {
  let best = { to: from, travel: 0, direction: directions[0] ?? { x: 1, y: 0 } };
  for (const direction of directions) {
    const travel = rollTravel(from, direction, distance, fits);
    const roll = {
      to: { x: from.x + direction.x * travel, y: from.y + direction.y * travel },
      travel,
      direction,
    };
    if (travel >= minimum) {
      return roll;
    }
    if (travel > best.travel) {
      best = roll;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// The yarn ball

/** The ball of the yarn drawing (`yarn.svg`): its centre and radius; the strand trails to the right. */
export const YARN_BALL = { x: 34, y: 34, radius: 33 } as const;

/** How far a tapped yarn ball rolls, in art units. */
export const YARN_ROLL = 200;

/** A roll shorter than this tries another direction first. */
export const YARN_MIN_ROLL = 60;

/**
 * Up-and-down movement on the floor is depth, which looks longer on screen
 * than it is: a tap above or below the ball rolls it half as far that way.
 */
const DEPTH_SQUASH = 0.5;

/** Where the yarn ball touches the floor, for its top-left corner at `at`. */
export function yarnContact(at: Point): Point {
  return { x: at.x + YARN_BALL.x, y: at.y + YARN_BALL.y + YARN_BALL.radius };
}

/** The centre of the yarn ball, for its top-left corner at `at`. */
export function yarnCentre(at: Point): Point {
  return { x: at.x + YARN_BALL.x, y: at.y + YARN_BALL.y };
}

/**
 * The floor the yarn ball rolls on: its contact point stays on the rows the
 * cats walk on (`walkArea` in `play.ts`), so it never rolls behind a front
 * prop (all of them end above those rows; see {@link floorDepth}) and stays
 * where a cat can reach it, and the whole ball stays inside the safe area.
 */
export function yarnFloor(layout: RoomLayout): Rect {
  const safe = artSafeArea(layout);
  const side = ROLL_SIDE_GAP + YARN_BALL.radius;
  const bottom = safe.y + safe.height - FLOOR_BOTTOM_GAP;
  return {
    x: safe.x + side,
    y: FLOOR_TOP,
    width: safe.width - 2 * side,
    height: bottom - FLOOR_TOP,
  };
}

/**
 * Where a tapped yarn ball rolls: away from the finger, like a swat of a paw,
 * {@link YARN_ROLL} far or until the edge of {@link yarnFloor}. If that way is
 * (nearly) closed, it rolls the mirrored way instead, so it always answers.
 * `turn` is how far it spins, in radians (positive: clockwise, rolling right).
 */
export function yarnRoll(layout: RoomLayout, at: Point, tap: Point): Roll & { turn: number } {
  const floor = yarnFloor(layout);
  const ball = yarnCentre(at);
  const away = unit({ x: ball.x - tap.x, y: (ball.y - tap.y) * DEPTH_SQUASH });
  const directions = [
    away,
    { x: -away.x, y: away.y },
    { x: away.x, y: -away.y },
    { x: -away.x, y: -away.y },
  ];
  const fits = (corner: Point): boolean => insideRect(floor, yarnContact(corner));
  const roll = rollAlong(at, directions, YARN_ROLL, YARN_MIN_ROLL, fits);
  const sign = roll.direction.x < 0 ? -1 : 1;
  return { to: roll.to, travel: roll.travel, turn: (sign * roll.travel) / YARN_BALL.radius };
}

/**
 * The yarn as the tap rules see it: its drawing turned by `turn` around the
 * ball; its touch target is the ball (not the thin strand) plus a margin.
 */
export function yarnSpot(at: Point, depth: number, masks: PartMasks, turn = 0): PropSpot {
  const ball = yarnCentre(at);
  const bounds: Rect = {
    x: ball.x - YARN_BALL.radius,
    y: ball.y - YARN_BALL.radius,
    width: 2 * YARN_BALL.radius,
    height: 2 * YARN_BALL.radius,
  };
  return {
    id: 'yarn',
    art: [placedPart('yarn', depth, masks, ball, { x: YARN_BALL.x, y: YARN_BALL.y }, turn)],
    masks,
    bounds,
    target: padded(bounds, PROP_TOUCH_MARGIN),
  };
}

// ---------------------------------------------------------------------------
// The cup

/** Where the cup is: on the shelf, falling, lying on the floor or rolling there. */
export type CupPlace = 'shelf' | 'falling' | 'floor' | 'rolling';

/** How far the cup rolls away after it landed, in art units (negative: to the left). */
export const CUP_ROLL_AWAY = -110;

/** How far a tap rolls the fallen cup, in art units. */
export const CUP_NUDGE = 70;

/** A nudge shorter than this rolls the cup the other way instead. */
export const CUP_MIN_NUDGE = 20;

/**
 * Whether the fallen cup, with its top-left corner at `at`, lies fully
 * visible on the floor: inside the safe area and in front of every front
 * prop it overlaps (a front prop whose bottom edge is lower than the cup's
 * would hide it, as the dresser's legs would).
 */
export function cupFits(layout: RoomLayout, at: Point): boolean {
  const safe = artSafeArea(layout);
  const rect: Rect = { ...at, ...sizeOf('cup-fallen') };
  const bottom = rect.y + rect.height;
  if (
    rect.x < safe.x + ROLL_SIDE_GAP ||
    rect.x + rect.width > safe.x + safe.width - ROLL_SIDE_GAP ||
    bottom < FLOOR_LINE ||
    bottom > safe.y + safe.height - FLOOR_BOTTOM_GAP
  ) {
    return false;
  }
  return frontRects(layout).every(
    ({ rect: front }) => !overlaps(rect, front) || front.y + front.height <= bottom,
  );
}

/** Where the fallen cup touches the floor (the bottom of its drawing). */
export function cupContact(at: Point): Point {
  const size = sizeOf('cup-fallen');
  return { x: at.x + size.width / 2, y: at.y + size.height };
}

/** The cup's fall: from the shelf to where it lands, and where it rolls to then. */
export interface CupFall {
  /** Top-left corner of the upright cup on the shelf. */
  readonly from: Point;
  /** Top-left corner of the fallen cup where it lands (layout.json `cup-fallen`). */
  readonly landing: Point;
  /** Top-left corner of the fallen cup where it comes to rest. */
  readonly rest: Point;
}

/**
 * The cup falls off the front of the shelf straight down to where the art's
 * layout puts the fallen cup (`cup-fallen`, in front of the cardboard box),
 * then rolls away {@link CUP_ROLL_AWAY} along the floor, as far as it fits.
 */
export function cupFall(layout: RoomLayout): CupFall {
  const shelf = propRect(layout, 'cup');
  const fallen = propRect(layout, 'cup-fallen');
  const landing = { x: fallen.x, y: fallen.y };
  const direction = { x: Math.sign(CUP_ROLL_AWAY), y: 0 };
  const travel = rollTravel(landing, direction, Math.abs(CUP_ROLL_AWAY), (at) =>
    cupFits(layout, at),
  );
  return {
    from: { x: shelf.x, y: shelf.y },
    landing,
    rest: { x: landing.x + direction.x * travel, y: landing.y },
  };
}

/**
 * Where a tap rolls the fallen cup: a little along the floor, away from the
 * finger, or the other way when that way is (nearly) closed.
 */
export function cupNudge(layout: RoomLayout, at: Point, tap: Point): Roll {
  const middle = at.x + sizeOf('cup-fallen').width / 2;
  const away = tap.x > middle ? -1 : 1;
  const roll = rollAlong(
    at,
    [
      { x: away, y: 0 },
      { x: -away, y: 0 },
    ],
    CUP_NUDGE,
    CUP_MIN_NUDGE,
    (corner) => cupFits(layout, corner),
  );
  return { to: roll.to, travel: roll.travel };
}

/**
 * The cup as the tap rules see it: upright (`cup`) on the shelf and while it
 * falls, lying (`cup-fallen`) on the floor, its drawing turned by `angle`
 * around its middle; `at` is the unturned drawing's top-left corner. While it
 * falls and turns, its margin is the square around its middle that covers
 * the cup at any angle.
 */
export function cupSpot(
  at: Point,
  place: CupPlace,
  depth: number,
  masks: PartMasks,
  angle = 0,
): PropSpot {
  const name = place === 'shelf' || place === 'falling' ? 'cup' : 'cup-fallen';
  const size = sizeOf(name);
  const middle = centre({ ...at, ...size });
  let bounds: Rect = { ...at, ...size };
  if (place === 'falling') {
    const side = Math.hypot(size.width, size.height);
    bounds = { x: middle.x - side / 2, y: middle.y - side / 2, width: side, height: side };
  }
  return {
    id: 'cup',
    art: [placedPart(name, depth, masks, middle, { x: size.width / 2, y: size.height / 2 }, angle)],
    masks,
    bounds,
    target: padded(bounds, PROP_TOUCH_MARGIN),
  };
}

// ---------------------------------------------------------------------------
// The cardboard box

/**
 * The box as the tap rules see it: the box and its front edge, both turned by
 * `angle` around {@link boxPivot}, at their images' depths (layout.json `z`
 * by default); its margin surrounds both. `shift`: how far aside both are
 * drawn now (the tremble of scene 4's hint).
 */
export function boxSpot(
  layout: RoomLayout,
  masks: PartMasks,
  depths?: { readonly box: number; readonly front: number },
  angle = 0,
  shift = 0,
): PropSpot {
  const moved = (rect: Rect): Rect => ({ ...rect, x: rect.x + shift });
  const box = moved(propRect(layout, 'box'));
  const front = moved(propRect(layout, 'box-front'));
  const home = boxPivot(layout);
  const pivot = { x: home.x + shift, y: home.y };
  const x = Math.min(box.x, front.x);
  const y = Math.min(box.y, front.y);
  const bounds: Rect = {
    x,
    y,
    width: Math.max(box.x + box.width, front.x + front.width) - x,
    height: Math.max(box.y + box.height, front.y + front.height) - y,
  };
  const part = (name: string, rect: Rect, depth: number): PropPart =>
    placedPart(name, depth, masks, pivot, { x: pivot.x - rect.x, y: pivot.y - rect.y }, angle);
  return {
    id: 'box',
    art: [
      part('box', box, depths?.box ?? layout.props.box?.z ?? 0),
      part('box-front', front, depths?.front ?? layout.props['box-front']?.z ?? 0),
    ],
    masks,
    bounds,
    target: padded(bounds, BOX_TOUCH_MARGIN),
  };
}

/**
 * The point the box wobbles around: the middle of its bottom edge, where it
 * stands on the floor. The box and its front edge turn around it together.
 */
export function boxPivot(layout: RoomLayout): Point {
  const box = propRect(layout, 'box');
  return { x: box.x + box.width / 2, y: box.y + box.height };
}

/** Clockwise corners of the dark opening in box.svg, including its border. */
const BOX_OPENING = [
  { x: 12, y: 30 },
  { x: 182, y: 39 },
  { x: 188, y: 176 },
  { x: 16, y: 167 },
] as const;

/** Unrotate a tap around the box's wobble pivot, then express it in the SVG. */
function boxLocalPoint(layout: RoomLayout, point: Point, angle: number, shift: number): Point {
  const box = propRect(layout, 'box');
  const pivot = boxPivot(layout);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const x = point.x - pivot.x - shift;
  const y = point.y - pivot.y;
  return {
    x: pivot.x - box.x + x * cos + y * sin,
    y: pivot.y - box.y - x * sin + y * cos,
  };
}

/** The painted roof and a finger's margin above it, clear of the cardboard front. */
export function boxTopAt(layout: RoomLayout, point: Point, angle = 0, shift = 0): boolean {
  const { x, y } = boxLocalPoint(layout, point, angle, shift);
  // The roof's front edge ends at (194, 29); its right edge slopes back to (223, 9).
  const edge = x <= 194 ? 19 + (10 * x) / 194 : 29 - (20 * (x - 194)) / 29;
  return x >= 0 && x <= 223 && y >= -BOX_TOUCH_MARGIN && y <= edge;
}

/** Where both cats' paws sit on the roof without covering the cup. */
export function boxTopSeat(layout: RoomLayout): Point {
  const { x, y } = propRect(layout, 'box');
  return { x: x + 81, y: y + 15 };
}

/** Whether a tap lands on the opening, clear of the separate front lip. */
export function boxOpeningAt(
  layout: RoomLayout,
  masks: PartMasks,
  point: Point,
  angle = 0,
  shift = 0,
): boolean {
  const box = propRect(layout, 'box');
  const local = boxLocalPoint(layout, point, angle, shift);
  const [topLeft, topRight, bottomRight, bottomLeft] = BOX_OPENING;
  const inside = (a: Point, b: Point): boolean =>
    (b.x - a.x) * (local.y - a.y) >= (b.y - a.y) * (local.x - a.x);
  if (
    !inside(topLeft, topRight) ||
    !inside(topRight, bottomRight) ||
    !inside(bottomRight, bottomLeft) ||
    !inside(bottomLeft, topLeft)
  ) {
    return false;
  }
  const lip = propRect(layout, 'box-front');
  const mask = masks['box-front'];
  return (
    !mask ||
    !maskPainted(
      mask,
      (local.x + box.x - lip.x) / lip.width,
      (local.y + box.y - lip.y) / lip.height,
    )
  );
}

/** The shelf has room to the left of the upright cup for either cat facing right. */
export function shelfSeat(layout: RoomLayout): Point {
  const { x, y } = propRect(layout, 'shelf');
  return { x: x + 55, y: y + 3 };
}

/** Step down beside the box rather than across its opening from directly above. */
export function shelfFloor(layout: RoomLayout): Point {
  const box = propRect(layout, 'box');
  return { x: box.x + box.width + PROP_TOUCH_MARGIN, y: FLOOR_TOP };
}

/** The preview shelf keeps the texture's canvas but leaves more bare wall beside the door. */
export interface ShelfTouch {
  readonly paintedWidth: number;
  readonly maxRight: number;
}

/** The shelf's painted board and supports, with room for a small finger around them. */
export function shelfSpot(
  layout: RoomLayout,
  masks: PartMasks,
  depth?: number,
  touch?: ShelfTouch,
): PropSpot {
  const rect = propRect(layout, 'shelf');
  const bounds = touch ? { ...rect, width: touch.paintedWidth } : rect;
  const target = padded(bounds, BOX_TOUCH_MARGIN);
  return {
    id: 'shelf',
    art: [placedPart('shelf', depth ?? layout.props.shelf?.z ?? 0, masks, rect, { x: 0, y: 0 })],
    masks,
    bounds,
    target: touch
      ? { ...target, width: Math.min(target.width, touch.maxRight - target.x) }
      : target,
  };
}

// ---------------------------------------------------------------------------
// The windowsill

/** The windowsill's geometry for a cat. */
export interface Sill {
  /** The sill's drawing. */
  readonly rect: Rect;
  /** Where a cat's anchor (its feet) is while it sits on the sill. */
  readonly seat: Point;
  /**
   * The floor point below the window a cat jumps up from and down to; walks
   * there go through the spacing rule like any floor tap.
   */
  readonly floor: Point;
}

/** How far below the sill's top edge a sitting cat's feet are: on the board, not on its edge. */
export const SILL_SEAT_DEPTH = 7;

/**
 * Height of the touch target above the sill: the lower part of the window,
 * where a child points to send a cat up.
 */
export const SILL_REACH_UP = 150;

export function windowsill(layout: RoomLayout): Sill {
  const rect = propRect(layout, 'windowsill');
  const x = rect.x + rect.width / 2;
  return { rect, seat: { x, y: rect.y + SILL_SEAT_DEPTH }, floor: { x, y: FLOOR_TOP } };
}

/**
 * The windowsill as the tap rules see it: its drawing, at its image's depth
 * (layout.json `z` by default); its margin is the sill and the lower window
 * above it, plus a margin.
 */
export function sillSpot(layout: RoomLayout, masks: PartMasks, depth?: number): PropSpot {
  const { rect } = windowsill(layout);
  const target = padded(
    {
      x: rect.x,
      y: rect.y - SILL_REACH_UP,
      width: rect.width,
      height: rect.height + SILL_REACH_UP,
    },
    BOX_TOUCH_MARGIN,
  );
  return {
    id: 'windowsill',
    art: [
      placedPart('windowsill', depth ?? layout.props.windowsill?.z ?? 0, masks, rect, {
        x: 0,
        y: 0,
      }),
    ],
    masks,
    bounds: rect,
    target,
  };
}

/**
 * Furniture drawn in front of the cats that answers no tap of its own
 * (layout.json `relative_to_cats: front`, except the box's front edge, which
 * is part of the box).
 */
export const FRONT_FURNITURE = ['dresser-front', 'basket', 'glasses-peek'] as const;

/** The drawings the props of scene 1 are hit on. */
export const TAPPABLE_DRAWINGS = [
  'yarn',
  'cup',
  'cup-fallen',
  'box',
  'box-front',
  'windowsill',
  'shelf',
] as const;

/**
 * Every drawing the tap rules hit-test, whose masks the scene reads: the
 * props of scene 1, the furniture in front of the cats and the toy box.
 */
export const HIT_DRAWINGS = [
  ...TAPPABLE_DRAWINGS,
  ...FRONT_FURNITURE,
  'glasses',
  'box-two-holes',
] as const;

/**
 * How far scene 2 has changed the furniture by the dresser: the basket in
 * front of the gap or pushed aside, and the glasses showing only their
 * temple arm (`peek`), lying in view (`out`), or picked up (`gone`).
 */
export interface DresserStaging {
  /**
   * Where the basket's drawing is now (top-left corner): in front of the
   * gap, on its way aside while Naval pushes it, or aside.
   */
  readonly basket: Point;
  readonly glasses: 'peek' | 'out' | 'gone';
  /**
   * Where the drawing of the glasses on show is now (top-left corner): the
   * temple arm (`peek`) or the whole glasses (`out`), moved aside while they
   * wiggle (a hint). Ignored once they are `gone`.
   */
  readonly glassesAt: Point;
}

/** The furniture by the dresser before scene 2 has changed anything (`layout`: the room's). */
export function dresserAtStart(layout: RoomLayout): DresserStaging {
  const basket = propRect(layout, 'basket');
  const peek = propRect(layout, 'glasses-peek');
  return {
    basket: { x: basket.x, y: basket.y },
    glasses: 'peek',
    glassesAt: { x: peek.x, y: peek.y },
  };
}

/**
 * The furniture in front of the cats as the tap rules see it (`ArtSpot` in
 * `play.ts`): each drawing where the sunny room puts it, at its image's depth
 * (`depths`, layout.json `z` by default), answering nothing.
 */
export function frontFurniture(
  layout: RoomLayout,
  masks: PartMasks,
  depths: Readonly<Record<string, number>> = {},
  staging: DresserStaging = dresserAtStart(layout),
): ArtSpot[] {
  const glasses = { peek: ['glasses-peek'], out: ['glasses'], gone: [] }[staging.glasses];
  return ['dresser-front', 'basket', ...glasses].map((name) => {
    // The basket and the glasses where they are drawn now, also while the
    // basket slides and while the glasses wiggle.
    const moved =
      name === 'basket' ? staging.basket : name === 'dresser-front' ? undefined : staging.glassesAt;
    const rect = { ...propRect(layout, name), ...moved };
    const depth = depths[name] ?? layout.props[name]?.z ?? 0;
    return {
      result: { kind: 'none' },
      parts: [placedPart(name, depth, masks, rect, { x: 0, y: 0 })],
      masks,
    };
  });
}

// ---------------------------------------------------------------------------
// What a tap on a prop does

/** The props' states, as far as a tap's meaning depends on them. */
export interface PropStates {
  readonly cup: CupPlace;
  /** Whether the box is wobbling now. */
  readonly boxWobbling: boolean;
}

export type PropReaction =
  /** The yarn ball rolls from where it is now (also while it still rolls). */
  | { readonly kind: 'yarn-roll' }
  /** The cup falls off the shelf. */
  | { readonly kind: 'cup-fall' }
  /** The fallen cup rolls a little (also while it still rolls). */
  | { readonly kind: 'cup-roll' }
  /** The box wobbles. */
  | { readonly kind: 'box-wobble' }
  /**
   * The prop is busy (the cup in the air, the box mid-wobble): the tap is
   * taken by the prop, so the cat does not walk off, and changes nothing.
   */
  | { readonly kind: 'busy' };

/**
 * What a tap on the yarn, the cup or the box does. A reaction never blocks
 * the game: a rolling prop starts a new roll from where it is, and a busy
 * one lets the tap pass softly. The cup never breaks and stays on the floor
 * once it fell (until the room starts again).
 */
export function propReaction(prop: MovingProp, states: PropStates): PropReaction {
  switch (prop) {
    case 'yarn':
      return { kind: 'yarn-roll' };
    case 'cup':
      switch (states.cup) {
        case 'shelf':
          return { kind: 'cup-fall' };
        case 'falling':
          return { kind: 'busy' };
        case 'floor':
        case 'rolling':
          return { kind: 'cup-roll' };
      }
      break;
    case 'box':
      return states.boxWobbling ? { kind: 'busy' } : { kind: 'box-wobble' };
  }
  return { kind: 'busy' };
}

/** The yarn's top-left corner where it lies at the start (layout.json). */
export function yarnStart(layout: RoomLayout): Point {
  const rect = propRect(layout, 'yarn');
  return { x: rect.x, y: rect.y };
}

/** Whether a cat whose widest reach from its anchor is `reach` fits on the sill. */
export function fitsOnSill(sill: Sill, reach: number): boolean {
  return sill.seat.x - reach >= sill.rect.x && sill.seat.x + reach <= sill.rect.x + sill.rect.width;
}
