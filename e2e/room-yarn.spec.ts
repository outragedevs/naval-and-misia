import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { E2E_FULL_GAME_DIR, KITCHEN_PATH } from '../playwright.config';
import { SAFE_HEIGHT, SAFE_WIDTH } from '../src/game/layout';
import { TEST_HOOK_PARAM } from '../src/test-hook';
import { hideSoundExport } from './audio';
import { captureGame, pauseClock, pickSleepingCat, runUntilWakeUpOver } from './game';
import { startHost } from './host';
import {
  finishDoorTravel,
  stepKitchenClock as step,
  stepKitchenUntil,
  withoutKitchenRendering,
} from './kitchen-clock';

type Point = { readonly x: number; readonly y: number };
type CatName = 'naval' | 'misia';
interface RoomProbe {
  readonly active: CatName;
  readonly cats: readonly {
    readonly name: CatName;
    getPosition(): Point;
    isWalking(): boolean;
    isIdle(): boolean;
    holds(pose: string): boolean;
  }[];
  readonly children: { getByName(name: string): Point | null };
}
interface GameProbe {
  readonly scene: { getScene(name: 'Room'): Partial<RoomProbe> | undefined };
}

const ROOM_DOOR = { x: 732, y: 420 };
const KITCHEN_DOOR = { x: 545, y: 420 };
const SLEEPING_NAVAL = { x: 680, y: 720 };

test.use({ hasTouch: true, isMobile: true });

async function state(page: Page) {
  return page.evaluate(() => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Read the real scene through the E2E capture.
    const game = Reflect.get(window, 'capturedGame') as GameProbe | undefined;
    const room = game?.scene.getScene('Room');
    const yarn = room?.children?.getByName('yarn');
    const cat = (name: CatName) => {
      const actor = room?.cats?.find((candidate) => candidate.name === name);
      return (
        actor && {
          position: actor.getPosition(),
          walking: actor.isWalking(),
          idle: actor.isIdle(),
          batting: actor.holds('reach-under'),
        }
      );
    };
    const events: unknown = Reflect.get(window, 'e2eSoundEvents');
    return {
      yarn: yarn ? { x: yarn.x, y: yarn.y } : undefined,
      rolls: Array.isArray(events)
        ? events.filter((event: unknown) => Reflect.get(Object(event), 'type') === 'yarn-roll')
            .length
        : 0,
      active: room?.active,
      naval: cat('naval'),
      misia: cat('misia'),
    };
  });
}

async function tap(page: Page, point: Point | undefined): Promise<void> {
  const viewport = page.viewportSize();
  if (!viewport || !point) {
    throw new Error('test needs a viewport and a target');
  }
  const scale = Math.min(viewport.width / SAFE_WIDTH, viewport.height / SAFE_HEIGHT);
  await page.touchscreen.tap(
    viewport.width / 2 + (point.x - 1000) * scale,
    viewport.height / 2 + (point.y - 500) * scale,
  );
}

async function openRoom(page: Page, url: string): Promise<void> {
  await page.setViewportSize({ width: 844, height: 390 });
  await hideSoundExport(page);
  await captureGame(page);
  await page.clock.install();
  await page.goto(`${url}?${TEST_HOOK_PARAM}`);
  await expect.poll(async () => (await state(page)).yarn, { timeout: 30_000 }).toBeDefined();
  await pauseClock(page);
  await pickSleepingCat(page, () => tap(page, SLEEPING_NAVAL));
  await withoutKitchenRendering(page, () => runUntilWakeUpOver(page));
  await page.clock.runFor(20);
}

async function tapYarn(page: Page, dx: number, dy: number): Promise<void> {
  const yarn = (await state(page)).yarn;
  await tap(page, yarn && { x: yarn.x + dx, y: yarn.y + dy });
}

async function tapCat(page: Page, name: CatName): Promise<void> {
  const position = (await state(page))[name]?.position;
  await tap(page, position && { x: position.x, y: position.y - 75 });
  expect((await state(page)).active).toBe(name);
}

