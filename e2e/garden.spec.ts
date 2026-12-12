import { expect, test, type Page } from '@playwright/test';
import { KITCHEN_PATH } from '../playwright.config';
import { SAFE_HEIGHT, SAFE_WIDTH } from '../src/game/layout';
import { TEST_HOOK_PARAM } from '../src/test-hook';
import { captureGame, pauseClock } from './game';
import {
  finishDoorTravel,
  stepKitchenClock as step,
  stepKitchenUntil,
  waitForLivingRoom,
} from './kitchen-clock';

type Point = { readonly x: number; readonly y: number };
type CatProbe = {
  getPosition(): Point;
  getPerch(): string;
  isJumping(): boolean;
  isWalking(): boolean;
  holds(pose: string): boolean;
  readonly view?: { partCenter(id: string): Point };
};
type SceneName = 'Room' | 'Kitchen' | 'Garden' | 'Orchard';
type CatName = 'naval' | 'misia';
type SceneProbe = {
  readonly sys: { isActive(): boolean; isVisible(): boolean };
  readonly crossing?: boolean;
  readonly moving?: CatName;
  readonly active?: CatName;
  readonly visit?: number;
  readonly bloomed?: boolean;
  readonly watering?: string;
  readonly waitingForGarden?: boolean;
  readonly gardenDoorReady?: boolean;
  readonly gardenArtRequest?: unknown;
  leave?(destination: 'Kitchen' | 'Orchard'): void;
  readonly children?: {
    getChildren(): readonly {
      readonly texture?: { readonly key: string };
      readonly alpha?: number;
    }[];
  };
  readonly input?: { emit(event: string, value: unknown): void };
  readonly cats?: Readonly<Record<CatName, CatProbe>>;
  readonly art?: {
    butterflyAt(): Point | undefined;
    birdAt(): Point | undefined;
    readonly evening?: {
      readonly night: boolean;
      available(): boolean;
      readonly fireflies: readonly {
        readonly stage: string;
        readonly image: Point & { readonly visible: boolean };
      }[];
      readonly glow?: { readonly alpha: number };
    };
  };
};
type GameProbe = { readonly scene: { getScene(name: SceneName): SceneProbe } };

const ROOM_DOOR = { x: 732, y: 420 };
const GARDEN_DOOR = { x: 1536, y: 408 };
const GARDEN_EXIT = { x: 499, y: 410 };
const BENCH_LEFT = { x: 843, y: 533 };
const BENCH_RIGHT = { x: 1084, y: 533 };
const CAN = { x: 1476, y: 591 };
const FLOWER = { x: 1310, y: 473 };
const SUN_MOON = { x: 1160, y: 158 };
const LANTERN = { x: 1534, y: 221 };
const ORCHARD_GATE = { x: 1570, y: 430 };
const ORCHARD_THRESHOLD = { x: 1570, y: 604 };
const ORCHARD_EXIT = { x: 498, y: 422 };
const PORTRAIT = { width: 390, height: 844 };
const LANDSCAPE = { width: 844, height: 390 };

test.use({ hasTouch: true, isMobile: true, deviceScaleFactor: 3 });

async function state(page: Page, name: Exclude<SceneName, 'Room'> = 'Garden') {
  return page.evaluate((sceneName) => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Read the real scenes with the E2E capture hook.
    const game = Reflect.get(window, 'capturedGame') as GameProbe | undefined;
    const scene = game?.scene.getScene(sceneName);
    const readCat = (catName: CatName) => {
      const cat = scene?.cats?.[catName];
      return (
        cat && {
          position: cat.getPosition(),
          perch: cat.getPerch(),
          jumping: cat.isJumping(),
          walking: cat.isWalking(),
          pawing: cat.holds('reach-under'),
        }
      );
    };
    const butterfly = scene?.art?.butterflyAt();
    const bird = scene?.art?.birdAt();
    const evening = scene?.art?.evening;
    return {
      active: scene?.active,
      ready: scene?.sys.isActive() === true && !scene.crossing,
      visible: scene?.sys.isVisible() === true,
      naval: readCat('naval'),
      misia: readCat('misia'),
      moving: scene?.moving,
      visit: scene?.visit,
      watering: scene?.watering,
      waitingForGarden: scene?.waitingForGarden,
      gardenDoorReady: scene?.gardenDoorReady,
      gardenArtLoading: scene?.gardenArtRequest !== undefined,
      bloomed: scene?.bloomed,
      butterfly: butterfly && { x: butterfly.x, y: butterfly.y },
      bird: bird && { x: bird.x, y: bird.y },
      night: evening?.night,
      duskAvailable: evening?.available() === true,
      glow: evening?.glow?.alpha,
      gates:
        scene?.children?.getChildren().flatMap((child) => {
          const key = child.texture?.key;
          return key === 'garden:orchardGate' || key === 'garden:orchardGateNight'
            ? [{ key, alpha: child.alpha }]
            : [];
        }) ?? [],
      fireflies:
        evening?.fireflies.map(({ stage, image }) => ({
          stage,
          visible: image.visible,
          point: { x: image.x, y: image.y },
        })) ?? [],
    };
  }, name);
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

