import { describe, expect, it } from 'vitest';
import { POSES, RIGS, ROOM_LAYOUT, type CatName } from './art';
import {
  CHESTNUT_FLOOR,
  CHESTNUT_START,
  KITCHEN_FLOOR_TOP,
  chestnutDepth,
  chestnutSwat,
  kitchenWalkArea,
  planChestnutSwat,
  type ChestnutSwat,
} from './kitchen';
import { partMasks } from './part-alpha.testing';
import { catBodyDepth, drawDepth, rigAnchor, tooClose, type Point } from './play';
import { insideRect } from './props';
import { resolvePose } from './rig';
import { drawnParts, paintedAt, paintedBounds } from './shape';

/** Sample the shell's solid centre against the real reaching-paw alpha. */
async function touchesNut(cat: CatName, swat: ChestnutSwat, nut: Point): Promise<boolean> {
  const { route, facing } = swat;
  const position = route.at(-1);
  const pose = POSES[cat]['reach-under'];
  if (!position || !pose) {
    return false;
  }
  const rig = RIGS[cat];
  const masks = await partMasks(cat);
  const paw = drawnParts(rig, resolvePose(rig, pose), {
    position,
    anchor: rigAnchor(cat, rig),
    facing,
  }).filter(({ id }) => id === 'paw-fl');
  for (let x = -30; x <= 30; x += 2) {
    for (let y = -25; y <= 25; y += 2) {
      if (Math.hypot(x / 30, y / 25) <= 1 && paintedAt(paw, masks, [nut.x + x, nut.y + y])) {
        return true;
      }
    }
  }
  return false;
}

