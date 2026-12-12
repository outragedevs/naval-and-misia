import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  expect,
  test,
  type BrowserContext,
  type Page,
  type Route,
  type TestInfo,
} from '@playwright/test';
import { exportedCueFiles } from './audio';
import { captureGame, pauseClock, pickSleepingCat, runUntilWakeUpOver, wakeProgress } from './game';
import { E2E_OUT_DIR, SUB_PATH } from '../playwright.config';
import {
  BUILD_QUESTION,
  cacheName,
  CLIENT_REGISTRY,
  clientRecordUrl,
  INSTALL_REGISTRY,
  installRecordUrl,
} from '../src/pwa/precache';
import { longestWait } from '../src/game/wake';
import { SKIP_WAITING } from '../src/pwa/handover';
import { isOwnWorker, VERSION_FILE, versionedWorkerFile } from '../src/pwa/release';
import { TEST_HOOK_PARAM } from '../src/test-hook';
import { startHost, type TestHost } from './host';
import { colorDistance, rgb, samplePixels } from './pixels';

/**
 * Installability and offline start of the production build (docs/pwa.md).
 * Renderer independent, so it runs in the WebGL project only.
 */
const skipUnlessWebgl = (metadata: Record<string, unknown>): void => {
  test.skip(metadata['renderer'] !== 'webgl', 'WebGL project only');
};

/**
 * On a 16:10 tablet the visible world is exactly the 1280×800 safe area, whose
 * top-left corner is at (360, 100) in room art coordinates (see smoke.spec.ts).
 * The probes are the wall, Naval asleep and Naval's torso from smoke.spec.ts:
 * the room opens with both cats asleep on the rug (scene 0).
 */
const VIEWPORT = { width: 1280, height: 800 };
const toView = (x: number, y: number) => ({ x: (x - 360) / 1280, y: (y - 100) / 800 });
const WALL = { at: toView(420, 430), color: rgb(0xf1dfbd) };
const NAVAL = { at: toView(710, 700), color: rgb(0x998678) };
const NAVAL_ASLEEP = { at: toView(680, 720), color: NAVAL.color };
const NEAR = 28;

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose: string;
}

interface Manifest {
  id?: string;
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: string;
  display_override: string[];
  icons: ManifestIcon[];
}

function isManifest(value: unknown): value is Manifest {
  return (
    typeof value === 'object' &&
    value !== null &&
    'icons' in value &&
    Array.isArray(value.icons) &&
    'start_url' in value &&
    typeof value.start_url === 'string'
  );
}

/**
 * Bound for waits that are not speed assertions: a first render, a worker
 * install. Under machine load they can take far longer than the default 5 s.
 */
const SETTLE = { timeout: 30_000 };

/**
 * Bound for a whole build's install in the background (every file fetched,
 * hashed and stored), which a loaded software-GL runner slows down most;
 * within the test's own 90 s.
 */
const INSTALL_BUDGET = { timeout: 60_000 };

/** Waits until the room with Naval is drawn. */
async function expectGameShown(page: Page): Promise<void> {
  const canvas = page.locator('#game canvas');
  await expect(canvas).toHaveCount(1, SETTLE);
  await expect
    .poll(async () => {
      const [wall, naval] = await samplePixels(page, canvas, [WALL.at, NAVAL_ASLEEP.at]);
      return wall && naval
        ? Math.max(colorDistance(wall, WALL.color), colorDistance(naval, NAVAL_ASLEEP.color))
        : 255;
    }, SETTLE)
    .toBeLessThan(NEAR);
}

/** Collects page errors, failed requests and requests to other hosts. */
function watchProblems(page: Page, origin: string): string[] {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      problems.push(`console error: ${message.text()}`);
    }
  });
  page.on('requestfailed', (request) => problems.push(`failed: ${request.url()}`));
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith('http') && url.origin !== origin) {
      problems.push(`other host: ${request.url()}`);
    }
  });
  return problems;
}

test('links a manifest that makes the game installable', async ({ page, baseURL }, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  await page.setViewportSize(VIEWPORT);
  await page.goto('./');

  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBeTruthy();
  const manifestUrl = new URL(href ?? '', page.url()).href;
  const response = await page.request.get(manifestUrl);
  expect(response.status()).toBe(200);
  const manifest: unknown = await response.json();
  if (!isManifest(manifest)) {
    throw new Error(`not a web app manifest: ${await response.text()}`);
  }

  expect(manifest.name).toBe('Naval i Misia: Łapka w łapkę');
  expect(manifest.short_name).toBe('Naval i Misia');
  expect(manifest.display).toBe('fullscreen');
  expect(manifest.display_override).toEqual(['fullscreen', 'standalone']);
  // start_url and scope resolve to the page the game is served from; there is
  // no id, so the app id is the start URL (checked on Chromium's side below).
  for (const url of [manifest.start_url, manifest.scope]) {
    expect(new URL(url, manifestUrl).href).toBe(new URL('./', baseURL).href);
  }
  expect(manifest.id).toBeUndefined();

  // Every icon loads and has the size it claims.
  const purposes = manifest.icons.map((icon) => `${icon.sizes} ${icon.purpose}`);
  expect(purposes).toEqual(['192x192 any', '512x512 any', '512x512 maskable']);
  const sources = manifest.icons.map((icon) => new URL(icon.src, manifestUrl).href);
  const sizes = await page.evaluate(
    (urls) =>
      Promise.all(
        urls.map(async (url) => {
          const image = new Image();
          image.src = url;
          await image.decode();
          return `${image.naturalWidth}x${image.naturalHeight}`;
        }),
      ),
    sources,
  );
  expect(sizes).toEqual(manifest.icons.map((icon) => icon.sizes));

  // Chromium's own verdict: the manifest parses and nothing blocks installing.
  const cdp = await page.context().newCDPSession(page);
  const parsed = await cdp.send('Page.getAppManifest');
  expect(parsed.errors).toEqual([]);
  expect(parsed.url).toBe(manifestUrl);
  const installability = await cdp.send('Page.getInstallabilityErrors');
  expect(installability.installabilityErrors).toEqual([]);
  // Chromium's parsed app id: the start URL, i.e. the deploy root.
  expect(parsed.manifest.id).toBe(new URL('./', baseURL).href);
});

test('a sub-path deploy gets its own app id', async ({ page, baseURL }, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  await page.setViewportSize(VIEWPORT);
  await page.goto(SUB_PATH);
  await expectGameShown(page);

  const deployRoot = new URL(SUB_PATH, baseURL).href;
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  const cdp = await page.context().newCDPSession(page);
  const parsed = await cdp.send('Page.getAppManifest');
  expect(parsed.errors).toEqual([]);
  expect(parsed.url).toBe(new URL(href ?? '', page.url()).href);
  expect(parsed.url.startsWith(deployRoot)).toBe(true);
  // Chromium's parsed app id: the deploy root, not the origin root.
  expect(parsed.manifest.id).toBe(deployRoot);
  expect(parsed.manifest.startUrl).toBe(deployRoot);
});

test('starts offline after the first visit', async ({ page, context, baseURL }, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  const origin = new URL(baseURL ?? '').origin;
  const problems = watchProblems(page, origin);
  await page.setViewportSize(VIEWPORT);
  await page.goto('./');
  await expectGameShown(page);

  // The worker precaches everything before it activates and then claims the page.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state ?? 'none'), SETTLE)
    .toBe('activated');

  await context.setOffline(true);
  const served: { url: string; fromWorker: boolean }[] = [];
  page.on('response', (response) => {
    served.push({ url: response.url(), fromWorker: response.fromServiceWorker() });
  });
  await page.reload();
  await expectGameShown(page);

  expect(served.length).toBeGreaterThan(0);
  expect(served.filter((entry) => !entry.fromWorker && entry.url.startsWith('http'))).toEqual([]);
  expect(problems).toEqual([]);

  // The network really was gone for the worker too: a file it has not cached
  // cannot be fetched (checked last, as the failed request is reported).
  const probe = await page.evaluate(() =>
    fetch(`./not-precached-${Date.now()}.txt`).then(
      () => 'reached the network',
      () => 'offline',
    ),
  );
  expect(probe).toBe('offline');
  await context.setOffline(false);
});

/** The cues a tap on Naval plays (CAT_VOICE.naval in src/sound/cues.ts). */
const NAVAL_VOICE = ['cat-naval-trill', 'cat-naval-meow'];

/** The exported files of the cues a tap on Naval plays; null without a sound export. */
async function navalVoiceFiles(page: Page): Promise<string[] | null> {
  return exportedCueFiles(page, NAVAL_VOICE);
}