async function select(
  page: Page,
  cat: CatName,
  scene: 'Garden' | 'Kitchen' = 'Garden',
): Promise<void> {
  const point = (await state(page, scene))[cat]?.position;
  await tap(page, point && { x: point.x, y: point.y - 80 });
  expect((await state(page, scene)).active).toBe(cat);
}

async function waitFor(
  page: Page,
  match: (value: Awaited<ReturnType<typeof state>>) => boolean,
  scene: Exclude<SceneName, 'Room'> = 'Garden',
): Promise<void> {
  const found = await stepKitchenUntil(
    page,
    async () => match(await state(page, scene)),
    25_000,
    240,
  );
  expect(found, JSON.stringify(await state(page, scene))).toBe(true);
}

async function enterKitchen(page: Page): Promise<void> {
  await captureGame(page);
  await page.clock.install();
  await page.goto(`${KITCHEN_PATH}?${TEST_HOOK_PARAM}`);
  await waitForLivingRoom(page);
  await pauseClock(page);
  await tap(page, ROOM_DOOR);
  await finishDoorTravel(page, 'Kitchen');
  await waitFor(page, (s) => s.gardenDoorReady === true, 'Kitchen');
  await select(page, 'misia', 'Kitchen');
}

async function enterGarden(page: Page): Promise<void> {
  await enterKitchen(page);
  await tap(page, GARDEN_DOOR);
  await waitFor(page, (s) => s.ready && !s.gardenArtLoading);
  expect((await state(page)).active).toBe('misia');
}

async function catPartCenter(page: Page, name: CatName, part: string): Promise<Point | undefined> {
  return page.evaluate(
    ({ name: cat, part: id }) => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Read the painted point from the running actor.
      const game = Reflect.get(window, 'capturedGame') as GameProbe | undefined;
      return game?.scene.getScene('Garden').cats?.[cat].view?.partCenter(id);
    },
    { name, part },
  );
}

