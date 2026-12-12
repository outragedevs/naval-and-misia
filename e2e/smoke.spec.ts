import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { KITCHEN_PATH, type RendererMetadata } from '../playwright.config';
import { GlassesTiming, longestWait } from '../src/game/glasses';
import { FREE_PLAY_STRETCH, YARN_INVITE_GAP_MS, YARN_INVITE_IDLE_MS } from '../src/game/story';
import { longestBowlWait } from '../src/game/bowl';
import { NightShow } from '../src/game/night';
import { CATCHES, longestPatchWait, PatchTiming } from '../src/game/patch';
import { latestEnd, NO_TAP_REST } from '../src/game/session';
import { ComfortTiming, longestComfortWait } from '../src/game/sun';
import {
  longestWait as longestWakeWait,
  shortestWait as shortestWakeWait,
  WakeTiming,
} from '../src/game/wake';
import { INDEX_WAIT } from '../src/sound/availability';
import { computeLayout, SAFE_HEIGHT, SAFE_WIDTH } from '../src/game/layout';
import { TEST_HOOK_PARAM } from '../src/test-hook';
import { colorDistance, rgb, samplePixels, type Rgb } from './pixels';
import { BASKET_ASIDE_X } from './late-scenes';
import { captureGame, pauseClock, pickSleepingCat, runUntilWakeUpOver, wakeProgress } from './game';
import { finishDoorTravel } from './kitchen-clock';
import {
  audioClock,
  decodedLengths,
  exportedCueFiles,
  hideSoundExport,
  SOUND_INDEX_REQUESTS,
  recordSoundStarts,
  soundEndOf,
  soundStartsOf,
  startedOneOf,
  type SoundStart,
} from './audio';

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
  /** Naval's and Misia's bodies where they lie asleep on the rug at the start (scene 0). */
  navalAsleep: { x: 680, y: 720 },
  misiaAsleep: { x: 1040, y: 700 },
  /**
   * Above Misia asleep: wall and floor while she sleeps, her head and neck
   * once she stands (scene 0).
   */
  misiaHeadAwake: { x: 1010, y: 570, width: 90, height: 60 },
  wall: { x: 420, y: 430 },
  /** The window's middle: a closed curtain in the morning, the sky once scene 3 opened them. */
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
  feltTail: rgb(0xaa647b),
};

/** The closed curtains' sage green, through the morning light: greener than red and blue. */
const isCurtain = (c: Rgb): boolean => c.g > c.r + 6 && c.g > c.b + 6;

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
 * A poll on the stopped clock whose every sample lets game time pass itself:
 * the game waits for the next sample, not for the wall clock, so the poll
 * keeps the 100 ms pause of its first retry for all of them. Playwright's
 * default pauses grow to 1 s, which made a poll of 20 samples sleep 17 s.
 */
const STEPPED_POLL = { ...SAMPLE_BUDGET, intervals: [100] };

/**
 * CPU slowdown factor for reproducing a slow CI runner locally, e.g.
 * `E2E_CPU_THROTTLE=6 npx playwright test`. Unset: full speed.
 */
const CPU_THROTTLE = Number(process.env.E2E_CPU_THROTTLE ?? 1);

/**
 * Opens the game and waits until the canvas fills the viewport. `stepped`
 * prepares a test that lets game time pass on the stopped clock: it installs
 * the page clock (running in real time until a test stops it) and the game's
 * test hook (src/test-hook.ts), see {@link advance}. Every test that wakes
 * the cats needs it (see wakeCats).
 */
async function openGame(
  page: Page,
  viewport: { width: number; height: number },
  {
    stepped = false,
    pausedEarly = false,
    path = './',
  }: {
    stepped?: boolean;
    path?: string;
    /**
     * Stops the clock right after the page has loaded (with `stepped`), before
     * the room has run: play time then passes only as the test lets it.
     */
    pausedEarly?: boolean;
  } = {},
): Promise<Locator> {
  // The tests read the game's state (wakeCats among them).
  await captureGame(page);
  if (CPU_THROTTLE > 1) {
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', { rate: CPU_THROTTLE });
  }
  if (stepped) {
    await page.clock.install();
  }
  await page.setViewportSize(viewport);
  await page.goto(stepped ? `${path}?${TEST_HOOK_PARAM}` : path);
  if (stepped && pausedEarly) {
    await pauseClock(page);
  }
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

declare global {
  interface Window {
    /** The game's test hook (src/test-hook.ts), present with `?e2e-step`. */
    e2eDrawing?: (on: boolean) => void;
    e2eYarnHints?: { rock: number; look: number };
  }
}

/** Logs the first frame of each yarn clue after both cats are up. */
async function observeYarnHints(page: Page): Promise<void> {
  await page.evaluate(() => {
    const room = window.capturedGame?.scene.getScene('Room');
    const yarn = room?.children.getByName('yarn');
    const companion = room?.cats?.find((cat) => cat.name !== room.active);
    if (!room?.playClock || !yarn || !companion) {
      throw new Error('the yarn and both cats must be in the room');
    }
    const clock = room.playClock;
    const hints = { rock: -1, look: -1 };
    window.e2eYarnHints = hints;
    room.events.on('postupdate', () => {
      if (hints.rock < 0 && Math.abs(yarn.angle) > 1) {
        hints.rock = clock.now();
      }
      if (hints.rock >= 0 && hints.look < 0 && companion.activity === 'reacting') {
        hints.look = clock.now();
      }
    });
  });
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
    }, STEPPED_POLL)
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

/** Whether both cats are up: Naval's open green eyes, Misia's head above the rug. */
async function catsAwake(page: Page, canvas: Locator, view: View): Promise<boolean> {
  const [eyes = 0, head = 0] = await countInAreas(page, canvas, view, [
    { area: Probe.navalEyes, matches: isNavalEyeGreen },
    { area: Probe.misiaHeadAwake, matches: isDark },
  ]);
  return eyes > 2 && head > 200;
}

/**
 * Scene 0 opens with both cats asleep on the rug: wakes them the way a child
 * does, with a real tap on sleeping Naval (he becomes the child's cat, Misia
 * wakes a moment later; in a build with sound the first touch is held for
 * the narrator's greeting, so Naval is tapped twice, see pickSleepingCat), and lets the wake-up run until the game says both
 * stand at rest in free play (runUntilWakeUpOver), then until a drawn frame
 * shows them up. All of it runs on the stopped clock, however slow the
 * machine: in real time the wake-up did not end within 30 s on a software-GL
 * CI runner. Every test that is not about the wake-up starts here, so it
 * meets the room as before: both cats standing at their start, Naval the
 * active cat. Needs the game opened with `stepped`; leaves the clock stopped
 * (a test goes on with pauseClock or advance, as before).
 */
async function wakeCats(page: Page, canvas: Locator, view: View): Promise<void> {
  // Stopped with drawing off: the frames of the flush cost the game logic only.
  await drawing(page, false);
  await pauseClock(page);
  await drawing(page, true);
  // The art loads asynchronously; wait until sleeping Naval is drawn. Each
  // sample is taken of a frame drawn just before it (20 ms of game time).
  await expect
    .poll(async () => {
      await page.clock.runFor(20);
      const [naval] = await colorsAt(page, canvas, view, [Probe.navalAsleep]);
      return naval ? colorDistance(naval, Color.navalFur) : 255;
    }, FIRST_RENDER)
    .toBeLessThan(NEAR);
  // The wake-up runs with drawing off (see advance). A tap is judged against
  // the last frame drawn (src/game/frame.ts), here the one just sampled, so
  // it needs no drawing either.
  await drawing(page, false);
  await pickSleepingCat(page, async () => tapArt(page, canvas, view, Probe.navalAsleep));
  await runUntilWakeUpOver(page);
  await drawing(page, true);
  await page.clock.runFor(20);
  // A blink may close Naval's eyes for a frame: sampled until it is over.
  await pollOnStoppedClock(page, async () => catsAwake(page, canvas, view));
}

/**
 * Waits for the cats, then checks the wall, sky, floor, both cats and the
 * edge fill. `wake` (default): wakes the sleeping cats first (wakeCats).
 */
