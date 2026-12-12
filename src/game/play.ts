/**
 * Pure rules for free play in the room: where the cats stand, what a tap hits,
 * where a cat may walk and how cats stack against props. No Phaser imports.
 * All coordinates are art coordinates (see `room.ts`).
 */
import type { CatName, CharacterName, RoomLayout } from './art';
import type { Rect } from './layout';
import type { PartMasks } from './mask';
import { transformPoint, type PoseState, type Rig, type Vec2 } from './rig';
import type { MovingProp, PropId, PropPart, PropSpot, Sill } from './props';
import { contactDistance, headEllipse, paintedAt, type DrawnPart } from './shape';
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
 * else where it stands; undefined while it is off the floor (on the
 * windowsill), out of the walker's way. The tapped point is moved into the
 * walker's area; if that ends too close to the other cat, the walker stops
 * beside it at the minimum gap (on the side it comes from, else the far
 * side), else a row in front of or behind it. A result is never
 * {@link tooClose} to `other`.
 */
export function walkTarget(
  tap: Point,
  walker: Point,
  other: Point | undefined,
  area: Rect,
): Point | undefined {
  const target = clampToRect(tap, area);
  if (!other) {
    return target;
  }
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

/**
 * How near a walking cat may pass the other cat: an ellipse around the other
 * cat's ground point, as wide as the spacing rule's gap and as deep as its
 * row ({@link MIN_CAT_GAP}, {@link SAME_ROW}). 1 is on the ellipse, below 1
 * inside it.
 */
export function clearance(point: Point, other: Point): number {
  return Math.hypot((point.x - other.x) / MIN_CAT_GAP, (point.y - other.y) / SAME_ROW);
}

/** Art units between the points a walk cut short may stop at. */
const ROUTE_STEP = 4;

/**
 * How far along a straight walk (0–1) the walker keeps outside an obstacle's
 * clearance; 1 when it never enters it. A walker that starts inside the
 * clearance (two cats after a head bump) counts as outside while it gets no
 * nearer than it started.
 *
 * Exact, not sampled: in clearance units (x over {@link MIN_CAT_GAP}, y over
 * {@link SAME_ROW}) the squared distance along the walk is a quadratic in
 * its share `t`, so the first share at which it drops below the limit is a
 * root of that quadratic. (Checking points a few units apart let a walk dip
 * a hair inside the clearance between two of them.)
 */
function clearUntil(from: Point, to: Point, obstacle: Point): number {
  const limit = Math.min(1, clearance(from, obstacle)) - GAP_TOLERANCE;
  const ax = (from.x - obstacle.x) / MIN_CAT_GAP;
  const ay = (from.y - obstacle.y) / SAME_ROW;
  const dx = (to.x - from.x) / MIN_CAT_GAP;
  const dy = (to.y - from.y) / SAME_ROW;
  const a = dx * dx + dy * dy;
  if (a === 0) {
    return 1;
  }
  // |start + t·d|² = a·t² + b·t + c, compared with limit².
  const b = 2 * (ax * dx + ay * dy);
  const c = ax * ax + ay * ay - limit * limit;
  const discriminant = b * b - 4 * a * c;
  if (discriminant <= 0) {
    return 1;
  }
  // The start is never inside (limit is below its own clearance), so the
  // smaller root is where the walk enters, if it does so before its end.
  const enters = (-b - Math.sqrt(discriminant)) / (2 * a);
  return enters > 0 && enters < 1 ? enters : 1;
}

/** Whether a straight walk keeps the clearance of every obstacle. */
export function clearWalk(from: Point, to: Point, obstacles: readonly Point[]): boolean {
  return obstacles.every((obstacle) => clearUntil(from, to, obstacle) === 1);
}

/** How much beyond the clearance a lane runs, in art units. */
const LANE_MARGIN = 0.5;

/** How far a waypoint lies beside an obstacle, in spacing gaps. */
const DETOUR_SHIFTS = [0, -0.5, 0.5, -0.75, 0.75, -1, 1];

/** Length of a walk from `from` through `points`. */
function routeLength(from: Point, points: readonly Point[]): number {
  let length = 0;
  let start = from;
  for (const point of points) {
    length += Math.hypot(point.x - start.x, point.y - start.y);
    start = point;
  }
  return length;
}

/** A walk's route, and whether it reaches the tapped target. */
export interface WalkRoute {
  /**
   * The points to walk through, in order: ending with the target when it is
   * reached, else with where the cat stops short; empty when it stays.
   */
  readonly points: readonly Point[];
  /** False when the walk was cut short (or the cat stays) for the other cat. */
  readonly reached: boolean;
}

/**
 * The points a cat walks through to reach `to`, ending with `to`. `obstacles`
 * are where the other cat stands (the other cat never walks at the same time,
 * see {@link planTap}). A straight walk that keeps their {@link clearance}
 * stays straight. Otherwise the shortest of these detours that stays inside
 * `area` and keeps the clearance on every leg:
 *
 * - one waypoint on a lane line in front of or behind the first obstacle the
 *   walk would pass, level with it or up to a gap to either side;
 * - the whole lane: straight forward or back to a lane line, along it, and
 *   straight to the target.
 *
 * The lane lines come from the geometry: on each side, the line nearest to
 * the obstacle that clears its ellipse, and the walk area's edge on that side.
 *
 * So the cats pass one behind the other and the nearer one is drawn in front.
 * If no detour fits, the walker stops at the last point of the straight walk
 * that keeps the clearance and is not {@link tooClose} to the other cat, or
 * stays where it is (no points) when it already stands there, rather than
 * walking through it; such a route has `reached` false. So every route ends
 * where a cat may rest, as walkTarget's end points do.
 */
export function walkRoute(
  from: Point,
  to: Point,
  obstacles: readonly Point[],
  area: Rect,
): WalkRoute {
  if (clearWalk(from, to, obstacles)) {
    return { points: [to], reached: true };
  }
  // The obstacle the straight walk reaches first.
  const first = obstacles
    .map((obstacle) => ({ obstacle, clearUntil: clearUntil(from, to, obstacle) }))
    .filter((pass) => pass.clearUntil < 1)
    .sort((a, b) => a.clearUntil - b.clearUntil)[0];
  if (!first) {
    return { points: [to], reached: true };
  }
  const { x, y } = first.obstacle;
  const laneLines = [
    y + SAME_ROW + LANE_MARGIN,
    area.y + area.height,
    y - SAME_ROW - LANE_MARGIN,
    area.y,
  ];
  const detours = laneLines.flatMap((laneY) => {
    const lane = [
      { x: from.x, y: laneY },
      { x: to.x, y: laneY },
    ];
    const ways = DETOUR_SHIFTS.map((shift) => [{ x: x + shift * MIN_CAT_GAP, y: laneY }]);
    return [...ways, lane].map((waypoints) => waypoints.concat(to));
  });
  const valid = (route: readonly Point[]): boolean =>
    route.every(
      (point, i) =>
        inside(area, point) && clearWalk(i === 0 ? from : (route[i - 1] ?? from), point, obstacles),
    );
  const best = detours.filter(valid).sort((a, b) => routeLength(from, a) - routeLength(from, b))[0];
  if (best) {
    return { points: best, reached: true };
  }
  // Stop short: the last point before the clearance is entered that is also
  // a lawful resting spot; the start itself if there is none.
  const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / ROUTE_STEP));
  for (let i = Math.floor(first.clearUntil * steps); i > 0; i--) {
    const t = i / steps;
    const stop = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
    if (obstacles.every((obstacle) => !tooClose(stop, obstacle))) {
      return { points: [stop], reached: false };
    }
  }
  return { points: [], reached: false };
}

