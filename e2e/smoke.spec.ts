import { expect, test, type Locator, type Page } from '@playwright/test';
import type { RendererMetadata } from '../playwright.config';
import { computeLayout, SAFE_HEIGHT, SAFE_WIDTH } from '../src/game/layout';
import { TEST_HOOK_PARAM } from '../src/test-hook';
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
  /**
   * A free spot on the floor at the right, on Misia's side of the room. Naval
   * walks as far towards it as his walk area allows (anchor x 1475, see
   * walkArea() in src/game/play.ts), facing right; this box then holds his
   * back and flank.
   */
  floorRight: { x: 1500, y: 860 },
  navalThere: { x: 1380, y: 745, width: 110, height: 60 },
  /** Naval's back and flank where he stands at the start. */
  navalStart: { x: 640, y: 655, width: 120, height: 70 },
  /** Floor below and right of Misia's start, visible on a phone. */
  floorBelowMisia: { x: 1250, y: 850 },
  /**
   * A painted pixel of Naval's paw at the start (facing right). Mirrored to
   * face left, he no longer covers it: it is bare floor then.
   */
  navalPaw: { x: 764, y: 736 },
  /**
   * Where Naval's eyes can be while he stands at his start or walks a little
   * to the left: below the window, left of Misia; nothing else there is green.
   */
  navalEyesAround: { x: 450, y: 540, width: 430, height: 160 },
  /**
   * Floor just in front of (below) Misia's paws at her start. Only a cat
   * passing in front of her stands here; walking straight to the right from
   * his start, Naval's paws stay above it.
   */
  belowMisiaPaws: { x: 990, y: 772, width: 120, height: 40 },
  /** A floor tap right of Misia, nearly on her row (review case). */
  rightOfMisia: { x: 1475, y: 750 },
  /** Floor at the left where Misia is sent while Naval walks (review case). */
  misiaGoal: { x: 600, y: 850 },
  /** Misia's lower torso at the start, below the padded target's leg line. */
  misiaLowerTorso: { x: 986, y: 675 },
  /** A free spot on the floor at the left, and the box Misia fills there. */
  floorLeft: { x: 600, y: 860 },
  misiaThere: { x: 530, y: 720, width: 140, height: 130 },
  /**
   * The yarn ball where it lies at the start (art/room/layout.json `yarn`;
   * ball centre 526, 716), a tap on its top, and the ball after that tap
   * rolled it straight towards the viewer to the walk area's bottom row
   * (yarnRoll in src/game/props.ts: centre 526, 840).
   */
  yarnAtStart: { x: 506, y: 698, width: 40, height: 36 },
  yarnTop: { x: 526, y: 690 },
  yarnRolledDown: { x: 506, y: 822, width: 40, height: 36 },
  /** A tap on the ball's left side, the ball rolled in front of Naval, and a tap on it there. */
  yarnLeftSide: { x: 506, y: 712 },
  yarnBeforeNaval: { x: 712, y: 724, width: 26, height: 26 },
  yarnOverNaval: { x: 705, y: 728 },
  /**
   * The cup's body on the shelf, and where the fallen cup's body lies after
   * it fell and rolled away to the left (cupFall in src/game/props.ts: the
   * drawing's corner at 418, 597), in front of the cardboard box.
   */
  cupOnShelf: { x: 545, y: 285, width: 50, height: 35 },
  cupOnFloor: { x: 436, y: 622, width: 44, height: 50 },
  /** The windowsill, and the window above it where a cat sits on the sill. */
  sill: { x: 995, y: 485 },
  /**
   * Mrs Helenka's dress where she stands at the dresser's left end
   * (helenkaSpot in src/game/helenka.ts: anchor 1195, 724), below the
   * green curtain (which ends at about 470) and above and right of Misia at
   * her start, whose grey fur comes close to the dress colour; nothing else
   * there has its colour.
   */
  helenkaDress: { x: 1140, y: 480, width: 130, height: 120 },
  /**
   * With Naval at the far right (navalThere), a pixel of the dresser's right
   * leg and one of the basket's weave (the basket blocking the gap under the
   * dresser, left of his head): both inside his generous margin, off his
   * drawing, on furniture drawn in front of the cats.
   */
  dresserLeg: { x: 1584, y: 610 },
  basketWeave: { x: 1400, y: 665 },
  /** The sill's right end, clear of a cat jumping up from below the window. */
  sillRightEnd: { x: 1190, y: 482 },
  onSill: { x: 905, y: 330, width: 170, height: 130 },
} as const;