describe('kitchen chestnut', () => {
  it.each([
    { x: 470, y: 635, direction: 1 },
    { x: 472, y: 870, direction: 1 },
    { x: 1530, y: 635, direction: -1 },
    { x: 1530, y: 870, direction: -1 },
  ])('hooks the shell inward with paw contact from ($x, $y)', async ({ x, y, direction }) => {
    const nut = { x, y };
    const swat = chestnutSwat('naval', { x: 950, y: 760 }, { x: 1080, y: 775 }, nut, 1);
    if (!swat) {
      throw new Error('no reachable stance for the chestnut');
    }
    expect(swat.pull).toBe(true);
    expect(Math.sign(swat.end.x - x)).toBe(direction);
    expect(swat.travel).toBeGreaterThan(85);
    expect(insideRect(CHESTNUT_FLOOR, swat.end)).toBe(true);
    expect(swat.route.every((point) => insideRect(kitchenWalkArea('naval'), point))).toBe(true);
    expect(await touchesNut('naval', swat, nut)).toBe(true);
  });

  it('uses the cat’s approach to roll toward the back or front of the floor', () => {
    const nut = { x: 978, y: 771 };
    const other = { x: 1500, y: 780 };
    const fromFront = chestnutSwat('naval', { x: 835, y: 880 }, other, nut, 1);
    const fromBack = chestnutSwat('naval', { x: 835, y: 640 }, other, nut, 1);
    expect(fromFront?.end.y).toBeLessThan(nut.y);
    expect(fromBack?.end.y).toBeGreaterThan(nut.y);
  });

  it.each(['naval', 'misia'] as const)(
    'leaves room for %s to swat the surrounded chestnut',
    async (cat) => {
      const naval = { x: 925, y: 713 };
      const misia = { x: 978, y: 850 };
      const other = cat === 'naval' ? misia : naval;
      const swat = chestnutSwat(cat, cat === 'naval' ? naval : misia, other, CHESTNUT_START, 1);
      const stance = swat?.route.at(-1);
      if (!swat || !stance) {
        throw new Error('both sides have no reachable swat');
      }
      expect(swat.travel).toBeGreaterThan(85);
      expect(tooClose(stance, other)).toBe(false);
      expect(await touchesNut(cat, swat, CHESTNUT_START)).toBe(true);
    },
  );

  it('moves the companion aside when the alternate row leaves Misia’s paw short', async () => {
    const naval = { x: 1060, y: 736 };
    const misia = { x: 1340, y: 792 };
    const nut = CHESTNUT_START;
    expect(chestnutSwat('misia', misia, naval, nut, -1)).toBeUndefined();
    const clear = planChestnutSwat('misia', misia, naval, nut, -1);
    if (!clear?.sidestep) {
      throw new Error('no route to make room for Misia');
    }
    expect(clear.swat.route.at(-1)?.y).toBe(nut.y + 21);
    expect(await touchesNut('misia', clear.swat, nut)).toBe(true);
  });

  it.each(['naval', 'misia'] as const)(
    'clears a crowded edge for %s with one sidestep, then rolls inward',
    async (cat) => {
      const nut = { x: 1527.4, y: 636.06 };
      const naval = { x: 1249.93, y: 657.06 };
      const misia = { x: 1460, y: 680 };
      const [from, other] = cat === 'naval' ? [naval, misia] : [misia, naval];
      expect(chestnutSwat(cat, from, other, nut, 1)).toBeUndefined();
      const clear = planChestnutSwat(cat, from, other, nut, 1);
      if (!clear?.sidestep) {
        throw new Error('no route to make room');
      }
      const [stop] = clear.sidestep;
      expect(clear.sidestep).toHaveLength(1);
      if (!stop) {
        throw new Error('missing sidestep');
      }
      expect(Math.hypot(stop.x - other.x, stop.y - other.y)).toBeLessThan(110);
      expect(tooClose(from, stop)).toBe(false);
      expect(clear.swat.end.x).toBeLessThan(nut.x - 85);
      expect(await touchesNut(cat, clear.swat, nut)).toBe(true);
    },
  );

  it('moves the blocker when it turns a full swat into a small nudge', async () => {
    const nut = { x: 1127.9346, y: 636.0588 };
    const misia = { x: 1093, y: 792 };
    const naval = { x: 1020, y: 690 };
    const direct = chestnutSwat('misia', misia, naval, nut, -1);
    expect(direct?.travel).toBeLessThan(20);
    const plan = planChestnutSwat('misia', misia, naval, nut, -1);
    if (!plan?.sidestep) {
      throw new Error('no route to make room for a full roll');
    }
    expect(plan.swat.travel).toBeGreaterThan(200);
    expect(await touchesNut('misia', plan.swat, nut)).toBe(true);
  });

  it.each([
    {
      cat: 'naval',
      from: { x: 733, y: 656 },
      other: { x: 492, y: 635 },
      nut: { x: 508, y: 651 },
    },
    {
      cat: 'misia',
      from: { x: 757, y: 635 },
      other: { x: 525, y: 635 },
      nut: { x: 619, y: 679 },
    },
  ] as const)(
    'lets $cat play when the companion has to clear the opposite side',
    async ({ cat, from, other, nut }) => {
      expect(chestnutSwat(cat, from, other, nut, 1)).toBeUndefined();
      const plan = planChestnutSwat(cat, from, other, nut, 1);
      if (!plan?.sidestep) {
        throw new Error('no route across the chestnut');
      }
      expect(plan.swat.travel).toBeGreaterThanOrEqual(85);
      expect(await touchesNut(cat, plan.swat, nut)).toBe(true);
    },
  );

  it.each(['naval', 'misia'] as const)(
    'keeps %s’s walking silhouette on screen at both sides',
    async (cat) => {
      const rig = RIGS[cat];
      const area = kitchenWalkArea(cat);
      const pose = POSES[cat]['walk-a'];
      if (!pose) {
        throw new Error('missing walk pose');
      }
      const masks = await partMasks(cat);
      for (const facing of [-1, 1] as const) {
        const position = { x: facing === -1 ? area.x : area.x + area.width, y: area.y };
        const parts = drawnParts(rig, resolvePose(rig, pose), {
          position,
          anchor: rigAnchor(cat, rig),
          facing,
        });
        const bounds = paintedBounds(parts, masks);
        if (!bounds) {
          throw new Error('missing cat pixels');
        }
        expect(bounds.x).toBeGreaterThanOrEqual(360);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(1640);
      }
    },
  );

  it('lets a foreground cat cover the nut even near the back wall', () => {
    const nut = chestnutDepth(690);
    expect(nut).toBeGreaterThan(
      drawDepth('misia', catBodyDepth(ROOM_LAYOUT, 714, [], KITCHEN_FLOOR_TOP)),
    );
    expect(nut).toBeLessThan(
      drawDepth('misia', catBodyDepth(ROOM_LAYOUT, 715, [], KITCHEN_FLOOR_TOP)),
    );
  });
});
