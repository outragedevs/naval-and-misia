import { expect, test, type Page } from '@playwright/test';
import { KITCHEN_PATH } from '../playwright.config';
import { SAFE_HEIGHT, SAFE_WIDTH } from '../src/game/layout';
import { TEST_HOOK_PARAM } from '../src/test-hook';
import { captureGame, pauseClock } from './game';
import { finishDoorTravel, stepKitchenClock as step, stepKitchenUntil } from './kitchen-clock';

type Point = { readonly x: number; readonly y: number };
type CatProbe = {
  getPosition(): Point;
  getPerch(): string;
  isJumping(): boolean;
  isWalking(): boolean;
  facing(): number;
};
type SceneProbe = {
  readonly sys: { isActive(): boolean };
  readonly cats?: Readonly<Record<'naval' | 'misia', CatProbe>>;
  readonly nut?: Point & { readonly rotation: number };
  readonly active?: string;
  readonly moving?: string;
  readonly queued?: { readonly cat: string };
};
type GameProbe = { readonly scene: { getScene(name: 'Room' | 'Kitchen'): SceneProbe } };

const ROOM_DOOR = { x: 732, y: 420 };
const KITCHEN_DOOR = { x: 545, y: 420 };
const LEFT_SEAT = { x: 930, y: 405 };
const RIGHT_SEAT = { x: 1275, y: 405 };
const WORKTOP = { x: 1060, y: 455 };
const PORTRAIT = { width: 390, height: 844 };
const LANDSCAPE = { width: 844, height: 390 };

test.use({ hasTouch: true, isMobile: true, deviceScaleFactor: 3 });

async function state(page: Page) {
  return page.evaluate(() => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Read the real scenes with the E2E capture hook.
    const game = Reflect.get(window, 'capturedGame') as GameProbe | undefined;
    const room = game?.scene.getScene('Room');
    const kitchen = game?.scene.getScene('Kitchen');
    const [naval, misia] = (['naval', 'misia'] as const).map((name) => {
      const cat = kitchen?.cats?.[name];
      return (
        cat && {
          position: cat.getPosition(),
          perch: cat.getPerch(),
          jumping: cat.isJumping(),
          walking: cat.isWalking(),
          facing: cat.facing(),
        }
      );
    });
    return {
      naval,
      misia,
      nut: kitchen?.nut && { x: kitchen.nut.x, y: kitchen.nut.y },
      rollAngle: kitchen?.nut?.rotation,
      active: kitchen?.active,
      moving: kitchen?.moving,
      queued: kitchen?.queued?.cat,
      inRoom: room?.sys.isActive() === true,
      inKitchen: kitchen?.sys.isActive() === true,
    };
  });
}

async function tap(page: Page, { x, y }: Point): Promise<void> {
  const viewport = page.viewportSize();
  if (!viewport) {
    throw new Error('test needs a viewport');
  }
  const scale = Math.min(viewport.width / SAFE_WIDTH, viewport.height / SAFE_HEIGHT);
  await page.touchscreen.tap(
    viewport.width / 2 + (x - 1000) * scale,
    viewport.height / 2 + (y - 500) * scale,
  );
}

async function enterKitchen(page: Page): Promise<void> {
  await captureGame(page);
  await page.clock.install();
  await page.goto(`${KITCHEN_PATH}?${TEST_HOOK_PARAM}`);
  await expect.poll(async () => (await state(page)).inRoom, { timeout: 30_000 }).toBe(true);
  await pauseClock(page);
  await tap(page, ROOM_DOOR);
  await finishDoorTravel(page, 'Kitchen');
}

async function tapCat(page: Page, name: 'naval' | 'misia'): Promise<void> {
  const cat = (await state(page))[name];
  if (!cat) {
    throw new Error(`Missing kitchen cat ${name}`);
  }
  await tap(page, { x: cat.position.x, y: cat.position.y - 80 });
}

async function waitForTakeoff(page: Page, name: 'naval' | 'misia'): Promise<void> {
  expect(
    await stepKitchenUntil(page, async () => (await state(page))[name]?.jumping === true, 6000, 60),
  ).toBe(true);
}

