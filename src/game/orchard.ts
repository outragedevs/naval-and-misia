import orchardLayout from '../../art/orchard/layout.json';
import { RIGS, ROOM_LAYOUT, type CatName, type LayerBounds } from './art';
import type { Rect } from './layout';
import { walkArea, walkTarget, type Point } from './play';

export const ORCHARD_BACKGROUND: LayerBounds = {
  x: 0,
  y: 0,
  width: 2000,
  height: 1000,
  side_margin: orchardLayout.background.sideMargin,
};

export const ORCHARD_EDGES = {
  top: { color: orchardLayout.background.top, opacity: 1 },
  bottom: { color: orchardLayout.background.bottom, opacity: 1 },
};

export const ORCHARD_NIGHT_EDGES = {
  top: { color: '#595a75', opacity: 1 },
  bottom: { color: '#81918a', opacity: 1 },
};

export const ORCHARD_ART = {
  exit: orchardLayout.returnDoor,
  log: orchardLayout.log,
  boat: orchardLayout.boat,
  lily: orchardLayout.lily,
  frog: orchardLayout.frog,
  pear: orchardLayout.pear,
  basket: orchardLayout.basket,
  ripple: orchardLayout.ripple,
};

export const ORCHARD_DOOR = {
  threshold: { x: 490, y: 608 },
  floor: { naval: { x: 664, y: 753 }, misia: { x: 904, y: 753 } },
};

export const ORCHARD_FLOOR_TOP = 675;

const LOG_SEATS = [
  { x: 753, y: 580, facing: -1 },
  { x: 901, y: 580, facing: 1 },
] as const;

export function orchardWalkArea(cat: CatName): Rect {
  const floor = walkArea(ROOM_LAYOUT, cat, RIGS[cat]);
  return { ...floor, y: ORCHARD_FLOOR_TOP, height: floor.y + floor.height - ORCHARD_FLOOR_TOP };
}

export function orchardLogSeat(tapX: number, occupiedX?: number) {
  const [left, right] = LOG_SEATS;
  return occupiedX === left.x || (occupiedX !== right.x && tapX > (left.x + right.x) / 2)
    ? right
    : left;
}

export function orchardLogFloor(cat: CatName, x: number, from: Point, other?: Point): Point {
  const atLog = { x, y: ORCHARD_FLOOR_TOP + 25 };
  return walkTarget(atLog, from, other, orchardWalkArea(cat)) ?? atLog;
}
