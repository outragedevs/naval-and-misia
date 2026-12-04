import { expect, type Locator, type Page } from '@playwright/test';
import { SAFE_HEIGHT, SAFE_WIDTH } from '../src/game/layout';
import { NightTiming } from '../src/game/night';
import { EARLIEST_DUSK } from '../src/game/session';
import { TEST_HOOK_PARAM } from '../src/test-hook';
import { captureGame, pauseClock } from './game';

/**
 * Driving scenes 5 to 7 (e2e/scenes-5-6.spec.ts, e2e/good-night.spec.ts): the room is opened, the
 * cats are woken and the story is put at the scene under test, as the scenes
 * before it leave the room (the basket pushed aside, the glasses gone from
 * under the dresser, the sunny light, Mrs Helenka at her place, her glasses
 * on). Everything then runs on the stopped page clock.
 */

type CatName = 'naval' | 'misia';

interface P {
  readonly x: number;
  readonly y: number;
}

/** A cat as the tests read it (RoomScene's own state: plain properties at run time). */
interface RoomCat {
  readonly name: CatName;
  readonly activity: string;
  readonly perch: string;
  readonly rest: string;
  readonly position: P;
  wake(): void;
}

interface RoomBeat {
  readonly id: string;
  readonly stage?: string;
  readonly catches?: number;
  readonly left?: number;
  readonly serving?: string;
  readonly errand?: string;
  enter(now: number): unknown;
}

interface RoomView {
  readonly cats: readonly RoomCat[];
  active: CatName;
  readonly seated?: CatName;
  readonly storyTurn: boolean;
  readonly light: string;
  readonly waiting: { readonly intents: ReadonlyMap<string, unknown> };
  readonly playClock: { now(): number; tick(delta: number): number };
  readonly story: { index: number; readonly beats: RoomBeat[] };
  readonly patch?: { middle(): P; shown(): boolean; rect(): P };
  readonly bowl?: {
    place(): string;
    middle(): number;
    treats(): readonly number[];
    drawn(): (P & { readonly width: number; readonly height: number }) | undefined;
    eat(treat: number): void;
  };
  readonly keepsake?: { place(): string; rect(): P };
  readonly dresser?: {
    pushBasket(done: () => void): void;
    pickUp(holder: () => { at: P; facing: 1; depth: number }): void;
    putAway(): void;
    staging(): { readonly basket: P; readonly glasses: string };
  };
  readonly props?: { yarnAt: P };
  readonly children: {
    getByName(name: string): {
      readonly visible: boolean;
      readonly depth: number;
      setPosition(x: number, y: number): { setDepth(depth: number): void };
    } | null;
  };
  readonly events: { on(event: string, listener: () => void): void };
  readonly helenka?: { readonly position: P; readonly shown: boolean; putOnGlasses(): void };
  readonly scene: { restart(): void; isActive(key: string): boolean };
  readonly viewRect: { readonly x: number; readonly width: number };
  apply(effects: unknown): void;
}

declare global {
  interface Window {
    /** The running Room scene, read from the captured game (late-scenes.ts). */
    readonly e2eRoom?: RoomView;
  }
}

/** Where the basket stands once Naval has pushed it aside (layout.json `basket`, its sunny place). */
export const BASKET_ASIDE_X = 1_467;

/** Where Mrs Helenka stands by the dresser (helenkaSpot in src/game/helenka.ts). */
const HELENKA_HOME = { x: 1195, y: 724 };

/** What the tests know of the room. */
export async function roomState(page: Page) {
  return page.evaluate(() => {
    const room = window.e2eRoom;
    const beat = room?.story.beats[room.story.index];
    return {
      beat: beat?.id ?? '',
      stage: beat?.stage ?? '',
      catches: beat?.catches ?? -1,
      serving: beat?.serving ?? '',
      errand: beat?.errand ?? '',
      active: room?.active ?? '',
      seated: room?.seated ?? '',
      turn: room?.storyTurn === true,
      light: room?.light ?? '',
      kept: [...(room?.waiting.intents.keys() ?? [])],
      patch: room?.patch?.middle() ?? { x: 0, y: 0 },
      patchShown: room?.patch?.shown() === true,
      bowl: room?.bowl?.place() ?? '',
      bowlX: room?.bowl?.middle() ?? 0,
      bowlDrawn: room?.bowl?.drawn() ?? { x: 0, y: 0, width: 0, height: 0 },
      treats: room?.bowl?.treats().length ?? -1,
      keepsake: room?.keepsake?.place() ?? '',
      keepsakeAt: room?.keepsake?.rect() ?? { x: 0, y: 0 },
      helenkaShown: room?.helenka?.shown === true,
      helenka: room?.helenka?.position ?? { x: 0, y: 0 },
      cats: (room?.cats ?? []).map((cat) => ({
        name: cat.name,
        activity: cat.activity,
        perch: cat.perch,
        rest: cat.rest,
        at: { x: cat.position.x, y: cat.position.y },
      })),
    };
  });
}

