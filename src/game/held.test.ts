import { describe, expect, it } from 'vitest';
import heldSvg from '../../art/room/props/glasses-held.svg?raw';
import { HELENKA_POSES, HELENKA_RIG, POSES, RIGS, ROOM_LAYOUT } from './art';
import { handOverStance, stepAwayStance } from './glasses';
import { anchorInRig, anchorInRoom, heldGrip, heldPlacement, heldRect, placedPoint } from './held';
import { helenkaAnchor, helenkaSpot, nearHand } from './helenka';
import { catBodyBox, catReach, rigAnchor, walkArea, type Point } from './play';
import { asideRect, insideRect, overlaps } from './props';

/** The held glasses' size, from the drawing itself. */
const SVG = heldSvg;
const SIZE = {
  width: Number(/width="([\d.]+)"/.exec(SVG)?.[1]),
  height: Number(/height="([\d.]+)"/.exec(SVG)?.[1]),
};

const pose = (cat: 'naval' | 'misia', name: string) => {
  const found = POSES[cat][name];
  if (!found) {
    throw new Error(`${cat} has no pose ${name}`);
  }
  return found;
};

describe('the held glasses', () => {
  it.each(['naval', 'misia'] as const)(
    '%s has the scene 2 poses and the mouth anchor the scene uses',
    (cat) => {
      expect(Object.keys(POSES[cat])).toEqual(
        expect.arrayContaining(['reach-under', 'carry', 'carry-walk-a', 'carry-walk-b', 'look']),
      );
      expect(RIGS[cat].anchors?.['mouth']).toBeDefined();
    },
  );

  it('reads the grip from the layout and is not a room prop', () => {
    expect(heldGrip(ROOM_LAYOUT, 'glasses-held')).toEqual({ x: 5, y: 7 });
    expect(ROOM_LAYOUT.props['glasses-held']).toBeUndefined();
    expect(SIZE.width).toBeGreaterThan(0);
  });

  it("finds Misia's mouth and Mrs Helenka's receiving hand where the artist measured them", () => {
    // art/room/REPORT.md, task 3: posed points in actor-local design units.
    const mouth = anchorInRig(RIGS.misia, pose('misia', 'carry'), 'mouth');
    expect(mouth.x).toBeCloseTo(184.78, 1);
    expect(mouth.y).toBeCloseTo(80.74, 1);
    const take = HELENKA_POSES.take;
    if (!take) {
      throw new Error('no take pose');
    }
    const hand = anchorInRig(HELENKA_RIG, take, 'hold-near');
    expect(hand.x).toBeCloseTo(376.82, 1);
    expect(hand.y).toBeCloseTo(410.29, 1);
  });

  it('moves the mouth with every carry pose', () => {
    const [carry, a, b] = ['carry', 'carry-walk-a', 'carry-walk-b'].map((name) =>
      anchorInRig(RIGS.misia, pose('misia', name), 'mouth'),
    );
    expect(a).not.toEqual(carry);
    expect(b).not.toEqual(a);
    // Naval has a mouth too.
    expect(anchorInRig(RIGS.naval, pose('naval', 'carry'), 'mouth').x).toBeGreaterThan(0);
  });

  it('mirrors the mouth about the ground point when the cat faces left', () => {
    const local = anchorInRig(RIGS.misia, pose('misia', 'carry'), 'mouth');
    const origin = rigAnchor('misia', RIGS.misia);
    const at = { x: 1_000, y: 736 };
    const right = anchorInRoom(local, origin, at, 1);
    const left = anchorInRoom(local, origin, at, -1);
    expect(right.x - at.x).toBeCloseTo(at.x - left.x, 6);
    expect(right.y).toBe(left.y);
    // Facing right, the mouth is in front: to the right of the ground point.
    expect(right.x).toBeGreaterThan(at.x);
    expect(helenkaAnchor(HELENKA_RIG)[1]).toBeGreaterThan(0);
  });

  it.each([1, -1] as const)('puts the grip exactly on the anchor (facing %i)', (facing) => {
    const grip = heldGrip(ROOM_LAYOUT, 'glasses-held');
    const at = { x: 1_234.5, y: 612.25 };
    const placement = heldPlacement(at, grip, SIZE, facing);
    const landed = placedPoint(placement, SIZE, grip);
    expect(landed.x).toBeCloseTo(at.x, 9);
    expect(landed.y).toBeCloseTo(at.y, 9);
    // The rest of the drawing hangs to the front of the holder, mirrored.
    const corner = placedPoint(placement, SIZE, { x: SIZE.width, y: SIZE.height });
    expect(Math.sign(corner.x - at.x)).toBe(facing);
    expect(corner.y).toBeGreaterThan(at.y);
  });
});