async function expectRoomDrawn(
  page: Page,
  canvas: Locator,
  view: View,
  { wake = true }: { wake?: boolean } = {},
): Promise<void> {
  if (wake) {
    await wakeCats(page, canvas, view);
  }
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
  // The room opens in the morning: the closed curtains' sage green covers
  // the window (scene 3 opens them).
  expect(isCurtain(sky), `window ${describe(sky)}`).toBe(true);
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
/** A game object as e2e reads it from the display list (containers have a `list`). */
interface Shown {
  readonly name: string;
  readonly visible: boolean;
  readonly x: number;
  readonly y: number;
  readonly angle: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly depth: number;
  readonly list?: readonly Shown[];
  getWorldTransformMatrix(): { transformPoint(x: number, y: number): { x: number; y: number } };
  getBounds(): { x: number; y: number; width: number; height: number };
}

/** A CatActor's state as the story-turn tests read it. */
interface CapturedCat {
  readonly name: string;
  readonly activity: string;
  readonly perch: string;
  readonly rest: string;
  readonly target?: { readonly x: number; readonly y: number };
  readonly cheering?: boolean;
  /** Twitching an ear in its sleep (scene 0). */
  readonly stirring?: boolean;
  /** Which motion it makes in its sleep, if any (scene 0). */
  readonly sleepMotionKind?: string;
}

interface CapturedGame {
  readonly scene: {
    getScene(key: string): {
      readonly scene: { restart(): void; isActive(): boolean };
      readonly children: { getByName(name: string): Shown | null };
      readonly events: { on(event: string, listener: () => void): void };
      // RoomScene's own state, read by the story-turn tests (TS-private
      // fields are plain properties at run time).
      readonly cats?: readonly CapturedCat[];
      readonly waiting?: { readonly intents: ReadonlyMap<string, { readonly seq: number }> };
      readonly tapSeq?: number;
      readonly storyTurn?: boolean;
      readonly active?: string;
      readonly helenka?: { readonly wearing: boolean };
      /** The light the room shows now (scene 3 turns it sunny). */
      readonly light?: string;
      /** Scene 3's window (curtains, sash, sun patch). */
      readonly windowView?: {
        state(): { curtains: string; window: string; sun: boolean };
      };
      /** The companion hiding in the box (scenes 3 and 4), if any. */
      readonly hiding?: string;
      readonly dresser?: { readonly jiggling: boolean };
      /** Play time of the room (its PlayClock), which the story runs on. */
      readonly playClock?: { now(): number };
      /** The story; its first beat is the wake-up, whose `lines` asks for its lines. */
      readonly story?: {
        /** The beat the story is at (0: the wake-up). */
        readonly index: number;
        readonly beats: readonly {
          readonly id?: string;
          /** A beat's progress (scenes 3 and 4: SunBeat and ComfortBeat). */
          readonly stage?: string;
          /** SunBeat: play time its next timed stage comes at. */
          readonly next?: number;
          readonly lines?: { current(): string | undefined };
          /** FreePlayBeat: when free play began, in play time. */
          readonly start?: number;
        }[];
      };
      hint?(hint: string, attempt: number, final: boolean): boolean;
    } | null;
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

/** The room's play time, its story beat and its cats' activities. */
async function roomEntry(page: Page) {
  return page.evaluate(() => {
    const room = window.capturedGame?.scene.getScene('Room');
    return {
      active: room?.scene.isActive() ?? false,
      time: room?.playClock?.now() ?? Number.NaN,
      beat: room?.story?.index ?? Number.NaN,
      cats: room?.cats?.map((cat) => cat.activity) ?? [],
    };
  });
}

/**
 * Restarts the room scene and waits until it has really entered again
 * (needs `stepped`). Phaser only queues the restart for the next update, and
 * wakeCats leaves the clock stopped, so the scene still running says nothing:
 * the clock steps first, and the room counts as entered again only in a
 * state the old one cannot reach: running, its play time below the old
 * room's (a new play clock), back at the story's first beat (the wake-up)
 * and both cats asleep.
 */
async function restartRoom(page: Page): Promise<void> {
  const before = await roomEntry(page);
  expect(before.beat, 'the room to restart has left the wake-up').toBeGreaterThanOrEqual(1);
  await page.evaluate(() => {
    const room = window.capturedGame?.scene.getScene('Room');
    if (!room) {
      throw new Error('no Room scene');
    }
    room.scene.restart();
  });
  await expect
    .poll(async () => {
      await page.clock.runFor(50);
      const { active, time, beat, cats } = await roomEntry(page);
      return (
        active &&
        time < before.time &&
        beat === 0 &&
        cats.length === 2 &&
        cats.every((activity) => activity === 'sleeping')
      );
    }, FIRST_RENDER)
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
    const canvas = await openGame(page, viewport, { stepped: true });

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
  const canvas = await openGame(page, viewport, { stepped: true });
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
  const canvas = await openGame(page, viewport, { stepped: true });
  await expectRoomDrawn(page, canvas, artView(viewport));

  const sizes = await page.evaluate(() => {
    const textures = window.capturedGame?.textures;
    return [
      'room:bg',
      'room:light:dim',
      'room:light:sunny',
      'room:props',
      'cat:naval:atlas',
      'cat:misia:atlas',
    ].map((key) => {
      if (!textures?.exists(key)) {
        return { key, width: 0, height: 0 };
      }
      const { width, height } = textures.get(key).getSourceImage();
      return { key, width, height };
    });
  });
  for (const { key, width, height } of sizes) {
    expect(width, `${key} width`).toBeGreaterThan(0);
    expect(Math.max(width, height), `${key} size`).toBeLessThanOrEqual(limit);
  }
  // The background really was lowered (it is 3200 px tall at full scale).
  expect(sizes[0]?.height).toBeLessThan(3200);

  expect(problems).toEqual([]);
});

/**
 * Naval's fur (#998678): mid brown, redder than it is green or blue (which
 * keeps the closed curtains' grey-green folds, close in value, out).
 */
const isNavalFur = (c: Rgb): boolean =>
  colorDistance(c, Color.navalFur) < NEAR && c.r > c.g && c.r > c.b;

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
    await wakeCats(page, canvas, view);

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

/** The yarn's pink: far redder than green (unlike the floor's grain lines in the morning light). */
const isYarn = (c: Rgb): boolean => colorDistance(c, Color.yarn) < NEAR && c.r - c.g > 45;
const isCup = (c: Rgb): boolean => colorDistance(c, Color.cup) < NEAR;

/** The felt tail as it is drawn between the box and its front edge. */
async function boxTailState(page: Page) {
  return page.evaluate(() => {
    const children = window.capturedGame?.scene.getScene('Room')?.children;
    const box = children?.getByName('box');
    const front = children?.getByName('box-front');
    const tail = children?.getByName('box-tail');
    if (!box || !front || !tail) {
      throw new Error('the cardboard box is missing a layer');
    }
    return {
      visible: tail.visible,
      extension: tail.scaleY / tail.scaleX,
      swish: tail.angle - box.angle,
      inside: box.depth < tail.depth && tail.depth < front.depth,
    };
  });
}

test.describe('free cat play: the room answers taps', () => {
  const viewport = viewports[2] ?? { width: 1280, height: 800 };

  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    test(`shows and hides the felt tail on box taps (${reducedMotion})`, async ({ page }) => {
      const problems = watchErrors(page);
      await page.emulateMedia({ reducedMotion });
      const canvas = await openGame(page, viewport, { stepped: true });
      const view = artView(viewport);
      const look = framed(page, canvas, view);
      await expectRoomDrawn(page, canvas, view);
      const tapBox = () => tapArt(page, canvas, view, { x: 500, y: 560 });
      const sounds = async () =>
        (await soundEvents(page))
          .map(({ type }) => type)
          .filter((type) => type === 'box-tap' || type === 'box-tail-end');
      const felt = async () => {
        const [pixels = 0] = await look([
          {
            area: { x: 445, y: 500, width: 114, height: 139 },
            matches: (c) => colorDistance(c, Color.feltTail) < NEAR && c.b - c.g > 10,
          },
        ]);
        return pixels;
      };

      expect((await boxTailState(page)).visible).toBe(false);
      expect(await felt()).toBe(0);
      await tapBox();
      await advance(page, 100);
      const early = await boxTailState(page);
      expect(early).toMatchObject({ visible: true, inside: true });

      // The tap mid-wobble does not start a second reaction.
      await tapBox();
      await advance(page, 200);
      const middle = await boxTailState(page);
      expect(middle.visible).toBe(true);
      if (reducedMotion === 'reduce') {
        expect(early.extension).toBe(middle.extension);
        expect(early.swish).toBe(0);
        expect(middle.swish).toBe(0);
      } else {
        expect(middle.extension).toBeGreaterThan(early.extension);
        expect(early.swish).toBeGreaterThan(0);
        expect(middle.swish).toBeLessThan(0);
      }
      expect(await felt()).toBeGreaterThan(30);
      expect(await sounds()).toEqual(['box-tap']);
      await advance(page, 400);
      expect((await boxTailState(page)).visible).toBe(false);
      expect(await felt()).toBe(0);
      expect(await sounds()).toEqual(['box-tap', 'box-tail-end']);

      await tapBox();
      await advance(page, 120);
      expect((await boxTailState(page)).visible).toBe(true);
      expect(await sounds()).toEqual(['box-tap', 'box-tail-end', 'box-tap']);
      expect(problems).toEqual([]);
    });
  }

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

  test('lets the child roll the yarn while its silent invitation rocks it', async ({ page }) => {
    await hideSoundExport(page);
    const canvas = await openGame(page, viewport, { stepped: true });
    const view = artView(viewport);
    await expectRoomDrawn(page, canvas, view);
    await observeYarnHints(page);
    const yarn = () =>
      page.evaluate(() => {
        const ball = window.capturedGame?.scene.getScene('Room')?.children.getByName('yarn');
        return ball && { x: ball.x, y: ball.y, angle: ball.angle };
      });
    const start = await yarn();
    // Let the idle stretch pass with drawing off. Sample a frame near the
    // start of the short rock so the tap still lands during the motion.
    await advanceToFreePlay(page, YARN_INVITE_IDLE_MS - 120);
    expect(await page.evaluate(() => window.e2eYarnHints?.rock)).toBe(-1);
    await advanceToFreePlay(page, YARN_INVITE_IDLE_MS + 120);
    const rocking = await yarn();
    expect(Math.abs(rocking?.angle ?? 0)).toBeGreaterThan(1);
    expect(rocking).toMatchObject({ x: start?.x, y: start?.y });
    await tapArt(page, canvas, view, Probe.yarnTop);
    expect(
      await page.evaluate(() => {
        const room = window.capturedGame?.scene.getScene('Room');
        return room?.cats?.find((cat) => cat.name === room.active)?.cheering;
      }),
    ).toBe(true);
    await advance(page, 1_000);
    expect((await yarn())?.y).toBeGreaterThan((start?.y ?? Infinity) + 60);
    await advance(page, YARN_INVITE_GAP_MS * 2);
    expect(await page.evaluate(() => window.e2eYarnHints?.look)).toBe(-1);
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
const HELENKA_IN = 12_000 + FREE_PLAY_STRETCH.quiet;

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
    // The child has picked a cat and played: free play holds its quiet time first.
    await advance(page, 2_600 + FREE_PLAY_STRETCH.quiet);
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
    // The child has picked a cat and played: free play holds its quiet time first.
    await advance(page, 2_180 + FREE_PLAY_STRETCH.quiet);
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
    // the air; her tap comes 1.76 s of game time after the first, exactly, as
    // game time follows the test's clock, see pauseClock): she waits for her
    // turn, and her tap keeps the sill run going. She climbs only when Naval has arrived,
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
    await captureGame(page);
    const viewport = viewports[2] ?? { width: 1280, height: 800 };
    const problems = watchErrors(page);
    const canvas = await openGame(page, viewport, { stepped: true });
    const view = artView(viewport);
    const look = framed(page, canvas, view);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);
    // Timed from the start of free play: the wake-up ran before the clock
    // stopped, free play's first moments too.
    await advanceToFreePlay(page, 50_000);
    expect(await helenkaThere(look)).toBe(0);
    await advanceToFreePlay(page, 60_000 + HELENKA_IN);
    expect(await helenkaThere(look)).toBeGreaterThan(30);

    expect(problems).toEqual([]);
  });

  test('counts only time the page is shown: a hidden tab brings nobody', async ({ page }) => {
    await captureGame(page);
    const viewport = viewports[2] ?? { width: 1280, height: 800 };
    const problems = watchErrors(page);
    const canvas = await openGame(page, viewport, { stepped: true });
    const view = artView(viewport);
    const look = framed(page, canvas, view);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);
    await advanceToFreePlay(page, 5_000);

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
    // Keep the walk's start independent of real-time narration decoding.
    await hideSoundExport(page);
    const viewport = viewports[2] ?? { width: 1280, height: 800 };
    const problems = watchErrors(page);
    const canvas = await openGame(page, viewport, { stepped: true });
    const view = artView(viewport);
    const look = framed(page, canvas, view);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);

    // She is let in (door 0.9 s, then a walk of about 6 s from the right
    // edge); Naval is sent to the far right a little later (about 2.5 s).
    // (After free play's quiet time: the child has picked a cat and played.)
    await playThree(page, canvas, view);
    await advance(page, 2_500 + FREE_PLAY_STRETCH.quiet);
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

    // Shown again: both go on from where they were (one frame later; the
    // first frame after showing may be a longer one, by load, but never the
    // hidden 10 s, which would be hundreds of units)...
    await setPageHidden(page, false);
    await advance(page, 0);
    const back = await where();
    expect(Math.abs(back.helenka.x - before.helenka.x)).toBeLessThan(30);
    expect(Math.abs(back.naval.x - before.naval.x)).toBeLessThan(30);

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

/** The red of the glasses' frame and temple arm (art/room/props/glasses.svg, glasses-peek.svg). */
const isGlassesRed = (c: Rgb): boolean => colorDistance(c, rgb(0xd74638)) < NEAR + 12;
/** Misia's amber eyes (#f2bb61; red about 220 through the morning's dim light). */
const isMisiaEye = (c: Rgb): boolean =>
  c.r > 205 && c.g > 150 && c.g < 215 && c.b > 60 && c.b < 145 && c.r - c.b > 100;
/** The basket's weave (art/room/props/basket.svg). */
const isBasket = (c: Rgb): boolean => colorDistance(c, rgb(0xc99c63)) < NEAR;

const GlassesProbe = {
  /** A tap near the dresser: its drawers, right of Mrs Helenka. */
  dresser: { x: 1450, y: 430 },
  /** The gap under the dresser where the glasses lie (layout.json `glasses`). */
  gap: { x: 1262, y: 647, width: 158, height: 71 },
  /** The part of the gap the basket hides until Naval pushes it aside. */
  behindBasket: { x: 1360, y: 650, width: 58, height: 66 },
  /** Where only the pushed-aside basket stands (layout.json `basket`, sunny position). */
  basketAside: { x: 1525, y: 620, width: 90, height: 90 },
  /**
   * The free end of the temple arm peeking out (layout.json `glasses-peek`
   * starts at x 1284; its other end goes behind the basket), clear of Mrs
   * Helenka in every pose of her search.
   */
  peekEnd: { x: 1276, y: 636, width: 28, height: 56 },
  /** Mrs Helenka's face where she stands at the dresser. */
  face: { x: 1150, y: 200, width: 200, height: 160 },
  /**
   * Floor left of the cats, clear of the yarn ball where playThree's tap
   * rolled it (526, 840), and Naval around there.
   */
  floorLeft: { x: 620, y: 770 },
  navalLeft: { x: 400, y: 560, width: 460, height: 260 },
  /** A floor tap onto Naval's push stance (pushStance: 1269, 736), and a cat there. */
  pushStance: { x: 1269, y: 736 },
  atPushStance: { x: 1240, y: 640, width: 60, height: 60 },
  /** Misia's head where she stands at her start, facing the dresser. */
  misiaHead: { x: 1060, y: 570, width: 90, height: 60 },
  /** Misia's head where she sits on the windowsill. */
  onSill: { x: 780, y: 260, width: 360, height: 200 },
  /** The floor right below a cat parked on the push stance: bare until it steps a row forward. */
  belowPushStance: { x: 1220, y: 750, width: 100, height: 40 },
  /**
   * Naval between his push stance (1269, 736) and where he steps away to
   * (about 989, 848): his fur there while he walks.
   */
  navalStepping: { x: 980, y: 620, width: 320, height: 230 },
  /** The floor band Naval walks along from his start towards the basket. */
  navalBand: { x: 560, y: 600, width: 900, height: 200 },
  /** Misia's body where she stands on the push stance. */
  misiaOnPushStance: { x: 1270, y: 680 },
  /** A floor tap right in front of the glasses, below the dresser zone (y 743). */
  inFrontOfGlasses: { x: 1290, y: 760 },
  /** Floor between the cats' starts, clear of the yarn ball, and Misia there. */
  floorMiddle: { x: 850, y: 850 },
  misiaMiddle: { x: 790, y: 770, width: 120, height: 60 },
  /** Misia where she hands the glasses over, right of Mrs Helenka's hand. */
  misiaHandOver: { x: 1345, y: 650, width: 90, height: 70 },
} as const;

/** Game time from a tap near the dresser until Naval has pushed the basket aside. */
const PUSH_DONE = 7_000;

/** Game time from the second tap until Mrs Helenka wears her glasses. */
const GLASSES_ON = 8_000;

/** Red of the glasses under the dresser, behind the basket and on her face, from one screenshot. */
async function glassesState(look: ReturnType<typeof framed>) {
  const [gap = 0, behindBasket = 0, face = 0, basketAside = 0] = await look([
    { area: GlassesProbe.gap, matches: isGlassesRed },
    { area: GlassesProbe.behindBasket, matches: isGlassesRed },
    { area: GlassesProbe.face, matches: isGlassesRed },
    { area: GlassesProbe.basketAside, matches: isBasket },
  ]);
  return { gap, behindBasket, face, basketAside };
}

/** Where the temple arm's free end is: its leftmost red, sampled every art unit. */
async function peekEndAt(page: Page, canvas: Locator, view: View): Promise<number> {
  const area = GlassesProbe.peekEnd;
  const points: { x: number; y: number }[] = [];
  for (let y = area.y; y < area.y + area.height; y += 1) {
    for (let x = area.x; x < area.x + area.width; x += 1) {
      points.push({ x, y });
    }
  }
  const colors = await colorsAt(page, canvas, view, points);
  const red = points.filter((_, index) => isGlassesRed(colors[index] ?? CLEAR));
  return Math.min(...red.map(({ x }) => x));
}

/** How many art points (every unit) of `area` pass `matches`, from one screenshot. */
async function countEvery(
  page: Page,
  canvas: Locator,
  view: View,
  area: View,
  matches: (color: Rgb) => boolean,
): Promise<number> {
  const points: { x: number; y: number }[] = [];
  for (let y = area.y; y < area.y + area.height; y += 1) {
    for (let x = area.x; x < area.x + area.width; x += 1) {
      points.push({ x, y });
    }
  }
  const colors = await colorsAt(page, canvas, view, points);
  return colors.filter(matches).length;
}

/** Misia's exported rig and poses, read as plain data (Node cannot import the JSON). */
const MISIA_DIR = new URL('../art/cats/export/misia/', import.meta.url);
const misiaJson = (file: string): unknown =>
  JSON.parse(readFileSync(new URL(file, MISIA_DIR), 'utf8'));
/** A member of a parsed JSON object, if there is one. */
function member(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
}

/** Misia's mouth anchor (rig.json `anchors.mouth`): its part and offset from that part's joint. */
const MOUTH = (() => {
  const anchor = member(member(misiaJson('rig.json'), 'anchors'), 'mouth');
  const part = member(anchor, 'part');
  const offset = member(anchor, 'offset');
  const [x, y] = Array.isArray(offset) ? offset : [];
  if (typeof part !== 'string' || typeof x !== 'number' || typeof y !== 'number') {
    throw new Error('misia has no mouth anchor');
  }
  return { part, offset: [x, y] as const };
})();

/** Misia's head angle in one of her poses (poses.json `rotate`, 0 when it does not turn). */
const MISIA_POSES = misiaJson('poses.json');
function misiaHeadIn(pose: string): number {
  const rotate = member(member(member(member(MISIA_POSES, pose), 'parts'), 'head'), 'rotate');
  return typeof rotate === 'number' ? rotate : 0;
}

/** The range of Misia's head angle over her carry poses (standing and both gait frames). */
const CARRY_HEAD = (() => {
  const angles = ['carry', 'carry-walk-a', 'carry-walk-b'].map(misiaHeadIn);
  return { min: Math.min(...angles), max: Math.max(...angles) };
})();

/** Misia's head angle as drawn now (RigView names her container `rig:misia`, its parts by id). */
async function misiaHeadAngle(page: Page): Promise<number> {
  return page.evaluate(() => {
    const find = (root: Shown, name: string): Shown | undefined => {
      for (const child of root.list ?? []) {
        const found = child.name === name ? child : find(child, name);
        if (found) {
          return found;
        }
      }
      return undefined;
    };
    const misia = window.capturedGame?.scene.getScene('Room')?.children.getByName('rig:misia');
    const head = misia && find(misia, 'head');
    if (!head) {
      throw new Error('no Misia head');
    }
    return head.angle;
  });
}

/**
 * The held glasses and Misia as drawn now, read from the scene's display list
 * (RigView names its containers `rig:<name>` and its parts by id).
 */
async function carryState(page: Page) {
  return page.evaluate(({ part, offset }) => {
    const room = window.capturedGame?.scene.getScene('Room');
    const find = (root: Shown, name: string): Shown | undefined => {
      for (const child of root.list ?? []) {
        const found = child.name === name ? child : find(child, name);
        if (found) {
          return found;
        }
      }
      return undefined;
    };
    const held = room?.children.getByName('glasses-held');
    const floor = room?.children.getByName('glasses');
    const misia = room?.children.getByName('rig:misia');
    const head = misia && find(misia, 'head');
    const anchorPart = misia && find(misia, part);
    if (!held || !floor || !misia || !head || !anchorPart) {
      throw new Error('scene 2 objects missing');
    }
    return {
      held: held.visible,
      floorGlasses: floor.visible,
      grip: { x: held.x, y: held.y },
      heldScaleX: held.scaleX,
      heldDepth: held.depth,
      mouth: anchorPart.getWorldTransformMatrix().transformPoint(offset[0], offset[1]),
      headAngle: head.angle,
      misiaScaleX: misia.scaleX,
      misiaDepth: misia.depth,
    };
  }, MOUTH);
}

/**
 * Misia carries the held glasses: shown, the floor ones gone, she is in a
 * carry pose and their grip lies on her mouth anchor, mirrored with her and
 * drawn in front of her.
 */
async function expectCarried(page: Page): Promise<void> {
  const state = await carryState(page);
  expect(state.held).toBe(true);
  expect(state.floorGlasses).toBe(false);
  expect(state.headAngle).toBeGreaterThanOrEqual(CARRY_HEAD.min - 0.5);
  expect(state.headAngle).toBeLessThanOrEqual(CARRY_HEAD.max + 0.5);
  expect(Math.hypot(state.grip.x - state.mouth.x, state.grip.y - state.mouth.y)).toBeLessThan(0.5);
  expect(Math.sign(state.heldScaleX)).toBe(Math.sign(state.misiaScaleX));
  expect(state.heldDepth).toBeGreaterThan(state.misiaDepth);
}

/** The held glasses' bounds and Misia's drawn bounds, as the renderer has them now. */
async function handState(page: Page) {
  return page.evaluate(() => {
    const room = window.capturedGame?.scene.getScene('Room');
    const held = room?.children.getByName('glasses-held');
    const misia = room?.children.getByName('rig:misia');
    if (!held || !misia) {
      throw new Error('scene 2 objects missing');
    }
    const g = held.getBounds();
    const m = misia.getBounds();
    return {
      held: held.visible,
      glasses: { x: g.x, y: g.y, width: g.width, height: g.height },
      misia: { x: m.x, y: m.y, width: m.width, height: m.height },
    };
  });
}

/**
 * In one read: whether Mrs Helenka wears her glasses, the glasses in her hand
 * and Misia (see {@link handState}), and whether the story's turn holds.
 */
async function putOnStep(page: Page) {
  return page.evaluate(() => {
    const room = window.capturedGame?.scene.getScene('Room');
    const held = room?.children.getByName('glasses-held');
    const misia = room?.children.getByName('rig:misia');
    if (!held || !misia) {
      throw new Error('scene 2 objects missing');
    }
    const g = held.getBounds();
    const m = misia.getBounds();
    return {
      wears: room?.helenka?.wearing === true,
      storyTurn: room?.storyTurn === true,
      hand: {
        held: held.visible,
        glasses: { x: g.x, y: g.y, width: g.width, height: g.height },
        misia: { x: m.x, y: m.y, width: m.width, height: m.height },
      },
    };
  });
}

/** A cat's ground point as drawn now (RigView names its container `rig:<name>`). */
async function groundOf(page: Page, name: 'naval' | 'misia') {
  return page.evaluate((cat) => {
    const rig = window.capturedGame?.scene.getScene('Room')?.children.getByName(`rig:${cat}`);
    return rig ? { x: rig.x, y: rig.y } : { x: NaN, y: NaN };
  }, name);
}

/** A cat's state, its kept movement tap's number and the scene's last tap number. */
async function turnState(page: Page, name: 'naval' | 'misia') {
  return page.evaluate((cat) => {
    const scene = window.capturedGame?.scene.getScene('Room');
    const actor = scene?.cats?.find((candidate) => candidate.name === cat);
    return {
      activity: actor?.activity,
      perch: actor?.perch,
      target: actor?.target ? { x: actor.target.x, y: actor.target.y } : undefined,
      queued: scene?.waiting?.intents.get(cat)?.seq,
      tapSeq: scene?.tapSeq ?? -1,
      storyTurn: scene?.storyTurn === true,
    };
  }, name);
}

type TurnState = Awaited<ReturnType<typeof turnState>>;

/** In one read: whether the story's turn holds, and how many sound events the game has dispatched. */
async function turnStep(page: Page): Promise<{ storyTurn: boolean; events: number }> {
  return page.evaluate(() => {
    const events: unknown = Reflect.get(window, 'e2eSoundEvents');
    return {
      storyTurn: window.capturedGame?.scene.getScene('Room')?.storyTurn === true,
      events: Array.isArray(events) ? events.length : 0,
    };
  });
}

/** Steps the stopped clock frame by frame until `check` passes (at most `frames` frames). */
async function untilState(
  page: Page,
  name: 'naval' | 'misia',
  check: (state: TurnState) => boolean,
  frames = 600,
): Promise<TurnState> {
  let state = await turnState(page, name);
  for (let frame = 0; frame < frames && !check(state); frame++) {
    // oxlint-disable-next-line no-await-in-loop -- frame by frame on the stopped clock
    await advance(page, 16);
    // oxlint-disable-next-line no-await-in-loop -- read after each frame
    state = await turnState(page, name);
  }
  expect(check(state)).toBe(true);
  return state;
}

/** Whether Mrs Helenka wears her glasses now. */
async function wears(page: Page): Promise<boolean> {
  return page.evaluate(
    () => window.capturedGame?.scene.getScene('Room')?.helenka?.wearing === true,
  );
}

/** The sound events the game dispatched so far (the test hook's record). */
async function soundEvents(page: Page): Promise<{ type: string; cat: string | undefined }[]> {
  return page.evaluate(() => {
    const events: unknown = Reflect.get(window, 'e2eSoundEvents');
    return Array.isArray(events)
      ? events.map((event: unknown) => ({
          type: String(Reflect.get(Object(event), 'type')),
          cat: (() => {
            const cat: unknown = Reflect.get(Object(event), 'cat');
            return typeof cat === 'string' ? cat : undefined;
          })(),
        }))
      : [];
  });
}

/** Lets time pass until the temple arm wiggles (the first hint). */
async function waitForWiggle(page: Page, canvas: Locator, view: View, resting: number) {
  await pollOnStoppedClock(page, async () => (await peekEndAt(page, canvas, view)) !== resting);
}

/** Opens the room on the stepped clock and lets Mrs Helenka in: scene 2 is on. */
async function openAtGlasses(
  page: Page,
  viewport: { width: number; height: number },
  path?: string,
) {
  const canvas = await openGame(page, viewport, { stepped: true, ...(path ? { path } : {}) });
  const view = artView(viewport);
  if (path === KITCHEN_PATH) {
    // The preview has a different shelf and door composition from the main room.
    await pauseClock(page);
    await expect
      .poll(async () => {
        await page.clock.runFor(30);
        const [naval] = await colorsAt(page, canvas, view, [Probe.navalAsleep]);
        return (
          naval &&
          colorDistance(naval, Color.navalFur) < NEAR &&
          (await wakeState(page)).naval === 'sleeping'
        );
      }, FIRST_RENDER)
      .toBe(true);
    await pickSleepingCat(page, async () => tapArt(page, canvas, view, Probe.navalAsleep));
    await runUntilWakeUpOver(page);
  } else {
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);
  }
  await playThree(page, canvas, view);
  await advance(page, HELENKA_IN);
  return { canvas, view, look: framed(page, canvas, view) };
}

/** Each cat's activity, whether it stirs, and the active cat (scene 0). */
async function wakeState(page: Page) {
  return page.evaluate(() => {
    const scene = window.capturedGame?.scene.getScene('Room');
    const of = (name: string) => scene?.cats?.find((cat) => cat.name === name);
    return {
      naval: of('naval')?.activity ?? '',
      misia: of('misia')?.activity ?? '',
      navalStirs: of('naval')?.stirring === true,
      misiaStirs: of('misia')?.stirring === true,
      active: scene?.active ?? '',
    };
  });
}

/**
 * The room's play time now: the wake-up's hints are timed from the story's
 * start at play time 0, and some of it passes before the clock is stopped.
 */
async function playTime(page: Page): Promise<number> {
  return page.evaluate(
    () => window.capturedGame?.scene.getScene('Room')?.playClock?.now() ?? Number.NaN,
  );
}

/** The narrator's line the wake-up asks for now (its pick line, say), if any. */
async function askedLine(page: Page): Promise<string | null> {
  return page.evaluate(
    () => window.capturedGame?.scene.getScene('Room')?.story?.beats[0]?.lines?.current() ?? null,
  );
}

/** The narrator's lines the game has asked the engine to play, in order. */
async function narratorPlayed(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const events: unknown = Reflect.get(window, 'e2eSoundEvents');
    return Array.isArray(events)
      ? events
          .filter((event: unknown) => Reflect.get(Object(event), 'type') === 'narrator')
          .map((event: unknown) => String(Reflect.get(Object(event), 'line')))
      : [];
  });
}

/** Resting, an idle twitch included. */
const restingActivity = (activity: string): boolean =>
  activity === 'idle' || activity === 'fidgeting';

/** Whether each cat is up and resting, and the active cat. */
function awakeAt(state: Awaited<ReturnType<typeof wakeState>>) {
  return {
    naval: restingActivity(state.naval),
    misia: restingActivity(state.misia),
    active: state.active,
  };
}

/** A cat's vertical scale as drawn now (its container `rig:<name>`): its breathing. */
async function scaleYOf(page: Page, name: 'naval' | 'misia'): Promise<number> {
  return page.evaluate(
    (cat) =>
      window.capturedGame?.scene.getScene('Room')?.children.getByName(`rig:${cat}`)?.scaleY ?? NaN,
    name,
  );
}

/** Which motion a sleeping cat makes now: an ear twitch, its answer, or none. */
async function sleepMotionOf(page: Page, name: 'naval' | 'misia'): Promise<string> {
  return page.evaluate(
    (cat) =>
      window.capturedGame?.scene.getScene('Room')?.cats?.find((each) => each.name === cat)
        ?.sleepMotionKind ?? 'none',
    name,
  );
}

/** Opens the room on the stepped clock with the cats still asleep (scene 0). */
/**
 * Longest play time the room may have run when {@link openAsleep} returns:
 * far below the first hint, so every wake-up phase is still ahead.
 */
const OPEN_PLAY_TIME_MAX = 1_000;

/**
 * Opens the room with both cats asleep (scene 0) on a clock stopped before
 * the room ran: the art loads in real time, but play time passes only in
 * the steps taken until the first picture, however slow the machine.
 */
async function openAsleep(page: Page, viewport: { width: number; height: number }) {
  await captureGame(page);
  const canvas = await openGame(page, viewport, { stepped: true, pausedEarly: true });
  const view = artView(viewport);
  await expect
    .poll(async () => {
      const [naval] = await colorsAt(page, canvas, view, [Probe.navalAsleep]);
      const distance = naval ? colorDistance(naval, Color.navalFur) : 255;
      if (distance >= NEAR) {
        await page.clock.runFor(50);
      }
      return distance;
    }, FIRST_RENDER)
    .toBeLessThan(NEAR);
  expect(await playTime(page)).toBeLessThan(OPEN_PLAY_TIME_MAX);
  return { canvas, view, look: framed(page, canvas, view) };
}

/**
 * Lets game time pass until the story has run `storyTime` ms since the room
 * opened (play time; the wake-up's hints are timed from it), however much
 * passed before the clock stopped. Fails, rather than skips, if that moment
 * is already past.
 */
async function advanceTo(page: Page, storyTime: number): Promise<void> {
  const now = await playTime(page);
  expect(now, `story time ${now} ms is already past ${storyTime} ms`).toBeLessThanOrEqual(
    storyTime,
  );
  await advance(page, storyTime - now);
}

/** Play time since free play began (Mrs Helenka's latest entrance is timed from it). */
async function freePlayTime(page: Page): Promise<number> {
  return page.evaluate(() => {
    const scene = window.capturedGame?.scene.getScene('Room');
    const start = scene?.story?.beats[1]?.start;
    return (scene?.playClock?.now() ?? Number.NaN) - (start ?? Number.NaN);
  });
}

/** Lets game time pass until free play has run `time` ms ({@link advanceTo} for free play). */
async function advanceToFreePlay(page: Page, time: number): Promise<void> {
  const now = await freePlayTime(page);
  expect(now, `free play time ${now} ms is already past ${time} ms`).toBeLessThanOrEqual(time);
  await advance(page, time - now);
}

