import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  expect,
  test,
  type BrowserContext,
  type Page,
  type Request,
  type Route,
} from '@playwright/test';
import kitchenLayout from '../art/kitchen/layout.json' with { type: 'json' };
import { E2E_FULL_GAME_DIR, E2E_OUT_DIR, KITCHEN_PATH } from '../playwright.config';
import { LATE_LIGHT_SETTLED, LATE_LIGHT_WARMED, LATE_LOAD_TIMEOUT } from '../src/scenes/late-svg';
import { BOWL_ROW, longestBowlWait } from '../src/game/bowl';
import { KEEPSAKE_KEY } from '../src/game/keepsake';
import { HELENKA_EXIT_FADE, HELENKA_REACH, helenkaWalkDuration } from '../src/game/helenka';
import { EVENING_PLAY_SPOTS, NightTiming, SLEEP_SPOTS } from '../src/game/night';
import { EARLIEST_DUSK, latestEnd, NO_TAP_REST } from '../src/game/session';
import {
  audioClock,
  decodedLengths,
  exportedCueFiles,
  hideSoundExport,
  recordSoundStarts,
  soundStartsOf,
  startedOneOf,
} from './audio';
import {
  advance,
  catIn,
  heard,
  openAt,
  resting,
  roomState,
  slowFrames,
  until,
  untilSlowly,
  type Opened,
  type RoomState,
} from './late-scenes';
import { captureGame } from './game';
import { finishDoorTravel } from './kitchen-clock';
import { startHost, type HostRequest, type TestHost } from './host';

/**
 * Game time until the evening at most: free play after scene 6 lasts while
 * the child plays, as long as the session budget leaves room (PlayStretch;
 * openAt starts scene 7 at EARLIEST_DUSK less its free play).
 */
const DUSK_MAX = latestEnd(NO_TAP_REST.evening) - (EARLIEST_DUSK - NightTiming.free) + 1_000;
/** Game time from the evening until both cats sleep, at most (a turn of the story). */
const ASLEEP_MAX = NightTiming.restAlone + 35_000;
/** Game time from then until Mrs Helenka has gone, at most, without sound. */
const GONE_MAX = 60_000;

/** The front half of the rug, clear of the cats and the bowl. */
const RUG = { x: 720, y: 820 };
/** The floor right of the rug. */
const FLOOR = { x: 1_450, y: 870 };
/**
 * The middle of the toy box on the dresser, and just above it on bare wall,
 * left of the pear print (toyBox in src/game/night.ts).
 */
const TOY = { x: 1_491, y: 290 };
const ABOVE_TOY = { x: 1_420, y: 222 };
/** The box on the windowsill (layout.json `box-two-holes`). */
const ON_SILL = { x: 895, y: 364 };

const playTime = async (page: Page): Promise<number> =>
  page.evaluate(() => window.e2eRoom?.playClock.now() ?? NaN);
const types = async (page: Page): Promise<string[]> => (await heard(page)).map(({ type }) => type);
const dusk = (state: RoomState): boolean => state.stage === 'dusk';
const asleep = (state: RoomState): boolean => state.stage === 'asleep';
const gone = (state: RoomState): boolean => state.errand === 'gone';
const eveningPlay = (state: RoomState): boolean => state.beat === 'evening-play' && resting(state);
const activities = (state: RoomState): string[] => state.cats.map(({ activity }) => activity);

/** A tap on a cat where it lies. */
async function tapSleeper(game: Opened, name: 'naval' | 'misia'): Promise<void> {
  const { x, y } = SLEEP_SPOTS[name];
  await game.tap({ x, y: y - 30 });
}

/** Goes through both doors using the room's art coordinates. */
async function visitKitchen(page: Page, game: Opened): Promise<void> {
  const { livingRoomDoor, kitchenDoor } = kitchenLayout;
  await game.tap({ x: livingRoomDoor.x + livingRoomDoor.width / 2, y: livingRoomDoor.y + 250 });
  await finishDoorTravel(page, 'Kitchen');
  await game.tap({ x: kitchenDoor.x + kitchenDoor.width / 2, y: kitchenDoor.y + 260 });
  await finishDoorTravel(page, 'Room');
}

/** The room as it stays after the good night. */
async function expectNight(page: Page): Promise<void> {
  const night = await roomState(page);
  expect(activities(night)).toEqual(['sleeping', 'sleeping']);
  expect(catIn(night, 'naval').at).toEqual(SLEEP_SPOTS.naval);
  expect(catIn(night, 'misia').at).toEqual(SLEEP_SPOTS.misia);
  expect(night).toMatchObject({ light: 'evening', keepsake: 'sill', helenkaShown: false });
  expect(night.keepsakeAt).toMatchObject(ON_SILL);
}

const remembered = async (page: Page): Promise<string | null> =>
  page.evaluate((key) => window.localStorage.getItem(key), KEEPSAKE_KEY);

/** Waits (the page clock stopped) until a freshly started room shows both cats asleep. */
async function freshRoom(page: Page): Promise<void> {
  await expect
    .poll(
      async () => {
        await page.clock.runFor(50);
        return page.evaluate(() => {
          const room = window.e2eRoom;
          const beat = room?.story?.beats[room.story.index]?.id ?? '';
          return `${beat} ${room?.cats?.map(({ activity }) => activity).join() ?? ''}`;
        });
      },
      { timeout: 30_000 },
    )
    .toBe('wake-up sleeping,sleeping');
}

/** Whether the evening light's picture has been loaded into the game. */
async function hasEveningLight(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const game: unknown = Reflect.get(window, 'capturedGame');
    const textures: unknown = Reflect.get(Object(game), 'textures');
    const exists: unknown = Reflect.get(Object(textures), 'exists');
    return typeof exists === 'function'
      ? Reflect.apply(exists, textures, ['room:light:evening']) === true
      : false;
  });
}

/** The root build the e2e web server made (in E2E_OUT_DIR), for a test host. */
const DIST = fileURLToPath(new URL(`../${E2E_OUT_DIR}`, import.meta.url));

/** Path of the evening light's picture in that build (read when a test runs, after the build). */
function eveningPath(): string {
  const name = readdirSync(join(DIST, 'assets')).find((file) =>
    /^light-evening-[\w-]+\.svg$/.test(file),
  );
  if (!name) {
    throw new Error(`no evening light in ${DIST}`);
  }
  return `/assets/${name}`;
}

/** Makes a test host answer the build's sound index, if any, as a host without one does. */
function hideSoundOnHost(host: TestHost): void {
  const folder = join(DIST, 'audio');
  const index = existsSync(folder)
    ? readdirSync(folder).find((file) => /^index-[0-9a-f]+\.json$/.test(file))
    : undefined;
  if (index) {
    host.replace(`/audio/${index}`, '<!doctype html><title>Happy</title>');
  }
}

