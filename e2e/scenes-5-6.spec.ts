import { expect, test, type Page } from '@playwright/test';
import { KITCHEN_PATH } from '../playwright.config';
import { BOWL_ROW, BOWL_X, longestBowlWait, SEAT, TREATS } from '../src/game/bowl';
import { CATCHES, longestPatchWait, PatchTiming } from '../src/game/patch';
import {
  audioClock,
  decodedLengths,
  exportedCueFiles,
  recordSoundStarts,
  startedOneOf,
} from './audio';
import {
  advance,
  catIn,
  heard,
  headsDown,
  layYarnOn,
  openAt,
  recordHeadsDown,
  resting,
  roomState,
  slowFrames,
  until,
  untilSlowly,
  type Opened,
  type RoomState,
} from './late-scenes';

/** Game time a chase takes at most, the patch's slipping away included. */
const CHASE_MAX = 25_000;
/** Game time until the bowl stands and both cats are at their places. */
const SERVED = 30_000;
/** Game time a bite, and the sharing, take at most. */
const BITE_MAX = 25_000;
const SHARE_MAX = 45_000;

const types = async (page: Page): Promise<string[]> => (await heard(page)).map(({ type }) => type);
const count = (all: readonly string[], type: string): number =>
  all.filter((each) => each === type).length;

const waiting = (state: RoomState): boolean => state.stage === 'waiting' && !state.turn;

/** Naval walks, of the child's own accord. */
const navalWalks = (state: RoomState): boolean =>
  !state.turn && catIn(state, 'naval').activity === 'walking';

/** The bowl as a child taps it: its front, below the treats. */
const bowlAt = (state: RoomState) => ({ x: state.bowlX, y: BOWL_ROW - 5 });

/** Waits for the patch to lie still, taps it and waits for the catch. */
async function chaseOnce(game: Opened): Promise<RoomState> {
  const { page } = game;
  const before = await until(page, waiting, CHASE_MAX);
  await game.tap(before.patch);
  expect((await roomState(page)).stage).toBe('chasing');
  return until(page, (state) => state.catches === before.catches + 1, CHASE_MAX, 40);
}