/** Expected colours from the art (fur palettes, wallpaper, glass, floor). */
const Color = {
  wall: rgb(0xf1dfbd),
  navalFur: rgb(0x998678),
  misiaFur: rgb(0x43484e),
  floor: rgb(0xe6c49f),
  /** Mrs Helenka's dress (art/helenka/helenka.svg). */
  helenkaDress: rgb(0x597d78),
  /** The yarn ball (art/room/props/yarn.svg) and the cup's body (cup.svg). */
  yarn: rgb(0xc98085),
  cup: rgb(0x7fa89f),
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

/**
 * Budget of a poll whose only limit is how long sampling takes (the state it
 * waits for holds, or comes, on its own): several samples of a slow runner.
 * On GitHub's software-GL runners one sample took up to 11 s (locating the
 * canvas, a 5 s screenshot, reading the pixels); a 10 s budget then ended
 * before the first sample came back.
 */
const SAMPLE_BUDGET = { timeout: 40_000 };

/**
 * CPU slowdown factor for reproducing a slow CI runner locally, e.g.
 * `E2E_CPU_THROTTLE=6 npx playwright test`. Unset: full speed.
 */
const CPU_THROTTLE = Number(process.env.E2E_CPU_THROTTLE ?? 1);

/**
 * Opens the game and waits until the canvas fills the viewport. `stepped`
 * prepares a test that lets game time pass on the stopped clock: it installs
 * the page clock (running in real time until a test stops it) and the game's
 * test hook (src/test-hook.ts), see {@link advance}.
 */
async function openGame(
  page: Page,
  viewport: { width: number; height: number },
  { stepped = false }: { stepped?: boolean } = {},
): Promise<Locator> {
  if (CPU_THROTTLE > 1) {
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', { rate: CPU_THROTTLE });
  }
  if (stepped) {
    await page.clock.install();
  }
  await page.setViewportSize(viewport);
  await page.goto(stepped ? `./?${TEST_HOOK_PARAM}` : './');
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

/**
 * Stops the page clock (installed with `page.clock.install()`) a moment from
 * now. `pauseAt` only moves forward, and on a busy machine the moment read
 * from the page may have passed by the time it arrives; then it reads again.
 */
async function pauseClock(page: Page): Promise<void> {
  const now = await page.evaluate(() => Date.now());
  try {
    await page.clock.pauseAt(now + 100);
  } catch (error) {
    if (!String(error).includes('to the past')) {
      throw error;
    }
    await pauseClock(page);
  }
}

declare global {
  interface Window {
    /** The game's test hook (src/test-hook.ts), present with `?e2e-step`. */
    e2eDrawing?: (on: boolean) => void;
  }
}

/** Switches drawing the scenes off or on through the game's test hook. */
async function drawing(page: Page, on: boolean): Promise<void> {
  await page.evaluate((value) => {
    if (!window.e2eDrawing) {
      throw new Error('no test hook: open the game with { stepped: true }');
    }
    window.e2eDrawing(value);
  }, on);
}

/**
 * Lets `ms` of game time pass on the stopped clock, then draws one frame to
 * sample. The clock runs the game frame by frame (exact game time on any
 * machine; nothing waits on the wall clock), but with drawing switched off
 * through the game's test hook, so it costs the game logic only: drawing
 * every frame took about 0.3 s per frame on a software-GL CI runner, 17 s
 * per second of game time. The one frame drawn adds 20 ms of game time.
 */
async function advance(page: Page, ms: number): Promise<void> {
  await drawing(page, false);
  await page.clock.runFor(ms);
  await drawing(page, true);
  await page.clock.runFor(20);
}

/**
 * Game time after which every walk in these tests has ended and its cat
 * stands (the longest, Naval round Misia to the far right, takes 3.1 s).
 */
const WALK_DONE = 6_000;

/**
 * Polls `check` on the stopped clock until it passes: after each failed
 * sample, 200 ms of game time pass (see {@link advance}), so a passing idle motion
 * (a blink lasts 140 ms) cannot hold it up, and the game draws nothing while
 * a slow sample is taken. With the clock running in real time, a loaded
 * software-GL machine stopped producing frames during such a poll.
 */
async function pollOnStoppedClock(page: Page, check: () => Promise<boolean>): Promise<void> {
  await expect
    .poll(async () => {
      if (await check()) {
        return true;
      }
      await advance(page, 200);
      return false;
    }, SAMPLE_BUDGET)
    .toBe(true);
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

function gridPoints(area: View): { x: number; y: number }[] {
  const points: { x: number; y: number }[] = [];
  for (let y = area.y; y <= area.y + area.height; y += 2) {
    for (let x = area.x; x <= area.x + area.width; x += 2) {
      points.push({ x, y });
    }
  }
  return points;
}

/** Counts grid samples per art rectangle whose colour passes its test, from one screenshot. */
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

/** Where an art point is on the screen, in CSS pixels. */
async function screenPoint(
  canvas: Locator,
  view: View,
  point: { x: number; y: number },
): Promise<{ x: number; y: number }> {
  const box = await canvas.boundingBox();
  if (!box) {
    throw new Error('canvas has no box');
  }
  return {
    x: box.x + ((point.x - view.x) / view.width) * box.width,
    y: box.y + ((point.y - view.y) / view.height) * box.height,
  };
}

/** Clicks an art point on the canvas with the mouse. */
async function tapArt(page: Page, canvas: Locator, view: View, point: { x: number; y: number }) {
  const { x, y } = await screenPoint(canvas, view, point);
  await page.mouse.click(x, y);
}

/** Taps an art point on the canvas with one finger (touch events). */
async function touchArt(page: Page, canvas: Locator, view: View, point: { x: number; y: number }) {
  const { x, y } = await screenPoint(canvas, view, point);
  await page.touchscreen.tap(x, y);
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

/** Naval's fur (#998678): mid brown, redder than it is blue. */
const isNavalFur = (c: Rgb): boolean => colorDistance(c, Color.navalFur) < NEAR;

/** Checks a moment of play from one screenshot, so all boxes describe one frame. */
function framed(page: Page, canvas: Locator, view: View) {
  return async (probes: readonly { area: View; matches: (color: Rgb) => boolean }[]) =>
    countInAreas(page, canvas, view, probes);
}

/** Naval stands at the right, on Misia's side; Misia is still at her start. */
async function navalWentRight(look: ReturnType<typeof framed>): Promise<boolean> {
  const [there = 0, start = 1, misia = 0] = await look([
    { area: Probe.navalThere, matches: isNavalFur },
    { area: Probe.navalStart, matches: isNavalFur },
    { area: Probe.misiaStart, matches: isDark },
  ]);
  return there > 10 && start === 0 && misia > 10;
}

/** Misia stands at the left and has left her start. */
async function misiaWentLeft(look: ReturnType<typeof framed>): Promise<boolean> {
  const [there = 0, start = 1] = await look([
    { area: Probe.misiaThere, matches: isDark },
    { area: Probe.misiaStart, matches: isDark },
  ]);
  return there > 10 && start === 0;
}

for (const viewport of [viewports[0], viewports[2]]) {
  if (!viewport) {
    continue;
  }
  test(`reacts to taps on a cat and on the floor (${viewport.name})`, async ({ page }) => {
    const problems = watchErrors(page);
    const canvas = await openGame(page, viewport, { stepped: true });
    const view = artView(viewport);
    const look = framed(page, canvas, view);

    /** Green-eye and tail-tip counts, from one screenshot so both describe one frame. */
    const naval = () =>
      look([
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

    await pauseClock(page);
    await pollOnStoppedClock(page, resting);

    // Tap Naval: the happy pose. It lasts about 1.2 s (260 ms swing in, then
    // `Timing.happyHold` in src/scenes/CatActor.ts), and one sample can take
    // longer than that when several browsers share a slow machine, so a poll
    // after a real-time wait could miss it. Instead, with the page clock
    // stopped since the check above, exactly 700 ms of game time pass after
    // it: past the swing and the hop (4 x 130 ms), well inside the held pose.
    // The frame then stays on screen for as long as sampling takes, whatever
    // the machine.
    // Nothing but a tap shows the happy pose (see `happy`), and with the clock
    // stopped no idle motion can start on its own.
    await tapArt(page, canvas, view, Probe.navalTorso);
    await advance(page, 700);
    expect(await happy()).toBe(true);

    // The walks run on the stopped clock too (see advance). In real time they
    // cannot be relied on: for its first 120 frames Phaser counts at most
    // 16.7 ms of game time per frame (TimeStep's cool-down), and on a
    // software-GL runner a frame takes about 0.3 s, so a 3 s walk took about
    // a minute there.
    //
    // Tap the floor far right, beside Misia: Naval, the active cat, walks
    // there, not Misia, the nearer one. Once every walk is over, one
    // screenshot shows him there, nothing of him left at his start and Misia
    // still at hers.
    await tapArt(page, canvas, view, Probe.floorRight);
    await advance(page, WALK_DONE);
    expect(await navalWentRight(look)).toBe(true);

    // Tap Misia: she becomes the active cat, and the next floor tap, on
    // Naval's old side, walks her.
    await tapArt(page, canvas, view, Probe.misiaTorso);
    await tapArt(page, canvas, view, Probe.floorLeft);
    await advance(page, WALK_DONE);
    expect(await misiaWentLeft(look)).toBe(true);

    expect(problems).toEqual([]);
  });
}

test('selects Misia with a tap on her lower torso', async ({ page }) => {
  const viewport = viewports[2] ?? { width: 1280, height: 800 };
  const problems = watchErrors(page);
  const canvas = await openGame(page, viewport, { stepped: true });
  const view = artView(viewport);
  const look = framed(page, canvas, view);
  await expectRoomDrawn(page, canvas, view);
  await pauseClock(page);

  // Below the line where the padded touch target ends, only the painted
  // pixels make this a tap on Misia (src/game/play.ts, LEG_SHARE). As a floor
  // tap it would walk Naval, and so would the floor tap after it.
  await tapArt(page, canvas, view, Probe.misiaLowerTorso);
  await tapArt(page, canvas, view, Probe.floorLeft);
  await advance(page, WALK_DONE);
  expect(await misiaWentLeft(look)).toBe(true);

  expect(problems).toEqual([]);
});

test('walks a cat around the other one, passing in front of it', async ({ page }) => {
  const viewport = viewports[2] ?? { width: 1280, height: 800 };
  const problems = watchErrors(page);
  const canvas = await openGame(page, viewport, { stepped: true });
  const view = artView(viewport);
  const look = framed(page, canvas, view);
  await expectRoomDrawn(page, canvas, view);
  const navalInFront = async () => {
    const [fur = 0] = await look([{ area: Probe.belowMisiaPaws, matches: isNavalFur }]);
    return fur > 10;
  };
  // Sample on the stopped clock: nothing is drawn while the screenshot waits.
  await pauseClock(page);
  expect(await navalInFront()).toBe(false);

  // A floor tap right of Misia, nearly on her row: straight, Naval would
  // walk through her. He walks around her instead, through a point in front
  // of her (lower on the screen), and is drawn in front while he passes.
  // Naval reaches the waypoint in front of Misia, (1049, 831), at the end of
  // his first leg: 317 units at 240 units/s, 1.32 s. One sample then.
  await tapArt(page, canvas, view, Probe.rightOfMisia);
  await advance(page, 1_320);
  expect(await navalInFront()).toBe(true);

  expect(problems).toEqual([]);
});

test('lets one cat walk at a time: the other takes its turn', async ({ page }) => {
  const viewport = viewports[2] ?? { width: 1280, height: 800 };
  const problems = watchErrors(page);
  const canvas = await openGame(page, viewport, { stepped: true });
  const view = artView(viewport);
  const look = framed(page, canvas, view);
  await expectRoomDrawn(page, canvas, view);
  /** Misia's dark fur where she will stand at the left: nothing at first. */
  const misiaLeft = async () => {
    const [dark = 0] = await look([{ area: Probe.misiaThere, matches: isDark }]);
    return dark;
  };
  await pauseClock(page);
  expect(await misiaLeft()).toBe(0);

  // Naval walks to the right of Misia: 3.13 s around her (legs of 1.32 s
  // and 1.81 s). 100 ms after his tap Misia is selected and sent to the floor
  // at the left. Walking at once, as before, she would cross Naval's way and
  // be at the left within about 2 s. Now she only turns and waits for her
  // turn: just before Naval arrives (3.0 s after his tap) one sample shows
  // her still at her start and nobody at the left. The cats' spacing on every
  // leg is checked in the unit tests (src/game/play.test.ts, "one cat walks at
  // a time").
  await tapArt(page, canvas, view, Probe.rightOfMisia);
  await advance(page, 100);
  await tapArt(page, canvas, view, Probe.misiaTorso);
  await tapArt(page, canvas, view, Probe.misiaGoal);
  // 100 + 2900 ms, plus 20 ms for each frame drawn: 3.04 s.
  await advance(page, 2_900);
  const [left = 1, start = 0] = await look([
    { area: Probe.misiaThere, matches: isDark },
    { area: Probe.misiaStart, matches: isDark },
  ]);
  expect(left).toBe(0);
  expect(start).toBeGreaterThan(10);
  // Her walk (about 2 s) starts when Naval arrives; afterwards she stands at
  // her target.
  await advance(page, 3_000);
  expect(await misiaWentLeft(look)).toBe(true);

  expect(problems).toEqual([]);
});

const isYarn = (c: Rgb): boolean => colorDistance(c, Color.yarn) < NEAR;
const isCup = (c: Rgb): boolean => colorDistance(c, Color.cup) < NEAR;

test.describe('free cat play: the room answers taps', () => {
  const viewport = viewports[2] ?? { width: 1280, height: 800 };

  test('rolls the yarn ball when it is tapped', async ({ page }) => {
    const problems = watchErrors(page);
    const canvas = await openGame(page, viewport, { stepped: true });
    const view = artView(viewport);
    const look = framed(page, canvas, view);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);
    const [before = 0, there = 1] = await look([
      { area: Probe.yarnAtStart, matches: isYarn },
      { area: Probe.yarnRolledDown, matches: isYarn },
    ]);
    expect(before).toBeGreaterThan(10);
    expect(there).toBe(0);

    // A tap on the top of the ball swats it towards the viewer: the roll of
    // 124 units takes about 0.5 s of game time.
    await tapArt(page, canvas, view, Probe.yarnTop);
    await advance(page, 1_000);
    const [left = 1, arrived = 0] = await look([
      { area: Probe.yarnAtStart, matches: isYarn },
      { area: Probe.yarnRolledDown, matches: isYarn },
    ]);
    expect(left).toBe(0);
    expect(arrived).toBeGreaterThan(10);

    expect(problems).toEqual([]);
  });

  test('rolls the yarn again where it lies in front of a cat (review case)', async ({ page }) => {
    const problems = watchErrors(page);
    const canvas = await openGame(page, viewport, { stepped: true });
    const view = artView(viewport);
    const look = framed(page, canvas, view);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);

    // A tap on the ball's left side rolls it right and a little nearer, in
    // front of Naval's legs (yarnRoll in src/game/props.ts: centre 725, 736,
    // touching the floor at 769, below Naval's ground line at 761).
    await tapArt(page, canvas, view, Probe.yarnLeftSide);
    await advance(page, 1_500);
    const [before = 0] = await look([{ area: Probe.yarnBeforeNaval, matches: isYarn }]);
    expect(before).toBeGreaterThan(10);

    // The ball drawn in front of Naval takes the next tap, not Naval behind it.
    await tapArt(page, canvas, view, Probe.yarnOverNaval);
    await advance(page, 1_500);
    const [after = 1] = await look([{ area: Probe.yarnBeforeNaval, matches: isYarn }]);
    expect(after).toBe(0);

    expect(problems).toEqual([]);
  });

  test('knocks the cup off the shelf; it ends lying on the floor', async ({ page }) => {
    const problems = watchErrors(page);
    const canvas = await openGame(page, viewport, { stepped: true });
    const view = artView(viewport);
    const look = framed(page, canvas, view);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);
    const cup = () =>
      look([
        { area: Probe.cupOnShelf, matches: isCup },
        { area: Probe.cupOnFloor, matches: isCup },
      ]);
    const [shelf = 0, floor = 1] = await cup();
    expect(shelf).toBeGreaterThan(10);
    expect(floor).toBe(0);

    // The fall (0.52 s) and the roll away (0.7 s) are over after 1.6 s.
    await tapArt(page, canvas, view, { x: 577, y: 303 });
    await advance(page, 1_600);
    const [empty = 1, lying = 0] = await cup();
    expect(empty).toBe(0);
    expect(lying).toBeGreaterThan(10);

    expect(problems).toEqual([]);
  });

  test('lets the box beside the fallen cup answer, not the cup (review case)', async ({ page }) => {
    const problems = watchErrors(page);
    const canvas = await openGame(page, viewport, { stepped: true });
    const view = artView(viewport);
    const look = framed(page, canvas, view);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);
    await tapArt(page, canvas, view, { x: 577, y: 303 });
    await advance(page, 1_600);
    const [lying = 0] = await look([{ area: Probe.cupOnFloor, matches: isCup }]);
    expect(lying).toBeGreaterThan(10);

    // (420, 600) is inside the fallen cup's box, but on the box's art: the
    // box wobbles and the cup stays where it lies (a nudge would roll it 70
    // units out of this box).
    await tapArt(page, canvas, view, { x: 420, y: 600 });
    await advance(page, 1_000);
    const [still = 0] = await look([{ area: Probe.cupOnFloor, matches: isCup }]);
    expect(still).toBe(lying);

    expect(problems).toEqual([]);
  });

  test('lets the active cat jump onto the windowsill and down again', async ({ page }) => {
    const problems = watchErrors(page);
    const canvas = await openGame(page, viewport, { stepped: true });
    const view = artView(viewport);
    const look = framed(page, canvas, view);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);
    const navalOnSill = async () => {
      const [fur = 0] = await look([{ area: Probe.onSill, matches: isNavalFur }]);
      return fur;
    };
    expect(await navalOnSill()).toBe(0);

    // Naval, the active cat, walks below the window (0.45 s), jumps up
    // (0.56 s) and sits down; nothing of him is left at his start.
    await tapArt(page, canvas, view, Probe.sill);
    await advance(page, WALK_DONE);
    const [up = 0, start = 1] = await look([
      { area: Probe.onSill, matches: isNavalFur },
      { area: Probe.navalStart, matches: isNavalFur },
    ]);
    expect(up).toBeGreaterThan(10);
    expect(start).toBe(0);

    // The next floor tap: he jumps down (0.48 s) and walks to the far right,
    // around Misia, who stays at her start.
    await tapArt(page, canvas, view, Probe.floorRight);
    await advance(page, WALK_DONE);
    expect(await navalOnSill()).toBe(0);
    expect(await navalWentRight(look)).toBe(true);

    expect(problems).toEqual([]);
  });

  test('hands the turn on after a reaction on the sill (review case)', async ({ page }) => {
    const problems = watchErrors(page);
    const canvas = await openGame(page, viewport, { stepped: true });
    const view = artView(viewport);
    const look = framed(page, canvas, view);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);

    // Naval walks below the window (0.45 s) and jumps up (0.56 s). Mid-jump
    // the sill is tapped again at its right end, clear of him: kept for his
    // landing, where it is a tap on him (a reaction). Misia is selected and
    // sent to the floor at the left: she waits for Naval's turn. His
    // reaction must hand the turn on, so she walks once he has landed.
    await tapArt(page, canvas, view, Probe.sill);
    await advance(page, 700);
    await tapArt(page, canvas, view, Probe.sillRightEnd);
    await tapArt(page, canvas, view, Probe.misiaTorso);
    await tapArt(page, canvas, view, Probe.misiaGoal);
    await advance(page, WALK_DONE);
    const [up = 0] = await look([{ area: Probe.onSill, matches: isNavalFur }]);
    expect(up).toBeGreaterThan(10);
    expect(await misiaWentLeft(look)).toBe(true);

    expect(problems).toEqual([]);
  });
});

