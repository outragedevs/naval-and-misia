import { describe, expect, it } from 'vitest';
import { CAT_NAMES, RIGS, ROOM_LAYOUT } from './art';
import { catReach, FLOOR_LINE, FLOOR_TOP, spotArtDepth, walkArea, type Point } from './play';
import {
  asideRect,
  dresserAtStart,
  frontFurniture,
  type DresserStaging,
  boxPivot,
  boxSpot,
  CUP_MIN_NUDGE,
  CUP_NUDGE,
  CUP_ROLL_AWAY,
  cupContact,
  cupFall,
  cupFits,
  cupNudge,
  cupSpot,
  fitsOnSill,
  floorDepth,
  frontProps,
  placedPart,
  PROP_SIZE,
  propReaction,
  propRect,
  centre,
  sillSpot,
  windowsill,
  YARN_BALL,
  yarnCentre,
  yarnContact,
  yarnFloor,
  YARN_MIN_ROLL,
  YARN_ROLL,
  yarnRoll,
  yarnSpot,
  yarnStart,
  type CupPlace,
} from './props';
import { artSafeArea } from './room';
import { propArtDepth } from './play';
import { alphaMask } from './mask';
import { STAND_IN_MASKS } from './prop-masks.testing';
import type { Rect } from './layout';

/** The prop drawings' source text, by path. */
const PROP_SVGS = import.meta.glob<string>('../../art/room/props/*.svg', {
  eager: true,
  query: '?raw',
  import: 'default',
});

const layout = ROOM_LAYOUT;
const safe = artSafeArea(layout);
const fronts = frontProps(layout);
const highestFront = Math.max(...fronts.map((prop) => prop.z));

function inside(rect: Rect, { x, y }: Point): boolean {
  return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
}

