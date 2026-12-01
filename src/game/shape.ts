/**
 * Pure geometry of a posed cat in art coordinates: which point its drawn shape
 * covers, and how far apart two cats stand when their heads touch. No Phaser
 * imports.
 *
 * A tap hits a cat when it lands on a painted pixel of one of its visible
 * parts, under exactly the transform the part is drawn with. A part as drawn
 * is a {@link DrawnPart}: the matrix from its texture's pixels to art
 * coordinates. In the game the scene takes these matrices from the displayed
 * images themselves (`CatView.drawnParts`), so pose, facing and the squash of
 * a hop all come from the renderer; {@link drawnParts} computes the same
 * matrices from rig, pose and placement for the tests and the rules here.
 * Whether a texture pixel is painted comes from its {@link AlphaMask}, built
 * once from the loaded images.
 */
import {
  drawOrder,
  invert,
  multiply,
  transformPoint,
  worldMatrices,
  type Matrix,
  type PoseState,
  type Rig,
  type Vec2,
} from './rig';
import { maskPainted, type PartMasks } from './mask';

export interface Placement {
  /** Where the anchor stands, in art coordinates. */
  readonly position: { readonly x: number; readonly y: number };
  /** The anchor in the rig's canvas coordinates. */
  readonly anchor: Vec2;
  readonly facing: 1 | -1;
  /** Squash and stretch around the anchor (x, y); none by default. */
  readonly squash?: Vec2;
}

/** A visible part as drawn: which texture, and where its pixels land. */
export interface DrawnPart {
  /** Part id; its mask is `masks[id]`. */
  readonly id: string;
  /** Maps texture pixels (0..width, 0..height) to art coordinates. */
  readonly toArt: Matrix;
}

/**
 * Every visible part of a posed, placed cat, as `CatView` draws it: the root
 * at the anchor position scaled by facing and squash, the rig moved so the
 * anchor sits at the root, the part's own world matrix, and its texture
 * placed at `-origin * size` at `1 / pixelRatio` rig units per pixel.
 */
export function drawnParts(rig: Rig, pose: PoseState, placement: Placement): DrawnPart[] {
  const { position, anchor, facing, squash = [1, 1] } = placement;
  const root = multiply(
    [facing * squash[0], 0, 0, squash[1], position.x, position.y],
    [1, 0, 0, 1, -anchor[0], -anchor[1]],
  );
  const world = worldMatrices(rig, pose);
  const result: DrawnPart[] = [];
  for (const id of drawOrder(rig, pose)) {
    const part = rig.parts.find((candidate) => candidate.id === id);
    const matrix = world[id];
    if (!part || !matrix) {
      continue;
    }
    const texture: Matrix = [
      1 / rig.pixelRatio,
      0,
      0,
      1 / rig.pixelRatio,
      -part.origin[0] * part.size[0],
      -part.origin[1] * part.size[1],
    ];
    result.push({ id, toArt: multiply(root, multiply(matrix, texture)) });
  }
  return result;
}

/**
 * How far above the ground line a posed cat's drawing reaches, in rig
 * units: the highest corner of any visible part's texture as drawn (facing
 * and squash do not change it). Cheap enough for every displayed frame.
 */
export function drawnReach(rig: Rig, pose: PoseState): number {
  const parts = drawnParts(rig, pose, {
    position: { x: 0, y: 0 },
    anchor: [0, rig.ground],
    facing: 1,
  });
  let top = Infinity;
  for (const { id, toArt } of parts) {
    const part = rig.parts.find((candidate) => candidate.id === id);
    if (!part) {
      continue;
    }
    const width = part.size[0] * rig.pixelRatio;
    const height = part.size[1] * rig.pixelRatio;
    for (const corner of [
      [0, 0],
      [width, 0],
      [0, height],
      [width, height],
    ] as const) {
      top = Math.min(top, transformPoint(toArt, corner)[1]);
    }
  }
  return top === Infinity ? 0 : -top;
}

/**
 * Share of its standing reach ({@link drawnReach} of `stand`) a cat's
 * drawing must reach to count as upright: below it, it is drawn lying or
 * still getting up, and its touch target follows its drawing.
 */
export const UPRIGHT_SHARE = 0.9;

/** Whether `pose` is drawn upright: at least {@link UPRIGHT_SHARE} of `stand`'s reach. */
export function drawnUpright(rig: Rig, pose: PoseState, stand: PoseState): boolean {
  return drawnReach(rig, pose) >= UPRIGHT_SHARE * drawnReach(rig, stand);
}

/**
 * The box around every painted pixel of the drawn parts, in art
 * coordinates, or undefined when nothing is painted. Exact (pixel centres
 * through each part's matrix), so it is slow: for tests and one-off layout
 * checks, not for every frame.
 */