test('plays the exported sound offline from the worker cache', async ({
  page,
  context,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  // Reads the game's state to know when the wake-up is over.
  await captureGame(page);
  // Records every buffer the page starts playing (its length in seconds), so
  // the test sees what the game itself plays, not what the test fetched.
  await page.addInitScript(() => {
    const started: number[] = [];
    Object.assign(window, { soundStarts: started });
    // oxlint-disable-next-line typescript/unbound-method -- re-applied with the node as `this`
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      started.push(this.buffer?.duration ?? 0);
      return start.apply(this, args);
    };
  });
  // The page clock runs in real time but can be stopped for the wake-up
  // (see below); installed before the page loads, it lasts across reloads.
  await page.clock.install();
  await page.setViewportSize(VIEWPORT);
  await page.goto('./');
  await expectGameShown(page);
  const files = await navalVoiceFiles(page);
  // Only a build with the private audio (`npm run sound:export`) has sound,
  // and a tap on Naval plays sound only if the export has his voice.
  test.skip(files === null, 'this build has no exported sound');
  test.skip(files?.length === 0, 'the sound export has no cue a tap on Naval plays');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state ?? 'none'), SETTLE)
    .toBe('activated');

  await context.setOffline(true);
  const audio: { url: string; fromWorker: boolean; status: number }[] = [];
  page.on('response', (response) => {
    if (new URL(response.url()).pathname.startsWith('/audio/')) {
      audio.push({
        url: response.url(),
        fromWorker: response.fromServiceWorker(),
        status: response.status(),
      });
    }
  });
  await page.reload();
  await expectGameShown(page);

  // How long Naval's voice files are, decoded from the worker's cache.
  const voiceLengths = await page.evaluate(
    (names) =>
      Promise.all(
        names.map(async (name) => {
          const bytes = await (await fetch(`./audio/${name}`)).arrayBuffer();
          return (await new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes)).duration;
        }),
      ),
    files ?? [],
  );

  // The first tap starts audio (it is held for the narrator's greeting) and
  // the next wakes Naval (pickSleepingCat); once he stands, a tap on him
  // plays his voice.
  const canvas = page.locator('#game canvas');
  const box = await canvas.boundingBox();
  if (!box) {
    throw new Error('no canvas');
  }
  // The wake-up runs on the stopped clock until the game itself says it is
  // over, however slow the machine (see runUntilWakeUpOver); then the clock
  // runs in real time again.
  await pauseClock(page);
  await pickSleepingCat(page, async () =>
    page.mouse.click(box.x + NAVAL_ASLEEP.at.x * box.width, box.y + NAVAL_ASLEEP.at.y * box.height),
  );
  await runUntilWakeUpOver(page);
  await page.clock.resume();
  await page.mouse.click(box.x + NAVAL.at.x * box.width, box.y + NAVAL.at.y * box.height);
  const playedVoice = (): Promise<boolean> =>
    page.evaluate(
      (lengths) =>
        [Reflect.get(window, 'soundStarts')]
          .flat()
          .some(
            (played) =>
              typeof played === 'number' &&
              lengths.some((length) => Math.abs(played - length) < 0.002),
          ),
      voiceLengths,
    );
  await expect.poll(playedVoice, SETTLE).toBe(true);
  await context.setOffline(false);

  // The game loaded its index and sound files offline, all from the worker.
  expect(audio.some((entry) => /\/audio\/index-[0-9a-f]{12}\.json$/.test(entry.url))).toBe(true);
  expect(
    (files ?? []).some((name) => audio.some((entry) => entry.url.endsWith(`/audio/${name}`))),
  ).toBe(true);
  expect(audio.filter((entry) => !entry.fromWorker || entry.status !== 200)).toEqual([]);
});

/** Waits until a page's controlling worker is the one registered for `scope`. */
async function expectControlledBy(page: Page, scope: string): Promise<void> {
  await expect
    .poll(async () => {
      const worker = await page.evaluate(() => {
        const controller = navigator.serviceWorker.controller;
        return controller?.state === 'activated' ? { scriptURL: controller.scriptURL } : null;
      });
      return isOwnWorker(worker, new URL(scope));
    }, SETTLE)
    .toBe(true);
}

/** How many files a build's worker lists for its precache. */
function precacheSize(build: HostBuild): number {
  return (build.worker.match(/\{"path":"/g) ?? []).length;
}

/** How many files the app cache other than those in `except` holds (0 without one). */
function installedFiles(page: Page, except: readonly (string | undefined)[]): Promise<number> {
  return page.evaluate(async (known) => {
    const name = (await caches.keys()).find(
      (each) => each.startsWith('naval-i-misia-') && !known.includes(each),
    );
    return name ? (await (await caches.open(name)).keys()).length : 0;
  }, except);
}

/** The keys in the install registry (see INSTALL_REGISTRY in src/pwa/precache.ts). */
function installRecords(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    if (!(await caches.has('naval-i-misia:installs'))) {
      return [];
    }
    const registry = await caches.open('naval-i-misia:installs');
    return (await registry.keys()).map((request) => request.url);
  });
}

/**
 * Waits until a page of `scope` is recorded, as a page of `cache` if given. A
 * first visit's page is recorded when it tells its worker what it runs.
 */
async function expectRecorded(page: Page, scope: string, cache?: string): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(
          async ({ registry, prefix }) => {
            if (!(await caches.has(registry))) {
              return [];
            }
            const records = await caches.open(registry);
            const keys = (await records.keys()).filter((key) => key.url.startsWith(prefix));
            return Promise.all(
              keys.map(async (key) => (await (await records.match(key))?.text()) ?? ''),
            );
          },
          { registry: CLIENT_REGISTRY, prefix: clientRecordUrl('', scope) },
        ),
      SETTLE,
    )
    .toContainEqual(expect.stringContaining(`"cache":"${cache ?? 'naval-i-misia-'}`));
}

/** Names of this app's caches, as the page sees Cache Storage. */
function appCaches(page: Page): Promise<string[]> {
  return page.evaluate(async () =>
    (await caches.keys()).filter((name) => name.startsWith('naval-i-misia-')).toSorted(),
  );
}

/** Goes offline, opens `path` and checks that the worker served everything. */
async function expectOfflineStart(page: Page, context: BrowserContext, path: string) {
  const served: { url: string; fromWorker: boolean }[] = [];
  const onResponse = (response: { url(): string; fromServiceWorker(): boolean }): void => {
    served.push({ url: response.url(), fromWorker: response.fromServiceWorker() });
  };
  await context.setOffline(true);
  page.on('response', onResponse);
  await page.goto(path);
  await expectGameShown(page);
  page.off('response', onResponse);
  expect(served.length).toBeGreaterThan(0);
  expect(served.filter((entry) => !entry.fromWorker && entry.url.startsWith('http'))).toEqual([]);
  await context.setOffline(false);
}

test('two deploys on one origin keep their own offline caches', async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  const rootScope = new URL('./', baseURL).href;
  const subScope = new URL(SUB_PATH, baseURL).href;
  await page.setViewportSize(VIEWPORT);

  await page.goto('./');
  await expectGameShown(page);
  await expectControlledBy(page, rootScope);
  const rootCaches = await appCaches(page);
  expect(rootCaches).toHaveLength(1);

  // The sub-path worker installs and activates; its cleanup must leave the
  // root deploy's cache alone. The page starts out controlled by the root
  // worker (its scope covers /other/); its own worker taking over is a first
  // install, so the page does not reload.
  const loads = countLoads(page);
  await page.goto(SUB_PATH);
  await expectGameShown(page);
  await expectControlledBy(page, subScope);
  expect(loads()).toBe(1);
  const allCaches = await appCaches(page);
  expect(allCaches).toHaveLength(2);
  expect(allCaches).toEqual(expect.arrayContaining(rootCaches));
  expect(allCaches.map((name) => name.slice(name.indexOf(' ') + 1)).toSorted()).toEqual(
    [rootScope, subScope].toSorted(),
  );

  // Both still start offline.
  await expectOfflineStart(page, context, './');
  await expectOfflineStart(page, context, SUB_PATH);
});

test('a file answered with the wrong contents fails the install', async ({
  page,
  context,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  // Like a host with an SPA fallback while a bundle is missing: the worker's
  // fetch of the game script gets the index page with status 200.
  let replaced = 0;
  await context.route(/\/assets\/index-[^/]+\.js$/, async (route) => {
    if (route.request().serviceWorker() === null) {
      await route.continue();
      return;
    }
    replaced += 1;
    await route.fulfill({
      status: 200,
      contentType: 'text/javascript',
      body: '<!doctype html><title>fallback</title>',
    });
  });
  await page.setViewportSize(VIEWPORT);
  await page.goto('./');
  await expectGameShown(page);

  // The install fails: the installing worker becomes redundant (and a first
  // install that fails removes the registration) and nothing takes control.
  // The page registers on load; registering again here joins or repeats that
  // job, so the outcome can be awaited without racing it.
  const outcome = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.register('./sw.js', {
      scope: './',
      updateViaCache: 'none',
    });
    const worker = registration.installing ?? registration.waiting ?? registration.active;
    if (!worker) {
      return 'no worker';
    }
    if (worker.state === 'redundant' || worker.state === 'activated') {
      return worker.state;
    }
    return new Promise<string>((resolve) => {
      worker.addEventListener('statechange', () => {
        if (worker.state === 'redundant' || worker.state === 'activated') {
          resolve(worker.state);
        }
      });
    });
  });
  expect(outcome).toBe('redundant');
  expect(replaced).toBeGreaterThan(0);
  expect(await page.evaluate(() => navigator.serviceWorker.getRegistration())).toBeUndefined();
  // Files are checked before they are stored, so the fallback page never
  // lands in the cache, and the failed install deletes the cache it created
  // once its other writes have settled.
  expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
  expect(await appCaches(page)).toEqual([]);
  expect(await installRecords(page)).toEqual([]);
  const cachedScripts = await page.evaluate(async () => {
    const names = await caches.keys();
    const requests = await Promise.all(names.map(async (name) => (await caches.open(name)).keys()));
    return requests
      .flat()
      .map((request) => request.url)
      .filter((url) => /\/assets\/index-[^/]+\.js$/.test(url));
  });
  expect(cachedScripts).toEqual([]);
});

test('only the entry URLs get the cached page; other navigations reach the network', async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  const rootScope = new URL('./', baseURL).href;
  const subScope = new URL(SUB_PATH, baseURL).href;
  await page.setViewportSize(VIEWPORT);
  await page.goto('./');
  await expectGameShown(page);
  await expectControlledBy(page, rootScope);

  // Offline, the root worker (whose scope covers the whole origin) must not
  // answer another deploy's path or a missing page with the game.
  await context.setOffline(true);
  const paths = [SUB_PATH, `${SUB_PATH}index.html`, '/missing-page.html', '/assets/'];
  const outcomes = await Promise.all(
    paths.map(async (path) => {
      const tab = await context.newPage();
      const outcome = await tab.goto(path).then(
        (response) => `answered ${response?.status()} from worker ${response?.fromServiceWorker()}`,
        () => 'failed',
      );
      await tab.close();
      return [path, outcome];
    }),
  );
  expect(outcomes).toEqual(paths.map((path) => [path, 'failed']));
  await context.setOffline(false);

  // A server error on a non-entry path reaches the browser unchanged.
  await context.route(
    (url) => url.pathname === '/broken/',
    (route) => route.fulfill({ status: 503, contentType: 'text/plain', body: 'down' }),
  );
  const broken = await page.goto('/broken/');
  expect(broken?.status()).toBe(503);
  expect(broken?.fromServiceWorker()).toBe(false);

  // Like a static host that redirects a folder to its trailing-slash URL: the
  // browser follows the redirect to the sub-path deploy.
  const withoutSlash = SUB_PATH.replace(/\/$/, '');
  let redirected = 0;
  await context.route(
    (url) => url.pathname === withoutSlash,
    async (route) => {
      redirected += 1;
      await route.fulfill({ status: 301, headers: { Location: SUB_PATH } });
    },
  );
  await page.goto('./');
  await expectGameShown(page);
  await page.goto(withoutSlash);
  expect(redirected).toBeGreaterThan(0);
  expect(page.url()).toBe(subScope);
  await expectGameShown(page);
  await expectControlledBy(page, subScope);
});

