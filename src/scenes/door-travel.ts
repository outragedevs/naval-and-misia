import type { CatName } from '../game/art';
import type { Rect } from '../game/layout';
import type { PartMasks } from '../game/mask';
import { clearWalk, otherCat, walkRoute, walkTarget, type Point } from '../game/play';
import { insideRect } from '../game/props';
import { gameSound } from '../sound/sound';
import type { CatActor } from './CatActor';

export interface DoorwayPath {
  readonly threshold: Point;
  readonly floor: Readonly<Record<CatName, Point>>;
}

export interface DoorArrival {
  readonly from: string;
  readonly active: CatName;
  readonly selected?: boolean;
  readonly night?: boolean;
  readonly masks: Readonly<Record<CatName, PartMasks>>;
}

type Cats = Readonly<Record<CatName, CatActor>>;
const DOOR_RUN_SPEED = 540;

function displacement(from: Point, to: Point): Point {
  return { x: to.x - from.x, y: to.y - from.y };
}

function distance(from: Point, to: Point): number {
  return Math.hypot(to.x - from.x, to.y - from.y);
}

function approachDuration(from: Point, target: Point): number {
  return Math.max(100, (1000 * distance(from, target)) / DOOR_RUN_SPEED);
}

/** With equal travel times, the relative position is linear too. */
function pairedRoute(
  first: CatActor,
  second: CatActor,
  path: DoorwayPath,
  area: (cat: CatName) => Rect,
): readonly [Point, Point] | undefined {
  const firstSlot = path.floor[first.name];
  const secondSlot = path.floor[second.name];
  const from = displacement(first.getPosition(), second.getPosition());
  return (
    [
      [firstSlot, secondSlot],
      [secondSlot, firstSlot],
    ] as const
  ).find(
    ([a, b]) =>
      insideRect(area(first.name), a) &&
      insideRect(area(second.name), b) &&
      clearWalk(from, displacement(a, b), [{ x: 0, y: 0 }]) &&
      (clearWalk(a, path.threshold, [b]) || clearWalk(b, path.threshold, [a])),
  );
}

export function arriveThroughDoor(
  cats: Cats,
  path: DoorwayPath,
  active: CatName,
  done: () => void,
): void {
  const selected = cats[active];
  const companion = cats[otherCat(active)];
  const selectedFirst = clearWalk(path.threshold, path.floor[companion.name], [path.floor[active]]);
  const first = selectedFirst ? selected : companion;
  const second = selectedFirst ? companion : selected;
  for (const cat of [first, second]) {
    cat.readyAtDoor(path.threshold);
  }
  first.crossDoor(path.floor[first.name], true, () => {
    second.crossDoor(path.floor[second.name], true, () => {
      done();
      return false;
    });
    return false;
  });
}

/** Cats can approach side by side, with only one at a time through the doorway. */
export function leaveThroughDoor(
  cats: Cats,
  path: DoorwayPath,
  active: CatName,
  area: (cat: CatName) => Rect,
  landing: (cat: CatActor, other?: Point) => Point,
  done: () => void,
): void {
  const first = cats[active];
  const second = cats[otherCat(active)];
  for (const cat of [first, second]) {
    cat.stopWalk();
  }

  const cross = (cat: CatActor, advance: () => void, target = path.threshold): void => {
    cat.crossDoor(target, false, () => {
      advance();
      return false;
    });
  };

  const walk = (
    cat: CatActor,
    [next, ...rest]: readonly Point[],
    advance: () => boolean,
  ): boolean => {
    if (!next) {
      return advance();
    }
    const here = cat.getPosition();
    if (distance(next, here) < 1) {
      return walk(cat, rest, advance);
    }
    cat.runToDoor(next, approachDuration(here, next), () => walk(cat, rest, advance));
    return true;
  };

  const walkOut = (cat: CatActor, route: readonly Point[], advance: () => void): boolean =>
    walk(cat, route, () => {
      cross(cat, advance);
      return true;
    });

  const clearApproach = (cat: CatActor, obstacle: Point): readonly Point[] | undefined => {
    const from = cat.getPosition();
    const bounds = area(cat.name);
    for (const slot of [path.floor[cat.name], path.floor[otherCat(cat.name)], from]) {
      const point = walkTarget(slot, from, obstacle, bounds);
      if (point && clearWalk(point, path.threshold, [obstacle])) {
        const route = walkRoute(from, point, [obstacle], bounds);
        if (route.reached) {
          return route.points;
        }
      }
    }
    return undefined;
  };

  const oneAtATime = (): void => {
    const order = [
      [first, second],
      [second, first],
    ] as const;
    for (const [lead, follow] of order) {
      const route = clearApproach(lead, follow.getPosition());
      if (route) {
        walkOut(lead, route, () => walkOut(follow, [path.floor[follow.name]], done));
        return;
      }
    }

    // Both are in front of the threshold. Give one a clear corner to wait in.
    for (const [lead, follow] of order) {
      const bounds = area(follow.name);
      const from = follow.getPosition();
      const obstacle = lead.getPosition();
      for (const x of [bounds.x, bounds.x + bounds.width]) {
        const aside = { x, y: bounds.y + bounds.height };
        const route = clearApproach(lead, aside);
        const detour = walkRoute(from, aside, [obstacle], bounds);
        if (route && detour.reached) {
          walk(follow, detour.points, () => {
            walkOut(lead, route, () => walkOut(follow, [path.floor[follow.name]], done));
            return false;
          });
          return;
        }
      }
    }

    // Recover from geometry outside either walk area without crossing the other cat.
    cross(first, () => walkOut(second, [path.floor[second.name]], done), first.getPosition());
  };

  const descend = (cat: CatActor, other: CatActor, advance: () => void): void => {
    const perch = cat.getPerch();
    if (perch === 'floor') {
      advance();
      return;
    }
    const obstacle = other.getPerch() === 'floor' ? other.getPosition() : undefined;
    cat.jumpTo(landing(cat, obstacle), 'floor', () => {
      if (perch !== 'box') {
        gameSound.jumpEnded(cat.name);
      }
      advance();
      return cat.isWalking();
    });
  };

  descend(first, second, () =>
    descend(second, first, () => {
      const pair = pairedRoute(first, second, path, area);
      if (!pair) {
        oneAtATime();
        return;
      }

      const [a, b] = pair;
      const lead =
        clearWalk(a, path.threshold, [b]) &&
        (distance(a, path.threshold) <= distance(b, path.threshold) ||
          !clearWalk(b, path.threshold, [a]))
          ? first
          : second;
      const follow = lead === first ? second : first;
      const duration = Math.max(
        approachDuration(first.getPosition(), a),
        approachDuration(second.getPosition(), b),
      );
      let remaining = 2;
      const atDoor = (cat: CatActor): boolean => {
        remaining -= 1;
        if (remaining === 0) {
          cross(lead, () => cross(follow, done));
        }
        return cat.isWalking();
      };
      const approach = (cat: CatActor, target: Point): void => {
        if (distance(cat.getPosition(), target) < 1) {
          atDoor(cat);
        } else {
          cat.runToDoor(target, duration, () => atDoor(cat));
        }
      };
      approach(first, a);
      approach(second, b);
    }),
  );
}