/** A small deterministic random sequence (no Math.random in tests). */
function sequence(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

describe('prop sizes', () => {
  it('match the width and height of every prop drawing', () => {
    for (const name of new Set([...Object.keys(layout.props), ...Object.keys(PROP_SIZE)])) {
      const svg = PROP_SVGS[`../../art/room/props/${name}.svg`] ?? '';
      const match = /<svg[^>]*\swidth="([\d.]+)"[^>]*\sheight="([\d.]+)"/.exec(svg);
      expect(match).not.toBeNull();
      expect(PROP_SIZE[name]).toEqual({
        width: Number(match?.[1]),
        height: Number(match?.[2]),
      });
    }
  });
});

describe('the yarn ball', () => {
  const start = yarnStart(layout);
  const floor = yarnFloor(layout);

  it('starts where the layout puts it, on the floor it rolls on', () => {
    expect(start).toEqual({ x: 492, y: 682 });
    expect(inside(floor, yarnContact(start))).toBe(true);
  });

  it('rolls away from the finger, like a swat of a paw', () => {
    const ball = yarnCentre(start);
    // Tapped on its right side: it rolls left, and spins anticlockwise.
    const left = yarnRoll(layout, start, { x: ball.x + 20, y: ball.y });
    expect(left.to.x).toBeLessThan(start.x);
    expect(left.to.y).toBe(start.y);
    expect(left.turn).toBeLessThan(0);
    // Tapped on its left side: it rolls right, and spins clockwise.
    const right = yarnRoll(layout, start, { x: ball.x - 20, y: ball.y });
    expect(right.to.x - start.x).toBeCloseTo(YARN_ROLL);
    expect(right.turn).toBeCloseTo(YARN_ROLL / YARN_BALL.radius);
    // Tapped from above: it rolls towards the viewer.
    const down = yarnRoll(layout, start, { x: ball.x, y: ball.y - 20 });
    expect(down.to.y).toBeGreaterThan(start.y);
    expect(down.to.x).toBeCloseTo(start.x);
  });

  it('always rolls a visible way and ends on its floor, however often it is tapped', () => {
    const random = sequence(7);
    let at = start;
    for (let i = 0; i < 400; i++) {
      const ball = yarnCentre(at);
      const angle = random() * Math.PI * 2;
      const tap = { x: ball.x + Math.cos(angle) * 30, y: ball.y + Math.sin(angle) * 30 };
      const roll = yarnRoll(layout, at, tap);
      expect(roll.travel).toBeGreaterThanOrEqual(YARN_MIN_ROLL);
      expect(roll.travel).toBeLessThanOrEqual(YARN_ROLL + 1e-9);
      expect(Math.abs(roll.turn)).toBeCloseTo(roll.travel / YARN_BALL.radius);
      expect(inside(floor, yarnContact(roll.to))).toBe(true);
      at = roll.to;
    }
  });

  it('stays inside the safe area and on the rows the cats walk on', () => {
    for (const cat of CAT_NAMES) {
      const area = walkArea(layout, cat, RIGS[cat]);
      expect(floor.y).toBe(area.y);
      expect(floor.y + floor.height).toBe(area.y + area.height);
    }
    expect(floor.x - YARN_BALL.radius).toBeGreaterThanOrEqual(safe.x);
    expect(floor.x + floor.width + YARN_BALL.radius).toBeLessThanOrEqual(safe.x + safe.width);
  });

  it('is never drawn behind furniture, so it can always be tapped again', () => {
    // Its contact point is never above the walk area's top row, which lies
    // below every front prop's bottom edge: it is drawn in front of them all.
    for (let y = floor.y; y <= floor.y + floor.height; y += 8) {
      expect(floorDepth(layout, y, fronts)).toBeGreaterThan(highestFront);
    }
    for (const prop of fronts) {
      expect(prop.bottom).toBeLessThanOrEqual(FLOOR_TOP);
    }
  });

  it('has a generous touch target around the ball', () => {
    const spot = yarnSpot(start, 0, STAND_IN_MASKS);
    expect(spot.target.width).toBeGreaterThanOrEqual(150);
    expect(spot.target.height).toBeGreaterThanOrEqual(150);
    expect(inside(spot.bounds, yarnCentre(start))).toBe(true);
  });
});

describe('the cup', () => {
  const fall = cupFall(layout);
  const fallen = PROP_SIZE['cup-fallen'] ?? { width: 0, height: 0 };

  it('falls from its place on the shelf to the fallen cup of the layout', () => {
    const cup = propRect(layout, 'cup');
    const shelf = propRect(layout, 'shelf');
    expect(fall.from).toEqual({ x: cup.x, y: cup.y });
    expect(cup.y + cup.height).toBeLessThanOrEqual(shelf.y + 1);
    const lying = propRect(layout, 'cup-fallen');
    expect(fall.landing).toEqual({ x: lying.x, y: lying.y });
  });

  it('rolls away after landing and ends lying on the floor, in plain view', () => {
    expect(fall.rest.y).toBe(fall.landing.y);
    expect(fall.rest.x - fall.landing.x).toBe(CUP_ROLL_AWAY);
    expect(cupFits(layout, fall.landing)).toBe(true);
    expect(cupFits(layout, fall.rest)).toBe(true);
    expect(cupContact(fall.rest).y).toBeGreaterThan(FLOOR_LINE);
    expect(fall.rest.x).toBeGreaterThanOrEqual(safe.x);
  });

  it('rolls a little away from the finger when tapped on the floor', () => {
    const middle = fall.rest.x + fallen.width / 2;
    const right = cupNudge(layout, fall.rest, { x: middle - 10, y: fall.rest.y + 50 });
    expect(right.to.x - fall.rest.x).toBeCloseTo(CUP_NUDGE);
    expect(right.to.y).toBe(fall.rest.y);
    const left = cupNudge(layout, right.to, { x: right.to.x + fallen.width, y: fall.rest.y + 50 });
    expect(right.to.x - left.to.x).toBeCloseTo(CUP_NUDGE);
  });

  it('never rolls behind furniture or off the floor, however often it is tapped', () => {
    const random = sequence(11);
    let at = fall.rest;
    for (let i = 0; i < 300; i++) {
      const tap = { x: at.x + random() * fallen.width, y: at.y + fallen.height / 2 };
      const roll = cupNudge(layout, at, tap);
      expect(roll.travel).toBeGreaterThanOrEqual(CUP_MIN_NUDGE);
      expect(cupFits(layout, roll.to)).toBe(true);
      at = roll.to;
    }
    // Under the dresser its legs would hide it: never there.
    const dresserFront = propRect(layout, 'dresser-front');
    expect(cupFits(layout, { x: dresserFront.x + 20, y: fall.rest.y })).toBe(false);
  });

  it('covers the falling cup at any angle it turns to', () => {
    const upright = PROP_SIZE.cup ?? { width: 0, height: 0 };
    const at = { x: 540, y: 420 };
    const middle = { x: at.x + upright.width / 2, y: at.y + upright.height / 2 };
    const { bounds: drawn } = cupSpot(at, 'falling', 0, STAND_IN_MASKS);
    for (let degrees = -90; degrees <= 0; degrees += 5) {
      const angle = (degrees * Math.PI) / 180;
      for (const [dx, dy] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ] as const) {
        const x = (dx * upright.width) / 2;
        const y = (dy * upright.height) / 2;
        const corner = {
          x: middle.x + x * Math.cos(angle) - y * Math.sin(angle),
          y: middle.y + x * Math.sin(angle) + y * Math.cos(angle),
        };
        expect(inside(drawn, corner)).toBe(true);
      }
    }
  });

  it('has a generous touch target on the shelf and on the floor', () => {
    for (const [place, at] of [
      ['shelf', fall.from],
      ['floor', fall.rest],
    ] as const) {
      const spot = cupSpot(at, place, 0, STAND_IN_MASKS);
      expect(spot.target.width).toBeGreaterThanOrEqual(150);
      expect(spot.target.height).toBeGreaterThanOrEqual(150);
    }
  });
});