for (const viewport of [PORTRAIT, LANDSCAPE]) {
  test(`both cats can share and leave the worktop at ${viewport.width}×${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    if (viewport === PORTRAIT) {
      await page.emulateMedia({ reducedMotion: 'reduce' });
    }
    await enterKitchen(page);
    const initial = await state(page);
    expect(initial.inKitchen).toBe(true);
    await tap(page, WORKTOP);
    await step(page, 450);
    expect(await state(page)).toMatchObject({ naval: initial.naval, misia: initial.misia });

    await tapCat(page, 'naval');
    await tap(page, WORKTOP);
    await waitForTakeoff(page, 'naval');
    const midJump = await state(page);
    expect(midJump.naval).toMatchObject({ perch: 'shelf', jumping: true });
    expect(midJump.naval?.position.y).toBeLessThan(660);
    await tap(page, KITCHEN_DOOR);
    await finishDoorTravel(page, 'Room');
    expect(await state(page)).toMatchObject({
      inRoom: true,
      inKitchen: false,
      naval: { perch: 'floor', jumping: false },
    });
    await tap(page, ROOM_DOOR);
    await finishDoorTravel(page, 'Kitchen');
    expect(await state(page)).toMatchObject({
      inKitchen: true,
      naval: { position: initial.naval?.position, perch: 'floor', jumping: false },
      misia: { position: initial.misia?.position, perch: 'floor', jumping: false },
      active: 'naval',
    });

    await tap(page, WORKTOP);
    await step(page, 3_900);
    await tapCat(page, 'misia');
    await tap(page, WORKTOP);
    await step(page, 3_900);
    const together = await state(page);
    expect(together).toMatchObject({
      naval: { position: LEFT_SEAT, jumping: false, facing: 1 },
      misia: { position: RIGHT_SEAT, jumping: false, facing: -1 },
      nut: initial.nut,
    });

    await tap(page, { x: LEFT_SEAT.x, y: 330 });
    const floor = { x: 760, y: 840 };
    await tap(page, floor);
    await step(page, 2450);
    const down = await state(page);
    expect(down).toMatchObject({ naval: { perch: 'floor' }, misia: together.misia });
    expect(down.naval?.position.x).toBeCloseTo(floor.x, -1);
    expect(down.naval?.position.y).toBeCloseTo(floor.y, -1);
    if (!down.nut) {
      throw new Error('missing chestnut');
    }
    await tap(page, down.nut);
    await step(page, 2200);
    const swatted = await state(page);
    expect(swatted.misia).toEqual(together.misia);
    expect(swatted.nut).not.toEqual(down.nut);
    if (viewport === PORTRAIT) {
      expect(swatted.rollAngle).toBe(initial.rollAngle);
    }
    if (!swatted.nut) {
      throw new Error('missing chestnut after roll');
    }
    await tap(page, { x: RIGHT_SEAT.x, y: 330 });
    expect((await state(page)).active).toBe('misia');
    await tap(page, swatted.nut);
    await step(page, 3500);
    expect(await state(page)).toMatchObject({ misia: { perch: 'floor', jumping: false } });
    expect((await state(page)).nut).not.toEqual(swatted.nut);
  });
}

test('a newer floor tap replaces a kitchen exit queued during takeoff', async ({ page }) => {
  await page.setViewportSize(PORTRAIT);
  await enterKitchen(page);
  await tapCat(page, 'misia');
  await tap(page, { x: RIGHT_SEAT.x, y: 455 });
  await waitForTakeoff(page, 'misia');
  expect((await state(page)).misia).toMatchObject({ perch: 'shelf', jumping: true });
  await tap(page, KITCHEN_DOOR);
  const floor = { x: 1500, y: 845 };
  await tap(page, floor);
  expect((await state(page)).misia).toMatchObject({ perch: 'shelf', jumping: true });
  await step(page, 2400);
  const after = await state(page);
  expect(after.inKitchen).toBe(true);
  expect(after.misia).toMatchObject({ perch: 'floor', jumping: false });
  expect(after.misia?.position.x).toBeCloseTo(floor.x, -1);
  expect(after.misia?.position.y).toBeCloseTo(floor.y, -1);
});

test('replacing a kitchen exit with a companion walk does not resume a stale walk', async ({
  page,
}) => {
  await page.setViewportSize({ width: SAFE_WIDTH, height: SAFE_HEIGHT });
  await enterKitchen(page);
  await tapCat(page, 'misia');
  await tap(page, { x: 1340, y: 792 });
  await step(page, 3500);
  await tapCat(page, 'naval');
  await tap(page, WORKTOP);
  await step(page, 3800);
  expect((await state(page)).naval?.position).toEqual(LEFT_SEAT);

  await tap(page, { x: 790, y: 825 });
  await waitForTakeoff(page, 'naval');
  await tap(page, KITCHEN_DOOR);
  await tapCat(page, 'misia');
  const floor = { x: 1480, y: 855 };
  await tap(page, floor);
  expect((await state(page)).queued).toBe('misia');
  await step(page, 2800);
  expect(await state(page)).toMatchObject({
    inKitchen: true,
    naval: { position: { x: LEFT_SEAT.x, y: 660 }, walking: false },
    misia: { position: floor, walking: false },
  });
});

test('landing exactly on the tapped floor keeps the second cat’s queued walk in charge', async ({
  page,
}) => {
  // At scale 1, the touch lands exactly on the floor stance.
  await page.setViewportSize({ width: SAFE_WIDTH, height: SAFE_HEIGHT });
  await enterKitchen(page);
  await tapCat(page, 'misia');
  await tap(page, { x: 1340, y: 792 });
  await step(page, 3500);
  await tapCat(page, 'naval');
  await tap(page, WORKTOP);
  await step(page, 3800);
  expect((await state(page)).naval?.position).toEqual(LEFT_SEAT);

  const landing = { x: LEFT_SEAT.x, y: 660 };
  await tap(page, landing);
  await step(page, 120);
  expect((await state(page)).naval?.jumping).toBe(true);
  const misiaTarget = { x: 1500, y: 850 };
  await tapCat(page, 'misia');
  await tap(page, misiaTarget);
  expect((await state(page)).queued).toBe('misia');
  await step(page, 420);
  expect(await state(page)).toMatchObject({
    naval: { position: landing, jumping: false, walking: false },
    misia: { walking: true },
    moving: 'misia',
  });

  await tap(page, { x: landing.x, y: 580 });
  const navalTarget = { x: 790, y: 825 };
  await tap(page, navalTarget);
  expect(await state(page)).toMatchObject({
    naval: { walking: false },
    misia: { walking: true },
    queued: 'naval',
  });
  await step(page, 4600);
  expect(await state(page)).toMatchObject({
    naval: { position: navalTarget, walking: false },
    misia: { position: misiaTarget, walking: false },
  });
});