test.describe('garden artwork on demand', () => {
  test.use({ serviceWorkers: 'block' });

  test('keeps the kitchen open during a cold load and retries a backdrop served as HTML', async ({
    page,
  }) => {
    await page.setViewportSize(PORTRAIT);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    let invalidResponses = 0;
    let requested: (() => void) | undefined;
    let fail: (() => void) | undefined;
    const attempt = new Promise<void>((resolve) => {
      requested = resolve;
    });
    const allowFailure = new Promise<void>((resolve) => {
      fail = resolve;
    });
    await page.route(
      /\/assets\/garden-bg-[^/]+\.svg$/,
      async (route) => {
        requested?.();
        await allowFailure;
        invalidResponses++;
        await route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<!doctype html><title>Fallback</title>',
        });
      },
      { times: 2 },
    );
    await enterKitchen(page);
    const kitchen = await state(page, 'Kitchen');
    await tap(page, GARDEN_DOOR);
    await attempt;
    await step(page, 1800);
    expect(await state(page, 'Kitchen')).toMatchObject({
      ready: true,
      visible: true,
      waitingForGarden: true,
      naval: kitchen.naval,
      misia: kitchen.misia,
    });
    expect((await state(page)).ready).toBe(false);
    fail?.();
    const retryReady = () => state(page, 'Kitchen').then((s) => s.ready && !s.waitingForGarden);
    expect(await stepKitchenUntil(page, retryReady, 25_000, 240)).toBe(true);
    expect(invalidResponses).toBe(2);
    expect((await state(page)).ready).toBe(false);

    let reportRetry: (() => void) | undefined;
    let releaseRetry: (() => void) | undefined;
    const retried = new Promise<void>((resolve) => {
      reportRetry = resolve;
    });
    const allowRetry = new Promise<void>((resolve) => {
      releaseRetry = resolve;
    });
    await page.route(
      /\/assets\/garden-bg-[^/]+\.svg$/,
      async (route) => {
        reportRetry?.();
        await allowRetry;
        await route.continue();
      },
      { times: 1 },
    );
    await tap(page, GARDEN_DOOR);
    await retried;
    await select(page, 'naval', 'Kitchen');
    releaseRetry?.();
    expect(
      await stepKitchenUntil(
        page,
        async () => !(await state(page, 'Kitchen')).gardenArtLoading,
        25_000,
        240,
      ),
    ).toBe(true);
    expect((await state(page, 'Kitchen')).ready).toBe(true);
    expect((await state(page)).ready).toBe(false);

    await tap(page, GARDEN_DOOR);
    await waitFor(page, (s) => s.ready);
    expect((await state(page)).active).toBe('naval');
    await tap(page, GARDEN_EXIT);
    await finishDoorTravel(page, 'Kitchen');
    await tap(page, GARDEN_DOOR);
    await waitFor(page, (s) => s.ready);
    expect(errors).toEqual([]);
  });

  test('a kitchen backdrop served as HTML does not block the living room', async ({ page }) => {
    await page.setViewportSize(PORTRAIT);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    let kitchenBackdropRequested = false;
    await page.route(/\/assets\/kitchen-bg-[^/]+\.svg$/, async (route) => {
      kitchenBackdropRequested = true;
      await route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><title>Fallback</title>',
      });
    });
    await captureGame(page);
    await page.goto(`${KITCHEN_PATH}?${TEST_HOOK_PARAM}`);
    await expect(page.locator('canvas')).toBeVisible();
    await waitForLivingRoom(page);
    expect(kitchenBackdropRequested).toBe(true);
    expect(errors).toEqual([]);
  });

  test('the evening can use its basic backdrop and fireflies when decoration is missing', async ({
    page,
  }) => {
    await page.setViewportSize(PORTRAIT);
    await page.route(/\/assets\/(garden-night-top|lantern-glow)-[^/]+\.svg$/, (route) =>
      route.fulfill({ status: 404, body: '' }),
    );
    await enterGarden(page);
    await tap(page, SUN_MOON);
    await step(page, 600);
    const evening = await state(page);
    expect(evening.night).toBe(true);
    expect(evening.glow).toBeUndefined();
    expect(evening.fireflies).toHaveLength(3);
    await tap(page, evening.fireflies[0]?.point);
    await waitFor(page, (s) => s.fireflies[0]?.stage === 'perched');
    await tap(page, LANTERN);
    await waitFor(page, (s) => s.fireflies[0]?.stage === 'free');
    await tap(page, SUN_MOON);
    expect((await state(page)).night).toBe(false);
  });

  test('a cold visit can grow flowers while the firefly drawing is still loading', async ({
    page,
  }) => {
    await page.setViewportSize(PORTRAIT);
    let artworkRequested = false;
    let resume: (() => void) | undefined;
    const release = new Promise<void>((resolve) => {
      resume = resolve;
    });
    await page.route(/\/assets\/firefly-[^/]+\.svg$/, async (route) => {
      artworkRequested = true;
      await release;
      await route.continue();
    });

    await enterKitchen(page);
    await tap(page, GARDEN_DOOR);
    expect(
      await stepKitchenUntil(
        page,
        async () => artworkRequested && (await state(page)).ready,
        8_000,
        120,
      ),
    ).toBe(true);
    await tap(page, CAN);
    await tap(page, FLOWER);
    await waitFor(page, (s) => s.bloomed === true && s.watering === 'idle' && s.duskAvailable);
    await tap(page, SUN_MOON);
    expect((await state(page)).fireflies).toHaveLength(0);
    resume?.();
    await waitFor(
      page,
      (s) => s.night === true && s.fireflies.filter((fly) => fly.visible).length === 3,
    );
    await tap(page, (await state(page)).fireflies[0]?.point);
    await waitFor(page, (s) => s.fireflies[0]?.stage === 'perched');
    expect((await state(page)).bloomed).toBe(true);
  });

  test('a later visit restores dusk, fireflies and the bird without resetting the flowers', async ({
    page,
  }) => {
    await page.setViewportSize(PORTRAIT);
    await Promise.all(
      [
        /garden-night-bg-/,
        /firefly-/,
        /bird-/,
        /butterfly-left-/,
        /butterfly-right-/,
        /butterfly-body-/,
      ].map((asset) => page.route(asset, (route) => route.abort(), { times: 1 })),
    );
    await enterGarden(page);
    expect((await state(page)).bird).toBeUndefined();
    await tap(page, SUN_MOON);
    expect((await state(page)).night).toBe(false);
    await tap(page, CAN);
    await tap(page, FLOWER);
    await waitFor(page, (s) => s.bloomed === true && s.watering === 'idle');
    expect((await state(page)).butterfly).toBeUndefined();

    await tap(page, GARDEN_EXIT);
    await finishDoorTravel(page, 'Kitchen');
    await tap(page, GARDEN_DOOR);
    await waitFor(page, (s) => s.ready && !s.gardenArtLoading);
    expect((await state(page)).bird).toBeDefined();
    expect((await state(page)).butterfly).toBeDefined();
    expect((await state(page)).bloomed).toBe(true);
    await tap(page, SUN_MOON);
    await waitFor(
      page,
      (s) => s.night === true && s.fireflies.filter((fly) => fly.visible).length === 3,
    );
    await tap(page, (await state(page)).fireflies[0]?.point);
    await waitFor(page, (s) => s.fireflies[0]?.stage === 'perched');
    expect((await state(page)).bloomed).toBe(true);

    await tap(page, GARDEN_EXIT);
    await finishDoorTravel(page, 'Kitchen');
    await tap(page, GARDEN_DOOR);
    await waitFor(page, (s) => s.ready && !s.gardenArtLoading);
    const evening = await state(page);
    expect(evening.night).toBe(true);
    expect(evening.fireflies).toHaveLength(3);
    expect(evening.fireflies[0]?.stage).toBe('perched');
  });

  test('a later garden visit restores both missing gate drawings independently', async ({
    page,
  }) => {
    await page.setViewportSize(PORTRAIT);
    let recover = false;
    let failures = 0;
    let retries = 0;
    let releaseDay: (() => void) | undefined;
    let releaseNight: (() => void) | undefined;
    const day = new Promise<void>((resolve) => {
      releaseDay = resolve;
    });
    const night = new Promise<void>((resolve) => {
      releaseNight = resolve;
    });
    await page.route(/\/assets\/gate-to-orchard(?:-night)?-[^/]+\.svg$/, async (route) => {
      if (!recover) {
        failures++;
        await route.fulfill({ status: 404, body: '' });
      } else {
        retries++;
        await (route.request().url().includes('gate-to-orchard-night-') ? night : day);
        await route.continue();
      }
    });

    await enterGarden(page);
    await tap(page, ORCHARD_GATE);
    await tap(page, CAN);
    await tap(page, FLOWER);
    await waitFor(page, (s) => s.bloomed === true && s.watering === 'idle');
    expect(await state(page)).toMatchObject({ ready: true, gates: [] });
    // Both drawings receive one HTTP cache bypass retry before this batch settles.
    expect(failures).toBe(4);
    expect((await state(page, 'Orchard')).ready).toBe(false);

    await tap(page, GARDEN_EXIT);
    await finishDoorTravel(page, 'Kitchen');
    recover = true;
    await tap(page, GARDEN_DOOR);
    await waitFor(page, (s) => s.ready && retries === 2);
    await tap(page, SUN_MOON);
    expect(await state(page)).toMatchObject({ night: true, bloomed: true, gates: [] });

    releaseDay?.();
    await waitFor(page, (s) => s.gates.length === 1);
    expect((await state(page)).gates).toEqual([{ key: 'garden:orchardGate', alpha: 1 }]);
    await tap(page, ORCHARD_GATE);
    const arrived = () => state(page, 'Orchard').then((s) => s.ready);
    expect(await stepKitchenUntil(page, arrived, 25_000, 240)).toBe(true);
    await tap(page, ORCHARD_EXIT);
    await waitFor(page, (s) => s.ready);
    expect(retries).toBe(2);

    releaseNight?.();
    await waitFor(page, (s) => s.gates.length === 2);
    expect((await state(page)).gates).toContainEqual({ key: 'garden:orchardGateNight', alpha: 1 });
    await tap(page, ORCHARD_GATE);
    expect(await stepKitchenUntil(page, arrived, 25_000, 240)).toBe(true);
    expect(retries).toBe(2);
  });

  test('the original fallback stays usable and only the missing gate variant retries', async ({
    page,
  }) => {
    await page.setViewportSize(PORTRAIT);
    const requests = { day: 0, night: 0 };
    await page.route(/\/assets\/gate-to-orchard(?:-night)?-[^/]+\.svg$/, async (route) => {
      const version = route.request().url().includes('gate-to-orchard-night-') ? 'night' : 'day';
      requests[version]++;
      if (version === 'night' && requests.night <= 2) {
        await route.fulfill({ status: 404, body: '' });
      } else {
        await route.continue();
      }
    });
    await enterGarden(page);
    await tap(page, SUN_MOON);
    expect(await state(page)).toMatchObject({
      night: true,
      gates: [{ key: 'garden:orchardGate', alpha: 1 }],
    });
    await tap(page, ORCHARD_GATE);
    const arrived = () => state(page, 'Orchard').then((s) => s.ready);
    expect(await stepKitchenUntil(page, arrived, 25_000, 240)).toBe(true);
    await tap(page, ORCHARD_EXIT);
    await waitFor(page, (s) => s.ready && s.gates.length === 2);
    expect((await state(page)).gates).toContainEqual({ key: 'garden:orchardGateNight', alpha: 1 });
    expect(requests).toEqual({ day: 1, night: 3 });
  });
});