/** Whether the page's current document is answered by a service worker. */
async function controlled(page: Page): Promise<boolean> {
  return page.evaluate(() => navigator.serviceWorker.controller !== null);
}

/**
 * Makes every document of `page` record the room's LATE_LIGHT_WARMED events
 * (src/scenes/late-svg.ts) in `window.e2eWarmed`, from the game's start.
 */
async function watchWarmed(page: Page): Promise<void> {
  await captureGame(page);
  await page.addInitScript((event) => {
    const warmed: unknown[] = [];
    Reflect.set(window, 'e2eWarmed', warmed);
    let game: unknown;
    // captureGame stores the game here as soon as it exists.
    Object.defineProperty(window, 'capturedGame', {
      configurable: true,
      get: () => game,
      set(value: unknown) {
        game = value;
        queueMicrotask(() => {
          const events: unknown = Reflect.get(Object(value), 'events');
          const on: unknown = Reflect.get(Object(events), 'on');
          if (typeof on === 'function') {
            Reflect.apply(on, events, [event, (detail: unknown) => warmed.push(detail)]);
          }
        });
      },
    });
  }, LATE_LIGHT_WARMED);
}

/**
 * Waits until the current document's request in the background for the
 * picture at `path` has ended (see watchWarmed), and every request for it
 * has been answered by `host`; returns what the room reported.
 */
async function warmedSettled(page: Page, host: TestHost, path: string): Promise<unknown> {
  const warmed = async (): Promise<unknown[]> =>
    page.evaluate(() => {
      const list: unknown = Reflect.get(window, 'e2eWarmed');
      return Array.isArray(list) ? [...list] : [];
    });
  await expect.poll(async () => (await warmed()).length, { timeout: 30_000 }).toBe(1);
  const count = (list: readonly HostRequest[]): number =>
    list.filter((request) => request.path === path).length;
  await expect.poll(() => count(host.requests) - count(host.answered), { timeout: 30_000 }).toBe(0);
  const [report] = await warmed();
  return report;
}

/** Opens the game on `host` (no page clock), and waits until its worker controls the page. */
async function firstVisit(page: Page, host: TestHost): Promise<void> {
  await page.goto(host.url);
  await expect
    .poll(
      async () => page.evaluate(() => navigator.serviceWorker.controller?.state === 'activated'),
      { timeout: 30_000 },
    )
    .toBe(true);
}

/**
 * With the host gone and the browser offline, opens scene 7 on `host` and
 * reaches dusk: the evening light comes from the worker's cache, and no
 * request reaches the host.
 */
async function duskOffline(page: Page, context: BrowserContext, host: TestHost): Promise<void> {
  const before = host.requests.length;
  host.setReachable(false);
  await context.setOffline(true);
  const game = await openAt(page, 'good-night', { origin: host.url });
  await expect.poll(async () => hasEveningLight(page), LOADED).toBe(true);
  await until(page, dusk, DUSK_MAX);
  await expect.poll(async () => lightShown(page), LOADED).toBe('evening');
  expect(host.requests.slice(before)).toEqual([]);
  expect(game.problems).toEqual([]);
}

/** Real time a picture takes to load, with the page clock stopped. */
const LOADED = { timeout: 15_000 };

/** The light whose picture the room shows now (not the one the story asked for). */
async function lightShown(page: Page): Promise<unknown> {
  return page.evaluate(() => Reflect.get(Object(window.e2eRoom), 'lightShown'));
}

/**
 * Whether a request for a late picture is a load of it (loadSvgImage in
 * src/scenes/late-svg.ts), not the room's unread request in the background
 * at its start (warmUp), which sends no referrer.
 */
async function isLoad(request: Request): Promise<boolean> {
  return (await request.allHeaders()).referer !== undefined;
}

/** How a request for the evening light's picture is answered. */
type EveningAnswer = 'network error' | 'html' | 'hold' | 'real';

/** Requests for the evening light's picture, answered as `answer` says at the time. */
interface EveningRequests {
  /** The loads (not the room's request in the background at its start). */
  readonly urls: string[];
  answer: EveningAnswer;
  /**
   * How the room's request in the background at its start is answered
   * (warmUp, which keeps a good answer for the loads): as `answer` unless set.
   */
  warmUpAnswer?: EveningAnswer | 'no-store picture';
  /** Answers the requests held so far with the real picture. */
  release(): Promise<void>;
}

/** Routes requests for the evening light's picture (answered with a network error at first). */
async function routeEveningLight(page: Page): Promise<EveningRequests> {
  const held: Route[] = [];
  const requests: EveningRequests = {
    urls: [],
    answer: 'network error',
    async release() {
      await Promise.all(held.splice(0).map(async (route) => route.fallback()));
    },
  };
  await page.route('**/light-evening*.svg', async (route) => {
    const load = await isLoad(route.request());
    if (load) {
      requests.urls.push(route.request().url());
    }
    const answer = load ? requests.answer : (requests.warmUpAnswer ?? requests.answer);
    switch (answer) {
      case 'no-store picture':
        // The picture, which the browser may not keep.
        await route.fulfill({
          status: 200,
          headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' },
          body: readFileSync(join(DIST, new URL(route.request().url()).pathname), 'utf8'),
        });
        break;
      case 'network error':
        await route.abort('failed');
        break;
      case 'html':
        // A host's error page, with status 200.
        await route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<!doctype html><html><body><h1>Not here</h1></body></html>',
        });
        break;
      case 'hold':
        held.push(route);
        break;
      case 'real':
        await route.fallback();
        break;
    }
  });
  return requests;
}

/** How many images in the room show the evening light's picture. */
async function eveningLayers(page: Page): Promise<number> {
  return page.evaluate(() => {
    const children: unknown = Reflect.get(Object(window.e2eRoom), 'children');
    const list: unknown = Reflect.get(Object(children), 'list');
    return Array.isArray(list)
      ? list.filter(
          (child: unknown) =>
            Reflect.get(Object(Reflect.get(Object(child), 'texture')), 'key') ===
            'room:light:evening',
        ).length
      : -1;
  });
}

/**
 * Records the room's late light loads as they end (LATE_LIGHT_SETTLED in
 * src/scenes/late-svg.ts), from now on, and returns the room's run now.
 */
