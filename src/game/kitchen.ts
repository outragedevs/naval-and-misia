import kitchenLayout from '../../art/kitchen/layout.json';
import { RIGS, ROOM_LAYOUT, type CatName } from './art';
import type { Rect } from './layout';
import {
  clampToRect,
  MIN_CAT_GAP,
  otherCat,
  SAME_ROW,
  tooClose,
  walkArea,
  walkRoute,
  walkTarget,
  type Point,
} from './play';
import { floorDepth, insideRect, rollTravel } from './props';

/** The full game and kitchen preview both put a doorway in the living room. */
export const KITCHEN_ENABLED = import.meta.env.KITCHEN_ENABLED;
/** The preview keeps the living room's keepsake in memory for this visit. */
export const KITCHEN_PREVIEW = import.meta.env.KITCHEN_PREVIEW;
export { kitchenLayout as KITCHEN_LAYOUT };

export const KITCHEN_DOOR_DEPTH = 3;

/** Kitchen's doorway into the garden, in the same art coordinates as the kitchen. */
export const KITCHEN_GARDEN_DOOR = { x: 1454, y: 158, width: 181, height: 451 };

/** A finger can use either handle, jamb or threshold. Painted furniture takes its own taps. */
export function doorHit(point: Point, door: Rect): boolean {
  return (
    point.x >= door.x &&
    point.x <= door.x + door.width &&
    point.y >= door.y &&
    point.y <= door.y + door.height + 8
  );
}

/** Kitchen's clear floor. The nut stops far enough from each edge for a paw to get behind it. */
export const KITCHEN_FLOOR_TOP = 635;
export const CHESTNUT_FLOOR: Rect = { x: 470, y: 635, width: 1_060, height: 235 };
export const KITCHEN_FLOOR_EDGE = 620;
export const CHESTNUT_START = { x: 978, y: 771 };
export const KITCHEN_CAT_START: Readonly<Record<CatName, Point>> = {
  naval: { x: 835, y: 792 },
  misia: { x: 1_340, y: 792 },
};

/** The painted worktop sits at y395–410; the tap area includes its apron. */
export const KITCHEN_COUNTER_HIT: Rect = { x: 767, y: 372, width: 668, height: 126 };
const COUNTER_SEATS = [
  { x: 930, y: 405, facing: 1 },
  { x: 1275, y: 405, facing: -1 },
] as const;

/** Use the clearer seat nearest the tap, leaving any perched companion in place. */
export function kitchenCounterSeat(x: number, occupiedX?: number) {
  const [left, right] = COUNTER_SEATS;
  if (occupiedX === left.x || (occupiedX !== right.x && x > (left.x + right.x) / 2)) {
    return right;
  }
  return left;
}

/** A clear floor stance or landing directly below the counter, or just beside it. */
export function kitchenCounterFloor(
  cat: CatName,
  x: number,
  from: Point,
  other: Point | undefined,
): Point | undefined {
  return walkTarget({ x, y: 660 }, from, other, kitchenWalkArea(cat));
}

/** Contact of the shell with the extended front paw in the cats' reach-under poses. */
const PAW_REACH = { naval: 143, misia: 115 } as const;
const PAW_ROW = 21;
// In the reach pose the paw can meet the shell further back than forward.
const PAW_BACK_REACH = 24;
const PAW_FRONT_REACH = { naval: 8, misia: 6 } as const;
const ROLL_DISTANCE = 265;
const MIN_ROLL = 85;

export interface ChestnutSwat {
  readonly route: readonly Point[];
  readonly facing: 1 | -1;
  readonly end: Point;
  readonly travel: number;
  /** Near an edge the cat hooks the nut back on its paw's return. */
  readonly pull: boolean;
}

/** Use the room's per-cat side clearances so ears and faces stay on screen. */
export function kitchenWalkArea(cat: CatName): Rect {
  return { ...walkArea(ROOM_LAYOUT, cat, RIGS[cat]), y: KITCHEN_FLOOR_TOP, height: 252 };
}

/** Compare the nut's contact row to the paws, with a tie-break only. */
export function chestnutDepth(y: number): number {
  const { contact, height } = kitchenLayout.chestnut;
  return floorDepth(ROOM_LAYOUT, y + (contact[1] ?? height) - height / 2, []) + 5e-7;
}

/**
 * Approach the shell from the side the cat comes from and roll it away.
 * Try a gentler angle or the other side near a wall or a companion, so it
 * can still be played from the edges. Paw stances share the walk clearance.
 */
