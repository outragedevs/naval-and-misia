import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';
import { E2E_OUT_DIR, SUB_PATH } from '../playwright.config';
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
 * The probes are the wall and Naval's torso from smoke.spec.ts.
 */
const VIEWPORT = { width: 1280, height: 800 };
const toView = (x: number, y: number) => ({ x: (x - 360) / 1280, y: (y - 100) / 800 });
const WALL = { at: toView(420, 430), color: rgb(0xf1dfbd) };
const NAVAL = { at: toView(710, 700), color: rgb(0x998678) };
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

/** Waits until the room with Naval is drawn. */
async function expectGameShown(page: Page): Promise<void> {
  const canvas = page.locator('#game canvas');
  await expect(canvas).toHaveCount(1, SETTLE);
  await expect
    .poll(async () => {
      const [wall, naval] = await samplePixels(page, canvas, [WALL.at, NAVAL.at]);
      return wall && naval
        ? Math.max(colorDistance(wall, WALL.color), colorDistance(naval, NAVAL.color))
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

/**
 * The exported files of the cues a tap on Naval plays, read from the build's
 * `audio/index.json`; null when the build has no sound export. A host that
 * answers a missing index with its HTML fallback (status 200) has no export:
 * only a JSON index with cues counts.
 */
async function navalVoiceFiles(page: Page): Promise<string[] | null> {
  return page.evaluate(async (pool) => {
    const response = await fetch('./audio/index.json');
    if (!response.ok || !(response.headers.get('content-type') ?? '').includes('json')) {
      return null;
    }
    let index: unknown;
    try {
      index = await response.json();
    } catch {
      return null;
    }
    const cues = typeof index === 'object' && index !== null && 'cues' in index ? index.cues : null;
    if (typeof cues !== 'object' || cues === null) {
      return null;
    }
    const byId = new Map<string, unknown>(Object.entries(cues));
    const files: string[] = [];
    for (const id of pool) {
      const cue = byId.get(id);
      const variants =
        typeof cue === 'object' && cue !== null && 'variants' in cue && Array.isArray(cue.variants)
          ? (cue.variants as unknown[])
          : [];
      for (const variant of variants) {
        if (typeof variant === 'object' && variant !== null && 'file' in variant) {
          files.push(String(variant.file));
        }
      }
    }
    return files;
  }, NAVAL_VOICE);
}

test('plays the exported sound offline from the worker cache', async ({
  page,
  context,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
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

  // The first tap starts audio, and a tap on Naval plays his voice.
  const canvas = page.locator('#game canvas');
  const box = await canvas.boundingBox();
  if (!box) {
    throw new Error('no canvas');
  }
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
  expect(audio.some((entry) => entry.url.endsWith('/audio/index.json'))).toBe(true);
  expect(
    (files ?? []).some((name) => audio.some((entry) => entry.url.endsWith(`/audio/${name}`))),
  ).toBe(true);
  expect(audio.filter((entry) => !entry.fromWorker || entry.status !== 200)).toEqual([]);
});

/** Waits until a page's controlling worker is the one registered for `scope`. */
async function expectControlledBy(page: Page, scope: string): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const controller = navigator.serviceWorker.controller;
          return controller?.state === 'activated' ? controller.scriptURL : 'none';
        }),
      SETTLE,
    )
    .toBe(new URL('sw.js', scope).href);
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
  // root deploy's cache alone.
  await page.goto(SUB_PATH);
  await expectGameShown(page);
  await expectControlledBy(page, subScope);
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
    await page.reload();
    await expectGameShown(page);
    await expect(page.locator(NEXT_BUILD_MARKER)).toHaveCount(0);

    // The next worker cannot verify the complete build, so it never installs.
    expect(await checkForUpdate(page)).toBe('redundant');
    await page.close();
    const reopened = await page.context().newPage();
    await reopened.setViewportSize(VIEWPORT);
    await reopened.goto(host.url);
    await expectGameShown(reopened);
    await expect(reopened.locator(NEXT_BUILD_MARKER)).toHaveCount(0);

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
    const worker = await (await fetch(new URL('sw.js', host.url))).text();
    expect(worker).toMatch(precacheEntry('index.html'));
    host.replace(
      '/sw.js',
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

test('a new build takes over when the page is opened again', async ({ context }, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  await withHost(async (host) => {
    const open = async (): Promise<Page> => {
      const page = await context.newPage();
      await page.setViewportSize(VIEWPORT);
      await page.goto(host.url);
      await expectGameShown(page);
      return page;
    };
    // Start 1: the current build installs.
    const first = await open();
    await expectControlledBy(first, host.url);
    await first.close();

    // The next build is deployed while no page is open.
    serveBuild(host, await nextBuild(host, { missingScript: false }));

    // Start 2: still the cached build; the update check installs the next one,
    // which waits while this page is open.
    const second = await open();
    await expect(second.locator(NEXT_BUILD_MARKER)).toHaveCount(0);
    expect(await checkForUpdate(second)).toBe('installed');
    await second.close();
    // Closing the last page activates the waiting worker. Chromium does that
    // shortly after the tab is gone; a page reopened within that moment
    // would still be a client of the old worker (see docs/pwa.md).
    await expectWaitingActivated(context, host.url);

    // Start 3, after every page was closed: the next build is in charge.
    const third = await open();
    await expect(third.locator(NEXT_BUILD_MARKER)).toHaveCount(1);
    expect(await checkForUpdate(third)).toBe('none');
    // The next build's activation deleted the older build's cache (it started
    // installing before) and kept its own; the registry holds only its record.
    expect(await appCaches(third)).toHaveLength(1);
    expect(await installRecords(third)).toHaveLength(1);
  });
});

test('a new build takes over on the next cold start of the browser', async ({
  playwright,
}, testInfo) => {
  skipUnlessWebgl(testInfo.project.metadata);
  // A persistent profile closed and launched again, like an installed app
  // that is closed and started from the home screen.
  const profile = mkdtempSync(join(tmpdir(), 'naval-pwa-profile-'));
  try {
    await withHost(async (host) => {
      const start = async (check: (page: Page) => Promise<void>): Promise<void> => {
        const browser = await playwright.chromium.launchPersistentContext(profile, {
          viewport: VIEWPORT,
        });
        try {
          const page = browser.pages()[0] ?? (await browser.newPage());
          await page.goto(host.url);
          await expectGameShown(page);
          await check(page);
        } finally {
          await browser.close();
        }
      };
      // Start 1: the current build installs.
      await start((page) => expectControlledBy(page, host.url));
      // The next build is deployed while the app is closed.
      serveBuild(host, await nextBuild(host, { missingScript: false }));
      // Start 2: the cached build starts; the next one installs and waits.
      await start(async (page) => {
        await expect(page.locator(NEXT_BUILD_MARKER)).toHaveCount(0);
        expect(await checkForUpdate(page)).toBe('installed');
      });
      // Start 3: the next build is in charge.
      await start(async (page) => {
        await expect(page.locator(NEXT_BUILD_MARKER)).toHaveCount(1);
      });
    });
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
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

/** Marks the page of the next build (see `nextBuild`); never on screen. */
const NEXT_BUILD_MARKER = 'meta[name="naval-e2e-build"]';

/** The next build: a changed page and its worker. */
interface HostBuild {
  readonly page: string;
  readonly worker: string;
  /** Path of a file the page needs that the host does not have yet. */
  readonly missing: string | null;
}

/** Whether a URL is an entry URL of the root deploy. */
function isRootEntry(url: URL): boolean {
  return url.pathname === '/' || url.pathname === '/index.html';
}

/** Matches one entry of the precache list injected into sw.js. */
const precacheEntry = (path: string): RegExp =>
  new RegExp(`\\{"path":"${path.replaceAll('.', '\\.')}","sha256":"[0-9a-f]+"\\}`);

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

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
 * have), and sw.js gets the new page hash, the new script path and a new
 * version in its precache list, as the build would write them.
 */
async function nextBuild(
  host: TestHost,
  { missingScript }: { missingScript: boolean },
): Promise<HostBuild> {
  const fetchText = async (path: string): Promise<string> => {
    const response = await fetch(new URL(path, host.url));
    expect(response.status, path).toBe(200);
    return response.text();
  };
  const [page, worker] = await Promise.all([fetchText('index.html'), fetchText('sw.js')]);
  const script = /src="\/(assets\/index-[^"]+\.js)"/.exec(page)?.[1];
  if (!script) {
    throw new Error('index.html has no game script');
  }
  const missing = missingScript ? 'assets/index-next-rollout.js' : null;
  let nextPage = page.replace('<head>', '<head><meta name="naval-e2e-build" content="next">');
  if (missing) {
    nextPage = nextPage.replace(`/${script}`, `/${missing}`);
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
  return { page: nextPage, worker: nextWorker, missing };
}

/** Makes `host` serve `build` from now on (the missing file answers 404). */
function serveBuild(host: TestHost, build: HostBuild): void {
  host.replace('/', build.page);
  host.replace('/index.html', build.page);
  host.replace('/sw.js', build.worker);
  if (build.missing) {
    host.replace(`/${build.missing}`, null);
  }
}

/**
 * Waits until the registration for `scope` has no waiting or installing worker
 * and an activated one, as the context's running service workers see it.
 */
async function expectWaitingActivated(context: BrowserContext, scope: string): Promise<void> {
  await expect
    .poll(async () => {
      const workers = context.serviceWorkers().filter((worker) => worker.url().startsWith(scope));
      const states = await Promise.all(
        workers.map((worker) =>
          worker
            .evaluate(() => {
              const self: unknown = globalThis;
              if (
                typeof self !== 'object' ||
                self === null ||
                !('registration' in self) ||
                !(self.registration instanceof ServiceWorkerRegistration)
              ) {
                return 'not a service worker';
              }
              const { active, waiting, installing } = self.registration;
              return waiting === null && installing === null
                ? (active?.state ?? 'none')
                : 'waiting';
            })
            .catch(() => 'stopped'),
        ),
      );
      return states.includes('activated');
    }, SETTLE)
    .toBe(true);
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
 * Asks the browser to check for a new sw.js now and waits for the outcome:
 * `installed` (a new worker verified the build and waits), `redundant` (its
 * install failed) or `none` (nothing new).
 */
function checkForUpdate(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) {
      return 'no registration';
    }
    await registration.update().catch(() => undefined);
    const worker = registration.installing;
    if (!worker) {
      return registration.waiting ? 'installed' : 'none';
    }
    return new Promise<string>((resolve) => {
      const settle = (): void => {
        if (worker.state === 'installed' || worker.state === 'redundant') {
          resolve(worker.state);
        }
      };
      worker.addEventListener('statechange', settle);
      settle();
    });
  });
}
