/**
 * Pure cut-out rig math for the exported cats. No Phaser imports, so it can be
 * unit-tested in isolation.
 *
 * Follows the rules of `art/cats/verify.py`, which rebuilds every pose from the
 * exported `rig.json` and `poses.json` alone:
 *
 * - every part is a group with the transform
 *   `translate(pivot + translate) rotate(angle) scale(sx, sy)`, nested in its
 *   parent's group, so a parent's motion carries its children;
 * - a part's texture is drawn first inside its group, at `-origin * size`,
 *   followed by its child parts;
 * - siblings are drawn by rest `z`, then parts marked `front` after their
 *   siblings in the order their entries appear in the pose;
 * - exactly one eye variant is visible (the pose's `eyes`); any other part is
 *   visible per the pose, else per the rest pose; an invisible part hides its
 *   whole subtree.
 *
 * Coordinates are rig canvas units (one unit per design pixel). Angles are in
 * degrees, clockwise on screen because the y axis points down.
 */

export type Vec2 = readonly [number, number];

export interface RigPart {
  readonly id: string;
  readonly parent: string | null;
  /** Texture path relative to the cat's export folder, e.g. `parts/head.png`. */
  readonly image: string;
  /** Rest stacking order among all parts; only compared between siblings. */
  readonly z: number;
  /** Joint position in the parent's coordinates (root: in canvas coordinates). */
  readonly pivot: Vec2;
  /** Joint position inside the texture as fractions of its size. */
  readonly origin: Vec2;
  /** Texture size in rig units (texture pixels divided by `pixelRatio`). */
  readonly size: Vec2;
  /** Visibility in the rest pose. */
  readonly visible: boolean;
}

export interface Rig {
  /** Master canvas size in rig units. */
  readonly size: Vec2;
  /** Ground line (y) in canvas coordinates. */
  readonly ground: number;
  /** Stand pose height from the ground line to the ear tips. */
  readonly standingHeight: number;
  /** Texture pixels per rig unit. */
  readonly pixelRatio: number;
  readonly variants: { readonly eyes: readonly string[] };
  readonly parts: readonly RigPart[];
  /**
   * Named points to hold things by (Mrs Helenka's hands): a part and an
   * offset from its joint, in its own units before any pose.
   */
  readonly anchors?: Readonly<Record<string, { readonly part: string; readonly offset: Vec2 }>>;
}

export interface PartMotion {
  readonly rotate?: number;
  readonly translate?: Vec2;
  readonly scale?: Vec2;
  readonly front?: boolean;
  readonly visible?: boolean;
}

export interface Pose {
  readonly parts: Readonly<Record<string, PartMotion>>;
  readonly eyes: string;
}

export type Poses = Readonly<Record<string, Pose>>;

/** Fully resolved local transform of one part. */
export interface PartState {
  /** Group position in the parent's coordinates: pivot plus pose translation. */
  readonly x: number;
  readonly y: number;
  readonly angle: number;
  readonly scaleX: number;
  readonly scaleY: number;
  /** Explicit visibility; eye variants are decided by `PoseState.eyes` instead. */
  readonly visible: boolean;
}

/** A pose resolved against a rig: every part has a full local transform. */
export interface PoseState {
  readonly parts: Readonly<Record<string, PartState>>;
  /** The visible eye variant. */
  readonly eyes: string;
  /** Parts moved after their siblings, in pose entry order. */
  readonly front: readonly string[];
}

/** 2D affine matrix in SVG order: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type Matrix = readonly [number, number, number, number, number, number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** Returns `m · n` (apply `n` first, then `m`). */
export function multiply(m: Matrix, n: Matrix): Matrix {
  const [a, b, c, d, e, f] = m;
  const [a2, b2, c2, d2, e2, f2] = n;
  return [
    a * a2 + c * b2,
    b * a2 + d * b2,
    a * c2 + c * d2,
    b * c2 + d * d2,
    a * e2 + c * f2 + e,
    b * e2 + d * f2 + f,
  ];
}