const isHelenkaDress = (c: Rgb): boolean => colorDistance(c, Color.helenkaDress) < NEAR;

/** Game time from the story letting her in until she stands (door 0.9 s, walk up to 7 s). */
const HELENKA_IN = 12_000;

/** Pixels of her dress where she stands, from one screenshot. */
async function helenkaThere(look: ReturnType<typeof framed>): Promise<number> {
  const [dress = 0] = await look([{ area: Probe.helenkaDress, matches: isHelenkaDress }]);
  return dress;
}

/** Where the fallen cup rolls, between where it lands and where it stops (cupFall). */
const CUP_ROLLING = { x: 470, y: 650 };

/** Three different interactions: the yarn rolls, the box wobbles, the cup falls. */
async function playThree(page: Page, canvas: Locator, view: View): Promise<void> {
  await tapArt(page, canvas, view, Probe.yarnTop);
  await advance(page, 300);
  await tapArt(page, canvas, view, { x: 500, y: 560 });
  await advance(page, 300);
  await tapArt(page, canvas, view, { x: 577, y: 303 });
}

/**
 * Hides or shows the page as the browser does for a background tab or a
 * locked screen, while the stopped page clock still delivers frames.
 */
async function setPageHidden(page: Page, hidden: boolean): Promise<void> {
  await page.evaluate((value) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (value ? 'hidden' : 'visible'),
    });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