/** Misia's standing silhouette box on the floor at `at`. */
function misiaBody(at: Point) {
  return catBodyBox(at, 'misia', RIGS.misia);
}

describe('Misia stepping clear of the glasses in the hand', () => {
  const area = walkArea(ROOM_LAYOUT, 'misia', RIGS.misia);
  const art = { rig: HELENKA_RIG, poses: HELENKA_POSES };
  const spot = helenkaSpot(ROOM_LAYOUT, art);
  const take = nearHand(art, 'take');
  // She takes them facing the dresser (right), as the beat turns her to watch.
  const hand = { x: spot.x + take.x, y: spot.y + take.y };
  const grip = heldGrip(ROOM_LAYOUT, 'glasses-held');
  const held = heldRect(heldPlacement(hand, grip, SIZE, 1), SIZE);
  const basket = asideRect(ROOM_LAYOUT, 'basket');
  const from = handOverStance(hand, catReach('misia', RIGS.misia), area).at;

  it('starts where she covers the glasses: the step is needed', () => {
    expect(overlaps(misiaBody(from), held)).toBe(true);
  });

  const beforeBasket = (at: Point) => at.x >= basket.x && at.x <= basket.x + basket.width;

  it('ends where her whole silhouette is clear of them, towards the viewer or right, not before the basket', () => {
    const away = stepAwayStance(from, held, [basket], misiaBody, area);
    expect(overlaps(misiaBody(away.at), held)).toBe(false);
    expect(beforeBasket(away.at)).toBe(false);
    expect(away.at.x).toBeGreaterThanOrEqual(from.x);
    expect(away.at.y).toBeGreaterThanOrEqual(from.y);
    expect(insideRect(area, away.at)).toBe(true);
    // She faces Mrs Helenka, who stands behind the cats' floor rows, so the
    // walk passes in front of her, never through her.
    expect(away.facing).toBe(-1);
    expect(spot.y).toBeLessThan(area.y);
  });

  it('is the nearest such spot', () => {
    const away = stepAwayStance(from, held, [basket], misiaBody, area);
    const d = Math.hypot(away.at.x - from.x, away.at.y - from.y);
    // Any spot on the search grid nearer than it covers the glasses or stands before the basket.
    const nearerAndClear: Point[] = [];
    for (let y = from.y; y <= area.y + area.height; y += 20) {
      for (let x = from.x; x <= area.x + area.width; x += 20) {
        const nearer = Math.hypot(x - from.x, y - from.y) < d - 1e-9;
        if (nearer && !overlaps(misiaBody({ x, y }), held) && !beforeBasket({ x, y })) {
          nearerAndClear.push({ x, y });
        }
      }
    }
    expect(nearerAndClear).toEqual([]);
  });

  it('falls back to the far front corner on her side of the basket when nothing is clear', () => {
    const everything = { x: -1e6, y: -1e6, width: 2e6, height: 2e6 };
    // The search grid's last row and column: within one grid step of the corner.
    const corner = stepAwayStance(from, everything, [], misiaBody, area).at;
    expect(area.x + area.width - corner.x).toBeLessThan(20);
    expect(area.y + area.height - corner.y).toBeLessThan(20);
    expect(insideRect(area, corner)).toBe(true);
    const fallback = stepAwayStance(from, everything, [basket], misiaBody, area).at;
    expect(beforeBasket(fallback)).toBe(false);
    expect(area.y + area.height - fallback.y).toBeLessThan(20);
  });

  it('measures the held picture as drawn, mirrored with its holder', () => {
    const right = heldRect(heldPlacement({ x: 100, y: 50 }, grip, SIZE, 1), SIZE);
    const left = heldRect(heldPlacement({ x: 100, y: 50 }, grip, SIZE, -1), SIZE);
    expect(right).toEqual({
      x: 100 - grip.x,
      y: 50 - grip.y,
      width: SIZE.width,
      height: SIZE.height,
    });
    expect(left).toEqual({
      x: 100 - (SIZE.width - grip.x),
      y: 50 - grip.y,
      width: SIZE.width,
      height: SIZE.height,
    });
  });
});
