import { expect, test, type Page } from '@playwright/test';
import type Phaser from 'phaser';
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
type CatName = 'naval' | 'misia';
type SceneName = 'Kitchen' | 'Garden' | 'Orchard';
type CatProbe = {
  getPosition(): Point;
  getPerch(): string;
  isJumping(): boolean;
};
type SceneProbe = Phaser.Scene & {
  readonly active?: CatName;
  readonly cats?: Readonly<Record<CatName, CatProbe>>;
  readonly crossing?: boolean;
  readonly moving?: CatName;
  readonly waitingForOrchard?: boolean;
  readonly artRequest?: unknown;
  readonly gardenArtRequest?: unknown;
  readonly gardenDoorReady?: boolean;
};

const GATE = { x: 1570, y: 430 };
const RETURN = { x: 510, y: 416 };
const LOG = { x: 920, y: 650 };
const GRASS = { x: 1250, y: 813 };
const MOON = { x: 1160, y: 158 };
const BOAT = { x: 828, y: 445 };
const FROG = { x: 1095, y: 448 };
const PEAR = { x: 1428, y: 284 };
const BASKET = { x: 1430, y: 606 };

test.use({
  hasTouch: true,
  isMobile: true,
  deviceScaleFactor: 3,
  viewport: { width: 390, height: 844 },
});