async function watchSettled(page: Page): Promise<number> {
  return page.evaluate((event) => {
    const settled: unknown[] = [];
    Reflect.set(window, 'e2eSettled', settled);
    const game: unknown = Reflect.get(window, 'capturedGame');
    const events: unknown = Reflect.get(Object(game), 'events');
    const on: unknown = Reflect.get(Object(events), 'on');
    if (typeof on !== 'function') {
      throw new Error('no captured game');
    }
    Reflect.apply(on, events, [event, (detail: unknown) => settled.push(detail)]);
    return Number(Reflect.get(Object(window.e2eRoom), 'roomRun'));
  }, LATE_LIGHT_SETTLED);
}

/** The late light loads that ended since `watchSettled`. */
async function settledLoads(page: Page): Promise<unknown[]> {
  return page.evaluate(() => {
    const settled: unknown = Reflect.get(window, 'e2eSettled');
    return Array.isArray(settled) ? [...settled] : [];
  });
}

/** Whether a load of a late light is under way in the room. */
async function lightsLoading(page: Page): Promise<number> {
  return page.evaluate(() => {
    const loading: unknown = Reflect.get(Object(window.e2eRoom), 'lightsLoading');
    return loading instanceof Set ? loading.size : -1;
  });
}

/**
 * Problems other than those a failing-light test brings about itself: the
 * failed picture loads, and the page's worker registration finding no
 * registration, which is how Playwright blocks service workers (production
 * browsers resolve register() with one or reject).
 */
const withoutFailedLoads = (problems: readonly string[]): string[] =>
  problems.filter(
    (problem) =>
      !problem.includes('Failed to load resource') &&
      problem !== "page error: Cannot read properties of undefined (reading 'active')",
  );

