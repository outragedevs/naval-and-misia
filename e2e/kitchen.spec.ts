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
  readonly cats?: readonly {
    readonly activity: string;
    readonly position: { readonly x: number; readonly y: number };
  }[];
}

type KitchenProbe = Omit<SceneProbe, 'cats'> & {
  readonly active?: string;
  readonly armed?: string;
  readonly hinted?: string;
  readonly rolling?: boolean;
  readonly clearing?: boolean;
  readonly queued?: { readonly cat: string };
  readonly nut?: { readonly x: number; readonly y: number; readonly rotation: number };
  readonly cats?: Readonly<
    Record<
      'naval' | 'misia',
      {
        readonly position: { readonly x: number; readonly y: number };
        readonly activity: string;
        readonly cheering: boolean;
      }
    >
  >;
};

interface GameProbe {
  readonly scene: {
    getScene(name: 'Room'): SceneProbe;
    getScene(name: 'Kitchen'): KitchenProbe;
  };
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
      angle: kitchen?.nut?.rotation,
      active: kitchen?.active,
      armed: kitchen?.armed,
      rolling: kitchen?.rolling === true,
      clearing: kitchen?.clearing === true,
      hint: kitchen?.hinted,
      navalCheering: kitchen?.cats?.naval.cheering === true,
      misiaCheering: kitchen?.cats?.misia.cheering === true,
      navalReacting:
        kitchen?.cats?.naval.activity === 'reacting' || kitchen?.cats?.naval.cheering === true,
      misiaReacting:
        kitchen?.cats?.misia.activity === 'reacting' || kitchen?.cats?.misia.cheering === true,
      queued: kitchen?.queued?.cat,
      naval: kitchen?.cats?.naval.position,
      misia: kitchen?.cats?.misia.position,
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
  test(`walks and rolls the chestnut with either selected cat at ${viewport.width}×${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    if (viewport === PORTRAIT) {
      await page.emulateMedia({ reducedMotion: 'reduce' });
    }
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
    await step(page, 450);
    expect(await state(page)).toMatchObject({ nut: start, active: undefined, rolling: false });

    await tap(page, { x: 835, y: 712 });
    expect(await state(page)).toMatchObject({ active: 'naval', armed: 'naval' });
    await tap(page, { x: 444, y: 876 });
    await step(page, 1900);
    const farLeft = await state(page);
    expect(farLeft.naval?.x).toBeLessThan(540);
    expect(farLeft.naval?.y).toBeGreaterThan(855);
    expect(farLeft.misia).toEqual(frozen.misia);
    await tap(page, start);
    await step(page, 3000);
    const sent = await state(page);
    if (!sent.nut) {
      throw new Error('missing chestnut after the first roll');
    }
    expect(sent.nut.x).toBeGreaterThan(start.x + 85);
    expect(sent.nut.y).toBeLessThan(start.y - 20);
    expect(sent).toMatchObject({
      armed: undefined,
      rolling: false,
      time: frozen.time,
      beat: before.beat,
      roomCats: before.roomCats,
    });
    if (viewport === PORTRAIT) {
      expect(sent.angle).toBe(frozen.angle);
    }
    await tap(page, sent.nut);
    await step(page, 1700);
    expect((await state(page)).nut).toEqual(sent.nut);

    // Misia walks too and the next roll only begins once she is selected and the nut is tapped.
    await tap(page, { x: 1340, y: 712 });
    expect(await state(page)).toMatchObject({ active: 'misia', armed: 'misia' });
    await tap(page, { x: 1538, y: 642 });
    await step(page, 1450);
    const farRight = await state(page);
    expect(farRight.misia?.x).toBeGreaterThan(1490);
    expect(farRight.misia?.y).toBeLessThan(665);
    expect(farRight.naval).toEqual(sent.naval);
    await tap(page, sent.nut);
    await step(page, 1280);
    const interrupted = await state(page);
    expect(interrupted.rolling).toBe(true);
    expect(interrupted.nut?.x).toBeLessThan(sent.nut.x);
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
    await step(page, 2_000);
    const resumed = await state(page);
    expect(resumed).toMatchObject({
      living: false,
      kitchen: true,
      active: 'misia',
      armed: undefined,
      rolling: false,
    });
    expect(resumed.nut?.x).toBeLessThan(sent.nut.x - 85);
    expect(errors).toEqual([]);
  });
}

test('keeps one explicitly requested swat for the other cat while the chestnut rolls', async ({
  page,
}) => {
  await page.setViewportSize(PORTRAIT);
  await captureGame(page);
  await page.clock.install();
  await page.goto(`${KITCHEN_PATH}?${TEST_HOOK_PARAM}`);
  await expect.poll(async () => (await state(page)).roomCats.length, { timeout: 30_000 }).toBe(2);
  await pauseClock(page);
  await tap(page, ROOM_DOOR);
  await step(page, 550);

  await tap(page, { x: 835, y: 712 });
  await tap(page, { x: 978, y: 771 });
  await step(page, 410);
  const first = await state(page);
  expect(first.rolling).toBe(true);
  if (!first.nut) {
    throw new Error('missing rolling chestnut');
  }
  expect(first.nut.x).toBeGreaterThan(1_030);
  await tap(page, { x: 1340, y: 712 });
  await tap(page, first.nut);
  expect(await state(page)).toMatchObject({ active: 'misia', armed: undefined, queued: 'misia' });
  await step(page, 2_500);
  const end = await state(page);
  expect(end).toMatchObject({
    active: 'misia',
    armed: undefined,
    queued: undefined,
    rolling: false,
  });
  expect(end.nut?.x).toBeLessThan(1_100);

  if (!end.nut) {
    throw new Error('missing nut after the queued roll');
  }
  // The unarmed nut no longer claims the bare floor within finger padding.
  const floor = { x: end.nut.x - 55, y: end.nut.y + 35 };
  await tap(page, floor);
  await step(page, 1400);
  const walked = await state(page);
  expect(walked.misia).not.toEqual(end.misia);
  expect(walked.nut).toEqual(end.nut);
});

async function enterKitchen(page: Page, settleMs = 570): Promise<void> {
  await captureGame(page);
  await page.clock.install();
  await page.goto(`${KITCHEN_PATH}?${TEST_HOOK_PARAM}`);
  await expect.poll(async () => (await state(page)).roomCats.length, { timeout: 30_000 }).toBe(2);
  await pauseClock(page);
  await tap(page, ROOM_DOOR);
  await step(page, settleMs);
}

test('the chestnut hints at one cat at a time, and cat padding takes the next selection', async ({
  page,
}) => {
  await page.setViewportSize(PORTRAIT);
  await enterKitchen(page, 20);
  const { nut } = await state(page);
  if (!nut) {
    throw new Error('missing chestnut');
  }
  const besideShell = { x: nut.x, y: nut.y + 45 };
  await tap(page, besideShell);
  await tap(page, besideShell);
  expect(await state(page)).toMatchObject({
    active: undefined,
    armed: undefined,
    hint: 'naval',
    navalCheering: true,
    navalReacting: true,
    misiaCheering: false,
  });
  await step(page, 1100);
  await tap(page, besideShell);
  expect(await state(page)).toMatchObject({
    active: undefined,
    armed: undefined,
    hint: 'naval',
    navalCheering: false,
    navalReacting: true,
    misiaReacting: false,
  });
  await step(page, 2050);
  await tap(page, nut);
  expect(await state(page)).toMatchObject({
    nut,
    active: undefined,
    armed: undefined,
    hint: 'misia',
    navalReacting: false,
    misiaReacting: true,
    rolling: false,
  });
  await tap(page, { x: 1340, y: 712 });
  expect((await state(page)).armed).toBe('misia');
  await tap(page, { x: 963, y: 698 });
  await step(page, 1600);
  expect(await state(page)).toMatchObject({ nut, armed: 'naval', active: 'naval', rolling: false });
});

async function swatAs(page: Page, cat: 'naval' | 'misia'): Promise<void> {
  const before = await state(page);
  const actor = before[cat];
  if (!actor || !before.nut) {
    throw new Error('missing kitchen actor');
  }
  await tap(page, { x: actor.x, y: actor.y - 80 });
  expect(await state(page)).toMatchObject({ armed: cat });
  await tap(page, before.nut);
  expect(
    (await state(page)).armed,
    `swat from ${JSON.stringify({ actor, nut: before.nut })}`,
  ).toBeUndefined();
  await step(page, 2700);
}

async function crowdChestnut(page: Page) {
  await page.setViewportSize(PORTRAIT);
  await enterKitchen(page);
  await swatAs(page, 'misia');
  await swatAs(page, 'naval');
  await swatAs(page, 'naval');
  await tap(page, { x: 1093, y: 712 });
  await tap(page, { x: 1460, y: 680 });
  await step(page, 1500);
  const crowded = await state(page);
  const { misia, nut } = crowded;
  expect(nut?.x).toBeGreaterThan(1500);
  if (!misia || !nut || !crowded.naval) {
    throw new Error('missing actors at the kitchen edge');
  }

  await tap(page, { x: misia.x, y: misia.y - 80 });
  expect(await state(page)).toMatchObject({ active: 'misia', armed: 'misia' });
  await tap(page, nut);
  expect((await state(page)).clearing).toBe(true);
  return { ...crowded, misia, nut, naval: crowded.naval };
}

test('makes room for the chosen cat when both cats crowd the chestnut at the far edge', async ({
  page,
}) => {
  const crowded = await crowdChestnut(page);
  await step(page, 2400);
  const cleared = await state(page);
  expect(cleared.naval).not.toEqual(crowded.naval);
  expect(cleared.nut?.x).toBeLessThan(crowded.nut.x - 80);
  expect(cleared).toMatchObject({ active: 'misia', armed: undefined, rolling: false });
  await step(page, 1300);
  expect((await state(page)).nut).toEqual(cleared.nut);
});

test('honors a new floor tap for the cat that is still making room', async ({ page }) => {
  const crowded = await crowdChestnut(page);
  await tap(page, { x: crowded.naval.x, y: crowded.naval.y - 80 });
  const floor = { x: 990, y: 835 };
  await tap(page, floor);
  expect(await state(page)).toMatchObject({ active: 'naval', clearing: true, queued: 'naval' });
  await step(page, 2500);
  const after = await state(page);
  expect(after.naval?.x).toBeCloseTo(floor.x, -1);
  expect(after.naval?.y).toBeCloseTo(floor.y, -1);
  expect(after).toMatchObject({ nut: crowded.nut, misia: crowded.misia, clearing: false });
});

for (const offset of [16, 35]) {
  test(`an armed chestnut in front of the doorway takes a tap ${offset} units above it`, async ({
    page,
  }) => {
    await page.setViewportSize(PORTRAIT);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await enterKitchen(page);
    await swatAs(page, 'naval');
    await swatAs(page, 'naval');
    // Keep the cats on the same side so Naval can keep sending the shell left.
    const position = await state(page);
    if (!position.naval || !position.misia) {
      throw new Error('missing cats');
    }
    await tap(page, { x: position.misia.x, y: position.misia.y - 80 });
    await tap(page, { x: 1490, y: 855 });
    await step(page, 1800);
    await tap(page, { x: position.naval.x, y: position.naval.y - 80 });
    await tap(page, { x: 1185, y: 855 });
    await step(page, 2500);
    await swatAs(page, 'naval');
    await swatAs(page, 'naval');
    const before = await state(page);
    if (!before.nut || !before.naval) {
      throw new Error('missing chestnut at the door');
    }
    expect(before.nut.x).toBeGreaterThan(425);
    expect(before.nut.x).toBeLessThan(667);
    expect(before.nut.y).toBeLessThan(645);
    const target = { x: before.nut.x, y: before.nut.y - offset };
    expect(target.y).toBeLessThan(625);
    await tap(page, { x: before.naval.x, y: before.naval.y - 80 });
    expect((await state(page)).armed).toBe('naval');
    await tap(page, target);
    await step(page, 2400);
    const after = await state(page);
    expect(after).toMatchObject({ kitchen: true, armed: undefined });
    expect(after.nut).not.toEqual(before.nut);
    await tap(page, KITCHEN_DOOR);
    await step(page, 60);
    expect((await state(page)).living).toBe(true);
  });
}