/**
 * How many samples (every 4 art units) of an art rectangle pass `matches`,
 * and their mean x: where a moving figure is, from one screenshot.
 */
async function whereIn(
  page: Page,
  canvas: Locator,
  view: View,
  area: View,
  matches: (color: Rgb) => boolean,
): Promise<{ count: number; x: number }> {
  const points: { x: number; y: number }[] = [];
  for (let y = area.y; y <= area.y + area.height; y += 4) {
    for (let x = area.x; x <= area.x + area.width; x += 4) {
      points.push({ x, y });
    }
  }
  const colors = await colorsAt(page, canvas, view, points);
  const xs = points.filter((_, index) => matches(colors[index] ?? CLEAR)).map(({ x }) => x);
  return { count: xs.length, x: xs.reduce((sum, x) => sum + x, 0) / Math.max(xs.length, 1) };
}

test.describe('Mrs Helenka', () => {
  for (const viewport of viewports) {
    test(`enters after three interactions and stands in view (${viewport.name})`, async ({
      page,
    }) => {
      const problems = watchErrors(page);
      const canvas = await openGame(page, viewport, { stepped: true });
      const view = artView(viewport);
      const look = framed(page, canvas, view);
      await expectRoomDrawn(page, canvas, view);
      await pauseClock(page);
      expect(await helenkaThere(look)).toBe(0);

      // Two interactions: nobody comes.
      await tapArt(page, canvas, view, Probe.yarnTop);
      await advance(page, 300);
      await tapArt(page, canvas, view, { x: 500, y: 560 });
      await advance(page, HELENKA_IN);
      expect(await helenkaThere(look)).toBe(0);

      // The third: she walks in and stops in front of the dresser, inside the
      // safe area, which every screen shows in full.
      await tapArt(page, canvas, view, { x: 577, y: 303 });
      await advance(page, HELENKA_IN);
      expect(await helenkaThere(look)).toBeGreaterThan(30);

      expect(problems).toEqual([]);
    });
  }

  test('comes only once the third play is over: the cup has landed', async ({ page }) => {
    const viewport = viewports[2] ?? { width: 1280, height: 800 };
    const problems = watchErrors(page);
    const canvas = await openGame(page, viewport, { stepped: true });
    const view = artView(viewport);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);
    // The cup is the third play: it falls (0.52 s) and rolls away (0.7 s).
    // Only then the door, and 0.9 s later she walks in from beyond the right
    // edge: first in view about 3.1 s after the cup's tap (measured), but
    // about 1.9 s after it if the cup counted at its tap. One sample between.
    await playThree(page, canvas, view);
    await advance(page, 2_600);
    const band = { x: 1150, y: 440, width: 850, height: 180 };
    expect((await whereIn(page, canvas, view, band, isHelenkaDress)).count).toBe(0);
    await advance(page, HELENKA_IN);
    expect(await helenkaThere(framed(page, canvas, view))).toBeGreaterThan(30);

    expect(problems).toEqual([]);
  });

  test('keeps the door shut while a retapped cup still rolls', async ({ page }) => {
    const viewport = viewports[2] ?? { width: 1280, height: 800 };
    const problems = watchErrors(page);
    const canvas = await openGame(page, viewport, { stepped: true });
    const view = artView(viewport);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);
    // The yarn and the box, then the cup as the third play. While it rolls
    // on the floor (0.8 s after its tap) it is tapped again: the nudge
    // starts a new little roll (0.46 s), and the door comes only when the
    // cup lies still. Measured: she is first in view 3.22 to 3.32 s after
    // the cup's tap; reported when the nudge replaced the first roll, 2.72
    // to 2.82 s. One sample at 3.02 s.
    await playThree(page, canvas, view);
    await advance(page, 800);
    await tapArt(page, canvas, view, CUP_ROLLING);
    await advance(page, 2_180);
    const band = { x: 1150, y: 440, width: 850, height: 180 };
    expect((await whereIn(page, canvas, view, band, isHelenkaDress)).count).toBe(0);
    await advance(page, HELENKA_IN);
    expect(await helenkaThere(framed(page, canvas, view))).toBeGreaterThan(30);

    expect(problems).toEqual([]);
  });

  test('counts a queued sill tap for the run it was made in', async ({ page }) => {
    const viewport = viewports[2] ?? { width: 1280, height: 800 };
    const problems = watchErrors(page);
    const canvas = await openGame(page, viewport, { stepped: true });
    const view = artView(viewport);
    const look = framed(page, canvas, view);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);

    // Play 1, the sill: Naval goes up (lands after about 1 s).
    await tapArt(page, canvas, view, Probe.sill);
    await advance(page, 1_500);
    // He jumps down and walks to the far right (about 2.5 s). Meanwhile
    // Misia is chosen and sent to the sill (its right end, clear of Naval in
    // the air; logged: tap at 1.9 s, climb at 5.3 s): she waits for her turn, and her
    // tap keeps the sill run going. She climbs only when Naval has arrived,
    // more than 2 s after her tap, and her landing still belongs to that
    // run, made at her tap: no new play.
    await tapArt(page, canvas, view, Probe.floorRight);
    await advance(page, 100);
    await tapArt(page, canvas, view, Probe.misiaTorso);
    await advance(page, 100);
    await tapArt(page, canvas, view, Probe.sillRightEnd);
    await advance(page, 6_000);
    // Play 2, the yarn: two plays, nobody comes.
    await tapArt(page, canvas, view, Probe.yarnTop);
    await advance(page, HELENKA_IN);
    expect(await helenkaThere(look)).toBe(0);
    // Play 3, the box: she comes.
    await tapArt(page, canvas, view, { x: 500, y: 560 });
    await advance(page, HELENKA_IN);
    expect(await helenkaThere(look)).toBeGreaterThan(30);

    expect(problems).toEqual([]);
  });

  test('enters after a minute of play without any tap', async ({ page }) => {
    const viewport = viewports[2] ?? { width: 1280, height: 800 };
    const problems = watchErrors(page);
    const canvas = await openGame(page, viewport, { stepped: true });
    const view = artView(viewport);
    const look = framed(page, canvas, view);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);
    await advance(page, 50_000);
    expect(await helenkaThere(look)).toBe(0);
    await advance(page, 10_000 + HELENKA_IN);
    expect(await helenkaThere(look)).toBeGreaterThan(30);

    expect(problems).toEqual([]);
  });

  test('counts only time the page is shown: a hidden tab brings nobody', async ({ page }) => {
    const viewport = viewports[2] ?? { width: 1280, height: 800 };
    const problems = watchErrors(page);
    const canvas = await openGame(page, viewport, { stepped: true });
    const view = artView(viewport);
    const look = framed(page, canvas, view);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);
    await advance(page, 5_000);

    // The tab goes to the background for 65 s, longer than her latest
    // entrance, and comes back; frames keep coming meanwhile (undrawn, see
    // advance).
    await setPageHidden(page, true);
    await advance(page, 65_000);
    await setPageHidden(page, false);
    await advance(page, HELENKA_IN);
    expect(await helenkaThere(look)).toBe(0);

    // The minute of play is still counted in full once the page is shown:
    // 5 s before, 12 s after, so she comes after about 43 s more.
    await advance(page, 45_000 + HELENKA_IN);
    expect(await helenkaThere(look)).toBeGreaterThan(30);

    expect(problems).toEqual([]);
  });

  test('freezes the room while the page is hidden: walks wait, then finish', async ({ page }) => {
    const viewport = viewports[2] ?? { width: 1280, height: 800 };
    const problems = watchErrors(page);
    const canvas = await openGame(page, viewport, { stepped: true });
    const view = artView(viewport);
    const look = framed(page, canvas, view);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);

    // She is let in (door 0.9 s, then a walk of about 6 s from the right
    // edge); Naval is sent to the far right a little later (about 2.5 s).
    await playThree(page, canvas, view);
    await advance(page, 2_500);
    await tapArt(page, canvas, view, Probe.floorRight);
    await advance(page, 1_000);
    /** Her dress row and Naval's body row, from one screenshot each. */
    const helenkaBand = { x: 1150, y: 440, width: 850, height: 180 };
    const navalBand = { x: 550, y: 640, width: 1050, height: 180 };
    const where = async () => ({
      helenka: await whereIn(page, canvas, view, helenkaBand, isHelenkaDress),
      naval: await whereIn(page, canvas, view, navalBand, isNavalFur),
    });
    const before = await where();
    // Both are on their way: she right of where she stops (dress centre
    // about 1200), he between his start (about 700) and his goal (1475).
    expect(before.helenka.count).toBeGreaterThan(30);
    expect(before.helenka.x).toBeGreaterThan(1400);
    expect(before.naval.x).toBeGreaterThan(800);
    expect(before.naval.x).toBeLessThan(1380);

    // Hidden for 10 s while frames keep coming: nothing moves on.
    await setPageHidden(page, true);
    await advance(page, 10_000);
    const hidden = await where();
    expect(Math.abs(hidden.helenka.x - before.helenka.x)).toBeLessThan(8);
    expect(Math.abs(hidden.naval.x - before.naval.x)).toBeLessThan(8);

    // Shown again: both go on from where they were (one 20 ms frame later)...
    await setPageHidden(page, false);
    await advance(page, 0);
    const back = await where();
    expect(Math.abs(back.helenka.x - before.helenka.x)).toBeLessThan(15);
    expect(Math.abs(back.naval.x - before.naval.x)).toBeLessThan(15);

    // ...and finish: she stands at the dresser, he at the far right.
    await advance(page, HELENKA_IN);
    expect(await helenkaThere(look)).toBeGreaterThan(30);
    expect(await navalWentRight(look)).toBe(true);

    expect(problems).toEqual([]);
  });

  test('lets the cats walk on while she is in the room', async ({ page }) => {
    const viewport = viewports[2] ?? { width: 1280, height: 800 };
    const problems = watchErrors(page);
    const canvas = await openGame(page, viewport, { stepped: true });
    const view = artView(viewport);
    const look = framed(page, canvas, view);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);
    await playThree(page, canvas, view);
    await advance(page, HELENKA_IN);
    expect(await helenkaThere(look)).toBeGreaterThan(30);

    // Naval walks to the far right, in front of her, and Misia stays put.
    await tapArt(page, canvas, view, Probe.floorRight);
    await advance(page, WALK_DONE);
    expect(await navalWentRight(look)).toBe(true);
    expect(await helenkaThere(look)).toBeGreaterThan(30);

    expect(problems).toEqual([]);
  });
});