test.describe('scene 5: the sun patch', () => {
  test('both cats chase the patch, it slips away, and the sun dims', async ({ page }) => {
    const game = await openAt(page, 'sun-patch');
    const home = (await roomState(page)).patch;
    const places: number[] = [];
    const start = await roomState(page);
    for (let i = 1; i <= CATCHES; i++) {
      // oxlint-disable-next-line no-await-in-loop -- one chase after the other
      const caught = await chaseOnce(game);
      // Heard the moment the paws land on the patch, where it lies then.
      // oxlint-disable-next-line no-await-in-loop -- read after each chase
      expect(count(await types(page), 'sun-catch')).toBe(i);
      const near = caught.cats.filter(({ at }) => Math.abs(at.y - caught.patch.y) < 120);
      expect(near.length).toBeGreaterThan(0);
      places.push(Math.round(caught.patch.x));
      // oxlint-disable-next-line no-await-in-loop -- both cats have run
      const over = await until(page, (state) => !state.turn, CHASE_MAX, 40);
      if (i === 1) {
        for (const cat of over.cats) {
          const was = catIn(start, cat.name).at;
          expect(Math.hypot(cat.at.x - was.x, cat.at.y - was.y)).toBeGreaterThan(20);
        }
      }
      const [first, second] = over.cats;
      expect(Math.abs((first?.at.x ?? 0) - (second?.at.x ?? 0))).toBeGreaterThan(200);
    }
    expect(new Set(places).size).toBeGreaterThanOrEqual(3);
    expect(places[0]).not.toBe(Math.round(home.x));
    const dim = await until(page, (state) => state.light === 'cloudy', 10_000);
    expect(dim.active).toBe('naval');
    const bowl = await until(page, (state) => state.beat === 'one-bowl', 10_000);
    expect(bowl.patchShown).toBe(false);
    expect(game.problems).toEqual([]);
  });

  for (const [name, viewport] of [
    ['portrait', { width: 375, height: 667 }],
    ['small landscape', { width: 812, height: 375 }],
  ] as const) {
    test(`plays in ${name} under reduced motion (the child plays Misia)`, async ({ page }) => {
      const game = await openAt(page, 'sun-patch', {
        viewport,
        reducedMotion: true,
        child: 'misia',
      });
      for (let i = 1; i <= CATCHES; i++) {
        // oxlint-disable-next-line no-await-in-loop -- one chase after the other
        await chaseOnce(game);
      }
      const bowl = await until(page, (state) => state.beat === 'one-bowl', 15_000);
      expect(bowl.active).toBe('misia');
      expect(game.problems).toEqual([]);
    });
  }

  test('keeps a late tap on the slipping patch: it beats an older floor tap, not a newer one', async ({
    page,
  }) => {
    const game = await openAt(page, 'sun-patch');
    const first = await until(page, waiting, CHASE_MAX);
    await game.tap(first.patch);
    await advance(page, 200);
    // A floor tap during the chase, then the patch, already slipping away.
    await game.tap({ x: 1_450, y: 870 });
    expect((await roomState(page)).kept).toEqual(['naval']);
    const slipping = await until(page, (state) => state.catches === 1, CHASE_MAX, 40);
    expect(slipping.stage).toBe('slipping');
    await game.tap(slipping.patch);
    // The newer tap has the floor tap's place: no walk for it, now or later.
    expect((await roomState(page)).kept).toEqual([]);
    // No further tap: the second chase follows by itself once it lies still.
    const second = await until(page, (state) => state.catches === 2, CHASE_MAX, 40);
    await until(page, (state) => !state.turn && resting(state), CHASE_MAX);
    const stays = catIn(await roomState(page), 'naval').at;
    await advance(page, 2_000);
    expect(catIn(await roomState(page), 'naval').at).toEqual(stays);
    expect(second.patch.x).not.toBe(slipping.patch.x);
    // The patch, slipping, then a newer floor tap: both, in that order.
    const third = await until(page, waiting, CHASE_MAX);
    await game.tap(third.patch);
    const slips = await until(page, (state) => state.catches === 3, CHASE_MAX, 40);
    await game.tap(slips.patch);
    await game.tap({ x: 1_300, y: 870 });
    expect((await roomState(page)).kept).toEqual(['naval']);
    // The chase is over, the next one is still to come: the walk waits for it.
    const between = await until(page, (state) => !state.turn, 5_000, 40);
    expect(between).toMatchObject({ stage: 'slipping', kept: ['naval'] });
    await until(page, (state) => state.catches === 4, CHASE_MAX, 40);
    await until(page, navalWalks, CHASE_MAX, 40);
    expect(game.problems).toEqual([]);
  });

  test('a tap on the patch works while the other cat sits on the windowsill', async ({ page }) => {
    const game = await openAt(page, 'sun-patch', { child: 'misia' });
    await game.tap({ x: 995, y: 480 });
    await until(page, (state) => catIn(state, 'misia').perch === 'sill', 8_000);
    await until(page, resting, 5_000);
    // The child plays Naval from now on; Misia stays up there.
    await game.tapCat('naval');
    await until(page, waiting, 20_000);
    await chaseOnce(game);
    const over = await until(page, (state) => !state.turn && resting(state), CHASE_MAX);
    expect(over.active).toBe('naval');
    expect(over.cats.map(({ perch }) => perch)).toEqual(['floor', 'floor']);
    await until(page, waiting, CHASE_MAX);
    expect(game.problems).toEqual([]);
  });

  test("a tap on the patch beats the older walk and jump; a newer floor tap waits for the chase's end", async ({
    page,
  }) => {
    const game = await openAt(page, 'sun-patch');
    await until(page, waiting, 20_000);
    // Naval is on his way up onto the windowsill...
    await game.tap({ x: 995, y: 480 });
    await until(page, (state) => catIn(state, 'naval').activity === 'walking', 2_000, 20);
    // ...the patch is tapped: he stops, chases, and does not go up afterwards.
    const { patch } = await roomState(page);
    await game.tap(patch);
    await until(page, (state) => state.catches === 1, CHASE_MAX, 40);
    const over = await until(page, (state) => !state.turn && resting(state), CHASE_MAX);
    expect(over.kept).toEqual([]);
    await advance(page, 2_000);
    expect(catIn(await roomState(page), 'naval').perch).toBe('floor');
    // A floor tap during the next chase is answered and carried out after it.
    const next = await until(page, waiting, CHASE_MAX);
    await game.tap(next.patch);
    await advance(page, 200);
    await game.tap({ x: 560, y: 860 });
    expect((await roomState(page)).kept).toEqual(['naval']);
    await until(page, (state) => state.catches === 2, CHASE_MAX, 40);
    await until(page, (state) => !state.turn && state.kept.length === 0, CHASE_MAX, 40);
    await advance(page, 200);
    const end = await until(page, resting, 8_000);
    expect(catIn(end, 'naval').at.x).toBeLessThan(700);
    expect(game.problems).toEqual([]);
  });

  test('a newer windowsill tap replaces a kitchen visit queued during the chase', async ({
    page,
  }) => {
    const game = await openAt(page, 'sun-patch', { path: KITCHEN_PATH });
    const ready = await until(page, waiting, CHASE_MAX);
    await game.tap(ready.patch);
    await until(page, (state) => state.turn, 3_000, 40);
    await game.tap({ x: 732, y: 420 });
    await game.tap({ x: 995, y: 480 });
    expect(await roomState(page)).toMatchObject({ turn: true, kept: ['naval'] });

    await until(page, (state) => !state.turn && catIn(state, 'naval').perch === 'sill', CHASE_MAX);
    expect(await page.evaluate(() => window.e2eRoom?.scene.isActive('Kitchen'))).toBe(false);
    expect(game.problems).toEqual([]);
  });

  test('a cat in mid-jump, and cats tapped all the time, never hold the chase', async ({
    page,
  }) => {
    const game = await openAt(page, 'sun-patch');
    await until(page, waiting, 20_000);
    await game.tap({ x: 995, y: 480 });
    await until(page, (state) => catIn(state, 'naval').activity === 'jumping', 8_000, 20);
    const { patch } = await roomState(page);
    await game.tap(patch);
    let state = await roomState(page);
    for (let i = 0; i < 60 && state.catches === 0; i++) {
      // oxlint-disable-next-line no-await-in-loop -- a tap every 300 ms, on one cat then the other
      await game.tapCat(i % 2 === 0 ? 'misia' : 'naval');
      // oxlint-disable-next-line no-await-in-loop -- on the stopped clock
      await advance(page, 280);
      // oxlint-disable-next-line no-await-in-loop -- read after each step
      state = await roomState(page);
    }
    expect(state.catches).toBe(1);
    await until(page, (now) => !now.turn && resting(now), CHASE_MAX);
    expect(game.problems).toEqual([]);
  });

  test('is caught every time with long frames', async ({ page }) => {
    const game = await openAt(page, 'sun-patch');
    await slowFrames(page);
    for (let i = 1; i <= CATCHES; i++) {
      // oxlint-disable-next-line no-await-in-loop -- one chase after the other
      const before = await untilSlowly(page, waiting, 700);
      // oxlint-disable-next-line no-await-in-loop -- one chase after the other
      await game.tap(before.patch);
      // oxlint-disable-next-line no-await-in-loop -- one chase after the other
      await untilSlowly(page, (state) => state.catches === i, 700);
    }
    await untilSlowly(page, (state) => state.beat === 'one-bowl', 700);
    expect(count(await types(page), 'sun-catch')).toBe(CATCHES);
    expect(game.problems).toEqual([]);
  });

  test('leads onward with no tap: the patch shimmers, then the companion chases by itself', async ({
    page,
  }) => {
    const game = await openAt(page, 'sun-patch');
    const first = await until(page, waiting, 20_000);
    // The first hint: the patch moves; the hit area with it.
    await advance(page, PatchTiming.firstHint + 400);
    const shimmer = await roomState(page);
    expect(Math.abs(shimmer.patch.x - first.patch.x)).toBeGreaterThan(5);
    // The second: the companion (Misia) looks at it.
    await until(
      page,
      (state) => catIn(state, 'misia').activity === 'reacting',
      PatchTiming.nextHint + 3_000,
      40,
    );
    await advance(page, longestPatchWait() - PatchTiming.nextHint);
    const over = await until(page, (state) => state.light === 'cloudy', 60_000);
    expect(over.active).toBe('naval');
    expect(count(await types(page), 'sun-catch')).toBe(CATCHES);
    expect(game.problems).toEqual([]);
  });
});