test('a new page on the host without its bundles still starts the cached game', async ({
  page,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  await withHost(async (host) => {
    await page.setViewportSize(VIEWPORT);
    await page.goto(host.url);
    await expectGameShown(page);
    await expectControlledBy(page, host.url);

    // Partial rollout: index.html and sw.js of the next build are uploaded,
    // its game script is not yet (404).
    const next = await nextBuild(host, { missingScript: true });
    serveBuild(host, next);
    const before = host.requests.length;
    const controller = await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL);
    const loads = countLoads(page);
    await page.reload();
    await expectGameShown(page);
    await expect(page.locator(NEXT_BUILD_MARKER)).toHaveCount(0);

    // The next worker cannot verify the complete build, so it never installs:
    // the old build stays in charge and nothing reloads.
    expect(await checkForUpdate(page)).toBe('redundant');
    expect(loads()).toBe(1);
    expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(
      controller,
    );
    expect(await appCaches(page)).toHaveLength(1);
    await page.close();
    const reopened = await page.context().newPage();
    await reopened.setViewportSize(VIEWPORT);
    const reopenedLoads = countLoads(reopened);
    await reopened.goto(host.url);
    await expectGameShown(reopened);
    await expect(reopened.locator(NEXT_BUILD_MARKER)).toHaveCount(0);
    expect(await checkForUpdate(reopened)).toBe('redundant');
    expect(reopenedLoads()).toBe(1);

    // The page came from the cache, not the host, and no page asked for the
    // missing script; only the worker's install did.
    const since = host.requests.slice(before);
    expect(since.filter((request) => request.dest === 'document')).toEqual([]);
    expect(since.filter((request) => request.path === `/${next.missing}`)).not.toEqual([]);
    expect(
      since.filter((request) => request.path === `/${next.missing}` && request.dest !== 'empty'),
    ).toEqual([]);
  });
});

test('a failed install that finds its cache already there leaves it untouched', async ({
  page,
  context,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  await withHost(async (host) => {
    await page.setViewportSize(VIEWPORT);
    await page.goto(host.url);
    await expectGameShown(page);
    await expectControlledBy(page, host.url);
    const before = await cachedEntries(page);
    expect(before.cache).not.toBe('');

    // A real build gives every worker script its own cache name; this test
    // keeps the name on purpose, to check the guard behind that: an install
    // whose cache already exists (one of its hashes is wrong here) fails
    // without overwriting or deleting that cache.
    const worker = (await currentBuild(host)).worker;
    expect(worker).toMatch(precacheEntry('index.html'));
    host.replace(
      `/${versionedWorkerFile(workerVersion(worker))}`,
      `${worker.replace(precacheEntry('index.html'), JSON.stringify({ path: 'index.html', sha256: '0'.repeat(64) }))}\n// changed\n`,
    );
    expect(await checkForUpdate(page)).toBe('redundant');
    expect(await cachedEntries(page)).toEqual(before);

    // The game still starts offline from that cache.
    await context.setOffline(true);
    await page.reload();
    await expectGameShown(page);
    await context.setOffline(false);
  });
});

test('the install never follows a redirect', async ({ page }, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  await withHost(async (host) => {
    await withHost(async (elsewhere) => {
      // A precached file redirects to another origin that serves the same
      // bytes, so only the redirect itself can fail the install.
      host.replace('/manifest.webmanifest', {
        redirect: new URL('manifest.webmanifest', elsewhere.url).href,
      });
      await page.setViewportSize(VIEWPORT);
      await page.goto(host.url);
      await expectGameShown(page);
      expect(await installOutcome(page)).toBe('redundant');
      // The worker's fetch (destination "empty") never reached the other origin.
      expect(elsewhere.requests.filter((request) => request.dest === 'empty')).toEqual([]);
      expect(await appCaches(page)).toEqual([]);
    });
  });
});

test('installs on a host that redirects index.html to the folder', async ({
  page,
  context,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  await withHost(async (host) => {
    host.replace('/index.html', { redirect: '/' });
    await page.setViewportSize(VIEWPORT);
    await page.goto(host.url);
    await expectGameShown(page);
    // The page is fetched from the scope URL, so the redirect never comes up.
    expect(await installOutcome(page)).toBe('activated');
    expect((await cachedEntries(page)).urls).toContain(new URL('index.html', host.url).href);
    await expectControlledBy(page, host.url);
    await context.setOffline(true);
    await page.reload();
    await expectGameShown(page);
    await context.setOffline(false);
  });
});

test('an online visit refills a cleared cache, so the next start works offline', async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  await page.setViewportSize(VIEWPORT);
  await page.goto('./');
  await expectGameShown(page);
  await expectControlledBy(page, new URL('./', baseURL).href);

  // Cache Storage is cleared, the registration stays.
  await page.evaluate(async () => {
    await Promise.all((await caches.keys()).map((name) => caches.delete(name)));
  });
  await page.reload();
  await expectGameShown(page);

  await context.setOffline(true);
  await page.reload();
  await expectGameShown(page);
  await context.setOffline(false);
});

test('a refill never stores a file of a newer deploy', async ({ page }, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  await withHost(async (host) => {
    await page.setViewportSize(VIEWPORT);
    await page.goto(host.url);
    await expectGameShown(page);
    await expectControlledBy(page, host.url);
    await page.evaluate(async () => {
      await Promise.all((await caches.keys()).map((name) => caches.delete(name)));
    });

    // The host now has the next build's page (same bundles; its sw.js not
    // uploaded yet): it is served, since it is what the host has, but not
    // stored in this version's cache.
    const next = await nextBuild(host, { missingScript: false });
    host.replace('/', next.page);
    host.replace('/index.html', next.page);
    await page.reload();
    await expectGameShown(page);
    await expect(page.locator(NEXT_BUILD_MARKER)).toHaveCount(1);
    const { cache, urls } = await cachedEntries(page);
    expect(cache).not.toBe('');
    expect(urls).not.toContain(new URL('index.html', host.url).href);
    // The bundles of the same contents were stored again.
    expect(urls.some((url) => /\/assets\/index-[^/]+\.js$/.test(url))).toBe(true);
  });
});

test('a stalled network does not hold up the start', async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  await page.setViewportSize(VIEWPORT);
  await page.goto('./');
  await expectGameShown(page);
  await expectControlledBy(page, new URL('./', baseURL).href);

  // A host that never finishes answering the page: the cached page does not
  // wait for it, because the worker does not ask the network at all.
  const stalled: Route[] = [];
  await context.route(
    (url) => isRootEntry(url),
    (route) => {
      stalled.push(route);
    },
  );
  await page.reload();
  await expectGameShown(page);
  expect(stalled.map((route) => route.request().url())).toEqual([]);
  await context.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a matching marker pins a legacy worker without reloading the game', async ({
  context,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  await withHost(async (host) => {
    host.replace(`/${VERSION_FILE}`, null);
    const page = await openGame(context, host.url);
    // A first visit without the marker can play online and does not
    // install a worker at the unversioned URL.
    expect(await page.evaluate(() => navigator.serviceWorker.getRegistration())).toBeUndefined();
    expect(host.requests.some((request) => request.path === '/sw.js')).toBe(false);
    // Simulate an existing pre-versioning install upgrading via its old URL.
    const version = workerVersion((await currentBuild(host)).worker);
    host.replace(`/${VERSION_FILE}`, JSON.stringify({ version }));
    await page.evaluate(async () => {
      await navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' });
    });
    await expectControlledBy(page, host.url);
    const script = new URL('sw.js', host.url).href;
    expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(script);
    const cachesBefore = await appCaches(page);
    const loads = countLoads(page);

    // Publishing the marker for an installed build pins its URL. The
    // identical release uses the same cache and needs no automatic reload.
    await page.reload();
    await expectGameShown(page);
    const pinned = new URL(versionedWorkerFile(version), host.url).href;
    await expect
      .poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL), SETTLE)
      .toBe(pinned);
    expect(await appCaches(page)).toEqual(cachesBefore);
    expect(loads()).toBe(1);

    // A coherent legacy build may be visible through stale CDN paths while
    // the marker is temporarily unavailable. The pin protects the game.
    const stale = await nextBuild(host, { missingScript: false });
    host.replace('/', stale.page);
    host.replace('/index.html', stale.page);
    host.replace('/sw.js', stale.worker);
    host.replace(`/${VERSION_FILE}`, null);
    await page.reload();
    await expectGameShown(page);
    expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(pinned);
    await expect(page.locator(NEXT_BUILD_MARKER)).toHaveCount(0, SETTLE);
    expect(loads()).toBe(2);
    await expectOfflineStart(page, context, host.url);
  });
});

test('a rollback follows the published release marker', async ({ context }, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  await withHost(async (host) => {
    const first = { ...(await currentBuild(host)), missing: null };
    const firstVersion = workerVersion(first.worker);
    const page = await openGame(context, host.url);
    await expectControlledBy(page, host.url);

    const newer = await nextBuild(host, { missingScript: false, newScript: true });
    const newerVersion = workerVersion(newer.worker);
    serveBuild(host, newer);
    await page.reload();
    await expect(page.locator(NEXT_BUILD_MARKER)).toHaveCount(1, SETTLE);
    await expectGameShown(page);
    const newerScript = new URL(versionedWorkerFile(newerVersion), host.url).href;
    expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(
      newerScript,
    );

    // Both unversioned URLs serve the old build, but the marker is missing.
    // A rollout with stale edge files can produce exactly this combination.
    serveBuild(host, first);
    host.replace(`/${VERSION_FILE}`, null);
    const loads = countLoads(page);
    await page.reload();
    await expectGameShown(page);
    await expect(page.locator(NEXT_BUILD_MARKER)).toHaveCount(1);
    expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(
      newerScript,
    );
    expect(loads()).toBe(1);

    // The marker explicitly advertises the rollback. Its worker uses the
    // versioned URL even if the cached sw.js still serves the newer code.
    host.replace('/sw.js', {
      body: newer.worker,
      maxAge: 14_400,
      contentType: 'text/javascript',
    });
    host.replace(`/${VERSION_FILE}`, JSON.stringify({ version: firstVersion }));
    await page.reload();
    const rolledBackScript = new URL(versionedWorkerFile(firstVersion), host.url).href;
    await expect
      .poll(
        () =>
          page.evaluate(() => navigator.serviceWorker.controller?.scriptURL).catch(() => undefined),
        SETTLE,
      )
      .toBe(rolledBackScript);
    await expectGameShown(page);
    await expect(page.locator(NEXT_BUILD_MARKER)).toHaveCount(0, SETTLE);
    expect(await pageFetch(page, './index.html')).toBe(first.page);
    expect(loads()).toBe(3);
  });
});