test.describe('furniture in front of the cats', () => {
  for (const [name, point] of [
    ['the dresser', Probe.dresserLeg],
    ['the basket', Probe.basketWeave],
  ] as const) {
    test(`keeps a tap on ${name} from the cat whose margin reaches over it`, async ({ page }) => {
      const viewport = viewports[2] ?? { width: 1280, height: 800 };
      const problems = watchErrors(page);
      const canvas = await openGame(page, viewport, { stepped: true });
      const view = artView(viewport);
      const look = framed(page, canvas, view);
      await expectRoomDrawn(page, canvas, view);
      await pauseClock(page);
      await tapArt(page, canvas, view, Probe.floorRight);
      await advance(page, WALK_DONE);
      expect(await navalWentRight(look)).toBe(true);

      // Misia is made the active cat. A tap on the furniture inside Naval's
      // margin used to select Naval, so the next floor tap walked him; now it
      // does nothing, and Misia walks.
      await tapArt(page, canvas, view, Probe.misiaTorso);
      await tapArt(page, canvas, view, point);
      await tapArt(page, canvas, view, Probe.floorLeft);
      await advance(page, WALK_DONE);
      expect(await misiaWentLeft(look)).toBe(true);

      expect(problems).toEqual([]);
    });
  }
});

/**
 * Raw touch events through the Chrome DevTools Protocol, for gestures with
 * more than one finger (Playwright's touchscreen only taps with one). Each
 * call lists the fingers on the screen; Chrome presses, moves and releases
 * them one by one compared to the previous call.
 */
