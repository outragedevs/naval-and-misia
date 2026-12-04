import { describe, expect, it } from 'vitest';
import { CAT_NAMES, RIGS, ROOM_LAYOUT, type CatName } from './art';
import { POSES } from './art';
import {
  afterWalk,
  canHeadbump,
  clearance,
  compareDrawn,
  drawDepth,
  STACKING,
  rigAnchor,
  catDepth,
  catHitBox,
  catTouchTarget,
  clampToRect,
  FLOOR_TOP,
  FIRST_ACTIVE_CAT,
  handsOnTurn,
  holdsTurn,
  HEADBUMP_PRESS,
  headbumpSpot,
  headContact,
  LEG_SHARE,
  MIN_CAT_GAP,
  onDrawnShape,
  planTap,
  resolveTap,
  sleepingTouchTarget,
  SAME_ROW,
  startPosition,
  tooClose,
  TOUCH_PADDING,
  walkArea,
  walkRoute,
  walkTarget,
  propArtDepth,
  type CatSpot,
  type Point,
} from './play';
import { partAlpha, partMasks } from './part-alpha.testing';
import {
  blendPoses,
  drawOrder,
  invert,
  resolvePose,
  transformPoint,
  worldMatrices,
  type PoseState,
  type Vec2,
} from './rig';
import { PAINTED_ALPHA, type PartMasks } from './mask';
import { drawnParts } from './shape';
import type { Rect } from './layout';
import { artSafeArea } from './room';
import {
  boxSpot,
  cupContact,
  cupFall,
  cupSpot,
  floorDepth,
  frontProps,
  sillSpot,
  windowsill,
  yarnCentre,
  yarnContact,
  yarnSpot,
  yarnStart,
} from './props';
import { STAND_IN_MASKS } from './prop-masks.testing';
import type { PropSpot } from './props';

/** The windowsill of the sunny room, for planTap. */
const SILL = windowsill(ROOM_LAYOUT);

const safe = artSafeArea(ROOM_LAYOUT);

/** Part alpha masks of both cats, from the exported PNGs. */
const MASKS: Record<CatName, PartMasks> = {
  naval: await partMasks('naval'),
  misia: await partMasks('misia'),
};

/** Leg and paw parts, whose painted pixels stand on the floor. */
const isLimb = (id: string): boolean => id.startsWith('leg-') || id.startsWith('paw-');

function pose(name: CatName, poseName = 'stand'): PoseState {
  const source = POSES[name][poseName];
  if (!source) {
    throw new Error(`missing pose ${name}/${poseName}`);
  }
  return resolvePose(RIGS[name], source);
}

/** A cat for the tap rules, with the pose and facing its parts are drawn in. */
type TestSpot = CatSpot & { readonly pose: PoseState; readonly facing: 1 | -1 };

function spot(
  name: CatName,
  x: number,
  y: number,
  options: { depth?: number; facing?: 1 | -1; pose?: string; squash?: Vec2 } = {},
): TestSpot {
  const shown = pose(name, options.pose);
  const facing = options.facing ?? 1;
  const placement = { position: { x, y }, anchor: rigAnchor(name, RIGS[name]), facing };
  return {
    name,
    position: { x, y },
    rig: RIGS[name],
    depth: options.depth ?? catDepth(ROOM_LAYOUT, y, []),
    pose: shown,
    facing,
    parts: drawnParts(
      RIGS[name],
      shown,
      options.squash ? { ...placement, squash: options.squash } : placement,
    ),
    masks: MASKS[name],
  };
}

function inside(rect: Rect, { x, y }: Point): boolean {
  return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
}

/** Alpha maps of the cat's leg and paw textures, by part id. */
async function limbAlpha(cat: TestSpot) {
  const limbs = cat.rig.parts.filter((part) => isLimb(part.id));
  return new Map(
    await Promise.all(
      limbs.map(async (part) => [part.id, await partAlpha(cat.name, part.id)] as const),
    ),
  );
}

/**
 * The art point (pixel centre) of every painted pixel (alpha of at least half)
 * of the cat's shown legs and paws, placed as the game draws them.
 */
function paintedLimbPixels(
  cat: TestSpot,
  alphas: Map<string, Awaited<ReturnType<typeof partAlpha>>>,
): { part: string; point: Point }[] {
  const world = worldMatrices(cat.rig, cat.pose);
  const [anchorX, anchorY] = rigAnchor(cat.name, cat.rig);
  const result: { part: string; point: Point }[] = [];
  for (const id of drawOrder(cat.rig, cat.pose).filter(isLimb)) {
    const part = cat.rig.parts.find((candidate) => candidate.id === id);
    const map = alphas.get(id);
    const matrix = world[id];
    if (!part || !map || !matrix) {
      throw new Error(`no data for ${id}`);
    }
    for (let py = 0; py < map.height; py++) {
      for (let px = 0; px < map.width; px++) {
        if ((map.alpha[py * map.width + px] ?? 0) < 128) {
          continue;
        }
        const [x, y] = transformPoint(matrix, [
          -part.origin[0] * part.size[0] + (px + 0.5) / cat.rig.pixelRatio,
          -part.origin[1] * part.size[1] + (py + 0.5) / cat.rig.pixelRatio,
        ]);
        result.push({
          part: id,
          point: {
            x: cat.position.x + (x - anchorX) * cat.facing,
            y: cat.position.y + y - anchorY,
          },
        });
      }
    }
  }
  return result;
}

/**
 * The alpha of a cat's limb texture at an art point, or undefined when the
 * point lies outside the texture's rectangle.
 */
function limbAlphaAt(
  cat: TestSpot,
  id: string,
  map: Awaited<ReturnType<typeof partAlpha>>,
  point: Point,
): number | undefined {
  const part = cat.rig.parts.find((candidate) => candidate.id === id);
  const inverse = invert(worldMatrices(cat.rig, cat.pose)[id] ?? [0, 0, 0, 0, 0, 0]);
  if (!part || !inverse) {
    throw new Error(`no data for ${id}`);
  }
  const [anchorX, anchorY] = rigAnchor(cat.name, cat.rig);
  const [lx, ly] = transformPoint(inverse, [
    (point.x - cat.position.x) * cat.facing + anchorX,
    point.y - cat.position.y + anchorY,
  ]);
  const px = Math.floor((lx / part.size[0] + part.origin[0]) * map.width);
  const py = Math.floor((ly / part.size[1] + part.origin[1]) * map.height);
  if (px < 0 || py < 0 || px >= map.width || py >= map.height) {
    return undefined;
  }
  return map.alpha[py * map.width + px];
}

/**
 * The art point (pixel centre) of every painted pixel of the cat's shown legs
 * and paws, mapped by the parts' drawn matrices (so including a squash).
 */
function drawnLimbPixels(cat: TestSpot): { part: string; point: Point }[] {
  const result: { part: string; point: Point }[] = [];
  for (const { id, toArt } of cat.parts) {
    const mask = MASKS[cat.name][id];
    if (!isLimb(id) || !mask) {
      continue;
    }
    for (let py = 0; py < mask.height; py++) {
      for (let px = 0; px < mask.width; px++) {
        const index = py * mask.width + px;
        if (((mask.bits[index >> 3] ?? 0) & (1 << (index & 7))) === 0) {
          continue;
        }
        const [x, y] = transformPoint(toArt, [px + 0.5, py + 0.5]);
        result.push({ part: id, point: { x, y } });
      }
    }
  }
  return result;
}

const areaOf = (name: CatName) => walkArea(ROOM_LAYOUT, name, RIGS[name]);

function bumping(name: CatName) {
  return { name, rig: RIGS[name], pose: pose(name, 'headbump') };
}

/** Where heads touch, as RoomScene asks for it, with both in the head-bump pose. */
function contact(walker: CatName, other: CatName) {
  return (walkerLeft: boolean, dy: number) =>
    walkerLeft
      ? headContact(bumping(walker), bumping(other), dy)
      : headContact(bumping(other), bumping(walker), dy);
}

/**
 * Plays a floor tap the way RoomScene does: the active cat walks, aiming clear
 * of where the other cat will be. Returns the walker and its end point.
 */
function floorTap(
  point: Point,
  active: CatName,
  positions: Record<CatName, Point>,
  destinations: Record<CatName, Point>,
): { walker: CatName; target: Point | undefined } {
  const cats = (['naval', 'misia'] as const).map((name) =>
    spot(name, positions[name].x, positions[name].y),
  );
  const tap = resolveTap(point, cats);
  if (tap.kind !== 'floor') {
    throw new Error(`expected a floor tap, got ${tap.kind}`);
  }
  const motion = (name: CatName) => ({
    position: positions[name],
    destination: destinations[name],
    walking: positions[name] !== destinations[name],
  });
  const { action } = planTap(
    tap,
    active,
    { naval: motion('naval'), misia: motion('misia') },
    { naval: areaOf('naval'), misia: areaOf('misia') },
    SILL,
  );
  return {
    walker: active,
    target: action.kind === 'walk' ? action.target : undefined,
  };
}

const START: Record<CatName, Point> = {
  naval: startPosition('naval', RIGS.naval),
  misia: startPosition('misia', RIGS.misia),
};

