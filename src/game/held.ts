/**
 * Where a held prop goes: on a character's anchor (rig.json `anchors`, e.g.
 * a cat's `mouth`, Mrs Helenka's `hold-near`), with the prop's grip
 * (layout.json `held`) on it. Pure; the scene reads the anchors as drawn.
 */
import type { RoomLayout } from './art';
import type { Rect } from './layout';
import type { Point } from './play';
import { resolvePose, transformPoint, worldMatrices, type Pose, type Rig, type Vec2 } from './rig';

/** Where a held prop's drawing is held, in its own units from its top-left corner. */
export function heldGrip(layout: RoomLayout, name: string): Point {
  const grip = layout.held?.[name]?.grip;
  if (!grip) {
    throw new Error(`layout.json has no held prop ${name}`);
  }
  return { x: grip[0], y: grip[1] };
}

/** An anchor of a rig in a pose, in rig canvas units (facing right). */
export function anchorInRig(rig: Rig, pose: Pose, name: string): Point {
  const anchor = rig.anchors?.[name];
  if (!anchor) {
    throw new Error(`rig has no anchor ${name}`);
  }
  const matrix = worldMatrices(rig, resolvePose(rig, pose))[anchor.part];
  if (!matrix) {
    throw new Error(`rig has no part ${anchor.part}`);
  }
  const [x, y] = transformPoint(matrix, anchor.offset);
  return { x, y };
}

/**
 * That anchor in the room: the character's ground point `at` is its rig's
 * `origin` (anchor x, ground line), and facing left mirrors it about `at`.
 */
export function anchorInRoom(local: Point, origin: Vec2, at: Point, facing: 1 | -1): Point {
  return { x: at.x + facing * (local.x - origin[0]), y: at.y + (local.y - origin[1]) };
}

/**
 * How a held drawing of `size` is placed so its `grip` lies on `at`, mirrored
 * with its holder's `facing`: the image's origin (0–1) at the grip, put at
 * `at`, its horizontal scale negative when facing left.
 */
export function heldPlacement(
  at: Point,
  grip: Point,
  size: { readonly width: number; readonly height: number },
  facing: 1 | -1,
): {
  readonly x: number;
  readonly y: number;
  readonly originX: number;
  readonly originY: number;
  readonly flip: 1 | -1;
} {
  return {
    x: at.x,
    y: at.y,
    originX: grip.x / size.width,
    originY: grip.y / size.height,
    flip: facing,
  };
}

/** The room rectangle a held drawing of `size` covers under `placement`. */
export function heldRect(
  placement: ReturnType<typeof heldPlacement>,
  size: { readonly width: number; readonly height: number },
): Rect {
  const a = placedPoint(placement, size, { x: 0, y: 0 });
  const b = placedPoint(placement, size, { x: size.width, y: size.height });
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
}

/** Where a point of the drawing (own units) lands in the room under `placement`. */
export function placedPoint(
  placement: ReturnType<typeof heldPlacement>,
  size: { readonly width: number; readonly height: number },
  point: Point,
): Point {
  return {
    x: placement.x + placement.flip * (point.x - placement.originX * size.width),
    y: placement.y + (point.y - placement.originY * size.height),
  };
}
