/**
 * Pure rules for Mrs Helenka in the room: where she stands on the floor,
 * which row she walks on, where she comes in from and where she stops, and
 * the spot on the dresser she pats while she looks for her glasses. No
 * Phaser imports, and no JSON either: the rules take her rig and poses (the
 * game passes `HELENKA_RIG` and `HELENKA_POSES` from `art.ts`), so a test
 * outside the bundler can run them on the exported files too. All
 * coordinates are art coordinates (see `room.ts`).
 */
import type { RoomLayout } from './art';
import type { Rect } from './layout';
import { FLOOR_TOP, type FrontProp, type Point } from './play';
import { frontProps, propRect } from './props';
import { resolvePose, transformPoint, worldMatrices, type Poses, type Rig, type Vec2 } from './rig';
import { artSafeArea } from './room';

/** The poses the game uses (art/helenka/REPORT.md lists all thirteen). */
export type HelenkaPose =
  | 'stand'
  | 'walk-a'
  | 'walk-b'
  | 'touch-nose'
  | 'pat-spot'
  | 'bend-down'
  | 'take'
  | 'delighted'
  | 'reach-up'
  | 'pocket'
  | 'give'
  | 'carry'
  | 'place-high';

/** Her exported rig and poses (art/helenka/export/helenka/). */
export interface HelenkaArt {
  readonly rig: Rig;
  readonly poses: Poses;
}

/**
 * The point of her rig canvas that stands on the floor: the joint of her
 * body (the root part, between her feet) on the ground line.
 */
export function helenkaAnchor(rig: Rig): Vec2 {
  const body = rig.parts.find((part) => part.parent === null);
  return [body?.pivot[0] ?? 0, rig.ground];
}

/** Her ground shadow relative to her anchor: under both shoes. */
export const HELENKA_SHADOW = { center: [10, -4] as Vec2, size: [190, 18] as Vec2 };

/**
 * The row she walks and stands on (her ground line): between the bottom of
 * the lowest furniture drawn in front of the cats (the basket, 720) and the
 * nearest row a cat walks on ({@link FLOOR_TOP}, 728). So by the cats' floor
 * rule she is drawn in front of all furniture and behind every cat on the
 * floor: she never stands on a cat and never hides one, and the cats keep
 * their whole play area.
 */
export function helenkaRow(fronts: readonly FrontProp[]): number {
  const lowest = Math.max(...fronts.map((prop) => prop.bottom));
  return (lowest + FLOOR_TOP) / 2;
}

/**
 * How long she takes to ease from one pose into the next, in milliseconds
 * (HelenkaActor): a hand that moves with a pose arrives when this is over.
 */
export const HELENKA_POSE_CHANGE = 520;

/** Her walking speed in art units per second: slower than the cats, an old lady's pace. */
export const HELENKA_WALK_SPEED = 120;

/** Walk duration in milliseconds for a distance. */
export function helenkaWalkDuration(from: Point, to: Point): number {
  return (Math.hypot(to.x - from.x, to.y - from.y) / HELENKA_WALK_SPEED) * 1000;
}

/**
 * Where she pats the dresser while she looks for her glasses: right beside
 * the geranium, on its right, at the dresser's top edge (her hand, reaching
 * from her row, ends on the top drawer below it).
 */
export function patSpot(layout: RoomLayout): Point {
  const dresser = propRect(layout, 'dresser');
  const geranium = propRect(layout, 'geranium');
  return { x: geranium.x + geranium.width, y: dresser.y };
}

/**
 * Where her near hand's holding point is in a pose, relative to her anchor,
 * facing right (rig.json `anchors.hold-near`).
 */
export function nearHand(art: HelenkaArt, pose: HelenkaPose): Point {
  return handIn(art, pose, 'hold-near');
}

/**
 * Where her far hand's holding point is in a pose, relative to her anchor,
 * facing right (rig.json `anchors.hold-far`): the hand raised in `reach-up`.
 */
export function farHand(art: HelenkaArt, pose: HelenkaPose): Point {
  return handIn(art, pose, 'hold-far');
}

function handIn(
  { rig, poses }: HelenkaArt,
  pose: HelenkaPose,
  anchor: 'hold-near' | 'hold-far',
): Point {
  const hold = rig.anchors?.[anchor];
  const source = poses[pose];
  if (!hold || !source) {
    throw new Error(`no ${anchor} in ${pose}`);
  }
  const matrix = worldMatrices(rig, resolvePose(rig, source))[hold.part];
  if (!matrix) {
    throw new Error(`no part ${hold.part}`);
  }
  const [x, y] = transformPoint(matrix, hold.offset);
  const [anchorX, ground] = helenkaAnchor(rig);
  return { x: x - anchorX, y: y - ground };
}

