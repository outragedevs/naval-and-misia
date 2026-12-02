import { describe, expect, it } from 'vitest';
import { CAT_NAMES, HELENKA_POSES, HELENKA_RIG, POSES, RIGS, ROOM_LAYOUT } from './art';
import {
  patSpot,
  helenkaAnchor,
  helenkaRow,
  helenkaSpot,
  helenkaStage,
  helenkaStart,
  nearHand,
  type HelenkaPose,
} from './helenka';
import { computeLayout } from './layout';
import type { Rect } from './layout';
import { partMasks } from './part-alpha.testing';
import {
  catBodyDepth,
  catDepth,
  catTouchTarget,
  drawDepth,
  FLOOR_TOP,
  rigAnchor,
  resolveTap,
  type ArtSpot,
  type CatSpot,
  type Point,
} from './play';
import { STAND_IN_MASKS } from './prop-masks.testing';
import { frontFurniture, frontProps, propRect, windowsill, yarnContact, yarnSpot } from './props';
import { resolvePose } from './rig';
import { visibleArtRect } from './room';
import { drawnParts, paintedAt, paintedBounds } from './shape';

const fronts = frontProps(ROOM_LAYOUT);
const HELENKA_MASKS = await partMasks('helenka');
const CAT_MASKS = { naval: await partMasks('naval'), misia: await partMasks('misia') };
const ART = { rig: HELENKA_RIG, poses: HELENKA_POSES };

const POSES_USED: HelenkaPose[] = ['stand', 'walk-a', 'walk-b', 'touch-nose', 'pat-spot'];

function helenkaParts(position: Point, pose: HelenkaPose, facing: 1 | -1) {
  const source = HELENKA_POSES[pose];
  if (!source) {
    throw new Error(`no pose ${pose}`);
  }
  return drawnParts(HELENKA_RIG, resolvePose(HELENKA_RIG, source), {
    position,
    anchor: helenkaAnchor(HELENKA_RIG),
    facing,
  });
}

function silhouette(position: Point, pose: HelenkaPose, facing: 1 | -1): Rect {
  const bounds = paintedBounds(helenkaParts(position, pose, facing), HELENKA_MASKS);
  if (!bounds) {
    throw new Error('nothing painted');
  }
  return bounds;
}

