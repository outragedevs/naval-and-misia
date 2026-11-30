/**
 * The tap rules' prop hits checked against the real prop drawings: the
 * browser rasterises each SVG exactly as the game's loader does (an image
 * drawn on a canvas) and hands its alpha back; the rules themselves run here
 * in Node (src/game/props.ts, src/game/play.ts). Unit tests use stand-in
 * masks because Node cannot rasterise SVG.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { RoomLayout } from '../src/game/art';
import type { Rect } from '../src/game/layout';
import { alphaMask, type AlphaMask, type PartMasks } from '../src/game/mask';
import { propArtDepth, resolveTap, type Point } from '../src/game/play';
import {
  boxSpot,
  cupContact,
  cupFall,
  cupSpot,
  floorDepth,
  frontProps,
  sillSpot,
  TAPPABLE_DRAWINGS,
  yarnSpot,
  yarnStart,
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

test.describe('prop drawings are hit on their painted pixels only', () => {
  let masks: PartMasks = {};

  test.beforeAll(async ({ browser }, testInfo) => {
    // Rasterising runs once; the renderer project does not matter.
    test.skip(testInfo.project.name !== 'chromium-webgl', 'checked once, in one project');
    const page = await browser.newPage();
    const rasterise = async (name: string): Promise<[string, AlphaMask]> => {
      const svg = readFileSync(new URL(`../art/room/props/${name}.svg`, import.meta.url), 'utf8');
      const { width, height, alpha } = await page.evaluate(
        async ({ text, scale }) => {
          const image = new Image();
          image.src = `data:image/svg+xml;base64,${btoa(text)}`;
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
        { text: svg, scale: SCALE },
      );
      return [name, alphaMask(width, height, alpha)];
    };
    masks = Object.fromEntries(await Promise.all(TAPPABLE_DRAWINGS.map(rasterise)));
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