async function state(page: Page, name: SceneName = 'Orchard') {
  return page.evaluate((sceneName) => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Read the real scenes with the E2E capture hook.
    const { scene: manager } = Reflect.get(window, 'capturedGame') as Phaser.Game;
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The scene methods are the game's normal runtime methods.
    const scene = manager.getScene(sceneName) as SceneProbe;
    const readCat = (catName: CatName) => {
      const cat = scene.cats?.[catName];
      return (
        cat && {
          point: cat.getPosition(),
          perch: cat.getPerch(),
          jumping: cat.isJumping(),
        }
      );
    };
    const image = (prop: string) => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- OrchardProps names only images this way.
      const child = scene.children.getByName(`orchard-${prop}`) as
        Phaser.GameObjects.Image | undefined;
      return (
        child && {
          x: child.x,
          y: child.y,
          rotation: child.rotation,
          depth: child.depth,
          visible: child.visible,
        }
      );
    };
    const backdropVisible = (mood: string) => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- OutdoorBackdrop gives these containers their names.
      const backdrop = scene.children.getByName(`orchard-${mood}-backdrop`) as
        Phaser.GameObjects.Container | undefined;
      return backdrop?.visible;
    };
    return {
      active: scene.active,
      ready: scene.sys.isActive() && !scene.crossing,
      visible: scene.sys.isVisible(),
      moving: scene.moving,
      waiting: scene.waitingForOrchard,
      optionalArtLoading: scene.artRequest !== undefined || scene.gardenArtRequest !== undefined,
      gardenDoorReady: scene.gardenDoorReady,
      naval: readCat('naval'),
      misia: readCat('misia'),
      boat: image('boat'),
      frog: image('frog'),
      pear: image('pear'),
      pearTexture: scene.textures.exists('orchard:pear'),
      basket: image('basket'),
      basketFront: image('basketFront'),
      ripple: image('ripple'),
      dayBackdrop: backdropVisible('day'),
      nightBackdrop: backdropVisible('night'),
      exit: image('exit'),
      nightExit: image('nightExit'),
      camera: {
        width: scene.cameras?.main?.displayWidth,
        height: scene.cameras?.main?.displayHeight,
      },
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

async function waitFor(
  page: Page,
  match: (value: Awaited<ReturnType<typeof state>>) => boolean,
  name: SceneName = 'Orchard',
): Promise<void> {
  const found = await stepKitchenUntil(
    page,
    async () => match(await state(page, name)),
    25_000,
    120,
  );
  expect(found, JSON.stringify(await state(page, name))).toBe(true);
}

async function enterGarden(page: Page): Promise<void> {
  await captureGame(page);
  await page.clock.install();
  await page.goto(`${KITCHEN_PATH}?${TEST_HOOK_PARAM}`);
  await waitForLivingRoom(page);
  await pauseClock(page);
  await tap(page, { x: 732, y: 420 });
  await finishDoorTravel(page, 'Kitchen');
  await waitFor(page, (s) => s.gardenDoorReady === true, 'Kitchen');
  const misia = (await state(page, 'Kitchen')).misia?.point;
  await tap(page, misia && { x: misia.x, y: misia.y - 80 });
  await tap(page, { x: 1536, y: 408 });
  await waitFor(page, (s) => s.ready && !s.optionalArtLoading, 'Garden');
}

test('a newer floor tap replaces an orchard exit queued during takeoff', async ({ page }) => {
  await enterGarden(page);
  await tap(page, GATE);
  await waitFor(page, (s) => s.ready && !s.optionalArtLoading);
  await tap(page, GRASS);
  await waitFor(page, (s) => !s.moving && (s.misia?.point.x ?? 0) > 1200);
  await tap(page, LOG);
  await waitFor(page, (s) => s.misia?.jumping === true);
  await tap(page, RETURN);
  const floor = { x: 1080, y: 855 };
  await tap(page, floor);
  await waitFor(
    page,
    (s) =>
      s.ready && !s.moving && s.misia?.perch === 'floor' && Math.abs(s.misia.point.x - floor.x) < 5,
  );
  expect((await state(page, 'Garden')).ready).toBe(false);
});

test('touches sail the boat, splash the frog, catch a pear and take both cats back', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await enterGarden(page);
  await tap(page, GATE);
  await waitFor(page, (s) => s.ready && !s.optionalArtLoading);
  expect((await state(page)).active).toBe('misia');
  expect((await state(page, 'Garden')).visible).toBe(false);
  expect((await state(page)).camera.height).toBeGreaterThan(2000);
  expect((await state(page)).dayBackdrop).toBe(true);

  await tap(page, BOAT);
  await step(page, 500);
  const sailing = await state(page);
  expect(sailing.boat?.x).toBeGreaterThan(BOAT.x);
  expect(sailing.boat?.x).toBeLessThan(924);
  await waitFor(page, (s) => s.boat?.x === 924);

  await tap(page, FROG);
  await step(page, 490);
  const splash = await state(page);
  expect(splash.frog?.x).toBeLessThan(FROG.x);
  expect(splash.ripple).toBeTruthy();
  await waitFor(page, (s) => Math.abs(s.boat?.rotation ?? 0) > 0.02);
  await waitFor(page, (s) => s.frog?.x === FROG.x);
  await tap(page, { x: 924, y: 439 });
  await waitFor(page, (s) => s.boat?.x === 740);

  await tap(page, PEAR);
  await step(page, 270);
  const falling = await state(page);
  expect(falling.pear?.y).toBeGreaterThan(PEAR.y);
  expect(falling.pear?.y).toBeLessThan(595);
  await step(page, 680);
  const fruit = await state(page);
  expect(fruit.pear?.y).toBe(595);
  expect(fruit.pear?.depth).toBeGreaterThan(fruit.basket?.depth ?? 3);
  expect(fruit.pear?.depth).toBeLessThan(fruit.basketFront?.depth ?? 0);
  await tap(page, BASKET);
  expect((await state(page)).pear?.y).toBeLessThan(PEAR.y);
  await tap(page, PEAR);
  await step(page, 950);
  expect((await state(page)).pear?.y).toBe(595);

  await tap(page, GRASS);
  await waitFor(page, (s) => !s.moving && (s.misia?.point.x ?? 0) > 1200);
  await tap(page, LOG);
  await waitFor(page, (s) => s.misia?.perch === 'shelf' && !s.misia.jumping && !s.moving);
  await tap(page, LOG);
  await waitFor(page, (s) => s.misia?.perch === 'floor' && !s.misia.jumping && !s.moving);
  await tap(page, GRASS);
  await waitFor(page, (s) => !s.moving && (s.misia?.point.x ?? 0) > 1200);
  await tap(page, LOG);
  await waitFor(page, (s) => s.misia?.perch === 'shelf' && !s.misia.jumping && !s.moving);
  await page.setViewportSize({ width: 844, height: 390 });
  await waitFor(page, (s) => s.camera.height !== undefined && s.camera.height < 900);
  await tap(page, RETURN);
  await waitFor(page, (s) => s.ready, 'Garden');
  expect((await state(page, 'Garden')).active).toBe('misia');
  expect((await state(page)).visible).toBe(false);

  await tap(page, MOON);
  await step(page, 600);
  await tap(page, GATE);
  await waitFor(page, (s) => s.ready && s.nightBackdrop === true);
  const moonlight = await state(page);
  expect(moonlight.dayBackdrop).toBe(false);
  expect(moonlight.nightExit?.visible).toBe(true);
  expect(moonlight.exit?.visible).toBe(false);
  expect(moonlight.pear?.y).toBe(595);
  await tap(page, RETURN);
  await waitFor(page, (s) => s.ready, 'Garden');
  expect(errors).toEqual([]);
});

