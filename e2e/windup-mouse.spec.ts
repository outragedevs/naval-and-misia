import { expect, test, type Page } from '@playwright/test';
import { KITCHEN_PATH } from '../playwright.config';
import { SAFE_HEIGHT, SAFE_WIDTH } from '../src/game/layout';
import { SLEEP_SPOTS } from '../src/game/night';
import { TEST_HOOK_PARAM } from '../src/test-hook';
import { hideSoundExport } from './audio';
import { captureGame, pauseClock, pickSleepingCat, runUntilWakeUpOver, wakeProgress } from './game';
import {
  finishDoorTravel,
  stepKitchenClock as step,
  stepKitchenUntil,
  withoutKitchenRendering,
} from './kitchen-clock';
import { openAt, until } from './late-scenes';
import { samplePixels } from './pixels';

const ROOMS = ['Room', 'Kitchen', 'Garden'] as const;
type Room = (typeof ROOMS)[number];
type Point = { readonly x: number; readonly y: number };
type Sprite = Point & {
  readonly visible: boolean;
  readonly flipX: boolean;
  readonly texture: { readonly key: string };
};
type GameProbe = {
  readonly scene: {
    getScene(room: Room): {
      readonly sys: { isActive(): boolean };
      readonly crossing?: boolean;
      readonly children: { getByName(name: string): Sprite | null };
    };
  };
};

const ROOM_EXIT = { x: 732, y: 420 };
const KITCHEN_LEFT = { x: 545, y: 420 };
const KITCHEN_RIGHT = { x: 1536, y: 408 };
const GARDEN_EXIT = { x: 499, y: 410 };
const PORTRAIT = { width: 390, height: 844 };
const LANDSCAPE = { width: 844, height: 390 };

test.use({ hasTouch: true, isMobile: true, deviceScaleFactor: 3 });