/**
 * The way she faces when she takes the glasses: towards the dresser, as the
 * glasses beat turns her to watch Misia's step (src/game/glasses.ts).
 */
export const HAND_OVER_FACING = 1;

/**
 * Where her near hand holds the glasses at the hand-over, in art
 * coordinates, standing at `at` and facing `facing` in `take`: what Misia's
 * hand-over stance, the anchor the glasses travel to and Misia's stepping
 * clear are all worked out from, each when it is used.
 */
export function handAtHandOver(art: HelenkaArt, at: Point, facing: 1 | -1): Point {
  const hand = nearHand(art, 'take');
  return { x: at.x + facing * hand.x, y: at.y + hand.y };
}

/**
 * Her horizontal reach from her anchor, either way, in any pose this PR uses:
 * half her canvas width at most. Used to keep her start off screen.
 */
export const HELENKA_REACH = 260;

/** Gap kept between her silhouette and the sides of the safe area. */
export const HELENKA_SIDE_GAP = 12;

/**
 * Where she stops: on her row, so that her near hand in `pat-spot`, facing
 * right, lands on the {@link patSpot} beside the geranium. That puts her at
 * the dresser's left end, inside the safe area on every screen, and left of
 * the glasses' red temple arm under the dresser: the part of it the basket
 * leaves bare stays in full view in every pose she uses there (checked on
 * the exported art in e2e/prop-art.spec.ts), so the child can find it.
 */
export function helenkaSpot(layout: RoomLayout, art: HelenkaArt): Point {
  const hand = nearHand(art, 'pat-spot');
  const spot = patSpot(layout);
  return { x: spot.x - hand.x, y: helenkaRow(frontProps(layout)) };
}

/**
 * Where she comes in from: the door is off screen to the right, beyond the
 * dresser, so she enters from the right edge of the view (the visible part of
 * the room on this screen), fully out of sight, on her row.
 */
export function helenkaStart(layout: RoomLayout, view: Rect): Point {
  return {
    x: view.x + view.width + HELENKA_REACH,
    y: helenkaRow(frontProps(layout)),
  };
}

/**
 * How long she fades as she walks on out of the room where the view reaches
 * past the room art (helenkaExit), in milliseconds.
 */
export const HELENKA_EXIT_FADE = 800;

/**
 * Where she leaves the room at the end (scene 7): out to the right as she
 * came in, past the edge of the view, but never further than just past the
 * right edge of the room art. Where the view reaches further (a very wide
 * screen) she would still be seen there: she walks on a few steps and fades
 * out as she goes (`fade`, {@link HELENKA_EXIT_FADE}). So her exit takes the
 * same time at most on every screen ({@link helenkaExitLongest}).
 */
export function helenkaExit(layout: RoomLayout, view: Rect): { at: Point; fade: boolean } {
  const viewEdge = view.x + view.width + HELENKA_REACH;
  const artEdge = layout.canvas[0] + HELENKA_REACH;
  return {
    at: { x: Math.min(viewEdge, artEdge), y: helenkaRow(frontProps(layout)) },
    fade: artEdge < viewEdge,
  };
}

/**
 * The longest her exit takes from `from`, whatever the view, in
 * milliseconds: the walk to just past the room art's right edge, then the
 * walk on as she fades.
 */
export function helenkaExitLongest(layout: RoomLayout, from: Point): number {
  const out = { x: layout.canvas[0] + HELENKA_REACH, y: helenkaRow(frontProps(layout)) };
  return helenkaWalkDuration(from, out) + HELENKA_EXIT_FADE;
}

/** How far she walks on while she fades out (helenkaExit), in art units. */
export const HELENKA_FADE_WALK = (HELENKA_WALK_SPEED * HELENKA_EXIT_FADE) / 1000;

/** The safe area minus her side gap: where her whole silhouette must end up. */
export function helenkaStage(layout: RoomLayout): Rect {
  const safe = artSafeArea(layout);
  return {
    x: safe.x + HELENKA_SIDE_GAP,
    y: safe.y,
    width: safe.width - 2 * HELENKA_SIDE_GAP,
    height: safe.height,
  };
}