describe('the cardboard box', () => {
  it('is tapped on the box and its front edge, with a margin', () => {
    const spot = boxSpot(layout, STAND_IN_MASKS);
    for (const name of ['box', 'box-front']) {
      const rect = propRect(layout, name);
      expect(inside(spot.bounds, { x: rect.x, y: rect.y })).toBe(true);
      expect(inside(spot.bounds, { x: rect.x + rect.width, y: rect.y + rect.height })).toBe(true);
      // Its art: the middle of each drawing.
      expect(propArtDepth(spot, { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 })).toBe(
        layout.props[name]?.z,
      );
    }
    expect(spot.target.width).toBeGreaterThan(spot.bounds.width);
  });

  it('moves its art, bounds and margin with the tremble', () => {
    const still = boxSpot(layout, STAND_IN_MASKS);
    const aside = boxSpot(layout, STAND_IN_MASKS, undefined, 0, 2);
    expect(aside.bounds).toEqual({ ...still.bounds, x: still.bounds.x + 2 });
    expect(aside.target).toEqual({ ...still.target, x: still.target.x + 2 });
    for (const [i, part] of aside.art.entries()) {
      const [a, b, c, d, x, y] = still.art[i]?.toArt ?? [0, 0, 0, 0, 0, 0];
      expect(part.toArt).toEqual([a, b, c, d, x + 2, y]);
    }
    // Its left edge, bare while it stands aside, and its right edge, painted then.
    const box = propRect(layout, 'box');
    const row = box.y + 40;
    expect(propArtDepth(aside, { x: box.x + 1, y: row })).toBeUndefined();
    expect(propArtDepth(aside, { x: box.x + box.width + 1, y: row })).toBe(layout.props.box?.z);
  });

  it('wobbles on the middle of its bottom edge', () => {
    const box = propRect(layout, 'box');
    expect(boxPivot(layout)).toEqual({ x: box.x + box.width / 2, y: box.y + box.height });
  });
});

describe('the windowsill', () => {
  const sill = windowsill(layout);

  it('seats either cat fully on the board, inside the safe area', () => {
    for (const cat of CAT_NAMES) {
      expect(fitsOnSill(sill, catReach(cat, RIGS[cat]))).toBe(true);
      // Head and ears stay on screen.
      expect(sill.seat.y - RIGS[cat].standingHeight).toBeGreaterThan(safe.y);
    }
    expect(sill.seat.y).toBeGreaterThanOrEqual(sill.rect.y);
    expect(sill.seat.y).toBeLessThanOrEqual(sill.rect.y + sill.rect.height);
  });

  it('is jumped onto from the nearest floor row below the window', () => {
    expect(sill.floor).toEqual({ x: sill.seat.x, y: FLOOR_TOP });
    for (const cat of CAT_NAMES) {
      expect(inside(walkArea(layout, cat, RIGS[cat]), sill.floor)).toBe(true);
    }
  });

  it('is tapped on the sill or the lower window above it', () => {
    const spot = sillSpot(layout, STAND_IN_MASKS);
    expect(spot.bounds).toEqual(sill.rect);
    expect(inside(spot.target, { x: sill.seat.x, y: sill.rect.y - 120 })).toBe(true);
    // Not down on the floor, where taps walk the cats.
    expect(spot.target.y + spot.target.height).toBeLessThan(FLOOR_LINE);
  });
});

