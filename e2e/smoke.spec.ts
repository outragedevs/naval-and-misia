import { expect, test, type Locator, type Page } from '@playwright/test';
import type { RendererMetadata } from '../playwright.config';
import { computeLayout, SAFE_HEIGHT, SAFE_WIDTH } from '../src/game/layout';
import { colorDistance, rgb, samplePixels, type Rgb } from './pixels';

const viewports = [
  { name: 'phone portrait', width: 375, height: 667 },
  { name: 'phone landscape', width: 812, height: 375 },
  { name: 'tablet 16:10', width: 1280, height: 800 },
];

/** Canvas clear colour (`BACKGROUND_COLOR` in src/game/config.ts). */
const CLEAR = rgb(0x1b1c1e);

/**
 * The room art canvas (art/room/layout.json `canvas`) is 2000×1000 and the safe
 * area is centred in it, so the safe area's top-left corner is at (360, 100) in
 * art coordinates (src/game/room.ts).
 */
const ART_CANVAS = { width: 2000, height: 1000 };
const ART_SAFE = {
  x: (ART_CANVAS.width - SAFE_WIDTH) / 2,
  y: (ART_CANVAS.height - SAFE_HEIGHT) / 2,
};

/** Art coordinates of things to probe, read off the sunny composition. */
const Probe = {
  wall: { x: 420, y: 430 },
  windowSky: { x: 960, y: 190 },
  floor: { x: 1360, y: 880 },
  navalTorso: { x: 710, y: 700 },
  misiaTorso: { x: 1040, y: 660 },
  /**
   * The left part of Naval's dark tail tip at rest. `happy` turns the tail by
   * 24 degrees and moves the tip out of this box (measured: rest x 618–637,
   * happy x 636–659); an idle tail flick turns it by only 11 degrees, and a
   * blink does not move it at all.
   */
  navalTailTipAtRest: { x: 616, y: 596, width: 11, height: 16 },
  /** Naval's eyes in the stand pose. */
  navalEyes: { x: 755, y: 570, width: 100, height: 40 },
  /** Where Misia stands at the start. */
  misiaStart: { x: 990, y: 600, width: 110, height: 110 },
  /** A free spot on the floor at the right, and the box Misia fills there. */
  floorTap: { x: 1500, y: 860 },
  misiaThere: { x: 1430, y: 720, width: 140, height: 130 },
} as const;

/** Expected colours from the art (fur palettes, wallpaper, glass, floor). */
const Color = {
  wall: rgb(0xf1dfbd),
  navalFur: rgb(0x998678),
  misiaFur: rgb(0x43484e),
  floor: rgb(0xe6c49f),
};

/** Tolerance for colours that pass through the light overlay and scaling. */
const NEAR = 28;

