import { describe, expect, it } from 'vitest';
import { CAT_NAMES, POSES, RIGS, ROOM_LAYOUT, type CatName } from './art';
import {
  BOWL_TAP_MARGIN,
  bowlParts,
  bowlTap,
  coversBowl,
  headAt,
  TREATS,
  type AtBowl,
} from './bowl';
import { alphaMask, type PartMasks } from './mask';
import {
  isToyTap,
  KEEPSAKE_HIT,
  pawPose,
  rugTap,
  sillBox,
  SLEEP_SPOTS,
  TOY_TAP_MARGIN,
  toyBox,
} from './night';
import { partMasks } from './part-alpha.testing';
import { PATCH_PAINTED_ALPHA, PATCH_STOPS, PATCH_TAP_MARGIN, patchTap } from './patch';
import { drawnHit, resolveTap, rigAnchor, type Point, type TapResult } from './play';
import { centre, placedPart, PROP_SIZE, propRect } from './props';
import { resolvePose } from './rig';
import { drawnParts, paintedAt, paintedBounds } from './shape';
import type { StoryTap } from './story';

/**
 * Who gets a tap in scenes 5 to 7, as everywhere (README): on painted art
 * whatever is drawn in front; transparent parts of a drawing never count;
 * margins only take bare floor or wall. A table of target (the sun patch, the
 * bowl on the floor, the bowl in her hand) × where on it the finger lands ×
 * what else is there × how.
 */

/** What else is there. */
const OTHERS = {
  "the child's cat": { kind: 'cat', cat: 'naval' },
  'the companion': { kind: 'cat', cat: 'misia' },
  'Mrs Helenka': { kind: 'helenka' },
  'the yarn ball': { kind: 'prop', prop: 'yarn', point: { x: 0, y: 0 } },
  'the cup': { kind: 'prop', prop: 'cup', point: { x: 0, y: 0 } },
  'the box': { kind: 'prop', prop: 'box', point: { x: 0, y: 0 } },
  'the windowsill': { kind: 'prop', prop: 'windowsill', point: { x: 0, y: 0 } },
  furniture: { kind: 'none' },
} as const satisfies Record<string, TapResult>;

/** Where on the target the finger lands. */
const PLACES = ['painted', 'transparent corner', 'margin', 'outside'] as const;

/** How the other thing is there: painted in front or behind, or only by its margin. */
const HOW = ['in front', 'behind', 'margin'] as const;

type Target = 'patch' | 'bowl on the floor' | 'bowl in her hand';

/** A square drawing with bare corners (an ellipse), as masks of the targets. */
function ellipse(name: 'bowl' | 'sun-patch') {
  const { width, height } = PROP_SIZE[name] ?? { width: 0, height: 0 };
  const inside = (x: number, y: number): boolean =>
    ((x - width / 2) / (width / 2)) ** 2 + ((y - height / 2) / (height / 2)) ** 2 <= 1;
  return alphaMask(
    width,
    height,
    Array.from({ length: width * height }, (_, i) =>
      inside(i % width, Math.floor(i / width)) ? 255 : 0,
    ),
  );
}

const MASKS: PartMasks = {
  bowl: ellipse('bowl'),
  'sun-patch': ellipse('sun-patch'),
  treat: alphaMask(1, 1, [255]),
};

const CORNERS: Readonly<Record<Target, Point>> = {
  patch: { x: (PATCH_STOPS[0]?.x ?? 0) - 196, y: (PATCH_STOPS[0]?.y ?? 0) - 37 },
  'bowl on the floor': { x: 897, y: 708 },
  'bowl in her hand': { x: 1_190, y: 560 },
};

const DEPTH: Readonly<Record<Target, number>> = {
  patch: 3,
  'bowl on the floor': 50.5,
  'bowl in her hand': 50.2,
};