function within(inner: Rect, outer: Rect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

const VIEWPORTS = [
  { width: 375, height: 667 },
  { width: 812, height: 375 },
  { width: 1280, height: 800 },
  { width: 3200, height: 900 },
];

function cat(name: (typeof CAT_NAMES)[number], at: Point, pose = 'stand'): CatSpot {
  const source = POSES[name][pose];
  if (!source) {
    throw new Error(`no pose ${pose}`);
  }
  return {
    name,
    position: at,
    rig: RIGS[name],
    // The scene's rule (CatActor.depth), in the air and on the sill too.
    depth: catBodyDepth(ROOM_LAYOUT, at.y, fronts),
    parts: drawnParts(RIGS[name], resolvePose(RIGS[name], source), {
      position: at,
      anchor: rigAnchor(name, RIGS[name]),
      facing: 1,
    }),
    masks: CAT_MASKS[name],
  };
}

describe('Mrs Helenka in the room', () => {
  const spot = helenkaSpot(ROOM_LAYOUT, ART);

  it('is 515 design px from floor to crown, standing on her ground line', () => {
    const stand = silhouette(spot, 'stand', 1);
    expect(stand.y + stand.height).toBeCloseTo(spot.y, -1);
    expect(stand.height).toBeGreaterThan(505);
    expect(stand.height).toBeLessThan(520);
  });

  it('walks on a row in front of all furniture and behind every cat on the floor', () => {
    const row = helenkaRow(fronts);
    for (const prop of fronts) {
      expect(row).toBeGreaterThan(prop.bottom);
    }
    expect(row).toBeLessThan(FLOOR_TOP);
    const depth = drawDepth('helenka', catDepth(ROOM_LAYOUT, row, fronts));
    expect(depth).toBeGreaterThan(Math.max(...fronts.map((prop) => prop.z)) + 0.5 - 1e-9);
    for (const name of CAT_NAMES) {
      expect(depth).toBeLessThan(drawDepth(name, catDepth(ROOM_LAYOUT, FLOOR_TOP, fronts)));
    }
    expect(spot.y).toBe(row);
  });

  it('ends fully inside the safe area in every pose she uses, facing either way', () => {
    const stage = helenkaStage(ROOM_LAYOUT);
    for (const pose of POSES_USED) {
      for (const facing of [1, -1] as const) {
        expect(within(silhouette(spot, pose, facing), stage)).toBe(true);
      }
    }
  });

  it('comes in from fully out of sight at the right edge, on every screen', () => {
    for (const viewport of VIEWPORTS) {
      const { world } = computeLayout({ ...viewport, devicePixelRatio: 1 });
      const view = visibleArtRect(ROOM_LAYOUT, world);
      const start = helenkaStart(ROOM_LAYOUT, view);
      for (const pose of ['stand', 'walk-a', 'walk-b'] as const) {
        expect(silhouette(start, pose, -1).x).toBeGreaterThan(view.x + view.width);
      }
      expect(start.x).toBeGreaterThan(spot.x);
      expect(start.y).toBe(spot.y);
    }
  });

  it('pats the dresser right beside the geranium', () => {
    const dresser = propRect(ROOM_LAYOUT, 'dresser');
    const geranium = propRect(ROOM_LAYOUT, 'geranium');
    const pat = patSpot(ROOM_LAYOUT);
    expect(pat.x).toBe(geranium.x + geranium.width);
    const hand = nearHand(ART, 'pat-spot');
    const at = { x: spot.x + hand.x, y: spot.y + hand.y };
    expect(at.x).toBeCloseTo(pat.x);
    // On the dresser, at the geranium's right edge, not under the plant.
    expect(at.x).toBeGreaterThan(dresser.x);
    expect(at.x).toBeLessThan(dresser.x + dresser.width);
    // Her reach ends on the top drawer, about 80 units below the top board
    // (the exported pose cannot reach higher from her row): on the dresser.
    expect(at.y).toBeGreaterThan(dresser.y);
    expect(at.y).toBeLessThan(dresser.y + 100);
    // She stands by the dresser: her anchor within reach of its left end.
    expect(Math.abs(spot.x - dresser.x)).toBeLessThan(60);
  });

  it('leaves a cat on the windowsill in view', () => {
    const sill = windowsill(ROOM_LAYOUT);
    for (const name of CAT_NAMES) {
      const up = paintedBounds(cat(name, sill.seat, 'sit').parts, CAT_MASKS[name]);
      if (!up) {
        throw new Error('no cat');
      }
      // No painted pixel of hers over a painted pixel of the cat: their
      // boxes touch at the corner since she stands at the dresser's left end.
      const sitting = cat(name, sill.seat, 'sit').parts;
      for (const pose of POSES_USED) {
        const her = helenkaParts(spot, pose, 1);
        const hers = paintedBounds(her, HELENKA_MASKS);
        if (!hers) {
          throw new Error('no Mrs Helenka');
        }
        // Only the corner where both boxes overlap can hold such a pixel.
        const left = Math.max(up.x, hers.x);
        const top = Math.max(up.y, hers.y);
        const right = Math.min(up.x + up.width, hers.x + hers.width);
        const bottom = Math.min(up.y + up.height, hers.y + hers.height);
        let covered = 0;
        for (let y = Math.floor(top); y < bottom; y += 2) {
          for (let x = Math.floor(left); x < right; x += 2) {
            if (
              paintedAt(sitting, CAT_MASKS[name], [x, y]) &&
              paintedAt(her, HELENKA_MASKS, [x, y])
            ) {
              covered += 1;
            }
          }
        }
        expect({ name, pose, covered }).toEqual({ name, pose, covered: 0 });
      }
    }
  });
});

/** The yarn ball's corner at `x`, touching the floor on the cats' first row. */
const ballAt = (x: number): Point => ({ x, y: FLOOR_TOP - 67 + 2 });

describe('taps with Mrs Helenka and the furniture in front of the cats', () => {
  const spot = helenkaSpot(ROOM_LAYOUT, ART);
  const depth = drawDepth('helenka', catDepth(ROOM_LAYOUT, spot.y, fronts));
  const helenka: ArtSpot = {
    result: { kind: 'helenka' },
    parts: helenkaParts(spot, 'stand', 1).map(({ id, toArt }) => ({ id, toArt, depth })),
    masks: HELENKA_MASKS,
  };
  const furniture = frontFurniture(ROOM_LAYOUT, STAND_IN_MASKS);
  const apron = { x: spot.x, y: spot.y - 200 };

  it('gives a tap on her painted pixels to her', () => {
    expect(paintedAt(helenka.parts, HELENKA_MASKS, [apron.x, apron.y])).toBe(true);
    expect(resolveTap(apron, [], [], [helenka, ...furniture])).toEqual({ kind: 'helenka' });
  });

  it('keeps a cat jumping to the windowsill in front of her, drawn and hit', () => {
    // Along the jump from below the window up to the sill (CatActor.jumpTo:
    // pose walk-a, an arc), facing either way, in every pose she takes
    // there: where both are painted, the tap goes to the cat, and the cat is
    // drawn over her.
    const sill = windowsill(ROOM_LAYOUT);
    const herDepth = drawDepth('helenka', catDepth(ROOM_LAYOUT, spot.y, fronts));
    // Her drawing in each pose, and where it is painted (worked out once per point).
    const poses = (['stand', 'touch-nose', 'pat-spot'] as const).map((pose) => {
      const her: ArtSpot = {
        result: { kind: 'helenka' },
        parts: helenkaParts(spot, pose, 1).map(({ id, toArt }) => ({ id, toArt, depth: herDepth })),
        masks: HELENKA_MASKS,
      };
      const bounds = paintedBounds(her.parts, HELENKA_MASKS);
      if (!bounds) {
        throw new Error('no Mrs Helenka');
      }
      const known = new Map<number, boolean>();
      const painted = (x: number, y: number): boolean => {
        const key = x * 10_000 + y;
        const seen = known.get(key);
        if (seen !== undefined) {
          return seen;
        }
        const now = paintedAt(her.parts, HELENKA_MASKS, [x, y]);
        known.set(key, now);
        return now;
      };
      return { pose, her, bounds, painted };
    });
    const left = Math.min(...poses.map(({ bounds }) => bounds.x));
    const right = Math.max(...poses.map(({ bounds }) => bounds.x + bounds.width));
    // Every third art unit both ways, on one grid for all.
    const grid = 3;
    let shared = 0;
    const misses: string[] = [];
    for (const name of CAT_NAMES) {
      for (const facing of [1, -1] as const) {
        for (let step = 0; step <= 10; step++) {
          const t = step / 10;
          const at = {
            x: sill.floor.x,
            y: sill.floor.y + (sill.seat.y - sill.floor.y) * t - 80 * 4 * t * (1 - t),
          };
          const source = POSES[name]['walk-a'];
          if (!source) {
            throw new Error('no walk-a');
          }
          const jumping: CatSpot = {
            ...cat(name, at),
            parts: drawnParts(RIGS[name], resolvePose(RIGS[name], source), {
              position: at,
              anchor: rigAnchor(name, RIGS[name]),
              facing,
            }),
          };
          expect(drawDepth(name, jumping.depth)).toBeGreaterThan(herDepth);
          const box = paintedBounds(jumping.parts, CAT_MASKS[name]);
          if (!box) {
            throw new Error('no cat');
          }
          // Only where she can be painted too.
          const from = Math.ceil(Math.max(box.x, left) / grid) * grid;
          const to = Math.min(box.x + box.width, right);
          for (let y = Math.ceil(box.y / grid) * grid; y < box.y + box.height; y += grid) {
            for (let x = from; x < to; x += grid) {
              const behind = poses.filter(({ painted }) => painted(x, y));
              if (behind.length === 0 || !paintedAt(jumping.parts, CAT_MASKS[name], [x, y])) {
                continue;
              }
              for (const { pose, her } of behind) {
                shared += 1;
                const hit = resolveTap({ x, y }, [jumping], [], [her]);
                if (hit.kind !== 'cat') {
                  misses.push(`${name} ${facing} t=${t} ${pose} (${x}, ${y}): ${hit.kind}`);
                }
              }
            }
          }
        }
      }
    }
    // The cats' jump does pass in front of her.

    expect(shared).toBeGreaterThan(200);
    expect(misses).toEqual([]);
  });

  it('gives a tap to a cat drawn in front of her', () => {
    const naval = cat('naval', { x: spot.x + 10, y: FLOOR_TOP + 20 });
    const head = { x: naval.position.x + 60, y: naval.position.y - 160 };
    expect(paintedAt(naval.parts, naval.masks, [head.x, head.y])).toBe(true);
    expect(paintedAt(helenka.parts, HELENKA_MASKS, [head.x, head.y])).toBe(true);
    expect(resolveTap(head, [naval], [], [helenka])).toEqual({ kind: 'cat', cat: 'naval' });
  });

  it('gives a tap to a prop drawn in front of her', () => {
    // The yarn ball rolled to her feet, on the cats' first row: in front of
    // her. Somewhere along her shoes and hem its middle covers her.
    const x = Array.from({ length: 81 }, (_, i) => spot.x - 120 + i * 3).find((candidate) =>
      paintedAt(helenka.parts, HELENKA_MASKS, [candidate + 34, ballAt(candidate).y + 34]),
    );
    if (x === undefined) {
      throw new Error('the ball never covers her');
    }
    const at = ballAt(x);
    const yarn = yarnSpot(at, catDepth(ROOM_LAYOUT, yarnContact(at).y, fronts), STAND_IN_MASKS);
    const ball = { x: at.x + 34, y: at.y + 34 };
    expect(resolveTap(ball, [], [yarn], [helenka])).toMatchObject({ kind: 'prop', prop: 'yarn' });
    // Without the ball the same point is hers.
    expect(resolveTap(ball, [], [], [helenka])).toEqual({ kind: 'helenka' });
  });

  it('keeps a tap on furniture in front of the cats from a cat behind it, even its margin', () => {
    // Naval at the right, in front of the basket: his margin reaches over it.
    const naval = cat('naval', { x: 1475, y: 860 });
    const basket = propRect(ROOM_LAYOUT, 'basket');
    const point = [
      { x: basket.x + 10, y: basket.y + 30 },
      { x: basket.x + 20, y: basket.y + 50 },
      { x: basket.x + 40, y: basket.y + 20 },
    ].find(
      (candidate) =>
        !paintedAt(naval.parts, naval.masks, [candidate.x, candidate.y]) &&
        catTouchTarget(naval.position, 'naval', RIGS.naval).y <= candidate.y,
    );
    if (!point) {
      throw new Error('no free basket point in his margin');
    }
    // Without the furniture his margin takes the tap; with it, nothing happens.
    expect(resolveTap(point, [naval])).toEqual({ kind: 'cat', cat: 'naval' });
    expect(resolveTap(point, [naval], [], furniture)).toEqual({ kind: 'none' });
    // Where the cat is drawn in front of the furniture, it is still the cat.
    const head = { x: naval.position.x + 90, y: naval.position.y - 150 };
    expect(paintedAt(naval.parts, naval.masks, [head.x, head.y])).toBe(true);
    expect(resolveTap(head, [naval], [], furniture)).toEqual({ kind: 'cat', cat: 'naval' });
  });
});