test.describe('scene 0: the wake-up', () => {
  const viewport = viewports[2] ?? { width: 1280, height: 800 };

  test('opens with both cats asleep on the rug, breathing', async ({ page }) => {
    const problems = watchErrors(page);
    const { canvas, view, look } = await openAsleep(page, viewport);
    expect(await wakeState(page)).toMatchObject({ naval: 'sleeping', misia: 'sleeping' });
    expect(await catsAwake(page, canvas, view)).toBe(false);
    const [misia = 0] = await look([{ area: Probe.misiaStart, matches: isDark }]);
    expect(misia).toBeGreaterThan(10);
    // They breathe: their bodies swell and ease again.
    const scales: number[] = [];
    for (let i = 0; i < 6; i++) {
      // oxlint-disable-next-line no-await-in-loop -- one sample per step of the stopped clock
      await advance(page, 300);
      // oxlint-disable-next-line no-await-in-loop -- read after each step
      scales.push(Math.abs(await scaleYOf(page, 'naval')));
    }
    expect(Math.max(...scales) - Math.min(...scales)).toBeGreaterThan(0.005);
    // Nothing wakes them by itself before the first hint.
    await advanceTo(page, WakeTiming.firstHint - 200);
    expect(await wakeState(page)).toMatchObject({ naval: 'sleeping', misia: 'sleeping' });

    expect(problems).toEqual([]);
  });

  test('breathes not at all under reduced motion', async ({ page }) => {
    const problems = watchErrors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openAsleep(page, viewport);
    const scales: number[] = [];
    for (let i = 0; i < 4; i++) {
      // oxlint-disable-next-line no-await-in-loop -- one sample per step of the stopped clock
      await advance(page, 400);
      // oxlint-disable-next-line no-await-in-loop -- read after each step
      scales.push(Math.abs(await scaleYOf(page, 'naval')));
    }
    expect(scales.every((scale) => scale === 1)).toBe(true);

    expect(problems).toEqual([]);
  });

  for (const cat of ['naval', 'misia'] as const) {
    test(`a tap on ${cat} wakes it as the child's cat; the other follows, then free play`, async ({
      page,
    }) => {
      const problems = watchErrors(page);
      const { canvas, view } = await openAsleep(page, viewport);
      const other = cat === 'naval' ? 'misia' : 'naval';
      await pickSleepingCat(page, async () =>
        tapArt(page, canvas, view, cat === 'naval' ? Probe.navalAsleep : Probe.misiaAsleep),
      );
      await advance(page, 300);
      const waking = await wakeState(page);
      expect(waking[cat]).not.toBe('sleeping');
      expect(waking[other]).toBe('sleeping');
      expect(waking.active).toBe(cat);
      const events = await soundEvents(page);
      expect(events).toContainEqual({ type: 'wake', cat });
      expect(events).not.toContainEqual({ type: 'wake', cat: other });
      // The other wakes a moment later, without a line of its own.
      await advance(page, WakeTiming.otherWakes + 2_000);
      expect(await soundEvents(page)).toContainEqual({ type: 'wake', cat: other });
      expect(awakeAt(await wakeState(page))).toEqual({ naval: true, misia: true, active: cat });
      // A blink may close Naval's eyes for a frame: sampled until it is over.
      await pollOnStoppedClock(page, async () => catsAwake(page, canvas, view));
      // Free play: a floor tap walks the child's cat.
      const spot = cat === 'naval' ? Probe.floorRight : Probe.floorLeft;
      await tapArt(page, canvas, view, spot);
      await advance(page, 16);
      expect((await turnState(page, cat)).activity).toBe('walking');
      expect((await turnState(page, other)).activity).not.toBe('walking');

      expect(problems).toEqual([]);
    });
  }

  test('a tap elsewhere moves nothing: the nearest cat stirs, nothing walks or rolls', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    const { canvas, view, look } = await openAsleep(page, viewport);
    const countYarn = async () =>
      (await look([{ area: Probe.yarnAtStart, matches: isYarn }]))[0] ?? -1;
    const yarnBefore = await countYarn();
    const navalBefore = await groundOf(page, 'naval');
    // The yarn ball, the floor on Misia's side, the box: no toy answers.
    await tapArt(page, canvas, view, Probe.yarnTop);
    await advance(page, 100);
    expect((await wakeState(page)).navalStirs).toBe(true);
    await advance(page, 1_500);
    await tapArt(page, canvas, view, Probe.floorBelowMisia);
    await advance(page, 100);
    expect((await wakeState(page)).misiaStirs).toBe(true);
    await advance(page, 1_500);
    await tapArt(page, canvas, view, { x: 500, y: 560 });
    await advance(page, 2_000);
    expect(await wakeState(page)).toMatchObject({ naval: 'sleeping', misia: 'sleeping' });
    const played = (await soundEvents(page)).map((event) => event.type);
    for (const type of ['yarn-roll', 'box-tap', 'cup-fall', 'walk-start', 'cat-tap', 'wake']) {
      expect(played).not.toContain(type);
    }
    expect(await countYarn()).toBe(yarnBefore);
    expect(yarnBefore).toBeGreaterThan(10);
    expect(await groundOf(page, 'naval')).toEqual(navalBefore);

    expect(problems).toEqual([]);
  });

  test('lets the answer replace an ear twitch from a tap just before it', async ({ page }) => {
    const problems = watchErrors(page);
    const { canvas, view } = await openAsleep(page, viewport);
    // Just before the second hint, the child taps beside Misia, who answers.
    await advanceTo(page, WakeTiming.firstHint + WakeTiming.nextHint - 300);
    await tapArt(page, canvas, view, Probe.floorBelowMisia);
    await advance(page, 60);
    expect(await sleepMotionOf(page, 'misia')).toBe('stir');
    // The answer comes all the same: the stronger hint takes over.
    await advance(page, 400);
    expect(await sleepMotionOf(page, 'misia')).toBe('answer');

    expect(problems).toEqual([]);
  });

  test('keeps the wall above a cat getting up to the wall, before a new frame is drawn', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    const { canvas, view } = await openAsleep(page, viewport);
    await pickSleepingCat(page, async () => tapArt(page, canvas, view, Probe.navalAsleep));
    await advance(page, 200);
    // In one frame: a tap on sleeping Misia (she begins to get up) and one on
    // the bare wall above her, where she would stand (review case).
    await tapArt(page, canvas, view, Probe.misiaAsleep);
    await tapArt(page, canvas, view, { x: 1050, y: 580 });
    await advance(page, 16);
    expect((await wakeState(page)).active).toBe('naval');
    await advance(page, 3_000);
    expect((await wakeState(page)).active).toBe('naval');

    expect(problems).toEqual([]);
  });

  test('keeps the wall above a cat whose rise a tap cut short, until it is drawn upright', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    const { canvas, view } = await openAsleep(page, viewport);
    await pickSleepingCat(page, async () => tapArt(page, canvas, view, Probe.navalAsleep));
    // Free play: Misia gets up by herself a moment after Naval.
    await advance(page, WakeTiming.otherWakes + 200);
    expect(await soundEvents(page)).toContainEqual({ type: 'wake', cat: 'misia' });
    // In one frame (review case): a tap on Misia still getting up cuts her
    // rise short, a tap on Naval picks him again, and a tap on the bare wall
    // where her head will be once she stands picks nobody: she is still
    // drawn low.
    await tapArt(page, canvas, view, Probe.misiaAsleep);
    await tapArt(page, canvas, view, Probe.navalTorso);
    await tapArt(page, canvas, view, { x: 1050, y: 580 });
    await advance(page, 16);
    expect((await wakeState(page)).active).toBe('naval');
    await advance(page, 3_000);
    expect((await wakeState(page)).active).toBe('naval');

    expect(problems).toEqual([]);
  });

  test("names the picked cat when the sound index arrives late, inside the pick line's wait", async ({
    page,
  }) => {
    const problems = watchErrors(page);
    // The game's request for the index, made as it boots, is held back until
    // the test lets it through (review case: it arrives 8 s in, Naval is
    // picked at about 6 s); later requests (the test's own look at the
    // index) pass.
    const held: (() => Promise<void>)[] = [];
    let holding = true;
    await page.route(SOUND_INDEX_REQUESTS, async (route) => {
      if (holding) {
        held.push(async () => route.fallback());
        return;
      }
      await route.fallback();
    });
    await recordSoundStarts(page);
    const { canvas, view } = await openAsleep(page, viewport);
    holding = false;
    // Only an export whose index holds the pick line can name Naval.
    const files = await exportedCueFiles(page, ['n-pick-naval']);
    test.skip(!files?.length, 'a build without the exported pick line speaks none');
    const lengths = await decodedLengths(page, files ?? []);
    await advanceTo(page, 6_000);
    // The index is late past its short wait: this first tap picks Naval at
    // once (no touch is held for a greeting that could not start soon).
    await tapArt(page, canvas, view, Probe.navalAsleep);
    expect(await wakeProgress(page)).toEqual({ stage: 'waking', held: false });
    await advance(page, 100);
    expect(await askedLine(page)).toBe('pick-naval');
    // Free play begins on time: the story never waits for the line.
    await advance(page, WakeTiming.otherWakes + 200);
    expect(await soundEvents(page)).toContainEqual({ type: 'wake', cat: 'misia' });
    expect(await askedLine(page)).toBe('pick-naval');
    expect(await narratorPlayed(page)).toEqual([]);
    // 8 s in: the index arrives, and the narrator names Naval.
    await advanceTo(page, 8_000);
    await Promise.all(held.splice(0).map(async (release) => release()));
    expect(await startedOneOf(page, lengths)).toBe(false);
    await pollOnStoppedClock(page, async () => (await narratorPlayed(page)).includes('pick-naval'));
    expect(await narratorPlayed(page)).toEqual(['pick-naval']);
    // Its buffer really starts playing (audio runs in real time, so game
    // time passes in steps while it does).
    await pollOnStoppedClock(page, async () => startedOneOf(page, lengths));

    expect(problems).toEqual([]);
  });

  test('skips the pick line at once when the index request finished without an index', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    // A host that answers the missing index with its page (or, in a build
    // without the export, no request at all): the line can never be heard.
    const { canvas, view } = await openAsleepWithoutSound(page, viewport);
    // With no sound to unlock, the very first tap picks Naval at once.
    await tapArt(page, canvas, view, Probe.navalAsleep);
    expect(await wakeProgress(page)).toEqual({ stage: 'waking', held: false });
    expect((await wakeState(page)).active).toBe('naval');
    // Skipped well inside the short index wait: nothing waits on it in CI.
    const skippedWithin = async (left: number): Promise<boolean> => {
      if ((await askedLine(page)) === null) {
        return true;
      }
      if (left <= 0) {
        return false;
      }
      await advance(page, 100);
      return skippedWithin(left - 100);
    };
    expect(await skippedWithin(INDEX_WAIT - 1_000)).toBe(true);
    expect(await narratorPlayed(page)).toEqual([]);

    expect(problems).toEqual([]);
  });

  test('leaves the wall above a sleeping cat to the wall: nobody wakes', async ({ page }) => {
    const problems = watchErrors(page);
    const { canvas, view } = await openAsleep(page, viewport);
    // Where Misia's head is once she stands (review case): bare wall while
    // she lies asleep, so no cat is picked.
    await tapArt(page, canvas, view, { x: 1050, y: 580 });
    await advance(page, 2_000);
    expect(await wakeState(page)).toMatchObject({ naval: 'sleeping', misia: 'sleeping' });
    expect((await soundEvents(page)).map((event) => event.type)).not.toContain('wake');

    expect(problems).toEqual([]);
  });

  test("starts by itself with no tap: Naval wakes as the child's cat, then Misia", async ({
    page,
  }) => {
    const problems = watchErrors(page);
    const { canvas, view } = await openAsleep(page, viewport);
    // A cat stirs first (the first hint): Naval, as asleep only Misia's
    // head (curled back, looking left) looks towards the other cat.
    await advanceTo(page, WakeTiming.firstHint + 100);
    expect((await wakeState(page)).navalStirs).toBe(true);
    // Then the other cat answers (the second hint): Misia lifts her head
    // towards him.
    await advanceTo(page, WakeTiming.firstHint + WakeTiming.nextHint + 100);
    expect(await wakeState(page)).toMatchObject({ navalStirs: false, misiaStirs: true });
    // Up to the shortest self-start, both sleep on.
    await advanceTo(page, shortestWakeWait() - 600);
    expect(await wakeState(page)).toMatchObject({ naval: 'sleeping', misia: 'sleeping' });
    // By the longest, Naval has woken as the child's cat, then Misia.
    await advanceTo(page, longestWakeWait() + WakeTiming.otherWakes + 1_900);
    const wakes = (await soundEvents(page)).filter((event) => event.type === 'wake');
    expect(wakes).toEqual([
      { type: 'wake', cat: 'naval' },
      { type: 'wake', cat: 'misia' },
    ]);
    expect(awakeAt(await wakeState(page))).toEqual({ naval: true, misia: true, active: 'naval' });
    // A blink may close Naval's eyes for a frame: sampled until it is over.
    await pollOnStoppedClock(page, async () => catsAwake(page, canvas, view));

    expect(problems).toEqual([]);
  });
});

test('takes a host that answers the missing audio index with its page for a build without sound', async ({
  page,
}) => {
  // Hidden from the whole context, the worker included: a page route never
  // sees a request the worker answers from its cache, and once the worker
  // controls the page (its install may finish while the game opens), it
  // would serve the real index the build precached. Through the context
  // route the worker's install meets the host's page too, as on such a
  // host, so it never installs.
  await hideSoundExport(page.context());
  await openGame(page, viewports[2] ?? { width: 1280, height: 800 });
  expect(await exportedCueFiles(page, ['n-pick-naval'])).toBeNull();
});

/** The narrator's lines followed through scenes 0–2 (NARRATOR in src/sound/cues.ts). */
const NARRATOR_CUES = ['n-wake', 'n-pick-naval', 'n-pick-misia', 'n-hint-glasses'] as const;

/**
 * How long each exported take of every narrator line is, decoded from the
 * build; null (the test skips) in a build without them all.
 */
async function narratorLengths(
  page: Page,
): Promise<Record<(typeof NARRATOR_CUES)[number], number[]> | null> {
  const lengths = await Promise.all(
    NARRATOR_CUES.map(async (cue) => {
      const files = await exportedCueFiles(page, [cue]);
      return files?.length ? decodedLengths(page, files) : null;
    }),
  );
  const [wake, pickNaval, pickMisia, hintGlasses] = lengths;
  if (!wake || !pickNaval || !pickMisia || !hintGlasses) {
    return null;
  }
  return {
    'n-wake': wake,
    'n-pick-naval': pickNaval,
    'n-pick-misia': pickMisia,
    'n-hint-glasses': hintGlasses,
  };
}

/** Lets game time pass (see pollOnStoppedClock) until a buffer of `lengths` has started; returns its start. */
async function untilStarted(page: Page, lengths: readonly number[]): Promise<SoundStart> {
  await pollOnStoppedClock(page, async () => (await soundStartsOf(page, lengths)).length > 0);
  const [first] = await soundStartsOf(page, lengths);
  if (!first) {
    throw new Error('no start logged');
  }
  return first;
}

/** Lets game time pass until a buffer that started (`start`) has played to its end on the audio clock. */
async function untilEnded(page: Page, start: SoundStart): Promise<void> {
  await pollOnStoppedClock(page, async () => (await audioClock(page)) >= start.at + start.duration);
}

/** Notes when a narrator line started (play time and audio clock) as an annotation of the test. */
function logStart(name: string, start: SoundStart): void {
  test.info().annotations.push({
    type: 'narrator',
    description: `${name}: started at play time ${start.game?.toFixed(0) ?? '?'} ms, audio clock ${start.at.toFixed(2)} s`,
  });
}

test.describe("the narrator's lines in the order a child meets them (with sound)", () => {
  const viewport = viewports[2] ?? { width: 1280, height: 800 };

  test('a tap on Mrs Helenka brings forward the spoken clue about the glasses', async ({
    page,
  }) => {
    await recordSoundStarts(page);
    const { canvas, view } = await openAtGlasses(page, viewport);
    const lengths = await narratorLengths(page);
    test.skip(lengths === null, 'a build without the exported narrator lines speaks none');
    if (!lengths) {
      return;
    }
    expect(await narratorPlayed(page)).not.toContain('glasses');
    const tappedAt = await playTime(page);
    const dress = { x: 1195, y: 550 };
    await tapArt(page, canvas, view, dress);
    await tapArt(page, canvas, view, dress);
    const hint = await untilStarted(page, lengths['n-hint-glasses']);
    expect(hint.game ?? Infinity).toBeLessThan(tappedAt + 10_000);
    expect((await narratorPlayed(page)).filter((line) => line === 'glasses')).toHaveLength(1);
  });

  test('speaks one invitation after the yarn rocks and the other cat looks', async ({ page }) => {
    await recordSoundStarts(page);
    const { canvas, view } = await openAsleep(page, viewport);
    const files = await exportedCueFiles(page, ['n-yarn-invite']);
    const lengths = await narratorLengths(page);
    test.skip(!files?.length || lengths === null, 'the build has no exported yarn invitation');
    if (!files?.length || !lengths) {
      return;
    }
    const invitation = await decodedLengths(page, files);
    await tapArt(page, canvas, view, Probe.navalAsleep);
    const greeting = await untilStarted(page, lengths['n-wake']);
    // Let audio finish while the stopped game clock gives the child time to listen.
    await expect
      .poll(() => audioClock(page))
      .toBeGreaterThanOrEqual(greeting.at + greeting.duration);
    await tapArt(page, canvas, view, Probe.navalAsleep);
    const pick = await untilStarted(page, lengths['n-pick-naval']);
    await expect.poll(() => audioClock(page)).toBeGreaterThanOrEqual(pick.at + pick.duration);
    await runUntilWakeUpOver(page);
    await observeYarnHints(page);
    expect(await soundStartsOf(page, invitation)).toEqual([]);
    const spoken = await untilStarted(page, invitation);
    const hints = await page.evaluate(() => window.e2eYarnHints);
    expect(hints?.rock).toBeGreaterThan(0);
    expect(hints?.look).toBeGreaterThanOrEqual(
      (hints?.rock ?? Infinity) + YARN_INVITE_GAP_MS - 100,
    );
    expect(spoken.game).toBeGreaterThanOrEqual(
      (hints?.look ?? Infinity) + YARN_INVITE_GAP_MS - 100,
    );
    expect(spoken.at).toBeGreaterThanOrEqual(pick.at + pick.duration - 0.01);
    await expect.poll(() => audioClock(page)).toBeGreaterThanOrEqual(spoken.at);
    expect(await audioClock(page)).toBeLessThan(spoken.at + spoken.duration);
    await tapArt(page, canvas, view, Probe.yarnTop);
    // The roll takes the invitation up without cutting the voice mid-sentence.
    await expect.poll(() => soundEndOf(page, spoken)).not.toBeNull();
    expect(await soundEndOf(page, spoken)).toBeGreaterThanOrEqual(
      spoken.at + spoken.duration - 0.05,
    );
    await advance(page, 16_000);
    expect(await soundStartsOf(page, invitation)).toHaveLength(1);
  });

  test('first touch on a cat: the greeting, a tap during it picks, then the pick line, then the glasses hint', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    await recordSoundStarts(page);
    const { canvas, view } = await openAsleep(page, viewport);
    const lengths = await narratorLengths(page);
    test.skip(lengths === null, 'a build without the exported narrator lines speaks none');
    if (!lengths) {
      return;
    }
    // The first touch, on sleeping Naval: it unlocks sound, Naval stirs,
    // nobody is picked, and the greeting starts.
    await tapArt(page, canvas, view, Probe.navalAsleep);
    expect(await wakeProgress(page)).toEqual({ stage: 'asleep', held: true });
    expect((await wakeState(page)).navalStirs).toBe(true);
    const greeting = await untilStarted(page, lengths['n-wake']);
    logStart('n-wake', greeting);
    expect(await wakeState(page)).toMatchObject({ naval: 'sleeping', misia: 'sleeping' });
    // A tap on Naval while the greeting still speaks picks him at once.
    expect(await audioClock(page)).toBeLessThan(greeting.at + greeting.duration);
    await tapArt(page, canvas, view, Probe.navalAsleep);
    expect((await wakeProgress(page)).stage).toBe('waking');
    expect((await wakeState(page)).active).toBe('naval');
    // His pick line starts once the greeting has ended, never over it.
    const pick = await untilStarted(page, lengths['n-pick-naval']);
    logStart('n-pick-naval', pick);
    expect(pick.at).toBeGreaterThanOrEqual(greeting.at + greeting.duration - 0.01);
    expect(await narratorPlayed(page)).toEqual(['wake', 'pick-naval']);
    await untilEnded(page, pick);
    await runUntilWakeUpOver(page);

    // Scene 1, then scene 2 with no tap near the dresser: the third hint is
    // the narrator's line.
    await playThree(page, canvas, view);
    await advance(page, HELENKA_IN + 25_000);
    const hint = await untilStarted(page, lengths['n-hint-glasses']);
    logStart('n-hint-glasses', hint);
    expect(await narratorPlayed(page)).toEqual(['wake', 'pick-naval', 'glasses']);

    expect(problems).toEqual([]);
  });

  test('first touch on the floor: the greeting; a cat tap after it picks, and the pick line follows at once', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    await recordSoundStarts(page);
    const { canvas, view } = await openAsleep(page, viewport);
    const lengths = await narratorLengths(page);
    test.skip(lengths === null, 'a build without the exported narrator lines speaks none');
    if (!lengths) {
      return;
    }
    await tapArt(page, canvas, view, Probe.floorBelowMisia);
    expect(await wakeProgress(page)).toEqual({ stage: 'asleep', held: true });
    const greeting = await untilStarted(page, lengths['n-wake']);
    logStart('n-wake', greeting);
    await untilEnded(page, greeting);
    expect(await wakeState(page)).toMatchObject({ naval: 'sleeping', misia: 'sleeping' });
    await tapArt(page, canvas, view, Probe.misiaAsleep);
    expect((await wakeState(page)).active).toBe('misia');
    const pick = await untilStarted(page, lengths['n-pick-misia']);
    logStart('n-pick-misia', pick);
    expect(await narratorPlayed(page)).toEqual(['wake', 'pick-misia']);

    expect(problems).toEqual([]);
  });

  test('a very early touch, before the sound index has arrived: the greeting comes with it', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    // The game's request for the index, made as it boots, is held back until
    // the test lets it through; later requests (the test's own) pass.
    const held: (() => Promise<void>)[] = [];
    let holding = true;
    await page.route(SOUND_INDEX_REQUESTS, async (route) => {
      if (holding) {
        held.push(async () => route.fallback());
        return;
      }
      await route.fallback();
    });
    await recordSoundStarts(page);
    const { canvas, view } = await openAsleep(page, viewport);
    holding = false;
    const lengths = await narratorLengths(page);
    test.skip(lengths === null, 'a build without the exported narrator lines speaks none');
    if (!lengths) {
      return;
    }
    // Well inside the short index wait: the touch is held for the greeting.
    expect(await playTime(page)).toBeLessThan(INDEX_WAIT - 3_000);
    await tapArt(page, canvas, view, Probe.navalAsleep);
    expect(await wakeProgress(page)).toEqual({ stage: 'asleep', held: true });
    await advance(page, 1_000);
    expect(await narratorPlayed(page)).toEqual([]);
    // The index arrives: the greeting starts, and a tap then picks Naval.
    await Promise.all(held.splice(0).map(async (release) => release()));
    const greeting = await untilStarted(page, lengths['n-wake']);
    logStart('n-wake', greeting);
    await tapArt(page, canvas, view, Probe.navalAsleep);
    expect((await wakeState(page)).active).toBe('naval');
    const pick = await untilStarted(page, lengths['n-pick-naval']);
    logStart('n-pick-naval', pick);
    expect(pick.at).toBeGreaterThanOrEqual(greeting.at + greeting.duration - 0.01);

    expect(problems).toEqual([]);
  });
});