describe('cat placement', () => {
  it('stands each cat where compose.py places it in the sunny room', () => {
    // compose.py: naval canvas at (583, 501), shadow centre x + 157; ground 260.
    expect(startPosition('naval', RIGS.naval)).toEqual({ x: 740, y: 761 });
    // misia canvas at (925, 531), shadow centre x + 124; ground from rig.json.
    const misia = startPosition('misia', RIGS.misia);
    expect(misia.x).toBe(1049);
    expect(misia.y).toBeCloseTo(531 + 200.0709, 3);
  });

  it('starts both cats inside their walk areas', () => {
    for (const name of ['naval', 'misia'] as const) {
      const start = startPosition(name, RIGS[name]);
      expect(clampToRect(start, walkArea(ROOM_LAYOUT, name, RIGS[name]))).toEqual(start);
    }
  });
});

describe('walk area', () => {
  it('keeps the whole cat inside the safe area floor', () => {
    for (const name of ['naval', 'misia'] as const) {
      const rig = RIGS[name];
      const area = walkArea(ROOM_LAYOUT, name, rig);
      const corners = [
        { x: area.x, y: area.y },
        { x: area.x + area.width, y: area.y + area.height },
      ];
      for (const corner of corners) {
        const box = catHitBox(corner, name, rig);
        // The silhouette box (hit box minus its padding) stays inside.
        expect(box.x + 32).toBeGreaterThanOrEqual(safe.x);
        expect(box.x + box.width - 32).toBeLessThanOrEqual(safe.x + safe.width);
        expect(corner.y).toBeLessThanOrEqual(safe.y + safe.height);
        expect(corner.y).toBeGreaterThanOrEqual(FLOOR_TOP);
      }
    }
  });

  it('moves taps outside the floor onto it', () => {
    const area = walkArea(ROOM_LAYOUT, 'naval', RIGS.naval);
    expect(clampToRect({ x: -500, y: 5000 }, area)).toEqual({
      x: area.x,
      y: area.y + area.height,
    });
  });
});

/** A cat's motion for planTap: walking when it has a destination elsewhere. */
function motionOf(position: Point, destination: Point = position) {
  return { position, destination, walking: destination !== position };
}

const areas = { naval: areaOf('naval'), misia: areaOf('misia') };

describe('spacing between walking cats', () => {
  it('keeps two quick floor taps from stacking the cats (review case)', () => {
    // First tap: Naval is active and walks to (875, 872).
    const first = floorTap({ x: 875, y: 872 }, 'naval', START, START);
    expect(first).toEqual({ walker: 'naval', target: { x: 875, y: 872 } });
    if (!first.target) {
      throw new Error('no target');
    }
    // The child taps Misia, then the floor right after: Naval is walking, so
    // Misia waits for her turn.
    const walking = { naval: motionOf(START.naval, first.target), misia: motionOf(START.misia) };
    const tap = { kind: 'floor', point: { x: 920, y: 872 } } as const;
    expect(planTap(tap, 'misia', walking, areas, SILL).action).toEqual({
      kind: 'wait',
      cat: 'misia',
      point: tap.point,
      tap,
    });
    // Her turn comes when Naval stands at his end point; her target keeps the
    // spacing from there.
    const target = walkTarget(tap.point, START.misia, first.target, areaOf('misia'));
    if (!target) {
      throw new Error('no target');
    }
    expect(tooClose(target, first.target)).toBe(false);
    expect(Math.abs(target.x - first.target.x)).toBeGreaterThanOrEqual(MIN_CAT_GAP);
  });

  it('never picks an end point too close to where the other cat will be', () => {
    const problems: string[] = [];
    let walks = 0;
    for (const walker of ['naval', 'misia'] as const) {
      const walkable = areaOf(walker);
      for (let ox = 300; ox <= 1700; ox += 70) {
        for (let oy = 700; oy <= 900; oy += 40) {
          for (let tx = 300; tx <= 1700; tx += 55) {
            for (let ty = 600; ty <= 950; ty += 50) {
              const other = { x: ox, y: oy };
              const target = walkTarget({ x: tx, y: ty }, { x: 800, y: 800 }, other, walkable);
              if (!target) {
                continue;
              }
              walks += 1;
              const outside =
                JSON.stringify(clampToRect(target, walkable)) !== JSON.stringify(target);
              if (tooClose(target, other) || outside) {
                problems.push(JSON.stringify({ walker, target, other }));
              }
            }
          }
        }
      }
    }
    expect(problems).toEqual([]);
    expect(walks).toBeGreaterThan(10_000);
  });

  it('walks to the tapped point when it is free', () => {
    expect(
      walkTarget({ x: 900, y: 800 }, { x: 600, y: 760 }, { x: 1300, y: 760 }, areaOf('naval')),
    ).toEqual({
      x: 900,
      y: 800,
    });
  });

  it('stops beside the other cat on the side it comes from', () => {
    const target = walkTarget(
      { x: 1290, y: 770 },
      { x: 600, y: 760 },
      { x: 1300, y: 760 },
      areaOf('naval'),
    );
    expect(target).toEqual({ x: 1300 - MIN_CAT_GAP, y: 770 });
  });

  it('stops on the near side when fractional coordinates round the gap down', () => {
    // (814.1036 + 210) - 814.1036 is 209.9999999999999 in floating point.
    const other = { x: 814.1036, y: 770 };
    const target = walkTarget({ x: 850.4, y: 770.2 }, { x: 1400, y: 770 }, other, areaOf('misia'));
    expect(target?.x).toBeGreaterThan(other.x);
    expect((target?.x ?? 0) - other.x).toBeCloseTo(MIN_CAT_GAP, 6);
    expect(target && tooClose(target, other)).toBe(false);
  });

  it('goes to the far side when the near side has no room', () => {
    const walkable = areaOf('naval');
    const other = { x: walkable.x + 20, y: 760 };
    expect(walkTarget(other, { x: walkable.x + 10, y: 800 }, other, walkable)?.x).toBe(
      other.x + MIN_CAT_GAP,
    );
  });

  it('may stand right in front of the other cat a row nearer', () => {
    const target = walkTarget(
      { x: 1300, y: 860 },
      { x: 600, y: 760 },
      { x: 1300, y: 760 },
      areaOf('naval'),
    );
    expect(target).toEqual({ x: 1300, y: 860 });
    expect(SAME_ROW).toBeLessThanOrEqual(100);
  });
});

/** Points every `step` art units along a route walked from `from`. */
function along(from: Point, route: readonly Point[], step = 2): Point[] {
  const points: Point[] = [];
  let start = from;
  for (const end of route) {
    const steps = Math.max(1, Math.ceil(Math.hypot(end.x - start.x, end.y - start.y) / step));
    for (let i = 0; i <= steps; i++) {
      points.push({
        x: start.x + ((end.x - start.x) * i) / steps,
        y: start.y + ((end.y - start.y) * i) / steps,
      });
    }
    start = end;
  }
  return points;
}

/** A floor tap at a point. */
const floorAt = (x: number, y: number) => ({ kind: 'floor', point: { x, y } }) as const;

describe('draw order', () => {
  it('orders cats by depth, and Misia above Naval at equal depth', () => {
    const naval = { name: 'naval', depth: 50 } as const;
    const misia = { name: 'misia', depth: 50 } as const;
    expect(compareDrawn(naval, misia)).toBeLessThan(0);
    expect(compareDrawn(misia, naval)).toBeGreaterThan(0);
    expect(compareDrawn({ ...naval, depth: 50.001 }, misia)).toBeGreaterThan(0);
    expect(drawDepth('misia', 50)).toBeGreaterThan(drawDepth('naval', 50));
    // The scene creates the cats in this order, which Phaser keeps among
    // equal depths; STACKING must agree with it.
    expect(STACKING).toEqual([...CAT_NAMES]);
  });

  it('gives a tap where both heads overlap in a head bump to the cat drawn on top (review case)', () => {
    // Naval left, Misia right, on one ground line, heads pressed together.
    const y = START.misia.y;
    const distance = headContact(bumping('naval'), bumping('misia'), 0);
    if (distance === undefined) {
      throw new Error('heads cannot meet');
    }
    const misia = spot('misia', START.misia.x, y, { pose: 'headbump', facing: -1 });
    const naval = spot('naval', START.misia.x - distance + HEADBUMP_PRESS, y, {
      pose: 'headbump',
    });
    expect(naval.depth).toBe(misia.depth);
    const overlap: Point[] = [];
    for (let px = naval.position.x; px <= misia.position.x; px += 2) {
      for (let py = y - 260; py <= y; py += 2) {
        const point = { x: px, y: py };
        if (onDrawnShape(naval, point) && onDrawnShape(misia, point)) {
          overlap.push(point);
        }
      }
    }
    expect(overlap.length).toBeGreaterThan(0);
    const top = compareDrawn(misia, naval) > 0 ? 'misia' : 'naval';
    expect(top).toBe('misia');
    for (const point of overlap) {
      expect(resolveTap(point, [naval, misia])).toEqual({ kind: 'cat', cat: top });
    }
  });
});

