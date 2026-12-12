import { ROOM_LAYOUT, RIGS, type CatName } from './art';
import { stanceFreeOf } from './heads';
import { clampToRect, tooClose, walkArea, walkRoute, type Point } from './play';
import { insideRect, rollTravel, YARN_BALL, yarnFloor } from './props';

export const YARN_PAW_POSE = 'reach-under';

/** Toe of the extended paw in the exported pose, relative to the cat's ground point. */
const PAW_TIP = {
  naval: { x: 125, y: -10 },
  misia: { x: 93, y: -7 },
} as const;
const PAW_POSES = ['stand', 'sit', YARN_PAW_POSE] as const;
const BAT_DISTANCE = 72;
const MIN_BAT_DISTANCE = 16;

export interface YarnCatch {
  readonly route: readonly Point[];
  readonly facing: 1 | -1;
  /** The ball's centre after one short bat, or the same point when it can only rock. */
  readonly end: Point;
}

function ground(point: Point): Point {
  return { x: point.x, y: point.y + YARN_BALL.radius };
}

/** Find a safe short roll in the direction the paw pushes, even near a floor edge. */
function batEnd(ball: Point, facing: 1 | -1, other: Point | undefined): Point {
  const floor = yarnFloor(ROOM_LAYOUT);
  const spacing = (point: Point) =>
    other ? Math.hypot((point.x - other.x) / 110, (ground(point).y - other.y) / 48) : 1;
  const minimum = Math.min(1, spacing(ball)) - 1e-6;
  let best = ball;
  let longest = 0;
  for (const [x, y] of [
    [facing, 0],
    [facing, 0.6],
    [facing, -0.6],
    [0, 1],
    [0, -1],
  ] as const) {
    const length = Math.hypot(x, y);
    const direction = { x: x / length, y: y / length };
    const travel = rollTravel(
      ball,
      direction,
      BAT_DISTANCE,
      (point) => insideRect(floor, ground(point)) && spacing(point) >= minimum,
    );
    if (travel > longest) {
      longest = travel;
      best = { x: ball.x + travel * direction.x, y: ball.y + travel * direction.y };
    }
    if (travel === BAT_DISTANCE) {
      break;
    }
  }
  return longest >= MIN_BAT_DISTANCE ? best : ball;
}

/** Approach the stopped ball from either side, with the extended toe meeting its outline. */
export function yarnCatch(
  cat: CatName,
  from: Point,
  other: Point | undefined,
  ball: Point,
): YarnCatch | undefined {
  const area = walkArea(ROOM_LAYOUT, cat, RIGS[cat]);
  const toe = PAW_TIP[cat];
  const level = clampToRect({ x: ball.x, y: ball.y - toe.y }, area).y;
  let best: YarnCatch | undefined;
  let shortest = Infinity;
  for (const facing of [1, -1] as const) {
    for (const y of [level, level - 12, level + 12]) {
      const dy = y + toe.y - ball.y;
      // Allow the paw to overlap the soft edge by an art unit at contact.
      const radius = YARN_BALL.radius - 1;
      if (Math.abs(dy) >= radius) {
        continue;
      }
      const reach = toe.x + Math.sqrt(radius ** 2 - dy ** 2);
      const at = { x: ball.x - facing * reach, y };
      if (
        !insideRect(area, at) ||
        (other && (tooClose(at, other) || !stanceFreeOf(cat, at, facing, PAW_POSES)(other)))
      ) {
        continue;
      }
      const { points, reached } = walkRoute(from, at, other ? [other] : [], area);
      if (!reached) {
        continue;
      }
      let distance = 0;
      let previous = from;
      for (const point of points) {
        distance += Math.hypot(point.x - previous.x, point.y - previous.y);
        previous = point;
      }
      if (distance < shortest) {
        shortest = distance;
        best = { route: points, facing, end: batEnd(ball, facing, other) };
      }
    }
  }
  return best;
}