export type RoomState = Awaited<ReturnType<typeof roomState>>;

export function catIn(state: RoomState, name: CatName): RoomState['cats'][number] {
  const cat = state.cats.find((each) => each.name === name);
  if (!cat) {
    throw new Error(`no cat ${name}`);
  }
  return cat;
}

/** Both cats rest (an idle fidget included). */
export const resting = (state: RoomState): boolean =>
  state.cats.length === 2 &&
  state.cats.every(({ activity }) => activity === 'idle' || activity === 'fidgeting');

/** The types of every sound event so far, and for which cat. */
export async function heard(page: Page): Promise<{ type: string; cat: string; line: string }[]> {
  return page.evaluate(() => {
    const events: unknown = Reflect.get(window, 'e2eSoundEvents');
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- runs in the page
    const text = (event: unknown, key: string): string => {
      const value: unknown = Reflect.get(Object(event), key);
      return typeof value === 'string' ? value : '';
    };
    return (Array.isArray(events) ? events : []).map((event: unknown) => ({
      type: text(event, 'type'),
      cat: text(event, 'cat'),
      line: text(event, 'line'),
    }));
  });
}

async function draw(page: Page, on: boolean): Promise<void> {
  await page.evaluate((value) => {
    const drawing: unknown = Reflect.get(window, 'e2eDrawing');
    if (typeof drawing !== 'function') {
      throw new Error('no test hook');
    }
    Reflect.apply(drawing, undefined, [value]);
  }, on);
}

/** Lets `ms` of game time pass on the stopped clock, then draws one frame (20 ms). */
export async function advance(page: Page, ms: number): Promise<void> {
  await draw(page, false);
  await page.clock.runFor(ms);
  await draw(page, true);
  await page.clock.runFor(20);
}

/**
 * Lets game time pass, `step` at a time, until `check` passes; fails after
 * `budget` of it. Nothing is drawn on the way (a frame is slow on a
 * software-GL runner); one frame is at the end, for the taps after it.
 */
export async function until(
  page: Page,
  check: (state: RoomState) => boolean,
  budget: number,
  step = 250,
): Promise<RoomState> {
  let state = await roomState(page);
  if (check(state)) {
    return state;
  }
  await draw(page, false);
  for (let passed = 0; passed < budget && !check(state); passed += step) {
    // oxlint-disable-next-line no-await-in-loop -- step by step on the stopped clock
    await page.clock.runFor(step);
    // oxlint-disable-next-line no-await-in-loop -- read after each step
    state = await roomState(page);
  }
  expect(check(state), JSON.stringify(state)).toBe(true);
  await draw(page, true);
  await page.clock.runFor(20);
  return state;
}

/**
 * A run of slow frames. Phaser then takes a much longer one after them for
 * such a frame in its timers, while its tweens nearly stop for it (lag
 * smoothing): timers run ahead of the animations.
 */
export async function slowFrames(page: Page): Promise<void> {
  await draw(page, false);
  for (let i = 0; i < 15; i++) {
    // oxlint-disable-next-line no-await-in-loop -- one slow frame after the other
    await page.clock.fastForward(190);
  }
}

/** How many long frames pass between two looks (untilSlowly). */
const LOOK_EVERY = 4;

/**
 * The same with long frames: every frame comes `frame` ms after the last.
 * Fails after `frames` of them; `check` is asked every {@link LOOK_EVERY}.
 */