describe('one cat walks at a time', () => {
  const navalWalks = {
    naval: motionOf(START.naval, { x: 1475, y: 750 }),
    misia: motionOf(START.misia),
  };

  it('lets the active cat wait while the other one walks', () => {
    expect(planTap(floorAt(600, 850), 'misia', navalWalks, areas, SILL)).toEqual({
      active: 'misia',
      action: {
        kind: 'wait',
        cat: 'misia',
        point: { x: 600, y: 850 },
        tap: floorAt(600, 850),
      },
    });
  });

  it('re-targets the walking cat at once', () => {
    expect(planTap(floorAt(1400, 860), 'naval', navalWalks, areas, SILL).action).toMatchObject({
      kind: 'walk',
      cat: 'naval',
    });
  });

  it('selects a cat at once, also the waiting one, while the other walks', () => {
    expect(planTap({ kind: 'cat', cat: 'misia' }, 'naval', navalWalks, areas, SILL)).toEqual({
      active: 'misia',
      action: { kind: 'react', cat: 'misia', whileWalking: false },
    });
  });

  it('keeps the cats apart in the reproduced sequence (review case)', () => {
    // Naval walks to (1475, 750); 100 ms later Misia is selected and the
    // floor at (600, 850) tapped: she waits, then walks once he has arrived.
    const navalTarget = walkTarget({ x: 1475, y: 750 }, START.naval, START.misia, areas.naval);
    if (!navalTarget) {
      throw new Error('no target');
    }
    const navalRoute = walkRoute(START.naval, navalTarget, [START.misia], areas.naval).points;
    const navalEnd = navalRoute.at(-1) ?? START.naval;
    const waiting = { naval: motionOf(START.naval, navalEnd), misia: motionOf(START.misia) };
    expect(planTap(floorAt(600, 850), 'misia', waiting, areas, SILL).action.kind).toBe('wait');
    const misiaTarget = walkTarget({ x: 600, y: 850 }, START.misia, navalEnd, areas.misia);
    if (!misiaTarget) {
      throw new Error('no target');
    }
    const misiaRoute = walkRoute(START.misia, misiaTarget, [navalEnd], areas.misia).points;
    expect(misiaRoute.at(-1)).toEqual({ x: 600, y: 850 });
    // One walks while the other stands, so these are all the moments.
    const nearest = Math.min(
      ...along(START.naval, navalRoute).map((p) => clearance(p, START.misia)),
      ...along(START.misia, misiaRoute).map((p) => clearance(p, navalEnd)),
    );
    expect(nearest).toBeGreaterThanOrEqual(1 - 1e-6);
  });
});

describe('walk routes', () => {
  it('leads Naval around Misia to a floor tap right of her (review case)', () => {
    // Straight, Naval would pass Misia about 25 units apart in depth.
    const area = areaOf('naval');
    const target = walkTarget({ x: 1475, y: 750 }, START.naval, START.misia, area);
    if (!target) {
      throw new Error('no target');
    }
    expect(along(START.naval, [target]).some((p) => clearance(p, START.misia) < 0.5)).toBe(true);
    const route = walkRoute(START.naval, target, [START.misia], area).points;
    expect(route).toHaveLength(2);
    expect(route[1]).toEqual(target);
    const [via = target] = route;
    expect(inside(area, via)).toBe(true);
    // Mid-walk, as the scene walks it (straight legs), the cats keep the
    // clearance at every point.
    const nearest = Math.min(...along(START.naval, route).map((p) => clearance(p, START.misia)));
    expect(nearest).toBeGreaterThanOrEqual(1 - 1e-6);
    // Passing in front, Naval stands lower on the screen and is drawn in front.
    expect(via.y).toBeGreaterThan(START.misia.y);
    expect(catDepth(ROOM_LAYOUT, via.y, [])).toBeGreaterThan(
      catDepth(ROOM_LAYOUT, START.misia.y, []),
    );
  });

  it('leads Misia around Naval to the floor on his far side', () => {
    // Misia starts nearly on Naval's row; a waypoint straight in front of him
    // would cut through his clearance on the way there.
    const area = areaOf('misia');
    const target = { x: 600, y: 860 };
    const route = walkRoute(START.misia, target, [START.naval], area).points;
    expect(route).toHaveLength(2);
    expect(route[1]).toEqual(target);
    const nearest = Math.min(...along(START.misia, route).map((p) => clearance(p, START.naval)));
    expect(nearest).toBeGreaterThanOrEqual(1 - 1e-6);
  });

  it('reaches a target right of Misia that the old single waypoint missed (review case)', () => {
    const area = areaOf('naval');
    const target = walkTarget({ x: 1260, y: 735 }, START.naval, START.misia, area);
    expect(target).toEqual({ x: 1260, y: 735 });
    if (!target) {
      throw new Error('no target');
    }
    const route = walkRoute(START.naval, target, [START.misia], area).points;
    expect(route.length).toBeGreaterThan(1);
    expect(route.at(-1)).toEqual(target);
    expect(target.x).toBeGreaterThan(START.misia.x);
    expect(route.every((point) => inside(area, point))).toBe(true);
    const nearest = Math.min(...along(START.naval, route).map((p) => clearance(p, START.misia)));
    expect(nearest).toBeGreaterThanOrEqual(1 - 1e-6);
  });

  it('passes in front of Misia along the floor edge when that is the only way (review case)', () => {
    // Misia stands low; in front of her only 83 units are left to the floor
    // edge, just enough for a lane that clears her.
    const area = areaOf('naval');
    const misia = { x: 1049, y: 789 };
    const target = { x: 1475, y: 750 };
    expect(walkTarget(target, START.naval, misia, area)).toEqual(target);
    const route = walkRoute(START.naval, target, [misia], area).points;
    expect(route.at(-1)).toEqual(target);
    expect(route.every((point) => inside(area, point))).toBe(true);
    const nearest = Math.min(...along(START.naval, route).map((p) => clearance(p, misia)));
    expect(nearest).toBeGreaterThanOrEqual(1 - 1e-6);
  });

  it('stops short only at a spot where a cat may rest (review case)', () => {
    // No way around Misia here: Naval stops before her, outside the resting
    // distance, not just outside the passing clearance.
    const area = areaOf('naval');
    const misia = { x: 1049, y: 800 };
    const route = walkRoute(START.naval, { x: 1475, y: 750 }, [misia], area).points;
    expect(route).toHaveLength(1);
    const [stop = START.naval] = route;
    expect(stop.x).toBeGreaterThan(START.naval.x);
    expect(stop.x).toBeLessThan(misia.x);
    expect(tooClose(stop, misia)).toBe(false);
    expect(clearance(stop, misia)).toBeGreaterThanOrEqual(1);
  });

  it('says when a route was cut short, and stays put when already at the stop (review case)', () => {
    const area = areaOf('naval');
    const misia = { x: 1049, y: 800 };
    const target = { x: 1475, y: 750 };
    const blocked = walkRoute(START.naval, target, [misia], area);
    expect(blocked.reached).toBe(false);
    expect(blocked.points).toHaveLength(1);
    const [stop = START.naval] = blocked.points;
    // Tapped again from where it stopped: no walk at all, not a step on the
    // spot.
    expect(walkRoute(stop, target, [misia], area)).toEqual({ points: [], reached: false });
    // Detours and direct walks do reach their target.
    expect(walkRoute(START.naval, target, [START.misia], area).reached).toBe(true);
    expect(walkRoute(START.naval, { x: 600, y: 860 }, [START.misia], area).reached).toBe(true);
  });

  it('hands over the turn after any walk, but greets only after a walk that got there', () => {
    expect(afterWalk(true, true)).toBe('release');
    expect(afterWalk(false, true)).toBe('release');
    expect(afterWalk(true, false)).toBe('greet');
    expect(afterWalk(false, false)).toBe('rest');
  });

  it('ends every route on the floor, clear of the other cat, at a lawful resting spot', () => {
    const problems: string[] = [];
    let routes = 0;
    for (const walker of ['naval', 'misia'] as const) {
      const area = areaOf(walker);
      const xs = Array.from({ length: 9 }, (_, i) => area.x + (area.width * i) / 8);
      const ys = Array.from({ length: 4 }, (_, i) => area.y + (area.height * i) / 3);
      const starts = [
        { x: area.x, y: area.y + area.height / 2 },
        { x: area.x + area.width, y: area.y },
        { x: area.x + area.width / 2, y: area.y + area.height },
      ];
      for (const from of starts) {
        for (const ox of xs) {
          for (const oy of ys) {
            const other = { x: ox, y: oy };
            if (tooClose(from, other)) {
              continue;
            }
            for (const tx of xs) {
              for (const ty of ys) {
                const target = walkTarget({ x: tx, y: ty }, from, other, area);
                if (!target) {
                  continue;
                }
                routes += 1;
                const route = walkRoute(from, target, [other], area).points;
                const end = route.at(-1) ?? from;
                const nearest = Math.min(...along(from, route).map((p) => clearance(p, other)));
                const limit = Math.min(1, clearance(from, other)) - 1e-6;
                if (
                  !route.every((point) => inside(area, point)) ||
                  nearest < limit ||
                  tooClose(end, other)
                ) {
                  problems.push(JSON.stringify({ walker, from, other, target, route }));
                }
              }
            }
          }
        }
      }
    }
    expect(routes).toBeGreaterThan(1000);
    expect(problems).toEqual([]);
  });

  it('keeps a walk straight that does not come near the other cat', () => {
    const to = { x: 600, y: 860 };
    expect(walkRoute(START.naval, to, [START.misia], areaOf('naval'))).toEqual({
      points: [to],
      reached: true,
    });
  });

  it('lets cats walk apart after a head bump, although they start close', () => {
    const from = { x: START.misia.x - 196, y: START.misia.y };
    const to = { x: 600, y: 800 };
    expect(clearance(from, START.misia)).toBeLessThan(1);
    expect(walkRoute(from, to, [START.misia], areaOf('naval'))).toEqual({
      points: [to],
      reached: true,
    });
  });

  it('also keeps clear of where a walking cat will stop', () => {
    const area = areaOf('naval');
    const misiaStops = { x: 1100, y: 760 };
    const to = { x: 1475, y: 760 };
    const route = walkRoute(START.naval, to, [{ x: 450, y: 880 }, misiaStops], area).points;
    expect(route).toHaveLength(2);
    const points = along(START.naval, route);
    expect(Math.min(...points.map((p) => clearance(p, misiaStops)))).toBeGreaterThanOrEqual(
      1 - 1e-6,
    );
  });

  it('stops short of the other cat when the floor leaves no way around', () => {
    // A floor strip too thin to pass in front of or behind the other cat.
    const area = { x: 300, y: 740, width: 1400, height: 20 };
    const other = { x: 1049, y: 750 };
    const route = walkRoute({ x: 740, y: 750 }, { x: 1475, y: 750 }, [other], area).points;
    expect(route).toHaveLength(1);
    const [stop = { x: 0, y: 0 }] = route;
    expect(stop.x).toBeLessThan(other.x);
    expect(stop.x).toBeGreaterThan(740);
    expect(clearance(stop, other)).toBeGreaterThanOrEqual(1 - 1e-6);
    expect(clearance(stop, other)).toBeLessThan(1.05);
  });
});

