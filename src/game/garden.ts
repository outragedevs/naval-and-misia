import orchardLayout from '../../art/orchard/layout.json';
import { RIGS, ROOM_LAYOUT, type CatName, type LayerBounds } from './art';
import type { Rect } from './layout';
import { tooClose, walkArea, walkRoute, walkTarget, type Point } from './play';
import { insideRect } from './props';

export const GARDEN_BACKGROUND: LayerBounds = {
  x: 0,
  y: 0,
  width: 2000,
  height: 1000,
  side_margin: 16,
};
export const GARDEN_EDGES = {
  top: { color: '#e8dfbf', opacity: 1 },
  bottom: { color: '#e1bf9c', opacity: 1 },
};
export const GARDEN_NIGHT_EDGES = {
  top: { color: '#595a75', opacity: 1 },
  bottom: { color: '#aa9496', opacity: 1 },
};

export const GARDEN_SKY_LIGHT = { x: 1160, y: 158 };
export const GARDEN_LANTERN = { x: 1451, y: 104, width: 166, height: 182 };
export const GARDEN_LANTERN_GLASS = { x: 1534, y: 221 };
export const GARDEN_FIREFLIES = [
  { x: 819, y: 358 },
  { x: 1136, y: 429 },
  { x: 1375, y: 280 },
] as const satisfies readonly Point[];

/** Placement in the original art coordinates, shared with the other rooms. */
export const GARDEN_ART = {
  exit: { x: 402, y: 179, width: 191, height: 430 },
  orchardGate: orchardLayout.gardenGate,
  bench: { x: 779, y: 491, width: 365, height: 165 },
  flower: { x: 1226, y: 370, width: 153, height: 247 },
  can: { x: 1398, y: 539, width: 156, height: 107 },
  drops: { x: 1292, y: 366, width: 60, height: 90 },
  bird: { x: 1377, y: 265, width: 71, height: 60 },
  butterfly: { x: 1033, y: 249, width: 84, height: 68 },
  chimes: { x: 661, y: 109, width: 375, height: 220 },
} as const satisfies Record<string, Rect>;

export const GARDEN_CHIMES = {
  low: { x: 724, y: 151 },
  mid: { x: 848, y: 151 },
  high: { x: 972, y: 151 },
};
export type GardenChime = keyof typeof GARDEN_CHIMES;

export const CAN_POUR = { x: 1410, y: 356, rotation: -0.5 };
export const GARDEN_DOOR = {
  threshold: { x: 494, y: 601 },
  floor: { naval: { x: 666, y: 738 }, misia: { x: 900, y: 738 } },
};
const [gateX, gateY] = orchardLayout.gardenGate.threshold;
if (gateX === undefined || gateY === undefined) {
  throw new Error('Incomplete garden gate art geometry');
}
export const GARDEN_ORCHARD_DOOR = {
  threshold: { x: gateX, y: gateY },
  floor: { naval: { x: 1262, y: 780 }, misia: { x: 1425, y: 672 } },
};
export const GARDEN_FLOOR_TOP = 655;

const BENCH_SEATS = [
  { x: 844, y: 515, facing: 1 },
  { x: 1082, y: 515, facing: -1 },
] as const;

export const FLOWER_VISIT = { x: 1273, y: 422 };
export const BUTTERFLY_VISITS = [
  { x: 1304, y: 668 },
  { x: 824, y: 700 },
  { x: 1080, y: 751 },
  { x: 1450, y: 734 },
] as const satisfies readonly Point[];

/** These offsets put the extended paw just below the butterfly. */
const PAW_REACH = { naval: 143, misia: 115 } as const;
const PAW_ROW = 21;

export function gardenWalkArea(cat: CatName): Rect {
  const floor = walkArea(ROOM_LAYOUT, cat, RIGS[cat]);
  return { ...floor, y: GARDEN_FLOOR_TOP, height: floor.y + floor.height - GARDEN_FLOOR_TOP };
}

export function gardenBenchSeat(x: number, occupiedX?: number) {
  const [left, right] = BENCH_SEATS;
  if (occupiedX === left.x || (occupiedX !== right.x && x > (left.x + right.x) / 2)) {
    return right;
  }
  return left;
}

export function gardenBenchFloor(cat: CatName, x: number, from: Point, other?: Point): Point {
  const point = { x, y: GARDEN_FLOOR_TOP + 20 };
  return walkTarget(point, from, other, gardenWalkArea(cat)) ?? point;
}

/** Find a reachable place for a paw and let the butterfly settle there. */
export function gardenButterflyPaw(
  cat: CatName,
  from: Point,
  other: Point | undefined,
  visit: number,
) {
  const area = gardenWalkArea(cat);
  const obstacles = other ? [other] : [];
  for (let offset = 0; offset < BUTTERFLY_VISITS.length; offset++) {
    const index = (visit + offset) % BUTTERFLY_VISITS.length;
    const spot = BUTTERFLY_VISITS[index];
    if (!spot) {
      continue;
    }
    const near = from.x <= spot.x ? 1 : -1;
    for (const facing of [near, near === 1 ? -1 : 1] as const) {
      const stance = { x: spot.x - facing * PAW_REACH[cat], y: spot.y + PAW_ROW };
      if (!insideRect(area, stance) || (other && tooClose(stance, other))) {
        continue;
      }
      const { points, reached } = walkRoute(from, stance, obstacles, area);
      if (reached) {
        return { index, spot, points, facing };
      }
    }
  }
  return undefined;
}