export async function untilSlowly(
  page: Page,
  check: (state: RoomState) => boolean,
  frame: number,
  frames = 1_200,
): Promise<RoomState> {
  await draw(page, false);
  let state = await roomState(page);
  for (let passed = 0; passed < frames && !check(state); passed += LOOK_EVERY) {
    for (let i = 0; i < LOOK_EVERY; i++) {
      // oxlint-disable-next-line no-await-in-loop -- one long frame after the other
      await page.clock.fastForward(frame);
    }
    // oxlint-disable-next-line no-await-in-loop -- read after each frame
    state = await roomState(page);
  }
  expect(check(state), JSON.stringify(state)).toBe(true);
  await draw(page, true);
  await page.clock.runFor(20);
  return state;
}

export interface Opened {
  readonly page: Page;
  readonly canvas: Locator;
  /** Console and page errors so far. */
  readonly problems: string[];
  tap(point: P): Promise<void>;
  /** A tap on a cat's body, where it stands now. */
  tapCat(name: CatName): Promise<void>;
}

/**
 * Plays scene 2's changes to the furniture by the room's own means: the
 * basket is pushed aside, the glasses are picked up and put on.
 */
async function leaveSceneTwo(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.e2eRoom?.dresser?.pushBasket(() => {});
  });
  await advance(page, 1_200);
  const left = await page.evaluate(() => {
    const room = window.e2eRoom;
    room?.dresser?.pickUp(() => ({ at: { x: 0, y: 0 }, facing: 1, depth: 0 }));
    room?.dresser?.putAway();
    const shown = ['glasses-peek', 'glasses', 'glasses-held'].filter(
      (name) => room?.children.getByName(name)?.visible !== false,
    );
    const staging = room?.dresser?.staging();
    return { shown, glasses: staging?.glasses, basketX: staging?.basket.x };
  });
  expect(left).toEqual({
    shown: [],
    glasses: 'gone',
    basketX: BASKET_ASIDE_X,
  });
}

/**
 * Records, frame by frame in the page, the most cats that hold a pose (a
 * head down in the bowl) at once while the cats eat together; read it with
 * {@link headsDown}.
 */
export async function recordHeadsDown(page: Page): Promise<void> {
  await page.evaluate(() => {
    const room = window.e2eRoom;
    const most = { eating: 0 };
    const from = room?.bowl?.treats().length ?? 0;
    Reflect.set(window, 'e2eHeadsDown', most);
    room?.events.on('postupdate', () => {
      // From the first bite to the last: holding the head down, or on its way up again.
      const treats = room.bowl?.treats().length ?? 0;
      const eating = treats > 0 && treats < from;
      const down = room.cats.filter(
        ({ activity }) => activity === 'holding' || (eating && activity === 'reacting'),
      ).length;
      most.eating = Math.max(most.eating, down);
    });
  });
}

export async function headsDown(page: Page): Promise<number> {
  return page.evaluate(() => {
    const most: unknown = Reflect.get(window, 'e2eHeadsDown');
    return Number(Reflect.get(Object(most), 'eating'));
  });
}

/** Lays the yarn ball with its middle on `point`, drawn in front of the bowl. */
export async function layYarnOn(page: Page, point: P): Promise<void> {
  await page.evaluate(({ x, y }) => {
    const room = window.e2eRoom;
    const yarn = room?.children.getByName('yarn');
    const bowl = room?.children.getByName('bowl');
    if (!room?.props || !yarn || !bowl) {
      throw new Error('no yarn or bowl');
    }
    // YARN_BALL in src/game/props.ts: the ball's middle in its drawing.
    room.props.yarnAt = { x: x - 34, y: y - 34 };
    yarn.setPosition(x, y).setDepth(bowl.depth + 0.01);
  }, point);
  await advance(page, 20);
}

/** Taps an art point: the safe area is centred in the 2000×1000 art canvas and always visible. */
function tapper(page: Page, viewport: { width: number; height: number }) {
  const scale = Math.min(viewport.width / SAFE_WIDTH, viewport.height / SAFE_HEIGHT);
  return async ({ x, y }: P): Promise<void> => {
    await page.mouse.click(
      viewport.width / 2 + (x - 1000) * scale,
      viewport.height / 2 + (y - 500) * scale,
    );
  };
}

/**
 * Opens the game on the stopped clock and puts the story at `beat`, the room
 * as scene 4 (5, 6) leaves it and both cats awake at their start places. The
 * story ends with scene 6, as the tests of scenes 5 and 6 read it, unless it
 * opens at scene 7 or goes `onward` to it.
 */