/** Applies a matrix to a point. */
export function transformPoint(m: Matrix, [x, y]: Vec2): Vec2 {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** Inverse of an affine matrix, or undefined when it collapses to a line. */
export function invert(m: Matrix): Matrix | undefined {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) {
    return undefined;
  }
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

/** `translate(x y) rotate(angle) scale(sx sy)` as one matrix. */
export function partMatrix(state: PartState): Matrix {
  const radians = (state.angle * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return [
    cos * state.scaleX,
    sin * state.scaleX,
    -sin * state.scaleY,
    cos * state.scaleY,
    state.x,
    state.y,
  ];
}

function partById(rig: Rig, id: string): RigPart {
  const part = rig.parts.find((candidate) => candidate.id === id);
  if (!part) {
    throw new Error(`rig has no part ${id}`);
  }
  return part;
}

/** Resolves a pose (relative to the rest pose) into full local transforms. */
export function resolvePose(rig: Rig, pose: Pose): PoseState {
  if (!rig.variants.eyes.includes(pose.eyes)) {
    throw new Error(`pose shows unknown eye variant ${pose.eyes}`);
  }
  const parts: Record<string, PartState> = {};
  for (const part of rig.parts) {
    const motion = pose.parts[part.id] ?? {};
    const [dx, dy] = motion.translate ?? [0, 0];
    const [scaleX, scaleY] = motion.scale ?? [1, 1];
    parts[part.id] = {
      x: part.pivot[0] + dx,
      y: part.pivot[1] + dy,
      angle: motion.rotate ?? 0,
      scaleX,
      scaleY,
      visible: motion.visible ?? part.visible,
    };
  }
  for (const id of Object.keys(pose.parts)) {
    partById(rig, id);
  }
  const front = Object.entries(pose.parts)
    .filter(([, motion]) => motion.front === true)
    .map(([id]) => id);
  return { parts, eyes: pose.eyes, front };
}

function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

/**
 * Blends a scale from `from` to `to`. A part never passes through zero
 * width: when the two have opposite signs (a part drawn mirrored in one pose
 * and not in the other, such as a sleeping cat's curled-back head), its size
 * blends and it flips at once at `t` 0.5, a discrete change like the eyes.
 */
export function blendScale(from: number, to: number, t: number): number {
  if (Math.sign(from) * Math.sign(to) >= 0) {
    return lerp(from, to, t);
  }
  const size = lerp(Math.abs(from), Math.abs(to), t);
  return (t >= 0.5 ? Math.sign(to) : Math.sign(from)) * size;
}

/**
 * Interpolates two resolved poses. Transforms blend linearly (a scale never
 * through zero, see {@link blendScale}); discrete properties (eyes,
 * visibility, stacking) switch to `to` at the midpoint.
 */
export function blendPoses(from: PoseState, to: PoseState, t: number): PoseState {
  const late = t >= 0.5;
  const parts: Record<string, PartState> = {};
  for (const [id, a] of Object.entries(from.parts)) {
    const b = to.parts[id] ?? a;
    parts[id] = {
      x: lerp(a.x, b.x, t),
      y: lerp(a.y, b.y, t),
      angle: lerp(a.angle, b.angle, t),
      scaleX: blendScale(a.scaleX, b.scaleX, t),
      scaleY: blendScale(a.scaleY, b.scaleY, t),
      visible: late ? b.visible : a.visible,
    };
  }
  return {
    parts,
    eyes: late ? to.eyes : from.eyes,
    front: late ? to.front : from.front,
  };
}

/**
 * Adds a fraction of the motion from pose `a` to pose `b` on top of `base`,
 * limited to the given parts. Used for small idle motions (a tail flick, an
 * ear twitch) that work the same whether the cat stands or sits.
 */
export function addPoseDelta(
  base: PoseState,
  a: PoseState,
  b: PoseState,
  t: number,
  only: readonly string[],
): PoseState {
  const parts: Record<string, PartState> = { ...base.parts };
  for (const id of only) {
    const current = base.parts[id];
    const from = a.parts[id];
    const to = b.parts[id];
    if (!current || !from || !to) {
      throw new Error(`cannot add motion to unknown part ${id}`);
    }
    parts[id] = {
      ...current,
      x: current.x + (to.x - from.x) * t,
      y: current.y + (to.y - from.y) * t,
      angle: current.angle + (to.angle - from.angle) * t,
      scaleX: current.scaleX * blendScale(1, to.scaleX / from.scaleX, t),
      scaleY: current.scaleY * blendScale(1, to.scaleY / from.scaleY, t),
    };
  }
  return { ...base, parts };
}

/** Returns the pose with another eye variant shown (e.g. for a blink). */
export function withEyes(state: PoseState, eyes: string): PoseState {
  return { ...state, eyes };
}

/** Whether a part itself is shown (ignores its ancestors). */
export function isPartShown(rig: Rig, state: PoseState, id: string): boolean {
  if (rig.variants.eyes.includes(id)) {
    return id === state.eyes;
  }
  const part = state.parts[id];
  if (!part) {
    throw new Error(`pose has no part ${id}`);
  }
  return part.visible;
}

/** Child part ids of `parent` (null: root parts) in drawing order. */
export function childOrder(rig: Rig, state: PoseState, parent: string | null): string[] {
  const rank = (part: RigPart): [number, number] => {
    const index = state.front.indexOf(part.id);
    return index >= 0 ? [1, index] : [0, part.z];
  };
  return rig.parts
    .filter((part) => part.parent === parent)
    .slice()
    .sort((p, q) => {
      const [pg, pi] = rank(p);
      const [qg, qi] = rank(q);
      return pg - qg || pi - qi;
    })
    .map((part) => part.id);
}

/** Ids of all drawn parts in drawing order (depth-first, as verify.py draws). */
export function drawOrder(rig: Rig, state: PoseState): string[] {
  const drawn: string[] = [];
  const visit = (parent: string | null): void => {
    for (const id of childOrder(rig, state, parent)) {
      if (isPartShown(rig, state, id)) {
        drawn.push(id);
        visit(id);
      }
    }
  };
  visit(null);
  return drawn;
}

/** World matrix of every part in rig canvas coordinates. */
export function worldMatrices(rig: Rig, state: PoseState): Record<string, Matrix> {
  const result: Record<string, Matrix> = {};
  const resolve = (id: string): Matrix => {
    const cached = result[id];
    if (cached) {
      return cached;
    }
    const part = partById(rig, id);
    const local = state.parts[id];
    if (!local) {
      throw new Error(`pose has no part ${id}`);
    }
    const parentMatrix = part.parent === null ? IDENTITY : resolve(part.parent);
    const matrix = multiply(parentMatrix, partMatrix(local));
    result[id] = matrix;
    return matrix;
  };
  for (const part of rig.parts) {
    resolve(part.id);
  }
  return result;
}

/**
 * Which way a character's head looks as drawn (its eyes and nose side): 1
 * right, -1 left. The part textures are drawn looking right, so it is the
 * way the character faces, turned round once for every mirroring on the
 * way to the head (a sleeping cat's head is curled back, drawn mirrored).
 */
export function headLooks(rig: Rig, pose: PoseState, facing: 1 | -1, head = 'head'): 1 | -1 {
  const m = worldMatrices(rig, pose)[head];
  if (!m) {
    throw new Error(`no part ${head}`);
  }
  const mirrored = m[0] * m[3] - m[1] * m[2] < 0;
  return mirrored ? (facing === 1 ? -1 : 1) : facing;
}