describe('what a tap on a prop does', () => {
  const still = { cup: 'shelf' as CupPlace, boxWobbling: false };

  it('rolls the yarn every time, also while it rolls', () => {
    expect(propReaction('yarn', still)).toEqual({ kind: 'yarn-roll' });
  });

  it('drops the cup once; later taps roll it on the floor; it never breaks', () => {
    const cases: [CupPlace, string][] = [
      ['shelf', 'cup-fall'],
      ['falling', 'busy'],
      ['floor', 'cup-roll'],
      ['rolling', 'cup-roll'],
    ];
    for (const [cup, kind] of cases) {
      expect(propReaction('cup', { ...still, cup }).kind).toBe(kind);
    }
  });

  it('wobbles the box, and lets a tap during the wobble pass softly', () => {
    expect(propReaction('box', still)).toEqual({ kind: 'box-wobble' });
    expect(propReaction('box', { ...still, boxWobbling: true })).toEqual({ kind: 'busy' });
  });
});

describe('props are hit on their painted pixels only', () => {
  const fall = cupFall(layout);

  it('places a drawing exactly as Phaser draws an image with origin, position and rotation', () => {
    // A 4x2 texture for a 2x1 drawing (two texture pixels per art unit).
    const masks = { cup: alphaMask(200, 140, new Uint8Array(200 * 140).fill(255)) };
    const part = placedPart('cup', 7, masks, { x: 100, y: 50 }, { x: 50, y: 35 }, Math.PI / 2);
    expect(part.depth).toBe(7);
    // Texture pixel (0, 0) is the drawing's top-left corner: (-50, -35) from
    // the pivot, turned a quarter clockwise: (35, -50).
    const [a, b, c, d, e, f] = part.toArt;
    expect(e).toBeCloseTo(135);
    expect(f).toBeCloseTo(0);
    // One texture pixel along x is half an art unit, turned to point down.
    expect([a, b]).toEqual([expect.closeTo(0), expect.closeTo(0.5)]);
    expect([c, d]).toEqual([expect.closeTo(-0.5), expect.closeTo(0)]);
  });

  it("does not count a transparent point inside a drawing's box as a hit, for every prop", () => {
    const spots = [
      yarnSpot(yarnStart(layout), 1, STAND_IN_MASKS),
      cupSpot(fall.from, 'shelf', 1, STAND_IN_MASKS),
      cupSpot(fall.rest, 'floor', 1, STAND_IN_MASKS),
      cupSpot(fall.from, 'falling', 1, STAND_IN_MASKS, -0.7),
    ];
    for (const spot of spots) {
      const corner = { x: spot.bounds.x + 1, y: spot.bounds.y + 1 };
      expect(inside(spot.bounds, corner)).toBe(true);
      expect(propArtDepth(spot, corner)).toBeUndefined();
      // Its painted middle is a hit.
      expect(propArtDepth(spot, centre(spot.bounds))).toBe(1);
    }
    // The box and the sill: where their masks are transparent, no hit.
    const hollow = {
      ...STAND_IN_MASKS,
      box: alphaMask(232, 192, new Uint8Array(232 * 192)),
      'box-front': alphaMask(218, 32, new Uint8Array(218 * 32)),
      windowsill: alphaMask(425, 21, new Uint8Array(425 * 21)),
    };
    const box = propRect(layout, 'box');
    expect(propArtDepth(boxSpot(layout, hollow), centre(box))).toBeUndefined();
    const sill = windowsill(layout).rect;
    expect(propArtDepth(sillSpot(layout, hollow), centre(sill))).toBeUndefined();
  });

  it('follows the falling cup as it turns: its transparent corners are no hit at any angle', () => {
    for (let degrees = -82; degrees <= 0; degrees += 8) {
      const angle = (degrees * Math.PI) / 180;
      const spot = cupSpot(fall.from, 'falling', 1, STAND_IN_MASKS, angle);
      const size = PROP_SIZE.cup ?? { width: 0, height: 0 };
      const middle = { x: fall.from.x + size.width / 2, y: fall.from.y + size.height / 2 };
      // The upright cup's own top-left corner, turned with it: transparent.
      const x = -size.width / 2 + 2;
      const y = -size.height / 2 + 2;
      const corner = {
        x: middle.x + x * Math.cos(angle) - y * Math.sin(angle),
        y: middle.y + x * Math.sin(angle) + y * Math.cos(angle),
      };
      expect(propArtDepth(spot, corner)).toBeUndefined();
      expect(propArtDepth(spot, middle)).toBe(1);
    }
  });
});