export async function openAt(
  page: Page,
  beat: 'sun-patch' | 'one-bowl' | 'good-night',
  {
    viewport = { width: 1280, height: 800 },
    child = 'naval',
    reducedMotion = false,
    onward = false,
    origin,
    path = './',
  }: {
    viewport?: { width: number; height: number };
    child?: CatName;
    reducedMotion?: boolean;
    onward?: boolean;
    /** Where the game is served, if not at the e2e server (a test host). */
    origin?: string;
    /** A build served on the same origin under a separate base path. */
    path?: string;
  } = {},
): Promise<Opened> {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      problems.push(`console error: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => {
    problems.push(`page error: ${error.message}`);
  });
  await captureGame(page);
  await page.addInitScript(() => {
    Object.defineProperty(window, 'e2eRoom', {
      get(): unknown {
        const scenes: unknown = Reflect.get(Object(Reflect.get(window, 'capturedGame')), 'scene');
        const getScene: unknown = Reflect.get(Object(scenes), 'getScene');
        return typeof getScene === 'function'
          ? Reflect.apply(getScene, scenes, ['Room'])
          : undefined;
      },
    });
  });
  if (reducedMotion) {
    await page.emulateMedia({ reducedMotion: 'reduce' });
  }
  await page.clock.install();
  await page.setViewportSize(viewport);
  const url = `${path}?${TEST_HOOK_PARAM}`;
  await page.goto(origin ? new URL(url, origin).href : url);
  const canvas = page.locator('#game canvas');
  await expect(canvas).toHaveCount(1, { timeout: 30_000 });
  // The art loads in real time; the cats then sleep.
  await expect
    .poll(
      async () =>
        page.evaluate(() => window.e2eRoom?.cats?.map(({ activity }) => activity).join(',') ?? ''),
      { timeout: 30_000 },
    )
    .toBe('sleeping,sleeping');
  await pauseClock(page);
  await page.evaluate(() => {
    for (const cat of window.e2eRoom?.cats ?? []) {
      cat.wake();
    }
  });
  await until(page, resting, 5_000);
  await leaveSceneTwo(page);
  await page.evaluate(
    ({ id, active, home, goOn, dusk }) => {
      const room = window.e2eRoom;
      const index = room?.story.beats.findIndex((each) => each.id === id) ?? -1;
      const target = room?.story.beats[index];
      if (!room || !target) {
        throw new Error(`no beat ${id}`);
      }
      room.active = active;
      room.apply([
        { kind: 'helenka-appear', at: home, facing: 1 },
        { kind: 'curtains-open' },
        { kind: 'window-open' },
        { kind: 'light', light: 'sunny' },
        ...(id === 'sun-patch' ? [] : [{ kind: 'light', light: 'cloudy' }]),
        // Scene 6 leaves the empty bowl on the floor.
        ...(id === 'good-night' ? [{ kind: 'bowl-take' }, { kind: 'bowl-set' }] : []),
      ]);
      if (id === 'good-night') {
        for (const treat of room.bowl?.treats() ?? []) {
          room.bowl?.eat(treat);
        }
      } else if (!goOn) {
        room.story.beats.splice(room.story.beats.findIndex((each) => each.id === 'good-night'));
      }
      room.helenka?.putOnGlasses();
      if (id === 'good-night') {
        // As far into the session as scenes 0 to 6 at their briskest: the
        // evening then comes after its usual free play (EARLIEST_DUSK).
        while (room.playClock.now() < dusk) {
          room.playClock.tick(100);
        }
      }
      room.story.index = index;
      room.apply(target.enter(room.playClock.now()));
    },
    {
      id: beat,
      active: child,
      home: HELENKA_HOME,
      goOn: onward,
      dusk: EARLIEST_DUSK - NightTiming.free,
    },
  );
  // A long cross-fade in the light; nothing of the beat is due before it.
  await advance(page, 20);
  const tap = tapper(page, viewport);
  return {
    page,
    canvas,
    problems,
    tap,
    async tapCat(name) {
      const { at } = catIn(await roomState(page), name);
      await tap({ x: at.x, y: at.y - 60 });
    },
  };
}