async function state(page: Page) {
  return page.evaluate(
    (rooms) =>
      rooms.map((room) => {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Read the real scenes with the E2E capture hook.
        const game = Reflect.get(window, 'capturedGame') as GameProbe | undefined;
        const scene = game?.scene.getScene(room);
        const active = scene?.sys.isActive() === true;
        const sprite = scene?.children.getByName('windup-mouse');
        return {
          room,
          active,
          crossing: scene?.crossing === true,
          mouse:
            active && sprite?.visible
              ? { x: sprite.x, y: sprite.y, flipX: sprite.flipX, texture: sprite.texture.key }
              : undefined,
        };
      }),
    ROOMS,
  );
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

async function awake(page: Page): Promise<void> {
  await captureGame(page);
  await hideSoundExport(page);
  await page.clock.install();
  await page.goto(`${KITCHEN_PATH}?${TEST_HOOK_PARAM}`);
  await expect
    .poll(async () => (await state(page)).some(({ room, active }) => room === 'Room' && active), {
      timeout: 30_000,
    })
    .toBe(true);
  await pauseClock(page);
  expect((await wakeProgress(page)).stage).toBe('asleep');
  expect((await state(page)).every(({ mouse }) => mouse === undefined)).toBe(true);
  await pickSleepingCat(page, () => tap(page, { x: 680, y: 720 }));
  await withoutKitchenRendering(page, () => runUntilWakeUpOver(page));
  await step(page, 100);
}

async function peek(page: Page, room: Room) {
  const find = async () => (await state(page)).find((scene) => scene.room === room)?.mouse;
  expect(
    await stepKitchenUntil(
      page,
      async () => (await find())?.texture === 'kitchen:mousePeeking',
      3000,
      100,
    ),
  ).toBe(true);
  const mouse = await find();
  if (!mouse) {
    throw new Error(`Missing wind-up mouse in ${room}`);
  }
  expect((await state(page)).filter((scene) => scene.mouse)).toHaveLength(1);
  return mouse;
}

async function seeMouse(page: Page, mouse: Point): Promise<void> {
  const viewport = page.viewportSize();
  if (!viewport) {
    throw new Error('test needs a viewport');
  }
  const canvas = page.locator('#game canvas');
  const box = await canvas.boundingBox();
  if (!box) {
    throw new Error('test needs a visible canvas');
  }
  const scale = Math.min(viewport.width / SAFE_WIDTH, viewport.height / SAFE_HEIGHT);
  const points = [0, -18, 18].flatMap((dx) =>
    [-50, -37, -23].map((dy) => ({
      x: (viewport.width / 2 + (mouse.x + dx - 1000) * scale - box.x) / box.width,
      y: (viewport.height / 2 + (mouse.y + dy - 500) * scale - box.y) / box.height,
    })),
  );
  const painted = await samplePixels(page, canvas, points);
  expect(painted.some(({ r, g, b }) => r - g > 25 && b - g > 5)).toBe(true);
}

async function roll(page: Page, room: Room, leaves: boolean): Promise<void> {
  const from = await peek(page, room);
  await tap(page, { x: from.x, y: from.y - 36 });
  const started = (await state(page)).find((scene) => scene.room === room);
  expect(started?.mouse?.texture).toBe('kitchen:mouseRolling');
  await step(page, 1600);
  expect((await state(page)).find((scene) => scene.active)?.room).toBe(room);
  if (leaves) {
    expect((await state(page)).every(({ mouse }) => mouse === undefined)).toBe(true);
  } else {
    const to = await peek(page, room);
    expect(Math.hypot(from.x - to.x, from.y - to.y)).toBeGreaterThan(50);
  }
}

for (const viewport of [PORTRAIT, LANDSCAPE]) {
  test(`follows one wind-up mouse around three rooms at ${viewport.width}×${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: viewport === PORTRAIT ? 'reduce' : 'no-preference' });
    await awake(page);
    await seeMouse(page, await peek(page, 'Room'));
    await roll(page, 'Room', false);
    const beforeVisit = await peek(page, 'Room');

    // A visit before following the mouse leaves it in the living room.
    await tap(page, ROOM_EXIT);
    await finishDoorTravel(page, 'Kitchen');
    expect((await state(page)).every(({ mouse }) => mouse === undefined)).toBe(true);
    await tap(page, KITCHEN_LEFT);
    await finishDoorTravel(page, 'Room');
    expect(await peek(page, 'Room')).toEqual(beforeVisit);
    await roll(page, 'Room', true);

    await tap(page, ROOM_EXIT);
    await finishDoorTravel(page, 'Kitchen');
    await roll(page, 'Kitchen', false);
    await roll(page, 'Kitchen', true);
    await tap(page, KITCHEN_RIGHT);
    expect(
      await stepKitchenUntil(
        page,
        async () =>
          (await state(page)).some(
            (scene) => scene.room === 'Garden' && scene.active && !scene.crossing,
          ),
        18000,
        120,
      ),
    ).toBe(true);
    await roll(page, 'Garden', false);
    await roll(page, 'Garden', true);

    await tap(page, GARDEN_EXIT);
    await finishDoorTravel(page, 'Kitchen');
    await roll(page, 'Kitchen', false);
    await roll(page, 'Kitchen', true);
    await tap(page, KITCHEN_LEFT);
    await finishDoorTravel(page, 'Room');
    await peek(page, 'Room');
  });
}

for (const part of ['key', 'tail'] as const) {
  test(`taps the wind-up mouse by its ${part} on a phone in either facing`, async ({ page }) => {
    await page.setViewportSize(PORTRAIT);
    await awake(page);
    // Sample the top of the winding key or the tip of the braided tail, outside the body box.
    const tile = part === 'key' ? { x: 39, y: 15 } : { x: 5, y: 62 };
    const touchPart = async (flipX: boolean): Promise<void> => {
      const mouse = await peek(page, 'Room');
      expect(mouse.flipX).toBe(flipX);
      await tap(page, {
        x: mouse.x + (flipX ? 136 - tile.x : tile.x) - 72,
        y: mouse.y + tile.y - 90,
      });
      const room = (await state(page)).find((scene) => scene.room === 'Room');
      expect(room?.mouse?.texture).toBe('kitchen:mouseRolling');
      await step(page, 1600);
    };
    await touchPart(false);
    await touchPart(true);
  });
}

test.describe('mouse artwork on demand', () => {
  test.use({ serviceWorkers: 'block' });

  test('opens the day while one mouse SVG is unavailable and uses the other pose', async ({
    page,
  }) => {
    await page.setViewportSize(PORTRAIT);
    let release: (() => void) | undefined;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    let requested = false;
    await page.route('**/assets/rolling-*.svg', async (route) => {
      requested = true;
      await pending;
      await route.abort();
    });
    try {
      await awake(page);
      await expect.poll(() => requested, { timeout: 30_000 }).toBe(true);
      const first = await peek(page, 'Room');
      await tap(page, { x: first.x, y: first.y - 36 });
      await step(page, 1600);
      const second = await peek(page, 'Room');
      expect(Math.hypot(first.x - second.x, first.y - second.y)).toBeGreaterThan(50);
    } finally {
      release?.();
    }
  });
});

test('the mouse waits out bedtime and peeks again during evening play', async ({ page }) => {
  await hideSoundExport(page);
  const game = await openAt(page, 'good-night', { path: KITCHEN_PATH });
  await until(page, (scene) => scene.errand === 'gone', 120000, 500);
  expect((await state(page)).every(({ mouse }) => mouse === undefined)).toBe(true);
  const sleeper = SLEEP_SPOTS.naval;
  await game.tap({ x: sleeper.x, y: sleeper.y - 30 });
  await until(page, (scene) => scene.beat === 'evening-play', 5000);
  await peek(page, 'Room');
});