/** The basket among the front furniture, staged as given. */
const basketSpot = (staging: DresserStaging) => {
  const spot = frontFurniture(ROOM_LAYOUT, STAND_IN_MASKS, {}, staging).find(({ parts }) =>
    parts.some((part) => part.id === 'basket'),
  );
  if (!spot) {
    throw new Error('no basket among the front furniture');
  }
  return spot;
};

describe('the basket by the dresser (scene 2)', () => {
  it('is hit where it is drawn now, also while it slides aside', () => {
    const start = dresserAtStart(ROOM_LAYOUT);
    const aside = asideRect(ROOM_LAYOUT, 'basket');
    const size = propRect(ROOM_LAYOUT, 'basket');
    const halfway = { x: (start.basket.x + aside.x) / 2, y: (start.basket.y + aside.y) / 2 };
    const sliding = basketSpot({ ...start, basket: halfway });
    // Its left edge has left the start: a point just inside it there is clear now...
    expect(
      spotArtDepth(sliding, { x: start.basket.x + 2, y: start.basket.y + 60 }),
    ).toBeUndefined();
    // ...and its right edge reaches past where it stood.
    const right = halfway.x + size.width - 2;
    expect(right).toBeGreaterThan(start.basket.x + size.width);
    expect(spotArtDepth(sliding, { x: right, y: halfway.y + 60 })).toBeDefined();
    expect(spotArtDepth(basketSpot(start), { x: right, y: halfway.y + 60 })).toBeUndefined();
  });
});

/** The glasses on show among the front furniture, staged as given. */
const glassesSpot = (staging: DresserStaging) => {
  const name = staging.glasses === 'peek' ? 'glasses-peek' : 'glasses';
  const spot = frontFurniture(ROOM_LAYOUT, STAND_IN_MASKS, {}, staging).find(({ parts }) =>
    parts.some((part) => part.id === name),
  );
  if (!spot) {
    throw new Error(`no ${name} among the front furniture`);
  }
  return spot;
};

describe('the glasses by the dresser (scene 2)', () => {
  for (const shown of ['peek', 'out'] as const) {
    it(`are hit where they are drawn now, also while they wiggle (${shown})`, () => {
      const rest = propRect(ROOM_LAYOUT, shown === 'peek' ? 'glasses-peek' : 'glasses');
      const atRest: DresserStaging = {
        ...dresserAtStart(ROOM_LAYOUT),
        glasses: shown,
        glassesAt: { x: rest.x, y: rest.y },
      };
      // Moved aside as far as a wiggle takes them (DresserView's JIGGLE).
      const wiggled: DresserStaging = { ...atRest, glassesAt: { x: rest.x + 3, y: rest.y } };
      const y = rest.y + rest.height / 2;
      const pastRight = { x: rest.x + rest.width + 1.5, y };
      const insideLeft = { x: rest.x + 1.5, y };
      // At rest: the point past the right edge is clear, the one inside the left edge is hit.
      expect(spotArtDepth(glassesSpot(atRest), pastRight)).toBeUndefined();
      expect(spotArtDepth(glassesSpot(atRest), insideLeft)).toBeDefined();
      // Wiggled: the drawing has moved right, and so has what a tap hits.
      expect(spotArtDepth(glassesSpot(wiggled), pastRight)).toBeDefined();
      expect(spotArtDepth(glassesSpot(wiggled), insideLeft)).toBeUndefined();
    });
  }

  it('start where the temple arm peeks out', () => {
    const peek = propRect(ROOM_LAYOUT, 'glasses-peek');
    expect(dresserAtStart(ROOM_LAYOUT).glassesAt).toEqual({ x: peek.x, y: peek.y });
  });
});
