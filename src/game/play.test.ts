import { describe, expect, it } from 'vitest';
import { RIGS, ROOM_LAYOUT, type CatName } from './art';
import { POSES } from './art';
import {
  canHeadbump,
  catDepth,
  catHitBox,
  clampToRect,
  FLOOR_TOP,
  HEADBUMP_PRESS,
  headbumpSpot,
  headContact,
  MIN_CAT_GAP,
  planTap,
  resolveTap,
  SAME_ROW,
  startPosition,
  tooClose,
  walkArea,
  walkTarget,
  type CatSpot,
  type Point,
} from './play';
import { resolvePose, type PoseState } from './rig';
import { artSafeArea } from './room';

const safe = artSafeArea(ROOM_LAYOUT);

function pose(name: CatName, poseName = 'stand'): PoseState {
  const source = POSES[name][poseName];
  if (!source) {
    throw new Error(`missing pose ${name}/${poseName}`);
  }
  return resolvePose(RIGS[name], source);
}

function spot(
  name: CatName,
  x: number,
  y: number,
  options: { depth?: number; facing?: 1 | -1; pose?: string } = {},
): CatSpot {
  return {
    name,
    position: { x, y },
    rig: RIGS[name],
    depth: options.depth ?? catDepth(ROOM_LAYOUT, y, []),
    pose: pose(name, options.pose),
    facing: options.facing ?? 1,
  };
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
 * Plays a floor tap the way RoomScene does: the nearer cat walks, aiming clear
 * of where the other cat will be. Returns the walker and its end point.
 */
function floorTap(
  point: Point,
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
  const other = tap.cat === 'naval' ? 'misia' : 'naval';
  return {
    walker: tap.cat,
    target: walkTarget(point, positions[tap.cat], destinations[other], areaOf(tap.cat)),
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

describe('spacing between walking cats', () => {
  it('keeps two quick floor taps from stacking the cats (review case)', () => {
    // First tap: Naval is nearer and walks to (875, 872).
    const first = floorTap({ x: 875, y: 872 }, START, START);
    expect(first).toEqual({ walker: 'naval', target: { x: 875, y: 872 } });
    if (!first.target) {
      throw new Error('no target');
    }
    // Second tap right after: Naval has barely moved, Misia is nearer now.
    const second = floorTap({ x: 920, y: 872 }, START, { ...START, naval: first.target });
    expect(second.walker).toBe('misia');
    if (!second.target) {
      throw new Error('no target');
    }
    // Checked against Naval's destination, not his current position.
    expect(tooClose(second.target, first.target)).toBe(false);
    expect(Math.abs(second.target.x - first.target.x)).toBeGreaterThanOrEqual(MIN_CAT_GAP);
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
    const { target } = floorTap({ x: 880, y: 805 }, START, START);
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

  it('sends the nearer cat to a floor tap', () => {
    expect(resolveTap({ x: 1500, y: 860 }, [naval, misia])).toMatchObject({
      kind: 'floor',
      cat: 'misia',
    });
    expect(resolveTap({ x: 380, y: 880 }, [naval, misia])).toMatchObject({
      kind: 'floor',
      cat: 'naval',
    });
  });

  it('ignores taps on the wall', () => {
    expect(resolveTap({ x: 1000, y: 150 }, [naval, misia])).toEqual({ kind: 'none' });
  });
});

describe('head bump', () => {
  it('steps to where the heads touch (review case: floor tap at 805, 798)', () => {
    const { walker, target } = floorTap({ x: 805, y: 798 }, START, START);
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
  const areas = { naval: areaOf('naval'), misia: areaOf('misia') };
  /** Naval halfway along a walk to (1300, 820); Misia resting at her start. */
  const cats = {
    naval: { position: { x: 1000, y: 800 }, destination: { x: 1300, y: 820 }, walking: true },
    misia: { position: START.misia, destination: START.misia, walking: false },
  };

  it('lets a walking cat react without changing its end point', () => {
    const action = planTap({ kind: 'cat', cat: 'naval' }, cats, areas);
    expect(action).toEqual({ kind: 'react', cat: 'naval', whileWalking: true });
    // A reaction carries no new target: the walk still ends where it was checked.
    expect('target' in action).toBe(false);
  });

  it('re-targets a walking cat only through the spacing rule', () => {
    // A floor tap right next to Misia picks the walking Naval.
    const action = planTap(
      { kind: 'floor', cat: 'naval', point: { x: 1060, y: 740 } },
      cats,
      areas,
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
        const action = planTap(
          { kind: 'floor', cat: 'naval', point: { x: tx, y: ty } },
          both,
          areas,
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
    const action = planTap({ kind: 'floor', cat: 'naval', point: { x: 1000, y: 800 } }, cornered, {
      ...areas,
      naval: { x: 950, y: 790, width: 100, height: 20 },
    });
    expect(action).toEqual({ kind: 'none' });
  });
});
