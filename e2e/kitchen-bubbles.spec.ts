import { expect, test, type Page } from '@playwright/test';
import { KITCHEN_PATH } from '../playwright.config';
import { SAFE_HEIGHT, SAFE_WIDTH } from '../src/game/layout';
import { TEST_HOOK_PARAM } from '../src/test-hook';
import { hideSoundExport } from './audio';
import { captureGame, pauseClock } from './game';
import { finishDoorTravel, stepKitchenClock as step, stepKitchenUntil } from './kitchen-clock';

type Point = { readonly x: number; readonly y: number };
type ImageProbe = Point & {
  readonly name: string;
  readonly visible: boolean;
  readonly displayWidth: number;
  readonly texture?: { readonly key: string };
};
type CatProbe = {
  getPosition(): Point;
  getPerch(): string;
  isWalking(): boolean;
  isJumping(): boolean;
  isReacting(): boolean;
};
type GameProbe = {
  readonly textures: { exists(key: string): boolean };
  readonly scene: {
    getScene(name: 'Room' | 'Kitchen' | 'Garden'): {
      readonly sys: { isActive(): boolean };
      readonly crossing?: boolean;
      readonly children?: { readonly list: readonly ImageProbe[] };
      readonly cats?: Readonly<Record<'naval' | 'misia', CatProbe>>;
      readonly active?: string;
    };
  };
};

const PORTRAIT = { width: 390, height: 844 };
const LANDSCAPE = { width: 844, height: 390 };
const ROOM_DOOR = { x: 732, y: 420 };
const KITCHEN_EXIT = { x: 545, y: 420 };
const GARDEN_DOOR = { x: 1536, y: 408 };
const FAUCET = { x: 1129, y: 350 };
const FAUCET_HANDLE = { x: 1169, y: 384 };
const WORKTOP = { x: FAUCET.x, y: 390 };

test.use({ hasTouch: true, isMobile: true, deviceScaleFactor: 3 });