test('the painted threshold opens the orchard except where the can or a cat is in front', async ({
  page,
}) => {
  await page.setViewportSize({ width: SAFE_WIDTH, height: SAFE_HEIGHT });
  await enterGarden(page);
  await tap(page, { x: 1514, y: 604 });
  expect(await state(page)).toMatchObject({ ready: true, watering: 'armed' });
  expect((await state(page, 'Orchard')).ready).toBe(false);
  await tap(page, ORCHARD_THRESHOLD);
  const arrived = () => state(page, 'Orchard').then((s) => s.ready);
  expect(await stepKitchenUntil(page, arrived, 25_000, 240)).toBe(true);
  await tap(page, ORCHARD_EXIT);
  await waitFor(page, (s) => s.ready);

  await tap(page, { x: 1515, y: 689 });
  await waitFor(page, (s) => (s.misia?.position.x ?? 0) > 1426 && s.moving === undefined);
  await select(page, 'naval');
  const head = await catPartCenter(page, 'misia', 'head');
  expect(head?.x).toBeGreaterThan(1503);
  expect(head?.x).toBeLessThan(1638);
  expect(head?.y).toBeGreaterThan(535);
  expect(head?.y).toBeLessThan(615);
  await tap(page, head);
  expect(await state(page)).toMatchObject({ active: 'misia', ready: true });
  expect((await state(page, 'Orchard')).ready).toBe(false);
});