interface View {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The art rectangle shown on screen, as src/game/room.ts visibleArtRect(). */
function artView(viewport: { width: number; height: number }): View {
  const { world } = computeLayout({ ...viewport, devicePixelRatio: 1 });
  return {
    x: ART_SAFE.x + (SAFE_WIDTH - world.width) / 2,
    y: ART_SAFE.y + (SAFE_HEIGHT - world.height) / 2,
    width: world.width,
    height: world.height,
  };
}

/** Renderer the current Playwright project expects (see playwright.config.ts). */
function expectedRenderer(metadata: Record<string, unknown>): RendererMetadata['renderer'] {
  const { renderer } = metadata;
  if (renderer !== 'webgl' && renderer !== 'canvas') {
    throw new Error(`project metadata lacks a renderer: ${JSON.stringify(metadata)}`);
  }
  return renderer;
}

/** Collects console and page errors. */
function watchErrors(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      problems.push(`console error: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => {
    problems.push(`page error: ${error.message}`);
  });
  return problems;
}

/**
 * Bound for waiting on a first render or a scene start: not a speed
 * assertion, and under machine load far slower than the default 5 s.
 */
const FIRST_RENDER = { timeout: 30_000 };

/** Opens the game and waits until the canvas fills the viewport. */
async function openGame(page: Page, viewport: { width: number; height: number }): Promise<Locator> {
  await page.setViewportSize(viewport);
  await page.goto('./');
  const canvas = page.locator('#game canvas');
  await expect(canvas).toHaveCount(1, FIRST_RENDER);
  await expect
    .poll(async () => {
      const box = await canvas.boundingBox();
      return box ? Math.min(box.width, box.height) : 0;
    }, FIRST_RENDER)
    .toBeGreaterThan(0);
  return canvas;
}

/** Colours at art points. */
async function colorsAt(
  page: Page,
  canvas: Locator,
  view: View,
  points: readonly { x: number; y: number }[],
): Promise<Rgb[]> {
  return samplePixels(
    page,
    canvas,
    points.map(({ x, y }) => ({ x: (x - view.x) / view.width, y: (y - view.y) / view.height })),
  );
}

/** Counts grid samples inside an art rectangle whose colour passes `test`. */
async function countInArea(
  page: Page,
  canvas: Locator,
  view: View,
  area: View,
  matches: (color: Rgb) => boolean,
): Promise<number> {
  const [count = 0] = await countInAreas(page, canvas, view, [{ area, matches }]);
  return count;
}

function gridPoints(area: View): { x: number; y: number }[] {
  const points: { x: number; y: number }[] = [];
  for (let y = area.y; y <= area.y + area.height; y += 2) {
    for (let x = area.x; x <= area.x + area.width; x += 2) {
      points.push({ x, y });
    }
  }
  return points;
}

/** Like countInArea for several areas, all read from one screenshot. */
async function countInAreas(
  page: Page,
  canvas: Locator,
  view: View,
  probes: readonly { area: View; matches: (color: Rgb) => boolean }[],
): Promise<number[]> {
  const grids = probes.map(({ area }) => gridPoints(area));
  const colors = await colorsAt(page, canvas, view, grids.flat());
  let offset = 0;
  return probes.map(({ matches }, index) => {
    const size = grids[index]?.length ?? 0;
    const slice = colors.slice(offset, offset + size);
    offset += size;
    return slice.filter(matches).length;
  });
}

/** Clicks an art point on the canvas. */
async function tapArt(page: Page, canvas: Locator, view: View, point: { x: number; y: number }) {
  const box = await canvas.boundingBox();
  if (!box) {
    throw new Error('canvas has no box');
  }
  await page.mouse.click(
    box.x + ((point.x - view.x) / view.width) * box.width,
    box.y + ((point.y - view.y) / view.height) * box.height,
  );
}

/** A colour as text for assertion messages. */
const describe = (color: Rgb): string => JSON.stringify(color);

/** Waits for the cats, then checks the wall, sky, floor, both cats and the edge fill. */
async function expectRoomDrawn(page: Page, canvas: Locator, view: View): Promise<void> {
  // The art loads asynchronously; wait until the cats are drawn.
  await expect
    .poll(async () => {
      const [naval] = await colorsAt(page, canvas, view, [Probe.navalTorso]);
      return naval ? colorDistance(naval, Color.navalFur) : 255;
    }, FIRST_RENDER)
    .toBeLessThan(NEAR);

  const [wall, sky, floor, naval, misia, corner] = await colorsAt(page, canvas, view, [
    Probe.wall,
    Probe.windowSky,
    Probe.floor,
    Probe.navalTorso,
    Probe.misiaTorso,
    // The very corner of the world, filled by the edge fill or the art.
    { x: view.x + 1, y: view.y + 1 },
  ]);
  if (!wall || !sky || !floor || !naval || !misia || !corner) {
    throw new Error('pixel sampling returned too few values');
  }

  expect(colorDistance(wall, Color.wall), `wall ${describe(wall)}`).toBeLessThan(NEAR);
  // The glass shows a pale sky: bluer than it is red.
  expect(sky.b, `sky ${describe(sky)}`).toBeGreaterThan(sky.r);
  expect(colorDistance(floor, Color.floor), `floor ${describe(floor)}`).toBeLessThan(NEAR);
  expect(colorDistance(naval, Color.navalFur), `naval ${describe(naval)}`).toBeLessThan(NEAR);
  expect(colorDistance(misia, Color.misiaFur), `misia ${describe(misia)}`).toBeLessThan(NEAR);
  // Nothing of the world is left unpainted.
  expect(colorDistance(corner, CLEAR), `corner ${describe(corner)}`).toBeGreaterThan(60);
}

/**
 * The part of a Phaser game the tests drive. The game is not exposed by the
 * production code; `captureGame` picks it up from the page instead.
 */
interface CapturedGame {
  readonly scene: {
    getScene(key: string): { readonly scene: { restart(): void; isActive(): boolean } } | null;
  };
  readonly textures: {
    exists(key: string): boolean;
    get(key: string): { getSourceImage(): { width: number; height: number } };
  };
}

declare global {
  interface Window {
    capturedGame?: CapturedGame;
  }
}

/**
 * Before any page script runs, installs a temporary setter on
 * `Object.prototype` that records the object on which Phaser's Game
 * constructor first assigns `pendingDestroy` (only Game and the unused Arcade
 * physics world have that property), turns the property into a plain own
 * property and removes the setter again. Test-side only: the production
 * bundle does not expose the game.
 */
async function captureGame(page: Page): Promise<void> {
  await page.addInitScript(() => {
    // The only way to reach the game without a hook in production code.
    // oxlint-disable-next-line no-extend-native
    Object.defineProperty(Object.prototype, 'pendingDestroy', {
      configurable: true,
      set(this: object, value: unknown) {
        Object.defineProperty(this, 'pendingDestroy', {
          configurable: true,
          enumerable: true,
          writable: true,
          value,
        });
        // Inlined: the init script runs in the page and cannot see outer helpers.
        if ('isBooted' in this && 'scene' in this && 'textures' in this) {
          // Stored untyped; `Window.capturedGame` declares the Game members used.
          Reflect.set(window, 'capturedGame', this);
          Reflect.deleteProperty(Object.prototype, 'pendingDestroy');
        }
      },
    });
  });
}

/** Makes WebGL report `limit` as its MAX_TEXTURE_SIZE, as a weak GPU would. */
async function limitWebglTextures(page: Page, limit: number): Promise<void> {
  await page.addInitScript((max: number) => {
    for (const context of [WebGLRenderingContext, WebGL2RenderingContext]) {
      const original: unknown = Object.getOwnPropertyDescriptor(
        context.prototype,
        'getParameter',
      )?.value;
      if (typeof original !== 'function') {
        continue;
      }
      Object.defineProperty(context.prototype, 'getParameter', {
        configurable: true,
        writable: true,
        value(this: WebGLRenderingContext, name: number): unknown {
          if (name === this.MAX_TEXTURE_SIZE) {
            return max;
          }
          const value: unknown = Reflect.apply(original, this, [name]);
          return value;
        },
      });
    }
  }, limit);
}

/** Restarts the room scene and waits until it runs again. */
async function restartRoom(page: Page): Promise<void> {
  await page.evaluate(() => {
    const room = window.capturedGame?.scene.getScene('Room');
    if (!room) {
      throw new Error('no Room scene');
    }
    room.scene.restart();
  });
  await expect
    .poll(
      () =>
        page.evaluate(() => window.capturedGame?.scene.getScene('Room')?.scene.isActive() ?? false),
      FIRST_RENDER,
    )
    .toBe(true);
}

/** Naval's green eyes (#bfd285), open. */
const isNavalEyeGreen = (c: Rgb): boolean => c.g > c.r + 8 && c.g > c.b + 45 && c.g > 150;
/** Near-black: Misia's fur, or the dark tip of Naval's tail. */
const isDark = (c: Rgb): boolean => Math.max(c.r, c.g, c.b) < 100;

for (const viewport of viewports) {
  test(`shows the room with both cats (${viewport.name})`, async ({ page }, testInfo) => {
    const renderer = expectedRenderer(testInfo.project.metadata);
    const problems = watchErrors(page);
    const canvas = await openGame(page, viewport);

    const box = await canvas.boundingBox();
    // FIT mode fills the container because the canvas matches its aspect ratio.
    expect(box?.width).toBeCloseTo(viewport.width, -1);
    expect(box?.height).toBeCloseTo(viewport.height, -1);

    const backing = await canvas.evaluate((element: HTMLCanvasElement) => ({
      width: element.width,
      height: element.height,
      // A canvas that already holds a WebGL context returns null for '2d'.
      canvas2d: element.getContext('2d') !== null,
    }));
    expect(backing.width).toBeGreaterThan(0);
    expect(backing.height).toBeGreaterThan(0);
    expect(backing.canvas2d ? 'canvas' : 'webgl').toBe(renderer);

    await expectRoomDrawn(page, canvas, artView(viewport));

    expect(problems).toEqual([]);
  });
}

test('draws the room again after the scene restarts', async ({ page }) => {
  const viewport = viewports[0] ?? { width: 375, height: 667 };
  const problems = watchErrors(page);
  await captureGame(page);
  const canvas = await openGame(page, viewport);
  const view = artView(viewport);
  await expectRoomDrawn(page, canvas, view);

  // Twice: the second entry meets whatever the first re-entry left behind.
  await restartRoom(page);
  await expectRoomDrawn(page, canvas, view);
  await restartRoom(page);
  await expectRoomDrawn(page, canvas, view);

  expect(problems).toEqual([]);
});

test('fits the room into a 2048 px texture limit', async ({ page }, testInfo) => {
  test.skip(expectedRenderer(testInfo.project.metadata) !== 'webgl', 'WebGL only');
  const limit = 2048;
  const viewport = viewports[2] ?? { width: 1280, height: 800 };
  const problems = watchErrors(page);
  await captureGame(page);
  await limitWebglTextures(page, limit);
  const canvas = await openGame(page, viewport);
  await expectRoomDrawn(page, canvas, artView(viewport));

  const sizes = await page.evaluate(() => {
    const textures = window.capturedGame?.textures;
    return ['room:bg', 'room:light', 'room:props', 'cat:naval:atlas', 'cat:misia:atlas'].map(
      (key) => {
        if (!textures?.exists(key)) {
          return { key, width: 0, height: 0 };
        }
        const { width, height } = textures.get(key).getSourceImage();
        return { key, width, height };
      },
    );
  });
  for (const { key, width, height } of sizes) {
    expect(width, `${key} width`).toBeGreaterThan(0);
    expect(Math.max(width, height), `${key} size`).toBeLessThanOrEqual(limit);
  }
  // The background really was lowered (it is 3200 px tall at full scale).
  expect(sizes[0]?.height).toBeLessThan(3200);

  expect(problems).toEqual([]);
});

for (const viewport of [viewports[0], viewports[2]]) {
  if (!viewport) {
    continue;
  }
  test(`reacts to taps on a cat and on the floor (${viewport.name})`, async ({ page }) => {
    const problems = watchErrors(page);
    const canvas = await openGame(page, viewport);
    const view = artView(viewport);
    const dark = (area: View) => countInArea(page, canvas, view, area, isDark);

    /** Green-eye and tail-tip counts, from one screenshot so both describe one frame. */
    const naval = () =>
      countInAreas(page, canvas, view, [
        { area: Probe.navalEyes, matches: isNavalEyeGreen },
        { area: Probe.navalTailTipAtRest, matches: isDark },
      ]);
    /** Open green eyes and the tail tip at rest: Naval is resting. */
    const resting = async () => {
      const [green = 0, tail = 0] = await naval();
      return green > 2 && tail > 3;
    };
    /**
     * Only `happy` closes the eyes and swings the tail at once: a blink closes
     * the eyes but leaves the tail at rest, an idle tail flick keeps the eyes
     * open, and the two idle motions never overlap.
     */
    const happy = async () => {
      const [green = 1, tail = 1] = await naval();
      return green === 0 && tail === 0;
    };

    await expect.poll(resting, { timeout: 10_000 }).toBe(true);

    // Tap Naval: the happy pose. Polled, not sampled after a fixed wait, so a
    // slow machine cannot miss it. The pose takes 260 ms to swing in
    // (`Timing.poseChange` in src/scenes/CatActor.ts) and is held for about
    // 1.4 s, so the first sample waits for the swing: when one sample costs
    // over 2 s (software GL on CI), a capture made during the swing leaves no
    // second chance inside the held pose. The poll's budget only has to cover
    // one slow sample (CI took 2993 ms of the former 3 s for its first); it
    // cannot pass late, as nothing but a tap shows the happy pose.
    await tapArt(page, canvas, view, Probe.navalTorso);
    await page.waitForTimeout(300);
    await expect.poll(happy, { timeout: 6_000, intervals: [50] }).toBe(true);

    // Tap the floor at the right: Misia, the nearer cat, walks there.
    expect(await dark(Probe.misiaThere)).toBe(0);
    expect(await dark(Probe.misiaStart)).toBeGreaterThan(10);
    await tapArt(page, canvas, view, Probe.floorTap);
    // Both boxes from one screenshot: one frame shows her there and nothing
    // left at the start. As two polls, the second had its own 2 s budget,
    // which a single sample on a slow software-GL runner already used up
    // (CI: 2.2–3.1 s per sample) although she had long arrived. The budget
    // is the two former ones together: the walk (about 2 s) plus a sample
    // made during it and one after it.
    const misiaMoved = async () => {
      const [there = 0, start = 1] = await countInAreas(page, canvas, view, [
        { area: Probe.misiaThere, matches: isDark },
        { area: Probe.misiaStart, matches: isDark },
      ]);
      return there > 10 && start === 0;
    };
    await expect.poll(misiaMoved, { timeout: 10_000 }).toBe(true);

    // Naval's happy moment has ended: open eyes and the tail back at rest.
    await expect.poll(resting, { timeout: 10_000 }).toBe(true);

    expect(problems).toEqual([]);
  });
}
