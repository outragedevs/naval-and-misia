/**
 * How far a cat's head reaches round its ground point in the poses it may
 * take, from the rigs' head shapes: for the end-point rule of a step's
 * contact stance, where the action pose (the push, the reach under the
 * dresser) reaches further than standing does.
 */
import { POSES, RIGS, type CatName } from './art';
import { rigAnchor, type Point } from './play';
import { resolvePose } from './rig';
import { headEllipse } from './shape';

/**
 * The box round a cat's head over some poses, relative to its ground point
 * (art units, y down), for the cat facing right.
 */
export interface HeadSpan {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

const spans = new Map<string, HeadSpan>();

/** The head's box over `poses` (each the box round the head ellipse; conservative). */
export function headSpan(cat: CatName, poses: readonly string[]): HeadSpan {
  const key = `${cat}:${poses.join(',')}`;
  const known = spans.get(key);
  if (known) {
    return known;
  }
  const span = measure(cat, poses);
  spans.set(key, span);
  return span;
}

function measure(cat: CatName, poses: readonly string[]): HeadSpan {
  const rig = RIGS[cat];
  const anchor = rigAnchor(cat, rig);
  let span = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
  for (const name of poses) {
    const source = POSES[cat][name];
    if (!source) {
      throw new Error(`missing pose ${cat}/${name}`);
    }
    const {
      center: [x, y],
      axes: [a, b, c, d],
    } = headEllipse(rig, resolvePose(rig, source), anchor);
    // The unit circle mapped by [a c; b d]: half extents sqrt(a²+c²), sqrt(b²+d²).
    const halfWidth = Math.hypot(a, c);
    const halfHeight = Math.hypot(b, d);
    span = {
      left: Math.min(span.left, x - halfWidth),
      right: Math.max(span.right, x + halfWidth),
      top: Math.min(span.top, y - halfHeight),
      bottom: Math.max(span.bottom, y + halfHeight),
    };
  }
  return span;
}

/** The span for a cat facing `facing`, or either way (the union) when undefined. */
function faced(span: HeadSpan, facing: 1 | -1 | undefined): HeadSpan {
  const mirrored = { ...span, left: -span.right, right: -span.left };
  if (facing === 1) {
    return span;
  }
  if (facing === -1) {
    return mirrored;
  }
  return {
    ...span,
    left: Math.min(span.left, mirrored.left),
    right: Math.max(span.right, mirrored.right),
  };
}

/**
 * Whether two cats' heads stay apart: `a` standing at `aAt` facing
 * `aFacing` (either way when undefined), `b` at `bAt` facing either way.
 */
export function headsApart(
  a: HeadSpan,
  aAt: Point,
  aFacing: 1 | -1 | undefined,
  b: HeadSpan,
  bAt: Point,
): boolean {
  const first = faced(a, aFacing);
  const second = faced(b, undefined);
  const apartX =
    aAt.x + first.right <= bAt.x + second.left || bAt.x + second.right <= aAt.x + first.left;
  const apartY =
    aAt.y + first.bottom <= bAt.y + second.top || bAt.y + second.bottom <= aAt.y + first.top;
  return apartX || apartY;
}

/** The poses a cat may take while the other cat's step goes on: at rest, or answering a tap. */
export const REACTING_POSES: readonly string[] = ['stand', 'sit', 'happy', 'look'];

/**
 * Whether a cat standing at `other` leaves a contact stance free: the cat at
 * work at `stance`, facing `facing`, in any of `poses` (its action pose, and
 * how it stands or answers a tap there), and the other cat in any reacting
 * pose either way, keep their heads apart.
 */
export function stanceFreeOf(
  cat: CatName,
  stance: Point,
  facing: 1 | -1,
  poses: readonly string[],
): (other: Point) => boolean {
  const otherCat: CatName = cat === 'naval' ? 'misia' : 'naval';
  const mine = headSpan(cat, poses);
  const theirs = headSpan(otherCat, REACTING_POSES);
  return (other) => headsApart(mine, stance, facing, theirs, other);
}

/** The poses Naval takes at the push stance: the push, and standing or answering a tap there. */
export const PUSH_POSES: readonly string[] = ['push', 'stand', 'happy'];
/** The poses Misia takes at the fetch stance: the reach under the dresser, coming up with the glasses. */
export const FETCH_POSES: readonly string[] = ['reach-under', 'carry', 'stand', 'happy'];
/** The poses Misia takes at the hand-over: holding the glasses up, then standing. */
export const HAND_OVER_POSES: readonly string[] = ['carry', 'stand', 'happy'];

/** A contact stance with its end-point rule for the other cat (`clearOf`, see stanceFreeOf). */
export function contactStance<T extends { readonly at: Point; readonly facing: 1 | -1 }>(
  cat: CatName,
  stance: T,
  poses: readonly string[],
): T & { readonly clearOf: (other: Point) => boolean } {
  return { ...stance, clearOf: stanceFreeOf(cat, stance.at, stance.facing, poses) };
}