test('a rollback stops a superseded worker after its download', async ({ context }, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  await withHost(async (host) => {
    const first = { ...(await currentBuild(host)), missing: null };
    const page = await openGame(context, host.url);
    await expectControlledBy(page, host.url);
    const firstCache = await appCaches(page);
    const active = await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL);
    const superseded = await nextBuild(host, { missingScript: false });
    const installingUrl = new URL(versionedWorkerFile(workerVersion(superseded.worker)), host.url)
      .href;
    let restored = false;
    await context.route(
      (url) => url.pathname === `/${VERSION_FILE}`,
      async (route) => {
        if (route.request().serviceWorker()?.url() === installingUrl) {
          serveBuild(host, first);
          restored = true;
        }
        await route.continue();
      },
    );
    serveBuild(host, superseded);
    const loads = countLoads(page);
    await page.reload();
    await expect.poll(() => restored, SETTLE).toBe(true);
    await expectGameShown(page);
    await expect(page.locator(NEXT_BUILD_MARKER)).toHaveCount(0, SETTLE);
    expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(active);
    expect(await appCaches(page)).toEqual(firstCache);
    expect(loads()).toBe(1);
  });
});

test('a returning visitor online gets the new build in the same visit', async ({
  context,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  // Two builds install in the background here, each within INSTALL_BUDGET,
  // and each page must then switch within SETTLE; the rest (the first
  // visit, the page loads and the checks) gets the default test timeout on
  // top, so two slow installs cannot use up the time the final checks need.
  test.setTimeout(2 * INSTALL_BUDGET.timeout + 2 * SETTLE.timeout + testInfo.timeout);
  await withHost(async (host) => {
    // First visit: the current build installs.
    const first = await openGame(context, host.url);
    await expectControlledBy(first, host.url);
    const [firstBuild] = await appCaches(first);
    await first.close();

    // The next build is deployed while no page is open.
    const next = await nextBuild(host, { missingScript: false });
    serveBuild(host, next);

    // The next visit starts the cached build, which installs the next one;
    // the untouched page then reloads once on its own into the next build.
    // Nobody taps, reloads or closes anything.
    const page = await context.newPage();
    await page.setViewportSize(VIEWPORT);
    const loads = countLoads(page);
    await page.goto(host.url);
    // First the next build installs in the background: every file fetched,
    // checked and stored, which on a loaded runner alone can take longer
    // than SETTLE. Its cache holding every file of its list says it is
    // complete (read while the page may be reloading). From then on the
    // untouched page must be in the next build within SETTLE.
    await expect
      .poll(async () => installedFiles(page, [firstBuild]).catch(() => 0), INSTALL_BUDGET)
      .toBeGreaterThanOrEqual(precacheSize(next));
    await expect(page.locator(NEXT_BUILD_MARKER)).toHaveCount(1, SETTLE);
    await expectGameShown(page);
    expect(loads()).toBe(2);
    expect(await checkForUpdate(page)).toBe('none');
    // One generation is kept: the cached build stays beside the new one.
    expect(await appCaches(page)).toHaveLength(2);
    expect(await installRecords(page)).toHaveLength(2);

    // Yet another build: once it is in charge (after a reload by hand, which
    // finds it, and one automatic reload), the oldest build goes and the one
    // before it stays.
    const caught = await appCaches(page);
    const third = await nextBuild(host, { missingScript: false });
    serveBuild(host, third);
    await page.reload();
    // Its install in the background first (as above), then the reload by
    // hand and the automatic one.
    await expect
      .poll(async () => installedFiles(page, caught).catch(() => 0), INSTALL_BUDGET)
      .toBeGreaterThanOrEqual(precacheSize(third));
    await expect.poll(loads, SETTLE).toBe(4);
    await expectGameShown(page);
    await expect.poll(() => appCaches(page), SETTLE).not.toContain(firstBuild);
    expect(await appCaches(page)).toHaveLength(2);
    expect(await installRecords(page)).toHaveLength(2);
    expect(await pageFetch(page, './index.html')).toBe(third.page);
  });
});

test('a new build whose own skipWaiting is lost still reaches the untouched page', async ({
  context,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  // The untouched page asks the waiting worker to activate (SKIP_WAITING);
  // the worker's own retries are lost too.
  const calls = await handoverWithLostSkip(context, testInfo, { pageAsks: true });
  expect(calls.asked).toBeGreaterThanOrEqual(1);
});

test('a new build whose own skipWaiting is lost reaches a page that never asks', async ({
  context,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  // The page runs code from before SKIP_WAITING existed: the worker calls
  // skipWaiting again by itself.
  const calls = await handoverWithLostSkip(context, testInfo, { pageAsks: false });
  expect(calls.asked).toBe(0);
  expect(calls.total).toBeGreaterThanOrEqual(2);
});

test('a new build takes over in the same cold start of the browser', async ({
  playwright,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  // A persistent profile closed and launched again, like an installed app
  // that is closed and started from the home screen.
  const profile = mkdtempSync(join(tmpdir(), 'naval-pwa-profile-'));
  try {
    await withHost(async (host) => {
      const start = async (check: (page: Page, loads: () => number) => Promise<void>) => {
        const browser = await playwright.chromium.launchPersistentContext(profile, {
          viewport: VIEWPORT,
        });
        try {
          const page = browser.pages()[0] ?? (await browser.newPage());
          const loads = countLoads(page);
          await page.goto(host.url);
          await check(page, loads);
        } finally {
          await browser.close();
        }
      };
      // Start 1: the current build installs.
      await start(async (page) => {
        await expectGameShown(page);
        await expectControlledBy(page, host.url);
      });
      // The next build is deployed while the app is closed.
      serveBuild(host, await nextBuild(host, { missingScript: false }));
      // Start 2: the next build is in charge before play begins, after one
      // automatic reload.
      await start(async (page, loads) => {
        // The canvas is only sampled once no reload can come in between.
        await expect(page.locator(NEXT_BUILD_MARKER)).toHaveCount(1, SETTLE);
        await expectGameShown(page);
        expect(loads()).toBe(2);
      });
    });
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
});

test('a reload of an open page lands in the new build', async ({ context }, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  await withHost(async (host) => {
    const page = await openGame(context, host.url);
    await expectControlledBy(page, host.url);
    await tapGame(page);

    // Deployed while the game is in play; nothing has checked for it yet.
    serveBuild(host, await nextBuild(host, { missingScript: false }));
    const loads = countLoads(page);
    await page.reload();
    await expect(page.locator(NEXT_BUILD_MARKER)).toHaveCount(1, SETTLE);
    await expectGameShown(page);
    // The reload, plus at most one automatic reload.
    expect(loads()).toBeGreaterThanOrEqual(1);
    expect(loads()).toBeLessThanOrEqual(2);
  });
});

for (const base of ['', SUB_PATH.slice(1)]) {
  test(`one touch-device reload upgrades with an old sw.js at /${base}`, async ({
    browser,
  }, testInfo) => {
    skipUnlessWebgl(testInfo.project.metadata);
    await withHost(async (host) => {
      const context = await browser.newContext({ hasTouch: true, viewport: VIEWPORT });
      try {
        const scope = new URL(base, host.url).href;
        const page = await openGame(context, host.url);
        await expectControlledBy(page, host.url);
        if (base) {
          await page.goto(scope);
          await expectGameShown(page);
          await expectControlledBy(page, scope);
        }

        const original = await (await fetch(new URL('sw.js', scope))).text();
        const next = await nextBuild(host, { missingScript: false, newScript: true, base });
        serveBuild(host, next, base);
        host.replace(`/${base}sw.js`, {
          body: original,
          maxAge: 14_400,
          contentType: 'text/javascript',
        });
        const version = workerVersion(next.worker);
        const markerChecks: string[] = [];
        page.on('request', (request) => {
          const url = new URL(request.url());
          if (url.pathname === `/${base}${VERSION_FILE}`) {
            markerChecks.push(url.searchParams.get('check') ?? '');
          }
        });

        // Hold one network fetch by the installing worker so the first
        // touch arrives before the new build has finished installing.
        const install: { proceed?: () => void } = {};
        const supplied = new Promise<void>((resolve) => {
          install.proceed = resolve;
        });
        let intercepted = false;
        await context.route(scope, async (route) => {
          if (route.request().serviceWorker()) {
            intercepted = true;
            await supplied;
          }
          await route.continue();
        });
        const loads = countLoads(page);
        try {
          await page.reload({ waitUntil: 'domcontentloaded' });
          await expect.poll(() => intercepted, SETTLE).toBe(true);
          await expect(page.locator('#game canvas')).toHaveCount(0);
          await expect(page.locator('#game-loading')).toBeVisible();
          await page.touchscreen.tap(VIEWPORT.width / 2, VIEWPORT.height / 2);
        } finally {
          install.proceed?.();
        }

        await expect(page.locator(NEXT_BUILD_MARKER)).toHaveCount(1, SETTLE);
        await expectGameShown(page);
        await expect(page.locator('#game-loading')).toBeHidden();
        expect(loads()).toBe(2);
        const versionedUrl = new URL(versionedWorkerFile(version), scope).href;
        expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(
          versionedUrl,
        );
        expect(await pageFetch(page, './index.html')).toBe(next.page);
        const installed = await appCaches(page);
        expect(installed).toContain(cacheName(scope, version));

        // The next check still bypasses the marker cache, but an unchanged
        // version never re-downloads the precache or reloads a second time.
        const since = host.requests.length;
        await page.reload();
        await expectGameShown(page);
        expect(loads()).toBe(3);
        const requests = host.requests.slice(since);
        expect(requests.some((request) => request.path === `/${base}${VERSION_FILE}`)).toBe(true);
        expect(requests.filter((request) => request.path === `/${base}`)).toEqual([]);
        if (base) {
          expect(requests.filter((request) => request.path === `/${VERSION_FILE}`)).toEqual([]);
        }
        expect(await appCaches(page)).toEqual(installed);
        expect(markerChecks.length).toBeGreaterThanOrEqual(2);
        expect(markerChecks).not.toContain('');
        expect(new Set(markerChecks).size).toBe(markerChecks.length);
        await expectOfflineStart(page, context, scope);
        await expect(page.locator(NEXT_BUILD_MARKER)).toHaveCount(1);
        expect(loads()).toBe(4);
      } finally {
        await context.close();
      }
    });
  });
}

/**
 * Opens the game in a new page of `context`, lets the child touch it, then
 * takes over the next build while it is in play. The page's game then rests
 * (see `restGame`), and the page has not started to reload. Returns the page
 * and the name of its own build's cache.
 */
async function gameInPlayUpdated(
  context: BrowserContext,
  host: TestHost,
): Promise<{ old: Page; running: string | undefined }> {
  const old = await context.newPage();
  await captureGame(old);
  await watchPageLife(old);
  await old.setViewportSize(VIEWPORT);
  await old.goto(host.url);
  await expectGameShown(old);
  await expectControlledBy(old, host.url);
  await expectRecorded(old, host.url);
  const [running] = await appCaches(old);
  // The child has touched the game: play has begun.
  await tapGame(old);
  await restGame(old);
  // The first install's clients.claim() counts as one change already.
  const changesBefore = (await pageLife(old)).settledChanges;

  // The next build is deployed and activates while the game is in play.
  serveBuild(host, await nextBuild(host, { missingScript: false }));
  expect(await checkForUpdate(old)).toBe('activated');
  await expect
    .poll(async () => (await pageLife(old)).settledChanges, SETTLE)
    .toBeGreaterThan(changesBefore);
  // The page in play did not start to reload ...
  expect((await pageLife(old)).unloading).toBe(false);
  await expect(old.locator(NEXT_BUILD_MARKER)).toHaveCount(0);
  // ... and still gets the files of its own build: the page it was built
  // with, not the next build's (the only file the two builds differ in).
  expect(await pageFetch(old, './index.html')).not.toContain(NEXT_BUILD_NAME);
  return { old, running };
}

test('a game in play is never reloaded and keeps the files of its own build', async ({
  context,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  await withHost(async (host) => {
    const { old, running } = await gameInPlayUpdated(context, host);

    // Nothing of that lives only in the worker's memory: after the worker is
    // stopped and starts again, the old page still gets its own build.
    const cdp = await context.newCDPSession(old);
    await cdp.send('ServiceWorker.enable');
    await cdp.send('ServiceWorker.stopAllWorkers');
    expect(await pageFetch(old, './index.html')).not.toContain(NEXT_BUILD_NAME);
    expect(await askBuild(old)).toBe(running);

    // Its next reload lands in the next build directly; the older build's
    // cache stays as the previous generation.
    const oldLoads = countLoads(old);
    await old.reload();
    await expect(old.locator(NEXT_BUILD_MARKER)).toHaveCount(1, SETTLE);
    expect(oldLoads()).toBe(1);
    expect(await appCaches(old)).toHaveLength(2);
  });
});

test('a page opened while a game is in play gets the next build, and the game keeps its own', async ({
  context,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  await withHost(async (host) => {
    const { old, running } = await gameInPlayUpdated(context, host);

    // A page opened meanwhile (another tab; nothing is closed) gets the next
    // build at once, without a reload, and only files of that build.
    const fresh = await context.newPage();
    await captureGame(fresh);
    await fresh.setViewportSize(VIEWPORT);
    const freshLoads = countLoads(fresh);
    await fresh.goto(host.url);
    await expect(fresh.locator(NEXT_BUILD_MARKER)).toHaveCount(1, SETTLE);
    await expectGameShown(fresh);
    await restGame(fresh);
    expect(freshLoads()).toBe(1);
    expect(await pageFetch(fresh, './index.html')).toContain(NEXT_BUILD_NAME);
    // Both builds' caches stay while the game in play is open.
    expect(await appCaches(fresh)).toHaveLength(2);
    // Asked at a page's start (src/pwa/register.ts), the worker tells the old
    // page that it is served from the older build's cache, and the new page
    // that it is not.
    expect(await askBuild(old)).toBe(running);
    expect(await askBuild(fresh)).toBeNull();
    expect(await pageFetch(old, './index.html')).not.toContain(NEXT_BUILD_NAME);
    expect((await pageLife(old)).unloading).toBe(false);
  });
});

test('a story that started by itself is never reloaded', async ({ context }, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  await withHost(async (host) => {
    const page = await context.newPage();
    await captureGame(page);
    await page.clock.install();
    await watchPageLife(page);
    await page.setViewportSize(VIEWPORT);
    await page.goto(`${host.url}?${TEST_HOOK_PARAM}`);
    await expectGameShown(page);
    await expectControlledBy(page, host.url);
    // The first install's clients.claim() counts as one change already.
    await expect.poll(async () => (await pageLife(page)).settledChanges, SETTLE).toBe(1);

    // Nobody touches the game: after its hints the story starts by itself.
    await pauseClock(page);
    await page.evaluate(() => {
      const drawing: unknown = Reflect.get(window, 'e2eDrawing');
      if (typeof drawing !== 'function') {
        throw new Error('no test hook');
      }
      Reflect.apply(drawing, window, [false]);
    });
    let passed = 0;
    // oxlint-disable-next-line no-await-in-loop -- read after each step of the stopped clock
    while ((await wakeProgress(page)).stage === 'asleep') {
      expect(passed, 'the story has not started').toBeLessThan(longestWait() + 10_000);
      // oxlint-disable-next-line no-await-in-loop -- one step of the stopped clock at a time
      await page.clock.runFor(2_000);
      passed += 2_000;
    }

    // The next build takes over only now: the running game stays.
    serveBuild(host, await nextBuild(host, { missingScript: false }));
    expect(await checkForUpdate(page)).toBe('activated');
    await expect
      .poll(async () => {
        await page.clock.runFor(20);
        return (await pageLife(page)).settledChanges;
      }, SETTLE)
      .toBe(2);
    expect((await pageLife(page)).unloading).toBe(false);
    await expect(page.locator(NEXT_BUILD_MARKER)).toHaveCount(0);
  });
});

test('a page keeps its build when an install that never activated lies in between', async ({
  context,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  await withHost(async (host) => {
    const page = await context.newPage();
    await watchPageLife(page);
    await page.setViewportSize(VIEWPORT);
    await page.goto(host.url);
    await expectGameShown(page);
    await expectControlledBy(page, host.url);
    await expectRecorded(page, host.url);
    await tapGame(page);
    // The first install's clients.claim() counts as one change already.
    const changesBefore = (await pageLife(page)).settledChanges;
    const [running] = await appCaches(page);

    // An install that was cut off (the browser closed while it precached)
    // leaves its cache and install record behind; it started after the
    // running build's install, but never activated.
    const interrupted = cacheName(host.url, '00000000c0ffee00');
    await page.evaluate(
      async ({ name, registry, key }) => {
        await caches.open(name);
        await (
          await caches.open(registry)
        ).put(key, new Response(JSON.stringify({ started: Date.now(), tie: 0 })));
      },
      {
        name: interrupted,
        registry: INSTALL_REGISTRY,
        key: installRecordUrl(interrupted, host.url),
      },
    );

    // The next build activates while the game is in play: the page stays on
    // the build it runs, not on the interrupted one.
    serveBuild(host, await nextBuild(host, { missingScript: false }));
    expect(await checkForUpdate(page)).toBe('activated');
    await expect
      .poll(async () => (await pageLife(page)).settledChanges, SETTLE)
      .toBeGreaterThan(changesBefore);
    expect((await pageLife(page)).unloading).toBe(false);
    expect(await appCaches(page)).toContain(running);
    // Its own build's page comes from its cache, also offline.
    host.setReachable(false);
    expect(await pageFetch(page, './index.html')).not.toContain(NEXT_BUILD_NAME);
  });
});

/**
 * The two ways a new build can find no records at all: a worker from before
 * any page records (the first deploy over an older version of this game), or
 * records that were cleared while the game is open.
 */
const BOOKKEEPINGS = ['a worker from before page records', 'cleared records'] as const;

/** What `takenOverWithoutRecords` leaves for the rest of a test. */
interface TakenOver {
  /** The open game, in play, taken over by the next build. */
  readonly page: Page;
  /** Its own build's cache. */
  readonly runningCache: string | undefined;
  /** A third build, newer than the next one. */
  readonly third: HostBuild;
}

/**
 * Opens the game over `bookkeeping`, lets the child touch it and takes over
 * the next build at once while it is in play. The running build has files
 * the game has not loaded yet, which the next build no longer has, and an
 * unhashed file that differs.
 */
async function takenOverWithoutRecords(
  context: BrowserContext,
  host: TestHost,
  bookkeeping: (typeof BOOKKEEPINGS)[number],
): Promise<TakenOver> {
  const running = withFiles(
    { ...(await currentBuild(host)), missing: null },
    { ...LATE_FILES, [UNHASHED]: 'running' },
  );
  const derived = await nextBuild(host, { missingScript: false, newScript: true });
  const next = withFiles(derived, { [UNHASHED]: 'next' });
  const third = withFiles(derived, { [UNHASHED]: 'third' });
  serveBuild(
    host,
    bookkeeping === 'cleared records'
      ? running
      : { ...running, worker: legacyWorker(running.worker) },
  );
  const page = await context.newPage();
  await captureGame(page);
  await watchPageLife(page);
  if (bookkeeping !== 'cleared records') {
    // The page is as old as its worker: it does not say what it runs.
    await page.addInitScript(() => {
      ServiceWorker.prototype.postMessage = () => undefined;
    });
  }
  await page.setViewportSize(VIEWPORT);
  await page.goto(host.url);
  await expectGameShown(page);
  await expectControlledBy(page, host.url);
  const [runningCache] = await appCaches(page);
  expect(runningCache).toBeDefined();
  await tapGame(page);
  await restGame(page);
  // The first install's clients.claim() counts as one change already.
  const changesBefore = (await pageLife(page)).settledChanges;
  if (bookkeeping === 'cleared records') {
    await expectRecorded(page, host.url);
    await page.evaluate(
      (names) => Promise.all(names.map((name) => caches.delete(name))),
      [CLIENT_REGISTRY, INSTALL_REGISTRY],
    );
  }
  expect(await page.evaluate((name) => caches.has(name), CLIENT_REGISTRY)).toBe(false);

  // The next build takes over at once, with the game open and in play.
  serveBuild(host, next);
  for (const path of Object.keys(LATE_FILES)) {
    host.replace(`/${path}`, null);
  }
  expect(await checkForUpdate(page)).toBe('activated');
  await expect
    .poll(async () => (await pageLife(page)).settledChanges, SETTLE)
    .toBeGreaterThan(changesBefore);
  expect((await pageLife(page)).unloading).toBe(false);
  if (bookkeeping === 'cleared records') {
    // The game has told the new worker which build it runs.
    await expectRecorded(page, host.url, runningCache);
  }
  return { page, runningCache, third };
}

/** Takes over `build` in `page` while its game is open and in play. */
async function takeOverWhileOpen(page: Page, host: TestHost, build: HostBuild): Promise<void> {
  const changesBetween = (await pageLife(page)).settledChanges;
  serveBuild(host, build);
  expect(await checkForUpdate(page)).toBe('activated');
  await expect
    .poll(async () => (await pageLife(page)).settledChanges, SETTLE)
    .toBeGreaterThan(changesBetween);
}

for (const bookkeeping of BOOKKEEPINGS) {
  test(`over ${bookkeeping}, a new build takes over at once and breaks no open game`, async ({
    context,
  }, testInfo) => {
    skipUnlessWebgl(testInfo.project.metadata);
    await withHost(async (host) => {
      const { page, runningCache, third } = await takenOverWithoutRecords(
        context,
        host,
        bookkeeping,
      );

      // The open game still gets every file of its own build, online and
      // offline: one round trip for all of them (see pageFetchAll).
      const expectRunningFiles = async (): Promise<void> => {
        const late = Object.entries(LATE_FILES);
        const bodies = await pageFetchAll(page, [
          ...late.map(([path]) => `./${path}`),
          `./${UNHASHED}`,
          './index.html',
        ]);
        for (const [index, [path, body]] of late.entries()) {
          expect(bodies[index], path).toBe(body);
        }
        expect(bodies[late.length]).toBe('running');
        expect(bodies[late.length + 1]).not.toContain(NEXT_BUILD_NAME);
      };
      await expectRunningFiles();
      host.setReachable(false);
      await context.setOffline(true);
      await expectRunningFiles();
      expect((await pageLife(page)).unloading).toBe(false);
      await context.setOffline(false);
      host.setReachable(true);
      expect(await appCaches(page)).toContain(runningCache);

      // The open game keeps its files through a second update too.
      await takeOverWhileOpen(page, host, third);
      await expectRunningFiles();
      host.setReachable(false);
      await expectRunningFiles();
      host.setReachable(true);
      expect((await pageLife(page)).unloading).toBe(false);
      expect(await appCaches(page)).toContain(runningCache);
    });
  });

  test(`over ${bookkeeping}, a new page and a reload of the open game get the newest build`, async ({
    context,
  }, testInfo) => {
    skipUnlessWebgl(testInfo.project.metadata);
    await withHost(async (host) => {
      const { page, third } = await takenOverWithoutRecords(context, host, bookkeeping);

      // A page opened now gets the new build, with its files only.
      const fresh = await context.newPage();
      await fresh.goto(host.url);
      await expect(fresh.locator(NEXT_BUILD_MARKER)).toHaveCount(1, SETTLE);
      expect(await pageFetch(fresh, `./${UNHASHED}`)).toBe('next');
      await fresh.close();

      // After a second update, a reload of the open game's tab shows the
      // newest build, with its files only.
      await takeOverWhileOpen(page, host, third);
      const loads = countLoads(page);
      await page.reload();
      await expect(page.locator(NEXT_BUILD_MARKER)).toHaveCount(1, SETTLE);
      await expectGameShown(page);
      expect(await pageFetch(page, `./${UNHASHED}`)).toBe('third');
      expect(loads()).toBe(1);
    });
  });
}

test('a page another deploy took over keeps its build when its own deploy updates', async ({
  context,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  await withHost(async (host) => {
    const subScope = new URL(SUB_PATH, host.url).href;
    const page = await openGame(context, host.url);
    await expectControlledBy(page, host.url);

    // /other/ cannot install yet (a file it lists is missing), so the root
    // worker, whose scope covers /other/, controls the page there.
    const manifestPath = `${SUB_PATH}manifest.webmanifest`;
    const manifest = await (await fetch(new URL(manifestPath, host.url))).text();
    host.replace(manifestPath, null);
    await page.goto(subScope);
    await expectGameShown(page);
    await expect
      .poll(
        () =>
          page.evaluate(
            async () => (await navigator.serviceWorker.getRegistration())?.scope ?? 'none',
          ),
        SETTLE,
      )
      .toBe(host.url);
    await expectControlledBy(page, host.url);
    await tapGame(page);

    // The root deploy updates meanwhile; its new worker takes the page over.
    serveBuild(host, await nextBuild(host, { missingScript: false }));
    expect(await checkForUpdate(page, host.url)).toBe('activated');

    // /other/ installs its own worker, which takes the page from the root one.
    host.replace(manifestPath, manifest);
    await page.evaluate(async (scope) => {
      await navigator.serviceWorker.register(`${scope}sw.js`, { scope, updateViaCache: 'none' });
    }, subScope);
    await expectControlledBy(page, subScope);
    await expectRecorded(page, subScope);

    // Then /other/ updates: the page has told its worker which /other/ build
    // it runs, so its page still comes from that build's cache.
    const base = SUB_PATH.slice(1);
    serveBuild(host, await nextBuild(host, { missingScript: false, base }), base);
    expect(await checkForUpdate(page, subScope)).toBe('activated');
    await expectControlledBy(page, subScope);
    expect(await pageFetch(page, './index.html')).not.toContain(NEXT_BUILD_NAME);
  });
});

test('offline, the cached build starts although a new one is deployed', async ({
  context,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  await withHost(async (host) => {
    const page = await openGame(context, host.url);
    await expectControlledBy(page, host.url);
    serveBuild(host, await nextBuild(host, { missingScript: false }));
    // The device is offline: neither the page nor the browser's update check
    // reaches the host.
    host.setReachable(false);
    const before = host.requests.length;
    const loads = countLoads(page);
    await expectOfflineStart(page, context, host.url);
    await expect(page.locator(NEXT_BUILD_MARKER)).toHaveCount(0);
    expect(await checkForUpdate(page)).toBe('none');
    expect(loads()).toBe(1);
    expect(host.requests.length).toBe(before);
  });
});

test('a stalled install of a new build does not hold up the start', async ({
  context,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  await withHost(async (host) => {
    const page = await openGame(context, host.url);
    await expectControlledBy(page, host.url);

    // The next build is deployed, but the host never finishes answering the
    // worker's fetch of its page; the entry page itself comes from the cache.
    serveBuild(host, await nextBuild(host, { missingScript: false }));
    host.replace('/', { stall: true });
    const loads = countLoads(page);
    await page.reload();
    await expectGameShown(page);
    // The next worker hangs in its install; the cached build runs meanwhile.
    await expect
      .poll(
        () =>
          page.evaluate(
            async () =>
              (await navigator.serviceWorker.getRegistration())?.installing?.state ?? 'none',
          ),
        SETTLE,
      )
      .toBe('installing');
    await expect(page.locator(NEXT_BUILD_MARKER)).toHaveCount(0);
    expect(loads()).toBe(1);
  });
});

test('a host publishing another version on every check causes at most one automatic reload', async ({
  context,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  await withHost(async (host) => {
    const first = await openGame(context, host.url);
    await expectControlledBy(first, host.url);
    await first.close();

    // The marker changes after the page and the installer have both checked
    // the next release. The third release has the same page and its own cache.
    const next = await nextBuild(host, { missingScript: false });
    const nextVersion = workerVersion(next.worker);
    const thirdVersion = sha256(`${next.worker}\n// Third release`).slice(0, 16);
    serveBuild(host, next);
    host.replace(
      `/${versionedWorkerFile(thirdVersion)}`,
      next.worker.replace(`"version":"${nextVersion}"`, `"version":"${thirdVersion}"`),
    );
    let checks = 0;
    host.replace(`/${VERSION_FILE}`, () =>
      JSON.stringify({ version: ++checks <= 2 ? nextVersion : thirdVersion }),
    );

    const page = await context.newPage();
    await watchPageLife(page);
    await page.setViewportSize(VIEWPORT);
    const loads = countLoads(page);
    await page.goto(host.url);
    // One automatic reload into the next build ...
    await expect(page.locator(NEXT_BUILD_MARKER)).toHaveCount(1, SETTLE);
    // ... where yet another worker activates, and the page stays.
    await expect.poll(async () => (await pageLife(page)).settledChanges, SETTLE).toBeGreaterThan(0);
    expect((await pageLife(page)).unloading).toBe(false);
    expect(loads()).toBe(2);
    expect(checks).toBeGreaterThanOrEqual(2);
  });
});

test('files evicted from the cache are fetched from the network', async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  await page.setViewportSize(VIEWPORT);
  await page.goto('./');
  await expectGameShown(page);
  await expectControlledBy(page, new URL('./', baseURL).href);

  // Remove the page and the game script from this deploy's cache, as storage
  // pressure could; the next start gets both from the network.
  const evicted = await page.evaluate(async () => {
    const name = (await caches.keys()).find((key) => key.startsWith('naval-i-misia-'));
    const cache = await caches.open(name ?? '');
    const urls = (await cache.keys())
      .map((request) => request.url)
      .filter((url) => /\/index\.html$|\/assets\/index-[^/]+\.js$/.test(url));
    await Promise.all(urls.map((url) => cache.delete(url)));
    return urls.length;
  });
  expect(evicted).toBe(2);
  // Requests the worker sends to the network (Chromium reports them on the context).
  const fromNetwork: string[] = [];
  context.on('request', (request) => {
    if (request.serviceWorker() !== null) {
      fromNetwork.push(new URL(request.url()).pathname);
    }
  });
  await page.reload();
  await expectGameShown(page);
  expect(fromNetwork).toEqual(
    expect.arrayContaining(['/', expect.stringMatching(/^\/assets\/index-/)]),
  );
});

test('a file outside the precache is fetched but never cached', async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  await page.setViewportSize(VIEWPORT);
  await page.goto('./');
  await expectGameShown(page);
  await expectControlledBy(page, new URL('./', baseURL).href);

  // Like a host's SPA fallback during a rollout: a bundle that is not uploaded
  // yet is answered with the index page and status 200.
  const missing = new URL(`assets/missing-${Date.now()}.js`, baseURL).href;
  let fromWorker = 0;
  await context.route(missing, async (route) => {
    if (route.request().serviceWorker() !== null) {
      fromWorker += 1;
    }
    await route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><title>fallback</title>',
    });
  });

  const bodies = await page.evaluate(async (url) => {
    const read = async () => (await fetch(url, { cache: 'no-store' })).text();
    return [await read(), await read()];
  }, missing);
  expect(bodies).toEqual([
    '<!doctype html><title>fallback</title>',
    '<!doctype html><title>fallback</title>',
  ]);
  // Both fetches went through the worker to the network: nothing was stored.
  expect(fromWorker).toBe(2);
  const cached = await page.evaluate(async (url) => {
    const names = await caches.keys();
    const hits = await Promise.all(names.map(async (name) => (await caches.open(name)).match(url)));
    return hits.filter((hit) => hit !== undefined).length;
  }, missing);
  expect(cached).toBe(0);
});

/** Name of the meta tag that marks the page of the next build (see `nextBuild`). */
const NEXT_BUILD_NAME = 'naval-e2e-build';

/** Marks the page of the next build; never on screen. */
const NEXT_BUILD_MARKER = `meta[name="${NEXT_BUILD_NAME}"]`;

/** Opens the game at `url` in a new page of `context` and waits until it is drawn. */
async function openGame(context: BrowserContext, url: string): Promise<Page> {
  const page = await context.newPage();
  await page.setViewportSize(VIEWPORT);
  await page.goto(url);
  await expectGameShown(page);
  return page;
}

/** Taps the middle of the game: play has begun (see src/pwa/handover.ts). */
async function tapGame(page: Page): Promise<void> {
  const box = await page.locator('#game canvas').boundingBox();
  if (!box) {
    throw new Error('no canvas');
  }
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/**
 * Puts the game in `page` to rest: its frame loop stops, so the page does no
 * work of its own while a test checks its worker. The page stays open and
 * keeps what it knows (whether play has begun, its build); only drawing and
 * updates stop. On a software-GL runner a drawing game made every evaluate
 * in the page wait up to 2 s. Needs captureGame before the page loads.
 */
async function restGame(page: Page): Promise<void> {
  await page.evaluate(() => {
    const loop: unknown = Reflect.get(Object(Reflect.get(window, 'capturedGame')), 'loop');
    const sleep: unknown = Reflect.get(Object(loop), 'sleep');
    if (typeof sleep !== 'function') {
      throw new Error('no captured game: call captureGame before the page loads');
    }
    Reflect.apply(sleep, loop, []);
  });
}

/** Counts the documents loaded in `page` from now on (reloads included). */
function countLoads(page: Page): () => number {
  let loads = 0;
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) {
      loads += 1;
    }
  });
  return () => loads;
}

/** What `watchPageLife` saw in the current document of a page. */
interface PageLife {
  /** The page started to unload (a reload called by the page itself, say). */
  readonly unloading: boolean;
  /** Controller changes whose every listener, the page's own included, has run. */
  readonly settledChanges: number;
}

/**
 * Watches every document of `page` from before its scripts run: whether it
 * starts to unload (`beforeunload` fires as soon as the page calls
 * `location.reload()`) and how many controller changes it has fully
 * handled. Call before the page loads.
 */
async function watchPageLife(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const life = { unloading: false, changes: 0, settledChanges: 0 };
    Reflect.set(window, 'e2ePageLife', life);
    window.addEventListener('beforeunload', () => {
      life.unloading = true;
    });
    // Registered before the page's own listener; the timeout runs after it.
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      life.changes += 1;
      setTimeout(() => {
        life.settledChanges = life.changes;
      }, 0);
    });
  });
}

/** Reads what `watchPageLife` saw in the current document. */
async function pageLife(page: Page): Promise<PageLife> {
  return page.evaluate(() => {
    const life: unknown = Reflect.get(window, 'e2ePageLife');
    const unloading: unknown = Reflect.get(Object(life), 'unloading');
    const settledChanges: unknown = Reflect.get(Object(life), 'settledChanges');
    if (typeof unloading !== 'boolean' || typeof settledChanges !== 'number') {
      throw new Error('no page life: call watchPageLife before the page loads');
    }
    return { unloading, settledChanges };
  });
}

/** The body of `url` as the page itself fetches it (through its worker). */
function pageFetch(page: Page, url: string): Promise<string> {
  return page.evaluate(async (target) => (await fetch(target, { cache: 'no-store' })).text(), url);
}

/**
 * The bodies of `urls` as the page itself fetches them, in one round trip: on
 * a software-GL runner each evaluate in a page with the game in play waits
 * up to 2 s for the game's frame to end.
 */
function pageFetchAll(page: Page, urls: readonly string[]): Promise<string[]> {
  return page.evaluate(
    async (targets) =>
      Promise.all(
        targets.map(async (target) => (await fetch(target, { cache: 'no-store' })).text()),
      ),
    urls,
  );
}

/** The next build: a changed page and its worker. */
interface HostBuild {
  readonly page: string;
  readonly worker: string;
  /** Path of a file the page needs that the host does not have yet. */
  readonly missing: string | null;
  /** Further files to serve, by path. */
  readonly files?: Readonly<Record<string, string>>;
}

/** Whether a URL is an entry URL of the root deploy. */
function isRootEntry(url: URL): boolean {
  return url.pathname === '/' || url.pathname === '/index.html';
}

/** Matches one entry of the precache list injected into sw.js. */
const precacheEntry = (path: string): RegExp =>
  new RegExp(`\\{"path":"${path.replaceAll('.', '\\.')}","sha256":"[0-9a-f]+"\\}`);

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** The build id carried by the worker and its release marker. */
function workerVersion(worker: string): string {
  const version = /"version":"([0-9a-f]{16})"/.exec(worker)?.[1];
  if (!version) {
    throw new Error('sw.js has no build id');
  }
  return version;
}

/** The next build's game script, where it has its own (`newScript`). */
const NEXT_SCRIPT = 'assets/index-next1234.js';

/** The root build the e2e web server made (in E2E_OUT_DIR). */
const DIST = fileURLToPath(new URL(`../${E2E_OUT_DIR}`, import.meta.url));

/** Runs `body` against a fresh host of the root build and closes it after. */
async function withHost(body: (host: TestHost) => Promise<void>): Promise<void> {
  const host = await startHost(DIST);
  try {
    await body(host);
  } finally {
    await host.close();
  }
}

/**
 * Derives the next build from the current one without rebuilding: index.html
 * gets a marker (and, for a partial rollout, a game script the host does not
 * have, or with `newScript` one that differs under a new name), and sw.js gets the new page hash, the new script path and a new
 * version in its precache list, as the build would write them.
 */
async function nextBuild(
  host: TestHost,
  {
    missingScript,
    newScript = false,
    base = '',
  }: { missingScript: boolean; newScript?: boolean; base?: string },
): Promise<HostBuild> {
  const fetchText = async (path: string): Promise<string> => {
    const response = await fetch(new URL(`${base}${path}`, host.url));
    expect(response.status, path).toBe(200);
    return response.text();
  };
  const [page, worker] = await Promise.all([fetchText('index.html'), fetchText('sw.js')]);
  const script = new RegExp(`src="/${base}(assets/index-[^"]+\\.js)"`).exec(page)?.[1];
  if (!script) {
    throw new Error('index.html has no game script');
  }
  const missing = missingScript ? 'assets/index-next-rollout.js' : null;
  let nextPage = page.replace('<head>', '<head><meta name="naval-e2e-build" content="next">');
  if (missing) {
    nextPage = nextPage.replace(`/${base}${script}`, `/${base}${missing}`);
  }
  const code = newScript ? `${await fetchText(script)}\n// next build\n` : null;
  if (code !== null) {
    nextPage = nextPage.replace(`/${base}${script}`, `/${base}${NEXT_SCRIPT}`);
  }
  expect(worker).toMatch(precacheEntry('index.html'));
  expect(worker).toMatch(precacheEntry(script));
  let nextWorker = worker
    .replace(
      precacheEntry('index.html'),
      JSON.stringify({ path: 'index.html', sha256: sha256(nextPage) }),
    )
    .replace(/"version":"[0-9a-f]+"/, `"version":"${sha256(nextPage).slice(0, 16)}"`);
  if (missing) {
    nextWorker = nextWorker.replace(`"path":"${script}"`, `"path":"${missing}"`);
  }
  if (code !== null) {
    nextWorker = nextWorker.replace(
      precacheEntry(script),
      JSON.stringify({ path: NEXT_SCRIPT, sha256: sha256(code) }),
    );
  }
  return {
    page: nextPage,
    worker: nextWorker,
    missing,
    ...(code === null ? {} : { files: { [NEXT_SCRIPT]: code } }),
  };
}

/**
 * Makes `host` serve `build` from now on (the missing file answers 404),
 * for the root deploy or the one under `base` (say `other/`).
 */
function serveBuild(host: TestHost, build: HostBuild, base = ''): void {
  const version = workerVersion(build.worker);
  host.replace(`/${base}`, build.page);
  host.replace(`/${base}index.html`, build.page);
  host.replace(`/${base}sw.js`, build.worker);
  host.replace(`/${base}${versionedWorkerFile(version)}`, build.worker);
  host.replace(`/${base}${VERSION_FILE}`, JSON.stringify({ version }));
  if (build.missing) {
    host.replace(`/${base}${build.missing}`, null);
  }
  for (const [path, body] of Object.entries(build.files ?? {})) {
    host.replace(`/${base}${path}`, body);
  }
}

/** Global in the worker of `withLostInstallSkip`: its skipWaiting calls (`SkipCalls`). */
const LOST_SKIP_CALLS = 'e2eSkipWaitingCalls';

/** Calls of skipWaiting in all, and those made on a page's message. */
interface SkipCalls {
  readonly total: number;
  readonly asked: number;
}

function isSkipCalls(value: unknown): value is SkipCalls {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'total') === 'number' &&
    typeof Reflect.get(value, 'asked') === 'number'
  );
}