async function state(page: Page) {
  return page.evaluate(() => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Read the real scenes with the E2E capture hook.
    const game = Reflect.get(window, 'capturedGame') as GameProbe | undefined;
    const kitchen = game?.scene.getScene('Kitchen');
    const garden = game?.scene.getScene('Garden');
    const images = kitchen?.children?.list ?? [];
    const misia = kitchen?.cats?.misia;
    const stream = images.find(({ name }) => name === 'kitchen-faucet-stream');
    const events: unknown = Reflect.get(window, 'e2eSoundEvents');
    return {
      room: game?.scene.getScene('Room').sys.isActive() === true,
      gardenReady: garden?.sys.isActive() === true && !garden.crossing,
      active: kitchen?.active,
      misia: misia?.getPosition(),
      perch: misia?.getPerch(),
      walking: misia?.isWalking(),
      reacting: misia?.isReacting(),
      jumping: misia?.isJumping(),
      stream: stream?.visible === true,
      streamAttached: stream !== undefined,
      roseLoaded: game?.textures.exists('kitchen:bubbleRose') === true,
      decorations: ['top', 'bottom', 'gardenEntry', 'faucet'].filter((key) =>
        images.some(({ texture }) => texture?.key === `kitchen:${key}`),
      ),
      bubbles: images
        .filter(({ name, visible }) => name === 'kitchen-bubble' && visible)
        .map(({ x, y, displayWidth, texture }) => ({
          x,
          y,
          width: displayWidth,
          key: texture?.key,
        }))
        .sort((a, b) => a.x - b.x),
      pops: images.filter(({ name }) => name === 'kitchen-bubble-pop').length,
      sounds: Array.isArray(events)
        ? events.filter((event: unknown) => Reflect.get(Object(event), 'type') === 'sun-catch')
            .length
        : 0,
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

async function openRoom(page: Page, bootTimeout?: number): Promise<string[]> {
  await hideSoundExport(page);
  await captureGame(page);
  await page.clock.install();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${KITCHEN_PATH}?${TEST_HOOK_PARAM}`);
  await expect
    .poll(async () => (await state(page)).room, { timeout: bootTimeout ?? 30_000 })
    .toBe(true);
  await pauseClock(page);
  return errors;
}

async function enterKitchen(page: Page, bootTimeout?: number): Promise<string[]> {
  const errors = await openRoom(page, bootTimeout);
  await tap(page, ROOM_DOOR);
  await finishDoorTravel(page, 'Kitchen');
  return errors;
}

for (const viewport of [PORTRAIT, LANDSCAPE]) {
  const reduced = viewport === PORTRAIT;
  test(`faucet bubbles wait for a touch at ${viewport.width}×${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
    const errors = await enterKitchen(page);
    await expect.poll(async () => (await state(page)).decorations).toContain('faucet');
    await expect.poll(async () => (await state(page)).streamAttached).toBe(true);
    await expect.poll(async () => (await state(page)).roseLoaded).toBe(true);

    // A drip hints at the faucet without starting the bubbles for the child.
    await step(page, 2500);
    expect(await state(page)).toMatchObject({ stream: true, bubbles: [] });
    const idle = (await state(page)).misia;
    await tap(page, idle && { x: idle.x, y: idle.y - 80 });
    expect((await state(page)).active).toBe('misia');
    await step(page, 1000);
    await tap(page, FAUCET_HANDLE);
    expect(await state(page)).toMatchObject({ stream: true, reacting: true, perch: 'floor' });

    await step(page, 340);
    const rising = (await state(page)).bubbles;
    expect(rising.length).toBeGreaterThan(0);
    await step(page, 1180);
    const settled = await state(page);
    expect(settled.stream).toBe(false);
    expect(settled.bubbles).toHaveLength(3);
    if (reduced) {
      expect(rising).toEqual(settled.bubbles);
    } else {
      expect(rising).not.toEqual(settled.bubbles);
    }
    expect(new Set(settled.bubbles.map(({ key }) => key)).size).toBe(2);
    await step(page, 6000);
    expect((await state(page)).bubbles).toEqual(settled.bubbles);

    const [left, middle, right] = settled.bubbles;
    if (!left) {
      throw new Error('missing left bubble');
    }
    // A finger just outside the picture still pops it and gets the same feedback.
    await tap(page, { x: left.x - left.width / 2 - 12, y: left.y });
    expect(await state(page)).toMatchObject({
      active: 'misia',
      misia: idle,
      reacting: true,
      pops: 1,
      sounds: 1,
      bubbles: [middle, right],
    });
    await tap(page, middle);
    await tap(page, right);
    expect(await state(page)).toMatchObject({ bubbles: [], sounds: 3 });

    await tap(page, FAUCET);
    await tap(page, FAUCET);
    await step(page, 1520);
    const second = (await state(page)).bubbles;
    expect(second).toHaveLength(3);
    expect(second).not.toEqual(settled.bubbles);

    // The faucet and bubbles neither queue a jump nor interrupt one.
    await tap(page, WORKTOP);
    expect(
      await stepKitchenUntil(page, async () => (await state(page)).jumping === true, 6000, 60),
    ).toBe(true);
    await tap(page, second[0]);
    expect(await state(page)).toMatchObject({ jumping: true, sounds: 4 });
    await tap(page, KITCHEN_EXIT);
    await finishDoorTravel(page, 'Room');
    expect(await state(page)).toMatchObject({ room: true, stream: false, bubbles: [], pops: 0 });
    await tap(page, ROOM_DOOR);
    await finishDoorTravel(page, 'Kitchen');
    expect((await state(page)).bubbles).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test.describe('cold kitchen artwork requests', () => {
  test.use({ serviceWorkers: 'block' });

  test('one bubble drawing still works when the stream and pop art are unavailable', async ({
    page,
  }) => {
    await page.setViewportSize(PORTRAIT);
    await page.route(/\/(?:faucet-stream-|bubble-pop-|bubble-(?!rose-))[^/]+\.svg$/, (route) =>
      route.abort(),
    );
    const errors = await enterKitchen(page);
    await expect.poll(async () => (await state(page)).decorations).toContain('faucet');
    await expect.poll(async () => (await state(page)).roseLoaded).toBe(true);

    await tap(page, FAUCET);
    await step(page, 1600);
    const { bubbles, stream } = await state(page);
    expect(stream).toBe(false);
    expect(bubbles).toHaveLength(3);
    expect(bubbles.every(({ key }) => key === 'kitchen:bubbleRose')).toBe(true);

    await tap(page, bubbles[0]);
    expect(await state(page)).toMatchObject({ bubbles: bubbles.slice(1), pops: 0, sounds: 1 });
    expect(errors).toEqual([]);
  });

  test('pending kitchen decorations let the room start and arrive during the first visit', async ({
    page,
  }) => {
    await page.setViewportSize(PORTRAIT);
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let releaseFaucet: (() => void) | undefined;
    const heldFaucet = new Promise<void>((resolve) => {
      releaseFaucet = resolve;
    });
    await page.route(/\/faucet-(?!stream-)[^/]+\.svg$/, async (route) => {
      await heldFaucet;
      await route.continue();
    });
    const requested = new Set<string>();
    await page.route(
      /\/(?:kitchen-top-|kitchen-bottom-|door-to-garden-|faucet-stream-|bubble-(?!pop-))[^/]+\.svg$/,
      async (route) => {
        requested.add(route.request().url());
        await held;
        await route.continue();
      },
    );
    try {
      // The old preload would sit in three 3-second attempts at this point.
      const errors = await enterKitchen(page, 7_500);
      await expect.poll(() => requested.size).toBe(6);
      expect(await state(page)).toMatchObject({
        room: false,
        perch: 'floor',
        decorations: [],
        streamAttached: false,
      });
      const arrival = (await state(page)).misia;
      await tap(page, arrival && { x: arrival.x, y: arrival.y - 80 });
      expect((await state(page)).active).toBe('misia');
      // The same point still belongs to the worktop while there is no faucet to see.
      await tap(page, FAUCET_HANDLE);
      expect(
        await stepKitchenUntil(
          page,
          async () => {
            const cat = await state(page);
            return cat.perch === 'shelf' && !cat.jumping;
          },
          6_000,
          60,
        ),
      ).toBe(true);
      await tap(page, { x: 1450, y: 845 });
      expect(
        await stepKitchenUntil(
          page,
          async () => {
            const cat = await state(page);
            return (
              cat.perch === 'floor' && !cat.jumping && !cat.walking && (cat.misia?.y ?? 0) > 830
            );
          },
          5_000,
          60,
        ),
      ).toBe(true);
      releaseFaucet?.();
      await expect.poll(async () => (await state(page)).decorations).toEqual(['faucet']);
      const idle = (await state(page)).misia;
      await tap(page, FAUCET_HANDLE);
      await step(page, 600);
      expect(await state(page)).toMatchObject({
        misia: idle,
        jumping: false,
        bubbles: [],
        stream: false,
      });

      release?.();
      await expect
        .poll(() => state(page))
        .toMatchObject({
          decorations: ['top', 'bottom', 'gardenEntry', 'faucet'],
          streamAttached: true,
          roseLoaded: true,
        });
      // Arrival alone never replays the old faucet tap.
      expect((await state(page)).bubbles).toEqual([]);
      // The unready tap did not dismiss the first drip hint.
      await step(page, 2_500);
      expect(await state(page)).toMatchObject({ stream: true, bubbles: [] });
      await step(page, 720);
      expect((await state(page)).stream).toBe(false);
      await tap(page, FAUCET_HANDLE);
      expect((await state(page)).stream).toBe(true);
      await step(page, 1600);
      const { bubbles } = await state(page);
      expect(bubbles).toHaveLength(3);
      expect(new Set(bubbles.map(({ key }) => key)).size).toBe(2);
      expect(errors).toEqual([]);
    } finally {
      release?.();
      releaseFaucet?.();
    }
  });

  test('both kitchen visits retry a failed garden door and keep an ongoing artwork request', async ({
    page,
  }) => {
    await page.setViewportSize(LANDSCAPE);
    const doorPath = /\/door-to-garden-[^/]+\.svg$/;
    let doorRequests = 0;
    await page.route(doorPath, (route) => {
      doorRequests += 1;
      return doorRequests <= 2 ? route.abort() : route.continue();
    });

    let roseRequests = 0;
    let releaseRose: (() => void) | undefined;
    const heldRose = new Promise<void>((resolve) => {
      releaseRose = resolve;
    });
    await page.route(/\/bubble-rose-[^/]+\.svg$/, async (route) => {
      roseRequests += 1;
      await heldRose;
      await route.continue();
    });

    try {
      const [errors] = await Promise.all([
        openRoom(page),
        page.waitForEvent('requestfailed', (request) => doorPath.test(request.url())),
      ]);
      expect(doorRequests).toBe(1);
      await expect.poll(() => roseRequests).toBe(1);
      await tap(page, ROOM_DOOR);
      await finishDoorTravel(page, 'Kitchen');
      await expect.poll(() => doorRequests).toBe(2);
      expect((await state(page)).decorations).not.toContain('gardenEntry');

      await tap(page, KITCHEN_EXIT);
      await finishDoorTravel(page, 'Room');
      await tap(page, ROOM_DOOR);
      await finishDoorTravel(page, 'Kitchen');
      await expect.poll(async () => (await state(page)).decorations).toContain('gardenEntry');
      expect(doorRequests).toBe(3);
      expect(roseRequests).toBe(1);
      expect((await state(page)).roseLoaded).toBe(false);
      releaseRose?.();
      await expect.poll(async () => (await state(page)).roseLoaded).toBe(true);

      await tap(page, GARDEN_DOOR);
      expect(
        await stepKitchenUntil(page, async () => (await state(page)).gardenReady, 25_000, 240),
      ).toBe(true);
      expect(errors).toEqual([]);
    } finally {
      releaseRose?.();
    }
  });
});