export function paintedBounds(
  parts: readonly DrawnPart[],
  masks: PartMasks,
): { x: number; y: number; width: number; height: number } | undefined {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const { id, toArt } of parts) {
    const mask = masks[id];
    if (!mask) {
      continue;
    }
    for (let py = 0; py < mask.height; py++) {
      for (let px = 0; px < mask.width; px++) {
        const index = py * mask.width + px;
        if (((mask.bits[index >> 3] ?? 0) & (1 << (index & 7))) === 0) {
          continue;
        }
        const [x, y] = transformPoint(toArt, [px + 0.5, py + 0.5]);
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      }
    }
  }
  return left === Infinity
    ? undefined
    : { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * Whether an art point lies on a painted pixel of any of the drawn parts. A
 * part without a mask counts as not painted.
 */
export function paintedAt(parts: readonly DrawnPart[], masks: PartMasks, point: Vec2): boolean {
  return parts.some(({ id, toArt }) => {
    const mask = masks[id];
    const inverse = invert(toArt);
    if (!mask || !inverse) {
      return false;
    }
    const [x, y] = transformPoint(inverse, point);
    return maskPainted(mask, x / mask.width, y / mask.height);
  });
}

/** Whether an art point lies on the cat's drawn shape in the given pose. */
export function drawnShapeContains(
  rig: Rig,
  pose: PoseState,
  placement: Placement,
  point: Vec2,
  masks: PartMasks,
): boolean {
  return paintedAt(drawnParts(rig, pose, placement), masks, point);
}

/** Parts smaller than this (in rig units) are empty joints, not shapes. */
const MIN_PART_SIZE = 2;

/** The inscribed ellipse of a part's texture in the part's own coordinates. */
function partEllipse(rig: Rig, id: string): { center: Vec2; radii: Vec2 } | undefined {
  const part = rig.parts.find((candidate) => candidate.id === id);
  if (!part || part.size[0] < MIN_PART_SIZE || part.size[1] < MIN_PART_SIZE) {
    return undefined;
  }
  const [width, height] = part.size;
  return {
    center: [(0.5 - part.origin[0]) * width, (0.5 - part.origin[1]) * height],
    radii: [width / 2, height / 2],
  };
}

/**
 * The part whose inscribed ellipse stands for the head (the round face shape)
 * when two cats bump heads; taps use the painted pixels instead.
 */
export const HEAD_PART = 'cheeks';

/** An ellipse as centre plus a linear map from the unit circle. */
interface Ellipse {
  readonly center: Vec2;
  /** Linear part [a, b, c, d] of the map: unit circle -> ellipse. */
  readonly axes: readonly [number, number, number, number];
}

/**
 * The head ellipse relative to the anchor, in art units, for a cat facing
 * right. Mirror x for a cat facing left.
 */
export function headEllipse(rig: Rig, pose: PoseState, anchor: Vec2): Ellipse {
  const local = partEllipse(rig, HEAD_PART);
  const matrix = worldMatrices(rig, pose)[HEAD_PART];
  if (!local || !matrix) {
    throw new Error(`rig has no ${HEAD_PART} shape`);
  }
  const [a, b, c, d] = matrix;
  const center = transformPoint(matrix, local.center);
  return {
    center: [center[0] - anchor[0], center[1] - anchor[1]],
    axes: [a * local.radii[0], b * local.radii[0], c * local.radii[1], d * local.radii[1]],
  };
}

function mirror(ellipse: Ellipse): Ellipse {
  const [a, b, c, d] = ellipse.axes;
  return { center: [-ellipse.center[0], ellipse.center[1]], axes: [-a, b, -c, d] };
}

function shifted(ellipse: Ellipse, dx: number, dy: number): Ellipse {
  return { ...ellipse, center: [ellipse.center[0] + dx, ellipse.center[1] + dy] };
}

function ellipseMatrix({ center, axes }: Ellipse): Matrix {
  return [axes[0], axes[1], axes[2], axes[3], center[0], center[1]];
}

/** Points along an ellipse's outline. */
function outline(ellipse: Ellipse, count = 128): Vec2[] {
  const matrix = ellipseMatrix(ellipse);
  return Array.from({ length: count }, (_, i) => {
    const t = (2 * Math.PI * i) / count;
    return transformPoint(matrix, [Math.cos(t), Math.sin(t)]);
  });
}

function contains(ellipse: Ellipse, point: Vec2): boolean {
  const inverse = invert(ellipseMatrix(ellipse));
  if (!inverse) {
    return false;
  }
  const [u, v] = transformPoint(inverse, point);
  return u * u + v * v <= 1;
}

function overlap(a: Ellipse, b: Ellipse): boolean {
  return (
    contains(a, b.center) ||
    contains(b, a.center) ||
    outline(b).some((point) => contains(a, point)) ||
    outline(a).some((point) => contains(b, point))
  );
}

/**
 * Horizontal anchor distance at which two cats facing each other just touch
 * heads: `left` faces right, `right` faces left and stands `dy` lower (art y).
 * Returns undefined when the heads cannot meet at that height difference.
 */
export function contactDistance(left: Ellipse, right: Ellipse, dy: number): number | undefined {
  const facingLeft = mirror(right);
  const overlapsAt = (distance: number): boolean =>
    overlap(left, shifted(facingLeft, distance, dy));
  // Facing each other, the heads overlap over one interval of distances; the
  // touching distance is that interval's far end. Scan for its last
  // overlapping step, then bisect between it and the first step apart.
  const STEP = 2;
  const MAX_DISTANCE = 1000;
  let near: number | undefined;
  for (let distance = 0; distance <= MAX_DISTANCE; distance += STEP) {
    if (overlapsAt(distance)) {
      near = distance;
    } else if (near !== undefined) {
      break;
    }
  }
  if (near === undefined) {
    return undefined;
  }
  let low: number = near;
  let far = near + STEP;
  for (let step = 0; step < 30; step++) {
    const middle: number = (low + far) / 2;
    if (overlapsAt(middle)) {
      low = middle;
    } else {
      far = middle;
    }
  }
  return far;
}