/**
 * What follows a walk: `release` starts the walk the other cat waits for
 * (see {@link planTap}); `greet` lets the walker go on to a head bump if the
 * other cat is close and idle; `rest` just stops. A walk cut short for the
 * other cat still hands over the turn, but never greets: it did not get where
 * the child asked.
 */
export function afterWalk(reached: boolean, otherWaits: boolean): 'release' | 'greet' | 'rest' {
  if (otherWaits) {
    return 'release';
  }
  return reached ? 'greet' : 'rest';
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

/**
 * A cat's standing silhouette box: as wide as its widest reach on both sides
 * of its anchor (so it holds the cat whichever way it faces) and as tall as
 * it stands, from its ground line up.
 */
export function catBodyBox(position: Point, cat: CatName, rig: Rig): Rect {
  const reach = catReach(cat, rig);
  return {
    x: position.x - reach,
    y: position.y - rig.standingHeight,
    width: 2 * reach,
    height: rig.standingHeight,
  };
}

/** A cat's generous touch box: its standing silhouette box plus padding. */
export function catHitBox(position: Point, cat: CatName, rig: Rig): Rect {
  const body = catBodyBox(position, cat, rig);
  return {
    x: body.x - TOUCH_PADDING,
    y: body.y - TOUCH_PADDING,
    width: body.width + 2 * TOUCH_PADDING,
    height: body.height + 2 * TOUCH_PADDING,
  };
}

/**
 * Share of a cat's standing height, measured up from its ground line, that the
 * padded touch target leaves to the floor: about the height of its legs.
 *
 * The silhouette box is as wide as the cat's widest reach at every height, so
 * at leg height it covers a strip of bare floor on both sides of the legs (and
 * its padding another 32 units below the paws). A child who wants to send the
 * active cat next to the other one taps exactly there, and a cat tap would
 * make the other cat active instead. So the padded target ends above the legs.
 * It is only the fallback: the painted pixels of every visible part are tested
 * first (see `paintedAt` in `shape.ts`), so a tap on the legs, the paws or the
 * lower torso below this line still hits the cat, while a near miss beside
 * them is a floor tap and the head and body keep their generous margin.
 */
export const LEG_SHARE = 0.35;

/** The padded touch target: the hit box without the floor strip at leg height. */
export function catTouchTarget(position: Point, cat: CatName, rig: Rig): Rect {
  const box = catHitBox(position, cat, rig);
  const bottom = position.y - rig.standingHeight * LEG_SHARE;
  return { ...box, height: bottom - box.y };
}

/**
 * A sleeping cat's generous touch target (scene 0): fitted to how it lies,
 * not to the space it would take standing. The box round its drawn parts
 * (each part's whole texture, as drawn now, breathing included) plus
 * {@link TOUCH_PADDING}; undefined when nothing is drawn.
 */
export function sleepingTouchTarget(
  parts: readonly DrawnPart[],
  masks: PartMasks,
): Rect | undefined {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const { id, toArt } of parts) {
    const mask = masks[id];
    if (!mask) {
      continue;
    }
    for (const corner of [
      [0, 0],
      [mask.width, 0],
      [0, mask.height],
      [mask.width, mask.height],
    ] as const) {
      const [x, y] = transformPoint(toArt, corner);
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  return left === Infinity
    ? undefined
    : {
        x: left - TOUCH_PADDING,
        y: top - TOUCH_PADDING,
        width: right - left + 2 * TOUCH_PADDING,
        height: bottom - top + 2 * TOUCH_PADDING,
      };
}

export interface CatSpot {
  readonly name: CatName;
  readonly position: Point;
  readonly rig: Rig;
  /**
   * Lying asleep, or still getting up from sleep (scene 0): its padded
   * touch target is fitted to the silhouette drawn now
   * ({@link sleepingTouchTarget}), not to the box it fills standing.
   */
  readonly lying?: boolean;
  /** Display depth; the higher cat is drawn in front. */
  readonly depth: number;
  /**
   * The visible parts exactly as they are drawn now: pose (including a blink),
   * facing and squash (see `DrawnPart` in `shape.ts`).
   */
  readonly parts: readonly DrawnPart[];
  /** Alpha masks of the cat's part textures, keyed by part id. */
  readonly masks: PartMasks;
}

export type TapResult =
  | { readonly kind: 'cat'; readonly cat: CatName }
  /** Mrs Helenka, hit on her drawing (the story answers it, see `story.ts`). */
  | { readonly kind: 'helenka' }
  /** The box with two holes, a toy on a later day (the scene answers it, see `night.ts`). */
  | { readonly kind: 'toy' }
  /** A prop that answers taps (see `props.ts`), hit at `point`. */
  | { readonly kind: 'prop'; readonly prop: PropId; readonly point: Point }
  | { readonly kind: 'floor'; readonly point: Point }
  | { readonly kind: 'none' };

/**
 * A tap as the scene carries it: what it hit, and the play time it was made
 * at. Created once, where the tap is resolved; every notice of a play the tap
 * starts (a landing, a prop's answer, a head bump), also after it waited in
 * a queue or a walk, takes its `since` from `at`, never from the clock.
 */
export interface Tap {
  readonly result: TapResult;
  /** A request made by tapping the cardboard box, kept with the original tap. */
  readonly box?: 'enter' | 'leave' | 'top';
  readonly at: number;
  /**
   * Its place in the order of the child's taps (larger: newer), kept by every
   * tap derived from it (the floor tap a jump down is for, a remembered
   * tap): which of two taps for a cat is the newer is decided by this.
   */
  readonly seq: number;
  /**
   * A floor tap predicted to walk its cat into a head bump: the walk that
   * carries it out records it for the counter when it starts.
   */
  readonly predictsBump?: boolean;
}

/** Whether a point lies on a cat's drawn shape as it is shown now. */
export function onDrawnShape(cat: CatSpot, point: Point): boolean {
  return paintedAt(cat.parts, cat.masks, [point.x, point.y]);
}

/**
 * Distance from a point to the middle of a cat's body: its standing body, or
 * the target it has asleep.
 */
function distanceTo({ cat, target }: { cat: CatSpot; target: Rect }, point: Point): number {
  return cat.lying
    ? Math.hypot(target.x + target.width / 2 - point.x, target.y + target.height / 2 - point.y)
    : Math.hypot(cat.position.x - point.x, cat.position.y - cat.rig.standingHeight / 2 - point.y);
}

/** Distance from a point to the middle of a prop's drawing. */
function distanceToProp(prop: PropSpot, point: Point): number {
  return Math.hypot(
    prop.bounds.x + prop.bounds.width / 2 - point.x,
    prop.bounds.y + prop.bounds.height / 2 - point.y,
  );
}

/**
 * The depth of the frontmost of a prop's drawings painted at `point`, or
 * undefined where none is: transparent parts of a drawing are no hit.
 */
export function propArtDepth(prop: PropSpot, point: Point): number | undefined {
  return artDepth(prop.art, prop.masks, point);
}

/** The same for art with a fixed answer ({@link ArtSpot}: Mrs Helenka, front furniture). */
export function spotArtDepth(spot: ArtSpot, point: Point): number | undefined {
  return artDepth(spot.parts, spot.masks, point);
}

/** The depth of the frontmost of the drawings painted at `point`, or undefined. */
function artDepth(
  parts: readonly PropPart[],
  masks: PartMasks,
  { x, y }: Point,
): number | undefined {
  let depth: number | undefined;
  for (const part of parts) {
    if (paintedAt([part], masks, [x, y]) && (depth === undefined || part.depth > depth)) {
      depth = part.depth;
    }
  }
  return depth;
}

/**
 * Art that takes part in the tap rules' visibility test with a fixed answer,
 * hit on its painted pixels like everything else: Mrs Helenka (`helenka`),
 * and furniture drawn in front of the cats, which answers nothing (`none`)
 * but hides whatever is drawn behind it, so a tap on the dresser never
 * reaches a cat behind it, not even through the cat's margin.
 */
export interface ArtSpot {
  readonly result: TapResult;
  /** Its drawings as drawn now, each with its display depth. */
  readonly parts: readonly PropPart[];
  readonly masks: PartMasks;
}

/** Something whose drawing lies under the finger, with the depth it is drawn at. */
interface ArtHit {
  readonly result: TapResult;
  /** The depth the scene draws it at (cats: {@link drawDepth}). */
  readonly depth: number;
  /** Tie-break at equal depth: a cat's place in {@link STACKING}; props -1. */
  readonly stacking: number;
}

/**
 * Decides what a tap means, from the most precise hit to the most generous:
 *
 * 1. drawn art under the finger, cats, props, Mrs Helenka and the furniture
 *    in front of the cats alike (`others`, see {@link ArtSpot}): whatever is
 *    drawn in front wins, by the depth the scene draws with (cats by
 *    {@link drawDepth}, as {@link compareDrawn} orders them; props by their
 *    image's depth). So a yarn ball rolled in front of a cat takes the tap
 *    there, and a cat in front of a prop takes it. Cats and props alike are
 *    hit on their painted pixels only (alpha masks, see `shape.ts`): the
 *    transparent parts of a drawing never shadow what is drawn behind;
 * 2. the cats' generous padded touch targets (see {@link catTouchTarget}),
 *    nearest cat first;
 * 3. the props' generous touch targets (boxes, never hits by themselves),
 *    the prop whose middle is nearest first;
 * 4. the floor, where the active cat walks (see {@link planTap}); anything
 *    else (wall) means nothing.
 */
export function resolveTap(
  point: Point,
  cats: readonly CatSpot[],
  props: readonly PropSpot[] = [],
  others: readonly ArtSpot[] = [],
): TapResult {
  const front = drawnHit(point, cats, props, others);
  if (front) {
    return front.result;
  }
  const padded = cats
    .flatMap((cat) => {
      const target = cat.lying
        ? sleepingTouchTarget(cat.parts, cat.masks)
        : catTouchTarget(cat.position, cat.name, cat.rig);
      return target && inside(target, point) ? [{ cat, target }] : [];
    })
    .sort((a, b) => distanceTo(a, point) - distanceTo(b, point))[0]?.cat;
  if (padded) {
    return { kind: 'cat', cat: padded.name };
  }
  const nearProp = props
    .filter((prop) => inside(prop.target, point))
    .slice()
    .sort((a, b) => distanceToProp(a, point) - distanceToProp(b, point))[0];
  if (nearProp) {
    return { kind: 'prop', prop: nearProp.id, point };
  }
  return point.y < FLOOR_LINE ? { kind: 'none' } : { kind: 'floor', point };
}

/**
 * The frontmost drawing under the finger, with the depth it is drawn at: the
 * first rule of {@link resolveTap}, undefined where nothing is painted.
 */
export function drawnHit(
  point: Point,
  cats: readonly CatSpot[],
  props: readonly PropSpot[] = [],
  others: readonly ArtSpot[] = [],
): { readonly result: TapResult; readonly depth: number } | undefined {
  const art: ArtHit[] = [
    ...cats
      .filter((cat) => onDrawnShape(cat, point))
      .map((cat) => ({
        result: { kind: 'cat', cat: cat.name } as const,
        depth: drawDepth(cat.name, cat.depth),
        stacking: STACKING.indexOf(cat.name),
      })),
    ...props.flatMap((prop) => {
      const depth = propArtDepth(prop, point);
      return depth === undefined
        ? []
        : [{ result: { kind: 'prop', prop: prop.id, point } as const, depth, stacking: -1 }];
    }),
    ...others.flatMap((other) => {
      const depth = artDepth(other.parts, other.masks, point);
      return depth === undefined ? [] : [{ result: other.result, depth, stacking: -1 }];
    }),
  ];
  return art.sort((a, b) => b.depth - a.depth || b.stacking - a.stacking)[0];
}

/**
 * Which cat is drawn on top when both stand at the same depth (the same
 * ground line, as in a head bump): later in this list is on top. Explicit, so
 * hit order and draw order never depend on creation order or sort details.
 */
export const STACKING: readonly CatName[] = ['naval', 'misia'];

/**
 * Depth step between the cats at equal depth: a hundredth of a ground-line
 * unit in {@link catDepth}, far too small to change the order of cats that
 * stand visibly apart.
 */
const STACKING_STEP = 1e-7;

/**
 * The depth a cat is drawn at: its {@link catDepth} plus its place in
 * {@link STACKING}. The scene sets exactly this depth (CatView.place), and the
 * tap rules order the cats by it, so the cat drawn on top is the one a tap
 * hits first.
 */
export function drawDepth(cat: CharacterName, depth: number): number {
  return depth + stackingIndex(cat) * STACKING_STEP;
}

/**
 * A character's place in {@link STACKING}; Mrs Helenka, who is not in it,
 * goes below both cats at equal depth (-1).
 */
function stackingIndex(name: CharacterName): number {
  return name === 'helenka' ? -1 : STACKING.indexOf(name);
}

/**
 * Orders two cats as they are drawn: negative when `a` is drawn below `b`.
 * By draw depth; should two draw depths still be equal, by {@link STACKING},
 * which is also the order the scene creates the cats in, and Phaser's stable
 * depth sort keeps creation order among equal depths.
 */
export function compareDrawn(
  a: { readonly name: CharacterName; readonly depth: number },
  b: { readonly name: CharacterName; readonly depth: number },
): number {
  return (
    drawDepth(a.name, a.depth) - drawDepth(b.name, b.depth) ||
    stackingIndex(a.name) - stackingIndex(b.name)
  );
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

/**
 * The depth a cat is drawn and hit at, before its place in STACKING:
 * {@link catDepth} by its ground line, but never further back than the
 * floor's first row ({@link FLOOR_TOP}), also in the air and on the
 * windowsill. Mrs Helenka walks on a row behind that (`helenkaRow`), so every
 * cat is always drawn, and takes taps, in front of her. Off the floor a cat
 * is thus also in front of the furniture drawn in front of the cats, which
 * its jump to the sill and the sill itself never overlap.
 */
export function catBodyDepth(
  layout: RoomLayout,
  groundY: number,
  fronts: readonly FrontProp[],
  floorTop = FLOOR_TOP,
): number {
  return catDepth(layout, Math.max(groundY, floorTop), fronts);
}

/**
 * Where a jump from `start` to `target` is at `t` (0 to 1): on the straight
 * line between them, raised by up to `lift` in the middle.
 */
export function jumpPoint(start: Point, target: Point, lift: number, t: number): Point {
  return {
    x: start.x + (target.x - start.x) * t,
    y: start.y + (target.y - start.y) * t - lift * 4 * t * (1 - t),
  };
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

/** The roof and shelf are close enough for their seated cats to overlap. */
export type ElevatedPerch = 'box-top' | 'shelf';
export type Perch = 'floor' | 'sill' | 'box' | ElevatedPerch;

/** What the game knows about a cat when deciding what a tap does. */
export interface CatMotion {
  readonly position: Point;
  /** Its walk's or jump's end point while it moves, else its position. */
  readonly destination: Point;
  readonly walking: boolean;
  /** In the middle of a jump onto the windowsill or down from it. */
  readonly airborne?: boolean;
  /**
   * On the windowsill: sitting there, or on the jump up. Such a cat is off
   * the floor and out of the other cat's way.
   */
  readonly onSill?: boolean;
  /** Sitting in the cardboard box or jumping in. */
  readonly onBox?: boolean;
  /** Sitting on or jumping onto one of the two perches by the shelf. */
  readonly elevated?: ElevatedPerch;
}

/** A perched cat is no obstacle to a cat moving on the floor. */
export function offFloor(cat: CatMotion): boolean {
  return cat.onSill === true || cat.onBox === true || cat.elevated !== undefined;
}

/** What planTap needs for an optional visit to the cardboard box. */
export interface BoxPlay {
  readonly request: Tap['box'];
  readonly launch: Point;
  readonly landing: Point | undefined;
}

export type TapAction =
  /** The cat shows its warm reaction; a walking cat keeps its end point. */
  | { readonly kind: 'react'; readonly cat: CatName; readonly whileWalking: boolean }
  /** The cat walks (or re-targets) from where it is now to `target`. */
  | { readonly kind: 'walk'; readonly cat: CatName; readonly target: Point }
  /** The cat walks to `target` below the window, then jumps onto the windowsill. */
  | { readonly kind: 'climb'; readonly cat: CatName; readonly target: Point }
  /** The cat walks to a safe take-off point and jumps into or onto the cardboard box. */
  | { readonly kind: 'box-enter'; readonly cat: CatName; readonly top?: true }
  /** The cat jumps straight from one perch to another. */
  | { readonly kind: 'perch-jump'; readonly cat: CatName; readonly perch: ElevatedPerch | 'sill' }
  /**
   * The cat jumps down from the windowsill to `landing`, then the tap `after`
   * is planned again from there (a floor tap: it walks on to the tapped point).
   */
  | {
      readonly kind: 'descend';
      readonly cat: CatName;
      readonly landing: Point;
      readonly after: TapResult;
    }
  /** A prop answers a tap at `point` (see `propReaction` in `props.ts`); no cat moves. */
  | { readonly kind: 'prop'; readonly prop: MovingProp; readonly point: Point }
  /**
   * The cat cannot start now (the other cat is walking or jumping, or it is
   * in the air itself): it remembers the tap (a newer one replaces it) and
   * the scene plans it again once the motion in the way has ended. `point`
   * is where the tap sends it, for turning towards it at once.
   */
  | {
      readonly kind: 'wait';
      readonly cat: CatName;
      readonly point: Point;
      readonly tap: TapResult;
    }
  | { readonly kind: 'none' };

/**
 * The cat floor taps steer before the child has tapped a cat: Naval, the big
 * calm cat on the left, so the very first floor tap already moves someone.
 */
export const FIRST_ACTIVE_CAT: CatName = 'naval';

/** The cat that is not `cat`. */
export function otherCat(cat: CatName): CatName {
  return cat === 'naval' ? 'misia' : 'naval';
}

/** What a tap does: which cat is active afterwards, and what happens. */
export interface TapPlan {
  readonly active: CatName;
  readonly action: TapAction;
}

/**
 * Whether carrying out `action` keeps the cat's turn: only a walk or a jump
 * does (`walk`, `climb`, `box-enter`, `descend`). A reaction, a prop's answer, a kept tap
 * or nothing ends it.
 */
export function holdsTurn(action: TapAction): boolean {
  return (
    action.kind === 'walk' ||
    action.kind === 'climb' ||
    action.kind === 'box-enter' ||
    action.kind === 'perch-jump' ||
    action.kind === 'descend'
  );
}

/**
 * When a cat's walk or jump has ended and the tap it kept (if any) has been
 * carried out as `action`: whether the other cat's kept tap gets its turn
 * now. It does unless the cat walks or jumps on (`movesOn`: what the scene
 * sees after carrying the action out, since a walk with no lawful route does
 * not start). So a turn never ends without handing the queue on.
 */
export function handsOnTurn(action: TapAction | undefined, movesOn: boolean): boolean {
  return !(action !== undefined && holdsTurn(action) && movesOn);
}

/**
 * Where a floor tap at `point` walks `cat` when the walk starts from `from`:
 * the tap clamped to its walk area and kept clear of the other cat as it
 * will stand (see {@link walkTarget}); undefined when no spot is allowed.
 * planTap walks there; the story's counter predicts head bumps with it.
 */
export function floorWalkTarget(
  point: Point,
  cat: CatName,
  from: Point,
  cats: Readonly<Record<CatName, CatMotion>>,
  areas: Readonly<Record<CatName, Rect>>,
): Point | undefined {
  const them = cats[otherCat(cat)];
  return walkTarget(point, from, offFloor(them) ? undefined : them.destination, areas[cat]);
}

/** Walking or in the air: a cat whose motion the other cat waits for. */
function moving(cat: CatMotion): boolean {
  return cat.walking || cat.airborne === true;
}

/**
 * Turns a resolved tap into the next active cat and an action.
 *
 * A tap on a cat makes it the active cat and it reacts (also when it already
 * was the active one), at once, whoever is walking. A floor tap always steers
 * the active cat, wherever the other cat stands; a floor tap during its own
 * walk re-targets it at once. A walk, once started, always reaches its end
 * point unless a floor tap re-targets it, and every walk goes through the
 * spacing rule against where the other cat stands. So a cat only ever comes
 * to rest at a spot the spacing rule approved.
 *
 * Only one cat walks at a time, so a walking cat always passes a standing one
 * (see {@link walkRoute}). A floor tap for the active cat while the other cat
 * walks makes it wait: the scene keeps the tapped point (one per cat, the
 * latest wins), the cat turns towards it at once to show the tap was heard,
 * and its walk starts, with target and route computed then, the moment the
 * other cat arrives. Tapping a cat, the waiting one included, only selects it
 * and never cancels a waiting walk; a waiting walk ends only by starting or by
 * a newer floor tap for that cat.
 *
 * Scene 1's props: a tap on the yarn, the cup or the box lets that prop
 * answer and moves no cat. A tap on the windowsill (`sill`) sends the active
 * cat below the window and up onto the sill; the next floor tap makes it jump
 * down and walk there. The sill holds one cat: with the other cat up there,
 * the active cat only comes below the window. A cat on the sill is off the
 * floor, so the floor rules ignore it, and a tap on the sill while it sits
 * there is a tap on it. Jumps follow the same turn-taking as walks: while one
 * cat walks or jumps the other waits, and a tap for a cat in the air waits
 * until it has landed. Nothing a tap does is ever lost or left half done.
 */
export function planTap(
  tap: TapResult,
  active: CatName,
  cats: Readonly<Record<CatName, CatMotion>>,
  areas: Readonly<Record<CatName, Rect>>,
  sill: Sill,
  box?: BoxPlay,
  floorBelowShelf?: Point,
): TapPlan {
  const me = cats[active];
  const them = cats[otherCat(active)];
  /** Where the other cat will be on the floor; undefined while it is on a perch. */
  const theirFloor = offFloor(them) ? undefined : them.destination;
  /** The active cat must wait: it is in the air, or the other cat moves. */
  const mustWait = me.airborne === true || (!moving(me) && moving(them));
  const none: TapPlan = { active, action: { kind: 'none' } };
  const wait = (point: Point): TapPlan => ({
    active,
    action: { kind: 'wait', cat: active, point, tap },
  });
  const descend = (landing: Point | undefined, after = tap): TapPlan =>
    landing ? { active, action: { kind: 'descend', cat: active, landing, after } } : none;
  const sillLanding = (): Point | undefined =>
    walkTarget(sill.floor, me.position, theirFloor, areas[active]);
  const shelfLanding = (): Point | undefined =>
    floorBelowShelf && walkTarget(floorBelowShelf, me.position, theirFloor, areas[active]);
  const react = (): TapPlan => ({
    active,
    action: { kind: 'react', cat: active, whileWalking: moving(me) },
  });
  const jump = (perch: ElevatedPerch | 'sill'): TapPlan => ({
    active,
    action: { kind: 'perch-jump', cat: active, perch },
  });

  if (box?.request === 'top') {
    if (me.elevated === 'box-top') {
      return react();
    }
    if (me.onBox === true || them.onBox === true || them.elevated !== undefined) {
      return none;
    }
    if (mustWait) {
      return wait(box.launch);
    }
    if (me.onSill === true) {
      return descend(sillLanding());
    }
    return me.elevated === 'shelf'
      ? jump('box-top')
      : { active, action: { kind: 'box-enter', cat: active, top: true } };
  }
  if (box?.request === 'enter') {
    if (me.onBox === true || them.onBox === true || them.elevated === 'box-top') {
      return none;
    }
    if (mustWait) {
      return wait(box.launch);
    }
    if (me.onSill === true) {
      return descend(sillLanding());
    }
    if (me.elevated !== undefined) {
      return descend(me.elevated === 'shelf' ? shelfLanding() : box.landing);
    }
    return { active, action: { kind: 'box-enter', cat: active } };
  }
  if (box?.request === 'leave') {
    if (me.onBox !== true) {
      return none;
    }
    return mustWait ? wait(box.launch) : descend(box.landing, { kind: 'none' });
  }

  switch (tap.kind) {
    case 'cat':
      return {
        active: tap.cat,
        action: { kind: 'react', cat: tap.cat, whileWalking: moving(cats[tap.cat]) },
      };
    case 'floor': {
      if (mustWait) {
        return wait(tap.point);
      }
      if (me.onSill === true) {
        return descend(sillLanding());
      }
      if (me.onBox === true || me.elevated === 'box-top') {
        return descend(box?.landing);
      }
      if (me.elevated === 'shelf') {
        return descend(shelfLanding());
      }
      const target = floorWalkTarget(tap.point, active, me.position, cats, areas);
      // No allowed spot: an idle cat stays, a walking cat keeps its end point.
      return target ? { active, action: { kind: 'walk', cat: active, target } } : none;
    }
    case 'prop': {
      if (tap.prop === 'shelf') {
        if (me.elevated === 'shelf') {
          return react();
        }
        if (them.elevated !== undefined || (me.elevated !== 'box-top' && me.onSill !== true)) {
          return none;
        }
        return mustWait ? wait(tap.point) : jump('shelf');
      }
      if (tap.prop !== 'windowsill') {
        return { active, action: { kind: 'prop', prop: tap.prop, point: tap.point } };
      }
      if (me.onSill === true && me.airborne !== true) {
        return { active, action: { kind: 'react', cat: active, whileWalking: false } };
      }
      if (mustWait) {
        return wait(sill.floor);
      }
      if (me.onBox === true || me.elevated === 'box-top') {
        return descend(box?.landing);
      }
      if (me.elevated === 'shelf') {
        return them.onSill === true ? descend(shelfLanding()) : jump('sill');
      }
      const target = walkTarget(sill.floor, me.position, theirFloor, areas[active]);
      if (!target) {
        return none;
      }
      return {
        active,
        action:
          them.onSill === true
            ? { kind: 'walk', cat: active, target }
            : { kind: 'climb', cat: active, target },
      };
    }
    case 'helenka':
    // The story answers taps on Mrs Helenka (see story.ts), the scene those
    // on the toy box; free play does nothing.
    case 'toy':
    case 'none':
      break;
  }
  return none;
}
