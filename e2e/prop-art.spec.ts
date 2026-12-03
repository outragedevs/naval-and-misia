/**
 * The tap rules' prop hits checked against the real prop drawings: the
 * browser rasterises each SVG exactly as the game's loader does (an image
 * drawn on a canvas) and hands its alpha back; the rules themselves run here
 * in Node (src/game/props.ts, src/game/play.ts). Unit tests use stand-in
 * masks because Node cannot rasterise SVG.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { RoomLayout } from '../src/game/art';
import { SEARCH } from '../src/game/glasses';
import { helenkaAnchor, helenkaSpot, type HelenkaArt, type HelenkaPose } from '../src/game/helenka';
import type { Rect } from '../src/game/layout';
import { alphaMask, type AlphaMask, type PartMasks } from '../src/game/mask';
import { propArtDepth, resolveTap, spotArtDepth, type Point } from '../src/game/play';
import { PATCH_PAINTED_ALPHA } from '../src/game/patch';
import { resolvePose } from '../src/game/rig';
import { drawnParts, paintedAt } from '../src/game/shape';
import {
  boxOpeningAt,
  boxPivot,
  boxSpot,
  cupContact,
  cupFall,
  cupSpot,
  floorDepth,
  asideRect,
  frontFurniture,
  frontProps,
  placedPart,
  propRect,
  sillSpot,
  HIT_DRAWINGS,
  yarnSpot,
  yarnStart,
  type DresserStaging,
  type PropSpot,
} from '../src/game/props';

/**
 * The room layout, read as data (Playwright's loader cannot import the JSON
 * through src/game/art.ts, which checks it for the game).
 */
function isRoomLayout(value: unknown): value is RoomLayout {
  return typeof value === 'object' && value !== null && 'props' in value && 'cat_z' in value;
}

const parsed: unknown = JSON.parse(
  readFileSync(new URL('../art/room/layout.json', import.meta.url), 'utf8'),
);
if (!isRoomLayout(parsed)) {
  throw new Error('art/room/layout.json is not a room layout');
}
const ROOM_LAYOUT: RoomLayout = parsed;

/** Mrs Helenka's exported rig and poses, read as data like the layout. */
const HELENKA_DIR = new URL('../art/helenka/export/helenka/', import.meta.url);
function isHelenkaArt(value: unknown): value is HelenkaArt {
  if (typeof value !== 'object' || value === null || !('rig' in value) || !('poses' in value)) {
    return false;
  }
  const { rig, poses } = value;
  return (
    typeof rig === 'object' &&
    rig !== null &&
    'parts' in rig &&
    Array.isArray(rig.parts) &&
    'ground' in rig &&
    typeof rig.ground === 'number' &&
    typeof poses === 'object' &&
    poses !== null
  );
}
const helenkaJson: unknown = {
  rig: JSON.parse(readFileSync(new URL('rig.json', HELENKA_DIR), 'utf8')),
  poses: JSON.parse(readFileSync(new URL('poses.json', HELENKA_DIR), 'utf8')),
};
if (!isHelenkaArt(helenkaJson)) {
  throw new Error('art/helenka/export/helenka is not a rig with poses');
}
const HELENKA: HelenkaArt = helenkaJson;

/** Art points on a 2-unit grid inside a box, split by whether the prop's art is hit there. */
function split(spot: PropSpot, box: Rect): { painted: Point[]; clear: Point[] } {
  const painted: Point[] = [];
  const clear: Point[] = [];
  for (let y = box.y + 1; y < box.y + box.height; y += 2) {
    for (let x = box.x + 1; x < box.x + box.width; x += 2) {
      (propArtDepth(spot, { x, y }) === undefined ? clear : painted).push({ x, y });
    }
  }
  return { painted, clear };
}

/** Texture pixels per art unit, as the game rasterises the room on a tablet. */
const SCALE = 1;