test('a painted cat wins over a nearby low butterfly landing', async ({ page }) => {
  await page.setViewportSize({ width: SAFE_WIDTH, height: SAFE_HEIGHT });
  await enterGarden(page);
  await tap(page, CAN);
  await tap(page, FLOWER);
  await waitFor(page, (s) => s.bloomed === true && s.watering === 'idle');
  await step(page, 600);
  await tap(page, (await state(page)).butterfly);
  await waitFor(page, (s) => s.visit === 1 && s.moving === undefined);
  await step(page, 1400);
  const low = (await state(page)).butterfly;
  expect(low).toEqual({ x: 824, y: 700 });
  await select(page, 'naval');
  await tap(page, { x: 530, y: 845 });
  await waitFor(page, (s) => (s.naval?.position.x ?? 800) < 600 && s.moving === undefined);
  await select(page, 'misia');
  await tap(page, { x: 810, y: 786 });
  await waitFor(page, (s) => s.misia?.position.y === 786 && s.moving === undefined);
  await select(page, 'naval');
  const torso = await catPartCenter(page, 'misia', 'torso');
  if (!torso || !low) {
    throw new Error('garden art is missing');
  }
  expect(Math.hypot(torso.x - low.x, torso.y - low.y)).toBeLessThan(48);
  await tap(page, torso);
  expect(await state(page)).toMatchObject({ active: 'misia', moving: undefined, visit: 1 });
  await tap(page, { x: 1140, y: 846 });
  await waitFor(page, (s) => (s.misia?.position.x ?? 0) > 1130 && s.moving === undefined);
  await tap(page, low);
  await waitFor(page, (s) => s.visit === 2 && s.moving === undefined);
});

test('a floor tap clamped to a walking cat’s feet stops the old walk', async ({ page }) => {
  await page.setViewportSize(PORTRAIT);
  await enterGarden(page);
  await tap(page, { x: 1000, y: 920 });
  await waitFor(page, (s) => s.misia?.position.y === 872 && s.moving === undefined);
  await tap(page, { x: 1450, y: 920 });
  await step(page, 360);
  const walking = await state(page);
  expect(walking.misia?.walking).toBe(true);
  await page.evaluate(() => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Supply an exact subpixel position to the real tap handler.
    const game = Reflect.get(window, 'capturedGame') as GameProbe | undefined;
    const scene = game?.scene.getScene('Garden');
    const position = scene?.cats?.misia.getPosition();
    scene?.input?.emit('pointerdown', { worldX: position?.x, worldY: 920, button: 0 });
  });
  expect(await state(page)).toMatchObject({
    moving: undefined,
    misia: { position: walking.misia?.position, walking: false },
  });
  await select(page, 'naval');
  await tap(page, { x: 1270, y: 760 });
  await waitFor(page, (s) => s.moving === undefined && (s.naval?.position.x ?? 0) > 1000);
  expect((await state(page)).misia?.position).toEqual(walking.misia?.position);
});