test.describe('orchard artwork on demand', () => {
  test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

  test('a cold evening visit can sail the boat while the night backdrop is still loading', async ({
    page,
  }) => {
    let artworkRequested = false;
    let resume: (() => void) | undefined;
    const release = new Promise<void>((resolve) => {
      resume = resolve;
    });
    await page.route(/\/assets\/orchard-night-bg-[^/]+\.svg$/, async (route) => {
      artworkRequested = true;
      await release;
      await route.continue();
    });

    await enterGarden(page);
    await page.route(/\/assets\/basket-[\w-]{8}\.svg$/, async (route) => {
      await release;
      await route.continue();
    });
    await tap(page, MOON);
    await step(page, 600);
    await tap(page, GATE);
    expect(
      await stepKitchenUntil(
        page,
        async () => artworkRequested && (await state(page)).ready,
        8_000,
        120,
      ),
    ).toBe(true);
    expect((await state(page)).dayBackdrop).toBe(true);
    await waitFor(page, (s) => s.boat?.x === BOAT.x && s.pearTexture);
    expect((await state(page)).pear).toBeFalsy();
    await tap(page, BOAT);
    await waitFor(page, (s) => s.boat?.x === 924);
    resume?.();
    await waitFor(page, (s) => s.nightBackdrop === true && s.pear?.visible === true);
    expect((await state(page)).boat?.x).toBe(924);
    await tap(page, PEAR);
    await waitFor(page, (s) => s.pear?.y === 595);
  });

  test('stays in the garden on a backdrop served as HTML and restores optional art on a later orchard visit', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    let invalidResponses = 0;
    const html = {
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><title>Fallback</title>',
    };
    await page.route(
      /\/assets\/orchard-bg-[^/]+\.svg$/,
      async (route) => {
        invalidResponses++;
        await route.fulfill(html);
      },
      { times: 2 },
    );
    await Promise.all(
      [/orchard-top-/, /orchard-bottom-/, /orchard-night-bg-/, /frog-/].map((asset) =>
        page.route(asset, (route) => route.fulfill(html), { times: 2 }),
      ),
    );
    await enterGarden(page);
    await page.route(/\/assets\/basket-[\w-]{8}\.svg$/, (route) => route.fulfill(html), {
      times: 2,
    });
    await tap(page, GATE);
    await waitFor(page, (s) => invalidResponses === 2 && s.ready && !s.waiting, 'Garden');
    expect((await state(page)).ready).toBe(false);
    await tap(page, MOON);
    await step(page, 600);
    await tap(page, GATE);
    await waitFor(page, (s) => s.ready && !s.optionalArtLoading);
    const fallback = await state(page);
    expect(fallback.frog).toBeFalsy();
    expect(fallback.pearTexture).toBe(true);
    expect(fallback.pear).toBeFalsy();
    expect(fallback.dayBackdrop).toBe(true);
    expect(fallback.nightBackdrop).toBeUndefined();
    expect(fallback.exit?.visible).toBe(true);
    expect(fallback.boat?.x).toBe(BOAT.x);
    await tap(page, BOAT);
    await waitFor(page, (s) => s.boat?.x === 924 && s.boat.rotation === 0);
    await tap(page, RETURN);
    await waitFor(page, (s) => s.ready, 'Garden');
    await tap(page, GATE);
    await waitFor(
      page,
      (s) =>
        s.ready && s.nightBackdrop === true && s.frog !== undefined && s.pear?.visible === true,
    );
    const recovered = await state(page);
    expect(recovered.dayBackdrop).toBe(false);
    expect(recovered.nightExit?.visible).toBe(true);
    expect(recovered.boat?.x).toBe(924);
    await tap(page, FROG);
    await waitFor(page, (s) => (s.frog?.x ?? 0) < FROG.x - 20);
    expect(errors).toEqual([]);
  });
});