/** Whether `point` is on the paint of a drawing whose top left corner is at `corner`. */
function hitAt(masks: PartMasks, name: string, corner: Point, point: Point): boolean {
  const parts = [placedPart(name, 0, masks, corner, { x: 0, y: 0 })];
  return paintedAt(parts, masks, [point.x, point.y]);
}

test.describe('prop drawings are hit on their painted pixels only', () => {
  let masks: PartMasks = {};
  /** Scene 5's patch and scene 6's bowl, read with the thresholds the game reads them with. */
  let served: PartMasks = {};
  /** Mrs Helenka's exported part textures (PNG), rasterised the same way. */
  let helenkaMasks: PartMasks = {};

  test.beforeAll(async ({ browser }, testInfo) => {
    // Rasterising runs once; the renderer project does not matter.
    test.skip(testInfo.project.name !== 'chromium-webgl', 'checked once, in one project');
    const page = await browser.newPage();
    const rasterise = async (
      name: string,
      source: { readonly type: string; readonly base64: string } = {
        type: 'image/svg+xml',
        base64: readFileSync(new URL(`../art/room/props/${name}.svg`, import.meta.url)).toString(
          'base64',
        ),
      },
      factor = SCALE,
      threshold?: number,
    ): Promise<[string, AlphaMask]> => {
      const { width, height, alpha } = await page.evaluate(
        async ({ text, type, scale }) => {
          const image = new Image();
          image.src = `data:${type};base64,${text}`;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(image.naturalWidth * scale);
          canvas.height = Math.round(image.naturalHeight * scale);
          const context = canvas.getContext('2d');
          if (!context) {
            throw new Error('no 2d canvas');
          }
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
          const values: number[] = [];
          for (let index = 3; index < data.length; index += 4) {
            values.push(data[index] ?? 0);
          }
          return { width: canvas.width, height: canvas.height, alpha: values };
        },
        { text: source.base64, type: source.type, scale: factor },
      );
      return [name, alphaMask(width, height, alpha, 1, threshold)];
    };
    masks = Object.fromEntries(await Promise.all(HIT_DRAWINGS.map((name) => rasterise(name))));
    served = Object.fromEntries([
      await rasterise('bowl'),
      await rasterise('sun-patch', undefined, SCALE, PATCH_PAINTED_ALPHA),
    ]);
    const partsDir = new URL('parts/', HELENKA_DIR);
    helenkaMasks = Object.fromEntries(
      await Promise.all(
        readdirSync(partsDir)
          .filter((file) => file.endsWith('.png'))
          .map((file) =>
            rasterise(
              file.slice(0, -'.png'.length),
              {
                type: 'image/png',
                base64: readFileSync(new URL(file, partsDir)).toString('base64'),
              },
              1,
            ),
          ),
      ),
    );
    await page.close();
  });

  const fall = cupFall(ROOM_LAYOUT);
  const fronts = frontProps(ROOM_LAYOUT);
  const spots = (): PropSpot[] => [
    yarnSpot(yarnStart(ROOM_LAYOUT), 58.5, masks),
    cupSpot(fall.from, 'shelf', 16, masks),
    cupSpot(fall.from, 'falling', 52.6, masks, -0.7),
    cupSpot(fall.rest, 'floor', floorDepth(ROOM_LAYOUT, cupContact(fall.rest).y, fronts), masks),
    boxSpot(ROOM_LAYOUT, masks),
    sillSpot(ROOM_LAYOUT, masks),
  ];

  test('matches the sloped opening and painted front lip when the box rocks', () => {
    const box = propRect(ROOM_LAYOUT, 'box');
    const pivot = boxPivot(ROOM_LAYOUT);
    const probes = [
      { x: 50, y: 37, opening: true },
      { x: 50, y: 31, opening: false },
      { x: 175, y: 41, opening: true },
      { x: 175, y: 36, opening: false },
      { x: 17, y: 130, opening: true },
      { x: 13, y: 130, opening: false },
      { x: 182, y: 70, opening: true },
      { x: 185, y: 70, opening: false },
      { x: 100, y: 165, opening: true },
      { x: 100, y: 171, opening: false },
    ];
    for (const [angle, shift] of [
      [0, 0],
      [0.06, 2],
      [-0.06, -2],
    ] as const) {
      for (const { x, y, opening } of probes) {
        const dx = box.x + x - pivot.x;
        const dy = box.y + y - pivot.y;
        const point = {
          x: pivot.x + shift + dx * Math.cos(angle) - dy * Math.sin(angle),
          y: pivot.y + dx * Math.sin(angle) + dy * Math.cos(angle),
        };
        expect(
          boxOpeningAt(ROOM_LAYOUT, masks, point, angle, shift),
          `box pixel (${x}, ${y})`,
        ).toBe(opening);
      }
    }
  });

  test('hits each prop where it is painted, and not on transparent points inside its box', () => {
    for (const spot of spots()) {
      // Every drawing has transparent parts inside its box (the cut corners of
      // the box, the sill's rounded ends, the ball's surroundings, the tilted
      // cup's corners): measured 26 to 2558 grid points. None is a hit.
      const { painted, clear } = split(spot, spot.bounds);
      expect(painted.length, spot.id).toBeGreaterThan(50);
      expect(clear.length, spot.id).toBeGreaterThan(10);
      for (const point of clear) {
        expect(propArtDepth(spot, point)).toBeUndefined();
      }
    }
  });

  test('hits the sun patch and the bowl on their paint, not on their bare corners', () => {
    // The patch at its first place: its middle and its faint edge are painted, the
    // corner over a cat's margin (review case: a tap at 584, 764) is not.
    const patch = { x: 780 - 393 / 2, y: 800 - 74 / 2 };
    expect(hitAt(served, 'sun-patch', patch, { x: 780, y: 800 })).toBe(true);
    expect(hitAt(served, 'sun-patch', patch, { x: patch.x + 360, y: patch.y + 15 })).toBe(true);
    expect(hitAt(served, 'sun-patch', patch, { x: 584, y: 764 })).toBe(false);
    const bowl = { x: 897, y: 708 };
    expect(hitAt(served, 'bowl', bowl, { x: bowl.x + 63, y: bowl.y + 40 })).toBe(true);
    expect(hitAt(served, 'bowl', bowl, { x: bowl.x + 1, y: bowl.y + 61 })).toBe(false);
  });

  test('hits the glasses only on the painted temple arm under the dresser', () => {
    // Until the glasses play, the room shows only their temple arm
    // (glasses-peek), where layout.json puts it; the whole glasses are not
    // drawn. Once Naval has pushed the basket aside, the whole glasses take
    // its place; once picked up, neither is there (scene 2).
    const ids = (staging?: DresserStaging) =>
      frontFurniture(ROOM_LAYOUT, masks, {}, staging).flatMap(({ parts }) =>
        parts.map((part) => part.id),
      );
    expect(ids()).toContain('glasses-peek');
    expect(ids()).not.toContain('glasses');
    const aside = asideRect(ROOM_LAYOUT, 'basket');
    const whole = propRect(ROOM_LAYOUT, 'glasses');
    const out: DresserStaging = {
      basket: aside,
      glasses: 'out',
      glassesAt: { x: whole.x, y: whole.y },
    };
    expect(ids(out)).toContain('glasses');
    expect(ids(out)).not.toContain('glasses-peek');
    expect(ids({ ...out, glasses: 'gone' })).not.toContain('glasses');
    expect(HIT_DRAWINGS).toContain('glasses');
    const rect = propRect(ROOM_LAYOUT, 'glasses-peek');
    expect(rect).toEqual({ x: 1284, y: 640, width: 110, height: 50 });
    const peek = frontFurniture(ROOM_LAYOUT, masks).find(({ parts }) =>
      parts.some((part) => part.id === 'glasses-peek'),
    );
    if (!peek) {
      throw new Error('no temple arm among the front furniture');
    }
    let painted = 0;
    let clear = 0;
    for (let y = rect.y + 1; y < rect.y + rect.height; y += 2) {
      for (let x = rect.x + 1; x < rect.x + rect.width; x += 2) {
        if (spotArtDepth(peek, { x, y }) === undefined) {
          clear += 1;
        } else {
          painted += 1;
        }
      }
    }
    // The thin arm leaves most of its box transparent.
    expect(painted).toBeGreaterThan(50);
    expect(clear).toBeGreaterThan(painted);
    // On the arm's middle: hit; above its far end: clear.
    expect(spotArtDepth(peek, { x: rect.x + 55, y: rect.y + 19 })).toBeDefined();
    expect(spotArtDepth(peek, { x: rect.x + 10, y: rect.y + 5 })).toBeUndefined();
  });

  test('leaves the bare part of the temple arm in full view of Mrs Helenka', () => {
    // The arm's painted pixels the basket (drawn in front of it) leaves bare.
    const furniture = frontFurniture(ROOM_LAYOUT, masks);
    const drawing = (id: string) => {
      const spot = furniture.find(({ parts }) => parts.some((part) => part.id === id));
      if (!spot) {
        throw new Error(`no ${id} among the front furniture`);
      }
      return spot;
    };
    const peek = drawing('glasses-peek');
    const basket = drawing('basket');
    const rect = propRect(ROOM_LAYOUT, 'glasses-peek');
    const bare: Point[] = [];
    for (let y = rect.y; y < rect.y + rect.height; y += 1) {
      for (let x = rect.x; x < rect.x + rect.width; x += 1) {
        const point = { x: x + 0.5, y: y + 0.5 };
        if (spotArtDepth(peek, point) !== undefined && spotArtDepth(basket, point) === undefined) {
          bare.push(point);
        }
      }
    }
    expect(bare.length).toBeGreaterThan(300);
    // Where she stands (drawn in front of the furniture), in every pose she
    // takes there while she searches, each facing its way (scene 2's SEARCH;
    // she bends down facing the room): no opaque pixel of hers on it.
    const spot = helenkaSpot(ROOM_LAYOUT, HELENKA);
    const poses: { pose: HelenkaPose; facing: 1 | -1 }[] = [
      { pose: 'stand', facing: 1 },
      ...SEARCH.map((step) => ({ pose: step.pose, facing: step.facing ?? 1 })),
    ];
    for (const { pose, facing } of poses) {
      const source = HELENKA.poses[pose];
      if (!source) {
        throw new Error(`no pose ${pose}`);
      }
      const parts = drawnParts(HELENKA.rig, resolvePose(HELENKA.rig, source), {
        position: spot,
        anchor: helenkaAnchor(HELENKA.rig),
        facing,
      });
      const covered = bare.filter(({ x, y }) => paintedAt(parts, helenkaMasks, [x, y]));
      expect({ pose, facing, covered: covered.length }).toEqual({ pose, facing, covered: 0 });
    }
  });

  test('gives the box beside the fallen cup its own art (review case)', () => {
    const room = spots().filter((spot) => !(spot.id === 'cup' && spot.bounds.y < fall.rest.y));
    const cup = room.find((spot) => spot.id === 'cup');
    if (!cup) {
      throw new Error('no fallen cup');
    }
    // (420, 600) lies inside the fallen cup's box, on its transparent part,
    // and on the box drawn behind it.
    expect(propArtDepth(cup, { x: 420, y: 600 })).toBeUndefined();
    expect(resolveTap({ x: 420, y: 600 }, [], room)).toMatchObject({ kind: 'prop', prop: 'box' });
    // On the cup's painted body: the cup, drawn in front of the box.
    const body = split(cup, cup.bounds).painted;
    expect(body.length).toBeGreaterThan(50);
    for (const point of body) {
      expect(resolveTap(point, [], room)).toMatchObject({ kind: 'prop', prop: 'cup' });
    }
    // In its margin where no art is: the cup.
    expect(resolveTap({ x: 400, y: 715 }, [], room)).toMatchObject({ kind: 'prop', prop: 'cup' });
  });
});