test('a cat in front of an armed flower takes the tap, and dusk lets the other cat walk', async ({
  page,
}) => {
  await page.setViewportSize(PORTRAIT);
  await enterGarden(page);
  await tap(page, { x: 1307, y: 660 });
  await waitFor(page, (s) => (s.misia?.position.x ?? 0) > 1290 && s.moving === undefined);
  await select(page, 'naval');
  await tap(page, CAN);
  const torso = await catPartCenter(page, 'misia', 'torso');
  expect(torso?.x).toBeGreaterThan(1226);
  expect(torso?.x).toBeLessThan(1379);
  expect(torso?.y).toBeLessThan(617);
  await tap(page, torso);
  expect(await state(page)).toMatchObject({ active: 'misia', bloomed: false, watering: 'armed' });
  await tap(page, FLOWER);
  await waitFor(page, (s) => s.bloomed === true && s.watering === 'idle');
  await step(page, 600);
  const before = await state(page);
  await tap(page, before.butterfly);
  expect((await state(page)).moving).toBe('misia');
  await select(page, 'naval');
  await tap(page, { x: 970, y: 856 });
  await tap(page, SUN_MOON);
  expect(await state(page)).toMatchObject({ night: true, moving: 'naval' });
  await waitFor(page, (s) => (s.naval?.position.x ?? 0) > 950 && s.moving === undefined);
  expect(await state(page)).toMatchObject({ visit: 0, misia: before.misia });

  await tap(page, SUN_MOON);
  await tap(page, BENCH_LEFT);
  await waitFor(page, (s) => s.naval?.perch === 'shelf' && !s.naval.jumping);
  await tap(page, (await state(page)).butterfly);
  expect((await state(page)).naval?.jumping).toBe(true);
  await tap(page, SUN_MOON);
  await tap(page, SUN_MOON);
  await waitFor(page, (s) => s.naval?.perch === 'floor' && s.moving === undefined);
  expect(await state(page)).toMatchObject({ night: false, visit: 0 });
});

async function chimesHeardByGame(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const events: unknown = Reflect.get(window, 'e2eSoundEvents');
    return Array.isArray(events)
      ? events.flatMap((event: unknown) =>
          Reflect.get(Object(event), 'type') === 'garden-chime'
            ? [String(Reflect.get(Object(event), 'note'))]
            : [],
        )
      : [];
  });
}

