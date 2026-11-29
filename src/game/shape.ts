/**
 * Pure geometry of a posed cat in art coordinates: which point its drawn shape
 * covers, and how far apart two cats stand when their heads touch. No Phaser
 * imports.
 *
 * A cat is placed like the game draws it: its rig anchor (feet on the ground
 * line, see `play.ts`) sits on `position`, and `facing` -1 mirrors it around
 * the anchor. Every part's texture is trimmed to its painted pixels, and the
 * cut-out shapes are round, so the ellipse inscribed in a part's texture
 * rectangle is a tight, cheap stand-in for the part's drawn shape.
 */
import {
  drawOrder,
  invert,
  transformPoint,
  worldMatrices,
  type Matrix,
  type PoseState,
  type Rig,
  type Vec2,
} from './rig';

export interface Placement {
  /** Where the anchor stands, in art coordinates. */
  readonly position: { readonly x: number; readonly y: number };
  /** The anchor in the rig's canvas coordinates. */
  readonly anchor: Vec2;
  readonly facing: 1 | -1;
}

/** Converts an art point into the rig's canvas coordinates. */
function toRig({ position, anchor, facing }: Placement, point: Vec2): Vec2 {
  return [(point[0] - position.x) * facing + anchor[0], point[1] - position.y + anchor[1]];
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

function insideEllipse(local: Vec2, { center, radii }: { center: Vec2; radii: Vec2 }): boolean {
  const dx = (local[0] - center[0]) / radii[0];
  const dy = (local[1] - center[1]) / radii[1];
  return dx * dx + dy * dy <= 1;
}

/** Whether an art point lies on the cat's drawn shape in the given pose. */
export function drawnShapeContains(
  rig: Rig,
  pose: PoseState,
  placement: Placement,
  point: Vec2,
): boolean {
  const local = toRig(placement, point);
  const world = worldMatrices(rig, pose);
  return drawOrder(rig, pose).some((id) => {
    const ellipse = partEllipse(rig, id);
    const matrix = world[id];
    const inverse = matrix && invert(matrix);
    return (
      ellipse !== undefined &&
      inverse !== undefined &&
      insideEllipse(transformPoint(inverse, local), ellipse)
    );
  });
}

/** The part whose ellipse stands for the head (the round face shape). */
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