async function expectBat(page: Page, name: CatName): Promise<void> {
  const reached = await stepKitchenUntil(
    page,
    async () => (await state(page))[name]?.batting === true,
    8_000,
    40,
  );
  expect(reached, `${name} reaches the ball with an extended paw`).toBe(true);
}

for (const build of ['preview', 'full'] as const) {
  test(`either cat can catch and bat the ball in the ${build} build`, async ({ page }) => {
    const host =
      build === 'full'
        ? await startHost(fileURLToPath(new URL(`../${E2E_FULL_GAME_DIR}`, import.meta.url)))
        : undefined;
    try {
      await openRoom(page, host?.url ?? KITCHEN_PATH);
      const start = await state(page);
      await tapYarn(page, -18, 0);
      expect((await state(page)).naval?.walking).toBe(true);
      await step(page, 120);
      expect((await state(page)).yarn).not.toEqual(start.yarn);
      await expectBat(page, 'naval');
      const firstContact = await state(page);
      await step(page, 700);
      const firstRest = await state(page);
      expect(firstRest.yarn).not.toEqual(firstContact.yarn);
      expect(firstRest.misia?.position).toEqual(start.misia?.position);
      expect(firstRest.rolls).toBe(2);

      await tapCat(page, 'misia');
      expect((await state(page)).misia?.idle).toBe(false);
      await tapYarn(page, -18, 0);
      await expectBat(page, 'misia');
      const secondContact = await state(page);
      await step(page, 750);
      expect(await state(page)).toMatchObject({
        active: 'misia',
        rolls: 4,
        naval: { position: firstRest.naval?.position },
        misia: { idle: true },
      });
      expect((await state(page)).yarn).not.toEqual(secondContact.yarn);
    } finally {
      await host?.close();
    }
  });
}

test('a mid-roll tap redirects the ball and causes exactly one bat', async ({ page }) => {
  await openRoom(page, KITCHEN_PATH);
  await tapYarn(page, -18, 0);
  await step(page, 140);
  const first = await state(page);
  expect(first.naval?.walking).toBe(true);
  await tapYarn(page, 17, 0);
  await step(page, 120);
  const turned = await state(page);
  expect(turned.rolls).toBe(2);
  expect(turned.yarn?.x).toBeLessThan(first.yarn?.x ?? -Infinity);
  await expectBat(page, 'naval');
  await step(page, 5_000);
  expect(await state(page)).toMatchObject({ rolls: 3, naval: { idle: true } });
});

test('a new floor tap immediately steers the cat away from the ball', async ({ page }) => {
  await openRoom(page, KITCHEN_PATH);
  await tapYarn(page, 0, -25);
  await step(page, 100);
  const chasing = await state(page);
  expect(chasing.naval?.walking).toBe(true);
  const goal = { x: 870, y: 865 };
  await tap(page, goal);
  await step(page, 4_000);
  expect((await state(page)).naval?.position.x).toBeCloseTo(goal.x, -1);
  expect(await state(page)).toMatchObject({ rolls: 1, naval: { idle: true } });
});

test('leaving during the chase never brings it back on return', async ({ page }) => {
  await openRoom(page, KITCHEN_PATH);
  await tapYarn(page, 0, -25);
  await step(page, 160);
  expect((await state(page)).naval?.walking).toBe(true);
  await tap(page, ROOM_DOOR);
  await finishDoorTravel(page, 'Kitchen');
  await tap(page, KITCHEN_DOOR);
  await finishDoorTravel(page, 'Room');
  await step(page, 4_000);
  expect(await state(page)).toMatchObject({ active: 'naval', rolls: 1, naval: { idle: true } });
});

test('classic build still rolls without starting a chase', async ({ page }) => {
  await openRoom(page, '/');
  const before = await state(page);
  await tapYarn(page, 0, -25);
  await step(page, 2_500);
  const after = await state(page);
  expect(after.yarn).not.toEqual(before.yarn);
  expect(after.naval?.position).toEqual(before.naval?.position);
  expect(after.misia?.position).toEqual(before.misia?.position);
  expect(after.rolls).toBe(1);
});