test.describe('a slow recording during fast morning play', () => {
  test.use({ hasTouch: true, serviceWorkers: 'block' });

  test('the chosen cat is heard as the story goes on to Helenka', async ({ page }) => {
    const problems = watchErrors(page);
    let releasePick: (() => Promise<void>) | undefined;
    await page.route(/\/audio\/n-wake\.[^/]+\.mp3$/, async (route) => {
      await delay(4_900);
      await route.fallback();
    });
    await page.route(/\/audio\/n-pick-naval\.[^/]+\.mp3$/, (route) => {
      releasePick = async () => route.fallback();
    });
    await recordSoundStarts(page);
    const viewport = viewports[2] ?? { width: 1280, height: 800 };
    const { canvas, view } = await openAsleep(page, viewport);
    const wakeFiles = await exportedCueFiles(page, ['n-wake']);
    const pickFiles = await exportedCueFiles(page, ['n-pick-naval']);
    test.skip(
      !wakeFiles?.length || !pickFiles?.length,
      'the build has no exported wake and pick MP3s',
    );
    if (!wakeFiles?.length || !pickFiles?.length) {
      return;
    }
    // Measure the real recordings without releasing the game's preloads.
    const wakeLengths = await decodedLengths(
      page,
      wakeFiles.map((file) => `${file}?probe`),
    );
    const pickLengths = await decodedLengths(
      page,
      pickFiles.map((file) => `${file}?probe`),
    );

    await touchArt(page, canvas, view, Probe.navalAsleep);
    expect(await wakeProgress(page)).toMatchObject({ stage: 'asleep', held: true });
    await touchArt(page, canvas, view, Probe.navalAsleep);
    expect(await wakeProgress(page)).toMatchObject({ stage: 'waking' });
    await touchArt(page, canvas, view, Probe.misiaAsleep);
    await page.clock.resume();
    await expect.poll(async () => (await roomEntry(page)).beat).toBe(1);
    await touchArt(page, canvas, view, Probe.yarnTop);
    await touchArt(page, canvas, view, { x: 500, y: 560 });
    await touchArt(page, canvas, view, { x: 577, y: 303 });

    await expect
      .poll(async () => narratorPlayed(page), { timeout: 15_000 })
      .toContain('pick-naval');
    await delay(4_900);
    expect((await roomEntry(page)).beat).toBe(1);
    if (!releasePick) {
      throw new Error('the chosen-cat preload was not held');
    }
    await releasePick();
    await expect
      .poll(async () => (await roomEntry(page)).beat, { timeout: 35_000 })
      .toBeGreaterThanOrEqual(3);
    const [greeting] = await soundStartsOf(page, wakeLengths);
    const [pick] = await soundStartsOf(page, pickLengths);
    expect(greeting).toBeDefined();
    expect(pick).toBeDefined();
    if (greeting && pick) {
      expect(pick.at).toBeGreaterThanOrEqual(greeting.at + greeting.duration - 0.01);
    }
    expect((await wakeState(page)).active).toBe('naval');
    expect(problems).toEqual([]);
  });
});

/**
 * The wake-up's view of sound: its last answer to a narrator's ask, and the
 * greeting's availability at this very moment (its `soundNow`).
 */
async function wakeSound(page: Page): Promise<{ answer: string; now: string }> {
  return page.evaluate(() => {
    const wake: unknown = window.capturedGame?.scene.getScene('Room')?.story?.beats[0];
    const soundNow: unknown = Reflect.get(Object(wake), 'soundNow');
    const sound: unknown =
      typeof soundNow === 'function' ? Reflect.apply(soundNow, wake, []) : undefined;
    return {
      answer: String(Reflect.get(Object(wake), 'answer')),
      now: String(Reflect.get(Object(sound), 'availability')),
    };
  });
}

/**
 * Opens the room asleep in a game whose sound export is hidden
 * (hideSoundExport). In a build with the export, the game asks for the index
 * as it boots and only its answer (the page) tells it there is none: waited
 * for, so a first tap never comes while sound may still look locked.
 */
async function openAsleepWithoutSound(page: Page, viewport: { width: number; height: number }) {
  await hideSoundExport(page);
  const opened = await openAsleep(page, viewport);
  // No game time passes: no new ask is made.
  await expect.poll(async () => (await wakeSound(page)).now).toBe('never');
  return opened;
}

test('holds the mouse press that unlocks audio for the greeting, though the last ask found the index late', async ({
  page,
}) => {
  const problems = watchErrors(page);
  // The game's request for the index is held back past its short wait, so
  // the narrator's asks answer pending; it then arrives between two asks,
  // and the next press unlocks audio before the game hears its tap.
  const held: (() => Promise<void>)[] = [];
  let holding = true;
  await page.route(SOUND_INDEX_REQUESTS, async (route) => {
    if (holding) {
      held.push(async () => route.fallback());
      return;
    }
    await route.fallback();
  });
  await recordSoundStarts(page);
  const viewport = viewports[2] ?? { width: 1280, height: 800 };
  const { canvas, view } = await openAsleep(page, viewport);
  holding = false;
  const lengths = await narratorLengths(page);
  test.skip(lengths === null, 'a build without the exported narrator lines speaks none');
  if (!lengths) {
    return;
  }
  await advanceTo(page, INDEX_WAIT + 1_000);
  expect((await wakeSound(page)).answer).toBe('pending');
  await Promise.all(held.splice(0).map(async (release) => release()));
  // The index has arrived (no game time passes: no new ask is made).
  await expect.poll(async () => (await wakeSound(page)).now).toBe('locked');
  expect((await wakeSound(page)).answer).toBe('pending');
  await tapArt(page, canvas, view, Probe.navalAsleep);
  expect(await wakeProgress(page)).toEqual({ stage: 'asleep', held: true });
  const greeting = await untilStarted(page, lengths['n-wake']);
  logStart('n-wake (after a late index)', greeting);
  await tapArt(page, canvas, view, Probe.navalAsleep);
  expect((await wakeState(page)).active).toBe('naval');
  const pick = await untilStarted(page, lengths['n-pick-naval']);
  expect(pick.at).toBeGreaterThanOrEqual(greeting.at + greeting.duration - 0.01);

  expect(problems).toEqual([]);
});

test('picks a cat with the first tap when the index request fails between two asks', async ({
  page,
}) => {
  const problems = watchErrors(page);
  // The game's request for the index is held back, then made to fail just
  // before the tap, while the story still remembers sound as locked.
  let fail: (() => Promise<void>) | undefined;
  await page.route(SOUND_INDEX_REQUESTS, async (route) => {
    if (!fail) {
      fail = async () => route.fulfill({ status: 404, body: '' });
      return;
    }
    await route.fallback();
  });
  const viewport = viewports[2] ?? { width: 1280, height: 800 };
  const { canvas, view } = await openAsleep(page, viewport);
  test.skip(!fail, 'a build without the sound export asks for no index');
  expect(await wakeSound(page)).toEqual({ answer: 'locked', now: 'locked' });
  await fail?.();
  // The request has failed (no game time passes: no new ask is made).
  await expect.poll(async () => (await wakeSound(page)).now).toBe('never');
  expect((await wakeSound(page)).answer).toBe('locked');
  await tapArt(page, canvas, view, Probe.navalAsleep);
  expect(await wakeProgress(page)).toEqual({ stage: 'waking', held: false });
  expect((await wakeState(page)).active).toBe('naval');

  // Only the index request the test made fail reports itself.
  expect(problems.filter((problem) => !problem.includes('status of 404'))).toEqual([]);
});

test.describe('scene 0 on a touch screen', () => {
  // As 'on a touch screen': touch events on a phone. Audio starts only as
  // the first finger lifts, after the touch landed.
  const phone = viewports[1] ?? { width: 812, height: 375 };
  test.use({ hasTouch: true, isMobile: true, deviceScaleFactor: 3, viewport: phone });

  test('holds the very first touch on a cat for the greeting; the next touch picks, then the pick line', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    await recordSoundStarts(page);
    const { canvas, view } = await openAsleep(page, phone);
    const lengths = await narratorLengths(page);
    test.skip(lengths === null, 'a build without the exported narrator lines speaks none');
    if (!lengths) {
      return;
    }
    expect((await soundEvents(page)).map((event) => event.type)).not.toContain('unlock');
    await touchArt(page, canvas, view, Probe.navalAsleep);
    // Nobody is picked; the greeting's buffer really starts playing (audio
    // starts in real time, so game time passes in steps while it does).
    expect(await wakeProgress(page)).toEqual({ stage: 'asleep', held: true });
    const greeting = await untilStarted(page, lengths['n-wake']);
    logStart('n-wake (touch)', greeting);
    expect((await soundEvents(page)).map((event) => event.type)).toContain('unlock');
    expect(await wakeState(page)).toMatchObject({ naval: 'sleeping', misia: 'sleeping' });
    await touchArt(page, canvas, view, Probe.navalAsleep);
    expect((await wakeState(page)).active).toBe('naval');
    const pick = await untilStarted(page, lengths['n-pick-naval']);
    logStart('n-pick-naval (touch)', pick);
    expect(pick.at).toBeGreaterThanOrEqual(greeting.at + greeting.duration - 0.01);

    expect(problems).toEqual([]);
  });
});

test('picks a cat with the very first tap in a game without sound', async ({ page }) => {
  const problems = watchErrors(page);
  // A build without the export, or a host that answers the missing index
  // with its page: nothing to unlock, nothing to wait for.
  const viewport = viewports[2] ?? { width: 1280, height: 800 };
  const { canvas, view } = await openAsleepWithoutSound(page, viewport);
  await tapArt(page, canvas, view, Probe.misiaAsleep);
  expect(await wakeProgress(page)).toEqual({ stage: 'waking', held: false });
  expect((await wakeState(page)).active).toBe('misia');
  await runUntilWakeUpOver(page);
  expect(await narratorPlayed(page)).toEqual([]);

  expect(problems).toEqual([]);
});