/** The story's decision, put together as RoomScene.sceneTap does. */
function taken(
  target: Target,
  point: Point,
  told: TapResult,
  painted: { readonly result: TapResult; readonly depth: number } | undefined,
  eater?: CatName,
): StoryTap | undefined {
  const corner = CORNERS[target];
  if (target === 'patch') {
    const parts = [placedPart('sun-patch', DEPTH.patch, MASKS, corner, { x: 0, y: 0 })];
    const drawn = paintedAt(parts, MASKS, [point.x, point.y]);
    const rect = { ...corner, ...(PROP_SIZE['sun-patch'] ?? { width: 0, height: 0 }) };
    return patchTap(told, point, rect, { drawn, painted: painted !== undefined });
  }
  const at: AtBowl = {
    drawn: paintedAt(bowlParts(corner, [], MASKS, DEPTH[target]), MASKS, [point.x, point.y]),
    painted: painted !== undefined,
    covered: coversBowl(painted, DEPTH[target], eater),
  };
  return bowlTap(told, point, { ...corner, ...(PROP_SIZE.bowl ?? { width: 0, height: 0 }) }, at);
}

function pointAt(target: Target, place: (typeof PLACES)[number]): Point {
  const { width, height } = PROP_SIZE[target === 'patch' ? 'sun-patch' : 'bowl'] ?? {
    width: 0,
    height: 0,
  };
  const margin = target === 'patch' ? PATCH_TAP_MARGIN : BOWL_TAP_MARGIN;
  const { x, y } = CORNERS[target];
  switch (place) {
    case 'painted':
      return { x: x + width / 2, y: y + height / 2 };
    case 'transparent corner':
      return { x: x + 1, y: y + 1 };
    case 'margin':
      return { x: x - margin + 2, y: y + height / 2 };
    case 'outside':
      return { x: x - margin - 2, y: y + height / 2 };
  }
  throw new Error('no such place');
}

const TARGETS: readonly Target[] = ['patch', 'bowl on the floor', 'bowl in her hand'];

