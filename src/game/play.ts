/**
 * Pure rules for free play in the room: where the cats stand, what a tap hits,
 * where a cat may walk and how cats stack against props. No Phaser imports.
 * All coordinates are art coordinates (see `room.ts`).
 */
import type { CatName, RoomLayout } from './art';
import type { Rect } from './layout';
import type { PoseState, Rig, Vec2 } from './rig';
import { contactDistance, drawnShapeContains, headEllipse } from './shape';
import { artSafeArea } from './room';

export interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * Where each cat stands in compose.py's "sunny" composition: the top-left
 * corner of its master canvas in art coordinates.
 */
const SUNNY_CANVAS_POSITION: Readonly<Record<CatName, Vec2>> = {
  naval: [583, 501],
  misia: [925, 531],
};

/**
 * Ground shadow of each cat as compose.py draws it, relative to the cat's
 * canvas: centre and size. The shadow's centre x is also the cat's anchor, the
 * vertical line the game mirrors the cat around when it faces left.
 */
const SHADOW: Readonly<Record<CatName, { center: Vec2; size: Vec2 }>> = {
  naval: { center: [157, 253], size: [198, 17] },
  misia: { center: [124, 195], size: [141, 13] },
};

/** Shadow paint from compose.py. */
export const SHADOW_COLOR = 0x655c50;
export const SHADOW_ALPHA = 0.18;

/** The point of a cat that stands on the floor, in its rig canvas units. */
export function rigAnchor(cat: CatName, rig: Rig): Vec2 {
  return [SHADOW[cat].center[0], rig.ground];
}

/** The cat's shadow relative to its anchor. */
export function shadowOffset(cat: CatName, rig: Rig): { center: Vec2; size: Vec2 } {
  const { center, size } = SHADOW[cat];
  return { center: [0, center[1] - rig.ground], size };
}

/** Where a cat's anchor starts: its place in compose.py's sunny composition. */
export function startPosition(cat: CatName, rig: Rig): Point {
  const [x, y] = SUNNY_CANVAS_POSITION[cat];
  const [ax, ay] = rigAnchor(cat, rig);
  return { x: x + ax, y: y + ay };
}

/** Horizontal reach of a cat from its anchor, whichever way it faces. */
export function catReach(cat: CatName, rig: Rig): number {
  const [anchorX] = rigAnchor(cat, rig);
  return Math.max(anchorX, rig.size[0] - anchorX);
}

/**
 * Wall and floor meet at this line (art y): taps below it are floor taps.
 * Read off the background: the skirting ends here in the sunny composition.
 */
export const FLOOR_LINE = 600;

/**
 * Nearest ground line a cat may walk to (art y). Below the bottom edge of every
 * front prop of the sunny room (the lowest, the basket, ends at y 723), so a
 * walking cat is always nearer the viewer than those props.
 */
export const FLOOR_TOP = 728;

/** Gap kept between a cat's ground line and the safe area's bottom edge. */
export const FLOOR_BOTTOM_GAP = 28;

/** Gap kept between a cat's widest reach and the safe area's sides. */
export const FLOOR_SIDE_GAP = 8;