async function fingers(page: Page) {
  const session = await page.context().newCDPSession(page);
  return (
    type: 'touchStart' | 'touchEnd',
    touchPoints: readonly { x: number; y: number; id: number }[],
  ) => session.send('Input.dispatchTouchEvent', { type, touchPoints: [...touchPoints] });
}

/**
 * One real `touchstart` (or `touchend`) on the canvas whose `changedTouches`
 * hold all given points, in this order. The DevTools touch command splits a
 * multi-finger press into one event per finger, so it cannot test this.
 */
async function touchEvent(
  page: Page,
  type: 'touchstart' | 'touchend',
  points: readonly { x: number; y: number }[],
): Promise<void> {
  await page.evaluate(
    ({ kind, spots }) => {
      const canvas = document.querySelector('#game canvas');
      if (!(canvas instanceof HTMLCanvasElement)) {
        throw new Error('no canvas');
      }
      const touches = spots.map(
        ({ x, y }, i) =>
          new Touch({
            identifier: 100 + i,
            target: canvas,
            clientX: x,
            clientY: y,
            pageX: x,
            pageY: y,
            screenX: x,
            screenY: y,
          }),
      );
      const down = kind === 'touchstart' ? touches : [];
      canvas.dispatchEvent(
        new TouchEvent(kind, {
          touches: down,
          targetTouches: down,
          changedTouches: touches,
          bubbles: true,
          cancelable: true,
          composed: true,
        }),
      );
    },
    { kind: type, spots: points },
  );
}