/**
 * `build` with a worker that loses its first skipWaiting call (the one at the
 * end of its install), as Chromium sometimes does under load; later calls
 * work. `onlyAsked`: it loses every call not made on a page's message too
 * (its own retries), so only the page can make it activate. It counts its
 * calls (`LOST_SKIP_CALLS`). Only the test host serves this; no real build
 * contains it.
 */
function withLostInstallSkip(build: HostBuild, onlyAsked: boolean): HostBuild {
  const name = JSON.stringify(LOST_SKIP_CALLS);
  const prelude = `(() => {
  const skip = self.skipWaiting.bind(self);
  const calls = { total: 0, asked: 0 };
  let onMessage = false;
  self[${name}] = calls;
  self.skipWaiting = () => {
    calls.total += 1;
    if (onMessage) calls.asked += 1;
    const lost = calls.total === 1 || (${JSON.stringify(onlyAsked)} && !onMessage);
    return lost ? Promise.resolve() : skip();
  };
  const add = self.addEventListener.bind(self);
  self.addEventListener = (type, listener, options) =>
    add(type, type === 'message' ? (event) => {
      onMessage = true;
      try {
        return listener(event);
      } finally {
        onMessage = false;
      }
    } : listener, options);
})();
`;
  return { ...build, worker: `${prelude}${build.worker}` };
}