for (const viewport of [PORTRAIT, LANDSCAPE]) {
  test(`tend flowers and play with both cats at ${viewport.width}×${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    if (viewport === PORTRAIT) {
      await page.emulateMedia({ reducedMotion: 'reduce' });
    }
    await enterGarden(page);

    const bird = (await state(page)).bird;
    await tap(page, { x: 724, y: 242 });
    await step(page, 600);
    expect((await state(page)).bird).not.toEqual(bird);
    await tap(page, { x: 848, y: 242 });
    await tap(page, { x: 972, y: 242 });
    expect(await chimesHeardByGame(page)).toEqual(['low', 'mid', 'high']);

    await tap(page, FLOWER);
    expect(await state(page)).toMatchObject({ bloomed: false, watering: 'idle' });
    await tap(page, CAN);
    expect((await state(page)).watering).toBe('armed');
    await tap(page, FLOWER);
    await waitFor(page, (s) => s.bloomed === true && s.watering === 'idle');
    await step(page, 600);
    const flowerVisit = (await state(page)).butterfly;
    expect(flowerVisit).toEqual({ x: 1273, y: 422 });

    await tap(page, flowerVisit);
    await waitFor(page, (s) => s.visit === 1 && s.moving === undefined);
    await step(page, 1300);
    const first = await state(page);
    expect(first.butterfly).toEqual({ x: 824, y: 700 });
    expect(first.misia?.position.y).toBe(689);

    await select(page, 'naval');
    await tap(page, first.butterfly);
    await waitFor(page, (s) => s.visit === 2 && s.moving === undefined);
    await step(page, 1300);
    const second = await state(page);
    expect(second.butterfly).toEqual({ x: 1080, y: 751 });
    expect(second.naval?.position.y).toBe(721);
    expect(second.misia).toEqual(first.misia);

    await tap(page, BENCH_LEFT);
    await waitFor(page, (s) => s.naval?.perch === 'shelf' && !s.naval.jumping);
    await select(page, 'misia');
    await tap(page, BENCH_RIGHT);
    await waitFor(page, (s) => s.misia?.perch === 'shelf' && !s.misia.jumping);
    expect(await state(page)).toMatchObject({
      naval: { position: { x: 844, y: 515 } },
      misia: { position: { x: 1082, y: 515 } },
    });

    await tap(page, GARDEN_EXIT);
    await finishDoorTravel(page, 'Kitchen');
    expect((await state(page, 'Kitchen')).active).toBe('misia');
    await tap(page, GARDEN_DOOR);
    await waitFor(page, (s) => s.ready);
    expect(await state(page)).toMatchObject({
      active: 'misia',
      bloomed: true,
      butterfly: second.butterfly,
      naval: { perch: 'floor' },
      misia: { perch: 'floor' },
    });
    await tap(page, GARDEN_EXIT);
    await finishDoorTravel(page, 'Kitchen');
    expect((await state(page)).ready).toBe(false);
  });

  test(`lantern play keeps its evening and flowers at ${viewport.width}×${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    if (viewport === PORTRAIT) {
      await page.emulateMedia({ reducedMotion: 'reduce' });
    }
    await enterGarden(page);
    const bird = (await state(page)).bird;
    await tap(page, CAN);
    await tap(page, FLOWER);
    expect((await state(page)).watering).toBe('pouring');
    await tap(page, SUN_MOON);
    await waitFor(page, (s) => s.bloomed === true && s.watering === 'idle');
    const evening = await state(page);
    expect(evening).toMatchObject({
      night: true,
      bloomed: true,
      butterfly: undefined,
      bird: undefined,
    });
    expect(evening.fireflies).toHaveLength(3);
    expect(evening.fireflies.every((fly) => fly.stage === 'free' && fly.visible)).toBe(true);

    await tap(page, evening.fireflies[0]?.point);
    expect((await state(page)).fireflies[0]?.stage).toBe('visiting');
    await tap(page, LANTERN);
    await waitFor(page, (s) => s.fireflies[0]?.stage === 'free');
    expect((await state(page)).glow).toBeCloseTo(evening.glow ?? 0, 1);

    const flies = (await state(page)).fireflies;
    await tap(page, flies[0]?.point);
    await tap(page, flies[1]?.point);
    await tap(page, flies[2]?.point);
    await waitFor(page, (s) => s.fireflies.every((fly) => fly.stage === 'perched'));
    await step(page, 300);
    const full = await state(page);
    expect(full.glow).toBeGreaterThan(evening.glow ?? 0);
    expect(
      full.fireflies.every(
        ({ point }) => Math.hypot(point.x - LANTERN.x, point.y - LANTERN.y) < 20,
      ),
    ).toBe(true);

    await tap(page, GARDEN_EXIT);
    await finishDoorTravel(page, 'Kitchen');
    await tap(page, GARDEN_DOOR);
    await waitFor(page, (s) => s.ready);
    expect(await state(page)).toMatchObject({
      night: true,
      bloomed: true,
      fireflies: full.fireflies,
    });
    await tap(page, LANTERN);
    await waitFor(page, (s) => s.fireflies.every((fly) => fly.stage === 'free'));
    await tap(page, SUN_MOON);
    await tap(page, LANTERN);
    await tap(page, SUN_MOON);
    await step(page, 800);
    const daylight = await state(page);
    expect(daylight).toMatchObject({
      night: false,
      bloomed: true,
      butterfly: { x: 1273, y: 422 },
      bird: bird ?? {},
    });
    expect(daylight.fireflies.every((fly) => !fly.visible)).toBe(true);
    expect(daylight.glow).toBe(0);
  });
}

test('a precached preview opens the garden evening offline on its first visit', async ({
  page,
  context,
}) => {
  await page.setViewportSize(PORTRAIT);
  await enterKitchen(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state ?? 'none'))
    .toBe('activated');
  const drawings: string[] = [];
  page.on('response', (response) => {
    if (response.fromServiceWorker() && /\/garden-night-(bg|top|bottom)-/.test(response.url())) {
      drawings.push(response.url());
    }
  });
  await context.setOffline(true);
  await tap(page, GARDEN_DOOR);
  await waitFor(page, (s) => s.ready && !s.gardenArtLoading);
  await tap(page, SUN_MOON);
  const evening = await state(page);
  expect(evening.night).toBe(true);
  expect(evening.fireflies).toHaveLength(3);
  await tap(page, evening.fireflies[0]?.point);
  await waitFor(page, (s) => s.fireflies[0]?.stage === 'perched');
  expect(drawings).toHaveLength(3);
});

test('a newer floor tap replaces a garden exit queued during takeoff', async ({ page }) => {
  await page.setViewportSize(PORTRAIT);
  await enterGarden(page);
  await select(page, 'naval');
  await tap(page, BENCH_LEFT);
  await waitFor(page, (s) => s.naval?.jumping === true);
  await tap(page, GARDEN_EXIT);
  const floor = { x: 1190, y: 850 };
  await tap(page, floor);
  await waitFor(
    page,
    (s) =>
      s.ready &&
      !s.moving &&
      s.naval?.perch === 'floor' &&
      Math.abs(s.naval.position.x - floor.x) < 5,
  );
  expect((await state(page, 'Kitchen')).ready).toBe(false);
});

