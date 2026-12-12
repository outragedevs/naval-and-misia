import type { Rect } from './layout';
import type { Point } from './play';
import { overlaps } from './props';

export type MouseRoom = 'Room' | 'Kitchen' | 'Garden';

export interface MouseStop {
  readonly room: MouseRoom;
  readonly at: Point;
  readonly exit?: Point;
}

export const MOUSE_DRAWING = { width: 136, height: 100, anchor: { x: 72, y: 90 } } as const;

const START: MouseStop = { room: 'Room', at: { x: 1115, y: 682 } };
/** The toy only advances when tapped. The connecting doors belong to the cats. */
const MOUSE_STOPS: readonly MouseStop[] = [
  START,
  { room: 'Room', at: { x: 483, y: 842 }, exit: { x: 708, y: 608 } },
  { room: 'Kitchen', at: { x: 1196, y: 675 } },
  { room: 'Kitchen', at: { x: 1494, y: 713 }, exit: { x: 1552, y: 602 } },
  { room: 'Garden', at: { x: 1515, y: 803 } },
  { room: 'Garden', at: { x: 1170, y: 700 }, exit: { x: 494, y: 601 } },
  { room: 'Kitchen', at: { x: 1480, y: 758 } },
  { room: 'Kitchen', at: { x: 779, y: 738 }, exit: { x: 545, y: 608 } },
];

export function mouseStop(index: number): MouseStop {
  return MOUSE_STOPS[index % MOUSE_STOPS.length] ?? START;
}

export function mouseBody({ x, y }: Point): Rect {
  return { x: x - 56, y: y - 70, width: 112, height: 72 };
}

/** Includes the key and tail in either facing, with room for a fingertip. */
export function mouseTouchTarget({ x, y }: Point): Rect {
  const { width, height, anchor } = MOUSE_DRAWING;
  const reach = Math.max(anchor.x, width - anchor.x) + 14;
  const verticalPadding = 26;
  return {
    x: x - reach,
    y: y - anchor.y - verticalPadding,
    width: 2 * reach,
    height: height + 2 * verticalPadding,
  };
}

/** Give way when a cat or an object fills the place where the toy would stop. */
export function mouseParking(at: Point, blockers: readonly Rect[]): Point | undefined {
  const offsets = [0, -120, 120, -240, 240];
  const rows = [at.y, Math.min(865, at.y + 90), 854, 778];
  const nearby = rows.flatMap((y) => offsets.map((dx) => ({ x: at.x + dx, y })));
  const spare = [854, 778].flatMap((y) => [445, 675, 910, 1145, 1380, 1550].map((x) => ({ x, y })));
  return [...nearby, ...spare].find(
    ({ x, y }) =>
      x >= 430 && x <= 1570 && blockers.every((rect) => !overlaps(mouseBody({ x, y }), rect)),
  );
}

/** Prefer a clear route, taking a turn along the floor when the direct way is occupied. */
export function mouseRoute(from: Point, to: Point, blockers: readonly Rect[]): readonly Point[] {
  const detours = [820, 865, 770, 735].map((y) => [{ x: from.x, y }, { x: to.x, y }, to]);
  const plans = [[to], ...detours].map((points) => {
    let length = 0;
    let obstacles = 0;
    let start = from;
    for (const end of points) {
      // The solid base of the mouse sweeps this part of the floor.
      const lane = {
        x: Math.min(start.x, end.x) - 42,
        y: Math.min(start.y, end.y) - 36,
        width: Math.abs(end.x - start.x) + 84,
        height: Math.abs(end.y - start.y) + 38,
      };
      obstacles += blockers.filter((rect) => overlaps(lane, rect)).length;
      length += Math.hypot(end.x - start.x, end.y - start.y);
      start = end;
    }
    return { points, obstacles, length };
  });
  return plans.sort((a, b) => a.obstacles - b.obstacles || a.length - b.length)[0]?.points ?? [to];
}