/**
 * A returning visitor's untouched page while the next build's worker loses
 * the skipWaiting at the end of its install: it installs, then waits. The
 * page must still reload once on its own into the next build in this visit.
 * `pageAsks: true`: the worker's own retries are lost as well, so only the
 * page's SKIP_WAITING can make it activate. `pageAsks: false` keeps the page
 * from sending SKIP_WAITING, as a page of a build from before that message.
 * Returns the next worker's calls.
 */
async function handoverWithLostSkip(
  context: BrowserContext,
  testInfo: TestInfo,
  { pageAsks }: { readonly pageAsks: boolean },
): Promise<SkipCalls> {
  // The install of the next build may take long on a loaded runner.
  const handover = { timeout: 3 * SETTLE.timeout };
  test.setTimeout(handover.timeout + testInfo.timeout);
  let calls: SkipCalls | null = null;
  await withHost(async (host) => {
    const first = await openGame(context, host.url);
    await expectControlledBy(first, host.url);
    await first.close();

    // With a page that asks, the worker's own retries are lost too, so it
    // activates only through the page's message.
    serveBuild(
      host,
      withLostInstallSkip(await nextBuild(host, { missingScript: false }), pageAsks),
    );
    const page = await context.newPage();
    if (!pageAsks) {
      await page.addInitScript((type) => {
        // oxlint-disable-next-line typescript/unbound-method -- re-applied with the worker as `this`
        const post = ServiceWorker.prototype.postMessage;
        ServiceWorker.prototype.postMessage = function (this: ServiceWorker, ...args: unknown[]) {
          const data: unknown = args[0];
          if (typeof data === 'object' && data !== null && Reflect.get(data, 'type') === type) {
            return;
          }
          Reflect.apply(post, this, args);
        } as typeof ServiceWorker.prototype.postMessage;
      }, SKIP_WAITING);
    }
    await page.setViewportSize(VIEWPORT);
    const loads = countLoads(page);
    await page.goto(host.url);
    await expect(page.locator(NEXT_BUILD_MARKER)).toHaveCount(1, handover);
    await expectGameShown(page);
    expect(loads()).toBe(2);
    expect(await checkForUpdate(page)).toBe('none');
    // The worker in charge is the next build's, whose install's call was lost.
    const found = await Promise.all(
      context.serviceWorkers().map(async (worker) =>
        worker
          .evaluate((key): unknown => Reflect.get(globalThis, key), LOST_SKIP_CALLS)
          // The older build's worker may have stopped already.
          .catch(() => undefined),
      ),
    );
    const next = found.filter(isSkipCalls);
    expect(next).toHaveLength(1);
    calls = next[0] ?? null;
  });
  if (!calls) {
    throw new Error('the next worker reported no calls');
  }
  return calls;
}