describe('taps', () => {
  const naval = spot('naval', 740, 761);
  const misia = spot('misia', 1049, 731);

  it('hits a cat on its drawn body', () => {
    expect(resolveTap({ x: 710, y: 700 }, [naval, misia])).toEqual({ kind: 'cat', cat: 'naval' });
    expect(resolveTap({ x: 1040, y: 660 }, [naval, misia])).toEqual({ kind: 'cat', cat: 'misia' });
  });

  it('falls back to the generous target of the nearest cat', () => {
    // Just above Misia's ear tips: no drawn shape, inside her padding.
    expect(resolveTap({ x: 1049, y: 731 - 200 }, [naval, misia])).toEqual({
      kind: 'cat',
      cat: 'misia',
    });
  });

  it("gives a tap on Misia's face to Misia, though Naval stands in front (review case)", () => {
    // Positions from the review: Naval ended at (859, 805) facing right, in
    // front of Misia (higher depth), whose face is inside Naval's padding.
    const navalFront = spot('naval', 859, 805, { facing: 1 });
    const misiaLeft = spot('misia', 1049, 731, { facing: -1 });
    const tap = { x: 990, y: 585 };
    expect(navalFront.depth).toBeGreaterThan(misiaLeft.depth);
    expect(catHitBox(navalFront.position, 'naval', RIGS.naval).x + 400).toBeGreaterThan(tap.x);
    expect(resolveTap(tap, [navalFront, misiaLeft])).toEqual({ kind: 'cat', cat: 'misia' });
  });

  it("gives the same tap to Misia after this version's head bump has settled", () => {
    // The floor tap of the review case now ends with Naval at the head-bump spot.
    const { target } = floorTap({ x: 880, y: 805 }, 'naval', START, START);
    if (!target) {
      throw new Error('no target');
    }
    const bump = headbumpSpot(target, START.misia, areaOf('naval'), contact('naval', 'misia'));
    if (!bump) {
      throw new Error('no head bump spot');
    }
    const cats = [
      spot('naval', bump.x, bump.y, { facing: 1 }),
      spot('misia', 1049, 731, { facing: -1 }),
    ];
    expect(resolveTap({ x: 990, y: 585 }, cats)).toEqual({ kind: 'cat', cat: 'misia' });
  });

  it('leaves floor taps to the floor, whichever cat is nearer', () => {
    expect(resolveTap({ x: 1500, y: 860 }, [naval, misia])).toEqual({
      kind: 'floor',
      point: { x: 1500, y: 860 },
    });
    expect(resolveTap({ x: 380, y: 880 }, [naval, misia])).toMatchObject({ kind: 'floor' });
  });

  it('keeps the padded target off the floor beside the legs', () => {
    // Bare floor right of Misia's front paws, at her ground line: inside her
    // silhouette box, but not on her drawn shape.
    const besidePaws = { x: misia.position.x + 140, y: misia.position.y - 10 };
    expect(inside(catHitBox(misia.position, 'misia', RIGS.misia), besidePaws)).toBe(true);
    expect(onDrawnShape(misia, besidePaws)).toBe(false);
    expect(resolveTap(besidePaws, [naval, misia])).toMatchObject({ kind: 'floor' });
    // Just below her paws, inside the old padding.
    const belowPaws = { x: misia.position.x, y: misia.position.y + 25 };
    expect(resolveTap(belowPaws, [naval, misia])).toMatchObject({ kind: 'floor' });
  });

  it('keeps the generous margin around head and body', () => {
    for (const cat of [naval, misia]) {
      const target = catTouchTarget(cat.position, cat.name, cat.rig);
      // Left of the body at shoulder height, outside the drawn shape.
      const shoulder = {
        x: target.x + 4,
        y: cat.position.y - cat.rig.standingHeight * 0.6,
      };
      expect(onDrawnShape(cat, shoulder)).toBe(false);
      expect(resolveTap(shoulder, [cat])).toEqual({ kind: 'cat', cat: cat.name });
      // The target still reaches the padding above the ear tips.
      expect(target.y).toBe(cat.position.y - cat.rig.standingHeight - TOUCH_PADDING);
      // And ends at leg height, above the ground line.
      expect(target.y + target.height).toBeCloseTo(
        cat.position.y - cat.rig.standingHeight * LEG_SHARE,
        6,
      );
    }
  });

  it('still hits a cat on its drawn legs', () => {
    // Naval's paws stand on his ground line; a tap on a leg just above it.
    const legs = [];
    for (let x = naval.position.x - 120; x <= naval.position.x + 120; x += 4) {
      const point = { x, y: naval.position.y - 15 };
      if (onDrawnShape(naval, point)) {
        legs.push(point);
      }
    }
    expect(legs.length).toBeGreaterThan(0);
    for (const point of legs) {
      expect(resolveTap(point, [naval, misia])).toEqual({ kind: 'cat', cat: 'naval' });
    }
  });

  it("gives a tap on standing Misia's lower torso to Misia (review case)", () => {
    // Below the line where the padded target ends (LEG_SHARE), so only the
    // painted pixels can make this a cat tap; the torso is painted here.
    const misiaAtStart = spot('misia', START.misia.x, START.misia.y);
    const point = { x: 986, y: 675 };
    expect(point.y).toBeGreaterThan(START.misia.y - RIGS.misia.standingHeight * LEG_SHARE);
    expect(onDrawnShape(misiaAtStart, point)).toBe(true);
    expect(resolveTap(point, [naval, misiaAtStart])).toEqual({ kind: 'cat', cat: 'misia' });
  });

  it("gives a tap on Misia's paw to Misia at mid-hop scale (review case)", () => {
    // A tapped cat hops: CatView widens it by 7 % and flattens it by 7 %
    // around its feet (CatActor.react). Painted paw pixels that only the
    // squashed cat covers must hit her, as they are what is on screen.
    const squash: Vec2 = [1.07, 0.93];
    const hopping = spot('misia', START.misia.x, START.misia.y, { pose: 'happy', squash });
    const unsquashed = spot('misia', START.misia.x, START.misia.y, { pose: 'happy' });
    const onlySquashed = drawnLimbPixels(hopping).filter(
      ({ part, point }) =>
        part.startsWith('paw-') &&
        !onDrawnShape(unsquashed, point) &&
        resolveTap(point, [naval, unsquashed]).kind === 'floor',
    );
    // Without the squash these taps were floor taps; drawn as shown, Misia.
    expect(onlySquashed.length).toBeGreaterThan(20);
    for (const { point } of onlySquashed) {
      expect(resolveTap(point, [naval, hopping])).toEqual({ kind: 'cat', cat: 'misia' });
    }
  });

  it("walks the active cat to bare floor inside Misia's back paw texture (review case)", async () => {
    // At the start, this point lies inside the trimmed rectangle of Misia's
    // back paw, in its transparent top-right corner: visible floor. A tap
    // there is a floor tap, which walks the active cat, not a tap on Misia.
    const misiaAtStart = spot('misia', START.misia.x, START.misia.y);
    const cats = [spot('naval', START.naval.x, START.naval.y), misiaAtStart];
    const corner = { x: 1030.25, y: 710.25 };
    expect(limbAlphaAt(misiaAtStart, 'paw-br', await partAlpha('misia', 'paw-br'), corner)).toBe(0);
    expect(onDrawnShape(misiaAtStart, corner)).toBe(false);
    expect(resolveTap(corner, cats)).toEqual({ kind: 'floor', point: corner });
    expect(floorTap(corner, FIRST_ACTIVE_CAT, START, START).walker).toBe('naval');
    // The painted edge of the same paw, a few units down and left, is Misia.
    const painted = { x: 1027.25, y: 713.25 };
    expect(
      limbAlphaAt(misiaAtStart, 'paw-br', await partAlpha('misia', 'paw-br'), painted),
    ).toBeGreaterThanOrEqual(PAINTED_ALPHA);
    expect(resolveTap(painted, cats)).toEqual({ kind: 'cat', cat: 'misia' });
  });

  it("gives a tap on Misia's visible front paw to Misia (review case)", async () => {
    // Misia in her starting place and pose; the tap lands on a painted pixel
    // in the lower-left corner of her front paw's texture, below the leg
    // cutoff and outside the texture's inscribed ellipse (which missed it).
    const start = spot('misia', START.misia.x, START.misia.y);
    const point = { x: 1054.75, y: 728.25 };
    expect(point.y).toBeGreaterThan(START.misia.y - RIGS.misia.standingHeight * LEG_SHARE);
    expect(paintedLimbPixels(start, await limbAlpha(start))).toContainEqual({
      part: 'paw-fl',
      point,
    });
    expect(resolveTap(point, [spot('naval', START.naval.x, START.naval.y), start])).toEqual({
      kind: 'cat',
      cat: 'misia',
    });
  });

  it.each([
    ['stand', 1],
    ['stand', -1],
    ['sit', 1],
    ['sit', -1],
    ['walk-a', 1],
    ['walk-a', -1],
  ] as const)(
    'gives every painted pixel of the legs and paws to its cat (%s, facing %i)',
    async (poseName, facing) => {
      const cats = [
        spot('naval', START.naval.x, START.naval.y, { facing, pose: poseName }),
        spot('misia', START.misia.x, START.misia.y, { facing, pose: poseName }),
      ];
      const alphas = await Promise.all(cats.map(limbAlpha));
      cats.forEach((cat, i) => {
        const pixels = paintedLimbPixels(cat, alphas[i] ?? new Map());
        expect(pixels.length).toBeGreaterThan(1000);
        const missed = pixels
          .filter(({ point }) => {
            const tap = resolveTap(point, cats);
            return tap.kind !== 'cat' || tap.cat !== cat.name;
          })
          .map(({ part, point }) => ({ cat: cat.name, part, point }));
        expect(missed).toEqual([]);
      });
    },
  );

  it('adds no floor around the legs and paws: just below the lowest paint is floor', async () => {
    const cats = [
      spot('naval', START.naval.x, START.naval.y),
      spot('misia', START.misia.x, START.misia.y),
    ];
    const alphas = await Promise.all(cats.map(limbAlpha));
    cats.forEach((cat, i) => {
      const pixels = paintedLimbPixels(cat, alphas[i] ?? new Map());
      const lowest = Math.max(...pixels.map(({ point }) => point.y));
      const xs = pixels.map(({ point }) => point.x);
      const hits = [];
      for (let x = Math.min(...xs); x <= Math.max(...xs); x += 2) {
        const point = { x, y: lowest + 2 };
        if (resolveTap(point, cats).kind !== 'floor') {
          hits.push({ cat: cat.name, point });
        }
      }
      expect(hits).toEqual([]);
    });
  });

  it('ignores taps on the wall', () => {
    expect(resolveTap({ x: 1000, y: 150 }, [naval, misia])).toEqual({ kind: 'none' });
  });
});

