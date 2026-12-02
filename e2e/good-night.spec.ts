import { expect, test, type Page } from '@playwright/test';
import { BOWL_ROW, longestBowlWait } from '../src/game/bowl';
import { KEEPSAKE_KEY } from '../src/game/keepsake';
import { HELENKA_EXIT_FADE, HELENKA_REACH, helenkaWalkDuration } from '../src/game/helenka';
import { NightTiming, SLEEP_SPOTS } from '../src/game/night';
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
const activities = (state: RoomState): string[] => state.cats.map(({ activity }) => activity);

/** A tap on a cat where it lies. */
async function tapSleeper(game: Opened, name: 'naval' | 'misia'): Promise<void> {
  const { x, y } = SLEEP_SPOTS[name];
  await game.tap({ x, y: y - 30 });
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
    // The end: nothing more happens, whatever is tapped.
    await tapSleeper(game, 'naval');
    await game.tap(FLOOR);
    await game.tap({ x: 995, y: 480 });
    await advance(page, 5_000);
    await expectNight(page);
    expect(await remembered(page)).toBe('1');
    // The next launch.
    await page.reload();
    await freshRoom(page);
    expect(await roomState(page)).toMatchObject({ keepsake: 'toy', light: 'morning' });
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