/** The build the host serves now. */
async function currentBuild(host: TestHost): Promise<Omit<HostBuild, 'missing'>> {
  const [page, worker] = await Promise.all(
    ['index.html', 'sw.js'].map(async (path) => (await fetch(new URL(path, host.url))).text()),
  );
  return { page: page ?? '', worker: worker ?? '' };
}

/**
 * Files of the running build only: two named by their contents like the real
 * ones, and the sound index under the name older versions of the game used.
 */
const LATE_FILES: Readonly<Record<string, string>> = {
  'audio/e2e-late-0123456789ab.mp3': 'late sound of the running build',
  'assets/e2e-late-0a1b2c3d.json': '"late asset of the running build"',
  'audio/index.json': '"sound index of the running build"',
};
/** A file both builds have under the same name, with different contents. */
const UNHASHED = 'e2e-unhashed.json';

/** `build` with extra files in its precache list. */
function withFiles(build: HostBuild, files: Readonly<Record<string, string>>): HostBuild {
  const list = Object.entries(files).map(([path, body]) => ({ path, sha256: sha256(body) }));
  expect(build.worker).toContain('"files":[{');
  const worker = build.worker
    .replace('"files":[{', `"files":[${JSON.stringify(list).slice(1, -1)},{`)
    .replace(
      /"version":"[0-9a-f]+"/,
      `"version":"${sha256(build.worker + JSON.stringify(list)).slice(0, 16)}"`,
    );
  return { ...build, worker, files: { ...build.files, ...files } };
}