describe('head bump', () => {
  it('steps to where the heads touch (review case: floor tap at 805, 798)', () => {
    const { walker, target } = floorTap({ x: 805, y: 798 }, 'naval', START, START);
    expect(walker).toBe('naval');
    if (!target) {
      throw new Error('no target');
    }
    expect(canHeadbump(target, START.misia)).toBe(true);
    const touch = contact('naval', 'misia');
    const bump = headbumpSpot(target, START.misia, areaOf('naval'), touch);
    if (!bump) {
      throw new Error('no head bump spot');
    }
    // Same floor line within 20 units, on Naval's side of Misia.
    expect(Math.abs(bump.y - START.misia.y)).toBeLessThanOrEqual(20);
    expect(bump.x).toBeLessThan(START.misia.x);
    // The anchors end exactly the touching distance apart, minus the press.
    const dy = START.misia.y - bump.y;
    expect(START.misia.x - bump.x).toBeCloseTo((touch(true, dy) ?? 0) - HEADBUMP_PRESS, 6);
    // Where the walk had ended (244 apart) the heads would not have touched.
    expect(START.misia.x - target.x).toBeGreaterThan(touch(true, START.misia.y - target.y) ?? 0);
    expect(tooClose(bump, START.misia)).toBe(false);
  });

  it('touches heads further apart than the spacing minimum', () => {
    const touch = contact('naval', 'misia');
    for (let dy = -20; dy <= 20; dy += 5) {
      expect((touch(true, dy) ?? 0) - HEADBUMP_PRESS).toBeGreaterThanOrEqual(MIN_CAT_GAP);
      expect((touch(false, dy) ?? 0) - HEADBUMP_PRESS).toBeGreaterThanOrEqual(MIN_CAT_GAP);
    }
  });

  it('works from the right-hand side too', () => {
    const bump = headbumpSpot(
      { x: 1300, y: 740 },
      START.misia,
      areaOf('naval'),
      contact('naval', 'misia'),
    );
    expect(bump?.x).toBeGreaterThan(START.misia.x + MIN_CAT_GAP);
  });

  it('has no head bump when the touching spot is off the floor', () => {
    const walkable = areaOf('naval');
    const other = { x: walkable.x + 100, y: 800 };
    const bump = headbumpSpot({ x: walkable.x + 330, y: 800 }, other, walkable, () => 400);
    expect(bump).toEqual({ x: other.x + 400 - HEADBUMP_PRESS, y: 800 });
    expect(headbumpSpot({ x: other.x - 1, y: 800 }, other, walkable, () => 400)).toBeUndefined();
  });

  it('has no head bump when the heads cannot meet', () => {
    expect(
      headbumpSpot({ x: 800, y: 760 }, START.misia, areaOf('naval'), () => undefined),
    ).toBeUndefined();
  });

  it('only starts from a walk ending close by on the same row', () => {
    expect(canHeadbump({ x: 700, y: 760 }, { x: 700 + MIN_CAT_GAP, y: 770 })).toBe(true);
    expect(canHeadbump({ x: 700, y: 760 }, { x: 1100, y: 760 })).toBe(false);
    expect(canHeadbump({ x: 700, y: 760 }, { x: 800, y: 860 })).toBe(false);
  });
});

describe('stacking', () => {
  const fronts = [
    { z: 53, bottom: 711 },
    { z: 58, bottom: 723 },
  ];

  it('puts a cat behind front props it stands behind', () => {
    const depth = catDepth(ROOM_LAYOUT, 700, fronts);
    expect(depth).toBeGreaterThan(ROOM_LAYOUT.cat_z);
    expect(depth).toBeLessThan(53);
  });

  it('draws a cat over front props it stands in front of', () => {
    expect(catDepth(ROOM_LAYOUT, 715, fronts)).toBeGreaterThan(53);
    expect(catDepth(ROOM_LAYOUT, 715, fronts)).toBeLessThan(58);
    expect(catDepth(ROOM_LAYOUT, FLOOR_TOP, fronts)).toBeGreaterThan(58);
  });

  it('draws the nearer cat last', () => {
    expect(catDepth(ROOM_LAYOUT, 800, fronts)).toBeGreaterThan(catDepth(ROOM_LAYOUT, 760, fronts));
  });
});