/** The rectangle a cat's anchor may move in. */
export function walkArea(layout: RoomLayout, cat: CatName, rig: Rig): Rect {
  const safe = artSafeArea(layout);
  const reach = catReach(cat, rig) + FLOOR_SIDE_GAP;
  const bottom = safe.y + safe.height - FLOOR_BOTTOM_GAP;
  return {
    x: safe.x + reach,
    y: FLOOR_TOP,
    width: safe.width - 2 * reach,
    height: bottom - FLOOR_TOP,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Moves a point into a rectangle. */
export function clampToRect(point: Point, rect: Rect): Point {
  return {
    x: clamp(point.x, rect.x, rect.x + rect.width),
    y: clamp(point.y, rect.y, rect.y + rect.height),
  };
}

/**
 * Two cats on about the same floor line (|dy| below this) count as side by
 * side; further apart in depth they stand one behind the other.
 */
export const SAME_ROW = 80;

/**
 * Minimum horizontal distance between two side-by-side cats at the end of any
 * walk. Standing cats facing each other touch heads at 192–203 units within
 * the row (computed from the head shapes in `shape.ts`), so at 210 two
 * standing cats never overlap. The head-bump spot (see {@link headbumpSpot})
 * lies further apart than this, so it obeys the same rule.
 */
export const MIN_CAT_GAP = 210;

/**
 * Slack for the spacing rule. Tap coordinates are fractional, so a stop placed
 * exactly `MIN_CAT_GAP` away can subtract back to 209.9999999999999.
 */
const GAP_TOLERANCE = 1e-6;

/** Whether two end points are nearer than the spacing rule allows. */
export function tooClose(a: Point, b: Point): boolean {
  return (
    Math.abs(a.x - b.x) < MIN_CAT_GAP - GAP_TOLERANCE &&
    Math.abs(a.y - b.y) < SAME_ROW - GAP_TOLERANCE
  );
}

function inside(rect: Rect, { x, y }: Point): boolean {
  return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
}

/**
 * Where a cat walks for a floor tap, or undefined when it has nowhere to go.
 *
 * `other` is where the other cat will be: its walk's end point while it walks,
 * else where it stands. The tapped point is moved into the walker's area; if
 * that ends too close to the other cat, the walker stops beside it at the
 * minimum gap (on the side it comes from, else the far side), else a row in
 * front of or behind it. A result is never {@link tooClose} to `other`.
 */
export function walkTarget(tap: Point, walker: Point, other: Point, area: Rect): Point | undefined {
  const target = clampToRect(tap, area);
  const dx = target.x - other.x;
  const side = walker.x === other.x ? Math.sign(dx) || 1 : Math.sign(walker.x - other.x);
  const candidates: Point[] = [
    target,
    { x: other.x + side * MIN_CAT_GAP, y: target.y },
    { x: other.x - side * MIN_CAT_GAP, y: target.y },
    { x: target.x, y: other.y + SAME_ROW },
    { x: target.x, y: other.y - SAME_ROW },
  ];
  return candidates.find((point) => inside(area, point) && !tooClose(point, other));
}

/** A walk that ends this close to an idle cat on its row ends in a head bump. */
export const HEADBUMP_REACH = 260;

/** Whether a walk ending at `a` next to a cat at `b` should lead to a head bump. */
export function canHeadbump(a: Point, b: Point): boolean {
  return Math.abs(a.x - b.x) <= HEADBUMP_REACH && Math.abs(a.y - b.y) < SAME_ROW;
}

/** Largest difference of floor lines at which the two cats bump heads. */
export const HEADBUMP_MAX_DY = 20;

/** How far the heads press into each other at the bump, in art units. */
export const HEADBUMP_PRESS = 4;

/**
 * The spot the walker steps to so that both cats, facing each other in their
 * head-bump poses, touch heads. The walker stays on its side of the other cat
 * and moves to within {@link HEADBUMP_MAX_DY} of its floor line.
 * `contact(dy)` gives the touching anchor distance for the walker on the left
 * (`walkerLeft`) or right, with the right cat `dy` lower. Undefined when the
 * spot is outside the walker's area, would break the spacing rule, or the heads
 * cannot meet.
 */
export function headbumpSpot(
  walker: Point,
  other: Point,
  area: Rect,
  contact: (walkerLeft: boolean, dy: number) => number | undefined,
): Point | undefined {
  const walkerLeft = walker.x <= other.x;
  const y = other.y + clamp(walker.y - other.y, -HEADBUMP_MAX_DY, HEADBUMP_MAX_DY);
  // dy is how much lower the right-hand cat stands.
  const dy = walkerLeft ? other.y - y : y - other.y;
  const distance = contact(walkerLeft, dy);
  if (distance === undefined) {
    return undefined;
  }
  const spot = { x: other.x + (walkerLeft ? -1 : 1) * (distance - HEADBUMP_PRESS), y };
  return inside(area, spot) && !tooClose(spot, other) ? spot : undefined;
}

/** Extra margin around a cat's silhouette for its generous touch target. */
export const TOUCH_PADDING = 32;

/** A cat's generous touch target: its standing silhouette box plus padding. */
export function catHitBox(position: Point, cat: CatName, rig: Rig): Rect {
  const reach = catReach(cat, rig);
  return {
    x: position.x - reach - TOUCH_PADDING,
    y: position.y - rig.standingHeight - TOUCH_PADDING,
    width: 2 * (reach + TOUCH_PADDING),
    height: rig.standingHeight + 2 * TOUCH_PADDING,
  };
}

export interface CatSpot {
  readonly name: CatName;
  readonly position: Point;
  readonly rig: Rig;
  /** Display depth; the higher cat is drawn in front. */
  readonly depth: number;
  /** The pose as currently shown (including a blink). */
  readonly pose: PoseState;
  readonly facing: 1 | -1;
}

export type TapResult =
  | { readonly kind: 'cat'; readonly cat: CatName }
  | { readonly kind: 'floor'; readonly cat: CatName; readonly point: Point }
  | { readonly kind: 'none' };

/** Whether a point lies on a cat's drawn shape as it is shown now. */
export function onDrawnShape(cat: CatSpot, point: Point): boolean {
  return drawnShapeContains(
    cat.rig,
    cat.pose,
    { position: cat.position, anchor: rigAnchor(cat.name, cat.rig), facing: cat.facing },
    [point.x, point.y],
  );
}

/** Distance from a point to the middle of a cat's standing body. */
function distanceToBody(cat: CatSpot, point: Point): number {
  return Math.hypot(
    cat.position.x - point.x,
    cat.position.y - cat.rig.standingHeight / 2 - point.y,
  );
}

/**
 * Decides what a tap means. First the cats' drawn shapes, front cat first; then
 * the generous padded touch targets, nearest cat first; then the floor (the
 * nearer cat walks there); anything else (wall, window) means nothing for now.
 */
export function resolveTap(point: Point, cats: readonly CatSpot[]): TapResult {
  const drawn = cats
    .slice()
    .sort((a, b) => b.depth - a.depth)
    .find((cat) => onDrawnShape(cat, point));
  if (drawn) {
    return { kind: 'cat', cat: drawn.name };
  }
  const padded = cats
    .filter((cat) => inside(catHitBox(cat.position, cat.name, cat.rig), point))
    .slice()
    .sort((a, b) => distanceToBody(a, point) - distanceToBody(b, point))[0];
  if (padded) {
    return { kind: 'cat', cat: padded.name };
  }
  if (point.y < FLOOR_LINE) {
    return { kind: 'none' };
  }
  const nearest = cats
    .slice()
    .sort(
      (a, b) =>
        Math.hypot(a.position.x - point.x, a.position.y - point.y) -
        Math.hypot(b.position.x - point.x, b.position.y - point.y),
    )[0];
  return nearest ? { kind: 'floor', cat: nearest.name, point } : { kind: 'none' };
}

/** A front prop's depth and the y of its bottom edge. */
export interface FrontProp {
  readonly z: number;
  readonly bottom: number;
}

/**
 * Display depth of a cat. Cats sit at the layout's `cat_z`, so props marked
 * front cover them, as when a cat stands behind the basket. A cat whose ground
 * line is below a front prop's bottom edge stands nearer the viewer than that
 * prop and is drawn over it. Among cats, the nearer one is drawn last.
 */
export function catDepth(
  layout: RoomLayout,
  groundY: number,
  fronts: readonly FrontProp[],
): number {
  let depth = layout.cat_z;
  for (const prop of fronts) {
    if (groundY >= prop.bottom) {
      depth = Math.max(depth, prop.z + 0.5);
    }
  }
  // Ground lines stay far below 10 000, so this never reaches the next prop.
  return depth + groundY / 100_000;
}

/** Walking speed in art units per second. */
export const WALK_SPEED = 240;

/** Walk duration for a distance, never shorter than a few steps. */
export function walkDuration(from: Point, to: Point): number {
  return Math.max(450, (Math.hypot(to.x - from.x, to.y - from.y) / WALK_SPEED) * 1000);
}

/** One side of a head bump: which cat, its rig and its head-bump pose. */
export interface BumpingCat {
  readonly name: CatName;
  readonly rig: Rig;
  readonly pose: PoseState;
}

/**
 * Anchor distance at which `left` (facing right) and `right` (facing left,
 * standing `dy` lower) touch heads, from the head shapes in their poses.
 */
export function headContact(left: BumpingCat, right: BumpingCat, dy: number): number | undefined {
  return contactDistance(
    headEllipse(left.rig, left.pose, rigAnchor(left.name, left.rig)),
    headEllipse(right.rig, right.pose, rigAnchor(right.name, right.rig)),
    dy,
  );
}

/** What the game knows about a cat when deciding what a tap does. */
export interface CatMotion {
  readonly position: Point;
  /** Its walk's end point while walking, else its position. */
  readonly destination: Point;
  readonly walking: boolean;
}

export type TapAction =
  /** The cat shows its warm reaction; a walking cat keeps its end point. */
  | { readonly kind: 'react'; readonly cat: CatName; readonly whileWalking: boolean }
  /** The cat walks (or re-targets) from where it is now to `target`. */
  | { readonly kind: 'walk'; readonly cat: CatName; readonly target: Point }
  | { readonly kind: 'none' };

/**
 * Turns a resolved tap into an action. A walk, once started, always reaches
 * its end point unless a floor tap re-targets it, and a re-target goes through
 * the same spacing rule as any walk (against where the other cat will be). So
 * a cat only ever comes to rest at a spot the spacing rule approved.
 */
export function planTap(
  tap: TapResult,
  cats: Readonly<Record<CatName, CatMotion>>,
  areas: Readonly<Record<CatName, Rect>>,
): TapAction {
  switch (tap.kind) {
    case 'cat':
      return { kind: 'react', cat: tap.cat, whileWalking: cats[tap.cat].walking };
    case 'floor': {
      const other: CatName = tap.cat === 'naval' ? 'misia' : 'naval';
      const target = walkTarget(
        tap.point,
        cats[tap.cat].position,
        cats[other].destination,
        areas[tap.cat],
      );
      // No allowed spot: an idle cat stays, a walking cat keeps its end point.
      return target ? { kind: 'walk', cat: tap.cat, target } : { kind: 'none' };
    }
    case 'none':
      break;
  }
  return { kind: 'none' };
}