export function chestnutSwat(
  cat: CatName,
  from: Point,
  other: Point | undefined,
  nut: Point,
  facing: 1 | -1,
): ChestnutSwat | undefined {
  const dx = nut.x - from.x;
  const row = nut.y + PAW_ROW;
  const area = kitchenWalkArea(cat);
  const preferred = Math.abs(dx) < 1 ? facing : dx > 0 ? 1 : -1;
  const slope = floorSlope(row - from.y, dx);
  const otherReach = PAW_REACH[otherCat(cat)];
  const obstacle = (point: Point): number =>
    other ? Math.hypot((point.x - other.x) / otherReach, (point.y + PAW_ROW - other.y) / 42) : 1;
  const clearance = Math.min(1, obstacle(nut));
  const fits = (point: Point): boolean =>
    insideRect(CHESTNUT_FLOOR, point) && obstacle(point) >= clearance - 1e-6;
  const homeRow = clampToRect({ x: nut.x, y: row }, area).y;
  const rows = (other ? [homeRow, other.y - SAME_ROW, other.y + SAME_ROW] : [homeRow]).filter(
    (y) => y >= row - PAW_BACK_REACH && y <= row + PAW_FRONT_REACH[cat],
  );
  const pullTowardFront = nut.y < CHESTNUT_FLOOR.y + CHESTNUT_FLOOR.height / 2;
  const pullSlope = pullTowardFront ? 0.9 : -0.9;
  let best: ChestnutSwat | undefined;
  for (const pull of [false, true]) {
    const slopes = pull ? [pullSlope, -pullSlope] : [slope, 0, -slope, 0.5, -0.5];
    for (const sign of [preferred, preferred === 1 ? -1 : 1] as const) {
      const pawFacing = pull ? (sign === 1 ? -1 : 1) : sign;
      const x = nut.x - pawFacing * PAW_REACH[cat];
      const stances = rows
        .map((y) => ({ x, y }))
        .filter((point) => insideRect(area, point) && (!other || !tooClose(point, other)));
      const route = stances
        .map((stance) => walkRoute(from, stance, other ? [other] : [], area))
        .find(({ reached }) => reached);
      if (!route) {
        continue;
      }
      for (const dy of slopes) {
        const length = Math.hypot(1, dy);
        const direction = { x: sign / length, y: dy / length };
        const travel = rollTravel(nut, direction, ROLL_DISTANCE, fits);
        const end = { x: nut.x + travel * direction.x, y: nut.y + travel * direction.y };
        const swat = { route: route.points, facing: pawFacing, end, travel, pull };
        if (travel >= MIN_ROLL) {
          return swat;
        }
        if (travel > (best?.travel ?? 0)) {
          best = swat;
        }
      }
    }
  }
  return best;
}

/** Find a swat, making room with one companion walk when a regular roll is blocked. */
export function planChestnutSwat(
  cat: CatName,
  from: Point,
  companion: Point | undefined,
  nut: Point,
  facing: 1 | -1,
): { readonly swat: ChestnutSwat; readonly sidestep?: readonly Point[] } | undefined {
  const direct = chestnutSwat(cat, from, companion, nut, facing);
  if (!companion || (direct && direct.travel >= MIN_ROLL)) {
    return direct && { swat: direct };
  }
  const area = kitchenWalkArea(otherCat(cat));
  const row = SAME_ROW + PAW_BACK_REACH;
  const halfGap = MIN_CAT_GAP / 2;
  const { x, y } = companion;
  const away = x < nut.x ? -1 : 1;
  const stanceClearance = PAW_REACH[cat] + MIN_CAT_GAP;
  const clearAcross = [nut.x - stanceClearance, nut.x + stanceClearance].flatMap((side) =>
    [y, area.y, area.y + area.height].map((line) => ({ x: side, y: line })),
  );
  const stops = [
    { x, y: y - row },
    { x, y: y + row },
    { x: x - halfGap, y },
    { x: x + halfGap, y },
    ...clearAcross,
    { x: x + away * MIN_CAT_GAP, y: y - row },
    { x: x + away * MIN_CAT_GAP, y: y + row },
  ]
    .map((point) => clampToRect(point, area))
    .filter((point) => !tooClose(point, from))
    .sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
  for (const stop of stops) {
    const swat = chestnutSwat(cat, from, stop, nut, facing);
    if (swat && swat.travel >= MIN_ROLL) {
      const { points, reached } = walkRoute(companion, stop, [from], area);
      if (reached) {
        return { sidestep: points, swat };
      }
    }
  }
  return direct && { swat: direct };
}

/** The floor looks shallower in depth than across the screen. */
function floorSlope(dy: number, dx: number): number {
  return Math.max(-0.45, Math.min(0.45, (dy * 1.5) / Math.max(100, Math.abs(dx))));
}