describe('taps on walking cats', () => {
  /** Naval halfway along a walk to (1300, 820); Misia resting at her start. */
  const cats = {
    naval: { position: { x: 1000, y: 800 }, destination: { x: 1300, y: 820 }, walking: true },
    misia: { position: START.misia, destination: START.misia, walking: false },
  };

  it('lets a walking cat react without changing its end point', () => {
    const { action } = planTap({ kind: 'cat', cat: 'naval' }, 'naval', cats, areas, SILL);
    expect(action).toEqual({ kind: 'react', cat: 'naval', whileWalking: true });
    // A reaction carries no new target: the walk still ends where it was checked.
    expect('target' in action).toBe(false);
  });

  it('re-targets a walking cat only through the spacing rule', () => {
    // A floor tap right next to Misia walks the active, walking Naval.
    const { action } = planTap(
      { kind: 'floor', point: { x: 1060, y: 740 } },
      'naval',
      cats,
      areas,
      SILL,
    );
    if (action.kind !== 'walk') {
      throw new Error(`expected a walk, got ${action.kind}`);
    }
    expect(tooClose(action.target, START.misia)).toBe(false);
    expect(action.target).toEqual({ x: START.misia.x - MIN_CAT_GAP, y: 740 });
  });

  it('checks a re-target against where the other walking cat will be', () => {
    const problems: string[] = [];
    for (let tx = 300; tx <= 1700; tx += 40) {
      for (let ty = 700; ty <= 900; ty += 25) {
        const both = {
          naval: { position: { x: 700, y: 800 }, destination: { x: 900, y: 860 }, walking: true },
          misia: { position: { x: 1400, y: 760 }, destination: { x: 950, y: 850 }, walking: true },
        };
        const { action } = planTap(
          { kind: 'floor', point: { x: tx, y: ty } },
          'naval',
          both,
          areas,
          SILL,
        );
        if (action.kind === 'walk' && tooClose(action.target, both.misia.destination)) {
          problems.push(JSON.stringify(action.target));
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('keeps walking to the old end point when no spot is allowed', () => {
    const cornered = {
      naval: { position: { x: 1000, y: 800 }, destination: { x: 1300, y: 820 }, walking: true },
      misia: { position: { x: 1000, y: 800 }, destination: { x: 1000, y: 800 }, walking: false },
    };
    const plan = planTap(
      { kind: 'floor', point: { x: 1000, y: 800 } },
      'naval',
      cornered,
      {
        ...areas,
        naval: { x: 950, y: 790, width: 100, height: 20 },
      },
      SILL,
    );
    expect(plan).toEqual({ active: 'naval', action: { kind: 'none' } });
  });
});

/** A cat that stands still at `position`. */
function resting(position: Point) {
  return { position, destination: position, walking: false };
}

describe('the active cat', () => {
  const atStart = { naval: resting(START.naval), misia: resting(START.misia) };
  const startSpots = [
    spot('naval', START.naval.x, START.naval.y),
    spot('misia', START.misia.x, START.misia.y),
  ];

  /** Resolves and plans a tap on the cats at their start, as RoomScene does. */
  function tapAt(point: Point, active: CatName, cats = atStart) {
    return planTap(resolveTap(point, startSpots), active, cats, areas, SILL);
  }

  it('is Naval before any cat was tapped', () => {
    expect(FIRST_ACTIVE_CAT).toBe('naval');
  });

  it("lets the first floor tap move Naval, even on Misia's side of the room", () => {
    // (1400, 860) is far nearer Misia, who stands at the right.
    const plan = tapAt({ x: 1400, y: 860 }, FIRST_ACTIVE_CAT);
    expect(plan).toEqual({
      active: 'naval',
      action: { kind: 'walk', cat: 'naval', target: { x: 1400, y: 860 } },
    });
  });

  it('switches to a tapped cat, which reacts as before', () => {
    expect(tapAt({ x: 1040, y: 660 }, 'naval')).toEqual({
      active: 'misia',
      action: { kind: 'react', cat: 'misia', whileWalking: false },
    });
    expect(tapAt({ x: 710, y: 700 }, 'misia')).toEqual({
      active: 'naval',
      action: { kind: 'react', cat: 'naval', whileWalking: false },
    });
  });

  it('keeps the reaction for a tap on the cat that already is active', () => {
    expect(tapAt({ x: 710, y: 700 }, 'naval')).toEqual({
      active: 'naval',
      action: { kind: 'react', cat: 'naval', whileWalking: false },
    });
  });

  it('walks the active cat for every floor tap, wherever the other cat is', () => {
    const problems: string[] = [];
    for (const active of ['naval', 'misia'] as const) {
      for (let x = 380; x <= 1620; x += 40) {
        for (let y = 640; y <= 880; y += 40) {
          const tap = resolveTap({ x, y }, startSpots);
          if (tap.kind !== 'floor') {
            continue;
          }
          const plan = planTap(tap, active, atStart, areas, SILL);
          if (plan.active !== active || plan.action.kind !== 'walk' || plan.action.cat !== active) {
            problems.push(JSON.stringify({ active, x, y, plan }));
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('walks the newly active cat on the next floor tap', () => {
    let active: CatName = FIRST_ACTIVE_CAT;
    active = tapAt({ x: 1040, y: 660 }, active).active;
    // Far left, right next to Naval's side of the room.
    const plan = tapAt({ x: 420, y: 860 }, active);
    expect(plan.active).toBe('misia');
    expect(plan.action).toMatchObject({ kind: 'walk', cat: 'misia' });
  });

  it('re-targets the walking active cat at once for a new floor tap', () => {
    const walking = {
      naval: { position: { x: 900, y: 800 }, destination: { x: 1400, y: 860 }, walking: true },
      misia: resting(START.misia),
    };
    const plan = planTap(
      { kind: 'floor', point: { x: 600, y: 850 } },
      'naval',
      walking,
      areas,
      SILL,
    );
    expect(plan).toEqual({
      active: 'naval',
      action: { kind: 'walk', cat: 'naval', target: { x: 600, y: 850 } },
    });
  });

  it("sends the active cat beside the other one for a tap at the other cat's paws", () => {
    // Bare floor just right of Misia's paws: a floor tap, so Naval walks.
    const plan = tapAt({ x: START.misia.x + 140, y: START.misia.y - 10 }, 'naval');
    expect(plan.active).toBe('naval');
    if (plan.action.kind !== 'walk') {
      throw new Error(`expected a walk, got ${plan.action.kind}`);
    }
    expect(tooClose(plan.action.target, START.misia)).toBe(false);
    expect(canHeadbump(plan.action.target, START.misia)).toBe(true);
  });

  it('makes Misia active for a tap on her front paw instead of walking Naval (review case)', () => {
    expect(tapAt({ x: 1054.75, y: 728.25 }, 'naval')).toEqual({
      active: 'misia',
      action: { kind: 'react', cat: 'misia', whileWalking: false },
    });
  });

  it('keeps the active cat for taps that hit nothing', () => {
    expect(tapAt({ x: 1000, y: 150 }, 'misia')).toEqual({
      active: 'misia',
      action: { kind: 'none' },
    });
  });
});

/** The yarn ball at its corner `at`, at the depth the scene draws it with (same fronts as `spot`). */
const yarnAt = (at: Point) =>
  yarnSpot(at, floorDepth(ROOM_LAYOUT, yarnContact(at).y, []), STAND_IN_MASKS);

/** The frontmost depth of a prop's drawings. */
const depthOf = (prop: PropSpot): number => Math.max(...prop.art.map((part) => part.depth));

describe('scene 1: props and the windowsill', () => {
  const atStart = { naval: resting(START.naval), misia: resting(START.misia) };
  const naval = spot('naval', START.naval.x, START.naval.y);
  const misia = spot('misia', START.misia.x, START.misia.y);
  const yarnBall = yarnCentre(yarnStart(ROOM_LAYOUT));
  const props = [
    yarnAt(yarnStart(ROOM_LAYOUT)),
    cupSpot(cupFall(ROOM_LAYOUT).from, 'shelf', 16, STAND_IN_MASKS),
    boxSpot(ROOM_LAYOUT, STAND_IN_MASKS),
    sillSpot(ROOM_LAYOUT, STAND_IN_MASKS),
  ];
  const tap = (point: Point, cats: CatSpot[] = [naval, misia]) => resolveTap(point, cats, props);

  it('gives a floor tap near the yarn to the yarn: a prop wins over the floor', () => {
    expect(tap({ x: yarnBall.x + 70, y: yarnBall.y + 40 })).toMatchObject({
      kind: 'prop',
      prop: 'yarn',
    });
    // Further away it is the floor again.
    expect(tap({ x: yarnBall.x + 200, y: yarnBall.y + 120 }).kind).toBe('floor');
  });

  it('gives a tap on a cat drawn in front of the yarn to the cat', () => {
    // Naval standing so that his torso covers the ball, a row nearer.
    const over = spot('naval', yarnBall.x + 30, yarnBall.y + 61);
    expect(onDrawnShape(over, yarnBall)).toBe(true);
    expect(drawDepth('naval', over.depth)).toBeGreaterThan(props[0] ? depthOf(props[0]) : Infinity);
    expect(tap(yarnBall, [over, misia])).toEqual({ kind: 'cat', cat: 'naval' });
  });

  it('gives a tap on the yarn rolled in front of a cat to the yarn (review case)', () => {
    // From the room start, a tap at (506, 712) rolls the ball to its corner
    // (691.4, 702.1): contact 769, nearer than Naval's ground line (761).
    const rolled = { x: 691.4, y: 702.1 };
    const yarn = yarnAt(rolled);
    const point = { x: 705, y: 728 };
    expect(onDrawnShape(naval, point)).toBe(true);
    expect(depthOf(yarn)).toBeGreaterThan(drawDepth('naval', naval.depth));
    expect(resolveTap(point, [naval, misia], [yarn])).toMatchObject({ kind: 'prop', prop: 'yarn' });
    // The same ball a little further back is drawn behind Naval: his tap.
    const behind = yarnAt({ x: rolled.x, y: rolled.y - 20 });
    expect(depthOf(behind)).toBeLessThan(drawDepth('naval', naval.depth));
    const point2 = { x: point.x, y: point.y - 20 };
    expect(onDrawnShape(naval, point2)).toBe(true);
    expect(resolveTap(point2, [naval, misia], [behind])).toEqual({ kind: 'cat', cat: 'naval' });
  });

  it("uses margins only where no art is hit: a cat's art in a prop's margin is the cat", () => {
    const yarn = yarnAt({ x: 691.4, y: 702.1 });
    const point = { x: 705, y: 670 };
    expect(onDrawnShape(naval, point)).toBe(true);
    expect(inside(yarn.target, point)).toBe(true);
    expect(resolveTap(point, [naval, misia], [yarn])).toEqual({ kind: 'cat', cat: 'naval' });
    // A corner of the ball's box off Naval's art is no art at all: there the
    // margins decide. Naval's margin ends above the ball (at his legs), so the
    // ball's margin takes it. (Cat margin before prop margin: see the box
    // case above.)
    const corner = [
      { x: yarn.bounds.x + 2, y: yarn.bounds.y + 2 },
      { x: yarn.bounds.x + yarn.bounds.width - 2, y: yarn.bounds.y + 2 },
      { x: yarn.bounds.x + 2, y: yarn.bounds.y + yarn.bounds.height - 2 },
      { x: yarn.bounds.x + yarn.bounds.width - 2, y: yarn.bounds.y + yarn.bounds.height - 2 },
    ].find((candidate) => !onDrawnShape(naval, candidate));
    if (!corner) {
      throw new Error('every corner is on Naval');
    }
    expect(inside(catTouchTarget(naval.position, 'naval', RIGS.naval), corner)).toBe(false);
    expect(resolveTap(corner, [naval, misia], [yarn])).toMatchObject({
      kind: 'prop',
      prop: 'yarn',
    });
  });

  it('gives a cat on the sill its own art, and the sill the rest of the board', () => {
    const up = spot('naval', SILL.seat.x, SILL.seat.y, { pose: 'sit' });
    const sill = sillSpot(ROOM_LAYOUT, STAND_IN_MASKS, 12.01);
    expect(drawDepth('naval', up.depth)).toBeGreaterThan(depthOf(sill));
    // A paw on the board, drawn in front of the sill.
    const paw = drawnLimbPixels(up).find(({ point }) => inside(sill.bounds, point))?.point;
    if (!paw) {
      throw new Error('no paw on the sill');
    }
    expect(resolveTap(paw, [up, misia], [sill])).toEqual({ kind: 'cat', cat: 'naval' });
    // The board's far end, away from the cat.
    const end = { x: sill.bounds.x + 6, y: sill.bounds.y + 10 };
    expect(onDrawnShape(up, end)).toBe(false);
    expect(resolveTap(end, [up, misia], [sill])).toMatchObject({
      kind: 'prop',
      prop: 'windowsill',
    });
  });

  it('gives the box beside the fallen cup its own art: the cup is hit only where painted (review case)', () => {
    const fall = cupFall(ROOM_LAYOUT);
    const cup = cupSpot(
      fall.rest,
      'floor',
      // As the scene draws it: in front of the box's front edge it overlaps.
      floorDepth(ROOM_LAYOUT, cupContact(fall.rest).y, frontProps(ROOM_LAYOUT)),
      STAND_IN_MASKS,
    );
    const room = [props[0], cup, props[2], props[3]].filter((prop) => prop !== undefined);
    const at = (point: Point) => resolveTap(point, [naval, misia], room);
    // Inside the fallen cup's box, but on its transparent corner: the box.
    expect(inside(cup.bounds, { x: 420, y: 600 })).toBe(true);
    expect(propArtDepth(cup, { x: 420, y: 600 })).toBeUndefined();
    expect(at({ x: 420, y: 600 })).toMatchObject({ kind: 'prop', prop: 'box' });
    // On the cup's painted middle (in front of the box): the cup.
    expect(at({ x: fall.rest.x + 43, y: fall.rest.y + 49 })).toMatchObject({
      kind: 'prop',
      prop: 'cup',
    });
    // In the cup's margin, where no art is: the cup.
    expect(at({ x: 400, y: 715 })).toMatchObject({ kind: 'prop', prop: 'cup' });
    // In the margins of both cup and yarn: the prop whose middle is nearest.
    expect(at({ x: 500, y: 690 })).toMatchObject({ kind: 'prop', prop: 'yarn' });
    expect(at({ x: 470, y: 700 })).toMatchObject({ kind: 'prop', prop: 'cup' });
  });

  it("gives a tap on the box's drawing to the box, though it is inside a cat's margin", () => {
    const point = { x: 600, y: 520 };
    expect(onDrawnShape(naval, point)).toBe(false);
    expect(inside(catTouchTarget(naval.position, 'naval', RIGS.naval), point)).toBe(true);
    expect(tap(point)).toMatchObject({ kind: 'prop', prop: 'box' });
  });

  it("gives a tap in both margins to the cat: a cat's margin wins over a prop's", () => {
    const point = { x: 640, y: 530 };
    const box = boxSpot(ROOM_LAYOUT, STAND_IN_MASKS);
    expect(onDrawnShape(naval, point)).toBe(false);
    expect(inside(box.bounds, point)).toBe(false);
    expect(inside(box.target, point)).toBe(true);
    expect(inside(catTouchTarget(naval.position, 'naval', RIGS.naval), point)).toBe(true);
    expect(tap(point)).toEqual({ kind: 'cat', cat: 'naval' });
  });

  it('gives the windowsill and the window above it to the sill, and leaves props without a scene-1 role as they were', () => {
    expect(tap({ x: SILL.seat.x, y: SILL.rect.y + 5 })).toMatchObject({
      kind: 'prop',
      prop: 'windowsill',
    });
    expect(tap({ x: SILL.seat.x, y: 380 })).toMatchObject({ kind: 'prop', prop: 'windowsill' });
    // The rug and the basket are floor; the dresser, the shelf and the
    // pear print are wall, as before.
    expect(tap({ x: 900, y: 800 }).kind).toBe('floor');
    expect(tap({ x: 1550, y: 680 }).kind).toBe('floor');
    expect(tap({ x: 1400, y: 380 }).kind).toBe('none');
    expect(tap({ x: 450, y: 360 }).kind).toBe('none');
    expect(tap({ x: 1490, y: 200 }).kind).toBe('none');
  });

  it('lets the yarn, the cup and the box answer without moving a cat or changing the active one', () => {
    const navalWalks = {
      ...atStart,
      naval: { ...atStart.naval, walking: true, destination: { x: 1300, y: 800 } },
    };
    for (const prop of ['yarn', 'cup', 'box'] as const) {
      for (const cats of [atStart, navalWalks]) {
        const point = { x: 500, y: 500 };
        expect(planTap({ kind: 'prop', prop, point }, 'misia', cats, areas, SILL)).toEqual({
          active: 'misia',
          action: { kind: 'prop', prop, point },
        });
      }
    }
  });

  const sillTap = { kind: 'prop', prop: 'windowsill', point: { x: 1000, y: 470 } } as const;

  it('lets a visit wait its turn and keeps a second cat out while the box is occupied', () => {
    const openingTap = { kind: 'prop', prop: 'box', point: { x: 480, y: 550 } } as const;
    const launch = { x: 506, y: 736 };
    const visit = { request: 'enter', launch, landing: undefined } as const;
    const otherMoving = { ...atStart, naval: { ...atStart.naval, walking: true } };
    expect(planTap(openingTap, 'misia', otherMoving, areas, SILL, visit).action).toEqual({
      kind: 'wait',
      cat: 'misia',
      point: launch,
      tap: openingTap,
    });
    expect(planTap(openingTap, 'misia', atStart, areas, SILL, visit).action).toEqual({
      kind: 'box-enter',
      cat: 'misia',
    });
    const otherInBox = { ...atStart, naval: { ...resting(openingTap.point), onBox: true } };
    expect(planTap(openingTap, 'misia', otherInBox, areas, SILL, visit).action).toEqual({
      kind: 'none',
    });
  });

  it('hops out of the box and continues to the floor only if the child tapped there', () => {
    const boxTap = { kind: 'prop', prop: 'box', point: { x: 480, y: 550 } } as const;
    const landing = { x: 506, y: 736 };
    const inBox = { ...atStart, naval: { ...resting(boxTap.point), onBox: true } };
    const moveTap = { kind: 'floor', point: { x: 650, y: 830 } } as const;
    expect(
      planTap(boxTap, 'naval', inBox, areas, SILL, { request: 'leave', launch: landing, landing })
        .action,
    ).toEqual({ kind: 'descend', cat: 'naval', landing, after: { kind: 'none' } });
    expect(
      planTap(moveTap, 'naval', inBox, areas, SILL, {
        request: undefined,
        launch: landing,
        landing,
      }).action,
    ).toEqual({ kind: 'descend', cat: 'naval', landing, after: moveTap });
  });

  it('sends the active cat below the window and up onto the sill', () => {
    const { action } = planTap(sillTap, 'naval', atStart, areas, SILL);
    if (action.kind !== 'climb') {
      throw new Error(`expected a climb, got ${action.kind}`);
    }
    expect(action.cat).toBe('naval');
    expect(action.target).toEqual(
      walkTarget(SILL.floor, START.naval, START.misia, areaOf('naval')),
    );
    expect(tooClose(action.target, START.misia)).toBe(false);
  });

  it('lets a cat wait with a windowsill tap while the other cat walks or jumps', () => {
    for (const other of [
      { ...atStart.misia, walking: true },
      { ...atStart.misia, airborne: true, onSill: true },
    ]) {
      expect(planTap(sillTap, 'naval', { ...atStart, misia: other }, areas, SILL).action).toEqual({
        kind: 'wait',
        cat: 'naval',
        point: SILL.floor,
        tap: sillTap,
      });
    }
  });

  it('brings the active cat only below the window while the other cat sits on the sill', () => {
    const misiaUp = { naval: resting(START.naval), misia: { ...resting(SILL.seat), onSill: true } };
    expect(planTap(sillTap, 'naval', misiaUp, areas, SILL).action).toEqual({
      kind: 'walk',
      cat: 'naval',
      // The cat up there is out of the way: no spacing against it.
      target: clampToRect(SILL.floor, areaOf('naval')),
    });
  });

  it('treats a tap on the sill under a sitting cat as a tap on that cat', () => {
    const navalUp = { naval: { ...resting(SILL.seat), onSill: true }, misia: resting(START.misia) };
    expect(planTap(sillTap, 'naval', navalUp, areas, SILL)).toEqual({
      active: 'naval',
      action: { kind: 'react', cat: 'naval', whileWalking: false },
    });
  });

  it('makes the cat on the sill jump down for the next floor tap, then walk on', () => {
    const navalUp = { naval: { ...resting(SILL.seat), onSill: true }, misia: resting(START.misia) };
    const floor = { kind: 'floor', point: { x: 600, y: 850 } } as const;
    const { action } = planTap(floor, 'naval', navalUp, areas, SILL);
    if (action.kind !== 'descend') {
      throw new Error(`expected a descend, got ${action.kind}`);
    }
    expect(action.after).toEqual(floor);
    expect(inside(areaOf('naval'), action.landing)).toBe(true);
    expect(tooClose(action.landing, START.misia)).toBe(false);
    // Once down, the same tap walks it there.
    const down = { naval: resting(action.landing), misia: resting(START.misia) };
    expect(planTap(action.after, 'naval', down, areas, SILL).action).toEqual({
      kind: 'walk',
      cat: 'naval',
      target: { x: 600, y: 850 },
    });
  });

  it('keeps the neighboring roof and shelf clear when the other cat sits there', () => {
    const roofTap = { kind: 'prop', prop: 'box', point: { x: 510, y: 485 } } as const;
    const shelfTap = { kind: 'prop', prop: 'shelf', point: { x: 665, y: 346 } } as const;
    const roof = { ...resting({ x: 471, y: 485 }), elevated: 'box-top' as const };
    const shelf = { ...resting({ x: 482, y: 340 }), elevated: 'shelf' as const };
    const roofRequest = { request: 'top', launch: { x: 506, y: 736 }, landing: undefined } as const;
    expect(
      planTap(
        roofTap,
        'naval',
        { naval: resting(START.naval), misia: shelf },
        areas,
        SILL,
        roofRequest,
      ).action.kind,
    ).toBe('none');
    expect(
      planTap(
        shelfTap,
        'naval',
        { naval: { ...resting(SILL.seat), onSill: true }, misia: roof },
        areas,
        SILL,
      ).action.kind,
    ).toBe('none');
    expect(
      planTap(shelfTap, 'naval', { naval: roof, misia: resting(START.misia) }, areas, SILL).action,
    ).toEqual({ kind: 'perch-jump', cat: 'naval', perch: 'shelf' });
  });

  it('keeps every tap for a cat in the air until it has landed', () => {
    const jumping = {
      naval: {
        position: { x: 990, y: 600 },
        destination: SILL.seat,
        walking: false,
        airborne: true,
        onSill: true,
      },
      misia: resting(START.misia),
    };
    const floor = { kind: 'floor', point: { x: 600, y: 850 } } as const;
    expect(planTap(floor, 'naval', jumping, areas, SILL).action).toEqual({
      kind: 'wait',
      cat: 'naval',
      point: floor.point,
      tap: floor,
    });
    // A tap on the jumping cat cheers it on; it keeps jumping.
    expect(planTap({ kind: 'cat', cat: 'naval' }, 'misia', jumping, areas, SILL)).toEqual({
      active: 'naval',
      action: { kind: 'react', cat: 'naval', whileWalking: true },
    });
    // The other cat waits for the jump like for a walk.
    expect(planTap(floor, 'misia', jumping, areas, SILL).action.kind).toBe('wait');
  });

  it('lets the other cat walk anywhere on the floor while one sits on the sill', () => {
    const navalUp = { naval: { ...resting(SILL.seat), onSill: true }, misia: resting(START.misia) };
    const below = { kind: 'floor', point: { x: SILL.seat.x, y: FLOOR_TOP } } as const;
    expect(planTap(below, 'misia', navalUp, areas, SILL).action).toEqual({
      kind: 'walk',
      cat: 'misia',
      target: clampToRect(below.point, areaOf('misia')),
    });
    expect(walkTarget(below.point, START.misia, undefined, areaOf('misia'))).toEqual(
      clampToRect(below.point, areaOf('misia')),
    );
  });

  describe('handing the turn on when a walk or jump ends', () => {
    const navalUp = { naval: { ...resting(SILL.seat), onSill: true }, misia: resting(START.misia) };
    const misiaUp = { naval: resting(START.naval), misia: { ...resting(SILL.seat), onSill: true } };
    const floorFar = { kind: 'floor', point: { x: 1400, y: 860 } } as const;
    const wall = { kind: 'none' } as const;

    it('hands it on after a reaction: a sill tap kept during the jump up (review case)', () => {
      // Naval landed on the sill with a second sill tap kept from the air.
      const { action } = planTap(sillTap, 'naval', navalUp, areas, SILL);
      expect(action.kind).toBe('react');
      expect(handsOnTurn(action, false)).toBe(true);
    });

    it('hands it on whenever the turn ends in anything but a walk or jump', () => {
      const cases = [
        // A reaction (above), a prop's answer, nothing at all.
        planTap(sillTap, 'naval', navalUp, areas, SILL).action,
        planTap(
          { kind: 'prop', prop: 'box', point: { x: 500, y: 560 } },
          'naval',
          atStart,
          areas,
          SILL,
        ).action,
        planTap(wall, 'naval', atStart, areas, SILL).action,
        // No allowed spot at all: no walk.
        planTap(
          floorFar,
          'naval',
          atStart,
          { ...areas, naval: { x: START.misia.x, y: START.misia.y, width: 0, height: 0 } },
          SILL,
        ).action,
      ];
      expect(cases.map((action) => action.kind)).toEqual(['react', 'prop', 'none', 'none']);
      for (const action of cases) {
        expect(holdsTurn(action)).toBe(false);
        expect(handsOnTurn(action, false)).toBe(true);
      }
      // No kept tap at all.
      expect(handsOnTurn(undefined, false)).toBe(true);
    });

    it('hands it on after a walk that could not start (an empty route)', () => {
      const { action } = planTap(floorFar, 'naval', atStart, areas, SILL);
      expect(action.kind).toBe('walk');
      expect(handsOnTurn(action, false)).toBe(true);
    });

    it('keeps it while the cat walks or jumps on, the sill occupied or not', () => {
      const moves = [
        planTap(floorFar, 'naval', atStart, areas, SILL).action,
        planTap(sillTap, 'naval', atStart, areas, SILL).action,
        planTap(floorFar, 'naval', navalUp, areas, SILL).action,
        // The other cat sits up there: the active cat only walks below the window.
        planTap(sillTap, 'naval', misiaUp, areas, SILL).action,
      ];
      expect(moves.map((action) => action.kind)).toEqual(['walk', 'climb', 'descend', 'walk']);
      for (const action of moves) {
        expect(holdsTurn(action)).toBe(true);
        expect(handsOnTurn(action, true)).toBe(false);
      }
    });
  });
});

/** A cat lying asleep at its start (scene 0). */
const asleep = (name: CatName) => {
  const at = startPosition(name, RIGS[name]);
  return { ...spot(name, at.x, at.y, { pose: 'sleep' }), lying: true };
};

/** A cat standing at its start. */
const awake = (name: CatName) => {
  const at = startPosition(name, RIGS[name]);
  return spot(name, at.x, at.y);
};

describe('the touch targets of sleeping cats (scene 0)', () => {
  it('leaves the bare wall above a sleeping cat to the wall', () => {
    // On the tablet layout, the wall above where Misia lies (review case):
    // inside the target she would have standing, far above her asleep.
    const wall = { x: 1050, y: 580 };
    expect(resolveTap(wall, [awake('naval'), awake('misia')])).toEqual({
      kind: 'cat',
      cat: 'misia',
    });
    expect(resolveTap(wall, [asleep('naval'), asleep('misia')])).toEqual({ kind: 'none' });
  });

  it('keeps a generous target round each sleeping cat', () => {
    for (const name of CAT_NAMES) {
      const cat = asleep(name);
      const target = sleepingTouchTarget(cat.parts, cat.masks);
      expect(target).toBeDefined();
      if (!target) {
        continue;
      }
      // A near miss just above and beside the lying cat still picks it.
      const above = { x: target.x + target.width / 2, y: target.y + 4 };
      const beside = { x: target.x + 4, y: target.y + target.height / 2 };
      for (const point of [above, beside]) {
        expect(resolveTap(point, [cat])).toEqual({ kind: 'cat', cat: name });
      }
      // Fitted to how it lies: far lower than its standing target.
      const standing = catTouchTarget(cat.position, name, cat.rig);
      expect(target.y).toBeGreaterThan(standing.y + cat.rig.standingHeight / 3);
      // And at least as wide as the large touch target of an awake cat's body.
      expect(target.width).toBeGreaterThanOrEqual(2 * TOUCH_PADDING + 100);
    }
  });
});

/** A cat getting up from sleep at its start, `t` of the way from `sleep` to `sit`. */
const rising = (name: CatName, t: number) => {
  const at = startPosition(name, RIGS[name]);
  const shown = blendPoses(pose(name, 'sleep'), pose(name, 'sit'), t);
  const placement = { position: at, anchor: rigAnchor(name, RIGS[name]), facing: 1 as const };
  return {
    name,
    position: at,
    rig: RIGS[name],
    depth: catDepth(ROOM_LAYOUT, at.y, []),
    parts: drawnParts(RIGS[name], shown, placement),
    masks: MASKS[name],
  };
};

describe('the touch target of a cat getting up (scene 0)', () => {
  it('follows the drawn silhouette while it rises, not the box it fills standing', () => {
    // The bare wall above Misia right after she began to get up (review case).
    const wall = { x: 1050, y: 580 };
    for (const t of [0, 0.1, 0.25]) {
      const misia = rising('misia', t);
      // Treated as standing, the wall above her would pick her...
      expect(resolveTap(wall, [misia])).toEqual({ kind: 'cat', cat: 'misia' });
      // ...but she is drawn still low: the wall stays wall.
      expect(resolveTap(wall, [{ ...misia, lying: true }])).toEqual({ kind: 'none' });
    }
  });

  it('keeps a generous target round the rising cat as drawn', () => {
    const misia = { ...rising('misia', 0.5), lying: true };
    const target = sleepingTouchTarget(misia.parts, misia.masks) ?? {
      x: NaN,
      y: NaN,
      width: NaN,
      height: NaN,
    };
    const above = { x: target.x + target.width / 2, y: target.y + 4 };
    expect(resolveTap(above, [misia])).toEqual({ kind: 'cat', cat: 'misia' });
  });
});