test.describe('scene 7: good night', () => {
  // Real audio would make the story wait for Mrs Helenka's hum in real time
  // while these tests run game time fast: only the test about sound has it.
  test.beforeEach(async ({ page }, info) => {
    if (!info.title.includes('(with sound)')) {
      await hideSoundExport(page);
    }
  });

  test('follows scene 6, ends by itself, and the box is a toy at the next start (the child plays Misia)', async ({
    page,
  }) => {
    const game = await openAt(page, 'one-bowl', { child: 'misia', onward: true });
    // Scene 6, shared, as it really leaves the room.
    await until(page, (state) => state.stage === 'waiting' && !state.turn, 30_000);
    await game.tapCat('naval');
    await until(page, (state) => state.beat === 'good-night', 60_000);
    expect(await remembered(page)).toBeNull();
    const evening = await until(page, dusk, DUSK_MAX);
    expect(evening.light).toBe('evening');
    expect(evening.active).toBe('misia');
    // A tap on the rug brings their rest on at once, heard by the child's cat.
    const taps = (await types(page)).filter((type) => type === 'cat-tap').length;
    await game.tap(RUG);
    expect((await roomState(page)).stage).toBe('resting');
    expect((await types(page)).filter((type) => type === 'cat-tap')).toHaveLength(taps + 1);
    const night = await until(page, asleep, ASLEEP_MAX);
    // A tap on a sleeping cat: a sleepy answer, and it sleeps on. On the empty
    // bowl, wherever scene 6 has left it, a sleepy answer or a stir, never a
    // walk; anything else only makes a cat stir.
    await tapSleeper(game, 'misia');
    expect((await heard(page)).filter(({ type }) => type === 'sleepy')).toMatchObject([
      { cat: 'misia' },
    ]);
    await game.tap({ x: night.bowlX, y: BOWL_ROW - 25 });
    await game.tap(FLOOR);
    await until(page, gone, GONE_MAX, 500);
    await expectNight(page);
    const events = await types(page);
    const order = ['night-purr', 'box-sill', 'night-purr-end'].map((type) => events.indexOf(type));
    expect(order).toEqual(order.toSorted((a, b) => a - b));
    expect(order[0]).toBeGreaterThan(0);
    expect(events.slice(order[0])).not.toContain('walk-start');
    expect(events.slice(order[0])).not.toContain('cat-tap');
    // The empty room stays quiet until a child taps a sleeping cat.
    await game.tap(FLOOR);
    await game.tap({ x: 995, y: 480 });
    await advance(page, 5_000);
    await expectNight(page);
    await tapSleeper(game, 'naval');
    await advance(page, 180);
    // A second tap while Naval is still rising must not interrupt his slide.
    await tapSleeper(game, 'naval');
    const playing = await until(page, eveningPlay, 5_000);
    expect(playing).toMatchObject({ active: 'naval', light: 'evening', keepsake: 'toy' });
    expect(catIn(playing, 'naval').at).toEqual(EVENING_PLAY_SPOTS.naval);
    expect(catIn(playing, 'misia').at).toEqual(EVENING_PLAY_SPOTS.misia);
    await game.tap(FLOOR);
    await until(page, (state) => resting(state) && catIn(state, 'naval').at.x === FLOOR.x, 8_000);
    await game.tap({ x: 995, y: 480 });
    await until(page, (state) => catIn(state, 'naval').perch === 'sill', 8_000);
    expect(await remembered(page)).toBe('1');
    // The next launch.
    await page.reload();
    await freshRoom(page);
    expect(await roomState(page)).toMatchObject({ keepsake: 'toy', light: 'morning' });
    expect(game.problems).toEqual([]);
  });

  test('wakes the cats for a kitchen visit after good night and preserves evening play', async ({
    page,
  }) => {
    const game = await openAt(page, 'good-night', { path: KITCHEN_PATH });
    await until(page, gone, DUSK_MAX + ASLEEP_MAX + GONE_MAX, 500);
    await expectNight(page);

    await visitKitchen(page, game);
    const returned = await roomState(page);
    expect(returned).toMatchObject({
      beat: 'evening-play',
      light: 'evening',
      keepsake: 'toy',
      helenkaShown: false,
    });
    expect(returned.cats.every(({ perch }) => perch === 'floor')).toBe(true);
    const { x, y } = catIn(returned, 'misia').at;
    await game.tap({ x, y: y - 80 });
    await game.tap(FLOOR);
    const playing = await until(
      page,
      (state) => eveningPlay(state) && catIn(state, 'misia').at.x === FLOOR.x,
      8_000,
    );
    expect(playing).toMatchObject({ active: 'misia', light: 'evening', keepsake: 'toy' });
    await visitKitchen(page, game);
    await game.tap({ x: 1_300, y: FLOOR.y });
    await until(page, (state) => resting(state) && catIn(state, 'misia').at.x === 1_300, 8_000);
    expect(await remembered(page)).toBeNull();
    expect(game.problems).toEqual([]);
  });

  test('the full game remembers the box after visiting the kitchen and reloading', async ({
    page,
  }) => {
    const host = await startHost(
      fileURLToPath(new URL(`../${E2E_FULL_GAME_DIR}`, import.meta.url)),
    );
    try {
      const game = await openAt(page, 'good-night', { origin: host.url });
      expect(await remembered(page)).toBeNull();
      await until(page, gone, DUSK_MAX + ASLEEP_MAX + GONE_MAX, 500);
      await expectNight(page);
      await visitKitchen(page, game);
      expect(await remembered(page)).toBe('1');
      await page.reload();
      await freshRoom(page);
      expect(await roomState(page)).toMatchObject({ keepsake: 'toy', light: 'morning' });
      expect(game.problems).toEqual([]);
    } finally {
      await host.close();
    }
  });

  test('shares the bowl before a requested kitchen visit and resumes the evening', async ({
    page,
  }) => {
    await hideSoundExport(page);
    const game = await openAt(page, 'one-bowl', { path: KITCHEN_PATH, onward: true });
    await until(page, (state) => state.beat === 'one-bowl' && state.stage === 'waiting', 30_000);
    await visitKitchen(page, game);
    expect(await roomState(page)).toMatchObject({ beat: 'good-night' });
    expect(await types(page)).toContain('eat-two-end');
    expect(game.problems).toEqual([]);
  });

  test('keeps a kitchen request made during the last jump before bedtime', async ({ page }) => {
    await hideSoundExport(page);
    const game = await openAt(page, 'good-night', { path: KITCHEN_PATH });
    await game.tap({ x: 995, y: 480 });
    await until(page, (state) => catIn(state, 'naval').perch === 'sill' && resting(state), 8_000);
    await until(page, dusk, DUSK_MAX);
    const timeUntilRest = await page.evaluate(() => {
      const room = window.e2eRoom;
      const beat = room?.story.beats[room.story.index];
      return Number(Reflect.get(Object(beat), 'nextStage')) - (room?.playClock.now() ?? NaN);
    });
    await advance(page, timeUntilRest - 240);
    await game.tap(FLOOR);
    expect(await roomState(page)).toMatchObject({ stage: 'dusk' });
    expect(catIn(await roomState(page), 'naval').activity).toBe('jumping');

    const { livingRoomDoor, kitchenDoor } = kitchenLayout;
    await game.tap({ x: livingRoomDoor.x + livingRoomDoor.width / 2, y: livingRoomDoor.y + 250 });
    await until(page, asleep, ASLEEP_MAX);
    // At bedtime the floor only makes a cat stir. It did not issue another movement order.
    await game.tap(FLOOR);
    await until(page, (state) => state.beat === 'evening-play', GONE_MAX);
    await finishDoorTravel(page, 'Kitchen');
    await game.tap({ x: kitchenDoor.x + kitchenDoor.width / 2, y: kitchenDoor.y + 260 });
    await finishDoorTravel(page, 'Room');
    expect(await roomState(page)).toMatchObject({ beat: 'evening-play', keepsake: 'toy' });
    expect(game.problems).toEqual([]);
  });

  test('goes on from scene 6 to the end state with no tap at all', async ({ page }) => {
    const game = await openAt(page, 'one-bowl', { onward: true });
    await advance(page, longestBowlWait());
    await until(page, (state) => state.beat === 'good-night', 90_000, 500);
    await until(page, dusk, DUSK_MAX, 500);
    await until(page, asleep, ASLEEP_MAX, 500);
    await until(page, gone, GONE_MAX, 500);
    await expectNight(page);
    expect(await remembered(page)).toBe('1');
    const events = await types(page);
    for (const type of ['eat-two-end', 'night-purr', 'box-sill', 'night-purr-end']) {
      expect(events.filter((each) => each === type)).toHaveLength(1);
    }
    const last = events.length;
    await advance(page, 5_000);
    expect(await types(page)).toHaveLength(last);
    expect(game.problems).toEqual([]);
  });

  test('plays to its end with no tap, in portrait under reduced motion', async ({ page }) => {
    const game = await openAt(page, 'good-night', {
      viewport: { width: 375, height: 667 },
      reducedMotion: true,
    });
    await until(page, dusk, DUSK_MAX);
    await until(page, asleep, ASLEEP_MAX, 500);
    await until(page, gone, GONE_MAX, 500);
    await expectNight(page);
    expect(game.problems).toEqual([]);
  });

  test('works from the windowsill and in mid-jump; taps meanwhile are answered, none is kept', async ({
    page,
  }) => {
    const game = await openAt(page, 'good-night', { child: 'misia' });
    await game.tap({ x: 995, y: 480 });
    await until(page, (state) => catIn(state, 'misia').perch === 'sill', 8_000);
    await until(page, resting, 5_000);
    await game.tapCat('naval');
    await until(page, dusk, DUSK_MAX);
    // Naval walks; a tap on the cat up on the windowsill brings the rest on.
    await game.tap(FLOOR);
    await until(page, (state) => catIn(state, 'naval').activity === 'walking', 2_000, 20);
    await game.tap({ x: 995, y: 420 });
    expect((await roomState(page)).stage).toBe('resting');
    let sleeps = false;
    for (let i = 0; i < 40 && !sleeps; i++) {
      // oxlint-disable-next-line no-await-in-loop -- taps all the time, on the stopped clock
      await game.tap(i % 2 === 0 ? FLOOR : { x: 880, y: 480 });
      // oxlint-disable-next-line no-await-in-loop -- one step at a time
      await game.tapCat(i % 2 === 0 ? 'naval' : 'misia');
      // oxlint-disable-next-line no-await-in-loop -- one step at a time
      await advance(page, 380);
      // oxlint-disable-next-line no-await-in-loop -- read after each step
      sleeps = asleep(await roomState(page));
    }
    const sleep = await until(page, asleep, ASLEEP_MAX);
    expect(sleep.kept).toEqual([]);
    await until(page, gone, GONE_MAX, 500);
    await expectNight(page);
    expect(game.problems).toEqual([]);
  });

  test('a jump down for an older floor tap never sends a cat away from the rug', async ({
    page,
  }) => {
    const game = await openAt(page, 'good-night');
    await game.tap({ x: 995, y: 480 });
    await until(page, (state) => catIn(state, 'naval').perch === 'sill', 8_000);
    await until(page, dusk, DUSK_MAX);
    // Down for a floor tap; in mid-jump the rug: the newer tap is the one that counts.
    await game.tap(FLOOR);
    await until(page, (state) => catIn(state, 'naval').activity === 'jumping', 2_000, 20);
    await game.tap(RUG);
    expect((await roomState(page)).stage).toBe('resting');
    await until(page, asleep, ASLEEP_MAX);
    await advance(page, 3_000);
    const night = await roomState(page);
    expect(activities(night)).toEqual(['sleeping', 'sleeping']);
    expect(catIn(night, 'naval').at).toEqual(SLEEP_SPOTS.naval);
    expect(game.problems).toEqual([]);
  });

  test('a room restarted in the middle of it starts afresh', async ({ page }) => {
    const game = await openAt(page, 'good-night');
    await until(page, dusk, DUSK_MAX);
    await game.tap(RUG);
    await until(page, (state) => state.errand === 'holding', ASLEEP_MAX + GONE_MAX, 100);
    const held = await roomState(page);
    expect(held.keepsake).toBe('held');
    // In her hands the box is hers: a tap on it is one on her, whatever is behind it.
    const hums = (await types(page)).filter((type) => type === 'helenka-hum').length;
    await game.tap({ x: held.keepsakeAt.x + 20, y: held.keepsakeAt.y + 50 });
    expect((await types(page)).filter((type) => type === 'helenka-hum')).toHaveLength(hums + 1);
    await page.evaluate(() => {
      window.e2eRoom?.scene.restart();
    });
    await freshRoom(page);
    // The box never reached the windowsill: nothing is remembered.
    expect(await roomState(page)).toMatchObject({ keepsake: 'away', light: 'morning' });
    await advance(page, 5_000);
    expect(await remembered(page)).toBeNull();
    expect(game.problems).toEqual([]);
  });

  test('the next day the box is a toy on the dresser, and goes back onto the windowsill', async ({
    page,
  }) => {
    await page.addInitScript((key) => {
      window.localStorage.setItem(key, '1');
      // A resting cat only blinks: it looks up from rest, not out of an idle fidget.
      Math.random = () => 0.1;
    }, KEEPSAKE_KEY);
    const game = await openAt(page, 'good-night', { viewport: { width: 812, height: 375 } });
    expect((await roomState(page)).keepsake).toBe('toy');
    // It answers on its drawing and just above it; the child's cat looks up at it.
    const was = catIn(await roomState(page), 'naval').at;
    await game.tap(TOY);
    expect((await types(page)).filter((type) => type === 'toy-tap')).toHaveLength(1);
    expect(catIn(await roomState(page), 'naval').activity).toBe('reacting');
    await advance(page, 3_000);
    await game.tap(ABOVE_TOY);
    expect((await types(page)).filter((type) => type === 'toy-tap')).toHaveLength(2);
    expect(catIn(await roomState(page), 'naval').at).toEqual(was);
    await until(page, dusk, DUSK_MAX);
    await game.tap(RUG);
    await until(page, gone, ASLEEP_MAX + GONE_MAX, 500);
    await expectNight(page);
    expect(game.problems).toEqual([]);
  });

  test('keeps its order with long frames: the box goes up and down, the cats lie first', async ({
    page,
  }) => {
    const game = await openAt(page, 'good-night');
    await page.evaluate(() => {
      const room = window.e2eRoom;
      const seen = { highest: Infinity, writes: 0, asleepAt: '' };
      Reflect.set(window, 'e2eNight', seen);
      const setItem: unknown = Reflect.get(Storage.prototype, 'setItem');
      Reflect.set(
        Storage.prototype,
        'setItem',
        function counted(this: Storage, ...args: readonly string[]) {
          // Remembered only once the box stands on the windowsill, and once.
          seen.writes += room?.keepsake?.place() === 'sill' ? 1 : 100;
          if (typeof setItem === 'function') {
            Reflect.apply(setItem, this, args);
          }
        },
      );
      room?.events.on('postupdate', () => {
        const beat = room.story.beats[room.story.index];
        if (room.keepsake?.place() === 'held' && beat?.errand === 'placing') {
          seen.highest = Math.min(seen.highest, room.keepsake.rect().y);
        }
        if (beat?.stage === 'asleep' && seen.asleepAt === '') {
          seen.asleepAt = room.cats.map(({ position }) => Math.round(position.x)).join();
        }
      });
    });
    await slowFrames(page);
    await untilSlowly(page, dusk, 700);
    await game.tap(RUG);
    await untilSlowly(page, asleep, 700);
    await untilSlowly(page, gone, 700);
    await expectNight(page);
    const seen = await page.evaluate(() => {
      const night: unknown = Reflect.get(window, 'e2eNight');
      const of = (key: string): unknown => Reflect.get(Object(night), key);
      return {
        highest: Number(of('highest')),
        writes: Number(of('writes')),
        asleepAt: String(of('asleepAt')),
      };
    });
    // Lowered from well above its place, however late the frames came.
    expect(seen.highest).toBeLessThan(ON_SILL.y - 40);
    expect(seen.writes).toBe(1);
    expect(seen.asleepAt).toBe(`${SLEEP_SPOTS.naval.x},${SLEEP_SPOTS.misia.x}`);
    const events = await types(page);
    const order = ['night-purr', 'box-sill', 'night-purr-end'].map((type) => events.indexOf(type));
    expect(order).toEqual(order.toSorted((a, b) => a - b));
    expect(order[0]).toBeGreaterThan(0);
    // The end is quiet: no walk goes on, nothing sounds any more.
    const { length } = events;
    await advance(page, 8_000);
    expect(await types(page)).toHaveLength(length);
    expect(game.problems).toEqual([]);
  });

  test('leaves only past the edge of the view as it is, though it grows as she goes', async ({
    page,
  }) => {
    const game = await openAt(page, 'good-night', { viewport: { width: 375, height: 667 } });
    await page.evaluate(() => {
      const room = window.e2eRoom;
      const seen = { x: 0, edge: 0, shownAt: 0 };
      Reflect.set(window, 'e2eExit', seen);
      room?.events.on('postupdate', () => {
        if (room.helenka?.shown === true) {
          seen.shownAt = room.helenka.position.x;
        } else if (seen.edge === 0 && seen.shownAt > 0) {
          seen.x = seen.shownAt;
          seen.edge = room.viewRect.x + room.viewRect.width;
        }
      });
    });
    await until(page, dusk, DUSK_MAX);
    await game.tap(RUG);
    await until(page, (state) => state.errand === 'leaving', ASLEEP_MAX + GONE_MAX, 100);
    // Wider, as she walks out: the edge she must pass moves to the right.
    await advance(page, 300);
    await page.setViewportSize({ width: 1024, height: 375 });
    await until(page, gone, GONE_MAX, 250);
    const seen = await page.evaluate(() => {
      const exit: unknown = Reflect.get(window, 'e2eExit');
      return {
        x: Number(Reflect.get(Object(exit), 'x')),
        edge: Number(Reflect.get(Object(exit), 'edge')),
      };
    });
    expect(seen.edge).toBeGreaterThan(0);
    // HELENKA_REACH (260) in src/game/helenka.ts: her whole drawing past the edge.
    expect(seen.x).toBeGreaterThanOrEqual(seen.edge + 259);
    await expectNight(page);
    expect(game.problems).toEqual([]);
  });

  test('on a very wide screen leaves within her longest exit, fading past the room art', async ({
    page,
  }) => {
    const game = await openAt(page, 'good-night', { viewport: { width: 3840, height: 375 } });
    await until(page, dusk, DUSK_MAX);
    await game.tap(RUG);
    await until(page, (state) => state.errand === 'leaving', ASLEEP_MAX + GONE_MAX, 100);
    const from = await playTime(page);
    // Where she sets off, and the room art's width (layout.json), from the room itself.
    const start = await page.evaluate(() => {
      const helenka = window.e2eRoom?.helenka;
      const layout: unknown = Reflect.get(Object(helenka), 'layout');
      const canvas: unknown = Reflect.get(Object(layout), 'canvas');
      return {
        x: Number(helenka?.position.x),
        y: Number(helenka?.position.y),
        art: Number(Reflect.get(Object(canvas), 0)),
      };
    });
    await until(page, gone, GONE_MAX, 100);
    // helenkaExitLongest: to just past the room art's right edge, then the fade.
    const out = { x: start.art + HELENKA_REACH, y: start.y };
    const exit = helenkaWalkDuration(start, out) + HELENKA_EXIT_FADE;
    expect(start.art).toBeGreaterThan(0);
    // Within her longest exit, however wide the screen; slack: one 100 ms
    // step of the wait, and a frame or two at the end of each of her walks.
    expect((await playTime(page)) - from).toBeLessThanOrEqual(exit + 150);
    await expectNight(page);
    expect(game.problems).toEqual([]);
  });

  test('does not load the evening light with the room while the sun is out', async ({ page }) => {
    // Scene 5, the sun still out: the evening picture waits until the sun dims.
    const sunny = await openAt(page, 'sun-patch');
    expect(await hasEveningLight(page)).toBe(false);
    expect(sunny.problems).toEqual([]);
  });

  test('loads the evening light in the background, and it is there by dusk', async ({ page }) => {
    // Scene 7 opens after the sun has dimmed, which started the load: the
    // picture arrives with the clock stopped, before dusk.
    const game = await openAt(page, 'good-night');
    await expect.poll(async () => hasEveningLight(page), LOADED).toBe(true);
    expect((await roomState(page)).stage).not.toBe('dusk');
    const evening = await until(page, dusk, DUSK_MAX);
    expect(evening.light).toBe('evening');
    await expect.poll(async () => lightShown(page), LOADED).toBe('evening');
    expect(game.problems).toEqual([]);
  });

  test('asks for the evening light in the background as soon as the room starts', async ({
    page,
  }) => {
    await captureGame(page);
    // Notes every fetch with the room's play time when it is made.
    await page.addInitScript(() => {
      const calls: { url: string; at: number }[] = [];
      Reflect.set(window, 'e2eFetches', calls);
      const network = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        const game: unknown = Reflect.get(window, 'capturedGame');
        const scenes: unknown = Reflect.get(Object(game), 'scene');
        const getScene: unknown = Reflect.get(Object(scenes), 'getScene');
        const room: unknown =
          typeof getScene === 'function' ? Reflect.apply(getScene, scenes, ['Room']) : undefined;
        const clock: unknown = Reflect.get(Object(room), 'playClock');
        const now: unknown = Reflect.get(Object(clock), 'now');
        calls.push({
          url,
          at: typeof now === 'function' ? Number(Reflect.apply(now, clock, [])) : Number.NaN,
        });
        return network(input, init);
      };
    });
    await page.goto('./');
    const evening = async (): Promise<{ url: string; at: number } | undefined> =>
      page.evaluate(() => {
        const calls: unknown = Reflect.get(window, 'e2eFetches');
        return Array.isArray(calls)
          ? calls.find((call: { url: string; at: number }) => call.url.includes('light-evening'))
          : undefined;
      });
    await expect.poll(evening, { timeout: 30_000 }).toBeDefined();
    // Made as the room started, long before its first 2 s were over.
    expect((await evening())?.at).toBeLessThan(100);
  });

  test('loads the evening light from the worker cache when offline', async ({ page, context }) => {
    const host = await startHost(DIST);
    try {
      await firstVisit(page, host);
      await duskOffline(page, context, host);
    } finally {
      await context.setOffline(false);
      await host.close();
    }
  });

  test('an online visit that ends before scene 5 still leaves the evening light for offline', async ({
    page,
    context,
  }) => {
    const host = await startHost(DIST);
    const eveningAt = eveningPath();
    try {
      // No route on the page, so the browser's HTTP cache is on (see the
      // error-page test below). The sound export stays: the worker's install
      // checks every file of the build, the sound index included, and this
      // test goes only as far as dusk.
      await page.unrouteAll();
      // Every document of the page reports when its room's request in the
      // background has ended (LATE_LIGHT_WARMED).
      await watchWarmed(page);
      await firstVisit(page, host);
      // The first visit's request in the background has ended: none of it
      // can store the picture again once the cache is cleared.
      expect(await warmedSettled(page, host, eveningAt)).toEqual({
        light: 'evening',
        kept: true,
        requests: 1,
      });
      // Cache Storage is cleared, the registration stays (docs/pwa.md, Refill).
      await page.evaluate(async () => {
        await Promise.all((await caches.keys()).map(async (name) => caches.delete(name)));
      });
      // A visit meets an error page the host lets the browser keep for the
      // picture: nothing is stored, and the browser keeps that answer. How
      // many requests reach the host depends on whether the worker answers
      // this visit yet; either way the browser is left with the error page.
      host.replace(eveningAt, {
        body: '<!doctype html><html><body><h1>Not here</h1></body></html>',
        maxAge: 600,
        contentType: 'text/html; charset=utf-8',
      });
      // Until a visit is answered by the worker (a slow start may leave one
      // without it), so the next document is too: nothing may ask the host
      // for the picture past the worker once the picture is back.
      for (let visit = 0; visit < 3; visit++) {
        // oxlint-disable-next-line no-await-in-loop -- one visit after another
        await page.reload();
        // oxlint-disable-next-line no-await-in-loop -- its request settles first
        expect(await warmedSettled(page, host, eveningAt)).toEqual({
          light: 'evening',
          kept: false,
          requests: 2,
        });
        // oxlint-disable-next-line no-await-in-loop -- read after the visit
        if (await controlled(page)) {
          break;
        }
      }
      expect(await controlled(page)).toBe(true);
      expect(
        await page.evaluate(async (path) => (await caches.match(path)) !== undefined, eveningAt),
      ).toBe(false);
      // Now the host has the picture again. An online visit that ends in
      // scene 0, answered by the worker: the room's request in the
      // background at its start has had the worker store the picture again,
      // past the kept error page.
      const picture = readFileSync(join(DIST, eveningAt), 'utf8');
      host.replace(eveningAt, () => picture);
      await page.reload();
      // The first document since the picture is back, answered by the worker.
      expect(await controlled(page)).toBe(true);
      // The page's first request (as it asks, past the worker) brought the
      // picture: the worker met the kept error page and asked once more past
      // the HTTP cache by itself. Had it not, the page would have needed its
      // own second request.
      expect(await warmedSettled(page, host, eveningAt)).toEqual({
        light: 'evening',
        kept: true,
        requests: 1,
      });
      await expect
        .poll(
          async () =>
            page.evaluate(async (path) => (await caches.match(path)) !== undefined, eveningAt),
          { timeout: 30_000 },
        )
        .toBe(true);
      await duskOffline(page, context, host);
    } finally {
      await context.setOffline(false);
      await host.close();
    }
  });

  test("the worker refills the evening light from the browser's copy when the host no longer has it", async ({
    page,
    context,
  }) => {
    const host = await startHost(DIST);
    const eveningAt = eveningPath();
    const picture = readFileSync(join(DIST, eveningAt), 'utf8');
    const dropPicture = async (): Promise<void> => {
      await page.evaluate(async (path) => {
        for (const name of await caches.keys()) {
          // oxlint-disable-next-line no-await-in-loop -- one cache after another
          await (await caches.open(name)).delete(path);
        }
      }, eveningAt);
    };
    const cached = async (): Promise<boolean> =>
      page.evaluate(async (path) => (await caches.match(path)) !== undefined, eveningAt);
    try {
      // No route, so the HTTP cache is on; the sound export stays (the
      // worker's install checks it).
      await page.unrouteAll();
      // The host lets the browser keep the picture.
      host.replace(eveningAt, { body: picture, maxAge: 600, contentType: 'image/svg+xml' });
      await firstVisit(page, host);
      // Gone from the worker's cache: a visit refills it, and the browser
      // keeps a copy of the answer.
      await dropPicture();
      await page.reload();
      await expect.poll(cached, { timeout: 30_000 }).toBe(true);
      // Gone again, and now the host answers it with 404: the browser's copy
      // still refills the worker's cache, and the evening light comes.
      await dropPicture();
      host.replace(eveningAt, null);
      const game = await openAt(page, 'good-night', { origin: host.url });
      await until(page, dusk, DUSK_MAX);
      await expect.poll(async () => lightShown(page), LOADED).toBe('evening');
      expect(await cached()).toBe(true);
      expect(game.problems).toEqual([]);
    } finally {
      await context.setOffline(false);
      await host.close();
    }
  });

  test.describe('with the evening light failing', () => {
    // The worker would answer from its cache, past the failing route.
    test.use({ serviceWorkers: 'block' });

    for (const failure of ['network error', 'html'] as const) {
      test(`tries the evening light again at dusk when its first load got a ${failure}`, async ({
        page,
      }) => {
        const requests = await routeEveningLight(page);
        requests.answer = failure;
        const game = await openAt(page, 'good-night');
        // The load the dimmed sun started has failed, and nothing waits for it.
        await expect
          .poll(async () => requests.urls.length > 0 && (await lightsLoading(page)) === 0, LOADED)
          .toBe(true);
        expect(await hasEveningLight(page)).toBe(false);
        requests.answer = 'real';
        const tried = requests.urls.length;
        const evening = await until(page, dusk, DUSK_MAX);
        expect(evening.light).toBe('evening');
        // Dusk asks again; this time it comes, and the light changes to it.
        await expect.poll(async () => lightShown(page), LOADED).toBe('evening');
        expect(requests.urls).toHaveLength(tried + 1);
        expect(withoutFailedLoads(game.problems)).toEqual([]);
      });
    }

    test('goes on in the light it shows when the evening light never loads', async ({ page }) => {
      const requests = await routeEveningLight(page);
      const game = await openAt(page, 'good-night');
      await expect
        .poll(async () => requests.urls.length > 0 && (await lightsLoading(page)) === 0, LOADED)
        .toBe(true);
      // A network error: no second request past the HTTP cache.
      expect(requests.urls).toHaveLength(1);
      const evening = await until(page, dusk, DUSK_MAX);
      expect(evening.light).toBe('evening');
      // Dusk tries once more, and the story goes on without the picture.
      await expect
        .poll(async () => requests.urls.length === 2 && (await lightsLoading(page)) === 0, LOADED)
        .toBe(true);
      await until(page, asleep, ASLEEP_MAX);
      await until(page, gone, GONE_MAX, 500);
      await expectNight(page);
      expect(await hasEveningLight(page)).toBe(false);
      expect(await lightShown(page)).not.toBe('evening');
      // No further try after the one at dusk.
      expect(requests.urls).toHaveLength(2);
      expect(withoutFailedLoads(game.problems)).toEqual([]);
    });

    test('a load of the evening light that hangs counts as failed, and dusk tries again', async ({
      page,
    }) => {
      const requests = await routeEveningLight(page);
      requests.answer = 'hold';
      const game = await openAt(page, 'good-night');
      await expect.poll(() => requests.urls.length, LOADED).toBe(1);
      // The held request never answers; later ones do.
      requests.answer = 'real';
      const run = await watchSettled(page);
      await advance(page, LATE_LOAD_TIMEOUT);
      await expect
        .poll(async () => settledLoads(page), LOADED)
        .toEqual([{ light: 'evening', run, loaded: false, used: false }]);
      expect(await lightsLoading(page)).toBe(0);
      const evening = await until(page, dusk, DUSK_MAX);
      expect(evening.light).toBe('evening');
      await expect.poll(async () => lightShown(page), LOADED).toBe('evening');
      expect(requests.urls).toHaveLength(2);
      expect(withoutFailedLoads(game.problems)).toEqual([]);
    });

    test('a retry never reads an error page the browser kept in its cache', async ({ page }) => {
      const host = await startHost(DIST);
      const eveningAt = eveningPath();
      try {
        // No route on the page: Playwright turns the HTTP cache off while
        // there is one. The host keeps the sound export from the story
        // instead (see the beforeEach above).
        await page.unrouteAll();
        hideSoundOnHost(host);
        // The host answers the picture with an error page it lets the browser keep.
        host.replace(eveningAt, {
          body: '<!doctype html><html><body><h1>Not here</h1></body></html>',
          maxAge: 600,
          contentType: 'text/html; charset=utf-8',
        });
        const asked = (): number =>
          host.requests.filter(({ path, referer }) => path === eveningAt && referer !== '').length;
        const game = await openAt(page, 'good-night', { origin: host.url });
        await expect
          .poll(async () => asked() > 0 && (await lightsLoading(page)) === 0, LOADED)
          .toBe(true);
        expect(await hasEveningLight(page)).toBe(false);
        // Now the host has the picture; dusk asks the host again, not the cache.
        const picture = readFileSync(join(DIST, eveningAt), 'utf8');
        host.replace(eveningAt, () => picture);
        const tried = asked();
        await until(page, dusk, DUSK_MAX);
        await expect.poll(async () => lightShown(page), LOADED).toBe('evening');
        expect(asked()).toBe(tried + 1);
        expect(withoutFailedLoads(game.problems)).toEqual([]);
      } finally {
        await host.close();
      }
    });

    test("without a worker, the browser's copy serves when the host no longer has the picture", async ({
      page,
    }) => {
      const host = await startHost(DIST);
      const eveningAt = eveningPath();
      try {
        // No route, so the HTTP cache is on (see the error-page test).
        await page.unrouteAll();
        hideSoundOnHost(host);
        // The host lets the browser keep the picture.
        const picture = readFileSync(join(DIST, eveningAt), 'utf8');
        host.replace(eveningAt, { body: picture, maxAge: 600, contentType: 'image/svg+xml' });
        // A first visit: its request in the background leaves the browser a copy.
        await page.goto(host.url);
        await expect
          .poll(() => host.requests.filter(({ path }) => path === eveningAt).length, LOADED)
          .toBeGreaterThan(0);
        // Now the host answers the picture with 404.
        host.replace(eveningAt, null);
        const game = await openAt(page, 'good-night', { origin: host.url });
        await until(page, dusk, DUSK_MAX);
        await expect.poll(async () => lightShown(page), LOADED).toBe('evening');
        expect(withoutFailedLoads(game.problems)).toEqual([]);
      } finally {
        await host.close();
      }
    });

    test('without a worker, the picture the room kept at its start serves when the network is gone', async ({
      page,
    }) => {
      const requests = await routeEveningLight(page);
      // The room's request at its start gets the picture, marked no-store;
      // every load after it meets a network that is gone.
      requests.warmUpAnswer = 'no-store picture';
      const game = await openAt(page, 'good-night');
      await until(page, dusk, DUSK_MAX);
      await expect.poll(async () => lightShown(page), LOADED).toBe('evening');
      // The load decoded the kept text: it asked the network for nothing.
      expect(requests.urls).toEqual([]);
      expect(withoutFailedLoads(game.problems)).toEqual([]);
    });

    for (const moment of ['while the new room still loads', 'once the new room has started']) {
      test(`a load from before a restart of the room, arriving ${moment}, writes nothing into it`, async ({
        page,
      }) => {
        const requests = await routeEveningLight(page);
        requests.answer = 'hold';
        const game = await openAt(page, 'good-night');
        await expect.poll(() => requests.urls.length, LOADED).toBe(1);
        const run = await watchSettled(page);
        // The new room's loading is held at its background picture.
        const backgrounds: Route[] = [];
        let holdBackground = moment === 'while the new room still loads';
        await page.route('**/room-bg*.svg', async (route) => {
          await (holdBackground ? backgrounds.push(route) : route.fallback());
        });
        // The room starts over while the evening picture is on its way.
        await page.evaluate(() => {
          window.e2eRoom?.scene.restart();
        });
        if (holdBackground) {
          // The restart runs at the next steps of the game.
          await expect
            .poll(async () => {
              await page.clock.runFor(50);
              return backgrounds.length;
            }, LOADED)
            .toBe(1);
        } else {
          await freshRoom(page);
        }
        // The old load's picture arrives now, and is dropped: its load ends
        // loaded, for the old run, unused.
        await requests.release();
        await expect
          .poll(async () => settledLoads(page), LOADED)
          .toEqual([{ light: 'evening', run, loaded: true, used: false }]);
        if (holdBackground) {
          holdBackground = false;
          await Promise.all(backgrounds.map(async (route) => route.fallback()));
          await freshRoom(page);
        }
        await page.clock.runFor(100);
        expect(await hasEveningLight(page)).toBe(false);
        expect(await eveningLayers(page)).toBe(0);
        expect(await lightsLoading(page)).toBe(0);
        expect(await lightShown(page)).toBe('morning');
        expect(withoutFailedLoads(game.problems)).toEqual([]);
      });
    }
  });

  test('plays with the storage blocked, remembering nothing', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        get(): never {
          throw new DOMException('blocked', 'SecurityError');
        },
      });
    });
    const game = await openAt(page, 'good-night');
    expect((await roomState(page)).keepsake).toBe('away');
    await until(page, dusk, DUSK_MAX);
    await game.tap(RUG);
    await until(page, gone, ASLEEP_MAX + GONE_MAX, 500);
    await expectNight(page);
    expect(game.problems).toEqual([]);
  });

  test('the narrator says good night after her hum has ended (with sound)', async ({ page }) => {
    test.setTimeout(150_000);
    await recordSoundStarts(page);
    const game = await openAt(page, 'good-night');
    const files = await exportedCueFiles(page, ['n-goodnight']);
    const hums = await exportedCueFiles(page, ['hum-helenka-goodnight']);
    test.skip(!files?.length || !hums?.length, 'a build without the exported line speaks none');
    const lengths = await decodedLengths(page, files ?? []);
    const humLengths = await decodedLengths(page, hums ?? []);
    await game.tapCat('misia');
    // That tap has started audio (real time).
    await expect.poll(async () => audioClock(page), { timeout: 20_000 }).toBeGreaterThan(0.2);
    await until(page, dusk, DUSK_MAX);
    await game.tap(RUG);
    // The hum plays on the audio clock, in real time: the game waits for it.
    // Play time must not run ahead of real time here: the finale's voices
    // are started only if they end within its budget (play time).
    await expect
      .poll(
        async () => {
          await page.clock.runFor(100);
          return (await roomState(page)).errand;
        },
        { timeout: 120_000, intervals: [100] },
      )
      .toBe('leaving');
    expect(await startedOneOf(page, lengths)).toBe(true);
    expect(
      (await heard(page)).filter(({ type }) => type === 'narrator').map(({ line }) => line),
    ).toEqual(['goodnight']);
    // Her hum was heard to its end before the line began.
    const [hum] = await soundStartsOf(page, humLengths);
    const [line] = await soundStartsOf(page, lengths);
    if (!hum || !line) {
      throw new Error('no hum or no line was heard');
    }
    expect(line.at).toBeGreaterThanOrEqual(hum.at + hum.duration - 0.05);
    expect(game.problems).toEqual([]);
  });
});