describe('who gets a tap in scenes 5 and 6', () => {
  it.each(TARGETS)('%s: on bare floor and wall its paint, its corners and its margin', (target) => {
    for (const place of PLACES) {
      const point = pointAt(target, place);
      for (const told of [{ kind: 'floor', point }, { kind: 'none' }] as const) {
        const expected = place !== 'outside';
        expect({ place, taken: taken(target, point, told, undefined) !== undefined }).toEqual({
          place,
          taken: expected,
        });
      }
    }
  });

  it.each(TARGETS)('%s: whatever else is there', (target) => {
    const wrong: string[] = [];
    for (const place of PLACES) {
      for (const [name, result] of Object.entries(OTHERS)) {
        for (const how of HOW) {
          // Everything is drawn in front of the patch, which lies flat on the floor.
          if (target === 'patch' && how === 'behind') {
            continue;
          }
          const depth = DEPTH[target] + (how === 'in front' ? 0.1 : -0.1);
          const painted = how === 'margin' ? undefined : { result, depth };
          // Furniture has no margin: without its paint the finger is on bare wall or floor.
          const bare = how === 'margin' && result.kind === 'none';
          const own = place === 'painted' && how !== 'in front';
          const expected = own || (bare && place !== 'outside');
          const got = taken(target, pointAt(target, place), result, painted) !== undefined;
          if (got !== expected) {
            wrong.push(`${place}, ${name} ${how}: ${got ? 'taken' : 'left'}`);
          }
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it("the bowl takes a tap through the child's cat only where its head is in it, eating", () => {
    const target = 'bowl on the floor';
    const point = pointAt(target, 'painted');
    const front = DEPTH[target] + 0.1;
    const naval = { kind: 'cat', cat: 'naval' } as const;
    const misia = { kind: 'cat', cat: 'misia' } as const;
    const painted = { result: naval, depth: front };
    expect(taken(target, point, naval, painted, 'naval')).toEqual({ kind: 'bowl' });
    // Walking by, standing, reacting, its body while it eats: no eater under the finger.
    expect(taken(target, point, naval, painted)).toBeUndefined();
    // Through the eater's head, not through what is drawn in front of both.
    for (const result of [misia, OTHERS['the yarn ball'], OTHERS['Mrs Helenka']]) {
      expect(taken(target, point, result, { result, depth: front }, 'naval')).toBeUndefined();
    }
    // Where the bowl is not painted a head is a head.
    const corner = pointAt(target, 'transparent corner');
    expect(taken(target, corner, naval, painted, 'naval')).toBeUndefined();
    expect(TREATS).toBe(6);
  });

  it.each(['naval', 'misia'] as const)(
    'tells the lowered head of %s from its body',
    async (cat) => {
      const masks = await partMasks(cat);
      const eat = POSES[cat]['eat'];
      if (!eat) {
        throw new Error('no eat');
      }
      const parts = drawnParts(RIGS[cat], resolvePose(RIGS[cat], eat), {
        position: { x: 800, y: 750 },
        anchor: rigAnchor(cat, RIGS[cat]),
        facing: 1,
      });
      const box = paintedBounds(parts, masks);
      if (!box) {
        throw new Error('nothing drawn');
      }
      const found = { head: 0, body: 0 };
      const wrong: string[] = [];
      for (let y = box.y; y < box.y + box.height; y += 5) {
        for (let x = box.x; x < box.x + box.width; x += 5) {
          const top = parts.findLast((part) => paintedAt([part], masks, [x, y]));
          const head = headAt(RIGS[cat], parts, masks, { x, y });
          if (!top) {
            if (head) {
              wrong.push(`nothing at ${x},${y}`);
            }
            continue;
          }
          const body = /^(leg|paw|tail|torso|body)/.test(top.id);
          found[body ? 'body' : 'head'] += 1;
          if (head === body) {
            wrong.push(`${top.id} at ${x},${y}`);
          }
        }
      }
      expect(wrong).toEqual([]);
      expect(Math.min(found.head, found.body)).toBeGreaterThan(50);
    },
  );

  it('counts the see-through light of the patch as painted, its bare corners not', () => {
    // Alpha at its faintest (0.21 of 255) and nothing.
    expect(0.21 * 255).toBeGreaterThan(PATCH_PAINTED_ALPHA);
    const mask = alphaMask(2, 1, [53, 0], 1, PATCH_PAINTED_ALPHA);
    const parts = [
      placedPart('sun-patch', 3, { 'sun-patch': mask }, { x: 0, y: 0 }, { x: 0, y: 0 }),
    ];
    expect(paintedAt(parts, { 'sun-patch': mask }, [50, 30])).toBe(true);
    expect(paintedAt(parts, { 'sun-patch': mask }, [300, 30])).toBe(false);
  });
});

const floor = (point: Point): TapResult => ({ kind: 'floor', point });

function pose(cat: CatName, name: string) {
  const source = POSES[cat][name];
  if (!source) {
    throw new Error(`no ${name}`);
  }
  return resolvePose(RIGS[cat], source);
}

describe('who gets a tap in scene 7', () => {
  const BOX = 'box-two-holes';
  const MASKS_7: PartMasks = {
    // The box is painted but for its left quarter.
    [BOX]: alphaMask(4, 1, [0, 255, 255, 255]),
    other: alphaMask(1, 1, [255]),
  };
  const { width, height } = PROP_SIZE[BOX] ?? { width: 0, height: 0 };
  const WHERE = {
    toy: toyBox(ROOM_LAYOUT),
    held: { x: 1_000, y: 330 },
    sill: sillBox(ROOM_LAYOUT),
  } as const;
  type Where = keyof typeof WHERE;
  const PLACES_7: readonly Where[] = ['toy', 'held', 'sill'];

  /** What a tap hits and whether the toy takes it, put together as RoomScene.onTap does. */
  function hit(where: Where, point: Point, other?: { result: TapResult; depth: number }) {
    const box = placedPart(BOX, 22, MASKS_7, WHERE[where], { x: 0, y: 0 });
    // Drawn all round the box, a margin and more.
    const around = { id: 'other', toArt: [600, 0, 0, 600, point.x - 300, point.y - 300] } as const;
    const others = [
      { result: KEEPSAKE_HIT[where], parts: [box], masks: MASKS_7 },
      ...(other
        ? [{ result: other.result, parts: [{ ...around, depth: other.depth }], masks: MASKS_7 }]
        : []),
    ];
    const tapped = resolveTap(point, [], [], others);
    const painted = drawnHit(point, [], [], others) !== undefined;
    return { tapped, toy: where === 'toy' && isToyTap(ROOM_LAYOUT, tapped, point, painted) };
  }

  it.each(PLACES_7)('the box (%s): its paint takes the tap, unless covered', (where) => {
    const { x, y } = WHERE[where];
    const paint = { x: x + width / 2, y: y + height / 2 };
    expect(hit(where, paint)).toEqual({ tapped: KEEPSAKE_HIT[where], toy: where === 'toy' });
    for (const result of Object.values(OTHERS)) {
      const front = hit(where, paint, { result, depth: 23 });
      expect(front).toEqual({ tapped: result, toy: false });
      const behind = hit(where, paint, { result, depth: 21 });
      expect(behind).toEqual({ tapped: KEEPSAKE_HIT[where], toy: where === 'toy' });
    }
  });

  it('the toy: its bare part and its margin take bare wall only', () => {
    const { x, y } = WHERE.toy;
    // Above it on bare wall, left of the pear print.
    const places: readonly (readonly [Point, boolean])[] = [
      [{ x: x + 2, y: y + 10 }, true],
      [{ x: x + 20, y: y - TOY_TAP_MARGIN + 2 }, true],
      [{ x: x + 20, y: y - TOY_TAP_MARGIN - 2 }, false],
    ];
    for (const [point, near] of places) {
      expect(hit('toy', point)).toEqual({ tapped: { kind: 'none' }, toy: near });
      expect(hit('held', point).toy).toBe(false);
      for (const result of Object.values(OTHERS)) {
        for (const depth of [21, 23]) {
          expect(hit('toy', point, { result, depth })).toEqual({ tapped: result, toy: false });
        }
        // Only its margin, no paint: whatever that margin belongs to keeps the tap.
        const bare = result.kind === 'none';
        expect(isToyTap(ROOM_LAYOUT, result, point, false)).toBe(bare && near);
      }
    }
  });

  it('the rug: bare floor on its ellipse, nothing painted, no margin', () => {
    const rug = propRect(ROOM_LAYOUT, 'rug');
    const middle = centre(rug);
    const corner = { x: rug.x + 4, y: rug.y + 4 };
    expect(rugTap(ROOM_LAYOUT, floor(middle), middle, false)).toEqual({ kind: 'rug' });
    expect(rugTap(ROOM_LAYOUT, floor(middle), middle, true)).toBeUndefined();
    expect(rugTap(ROOM_LAYOUT, floor(corner), corner, false)).toBeUndefined();
    for (const result of Object.values(OTHERS)) {
      for (const painted of [true, false]) {
        expect(rugTap(ROOM_LAYOUT, result, middle, painted)).toBeUndefined();
      }
    }
  });

  it('the sleeping cats: on paint the one in front, the paw Naval puts on Misia his', async () => {
    const asleep = {
      naval: pawPose(
        {
          sleep: pose('naval', 'sleep'),
          stand: pose('naval', 'stand'),
          push: pose('naval', 'push'),
          reach: pose('naval', 'reach-under'),
        },
        1,
      ),
      misia: pose('misia', 'sleep'),
    };
    const cats = await Promise.all(
      CAT_NAMES.map(async (name) => ({
        name,
        position: SLEEP_SPOTS[name],
        rig: RIGS[name],
        // Naval's row is in front (SLEEP_SPOTS).
        depth: name === 'naval' ? 41 : 40,
        lying: true,
        parts: drawnParts(RIGS[name], asleep[name], {
          position: SLEEP_SPOTS[name],
          anchor: rigAnchor(name, RIGS[name]),
          facing: 1,
        }),
        masks: await partMasks(name),
      })),
    );
    const shared = { paw: 0, misia: 0 };
    const wrong: string[] = [];
    for (let y = 700; y < 820; y += 4) {
      for (let x = 740; x < 1_100; x += 4) {
        const on = cats.filter(({ parts, masks }) => paintedAt(parts, masks, [x, y]));
        const front = on.length === 2 ? 'naval' : on[0]?.name;
        const told = resolveTap({ x, y }, cats);
        if (front !== undefined && (told.kind !== 'cat' || told.cat !== front)) {
          wrong.push(`${front} at ${x},${y}: ${JSON.stringify(told)}`);
        }
        // Bare, whatever margin it is in: never the rug through a cat's margin.
        if (told.kind === 'cat' && rugTap(ROOM_LAYOUT, told, { x, y }, on.length > 0)) {
          wrong.push(`rug at ${x},${y}`);
        }
        shared.paw += on.length === 2 ? 1 : 0;
        shared.misia += front === 'misia' ? 1 : 0;
      }
    }
    expect(wrong).toEqual([]);
    expect(Math.min(shared.paw, shared.misia)).toBeGreaterThan(5);
  });
});