test.describe('scene 6: one bowl', () => {
  test('a floor tap replaces a queued kitchen visit while the bowl is being served', async ({
    page,
  }) => {
    const game = await openAt(page, 'one-bowl', { path: KITCHEN_PATH });
    await until(page, (state) => state.stage === 'serving' && state.turn && !!state.seated, SERVED);
    await game.tap({ x: 732, y: 420 });
    await game.tap({ x: 560, y: 860 });
    expect(await roomState(page)).toMatchObject({ turn: true, kept: ['naval'] });

    await until(page, (state) => waiting(state) && catIn(state, 'naval').at.x === 560, SERVED);
    expect(await types(page)).not.toContain('eat-two');
    expect(await page.evaluate(() => window.e2eRoom?.scene.isActive('Kitchen'))).toBe(false);
    expect(game.problems).toEqual([]);
  });
  test('is served, and shared at once with a tap on the companion (the child plays Naval)', async ({
    page,
  }) => {
    const game = await openAt(page, 'one-bowl', { child: 'naval' });
    // The bowl is heard as it stands on the floor, not before.
    const set = await until(page, (state) => state.bowl === 'floor', SERVED, 40);
    expect(count(await types(page), 'bowl-down')).toBe(1);
    expect(set.treats).toBe(TREATS);
    const ready = await until(page, waiting, SERVED);
    expect(ready.seated).toBe('misia');
    expect(catIn(ready, 'misia')).toMatchObject({ rest: 'sit', at: SEAT });
    // The companion licks its lips, the child's cat nudges the bowl towards it.
    await until(page, (state) => catIn(state, 'naval').activity === 'holding', 6_000, 40);
    // A floor tap during the nudge, in front of the bowl as it stands now and
    // beside it once it is nudged: the walk after it goes to the tapped point.
    await game.tap({ x: 825, y: 865 });
    expect((await roomState(page)).kept).toEqual(['naval']);
    await until(page, (state) => state.bowlX > BOWL_X, 6_000);
    expect(await types(page)).toEqual(expect.arrayContaining(['lick', 'bowl-nudge']));
    const walked = await until(
      page,
      (state) => waiting(state) && resting(state) && catIn(state, 'naval').at.y > 800,
      8_000,
    );
    expect(catIn(walked, 'naval').at).toEqual({ x: 825, y: 865 });
    await game.tapCat('misia');
    expect((await roomState(page)).stage).toBe('sharing');
    // Noses bump, then they eat turn by turn: never two heads down at once.
    await recordHeadsDown(page);
    // The crunching of both ends as the last treat goes, not later.
    await until(page, (now) => now.treats === 1, SHARE_MAX, 40);
    expect(await types(page)).not.toContain('eat-two-end');
    const last = await until(page, (now) => now.treats === 0, SHARE_MAX, 20);
    expect(last.stage).toBe('sharing');
    expect(count(await types(page), 'eat-two-end')).toBe(1);
    const state = await until(page, (now) => now.stage !== 'sharing', SHARE_MAX);
    expect(await headsDown(page)).toBe(1);
    expect(state).toMatchObject({ stage: 'done', treats: 0 });
    const events = await types(page);
    expect(events.indexOf('headbump')).toBeGreaterThan(0);
    expect(events.indexOf('headbump')).toBeLessThan(events.indexOf('eat-two'));
    expect(count(events, 'eat-two')).toBe(1);
    expect(count(events, 'eat-two-end')).toBe(1);
    expect(events).not.toContain('treat-drop');
    // Free play again: both cats take taps, and the other cat can be picked.
    await until(page, resting, 5_000);
    await game.tapCat('misia');
    expect((await roomState(page)).active).toBe('misia');
    await advance(page, 1_500);
    const was = catIn(await roomState(page), 'misia').at;
    await game.tap({ x: 600, y: 860 });
    await advance(page, 6_000);
    expect(catIn(await roomState(page), 'misia').at.x).not.toBe(was.x);
    // The empty bowl, still there, keeps nobody from standing in front of it.
    const empty = await until(page, resting, 5_000);
    expect(empty.bowl).toBe('floor');
    await game.tap({ x: empty.bowlX, y: 870 });
    await advance(page, 500);
    const front = await until(page, resting, 8_000);
    expect(catIn(front, 'misia').at).toEqual({ x: empty.bowlX, y: 870 });
    expect(game.problems).toEqual([]);
  });

  test('eats everything, and the companion gets a treat from the pocket (the child plays Misia)', async ({
    page,
  }) => {
    const game = await openAt(page, 'one-bowl', { child: 'misia' });
    // The first tap on the bowl is made while Mrs Helenka holds it: it is kept.
    await until(page, (state) => state.bowl === 'held', SERVED, 40);
    const { bowlDrawn } = await roomState(page);
    await game.tap({
      x: bowlDrawn.x + bowlDrawn.width / 2,
      y: bowlDrawn.y + bowlDrawn.height * 0.75,
    });
    expect((await roomState(page)).bowl).toBe('held');
    await until(page, (state) => state.stage === 'biting', SERVED, 40);
    await until(page, (state) => state.treats === TREATS - 1, BITE_MAX, 40);
    for (let left = TREATS - 2; left >= 0; left--) {
      // oxlint-disable-next-line no-await-in-loop -- one bite after the other
      const state = await until(page, waiting, SERVED);
      // oxlint-disable-next-line no-await-in-loop -- one tap, one treat
      await game.tap(bowlAt(state));
      // oxlint-disable-next-line no-await-in-loop -- the treat goes as the mouth is at the bowl
      const bitten = await until(page, (now) => now.treats === left, BITE_MAX, 40);
      expect(catIn(bitten, 'misia').activity).toBe('holding');
      // oxlint-disable-next-line no-await-in-loop -- read after each bite
      expect((await heard(page)).filter(({ type }) => type === 'eat')).toHaveLength(TREATS - left);
    }
    await until(page, (state) => state.stage === 'giving', 10_000);
    const given = await until(page, (state) => state.stage === 'done', 40_000);
    expect(catIn(given, 'naval').at).toEqual(SEAT);
    const events = await heard(page);
    const names = events.map(({ type }) => type);
    expect(names.indexOf('pocket')).toBeLessThan(names.indexOf('treat-drop'));
    // The last thing eaten is the companion's treat; nobody comments.
    expect(events.findLast(({ type }) => type === 'eat')?.cat).toBe('naval');
    expect(names).not.toContain('narrator');
    expect(names.slice(names.indexOf('pocket'))).not.toContain('helenka-hum');
    // Both cats are the child's again, while she is still on her way back.
    expect(given.serving).not.toBe('home');
    expect(given.seated).toBe('');
    await game.tapCat('naval');
    expect((await roomState(page)).active).toBe('naval');
    await until(page, (state) => state.serving === 'home' && resting(state), 10_000);
    expect(game.problems).toEqual([]);
  });

  test('shares after some bites; taps keep their order, and nobody hides the bowl or the companion', async ({
    page,
  }) => {
    const game = await openAt(page, 'one-bowl');
    await until(page, waiting, SERVED);
    // The companion licks its lips now: also then a floor tap right in front
    // of it ends beside it...
    await game.tap({ x: SEAT.x - 10, y: 870 });
    await advance(page, 500);
    const beside = await until(page, resting, 10_000);
    expect(Math.abs(catIn(beside, 'naval').at.x - SEAT.x)).toBeGreaterThan(160);
    expect(catIn(beside, 'misia')).toMatchObject({ rest: 'sit', at: SEAT });
    // ...and one in front of the bowl behind it.
    await until(page, waiting, 10_000);
    await game.tap({ x: beside.bowlX + 20, y: 870 });
    await advance(page, 500);
    const there = await until(page, resting, 10_000);
    expect(catIn(there, 'naval').at.y).toBeLessThan(BOWL_ROW);
    // A bite; during it a floor tap, then the bowl (through the cat's head):
    // the second bite, and no walk back to the older floor tap after it.
    await game.tap(bowlAt(there));
    const bite = await until(page, (state) => state.treats === 5, BITE_MAX, 40);
    await game.tap({ x: 560, y: 860 });
    expect((await roomState(page)).kept).toEqual(['naval']);
    await game.tap({ x: bite.bowlX - 20, y: BOWL_ROW - 30 });
    expect((await roomState(page)).kept).toEqual([]);
    await until(page, (state) => state.treats === 4, BITE_MAX, 40);
    await until(page, (state) => waiting(state) && resting(state), BITE_MAX);
    await advance(page, 2_500);
    expect(catIn(await roomState(page), 'naval').at.x).toBeGreaterThan(700);
    // A tap on the companion during a bite is kept: the cats share what is left.
    await game.tap(bowlAt(await roomState(page)));
    await until(page, (state) => state.treats === 3, BITE_MAX, 40);
    await game.tapCat('misia');
    expect((await roomState(page)).stage).toBe('biting');
    await until(page, (state) => state.stage === 'sharing', BITE_MAX);
    await until(page, (state) => state.stage === 'done', SHARE_MAX);
    expect((await roomState(page)).treats).toBe(0);
    expect(game.problems).toEqual([]);
  });

  test('a tap on Naval walking by in front of the bowl is no bite', async ({ page }) => {
    const game = await openAt(page, 'one-bowl');
    await until(page, waiting, SERVED);
    await advance(page, 4_000);
    await game.tap({ x: 560, y: 830 });
    await advance(page, 500);
    const { bowlX } = await until(page, resting, 10_000);
    await game.tap({ x: 1_350, y: 830 });
    await until(
      page,
      (state) => navalWalks(state) && Math.abs(catIn(state, 'naval').at.x - bowlX) < 25,
      10_000,
      20,
    );
    await game.tap({ x: bowlX, y: BOWL_ROW - 10 });
    await advance(page, 1_000);
    expect((await roomState(page)).stage).toBe('waiting');
    await advance(page, 8_000);
    expect((await roomState(page)).treats).toBe(TREATS);
    expect(game.problems).toEqual([]);
  });

  test('a tap on the companion before the bowl stands is kept', async ({ page }) => {
    const game = await openAt(page, 'one-bowl');
    await until(page, (state) => state.seated === 'misia', SERVED);
    await advance(page, 300);
    await game.tapCat('misia');
    const now = await roomState(page);
    expect(now.stage).toBe('serving');
    expect(now.active).toBe('naval');
    await until(page, (state) => state.stage === 'sharing', SERVED);
    await until(page, (state) => state.stage === 'done', SHARE_MAX);
    expect(game.problems).toEqual([]);
  });

  test("works from wherever the child's cat is: on the windowsill, in mid-jump", async ({
    page,
  }) => {
    const game = await openAt(page, 'one-bowl');
    await until(page, waiting, SERVED);
    await advance(page, 4_000);
    // The yarn ball in front of the bowl keeps its taps: it rolls, nobody bites.
    const bowl = bowlAt(await roomState(page));
    await layYarnOn(page, bowl);
    await game.tap(bowl);
    expect(await types(page)).toContain('yarn-roll');
    expect((await roomState(page)).stage).toBe('waiting');
    await advance(page, 3_000);
    expect((await roomState(page)).treats).toBe(TREATS);
    // Up on the windowsill: one tap on the bowl brings Naval back for a bite.
    await game.tap({ x: 880, y: 480 });
    await until(page, (state) => catIn(state, 'naval').perch === 'sill', 12_000);
    await until(page, resting, 5_000);
    await game.tap(bowlAt(await roomState(page)));
    await until(page, (state) => state.treats === 5, BITE_MAX, 40);
    await until(page, waiting, BITE_MAX);
    // In mid-jump.
    await game.tap({ x: 880, y: 480 });
    await until(page, (state) => catIn(state, 'naval').activity === 'jumping', 12_000, 20);
    await game.tap(bowlAt(await roomState(page)));
    await until(page, (state) => state.treats === 4, BITE_MAX, 40);
    await until(page, waiting, BITE_MAX);
    await game.tapCat('misia');
    await until(page, (state) => state.stage === 'done', SHARE_MAX);
    expect((await roomState(page)).treats).toBe(0);
    expect(game.problems).toEqual([]);
  });

  test('leads onward with no tap: nudges and licks, then the cats share by themselves', async ({
    page,
  }) => {
    const game = await openAt(page, 'one-bowl', { child: 'misia', reducedMotion: true });
    await until(page, waiting, SERVED);
    await advance(page, longestBowlWait());
    await until(page, (state) => state.stage === 'done', SHARE_MAX);
    const events = await types(page);
    // Once to open the scene, then as hints.
    expect(count(events, 'bowl-nudge')).toBeGreaterThanOrEqual(2);
    expect(count(events, 'lick')).toBeGreaterThanOrEqual(2);
    expect((await roomState(page)).treats).toBe(0);
    expect(game.problems).toEqual([]);
  });

  test('plays in portrait under reduced motion, shared after one bite', async ({ page }) => {
    const game = await openAt(page, 'one-bowl', {
      viewport: { width: 375, height: 667 },
      reducedMotion: true,
      child: 'misia',
    });
    await game.tap(bowlAt(await until(page, waiting, SERVED)));
    await until(page, (state) => state.treats === 5, BITE_MAX, 40);
    await until(page, waiting, BITE_MAX);
    await game.tapCat('naval');
    await until(page, (state) => state.stage === 'done', SHARE_MAX);
    expect(game.problems).toEqual([]);
  });

  for (const frame of [180, 700]) {
    test(`keeps its order with frames of ${frame} ms: one head down at a time, an empty bowl`, async ({
      page,
    }) => {
      const game = await openAt(page, 'one-bowl');
      await slowFrames(page);
      const ready = await untilSlowly(page, waiting, frame);
      // A bite, then the sharing.
      await game.tap(bowlAt(ready));
      await untilSlowly(page, (state) => state.treats === 5, frame);
      await untilSlowly(page, waiting, frame);
      await game.tapCat('misia');
      await recordHeadsDown(page);
      const over = await untilSlowly(page, (state) => state.stage === 'done', frame);
      expect(over.treats).toBe(0);
      expect(await headsDown(page)).toBe(1);
      expect(over.cats.every(({ activity }) => activity !== 'holding')).toBe(true);
      const events = await types(page);
      expect(count(events, 'eat-two')).toBe(1);
      expect(count(events, 'eat-two-end')).toBe(1);
      expect(game.problems).toEqual([]);
    });
  }

  test('gives the treat from the pocket with long frames', async ({ page }) => {
    const game = await openAt(page, 'one-bowl');
    await slowFrames(page);
    for (let left = TREATS - 1; left >= 0; left--) {
      // oxlint-disable-next-line no-await-in-loop -- one bite after the other
      await game.tap(bowlAt(await untilSlowly(page, waiting, 700)));
      // oxlint-disable-next-line no-await-in-loop -- one tap, one treat
      await untilSlowly(page, (state) => state.treats === left, 700);
    }
    // Long frames bring Phaser's smoothed step (about 17 ms of play time a
    // frame), which tweens, timers and the story now all share: with sound
    // (her pocket, the bites as long as heard) the giving takes more frames.
    const over = await untilSlowly(page, (state) => state.stage === 'done', 700, 3_000);
    expect(over.seated).toBe('');
    const events = await heard(page);
    expect(events.filter(({ type }) => type === 'treat-drop')).toHaveLength(1);
    expect(events.findLast(({ type }) => type === 'eat')?.cat).toBe('misia');
    await untilSlowly(page, (state) => state.serving === 'home' && resting(state), 700, 3_000);
    expect(game.problems).toEqual([]);
  });

  test('a room restarted in the middle of it starts afresh', async ({ page }) => {
    const game = await openAt(page, 'one-bowl');
    await game.tap(bowlAt(await until(page, waiting, SERVED)));
    await advance(page, 300);
    await page.evaluate(() => {
      window.e2eRoom?.scene.restart();
    });
    await expect
      .poll(
        async () => {
          await page.clock.runFor(50);
          // Only plain state: in between, the old room's pictures are gone.
          return page.evaluate(() => {
            const room = window.e2eRoom;
            const beat = room?.story.beats[room.story.index]?.id ?? '';
            return `${beat} ${room?.cats.map(({ activity }) => activity).join() ?? ''}`;
          });
        },
        { timeout: 30_000 },
      )
      .toBe('wake-up sleeping,sleeping');
    const fresh = await roomState(page);
    expect(fresh).toMatchObject({ bowl: 'away', treats: TREATS, seated: '', light: 'morning' });
    expect(fresh).toMatchObject({ patchShown: false, turn: false });
    await advance(page, 5_000);
    expect(game.problems).toEqual([]);
  });

  test('the narrator counts with the first bites (with sound)', async ({ page }) => {
    await recordSoundStarts(page);
    const game = await openAt(page, 'one-bowl');
    const files = await exportedCueFiles(page, ['n-share']);
    test.skip(!files?.length, 'a build without the exported line speaks none');
    const lengths = await decodedLengths(page, files ?? []);
    await until(page, waiting, SERVED);
    await game.tapCat('naval');
    // That tap has started audio (real time): a sound really plays before the cats share.
    await expect.poll(async () => audioClock(page), { timeout: 20_000 }).toBeGreaterThan(0.2);
    await until(page, waiting, 6_000);
    await game.tapCat('misia');
    await until(page, (state) => state.treats === 5, SHARE_MAX, 40);
    expect(await startedOneOf(page, lengths)).toBe(true);
    expect(
      (await heard(page)).filter(({ type }) => type === 'narrator').map(({ line }) => line),
    ).toEqual(['share']);
    await until(page, (state) => state.stage === 'done', SHARE_MAX);
    expect(game.problems).toEqual([]);
  });

  test.describe('with a late audio file', () => {
    test.use({ serviceWorkers: 'block' });

    test('plays the delayed count while both cats still share', async ({ page }) => {
      let releaseCount: (() => void) | undefined;
      const countFile = new Promise<void>((resolve) => {
        releaseCount = resolve;
      });
      await page.route('**/audio/n-share*.mp3', async (route) => {
        await countFile;
        await route.continue();
      });
      await recordSoundStarts(page);
      const game = await openAt(page, 'one-bowl');
      const files = await exportedCueFiles(page, ['n-share']);
      test.skip(!files?.length, 'the accepted narrator export is absent');
      if (!files?.length) {
        return;
      }

      try {
        await until(page, waiting, SERVED);
        await game.tapCat('naval');
        await expect.poll(() => audioClock(page)).toBeGreaterThan(0.2);
        await until(page, waiting, 6_000);
        await game.tapCat('misia');
        await until(page, (state) => state.treats === 5, SHARE_MAX, 40);
        // More than the old 800 ms deadline, with more turns still to come.
        await advance(page, 1_100);
        expect((await roomState(page)).stage).toBe('sharing');
      } finally {
        releaseCount?.();
      }

      const lengths = await decodedLengths(page, files);
      await expect.poll(() => startedOneOf(page, lengths)).toBe(true);
      expect((await roomState(page)).stage).toBe('sharing');
      await until(page, (state) => state.stage === 'done', SHARE_MAX);
      expect(game.problems).toEqual([]);
    });
  });
});