test.describe('scene 2: the glasses', () => {
  const viewport = viewports[2] ?? { width: 1280, height: 800 };

  test('tapping Mrs Helenka without sound leaves the first visual clue in place', async ({
    page,
  }) => {
    await hideSoundExport(page);
    const { canvas, view } = await openAtGlasses(page, viewport);
    const still = await peekEndAt(page, canvas, view);
    const tappedAt = await playTime(page);
    await tapArt(page, canvas, view, { x: 1195, y: 550 });
    await waitForWiggle(page, canvas, view, still);
    expect(await playTime(page)).toBeLessThan(tappedAt + GlassesTiming.firstHint);
  });

  test('two taps near the dresser bring Mrs Helenka her glasses', async ({ page }) => {
    const problems = watchErrors(page);
    const { canvas, view, look } = await openAtGlasses(page, viewport);
    // The basket blocks the gap; only the temple arm peeks out.
    const blocked = await glassesState(look);
    const [misiaNotThere = 1] = await look([{ area: GlassesProbe.misiaHandOver, matches: isDark }]);
    expect(blocked.gap).toBeGreaterThan(50);
    expect(blocked.behindBasket).toBeLessThan(20);
    expect(blocked.face).toBe(0);

    // First tap: Naval walks over and pushes the basket aside.
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, 3_200);
    await advance(page, PUSH_DONE - 3_200);
    const open = await glassesState(look);
    expect(open.behindBasket).toBeGreaterThan(blocked.behindBasket + 20);
    expect(open.basketAside).toBeGreaterThan(blocked.basketAside * 3);
    expect(open.face).toBe(0);

    // Second tap: Misia reaches under, comes out with them and carries them
    // to her; she takes them and puts them on.
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, 1_500);
    await advance(page, 1_600);
    await advance(page, 900);
    await advance(page, GLASSES_ON - 4_000);
    const wearing = await glassesState(look);
    expect(wearing.gap).toBe(0);
    expect(wearing.face).toBeGreaterThan(30);
    // Misia brought them, though the child plays Naval: she stands where she
    // handed them over.
    const [misiaThere = 0] = await look([{ area: GlassesProbe.misiaHandOver, matches: isDark }]);
    expect(misiaThere).toBeGreaterThan(misiaNotThere + 20);

    // Free play goes on: Naval walks to the far right in front of her. (Scene
    // 3 has begun meanwhile: she walks off to stroke the cats, wearing them.)
    await tapArt(page, canvas, view, Probe.floorRight);
    await advance(page, WALK_DONE);
    const [navalThere = 0] = await look([{ area: Probe.navalThere, matches: isNavalFur }]);
    expect(navalThere).toBeGreaterThan(10);
    expect(await wears(page)).toBe(true);

    expect(problems).toEqual([]);
  });

  test('each cat does its own part when the child plays Misia', async ({ page }) => {
    const problems = watchErrors(page);
    const { canvas, view, look } = await openAtGlasses(page, viewport);
    // Misia is chosen, and sent away to the left.
    await tapArt(page, canvas, view, Probe.misiaTorso);
    await advance(page, 1_200);
    await tapArt(page, canvas, view, GlassesProbe.floorMiddle);
    await advance(page, WALK_DONE);
    const [atStart = 1] = await look([{ area: Probe.misiaStart, matches: isDark }]);
    expect(atStart).toBe(0);

    // Naval still pushes, though the child plays Misia; she stays where she is...
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, PUSH_DONE);
    expect((await glassesState(look)).behindBasket).toBeGreaterThan(30);
    const [misiaStayed = 0] = await look([{ area: GlassesProbe.misiaMiddle, matches: isDark }]);
    expect(misiaStayed).toBeGreaterThan(20);
    // ...and Misia, from the far left, fetches the glasses.
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, GLASSES_ON + 2_000);
    const end = await glassesState(look);
    expect(end.gap).toBe(0);
    // She wears them (scene 3 may have taken her away from the dresser).
    expect(await wears(page)).toBe(true);

    expect(problems).toEqual([]);
  });

  test('brings the glasses under reduced motion too', async ({ page }) => {
    const problems = watchErrors(page);
    // No decorative loops then, but every step of the story still happens.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const { canvas, view, look } = await openAtGlasses(page, viewport);
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, PUSH_DONE);
    expect((await glassesState(look)).behindBasket).toBeGreaterThan(30);
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, GLASSES_ON);
    const end = await glassesState(look);
    expect(end.gap).toBe(0);
    expect(end.face).toBeGreaterThan(30);

    expect(problems).toEqual([]);
  });

  for (const reduced of [false, true]) {
    test(`Misia carries the held glasses in her mouth${reduced ? ' under reduced motion' : ''}`, async ({
      page,
    }) => {
      const problems = watchErrors(page);
      if (reduced) {
        await page.emulateMedia({ reducedMotion: 'reduce' });
      }
      await captureGame(page);
      const { canvas, view } = await openAtGlasses(page, viewport);
      await tapArt(page, canvas, view, GlassesProbe.dresser);
      await advance(page, PUSH_DONE);
      await tapArt(page, canvas, view, GlassesProbe.dresser);
      // She takes them in her mouth under the dresser...
      await pollOnStoppedClock(page, async () => (await carryState(page)).held);
      // ...comes up into `carry` (one pose change), then goes on her way in
      // the carry gait.
      await advance(page, 300);
      await expectCarried(page);
      await advance(page, 400);
      await expectCarried(page);
      await advance(page, 400);
      await expectCarried(page);
      // Mrs Helenka takes them; Misia steps clear, and up to the moment she
      // puts them on, the glasses in her hand are uncovered.
      let last: Awaited<ReturnType<typeof handState>> | undefined;
      await expect
        .poll(async () => {
          const state = await handState(page);
          if (!state.held) {
            return true;
          }
          last = state;
          await advance(page, 50);
          return false;
        }, STEPPED_POLL)
        .toBe(true);
      expect(last).toBeDefined();
      if (last) {
        const { glasses, misia } = last;
        const apart =
          glasses.x >= misia.x + misia.width ||
          misia.x >= glasses.x + glasses.width ||
          glasses.y >= misia.y + misia.height ||
          misia.y >= glasses.y + glasses.height;
        expect(apart, JSON.stringify(last)).toBe(true);
      }

      expect(problems).toEqual([]);
    });
  }

  test('hands the glasses over on her hand side when the second tap finds her bent down', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    await captureGame(page);
    const { canvas, view } = await openAtGlasses(page, viewport);
    const helenkaFacing = async () =>
      page.evaluate(
        () =>
          window.capturedGame?.scene.getScene('Room')?.children.getByName('rig:helenka')?.scaleX ??
          0,
      );
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, PUSH_DONE);
    // Her search turns her to the room to bend down: the second tap comes then.
    await pollOnStoppedClock(page, async () => (await helenkaFacing()) < 0);
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    // The hand-over begins (the glasses leave Misia's mouth): Misia stands on
    // the side of the hand they go to.
    await pollOnStoppedClock(page, async () => {
      const state = await carryState(page);
      return (
        state.held && Math.hypot(state.grip.x - state.mouth.x, state.grip.y - state.mouth.y) > 3
      );
    });
    const misiaX = await page.evaluate(
      () => window.capturedGame?.scene.getScene('Room')?.children.getByName('rig:misia')?.x ?? 0,
    );
    expect(await helenkaFacing()).toBeGreaterThan(0);
    await advance(page, 600);
    const inHand = await carryState(page);
    expect(inHand.held).toBe(true);
    expect(misiaX).toBeGreaterThan(inHand.grip.x);
    await advance(page, GLASSES_ON);
    // She wears them (scene 3 may have taken her away from the dresser).
    expect(await wears(page)).toBe(true);

    expect(problems).toEqual([]);
  });

  test('answers taps during a step and skips nothing', async ({ page }) => {
    const problems = watchErrors(page);
    await captureGame(page);
    const { canvas, view, look } = await openAtGlasses(page, viewport);
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, 600);
    // While Naval is on his way: two more taps near the dresser, and a floor
    // tap to the left for him (he is the cat the child plays).
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, 300);
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, 300);
    await tapArt(page, canvas, view, GlassesProbe.floorLeft);
    await advance(page, PUSH_DONE);
    // He pushed the basket, nothing more: the glasses still lie there. The
    // floor tap waited for his step to end and then sent him to the left.
    await advance(page, 20_000);
    const open = await glassesState(look);
    expect(open.behindBasket).toBeGreaterThan(30);
    expect(open.face).toBe(0);
    const navalEnd = await page.evaluate(() => {
      const naval = window.capturedGame?.scene.getScene('Room')?.children.getByName('rig:naval');
      return naval ? { x: naval.x, y: naval.y } : undefined;
    });
    expect(
      Math.hypot(
        (navalEnd?.x ?? 0) - GlassesProbe.floorLeft.x,
        (navalEnd?.y ?? 0) - GlassesProbe.floorLeft.y,
      ),
    ).toBeLessThan(1);

    // The second step, with taps near the dresser while Misia is at it and
    // a floor tap that sends Naval, free again, to the far right meanwhile:
    // she still brings the glasses.
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, 800);
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, 400);
    await tapArt(page, canvas, view, Probe.floorRight);
    await advance(page, 400);
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, GLASSES_ON + WALK_DONE);
    const end = await glassesState(look);
    expect(end.gap).toBe(0);
    // She wears them (scene 3 may have taken her away from the dresser).
    expect(await wears(page)).toBe(true);

    expect(problems).toEqual([]);
  });

  test('asks the other cat to make room on a stance, and the step goes on', async ({ page }) => {
    const problems = watchErrors(page);
    const canvas = await openGame(page, viewport, { stepped: true });
    const view = artView(viewport);
    const look = framed(page, canvas, view);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);
    // Before Mrs Helenka comes, Misia is parked where Naval will push from.
    await tapArt(page, canvas, view, Probe.misiaTorso);
    await advance(page, 1_200);
    await tapArt(page, canvas, view, GlassesProbe.pushStance);
    await advance(page, WALK_DONE);
    const [parked = 0, below = 1] = await look([
      { area: GlassesProbe.atPushStance, matches: isDark },
      { area: GlassesProbe.belowPushStance, matches: isDark },
    ]);
    expect(parked).toBeGreaterThan(20);
    expect(below).toBe(0);
    await playThree(page, canvas, view);
    await advance(page, HELENKA_IN);

    // Naval's step: Misia walks out of the way first, then he pushes.
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, PUSH_DONE + 3_000);
    expect((await glassesState(look)).behindBasket).toBeGreaterThan(30);
    // She stepped a row forward to make room (one row is the spacing rule).
    const [stepped = 0] = await look([{ area: GlassesProbe.belowPushStance, matches: isDark }]);
    expect(stepped).toBeGreaterThan(20);

    // Naval is parked in front of the glasses; Misia's step moves him too.
    await tapArt(page, canvas, view, Probe.misiaTorso);
    await advance(page, 300);
    await tapArt(page, canvas, view, Probe.navalTorso);
    await advance(page, 300);
    await tapArt(page, canvas, view, GlassesProbe.inFrontOfGlasses);
    await advance(page, WALK_DONE);
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, GLASSES_ON + 4_000);
    const end = await glassesState(look);
    expect(end.gap).toBe(0);
    // She wears them (scene 3 may have taken her away from the dresser).
    expect(await wears(page)).toBe(true);

    expect(problems).toEqual([]);
  });

  test('begins a step from rest: a walking Naval stops first, then Misia makes room', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    const canvas = await openGame(page, viewport, { stepped: true });
    const view = artView(viewport);
    const look = framed(page, canvas, view);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);
    // Misia is parked where Naval will push from; Naval is chosen again.
    await tapArt(page, canvas, view, Probe.misiaTorso);
    await advance(page, 1_200);
    await tapArt(page, canvas, view, GlassesProbe.pushStance);
    await advance(page, WALK_DONE);
    await tapArt(page, canvas, view, Probe.navalTorso);
    await advance(page, 1_200);
    await playThree(page, canvas, view);
    await advance(page, HELENKA_IN);

    // Naval is sent to the far right, and on his way the dresser is tapped.
    await tapArt(page, canvas, view, Probe.floorRight);
    await advance(page, 500);
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, PUSH_DONE + 4_000);
    const state = await glassesState(look);
    expect(state.behindBasket).toBeGreaterThan(30);
    // Misia stepped a row forward to make room.
    const [stepped = 0] = await look([{ area: GlassesProbe.belowPushStance, matches: isDark }]);
    expect(stepped).toBeGreaterThan(20);

    expect(problems).toEqual([]);
  });

  /**
   * Where Misia is sent while Naval walks: left, near the viewer, clear of
   * where Naval stops for his step (about 795, 768), of his watch stance
   * (about 989, 848) and of the yarn ball (526, 840).
   */
  const MISIA_SENT = { x: 680, y: 860 };

  /** Where Misia is first sent while Naval walks, before a newer tap sends her elsewhere. */
  const OLDER_SPOT = { x: 1480, y: 860 };

  /** Where the newer tap sends her: near the viewer, her way there clear of where Naval stops. */
  const NEWER_SPOT = { x: 1180, y: 872 };

  /**
   * Round 12, case 2: where Misia is sent back to, right in front of the push
   * stance (too close for Naval to push while she stands there), below her
   * touch box as she stands on the stance, so it is a floor tap.
   */
  const BACK_ONTO_STANCE = { x: 1269, y: 800 };

  /** Where Naval is sent down from the windowsill: left, near the viewer, clear of his watch stance. */
  const NAVAL_SENT = { x: 640, y: 860 };

  test("keeps the helper cat's waiting tap: Misia makes room, then walks where she was sent", async ({
    page,
  }) => {
    const problems = watchErrors(page);
    await captureGame(page);
    const canvas = await openGame(page, viewport, { stepped: true });
    const view = artView(viewport);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);
    // Misia is parked where Naval will push from; Naval is chosen again.
    await tapArt(page, canvas, view, Probe.misiaTorso);
    await advance(page, 1_200);
    await tapArt(page, canvas, view, GlassesProbe.pushStance);
    await advance(page, WALK_DONE);
    await tapArt(page, canvas, view, Probe.navalTorso);
    await advance(page, 1_200);
    await playThree(page, canvas, view);
    await advance(page, HELENKA_IN);

    // Naval is sent to the far right. On his way Misia is chosen and sent
    // to the left: she waits for her turn (one cat moves at a time)...
    await tapArt(page, canvas, view, Probe.floorRight);
    await advance(page, 300);
    await tapArt(page, canvas, view, GlassesProbe.misiaOnPushStance);
    await advance(page, 100);
    await tapArt(page, canvas, view, MISIA_SENT);
    await advance(page, 100);
    // ...and then the dresser is tapped: Naval stops for his step and Misia
    // makes room for it.
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, PUSH_DONE + 6_000);
    expect((await glassesState(framed(page, canvas, view))).behindBasket).toBeGreaterThan(30);
    // Her tap did not vanish: she ends where it sent her.
    const at = await page.evaluate(() => {
      const misia = window.capturedGame?.scene.getScene('Room')?.children.getByName('rig:misia');
      return misia ? { x: misia.x, y: misia.y } : undefined;
    });
    expect(at).toBeDefined();
    expect(Math.hypot((at?.x ?? 0) - MISIA_SENT.x, (at?.y ?? 0) - MISIA_SENT.y)).toBeLessThan(1);

    expect(problems).toEqual([]);
  });

  test('keeps the tap a cat jumped down for when its step comes mid-jump: it walks there after the step', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    await captureGame(page);
    const { canvas, view, look } = await openAtGlasses(page, viewport);
    const navalAt = async () =>
      page.evaluate(() => {
        const naval = window.capturedGame?.scene.getScene('Room')?.children.getByName('rig:naval');
        return naval ? { x: naval.x, y: naval.y } : undefined;
      });
    // Naval (the cat the child plays) goes up onto the windowsill.
    await tapArt(page, canvas, view, Probe.sill);
    await advance(page, WALK_DONE);
    const onSill = await navalAt();
    // A floor tap sends him down; mid-jump the dresser is tapped: his step
    // comes while he is in the air.
    await tapArt(page, canvas, view, NAVAL_SENT);
    await advance(page, 200);
    expect(await navalAt()).not.toEqual(onSill);
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, PUSH_DONE + 6_000);
    // He pushed the basket aside, stepped away, and then the tap he jumped
    // down for got its turn: he ends where it sent him.
    expect((await glassesState(look)).behindBasket).toBeGreaterThan(30);
    const at = await navalAt();
    expect(Math.hypot((at?.x ?? 0) - NAVAL_SENT.x, (at?.y ?? 0) - NAVAL_SENT.y)).toBeLessThan(1);

    expect(problems).toEqual([]);
  });

  test('a tap on the cat at work keeps its waiting destination: Naval walks there after the push', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    await captureGame(page);
    const { canvas, view, look } = await openAtGlasses(page, viewport);
    // Naval (the cat the child plays) sets off for his step...
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, 600);
    // ...a floor tap sends him to the left for afterwards...
    await tapArt(page, canvas, view, NAVAL_SENT);
    await advance(page, 300);
    // ...and a tap on Naval himself is only answered (voice, happy look).
    const naval = await groundOf(page, 'naval');
    await tapArt(page, canvas, view, { x: naval.x, y: naval.y - 70 });
    await advance(page, PUSH_DONE + 8_000);
    expect((await glassesState(look)).behindBasket).toBeGreaterThan(30);
    const at = await groundOf(page, 'naval');
    expect(Math.hypot(at.x - NAVAL_SENT.x, at.y - NAVAL_SENT.y)).toBeLessThan(1);

    expect(problems).toEqual([]);
  });

  test('a newer floor tap replaces a waiting one: after the turn Misia walks only to the newer spot', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    await captureGame(page);
    const { canvas, view, look } = await openAtGlasses(page, viewport);
    // Naval is sent to the far right; on his way Misia is chosen and sent
    // right too: she waits for her turn.
    await tapArt(page, canvas, view, Probe.floorRight);
    await advance(page, 300);
    await tapArt(page, canvas, view, Probe.misiaTorso);
    await advance(page, 100);
    await tapArt(page, canvas, view, OLDER_SPOT);
    await advance(page, 100);
    // The dresser tap gives the story the turn: Naval stops for his step.
    // Misia is sent left meanwhile: heard, but kept until the turn is over.
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, 100);
    const before = await groundOf(page, 'misia');
    await tapArt(page, canvas, view, NEWER_SPOT);
    await advance(page, 1_500);
    const kept = await groundOf(page, 'misia');
    expect(Math.hypot(kept.x - before.x, kept.y - before.y)).toBeLessThan(1);
    await advance(page, PUSH_DONE + 8_000);
    expect((await glassesState(look)).behindBasket).toBeGreaterThan(30);
    // After the turn only the newest tap ran: she is by the newer spot (it
    // may stop her beside Naval, who stepped away nearby), nowhere near the
    // older one.
    const at = await groundOf(page, 'misia');
    expect(Math.hypot(at.x - NEWER_SPOT.x, at.y - NEWER_SPOT.y)).toBeLessThan(60);
    expect(Math.hypot(at.x - OLDER_SPOT.x, at.y - OLDER_SPOT.y)).toBeGreaterThan(200);

    expect(problems).toEqual([]);
  });

  /**
   * Every moving state a cat can be in when a story turn begins, set up from
   * the room after Mrs Helenka's entrance (Naval is the child's cat, Misia
   * stands to his right): it returns the cat and the number of the tap whose
   * movement the turn interrupts, or undefined where that movement completes
   * by design (`settle`: frames to wait before checking). Free play has no
   * make-room walk (only a step asks for one), so it is not a state here.
   */
  const MOVING: readonly {
    readonly state: string;
    readonly setup: (
      page: Page,
      canvas: Locator,
      view: View,
    ) => Promise<{
      cat: 'naval' | 'misia';
      seq: number | undefined;
      settle?: number;
    }>;
  }[] = [
    {
      state: 'a floor walk',
      setup: async (page, canvas, view) => {
        await tapArt(page, canvas, view, NAVAL_SENT);
        const { tapSeq } = await untilState(page, 'naval', (s) => s.activity === 'walking');
        return { cat: 'naval', seq: tapSeq };
      },
    },
    {
      state: 'a later leg of a walk round the other cat',
      setup: async (page, canvas, view) => {
        await tapArt(page, canvas, view, Probe.floorRight);
        const first = await untilState(page, 'naval', (s) => s.activity === 'walking');
        await untilState(
          page,
          'naval',
          (s) => s.activity === 'walking' && s.target?.x !== first.target?.x,
        );
        return { cat: 'naval', seq: first.tapSeq };
      },
    },
    {
      state: 'the walk to the windowsill',
      setup: async (page, canvas, view) => {
        await tapArt(page, canvas, view, Probe.sill);
        const { tapSeq } = await untilState(page, 'naval', (s) => s.activity === 'walking');
        return { cat: 'naval', seq: tapSeq };
      },
    },
    {
      state: 'the jump up (it lands; nothing remains)',
      setup: async (page, canvas, view) => {
        await tapArt(page, canvas, view, Probe.sill);
        await untilState(page, 'naval', (s) => s.activity === 'jumping');
        return { cat: 'naval', seq: undefined, settle: 60 };
      },
    },
    {
      state: 'the jump down (it lands; the walk on is kept)',
      setup: async (page, canvas, view) => {
        await tapArt(page, canvas, view, Probe.sill);
        await advance(page, WALK_DONE);
        await tapArt(page, canvas, view, NAVAL_SENT);
        const { tapSeq } = await untilState(page, 'naval', (s) => s.activity === 'jumping');
        return { cat: 'naval', seq: tapSeq, settle: 60 };
      },
    },
    {
      state: 'the walk after a jump down',
      setup: async (page, canvas, view) => {
        await tapArt(page, canvas, view, Probe.sill);
        await advance(page, WALK_DONE);
        await tapArt(page, canvas, view, NAVAL_SENT);
        const { tapSeq } = await untilState(
          page,
          'naval',
          (s) => s.activity === 'walking' && s.perch === 'floor',
        );
        return { cat: 'naval', seq: tapSeq };
      },
    },
    {
      state: 'the step to a head bump',
      setup: async (page, canvas, view) => {
        const misia = await groundOf(page, 'misia');
        const goal = { x: misia.x - 240, y: misia.y };
        await tapArt(page, canvas, view, goal);
        const { tapSeq } = await untilState(
          page,
          'naval',
          (s) => s.activity === 'walking' && Math.abs((s.target?.x ?? goal.x) - goal.x) > 1,
        );
        return { cat: 'naval', seq: tapSeq };
      },
    },
    {
      state: 'the head bump itself (it ends; nothing remains)',
      setup: async (page, canvas, view) => {
        const misia = await groundOf(page, 'misia');
        const goal = { x: misia.x - 240, y: misia.y };
        await tapArt(page, canvas, view, goal);
        await untilState(
          page,
          'naval',
          (s) => s.activity === 'walking' && Math.abs((s.target?.x ?? goal.x) - goal.x) > 1,
        );
        await untilState(page, 'naval', (s) => s.activity !== 'walking');
        return { cat: 'naval', seq: undefined, settle: 90 };
      },
    },
    {
      state: 'a kept tap whose walk has just started',
      setup: async (page, canvas, view) => {
        // Naval walks far; Misia is chosen and sent left meanwhile: her tap
        // waits, and her walk starts the moment his ends.
        await tapArt(page, canvas, view, Probe.floorRight);
        await advance(page, 300);
        await tapArt(page, canvas, view, Probe.misiaTorso);
        await advance(page, 100);
        await tapArt(page, canvas, view, MISIA_SENT);
        await advance(page, 16);
        const { tapSeq } = await turnState(page, 'misia');
        await untilState(page, 'misia', (s) => s.activity === 'walking', 400);
        return { cat: 'misia', seq: tapSeq };
      },
    },
  ];

  for (const { state, setup } of MOVING) {
    test(`a story turn beginning during ${state} keeps its tap for after the turn`, async ({
      page,
    }) => {
      const problems = watchErrors(page);
      await captureGame(page);
      const { canvas, view } = await openAtGlasses(page, viewport);
      const { cat, seq, settle = 1 } = await setup(page, canvas, view);
      await tapArt(page, canvas, view, GlassesProbe.dresser);
      await advance(page, 16 * settle);
      const after = await turnState(page, cat);
      expect(after.storyTurn).toBe(true);
      // The interrupted movement's tap (or its remaining part) is kept with
      // its own number; a movement that completes by design leaves nothing.
      expect(after.queued).toBe(seq);

      expect(problems).toEqual([]);
    });
  }

  test('round 13: a turn beginning on the step to a head bump; after it Naval goes back to his goal', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    await captureGame(page);
    const { canvas, view, look } = await openAtGlasses(page, viewport);
    const misia = await groundOf(page, 'misia');
    const goal = { x: misia.x - 240, y: misia.y };
    await tapArt(page, canvas, view, goal);
    await untilState(
      page,
      'naval',
      (s) => s.activity === 'walking' && Math.abs((s.target?.x ?? goal.x) - goal.x) > 1,
    );
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, PUSH_DONE + 8_000);
    expect((await glassesState(look)).behindBasket).toBeGreaterThan(30);
    // His tap ran again after the turn: he is at his goal (or stepped on
    // from it to a head bump), not where his step left him.
    const at = await groundOf(page, 'naval');
    expect(Math.hypot(at.x - goal.x, at.y - goal.y)).toBeLessThan(60);

    expect(problems).toEqual([]);
  });

  test('round 13: the walk of a tap kept for after a turn starts its own footsteps', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    await captureGame(page);
    const { canvas, view } = await openAtGlasses(page, viewport);
    // The dresser is tapped and Naval is sent left during his turn: his step
    // ends inside the arrival of his stepping-away walk, and his kept tap's
    // walk starts right there.
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, 300);
    await tapArt(page, canvas, view, NAVAL_SENT);
    await advance(page, 16);
    // Frame by frame with drawing off (each drawn frame costs about 0.3 s on
    // a software-GL runner), one read per frame: the record and the turn.
    let before = 0;
    let step = await turnStep(page);
    // His step is under way: the turn the tap waits for is running.
    expect(step.storyTurn).toBe(true);
    await drawing(page, false);
    for (let frame = 0; frame < 4_000 && step.storyTurn; frame++) {
      // The record just before this frame is the one read after the last.
      before = step.events;
      // oxlint-disable-next-line no-await-in-loop -- frame by frame on the stopped clock
      await page.clock.runFor(16);
      // oxlint-disable-next-line no-await-in-loop -- read after each frame
      step = await turnStep(page);
    }
    await drawing(page, true);
    expect(step.storyTurn).toBe(false);
    // In the frame the turn ended his walk started, with fresh footsteps.
    const fresh = (await soundEvents(page)).slice(before);
    expect(fresh).toContainEqual({ type: 'walk-start', cat: 'naval' });
    await advance(page, WALK_DONE);
    const at = await groundOf(page, 'naval');
    expect(Math.hypot(at.x - NAVAL_SENT.x, at.y - NAVAL_SENT.y)).toBeLessThan(1);

    expect(problems).toEqual([]);
  });

  test('round 14: a tap in front of the dresser during the fetch waits until she wears the glasses', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    await captureGame(page);
    const { canvas, view } = await openAtGlasses(page, viewport);
    // The child plays Misia.
    await tapArt(page, canvas, view, Probe.misiaTorso);
    await advance(page, 1_200);
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, PUSH_DONE);
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    // While she carries the glasses over, Misia is sent right in front of the dresser.
    await pollOnStoppedClock(page, async () => (await carryState(page)).held);
    await tapArt(page, canvas, view, GlassesProbe.inFrontOfGlasses);
    await advance(page, 16);
    const kept = await turnState(page, 'misia');
    expect(kept.storyTurn).toBe(true);
    expect(kept.queued).toBe(kept.tapSeq);
    // Frame by frame up to the put-on: the turn holds her tap all along, and
    // in the last frame before it the glasses in the hand are uncovered.
    // Drawing is off for the frames (each drawn frame costs about 0.3 s on a
    // software-GL runner), and each frame is read in one round trip.
    let last: Awaited<ReturnType<typeof handState>> | undefined;
    let lastTurn = false;
    await drawing(page, false);
    let step = await putOnStep(page);
    for (let frame = 0; frame < 4_000 && !step.wears; frame++) {
      last = step.hand;
      lastTurn = step.storyTurn;
      // oxlint-disable-next-line no-await-in-loop -- frame by frame on the stopped clock
      await page.clock.runFor(16);
      // oxlint-disable-next-line no-await-in-loop -- read after each frame
      step = await putOnStep(page);
    }
    await drawing(page, true);
    expect(step.wears).toBe(true);
    expect(await wears(page)).toBe(true);
    expect(lastTurn).toBe(true);
    expect(last?.held).toBe(true);
    if (last) {
      const { glasses, misia } = last;
      const apart =
        glasses.x >= misia.x + misia.width ||
        misia.x >= glasses.x + glasses.width ||
        glasses.y >= misia.y + misia.height ||
        misia.y >= glasses.y + glasses.height;
      expect(apart, JSON.stringify(last)).toBe(true);
    }
    // With the glasses on, the turn is over and her kept tap runs.
    expect((await turnState(page, 'misia')).storyTurn).toBe(false);
    await advance(page, WALK_DONE);
    const at = await groundOf(page, 'misia');
    const spot = GlassesProbe.inFrontOfGlasses;
    expect(Math.hypot(at.x - spot.x, at.y - spot.y)).toBeLessThan(1);

    expect(problems).toEqual([]);
  });

  test('round 14: the last ask of a hint only confirms one already begun, for every kind', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    await captureGame(page);
    await openAtGlasses(page, viewport);
    const ask = async (hint: string, attempt: number, final: boolean) =>
      page.evaluate(([h, a, f]) => window.capturedGame?.scene.getScene('Room')?.hint?.(h, a, f), [
        hint,
        attempt,
        final,
      ] as const);
    const room = async () =>
      page.evaluate(() => {
        const scene = window.capturedGame?.scene.getScene('Room');
        return {
          jiggling: scene?.dresser?.jiggling === true,
          active: scene?.active ?? '',
        };
      });
    const since = async (count: number) => (await soundEvents(page)).slice(count);
    // Asked attempts lie far beyond the story's own.
    let attempt = 1_000;

    // The wiggle: none runs now.
    await pollOnStoppedClock(page, async () => !(await room()).jiggling);
    let before = (await soundEvents(page)).length;
    attempt += 1;
    expect(await ask('wiggle', attempt, true)).toBe(false);
    expect((await room()).jiggling).toBe(false);
    attempt += 1;
    expect(await ask('wiggle', attempt, false)).toBe(true);
    expect(await ask('wiggle', attempt, true)).toBe(true);
    expect((await since(before)).filter((event) => event.type === 'glasses-wiggle')).toHaveLength(
      1,
    );

    // The companion's look: the cat the child does not play, at rest.
    const { active } = await room();
    const companion = active === 'naval' ? 'misia' : 'naval';
    await untilState(page, companion, (state) => state.activity === 'idle');
    attempt += 1;
    expect(await ask('look', attempt, true)).toBe(false);
    expect((await turnState(page, companion)).activity).toBe('idle');
    attempt += 1;
    expect(await ask('look', attempt, false)).toBe(true);
    expect((await turnState(page, companion)).activity).toBe('reacting');
    expect(await ask('look', attempt, true)).toBe(true);

    // The narrator: no line has begun, so the last ask asks for none.
    before = (await soundEvents(page)).length;
    attempt += 1;
    expect(await ask('narrator', attempt, true)).toBe(false);
    expect((await since(before)).filter((event) => event.type === 'narrator')).toEqual([]);

    expect(problems).toEqual([]);
  });

  test('round 12, case 1: new floor taps for a walking Misia do not hold the push', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    await captureGame(page);
    const { canvas, view, look } = await openAtGlasses(page, viewport);
    // Misia is chosen and sent left; while she walks the dresser is tapped.
    await tapArt(page, canvas, view, Probe.misiaTorso);
    await advance(page, 1_200);
    await tapArt(page, canvas, view, MISIA_SENT);
    await advance(page, 300);
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    // The child goes on sending her somewhere new, every 300 ms for 18 s
    // (so she would never arrive anywhere): the story has the turn, so she
    // stands and Naval pushes.
    for (let i = 0; i < 60; i++) {
      // oxlint-disable-next-line no-await-in-loop -- taps one after the other
      await tapArt(page, canvas, view, i % 2 === 0 ? NEWER_SPOT : MISIA_SENT);
      // oxlint-disable-next-line no-await-in-loop -- on the stopped clock
      await advance(page, 300);
    }
    expect((await glassesState(look)).behindBasket).toBeGreaterThan(30);
    // After the turn only her newest tap runs: she walks to it.
    await advance(page, 10_000);
    // (The last tap, i = 59, sent her to MISIA_SENT.)
    const at = await groundOf(page, 'misia');
    expect(Math.hypot(at.x - MISIA_SENT.x, at.y - MISIA_SENT.y)).toBeLessThan(1);

    expect(problems).toEqual([]);
  });

  test('round 12, case 2: a tap sending Misia back onto the stance runs after the turn', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    await captureGame(page);
    const canvas = await openGame(page, viewport, { stepped: true });
    const view = artView(viewport);
    const look = framed(page, canvas, view);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);
    // Misia is parked where Naval will push from; Naval is chosen again.
    await tapArt(page, canvas, view, Probe.misiaTorso);
    await advance(page, 1_200);
    await tapArt(page, canvas, view, GlassesProbe.pushStance);
    await advance(page, WALK_DONE);
    await tapArt(page, canvas, view, Probe.navalTorso);
    await advance(page, 1_200);
    await playThree(page, canvas, view);
    await advance(page, HELENKA_IN);
    // The dresser is tapped; then Misia is chosen and sent to a spot on the
    // stance's row (her tap is heard and kept for after the turn).
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, 300);
    await tapArt(page, canvas, view, GlassesProbe.misiaOnPushStance);
    await advance(page, 100);
    await tapArt(page, canvas, view, BACK_ONTO_STANCE);
    // She makes room, Naval pushes and steps away; then her tap runs.
    await advance(page, PUSH_DONE + 10_000);
    expect((await glassesState(look)).behindBasket).toBeGreaterThan(30);
    const at = await groundOf(page, 'misia');
    expect(Math.hypot(at.x - BACK_ONTO_STANCE.x, at.y - BACK_ONTO_STANCE.y)).toBeLessThan(1);

    expect(problems).toEqual([]);
  });

  test('leads onward with no tap near the dresser: Mrs Helenka ends up wearing her glasses', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    const { look } = await openAtGlasses(page, viewport);
    // No tap at all: each wait gets two hint sequences, then its step starts
    // by itself (Naval pushes, Misia fetches and hands them over).
    await advance(page, 2 * longestWait() + 60_000);
    const wearing = await glassesState(look);
    expect(wearing.gap).toBe(0);
    expect(wearing.face).toBeGreaterThan(30);

    expect(problems).toEqual([]);
  });

  test('a floor walk cut short by a step resumes after it: Naval ends where he was sent', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    await captureGame(page);
    const { canvas, view, look } = await openAtGlasses(page, viewport);
    // Naval (the cat the child plays) is sent left; on his way the dresser
    // is tapped: he stops for his step.
    await tapArt(page, canvas, view, NAVAL_SENT);
    await advance(page, 300);
    const stopped = await groundOf(page, 'naval');
    expect(Math.hypot(stopped.x - NAVAL_SENT.x, stopped.y - NAVAL_SENT.y)).toBeGreaterThan(20);
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, PUSH_DONE + 8_000);
    // After pushing and stepping away he walks on to where he was sent.
    expect((await glassesState(look)).behindBasket).toBeGreaterThan(30);
    const at = await groundOf(page, 'naval');
    expect(Math.hypot(at.x - NAVAL_SENT.x, at.y - NAVAL_SENT.y)).toBeLessThan(1);

    expect(problems).toEqual([]);
  });

  /**
   * The reported deadlock, as near as taps get there: Misia parked by the
   * right wall, Naval stopped by a dresser tap while passing close in front
   * of her, where the ordinary plan finds no way to the push stance (checked
   * against planStep while choosing these spots; the reported positions
   * themselves are a unit case in step-walk.test.ts).
   */
  const DEADLOCK_MISIA = { x: 1475, y: 760 };
  /** Naval's walk past her: from here... */
  const PASS_FROM = { x: 1060, y: 728 };
  /** ...to here; the dresser is tapped once he is at x 1287 or beyond. */
  const PASS_TO = { x: 1440, y: 856 };
  const STOP_AT_X = 1287;

  test('never deadlocks: Naval stopped right by Misia at the right wall still pushes the basket', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    await captureGame(page);
    const { canvas, view, look } = await openAtGlasses(page, viewport);
    // Misia is parked by the right wall.
    await tapArt(page, canvas, view, Probe.misiaTorso);
    await advance(page, 1_200);
    await tapArt(page, canvas, view, DEADLOCK_MISIA);
    await advance(page, WALK_DONE);
    const misia = await groundOf(page, 'misia');
    expect(Math.hypot(misia.x - DEADLOCK_MISIA.x, misia.y - DEADLOCK_MISIA.y)).toBeLessThan(1);
    // Naval is chosen and walked to where his next walk starts.
    const naval = await groundOf(page, 'naval');
    await tapArt(page, canvas, view, { x: naval.x, y: naval.y - 70 });
    await advance(page, 1_200);
    await tapArt(page, canvas, view, PASS_FROM);
    await advance(page, WALK_DONE);
    const from = await groundOf(page, 'naval');
    expect(Math.hypot(from.x - PASS_FROM.x, from.y - PASS_FROM.y)).toBeLessThan(1);
    // On his walk past her the dresser is tapped, frame by frame at the spot.
    await tapArt(page, canvas, view, PASS_TO);
    let at = from;
    for (let frame = 0; frame < 400 && at.x < STOP_AT_X; frame++) {
      // oxlint-disable-next-line no-await-in-loop -- frame by frame on the stopped clock
      await advance(page, 16);
      // oxlint-disable-next-line no-await-in-loop -- read after each frame
      at = await groundOf(page, 'naval');
    }
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, 16);
    const stopped = await groundOf(page, 'naval');
    expect(stopped.x).toBeGreaterThanOrEqual(STOP_AT_X);
    expect(stopped.x).toBeLessThan(STOP_AT_X + 12);
    // The step starts within the escalation's bound and the push is done.
    await advance(page, PUSH_DONE + 4_000);
    expect((await glassesState(look)).behindBasket).toBeGreaterThan(30);

    expect(problems).toEqual([]);
  });

  test('starts Misia only once Naval has stepped away: second tap right after the push', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    const { canvas, view, look } = await openAtGlasses(page, viewport);
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    // The moment the glasses are uncovered (the basket has slid aside)...
    await advance(page, 2_000);
    await pollOnStoppedClock(page, async () => (await glassesState(look)).behindBasket > 30);
    // (It slides 0.9 s; a tap while it still slides is only heard.)
    await advance(page, 700);
    // ...the second tap, while Naval still steps away towards the viewer.
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, 200);
    const [misiaAtStart = 0, navalStepping = 0] = await look([
      { area: Probe.misiaStart, matches: isDark },
      { area: GlassesProbe.navalStepping, matches: isNavalFur },
    ]);
    // Naval is still on his way; Misia has not set off yet.
    expect(navalStepping).toBeGreaterThan(10);
    expect(misiaAtStart).toBeGreaterThan(10);
    // She goes once he rests, and brings the glasses.
    await advance(page, GLASSES_ON + 3_000);
    const end = await glassesState(look);
    expect(end.gap).toBe(0);
    // She wears them (scene 3 may have taken her away from the dresser).
    expect(await wears(page)).toBe(true);

    expect(problems).toEqual([]);
  });

  test('waits for the other cat to land on the sill before a step starts', async ({ page }) => {
    const problems = watchErrors(page);
    await captureGame(page);
    const { canvas, view, look } = await openAtGlasses(page, viewport);
    // Naval's ground point as drawn (his fur's mean would also pick up Mrs
    // Helenka straightening up in the same band).
    const navalAt = async () =>
      page.evaluate(
        () =>
          window.capturedGame?.scene.getScene('Room')?.children.getByName('rig:naval')?.x ?? NaN,
      );
    // Misia is chosen and sent up onto the windowsill.
    await tapArt(page, canvas, view, Probe.misiaTorso);
    await advance(page, 1_500);
    const before = await navalAt();
    await tapArt(page, canvas, view, Probe.sill);
    // Mid-jump (she walks below the window, about 0.45 s, then jumps for
    // 0.56 s), the dresser is tapped: Naval must not set off yet.
    await advance(page, 600);
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, 330);
    // He has not moved at all (a started walk, eased in, would have moved
    // him by about 30 here).
    expect(Math.abs((await navalAt()) - before)).toBeLessThan(0.5);
    // Once she has landed, he goes and pushes.
    await advance(page, PUSH_DONE);
    expect((await glassesState(look)).behindBasket).toBeGreaterThan(30);

    expect(problems).toEqual([]);
  });

  test('pushes only from the stance: a cat tapped there again and again is waited for, then claimed', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    const canvas = await openGame(page, viewport, { stepped: true });
    const view = artView(viewport);
    const look = framed(page, canvas, view);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);
    // Misia is parked where Naval will push from.
    await tapArt(page, canvas, view, Probe.misiaTorso);
    await advance(page, 1_200);
    await tapArt(page, canvas, view, GlassesProbe.pushStance);
    await advance(page, WALK_DONE);
    await playThree(page, canvas, view);
    await advance(page, HELENKA_IN);

    // Naval sets off, and Misia is tapped again and again: she keeps
    // reacting on the stance, so she cannot be asked to move yet, and Naval
    // must not push from short of it.
    await tapArt(page, canvas, view, GlassesProbe.misiaOnPushStance);
    await advance(page, 100);
    await tapArt(page, canvas, view, GlassesProbe.dresser);
    await advance(page, 300);
    const tapMisia = async (times: number) => {
      for (let i = 0; i < times; i++) {
        // oxlint-disable-next-line no-await-in-loop -- taps one after the other
        await tapArt(page, canvas, view, GlassesProbe.misiaOnPushStance);
        // oxlint-disable-next-line no-await-in-loop -- on the stopped clock
        await advance(page, 600);
      }
    };
    await tapMisia(4);
    expect((await glassesState(look)).behindBasket).toBeLessThan(20);

    // Blocked longer than the escalation time (3 s), she is claimed: her
    // taps are answered with her voice only, her reaction ends, she makes
    // room and he pushes, though the child goes on tapping.
    await tapMisia(20);
    expect((await glassesState(look)).behindBasket).toBeGreaterThan(30);

    expect(problems).toEqual([]);
  });

  test('lets the companion give its look from the windowsill', async ({ page }) => {
    const problems = watchErrors(page);
    const canvas = await openGame(page, viewport, { stepped: true });
    const view = artView(viewport);
    await expectRoomDrawn(page, canvas, view);
    await pauseClock(page);
    const misiaEyesAt = async (): Promise<number> => {
      let eyes = { count: 0, x: 0 };
      await pollOnStoppedClock(page, async () => {
        eyes = await whereIn(page, canvas, view, GlassesProbe.onSill, isMisiaEye);
        return eyes.count > 0;
      });
      return eyes.x;
    };
    // Misia sits on the sill, Naval is the cat the child plays: Misia is the companion.
    await tapArt(page, canvas, view, Probe.misiaTorso);
    await advance(page, 1_200);
    await tapArt(page, canvas, view, Probe.sill);
    await advance(page, WALK_DONE);
    await tapArt(page, canvas, view, Probe.navalTorso);
    await advance(page, 1_500);
    const before = await misiaEyesAt();

    // Mrs Helenka comes; nobody taps near the dresser. The look comes in
    // turn, from up there: she turns to the dresser and stays so.
    await playThree(page, canvas, view);
    await advance(page, HELENKA_IN);
    await expect
      .poll(async () => {
        await advance(page, 1_000);
        return (await misiaEyesAt()) - before;
      }, STEPPED_POLL)
      .toBeGreaterThan(15);

    expect(problems).toEqual([]);
  });

  for (const reduced of [false, true]) {
    const motion = reduced ? 'reduced motion' : 'with motion';

    test(`gives hints when nobody taps near the dresser: the companion turns (${motion})`, async ({
      page,
    }) => {
      const problems = watchErrors(page);
      if (reduced) {
        await page.emulateMedia({ reducedMotion: 'reduce' });
      }
      const canvas = await openGame(page, viewport, { stepped: true });
      const view = artView(viewport);
      await expectRoomDrawn(page, canvas, view);
      await pauseClock(page);
      /** Where Naval's green eyes are (mean x): left of his anchor facing left, right of it facing right. */
      const navalEyesAt = async (): Promise<number> => {
        let eyes = { count: 0, x: 0 };
        // Past a blink (140 ms), should one be on.
        await pollOnStoppedClock(page, async () => {
          eyes = await whereIn(page, canvas, view, GlassesProbe.navalLeft, isNavalEyeGreen);
          return eyes.count > 0;
        });
        return eyes.x;
      };
      const resting = await peekEndAt(page, canvas, view);

      // Naval goes to the left, turning his back on the dresser, and Misia
      // becomes the cat the child plays: Naval is the companion.
      await tapArt(page, canvas, view, GlassesProbe.floorLeft);
      await advance(page, WALK_DONE);
      await tapArt(page, canvas, view, Probe.misiaTorso);
      await advance(page, 1_500);
      const turnedAway = await navalEyesAt();

      // Mrs Helenka comes in and searches; nobody taps near the dresser.
      await playThree(page, canvas, view);
      // Short of the first hint (with the same 4 s margin as ever).
      await advance(page, HELENKA_IN + GlassesTiming.firstHint - 4_000);
      expect(await peekEndAt(page, canvas, view)).toBe(resting);

      // The first hint: the temple arm wiggles, firstHint after she started
      // searching (measured: about that long after HELENKA_IN here).
      await waitForWiggle(page, canvas, view, resting);
      // Then it lies still again, and Naval has not turned yet.
      await advance(page, 1_000);
      expect(await peekEndAt(page, canvas, view)).toBe(resting);
      expect(Math.abs((await navalEyesAt()) - turnedAway)).toBeLessThan(10);

      // The second, nextHint after the first: Naval turns to look at the dresser.
      await advance(page, GlassesTiming.nextHint);
      // (Measured: his eyes move about 43 art units to the right.)
      expect((await navalEyesAt()) - turnedAway).toBeGreaterThan(25);

      expect(problems).toEqual([]);
    });

    test(`lets a companion that already faces the dresser look too (${motion})`, async ({
      page,
    }) => {
      const problems = watchErrors(page);
      if (reduced) {
        await page.emulateMedia({ reducedMotion: 'reduce' });
      }
      await captureGame(page);
      const canvas = await openGame(page, viewport, { stepped: true });
      const view = artView(viewport);
      await expectRoomDrawn(page, canvas, view);
      await pauseClock(page);
      const resting = await peekEndAt(page, canvas, view);
      // Naval is the cat the child plays; Misia, the companion, stands at her
      // start facing the dresser already: her look is her `look` pose, head
      // down towards it with wide eyes.
      const misiaEyes = async (): Promise<number> =>
        countEvery(page, canvas, view, GlassesProbe.misiaHead, isMisiaEye);
      /** Her eyes, past a blink (closed eyes show no amber at all). */
      const misiaEyesOpen = async (): Promise<number> => {
        let count = 0;
        await pollOnStoppedClock(page, async () => {
          count = await misiaEyes();
          return count > 0;
        });
        return count;
      };
      await playThree(page, canvas, view);
      // Short of the first hint (with the same 4 s margin as ever).
      await advance(page, HELENKA_IN + GlassesTiming.firstHint - 4_000);
      await waitForWiggle(page, canvas, view, resting);
      await advance(page, 1_000);
      const open = await misiaEyesOpen();

      // Her look comes nextHint after the wiggle: her `look` pose (head
      // turned down, another eye drawing) for a moment...
      await advance(page, GlassesTiming.nextHint - 1_400);
      await pollOnStoppedClock(page, async () => {
        const count = await misiaEyes();
        return Math.abs(count - open) > open * 0.05;
      });
      await pollOnStoppedClock(
        page,
        async () => Math.abs((await misiaHeadAngle(page)) - misiaHeadIn('look')) < 0.5,
      );
      // ...then back to her resting eyes and head.
      await advance(page, 3_000);
      expect(Math.abs((await misiaEyesOpen()) - open)).toBeLessThanOrEqual(open * 0.02);
      expect(Math.abs((await misiaHeadAngle(page)) - misiaHeadIn('stand'))).toBeLessThan(0.5);

      expect(problems).toEqual([]);
    });
  }
});

