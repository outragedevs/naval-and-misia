import { expect, test, type Page } from '@playwright/test';
import { KITCHEN_PATH } from '../playwright.config';
import { SAFE_HEIGHT, SAFE_WIDTH } from '../src/game/layout';
import { TEST_HOOK_PARAM } from '../src/test-hook';
import { captureGame, pauseClock, runUntilWakeUpOver, wakeProgress } from './game';

const PORTRAIT = { width: 390, height: 844 };
const LANDSCAPE = { width: 844, height: 390 };
const ROOM_DOOR = { x: 732, y: 420 };
const KITCHEN_DOOR = { x: 545, y: 420 };

interface SceneProbe {
  readonly sys: {
    isActive(): boolean;
    isSleeping(): boolean;
    setVisible(visible: boolean): void;
  };
  readonly playClock?: { now(): number };
  readonly story?: { readonly index: number };
  readonly passing?: boolean;
  readonly nut?: { readonly x: number; readonly y: number };
  readonly cats?: readonly {
    readonly activity: string;
    readonly position: { readonly x: number; readonly y: number };
  }[];
}

interface GameProbe {
  readonly scene: { getScene(name: string): SceneProbe };
}

/** Read the real scenes without adding a production debug API. */
async function state(page: Page, visible?: boolean) {
  return page.evaluate((on) => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Read the running scenes' test-only view.
    const game = Reflect.get(window, 'capturedGame') as GameProbe | undefined;
    const room = game?.scene.getScene('Room');
    const kitchen = game?.scene.getScene('Kitchen');
    if (on !== undefined) {
      room?.sys.setVisible(on && room.sys.isActive());
      kitchen?.sys.setVisible(on && kitchen.sys.isActive());
    }
    return {
      living: room?.sys.isActive() === true,
      kitchen: kitchen?.sys.isActive() === true,
      roomSleeping: room?.sys.isSleeping() === true,
      time: room?.playClock?.now() ?? -1,
      beat: room?.story?.index ?? -1,
      roomCats: room?.cats?.map(({ activity, position: { x, y } }) => ({ activity, x, y })) ?? [],
      nut: kitchen?.nut ? { x: kitchen.nut.x, y: kitchen.nut.y } : undefined,
      passing: kitchen?.passing === true,
    };
  }, visible);
}

/** Both rooms centre the same safe art area in the viewport. */
async function tap(page: Page, { x, y }: { x: number; y: number }): Promise<void> {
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

/** Advance both scene clocks without paying for every software-rendered frame. */
async function step(page: Page, ms: number): Promise<void> {
  await state(page, false);
  await page.clock.runFor(ms);
  await state(page, true);
  await page.clock.runFor(20);
}

test.use({ hasTouch: true, isMobile: true, deviceScaleFactor: 3 });

for (const viewport of [PORTRAIT, LANDSCAPE]) {
  test(`walks through the doorway and plays a chestnut round trip at ${viewport.width}×${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await captureGame(page);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.clock.install();
    await page.goto(`${KITCHEN_PATH}?${TEST_HOOK_PARAM}`);
    await expect.poll(async () => (await state(page)).roomCats.length, { timeout: 30_000 }).toBe(2);
    await pauseClock(page);

    // A first visit can try the conspicuous door before either cat wakes.
    const morning = await state(page);
    expect(morning.beat).toBe(0);
    await tap(page, ROOM_DOOR);
    await step(page, 90);
    const entered = await state(page);
    expect(entered).toMatchObject({ living: false, kitchen: true, roomSleeping: true });
    expect(entered.nut).toBeDefined();

    // The usual wake-up still works when the child returns to the living room.
    await tap(page, KITCHEN_DOOR);
    await step(page, 30);
    expect(await state(page)).toMatchObject({
      living: true,
      kitchen: false,
      beat: morning.beat,
      roomCats: morning.roomCats,
    });
    await tap(page, { x: 680, y: 720 });
    expect(await wakeProgress(page)).toMatchObject({ stage: 'waking', held: false });
    await state(page, false);
    await runUntilWakeUpOver(page);
    await step(page, 0);
    await tap(page, { x: 1110, y: 870 });
    await step(page, 2700);
    const before = await state(page);
    expect(before.beat).toBeGreaterThan(0);

    await tap(page, ROOM_DOOR);
    await step(page, 80);
    const frozen = await state(page);
    expect(frozen.roomCats).toEqual(before.roomCats);
    const start = frozen.nut;
    if (!start) {
      throw new Error('missing chestnut');
    }
    await tap(page, start);
    await step(page, 475);
    const moving = await state(page);
    expect(moving.passing).toBe(true);
    expect(moving.nut?.x).toBeGreaterThan(start.x);
    if (moving.nut) {
      await tap(page, moving.nut);
    }
    await step(page, 540);
    const received = await state(page);
    expect(received.nut?.x).toBeGreaterThan(start.x + 200);
    expect(received.passing).toBe(true);
    await step(page, 1950);
    expect(await state(page)).toMatchObject({
      nut: start,
      passing: false,
      time: frozen.time,
      beat: before.beat,
      roomCats: before.roomCats,
    });

    // A new exchange starts, and leaving during it does not skip the return.
    await tap(page, start);
    await step(page, 475);
    const interrupted = await state(page);
    expect(interrupted.nut?.x).toBeGreaterThan(start.x);
    await tap(page, KITCHEN_DOOR);
    await step(page, 60);
    const returned = await state(page);
    expect(returned).toMatchObject({
      living: true,
      kitchen: false,
      beat: before.beat,
      nut: interrupted.nut,
    });
    expect(returned.time).toBeGreaterThan(frozen.time);
    expect(returned.roomCats.map(({ x, y }) => ({ x, y }))).toEqual(
      before.roomCats.map(({ x, y }) => ({ x, y })),
    );
    await tap(page, ROOM_DOOR);
    await step(page, 2680);
    expect(await state(page)).toMatchObject({
      living: false,
      kitchen: true,
      nut: start,
      passing: false,
    });
    expect(errors).toEqual([]);
  });
}