test('the orchard gate waits for a bench jump and returns to the same evening garden', async ({
  page,
}) => {
  await page.setViewportSize(PORTRAIT);
  await enterGarden(page);
  await tap(page, CAN);
  await tap(page, FLOWER);
  await waitFor(page, (s) => s.bloomed === true && s.watering === 'idle');
  await tap(page, ORCHARD_GATE);
  const orchardArrived = () => state(page, 'Orchard').then((s) => s.ready);
  expect(await stepKitchenUntil(page, orchardArrived, 25_000, 240)).toBe(true);
  expect((await state(page, 'Orchard')).active).toBe('misia');
  await tap(page, ORCHARD_EXIT);
  await waitFor(page, (s) => s.ready);
  const rightSide = {
    naval: { position: { x: 1262, y: 780 }, jumping: false },
    misia: { position: { x: 1425, y: 672 }, jumping: false },
  };
  expect(await state(page)).toMatchObject({ ...rightSide, night: false, bloomed: true });

  await tap(page, SUN_MOON);
  await tap(page, (await state(page)).fireflies[0]?.point);
  await waitFor(page, (s) => s.fireflies[0]?.stage === 'perched');
  await select(page, 'naval');
  await tap(page, BENCH_LEFT);
  await waitFor(page, (s) => s.naval?.jumping === true);
  await tap(page, ORCHARD_GATE);
  expect((await state(page)).naval?.jumping).toBe(true);
  expect((await state(page, 'Orchard')).ready).toBe(false);
  expect(await stepKitchenUntil(page, orchardArrived, 25_000, 240)).toBe(true);
  expect((await state(page, 'Orchard')).active).toBe('naval');
  await tap(page, ORCHARD_EXIT);
  await waitFor(page, (s) => s.ready);
  const after = await state(page);
  expect(after).toMatchObject({ ...rightSide, active: 'naval', night: true, bloomed: true });
  expect(after.fireflies[0]?.stage).toBe('perched');
});

for (const [destination, door] of [
  ['Kitchen', GARDEN_EXIT],
  ['Orchard', ORCHARD_GATE],
] as const) {
  test(`a paw hold cannot restart the ${destination.toLowerCase()} crossing`, async ({ page }) => {
    await page.setViewportSize({ width: SAFE_WIDTH, height: SAFE_HEIGHT });
    await enterGarden(page);
    await tap(page, CAN);
    await tap(page, FLOWER);
    await waitFor(page, (s) => s.bloomed === true && s.watering === 'idle');
    await tap(page, ORCHARD_GATE);
    const arrived = (room: typeof destination | 'Orchard') =>
      state(page, room).then((s) => s.ready);
    expect(await stepKitchenUntil(page, () => arrived('Orchard'), 25_000, 240)).toBe(true);
    await tap(page, ORCHARD_EXIT);
    await waitFor(page, (s) => s.ready);
    await tap(page, GARDEN_EXIT);
    await finishDoorTravel(page, 'Kitchen');
    await tap(page, GARDEN_DOOR);
    await waitFor(page, (s) => s.ready);

    await select(page, 'misia');
    await tap(page, { x: 1372, y: 689 });
    await waitFor(page, (s) => s.misia?.position.x === 1372 && s.moving === undefined);
    await select(page, 'naval');
    await tap(page, (await state(page)).butterfly);
    const pawIsHeld = () => state(page).then((s) => s.naval?.pawing === true);
    expect(await stepKitchenUntil(page, pawIsHeld, 25_000, 16)).toBe(true);
    expect(await state(page)).toMatchObject({
      naval: { position: { x: 1161, y: 689 }, pawing: true },
      misia: { position: { x: 1372, y: 689 } },
    });
    await page.evaluate(() => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Count starts of the real transition while touches run normally.
      const game = Reflect.get(window, 'capturedGame') as GameProbe | undefined;
      const garden = game?.scene.getScene('Garden');
      if (!garden?.leave) {
        throw new Error('garden departure handler is missing');
      }
      const leave = garden.leave.bind(garden);
      const departures: string[] = [];
      Reflect.set(window, 'gardenDepartures', departures);
      garden.leave = (next) => {
        departures.push(next);
        leave(next);
      };
    });

    await tap(page, door);
    expect(await stepKitchenUntil(page, () => arrived(destination), 25_000, 240)).toBe(true);
    expect(await page.evaluate((): unknown => Reflect.get(window, 'gardenDepartures'))).toEqual([
      destination,
    ]);
    expect((await state(page, destination)).active).toBe('naval');
  });
}