/** The box's front edge (art/room/layout.json `box-front`): its rim and its depth. */
const layoutBoxFront = (() => {
  const layout: unknown = JSON.parse(
    readFileSync(new URL('../art/room/layout.json', import.meta.url), 'utf8'),
  );
  const front = member(member(layout, 'props'), 'box-front');
  return { y: Number(member(front, 'y')), z: Number(member(front, 'z')) };
})();

/** Art points and areas of scenes 3 and 4 (layout.json `box`, `window-sash-*`, `sun-patch`). */
const SunProbe = {
  /** The roof's thin painted surface, and the finger margin just above it. */
  boxTop: { x: 510, y: 485 },
  aboveBoxTop: { x: 580, y: 464 },
  /** Exposed shelf to the right of both the cup and a perched cat. */
  shelf: { x: 664, y: 346 },
  aboveShelf: { x: 685, y: 320 },
  /** The right wall of the cardboard box, clear of a cat hiding inside: a tap on the box. */
  boxWall: { x: 600, y: 560 },
  /** The box's opening, where the hiding companion shows. */
  boxOpening: { x: 400, y: 470, width: 200, height: 170 },
  /** The opening's dark upper border, clear of the cats when comforting ends. */
  boxOpeningTap: { x: 440, y: 507 },
  /** Naval's head when he sits in the box in free play, above the cardboard. */
  navalInBox: { x: 522, y: 450 },
  /** The middle of the sun patch on the floor (it lies over the rug). */
  sunPatch: { x: 1100, y: 770 },
} as const;

/** Where scenes 3 and 4 stand, read from the room scene. */
async function sunState(page: Page) {
  return page.evaluate(() => {
    const scene = window.capturedGame?.scene.getScene('Room');
    const story = scene?.story;
    const beat = story?.beats[story.index];
    const shown = (name: string) => scene?.children.getByName(name)?.visible === true;
    return {
      beat: beat?.id ?? '',
      stage: beat?.stage ?? '',
      light: scene?.light ?? '',
      window: scene?.windowView?.state() ?? { curtains: '', window: '', sun: false },
      hiding: scene?.hiding ?? null,
      active: scene?.active ?? '',
      cats: (scene?.cats ?? []).map((cat) => ({
        name: cat.name,
        perch: cat.perch,
        activity: cat.activity,
        rest: cat.rest,
      })),
      drawn: {
        curtainsClosed: shown('curtain-left-closed') && shown('curtain-right-closed'),
        curtainsOpen: shown('curtain-left-open') && shown('curtain-right-open'),
        sashClosed: shown('window-sash-closed'),
        sashAjar: shown('window-sash-ajar'),
        sunPatch: shown('sun-patch'),
      },
    };
  });
}

type SunState = Awaited<ReturnType<typeof sunState>>;