test.describe('on a touch screen', () => {
  // A phone in landscape at device pixel ratio 3: touch events, the mobile
  // viewport meta tag honoured, and a canvas backing store that is not the
  // CSS size, so tap coordinates go through Phaser's display scale.
  const phone = viewports[1] ?? { width: 812, height: 375 };
  test.use({ hasTouch: true, isMobile: true, deviceScaleFactor: 3, viewport: phone });

  test('steers the active cat with finger taps', async ({ page }) => {
    const problems = watchErrors(page);
    const canvas = await openGame(page, phone, { stepped: true });
    const view = artView(phone);
    const look = framed(page, canvas, view);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);

    // Before any cat was tapped, the first floor tap walks Naval.
    await touchArt(page, canvas, view, Probe.floorRight);
    await advance(page, WALK_DONE);
    expect(await navalWentRight(look)).toBe(true);

    await touchArt(page, canvas, view, Probe.misiaTorso);
    await touchArt(page, canvas, view, Probe.floorLeft);
    await advance(page, WALK_DONE);
    expect(await misiaWentLeft(look)).toBe(true);

    expect(problems).toEqual([]);
  });

  test('plays a tap while a palm rests on the screen', async ({ page }) => {
    const problems = watchErrors(page);
    const canvas = await openGame(page, phone, { stepped: true });
    const view = artView(phone);
    const look = framed(page, canvas, view);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);

    const palm = await screenPoint(canvas, view, Probe.wall);
    const finger = await screenPoint(canvas, view, Probe.floorRight);
    const dispatch = await fingers(page);

    // A palm lands on the wall and stays there.
    await dispatch('touchStart', [{ ...palm, id: 0 }]);
    await advance(page, 400);
    // A finger taps the floor beside Misia while the palm still rests. The
    // cat must answer while both are down: in Chrome, a touchEnd lifts the
    // listed points (the palm too), so any touchEnd before the check would
    // also pass if the reaction waited for a lift.
    await dispatch('touchStart', [
      { ...palm, id: 0 },
      { ...finger, id: 1 },
    ]);
    await advance(page, WALK_DONE);
    expect(await navalWentRight(look)).toBe(true);
    await dispatch('touchEnd', []);

    expect(problems).toEqual([]);
  });

  test('plays a tap while a whole hand rests on the screen', async ({ page }) => {
    const problems = watchErrors(page);
    const canvas = await openGame(page, phone, { stepped: true });
    const view = artView(phone);
    const look = framed(page, canvas, view);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);

    const dispatch = await fingers(page);
    // Five fingers of one hand land on the wall and rest there.
    const spots = await Promise.all(
      [0, 1, 2, 3, 4].map((i) =>
        screenPoint(canvas, view, { x: Probe.wall.x - 80 + 40 * i, y: Probe.wall.y }),
      ),
    );
    const hand = spots.map((point, id) => ({ x: point.x, y: point.y, id }));
    await dispatch('touchStart', hand);
    await advance(page, 400);
    // A sixth finger, of the other hand, taps the floor beside Misia while
    // the hand still rests. Checked before any finger lifts (see the palm
    // test): with only five touch pointers this tap never reached the scene.
    const finger = await screenPoint(canvas, view, Probe.floorRight);
    await dispatch('touchStart', [...hand, { ...finger, id: hand.length }]);
    await advance(page, WALK_DONE);
    expect(await navalWentRight(look)).toBe(true);
    await dispatch('touchEnd', []);

    expect(problems).toEqual([]);
  });

  test('selects Misia and walks her with two taps in one touch event', async ({ page }) => {
    const problems = watchErrors(page);
    const canvas = await openGame(page, phone, { stepped: true });
    const view = artView(phone);
    const look = framed(page, canvas, view);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);

    const misia = await screenPoint(canvas, view, Probe.misiaTorso);
    const floor = await screenPoint(canvas, view, Probe.floorLeft);

    // A tap on Misia and a tap on the floor land in one touch event, in this
    // order.
    // Every touch-down is a tap of its own: the first makes Misia the active
    // cat, the second walks her. Dropping the first would walk Naval;
    // dropping the second would walk nobody. Checked before any finger lifts
    // (see the palm test).
    await touchEvent(page, 'touchstart', [misia, floor]);
    await advance(page, WALK_DONE);
    expect(await misiaWentLeft(look)).toBe(true);
    await touchEvent(page, 'touchend', [misia, floor]);

    expect(problems).toEqual([]);
  });

  test('judges every touch of one event against the frame on screen', async ({ page }) => {
    const problems = watchErrors(page);
    // The stopped clock: no frame is drawn between the touches and the
    // samples below unless the test lets one draw.
    const canvas = await openGame(page, phone, { stepped: true });
    const view = artView(phone);
    const look = framed(page, canvas, view);
    await expectRoomDrawn(page, canvas, view);
    const eyes = async () => {
      const [green = 0] = await look([{ area: Probe.navalEyesAround, matches: isNavalEyeGreen }]);
      return green;
    };
    await pauseClock(page);
    await pollOnStoppedClock(page, async () => (await eyes()) > 2);

    const floor = await screenPoint(canvas, view, Probe.floorLeft);
    const paw = await screenPoint(canvas, view, Probe.navalPaw);

    // One touch event: the floor to Naval's left first, then his visible paw.
    // The floor tap walks Naval left and mirrors him at once, before a frame
    // is drawn; the paw touch must still hit the Naval on screen (judged
    // against the mirrored Naval, it would be another floor tap). Both play:
    // Naval walks and, tapped while walking, shows his happy face (closed
    // eyes) for 900 ms. Two samples 300 ms apart: a blink (140 ms) cannot
    // close his eyes for both. The clock is still stopped from the check above.
    await touchEvent(page, 'touchstart', [floor, paw]);
    await advance(page, 300);
    expect(await eyes()).toBe(0);
    await advance(page, 300);
    expect(await eyes()).toBe(0);
    await touchEvent(page, 'touchend', [floor, paw]);

    expect(problems).toEqual([]);
  });

  test('sends the cat to the later of two floor taps in one touch event', async ({ page }) => {
    const problems = watchErrors(page);
    const canvas = await openGame(page, phone, { stepped: true });
    const view = artView(phone);
    const look = framed(page, canvas, view);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);

    const first = await screenPoint(canvas, view, Probe.floorBelowMisia);
    const second = await screenPoint(canvas, view, Probe.floorRight);

    // Two fingers land on the floor in one touch event. Both play, in order,
    // so the later one wins: Naval walks to the right. Had the second been
    // dropped, he would stop short at anchor x 1250, which leaves the box
    // `navalWentRight` checks empty.
    await touchEvent(page, 'touchstart', [first, second]);
    await advance(page, WALK_DONE);
    expect(await navalWentRight(look)).toBe(true);
    await touchEvent(page, 'touchend', [first, second]);

    expect(problems).toEqual([]);
  });
});