/**
 * A worker for the precache list in `worker` that behaves like the ones from
 * before page records: it keeps an install record but no page records, never
 * skips waiting, and answers everything from its own cache, else the network.
 */
function legacyWorker(worker: string): string {
  const list = /\{"version":"[0-9a-f]+","files":\[[^\]]*\]\}/.exec(worker)?.[0];
  if (!list) {
    throw new Error('sw.js has no precache list');
  }
  return `
    const { version, files } = ${list};
    const scope = self.registration.scope;
    const cacheName = 'naval-i-misia-' + version + ' ' + scope;
    const recordUrl = new URL('/naval-i-misia-installs/' + encodeURIComponent(cacheName), scope).href;
    self.addEventListener('install', (event) => event.waitUntil((async () => {
      const registry = await caches.open('${INSTALL_REGISTRY}');
      await registry.put(recordUrl, new Response(JSON.stringify({ started: Date.now(), tie: 0.5 })));
      const cache = await caches.open(cacheName);
      await Promise.all(files.map(async ({ path }) => {
        const response = await fetch(new URL(path, scope), { cache: 'reload' });
        if (!response.ok) throw new Error(path);
        await cache.put(new URL(path, scope).href, response);
      }));
    })()));
    self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
    self.addEventListener('fetch', (event) => {
      const url = event.request.mode === 'navigate' ? new URL('index.html', scope).href : event.request.url;
      event.respondWith(caches.open(cacheName)
        .then((cache) => cache.match(url))
        .then((cached) => cached || fetch(event.request)));
    });
  `;
}

/**
 * The page's controlling worker's answer to the build question
 * (`BUILD_QUESTION` in src/pwa/precache.ts), as the page asks it at start.
 */
async function askBuild(page: Page): Promise<unknown> {
  return page.evaluate(
    (question) =>
      new Promise<unknown>((resolve, reject) => {
        const controller = navigator.serviceWorker.controller;
        if (!controller) {
          reject(new Error('no controller'));
          return;
        }
        const channel = new MessageChannel();
        channel.port1.addEventListener('message', (event: MessageEvent<unknown>) => {
          const data: unknown = event.data;
          resolve(Reflect.get(Object(data), 'older'));
        });
        channel.port1.start();
        controller.postMessage({ type: question }, [channel.port2]);
      }),
    BUILD_QUESTION,
  );
}

/** The app's single cache and the URLs in it, sorted. */
function cachedEntries(page: Page): Promise<{ cache: string; urls: string[] }> {
  return page.evaluate(async () => {
    const names = (await caches.keys()).filter((name) => name.startsWith('naval-i-misia-'));
    if (names.length !== 1) {
      return { cache: '', urls: names };
    }
    const [cache = ''] = names;
    const urls = (await (await caches.open(cache)).keys()).map((request) => request.url);
    return { cache, urls: urls.toSorted() };
  });
}

/**
 * The outcome of the first install the page started: `activated` or
 * `redundant` (the install failed).
 */
function installOutcome(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const registration =
      (await navigator.serviceWorker.getRegistration()) ??
      (await navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' }));
    const worker = registration.installing ?? registration.waiting ?? registration.active;
    if (!worker) {
      return 'no worker';
    }
    return new Promise<string>((resolve) => {
      const settle = (): void => {
        if (worker.state === 'activated' || worker.state === 'redundant') {
          resolve(worker.state);
        }
      };
      worker.addEventListener('statechange', settle);
      settle();
    });
  });
}

/**
 * Starts the advertised release's worker now and waits for the outcome:
 * `activated` (a new worker verified the build and took over), `redundant`
 * (its install failed) or `none` (nothing new). Checks the registration
 * for `scope`, by default the one for the page's own URL.
 */
function checkForUpdate(page: Page, scope?: string): Promise<string> {
  return page.evaluate(async (target) => {
    const current = await navigator.serviceWorker.getRegistration(target);
    if (!current) {
      return 'no registration';
    }
    const before = current.active;
    const response = await fetch(new URL('version.json', current.scope), {
      cache: 'no-store',
    }).catch(() => null);
    const marker: unknown = response?.ok ? await response.json() : null;
    const version: unknown = marker === null ? null : Reflect.get(Object(marker), 'version');
    let registration = current;
    if (typeof version === 'string') {
      const script = new URL(`sw-${version}.js`, current.scope).href;
      if (before?.scriptURL === script) {
        await current.update().catch(() => undefined);
      } else {
        registration = await navigator.serviceWorker.register(script, {
          scope: current.scope,
          updateViaCache: 'none',
        });
      }
    } else {
      await current.update().catch(() => undefined);
    }
    const worker = registration.installing ?? registration.waiting;
    if (!worker) {
      return registration.active === before ? 'none' : 'activated';
    }
    return new Promise<string>((resolve) => {
      const settle = (): void => {
        if (worker.state === 'activated' || worker.state === 'redundant') {
          resolve(worker.state);
        }
      };
      worker.addEventListener('statechange', settle);
      settle();
    });
  }, scope);
}