/**
 * Lets game time pass on the stopped clock, `step` at a time, until `check`
 * passes; fails once `budget` of game time has passed without it. Bounded
 * by game time, not by the wall clock, so a slow machine only takes longer.
 * Nothing is drawn on the way (a frame costs about 0.3 s on a software-GL
 * CI runner): one frame is at the end, for the taps and samples after it.
 */
async function advanceUntil(
  page: Page,
  check: (state: SunState) => boolean,
  budget: number,
  step = 500,
): Promise<SunState> {
  let state = await sunState(page);
  await drawing(page, false);
  for (let passed = 0; passed < budget && !check(state); passed += step) {
    // oxlint-disable-next-line no-await-in-loop -- step by step on the stopped clock
    await page.clock.runFor(step);
    // oxlint-disable-next-line no-await-in-loop -- read after each step
    state = await sunState(page);
  }
  expect(check(state), JSON.stringify(state)).toBe(true);
  await drawing(page, true);
  await page.clock.runFor(20);
  return state;
}

/** Game time scene 3 takes at most from her putting the glasses on to the companion in the box. */
const SCENE_3_MAX = 60_000;

/** Game time the comforting takes at most once it has started (walk, lie, head bump, happy). */
const COMFORT_MAX = 30_000;

/** Naval as scene 3's state has him. */
const navalIn = (state: SunState) => state.cats.find((cat) => cat.name === 'naval');

/** A frame of Misia's jump into the box (`into`) or out of it. */
interface BoxJumpFrame {
  readonly into: boolean;
  /** How high her paws are. */
  readonly y: number;
  /** Whether she is drawn behind the box's front edge (layout.json `box-front`). */
  readonly behind: boolean;
  /** The stage of the story's beat (SunBeat, ComfortBeat). */
  readonly stage: string;
  /** How long Naval has been lying by then, in play time (`holding`; 0: he does not). */
  readonly navalLies: number;
}

/**
 * Records every frame of Misia's jumps from now on, in the page, as the game
 * updates it (drawing need not be on): read them with {@link boxJumps}.
 * Stepping the clock frame by frame from the test instead, with a round trip
 * and a drawn frame per step, took longer than the test's time on CI.
 */
async function recordBoxJumps(page: Page): Promise<void> {
  await page.evaluate((frontZ) => {
    const scene = window.capturedGame?.scene.getScene('Room');
    const frames: object[] = [];
    let lyingSince: number | undefined;
    Reflect.set(window, 'e2eBoxJumps', frames);
    scene?.events.on('postupdate', () => {
      const misia = scene.cats?.find((cat) => cat.name === 'misia');
      const rig = scene.children.getByName('rig:misia');
      const naval = scene.cats?.find((cat) => cat.name === 'naval');
      const now = scene.playClock?.now() ?? Number.NaN;
      lyingSince = naval?.activity === 'holding' ? (lyingSince ?? now) : undefined;
      if (misia?.activity === 'jumping' && rig) {
        const { y } = rig.getWorldTransformMatrix().transformPoint(0, 0);
        frames.push({
          into: misia.perch === 'box',
          y,
          behind: rig.depth < frontZ,
          stage: scene.story?.beats[scene.story.index]?.stage ?? '',
          navalLies: lyingSince === undefined ? 0 : now - lyingSince,
        });
      }
    });
  }, layoutBoxFront.z);
}

/** The frames recorded of Misia's jump into the box (`into`) or out of it. */
async function boxJump(page: Page, into: boolean): Promise<BoxJumpFrame[]> {
  const frames = await page.evaluate((): unknown => Reflect.get(window, 'e2eBoxJumps'));
  return (Array.isArray(frames) ? frames : [])
    .map((frame: unknown) => ({
      into: Reflect.get(Object(frame), 'into') === true,
      y: Number(Reflect.get(Object(frame), 'y')),
      behind: Reflect.get(Object(frame), 'behind') === true,
      stage: String(Reflect.get(Object(frame), 'stage')),
      navalLies: Number(Reflect.get(Object(frame), 'navalLies')),
    }))
    .filter((frame) => frame.into === into);
}

/**
 * Checks a jump into the box (`into`) or out of it: Misia changes sides of
 * the box's front edge once, while her paws are above its rim, and stays.
 */
function expectOverRim(frames: readonly BoxJumpFrame[], into: boolean): void {
  const change = frames.findIndex(({ behind }) => behind === into);
  // Frames on the old side come first, so the change was seen.
  expect(change).toBeGreaterThan(0);
  expect(frames.slice(change).every(({ behind }) => behind === into)).toBe(true);
  expect(frames[change]?.y).toBeLessThanOrEqual(layoutBoxFront.y);
}

/**
 * Records, in the page, every change of what Misia does (her activity) from
 * now on, frame by frame as the game updates it, beginning with what she
 * does at the next frame: read them with {@link misiaDid}.
 */
async function recordMisia(page: Page): Promise<void> {
  await page.evaluate(() => {
    const scene = window.capturedGame?.scene.getScene('Room');
    const did: string[] = [];
    Reflect.set(window, 'e2eMisiaDid', did);
    scene?.events.on('postupdate', () => {
      const activity = scene.cats?.find((cat) => cat.name === 'misia')?.activity;
      if (activity !== undefined && activity !== did.at(-1)) {
        did.push(activity);
      }
    });
  });
}

/** What Misia did since {@link recordMisia}, in order. */
async function misiaDid(page: Page): Promise<string[]> {
  const did = await page.evaluate((): unknown => Reflect.get(window, 'e2eMisiaDid'));
  return Array.isArray(did) ? did.map(String) : [];
}

/** Scene 4 is over, both cats stand on the floor at rest, nobody hides: free play (scene 5 follows). */
const freePlayAgain = (state: SunState): boolean =>
  state.beat === 'sun-patch' &&
  state.hiding === null &&
  state.cats.every(
    (cat) => cat.perch === 'floor' && (cat.activity === 'idle' || cat.activity === 'fidgeting'),
  );

/** Opens scene 2 and brings Mrs Helenka her glasses with two taps near the dresser. */
async function openAtSun(page: Page, viewport: { width: number; height: number }, path?: string) {
  const opened = await openAtGlasses(page, viewport, path);
  await tapArt(page, opened.canvas, opened.view, GlassesProbe.dresser);
  await advance(page, PUSH_DONE);
  await tapArt(page, opened.canvas, opened.view, GlassesProbe.dresser);
  await advanceUntil(page, (state) => state.beat === 'sun-and-gust', GLASSES_ON + 10_000);
  return opened;
}

/** Advances until Mrs Helenka is back by the dresser and the gust is due next. */
async function timeUntilGust(page: Page): Promise<number> {
  await advanceUntil(page, (state) => state.stage === 'gust-wait', SCENE_3_MAX);
  return page.evaluate(() => {
    const scene = window.capturedGame?.scene.getScene('Room');
    const beat = scene?.story?.beats[scene.story.index];
    return (beat?.next ?? Number.NaN) - (scene?.playClock?.now() ?? Number.NaN);
  });
}

test.describe('perch jumps on a phone', () => {
  const phone = viewports[0] ?? { width: 375, height: 667 };
  test.use({ hasTouch: true, isMobile: true, deviceScaleFactor: 3, viewport: phone });

  for (const cat of ['naval', 'misia'] as const) {
    test(`${cat} jumps directly to the cup shelf and comes back down`, async ({ page }) => {
      const problems = watchErrors(page);
      const canvas = await openGame(page, phone, { stepped: true });
      const view = artView(phone);
      await wakeCats(page, canvas, view);
      const look = framed(page, canvas, view);
      const tap = (point: { x: number; y: number }) => touchArt(page, canvas, view, point);
      const other = cat === 'naval' ? 'misia' : 'naval';
      const theirStart = await groundOf(page, other);
      if (cat === 'misia') {
        await tap(Probe.misiaTorso);
      }

      const from = cat === 'naval' ? 'box-top' : 'sill';
      const perched = (state: SunState, perch: string) =>
        state.cats.some(
          (actor) =>
            actor.name === cat &&
            actor.perch === perch &&
            actor.rest === 'sit' &&
            (actor.activity === 'idle' || actor.activity === 'fidgeting'),
        );
      await tap(cat === 'naval' ? SunProbe.aboveBoxTop : Probe.sill);
      await advanceUntil(page, (state) => perched(state, from), WALK_DONE);
      const launch = await groundOf(page, cat);
      if (from === 'box-top') {
        expect(launch).toEqual({ x: 471, y: 485 });
      }
      await tap(cat === 'naval' ? SunProbe.shelf : SunProbe.aboveShelf);
      expect(await turnState(page, cat)).toMatchObject({ activity: 'jumping', perch: 'shelf' });
      expect(await groundOf(page, cat)).toEqual(launch);
      await advanceUntil(page, (state) => perched(state, 'shelf'), 2_000, 100);
      expect(await groundOf(page, cat)).toEqual({ x: 482, y: 340 });

      // The upright cup still takes taps on its painted body beside the cat.
      const [upright = 0] = await look([{ area: Probe.cupOnShelf, matches: isCup }]);
      expect(upright).toBeGreaterThan(10);
      const beforeCup = (await soundEvents(page)).length;
      await tap({ x: 577, y: 303 });
      await advance(page, 1_600);
      expect((await soundEvents(page)).slice(beforeCup).map(({ type }) => type)).toContain(
        'cup-fall',
      );
      const [leftOnShelf = 1] = await look([{ area: Probe.cupOnShelf, matches: isCup }]);
      expect(leftOnShelf).toBe(0);
      expect(perched(await sunState(page), 'shelf')).toBe(true);

      const exit = { x: 844, y: 858 };
      await tap(exit);
      expect(await turnState(page, cat)).toMatchObject({ activity: 'jumping', perch: 'floor' });
      await advance(page, WALK_DONE);
      const landed = await groundOf(page, cat);
      expect(Math.hypot(landed.x - exit.x, landed.y - exit.y)).toBeLessThan(5);
      expect(await groundOf(page, other)).toEqual(theirStart);
      expect(problems).toEqual([]);
    });
  }
});

test.describe('scenes 3 and 4: sun and gust, comforting', () => {
  const viewport = viewports[2] ?? { width: 1280, height: 800 };

  test('opens in the morning: curtains closed, window shut, no sun patch', async ({ page }) => {
    const problems = watchErrors(page);
    const { canvas, view } = await openAsleep(page, viewport);
    const state = await sunState(page);
    expect(state.light).toBe('morning');
    expect(state.window).toEqual({ curtains: 'closed', window: 'closed', sun: false });
    expect(state.drawn).toEqual({
      curtainsClosed: true,
      curtainsOpen: false,
      sashClosed: true,
      sashAjar: false,
      sunPatch: false,
    });
    // On screen: the closed curtain covers the window's sky.
    const [glass] = await colorsAt(page, canvas, view, [Probe.windowSky]);
    expect(glass && isCurtain(glass), `window ${JSON.stringify(glass)}`).toBe(true);
    expect(problems).toEqual([]);
  });

  test('scene 3: the sun comes in, and the companion hides in the box', async ({ page }) => {
    const problems = watchErrors(page);
    const { canvas, view, look } = await openAtSun(page, viewport);
    await recordBoxJumps(page);
    const untilGust = await timeUntilGust(page);
    expect(untilGust).toBeGreaterThan(300);
    await advance(page, untilGust - 270);
    await tapArt(page, canvas, view, SunProbe.boxWall);
    await advance(page, 100);
    expect((await boxTailState(page)).visible).toBe(true);
    // The gust reserves the box for the companion during an ongoing wobble.
    await advanceUntil(page, (state) => state.stage === 'hiding', 1_000, 40);
    expect((await boxTailState(page)).visible).toBe(false);
    // Scene 3 plays by itself: the room turns sunny, Misia (the companion:
    // the child plays Naval) hides in the box: over its rim, drawn in front
    // of its front edge until then, behind it from then on.
    const hidden = await advanceUntil(page, (state) => state.beat === 'comforting', SCENE_3_MAX);
    const jumpIn = await boxJump(page, true);
    expect(jumpIn[0]?.stage).toBe('hiding');
    expectOverRim(jumpIn, true);
    expect(hidden.light).toBe('sunny');
    expect(hidden.window).toEqual({ curtains: 'open', window: 'ajar', sun: true });
    expect(hidden.drawn).toMatchObject({ curtainsOpen: true, sashAjar: true, sunPatch: true });
    expect(hidden.drawn.curtainsClosed).toBe(false);
    expect(hidden.hiding).toBe('misia');
    expect(hidden.cats.find((cat) => cat.name === 'misia')?.perch).toBe('box');
    expect((await boxTailState(page)).visible).toBe(false);
    // Drawn: the sky shows through the open window, Misia's dark fur in the box.
    await advance(page, 1_000);
    const [sky] = await colorsAt(page, canvas, view, [Probe.windowSky]);
    expect(sky && sky.b > sky.r, `sky ${JSON.stringify(sky)}`).toBe(true);
    const [inBox = 0] = await look([{ area: SunProbe.boxOpening, matches: isDark }]);
    expect(inBox).toBeGreaterThan(40);
    const events = (await soundEvents(page)).map(({ type }) => type);
    for (const type of ['stroke', 'curtains', 'window', 'gust', 'startled', 'box-in']) {
      expect(events).toContain(type);
    }

    expect(problems).toEqual([]);
  });

  test('the cat on the box roof comes down around the scared companion', async ({ page }) => {
    const { canvas, view } = await openAtSun(page, viewport);
    const tap = (point: { x: number; y: number }) => tapArt(page, canvas, view, point);
    const select = async (name: 'naval' | 'misia') => {
      const { x, y } = await groundOf(page, name);
      await tap({ x, y: y - 85 });
      expect((await sunState(page)).active).toBe(name);
    };
    // Misia stays in the way while scared; Naval cannot ask her to move first.
    await tap({ x: 1300, y: 865 });
    await advance(page, 3900);
    await select('misia');
    await tap({ x: 650, y: 736 });
    await advance(page, 3900);
    const companion = await groundOf(page, 'misia');
    expect(companion.x).toBeCloseTo(650, 0);
    expect(companion.y).toBeCloseTo(736, 0);
    await select('naval');
    await tap(SunProbe.boxTop);
    const onRoof = await advanceUntil(
      page,
      (state) => navalIn(state)?.perch === 'box-top' && navalIn(state)?.activity === 'idle',
      6_000,
      80,
    );
    expect(onRoof.stage).not.toBe('hiding');
    await advanceUntil(
      page,
      (state) =>
        state.stage === 'hiding' &&
        navalIn(state)?.activity === 'jumping' &&
        navalIn(state)?.perch === 'floor',
      SCENE_3_MAX,
      80,
    );
    expect(await groundOf(page, 'misia')).toEqual(companion);
    const hidden = await advanceUntil(page, (state) => state.beat === 'comforting', SCENE_3_MAX);
    expect(navalIn(hidden)?.perch).toBe('floor');
    expect(hidden.cats.find((cat) => cat.name === 'misia')?.perch).toBe('box');
    await tapArt(page, canvas, view, SunProbe.boxOpeningTap);
    await advanceUntil(page, freePlayAgain, COMFORT_MAX);
  });

  test('scene 4: one tap on the box comforts the companion; free play goes on', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    const { canvas, view, look } = await openAtSun(page, viewport);
    await recordBoxJumps(page);
    await advanceUntil(page, (state) => state.beat === 'comforting', SCENE_3_MAX);
    await advance(page, 1_000);
    const [inBox = 0] = await look([{ area: SunProbe.boxOpening, matches: isDark }]);
    expect(inBox).toBeGreaterThan(40);

    // One tap on the box: Naval walks over, lies down and purrs; Misia comes
    // out over the rim with a head bump; then free play goes on in the sunny
    // room.
    await tapArt(page, canvas, view, SunProbe.boxWall);
    expect((await sunState(page)).stage).toBe('comforting');
    await advance(page, 100);
    expect((await boxTailState(page)).visible).toBe(false);
    const over = await advanceUntil(page, freePlayAgain, COMFORT_MAX);
    const jumpOut = await boxJump(page, false);
    expectOverRim(jumpOut, false);
    // Naval had lain down beside the box, for as long as he does, before she jumped.
    expect(jumpOut[0]?.navalLies).toBeGreaterThanOrEqual(ComfortTiming.lie);
    expect(over.light).toBe('sunny');
    const after = (await soundEvents(page)).map(({ type }) => type);
    expect(after).toContain('comfort-purr');
    expect(after.slice(after.indexOf('comfort-purr'))).toContain('headbump');
    const [stillInBox = 0] = await look([{ area: SunProbe.boxOpening, matches: isDark }]);
    expect(stillInBox).toBeLessThan(inBox);

    // Free play: Naval walks to the far right; the box answers a tap again.
    await tapArt(page, canvas, view, Probe.floorRight);
    await advance(page, WALK_DONE);
    const [navalThere = 0] = await look([{ area: Probe.navalThere, matches: isNavalFur }]);
    expect(navalThere).toBeGreaterThan(10);
    const heard = (await soundEvents(page)).length;
    await tapArt(page, canvas, view, SunProbe.boxWall);
    await advance(page, 100);
    expect((await boxTailState(page)).visible).toBe(true);
    const answer = (await soundEvents(page)).slice(heard).map(({ type }) => type);
    expect(answer).toContain('box-tap');

    expect(problems).toEqual([]);
  });

  for (const cat of ['naval', 'misia'] as const) {
    test(`${cat} plays in the cardboard box after comforting`, async ({ page }) => {
      const problems = watchErrors(page);
      const { canvas, view } = await openAtSun(page, viewport);
      if (cat === 'misia') {
        const misia = await groundOf(page, 'misia');
        await tapArt(page, canvas, view, { x: misia.x, y: misia.y - 70 });
      }
      await advanceUntil(page, (state) => state.beat === 'comforting', SCENE_3_MAX);
      await tapArt(page, canvas, view, SunProbe.boxWall);
      const free = await advanceUntil(page, freePlayAgain, COMFORT_MAX);
      expect(free.active).toBe(cat);
      const other = cat === 'naval' ? 'misia' : 'naval';
      const at = (state: SunState) => state.cats.find(({ name }) => name === cat);
      const seated = (state: SunState) => at(state)?.perch === 'box' && at(state)?.rest === 'sit';
      const tapOpening = () => tapArt(page, canvas, view, SunProbe.boxOpeningTap);
      const jumpCues = async (after: number) =>
        (await soundEvents(page))
          .slice(after)
          .filter(({ cat: who, type }) => who === cat && (type === 'jump' || type === 'jump-end'))
          .map(({ type }) => type);
      const otherBefore = await groundOf(page, other);

      // The former hider is still by the box. The first tap should work
      // from these natural post-comfort positions.
      await tapOpening();
      const inBox = await advanceUntil(page, seated, WALK_DONE);
      expect(inBox.cats.filter(({ perch }) => perch === 'box')).toHaveLength(1);
      expect(await groundOf(page, other)).toEqual(otherBefore);
      expect((await boxTailState(page)).visible).toBe(false);
      const heard = (await soundEvents(page)).length;

      if (cat === 'naval') {
        // The exposed roof does not ask the cat inside to come out or steal selection.
        await tapArt(page, canvas, view, { x: otherBefore.x, y: otherBefore.y - 85 });
        expect((await sunState(page)).active).toBe(other);
        await tapArt(page, canvas, view, { x: 600, y: 486 });
        const roofBlocked = await sunState(page);
        expect(roofBlocked.active).toBe(other);
        expect(seated(roofBlocked)).toBe(true);
        await tapArt(page, canvas, view, SunProbe.boxWall);
        await advanceUntil(page, (state) => at(state)?.activity === 'jumping', 2_000, 50);
        expect(await jumpCues(heard)).toEqual(['jump']);
        // The departing cat still reserves the box, roof included. Quick taps
        // neither wobble the box nor queue another visit.
        await tapArt(page, canvas, view, SunProbe.boxWall);
        await tapOpening();
        await tapArt(page, canvas, view, { x: 600, y: 486 });
        expect((await turnState(page, 'naval')).queued).toBeUndefined();
        await advance(page, 100);
        expect(at(await sunState(page))?.activity).toBe('jumping');
        expect((await boxTailState(page)).visible).toBe(false);
        const midHopSounds = (await soundEvents(page)).slice(heard).map(({ type }) => type);
        expect(midHopSounds).not.toContain('box-tap');
        await advance(page, 600);
        expect(await jumpCues(heard)).toEqual(['jump', 'jump-end']);
        expect(at(await sunState(page))?.perch).toBe('floor');
        await tapOpening();
        await advanceUntil(page, seated, WALK_DONE);

        await tapArt(page, canvas, view, Probe.floorRight);
        await advance(page, WALK_DONE);
        expect(at(await sunState(page))?.perch).toBe('floor');
        expect((await groundOf(page, cat)).x).toBeGreaterThan(1_400);

        await tapArt(page, canvas, view, SunProbe.boxWall);
        await advance(page, 120);
        expect((await boxTailState(page)).visible).toBe(true);
      } else {
        // Leaving her in the box can't hold the story. The next chase brings
        // her out and the day reaches the bowl without any more taps.
        await advance(page, longestPatchWait());
        const bowl = await advanceUntil(page, (state) => state.beat === 'one-bowl', 90_000);
        expect(at(bowl)?.perch).toBe('floor');
        expect((await jumpCues(heard)).slice(0, 2)).toEqual(['jump', 'jump-end']);
        const sounds = (await soundEvents(page)).filter(({ type }) => type === 'sun-catch');
        expect(sounds).toHaveLength(CATCHES);
      }
      expect(problems).toEqual([]);
    });
  }

  test('tapping Naval in the box extends free play like tapping the box itself', async ({
    page,
  }) => {
    const { canvas, view } = await openAtSun(page, viewport);
    await advanceUntil(page, (state) => state.beat === 'comforting', SCENE_3_MAX);
    await tapArt(page, canvas, view, SunProbe.boxWall);
    await advanceUntil(page, freePlayAgain, COMFORT_MAX);

    await tapArt(page, canvas, view, SunProbe.boxOpeningTap);
    const enteredAt = await playTime(page);
    await advanceUntil(
      page,
      (state) => navalIn(state)?.rest === 'sit' && navalIn(state)?.perch === 'box',
      WALK_DONE,
    );
    const seatedAt = await playTime(page);
    // Let almost all of the quiet time since the opening tap pass before
    // clicking his face above the box. Nothing else extends the stretch.
    await advance(page, enteredAt + PatchTiming.begin - 1_500 - seatedAt);
    const [fur] = await colorsAt(page, canvas, view, [SunProbe.navalInBox]);
    expect(fur && isNavalFur(fur)).toBe(true);
    await tapArt(page, canvas, view, SunProbe.navalInBox);
    await advance(page, 2_000);
    const after = await sunState(page);
    expect(navalIn(after)?.perch).toBe('floor');
    expect(after.stage).toBe('resting');
    await advanceUntil(page, (state) => state.stage !== 'resting', PatchTiming.begin);
  });

  test('a hop into the box ends its visible swish and cancels its cue at take-off', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    const { canvas, view } = await openAtSun(page, viewport);
    await advanceUntil(page, (state) => state.beat === 'comforting', SCENE_3_MAX);
    await tapArt(page, canvas, view, SunProbe.boxWall);
    await advanceUntil(page, freePlayAgain, COMFORT_MAX);

    await tapArt(page, canvas, view, SunProbe.boxOpeningTap);
    await advance(page, 700);
    expect(navalIn(await sunState(page))?.activity).toBe('walking');
    const before = (await soundEvents(page)).length;
    await tapArt(page, canvas, view, SunProbe.boxWall);
    await advance(page, 100);
    expect((await boxTailState(page)).visible).toBe(true);

    await advanceUntil(
      page,
      (state) => navalIn(state)?.perch === 'box' && navalIn(state)?.activity === 'jumping',
      1_000,
      30,
    );
    expect((await boxTailState(page)).visible).toBe(false);
    const cues = async () =>
      (await soundEvents(page))
        .slice(before)
        .map(({ type }) => type)
        .filter((type) => ['box-tap', 'box-tail-end', 'jump', 'box-in'].includes(type));
    expect(await cues()).toEqual(['box-tap', 'box-tail-end', 'jump']);
    await advanceUntil(page, (state) => navalIn(state)?.rest === 'sit', 2_000);
    expect(await cues()).toEqual(['box-tap', 'box-tail-end', 'jump', 'box-in']);
    expect(problems).toEqual([]);
  });

  test('a companion jumping down at the gust lands, startles and stays in the box (review case)', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    const { canvas, view } = await openAtSun(page, viewport);
    // The child plays Misia and sends her up onto the windowsill.
    const misia = await groundOf(page, 'misia');
    await tapArt(page, canvas, view, { x: misia.x, y: misia.y - 70 });
    await advance(page, 1_200);
    await tapArt(page, canvas, view, Probe.sill);
    await advance(page, WALK_DONE);
    expect((await sunState(page)).cats.find((cat) => cat.name === 'misia')?.perch).toBe('sill');
    // Mrs Helenka is back by the dresser; the gust comes at the beat's `next`.
    const untilGust = await timeUntilGust(page);
    expect(untilGust).toBeGreaterThan(400);
    // Half a jump down before the gust: a floor tap sends Misia down, then
    // the child picks Naval, so Misia, in the air, is the companion. Her
    // landing carries that floor tap.
    const naval = await groundOf(page, 'naval');
    await recordMisia(page);
    await advance(page, untilGust - 240);
    await tapArt(page, canvas, view, Probe.floorRight);
    await tapArt(page, canvas, view, { x: naval.x, y: naval.y - 70 });
    const gust = await advanceUntil(page, (state) => state.stage !== 'gust-wait', 1_000, 40);
    expect(gust.hiding).toBe('misia');
    expect(gust.active).toBe('naval');
    expect(gust.cats.find((cat) => cat.name === 'misia')?.activity).toBe('jumping');
    expect((await soundEvents(page)).map(({ type }) => type)).not.toContain('startled');
    // She lands first, then startles: `scared` held, `cat-startled`.
    const landed = await advanceUntil(
      page,
      (state) => state.cats.find((cat) => cat.name === 'misia')?.activity !== 'jumping',
      1_000,
      40,
    );
    expect(landed.cats.find((cat) => cat.name === 'misia')?.perch).toBe('floor');
    const startled = await advanceUntil(
      page,
      (state) => state.cats.find((cat) => cat.name === 'misia')?.activity === 'holding',
      500,
      40,
    );
    expect(startled.cats.find((cat) => cat.name === 'misia')?.perch).toBe('floor');
    // From the air she went straight to her start, at most with a pause on
    // the floor: the floor tap her jump was for was not replayed as she landed.
    const did = await misiaDid(page);
    const jump = did.indexOf('jumping');
    expect(jump).toBeGreaterThanOrEqual(0);
    const start = did.indexOf('holding', jump);
    expect(start).toBeGreaterThan(jump);
    const paused = did.slice(jump + 1, start);
    expect(paused.filter((activity) => !['reacting', 'idle'].includes(activity))).toEqual([]);
    expect((await soundEvents(page)).map(({ type }) => type)).toContain('startled');
    // She hides, and the floor tap her jump was for never takes her out again.
    await advanceUntil(page, (state) => state.beat === 'comforting', SCENE_3_MAX);
    const seat = await groundOf(page, 'misia');
    await advance(page, 5_000);
    const later = await sunState(page);
    expect(later.hiding).toBe('misia');
    expect(later.stage).toBe('waiting');
    expect(later.cats.find((cat) => cat.name === 'misia')).toMatchObject({
      perch: 'box',
      activity: 'holding',
    });
    expect(await groundOf(page, 'misia')).toEqual(seat);

    expect(problems).toEqual([]);
  });

  test('a cat that sat down gets up as she bends to it, is stroked, and still answers the child', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    const { canvas, view } = await openAtSun(page, viewport);
    // Every walk ends sitting: Naval, sent off while she is still delighted.
    await page.evaluate(() => {
      Math.random = () => 0;
    });
    await tapArt(page, canvas, view, { x: 850, y: 850 });
    await advanceUntil(
      page,
      (state) => navalIn(state)?.rest === 'sit' && navalIn(state)?.activity === 'idle',
      WALK_DONE,
      200,
    );
    // She arrives and bends down: he gets up, and her hand lies on his back.
    const bending = await advanceUntil(page, (state) => state.stage === 'bending', 20_000, 200);
    expect(navalIn(bending)?.rest).toBe('stand');
    expect((await soundEvents(page)).map(({ type }) => type)).not.toContain('stroke');
    await advanceUntil(page, (state) => state.stage === 'stroking', 2_000, 200);
    expect((await soundEvents(page)).map(({ type }) => type)).toContain('stroke');
    // The child still plays: a floor tap walks him off, and the strokes fade.
    await tapArt(page, canvas, view, Probe.floorRight);
    await advanceUntil(page, (state) => navalIn(state)?.activity === 'walking', 1_000, 50);
    await advance(page, 1_000);
    expect((await soundEvents(page)).map(({ type }) => type)).toContain('stroke-end');

    expect(problems).toEqual([]);
  });

  test('the finger on the box keeps the purr deep only until it lets go', async ({ page }) => {
    const problems = watchErrors(page);
    const { canvas, view } = await openAtSun(page, viewport);
    await advanceUntil(page, (state) => state.beat === 'comforting', SCENE_3_MAX);
    // The finger lands on the box and stays down: the comforting starts.
    const { x, y } = await screenPoint(canvas, view, SunProbe.boxWall);
    await page.mouse.move(x, y);
    await page.mouse.down();
    const purrs = async () =>
      page.evaluate(() => {
        const events: unknown = Reflect.get(window, 'e2eSoundEvents');
        return (Array.isArray(events) ? events : [])
          .map((event: unknown) => ({
            type: String(Reflect.get(Object(event), 'type')),
            deep: Reflect.get(Object(event), 'deep') === true,
          }))
          .filter(({ type }) => type.startsWith('comfort-purr'));
      });
    // Naval walks over and lies down beside the box: the purr starts then.
    await advanceUntil(page, (state) => navalIn(state)?.activity === 'holding', COMFORT_MAX, 200);
    expect(await purrs()).toEqual([{ type: 'comfort-purr', deep: true }]);
    // Still held: it stays deep.
    await advance(page, 600);
    expect(await purrs()).toHaveLength(1);
    // Let go: the purr settles to its softer level at once.
    await page.mouse.up();
    await advance(page, 400);
    expect(await purrs()).toEqual([
      { type: 'comfort-purr', deep: true },
      { type: 'comfort-purr-calm', deep: false },
    ]);
    await advanceUntil(page, freePlayAgain, COMFORT_MAX);

    expect(problems).toEqual([]);
  });

  test('finishes comforting before visiting the kitchen and returns both cats to the floor', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    await recordSoundStarts(page);
    const { canvas, view } = await openAtSun(page, viewport, KITCHEN_PATH);
    const files = await exportedCueFiles(page, ['cat-purr-deep']);
    test.skip(!files?.length, 'the accepted comforting purr is absent');
    if (!files?.length) {
      return;
    }
    const lengths = await decodedLengths(page, files);
    await advanceUntil(page, (state) => state.beat === 'comforting', SCENE_3_MAX);
    // The ambience can have the same decoded length as the purr.
    const prior = (await soundStartsOf(page, lengths)).length;
    await tapArt(page, canvas, view, SunProbe.boxWall);
    await advanceUntil(page, (state) => navalIn(state)?.activity === 'holding', COMFORT_MAX, 100);
    await expect.poll(async () => (await soundStartsOf(page, lengths)).length).toBe(prior + 1);
    const purr = (await soundStartsOf(page, lengths))[prior];
    if (!purr) {
      throw new Error('the comforting purr did not start');
    }
    expect((await sunState(page)).stage).toBe('comforting');

    await tapArt(page, canvas, view, { x: 732, y: 420 });
    await page.clock.runFor(80);
    expect(
      await page.evaluate(() => window.capturedGame?.scene.getScene('Kitchen')?.scene.isActive()),
    ).toBe(false);
    expect(await soundEndOf(page, purr)).toBeNull();
    await finishDoorTravel(page, 'Kitchen');
    await tapArt(page, canvas, view, { x: 545, y: 420 });
    await finishDoorTravel(page, 'Room');
    expect(await sunState(page)).toMatchObject({ beat: 'sun-patch', hiding: null });
    expect(
      (await soundEvents(page))
        .filter(({ type }) => type === 'comfort-purr' || type === 'comfort-purr-end')
        .map(({ type }) => type),
    ).toEqual(['comfort-purr', 'comfort-purr-end']);

    await advanceUntil(page, freePlayAgain, COMFORT_MAX);
    await expect.poll(() => soundEndOf(page, purr)).not.toBeNull();

    // The box is now a toy. A second visit while a cat is playing inside
    // brings it back through the doorway without restoring the box occupant.
    await tapArt(page, canvas, view, SunProbe.boxOpeningTap);
    await advanceUntil(page, (state) => navalIn(state)?.perch === 'box', WALK_DONE);
    await tapArt(page, canvas, view, { x: 732, y: 420 });
    await finishDoorTravel(page, 'Kitchen');
    await tapArt(page, canvas, view, { x: 545, y: 420 });
    await finishDoorTravel(page, 'Room');
    expect((await sunState(page)).cats.every(({ perch }) => perch === 'floor')).toBe(true);
    expect(problems).toEqual([]);
  });

  test('goes on from scene 4 to 6: the sun patch, then one bowl, with no tap at all', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    const { canvas, view, look } = await openAtSun(page, viewport);
    await advanceUntil(page, (state) => state.beat === 'comforting', SCENE_3_MAX);
    await tapArt(page, canvas, view, SunProbe.boxWall);
    await advanceUntil(page, freePlayAgain, COMFORT_MAX);
    // The companion chases the patch by itself, again and again, until the sun dims...
    await advance(page, longestPatchWait());
    const bowl = await advanceUntil(page, (state) => state.beat === 'one-bowl', 90_000);
    expect(bowl.light).toBe('cloudy');
    // ...and the cats share the treats by themselves.
    await advance(page, longestBowlWait());
    const over = await advanceUntil(page, (state) => state.beat === 'good-night', 90_000);
    expect(over.cats.every((cat) => cat.perch === 'floor')).toBe(true);
    const events = (await soundEvents(page)).map(({ type }) => type);
    expect(events.filter((type) => type === 'sun-catch')).toHaveLength(CATCHES);
    for (const type of ['bowl-down', 'bowl-nudge', 'lick', 'eat-two', 'eat-two-end']) {
      expect(events).toContain(type);
    }
    expect(events.indexOf('bowl-down')).toBeGreaterThan(events.lastIndexOf('sun-catch'));
    // The room as scene 2 left it, to the end: no temple arm, the basket aside, the glasses on.
    const dresser = await page.evaluate(() => {
      const room = window.capturedGame?.scene.getScene('Room');
      return {
        arm: room?.children.getByName('glasses-peek')?.visible,
        glasses: room?.children.getByName('glasses')?.visible,
        basketX: room?.children.getByName('basket')?.x,
      };
    });
    expect(dresser).toEqual({ arm: false, glasses: false, basketX: BASKET_ASIDE_X });
    const { gap, behindBasket } = await glassesState(look);
    expect({ gap, behindBasket }).toEqual({ gap: 0, behindBasket: 0 });
    expect(await wears(page)).toBe(true);
    expect(problems).toEqual([]);
  });

  test('an empty box opening still plays the tail while the cats go to bed', async ({ page }) => {
    const problems = watchErrors(page);
    const { canvas, view } = await openAtSun(page, viewport);
    await advanceUntil(page, (state) => state.beat === 'comforting', SCENE_3_MAX);
    await tapArt(page, canvas, view, SunProbe.boxWall);
    await advanceUntil(page, freePlayAgain, COMFORT_MAX);
    await advanceUntil(
      page,
      (state) => state.beat === 'good-night' && state.stage === 'dusk',
      latestEnd(NO_TAP_REST.evening),
      2_000,
    );
    await tapArt(page, canvas, view, { x: 720, y: 820 });
    expect((await sunState(page)).stage).toBe('resting');
    const before = (await soundEvents(page)).length;
    await tapArt(page, canvas, view, SunProbe.boxOpeningTap);
    await advance(page, 100);
    expect((await boxTailState(page)).visible).toBe(true);
    const answer = (await soundEvents(page)).slice(before).map(({ type }) => type);
    expect(answer).toContain('box-tap');
    expect(answer).not.toContain('cat-tap');
    await advance(page, 600);
    expect((await boxTailState(page)).visible).toBe(false);
    const swishCues = async (after: number) =>
      (await soundEvents(page))
        .slice(after)
        .map(({ type }) => type)
        .filter((type) => ['box-tap', 'box-tail-end', 'night-purr'].includes(type));
    expect(await swishCues(before)).toEqual(['box-tap', 'box-tail-end']);

    // Both are lying down, but the story still takes toy taps until they
    // sleep. Start a swish that would ordinarily outlast that transition.
    await advanceUntil(
      page,
      (state) => state.cats.every(({ activity }) => activity === 'sleeping'),
      35_000,
      30,
    );
    await advance(page, NightShow.lie - 400);
    expect((await sunState(page)).stage).toBe('resting');
    const justBeforeSleep = (await soundEvents(page)).length;
    await tapArt(page, canvas, view, SunProbe.boxOpeningTap);
    await advance(page, 100);
    expect((await boxTailState(page)).visible).toBe(true);
    const night = await advanceUntil(page, (state) => state.stage === 'asleep', 500, 30);
    expect((await boxTailState(page)).visible).toBe(false);
    expect(await swishCues(justBeforeSleep)).toEqual(['box-tap', 'box-tail-end', 'night-purr']);
    expect(night.cats.every(({ perch }) => perch === 'floor')).toBe(true);
    await tapArt(page, canvas, view, SunProbe.boxOpeningTap);
    await advance(page, 100);
    expect(await swishCues(justBeforeSleep)).toEqual(['box-tap', 'box-tail-end', 'night-purr']);
    expect(problems).toEqual([]);
  });

  test('the cat still in the box answers a wall tap during the other cat’s walk to bed', async ({
    page,
  }) => {
    const problems = watchErrors(page);
    const { canvas, view } = await openAtSun(page, viewport);
    await advanceUntil(page, (state) => state.beat === 'comforting', SCENE_3_MAX);
    await tapArt(page, canvas, view, SunProbe.boxWall);
    await advanceUntil(page, freePlayAgain, COMFORT_MAX);
    await advanceUntil(
      page,
      (state) => state.beat === 'good-night' && state.stage === 'free',
      240_000,
    );
    await tapArt(page, canvas, view, SunProbe.boxOpeningTap);
    await advanceUntil(
      page,
      (state) => navalIn(state)?.perch === 'box' && navalIn(state)?.rest === 'sit',
      WALK_DONE,
    );
    const misia = await groundOf(page, 'misia');
    await tapArt(page, canvas, view, { x: misia.x, y: misia.y - 70 });
    expect((await sunState(page)).active).toBe('misia');
    await advanceUntil(
      page,
      (state) => state.stage === 'dusk',
      latestEnd(NO_TAP_REST.evening),
      2_000,
    );
    await tapArt(page, canvas, view, { x: 720, y: 820 });
    await advanceUntil(
      page,
      (state) => state.cats.find(({ name }) => name === 'misia')?.activity === 'walking',
      3_000,
      30,
    );
    const before = (await soundEvents(page)).length;
    const seat = await groundOf(page, 'naval');
    await tapArt(page, canvas, view, SunProbe.boxWall);
    const answer = (await soundEvents(page)).slice(before);
    expect(answer).toContainEqual({ type: 'cat-tap', cat: 'naval' });
    expect(answer.map(({ type }) => type)).not.toContain('box-tap');
    expect(await groundOf(page, 'naval')).toEqual(seat);
    expect(
      await page.evaluate(() => window.capturedGame?.scene.getScene('Room')?.waiting?.intents.size),
    ).toBe(0);
    const asleep = await advanceUntil(page, (state) => state.stage === 'asleep', 35_000);
    expect(asleep.cats.every(({ perch }) => perch === 'floor')).toBe(true);
    expect(
      (await soundEvents(page))
        .slice(before)
        .filter(({ type, cat }) => type === 'jump' && cat === 'naval'),
    ).toHaveLength(1);
    expect(problems).toEqual([]);
  });

  for (const hiding of ['naval', 'misia'] as const) {
    test(`the narrator names ${hiding} after the box and companion hints (with sound)`, async ({
      page,
    }) => {
      await recordSoundStarts(page);
      const { canvas, view } = await openAtSun(page, viewport);
      const cue = `n-hint-scared-${hiding}`;
      const files = await exportedCueFiles(page, [cue]);
      test.skip(!files?.length, 'the build has no exported fear hint');
      const lengths = await decodedLengths(page, files ?? []);
      if (hiding === 'naval') {
        const misia = await groundOf(page, 'misia');
        await tapArt(page, canvas, view, { x: misia.x, y: misia.y - 70 });
      }
      const hidden = await advanceUntil(page, (state) => state.beat === 'comforting', SCENE_3_MAX);
      expect(hidden.hiding).toBe(hiding);
      expect(await soundStartsOf(page, lengths)).toHaveLength(0);
      await advance(page, 21_000);
      const line = await untilStarted(page, lengths);
      expect(await narratorPlayed(page)).toContain(`scared-${hiding}`);
      logStart(cue, line);
      await tapArt(page, canvas, view, SunProbe.boxWall);
      await untilEnded(page, line);
    });
  }

  test('scene 4 starts by itself with no tap on the box, after the hints', async ({ page }) => {
    const problems = watchErrors(page);
    const { canvas, view } = await openAtSun(page, viewport);
    // The child plays Misia now, before the gust: Naval is the companion.
    const misia = await groundOf(page, 'misia');
    await tapArt(page, canvas, view, { x: misia.x, y: misia.y - 70 });
    await advance(page, 300);
    const hidden = await advanceUntil(page, (state) => state.beat === 'comforting', SCENE_3_MAX);
    expect(hidden.hiding).toBe('naval');
    expect(hidden.active).toBe('misia');
    // No tap: the box trembles, Misia looks, the narrator's line (skipped
    // without audio), twice; then Misia goes to comfort Naval by herself.
    await advance(page, longestComfortWait());
    const over = await advanceUntil(page, freePlayAgain, COMFORT_MAX);
    expect(over.active).toBe('misia');
    const events = (await soundEvents(page)).map(({ type }) => type);
    expect(events.filter((type) => type === 'box-tremble').length).toBeGreaterThanOrEqual(2);
    expect(events).toContain('comfort-purr');

    expect(problems).toEqual([]);
  });
});
