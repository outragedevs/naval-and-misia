/**
 * Registers the service worker (src/pwa/sw.ts) in production builds only; the
 * dev server never gets one. Failures are silent apart from a console warning:
 * the game runs the same without it, only not offline.
 *
 * A returning page checks the release marker before it starts gameplay.
 * When a new build is available, the worker verifies it before taking
 * over and the page reloads once. Slow or failed checks leave the cached
 * game playable. A game in play keeps the files of its own build.
 *
 * The classic worker imports neither of these page modules.
 */
import {
  ANSWER_TIMEOUT,
  beginPlay,
  BUILD_QUESTION,
  hasPlayBegun,
  HELD_EVENTS,
  PLAY_EVENTS,
  reloadsForNewBuild,
  setReloadMark,
  SKIP_WAITING,
  SKIP_WAITING_RETRY,
  startedOnOlderBuild,
  takeReloadMark,
} from './handover';
import {
  isOwnWorker,
  parseVersion,
  SERVICE_WORKER_FILE,
  VERSION_FILE,
  versionedWorkerFile,
} from './release';

/** How long to wait for the small release marker on an unresponsive connection. */
const MARKER_TIMEOUT = 3_000;
/** How long a returning page waits for a verified new build before opening the cached game. */
const STARTUP_TIMEOUT = 20_000;
/** Avoid flashing the splash for a fast release check. */
const SPLASH_DELAY = 300;

const session = (): Storage => window.sessionStorage;

/**
 * Set up before the game can see a tap or a worker can take over. When this
 * deploy already controls the page, keep early taps from starting old play
 * before the release check has finished. A page under another deploy's
 * scope has no build of its own to replace when its first worker claims it.
 */
function watchHandover(container: ServiceWorkerContainer, base: URL) {
  const autoReloaded = takeReloadMark(session);
  let previous = container.controller;
  const waitOnStartup = isOwnWorker(previous, base) && !autoReloaded;
  let starting = waitOnStartup;
  let reloading = false;
  const answers = new WeakMap<ServiceWorker, Promise<unknown>>();
  const versions = new WeakMap<ServiceWorker, string>();

  const readBuild = (controller: ServiceWorker): Promise<unknown> => {
    let answer = answers.get(controller);
    if (!answer) {
      answer = askBuild(controller).then((value) => {
        const version = parseVersion(value);
        if (version) {
          versions.set(controller, version);
        }
        return value;
      });
      answers.set(controller, answer);
    }
    return answer;
  };

  const onInput = (event: Event): void => {
    if (starting || reloading) {
      event.stopImmediatePropagation();
      return;
    }
    if (event.isTrusted && PLAY_EVENTS.includes(event.type)) {
      beginPlay();
    }
  };
  for (const type of HELD_EVENTS) {
    window.addEventListener(type, onInput, { capture: true });
  }

  const reloadIfAllowed = (replacedController: boolean): void => {
    if (
      reloadsForNewBuild({
        replacedController,
        playBegun: hasPlayBegun(),
        autoReloaded,
        reloading,
      }) &&
      setReloadMark(session)
    ) {
      reloading = true;
      window.location.reload();
    }
  };

  // Tells the worker which build this page runs, in case it has no record of
  // the page (see `recordByScript` in ./sw.ts). And a newer worker may have
  // taken the page over before this script ran (its HTML came from the older
  // build, the update finished meanwhile): no `controllerchange` reaches the
  // page then. Its worker knows.
  const ask = (): Promise<unknown> => {
    const controller = container.controller;
    if (reloading || !controller || !isOwnWorker(controller, base)) {
      return Promise.resolve(null);
    }
    return readBuild(controller).then((answer) => {
      if (startedOnOlderBuild(answer) && container.controller === controller) {
        reloadIfAllowed(true);
      }
      return answer;
    });
  };

  const noticeController = (): void => {
    const current = container.controller;
    if (previous === current) {
      return;
    }
    const previousVersion = previous ? versions.get(previous) : undefined;
    const sameBuild =
      previousVersion &&
      current?.scriptURL === new URL(versionedWorkerFile(previousVersion), base).href;
    reloadIfAllowed(!sameBuild && isOwnWorker(previous, base) && isOwnWorker(current, base));
    previous = current;
    void ask();
  };
  container.addEventListener('controllerchange', noticeController);

  return {
    waitOnStartup,
    initialAnswer: ask(),
    readBuild,
    finish(startGame: () => void): void {
      // The new controller can be visible before WebKit dispatches its event.
      noticeController();
      starting = false;
      if (!reloading) {
        startGame();
      }
    },
  };
}

/** The worker's answer to `BUILD_QUESTION`; `null` without one in time. */
function askBuild(worker: ServiceWorker): Promise<unknown> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const finish = (answer: unknown): void => {
      window.clearTimeout(timer);
      channel.port1.close();
      resolve(answer);
    };
    const timer = window.setTimeout(() => finish(null), ANSWER_TIMEOUT);
    channel.port1.addEventListener('message', (event: MessageEvent<unknown>) => finish(event.data));
    channel.port1.start();
    try {
      // The build's only game script: its name carries a hash of its content.
      worker.postMessage({ type: BUILD_QUESTION, script: import.meta.url }, [channel.port2]);
    } catch {
      finish(null);
    }
  });
}

/**
 * Asks every worker of this registration that is waiting to activate: one
 * waiting at the start, and each new one once its install has finished. The
 * worker skips waiting by itself at the end of its install, but Chromium
 * sometimes loses that call under load; the new build would then wait until
 * every page of the older one has closed, and an untouched page would not
 * reload into it in this visit. Asked once more after `SKIP_WAITING_RETRY`
 * if it is still waiting. Harmless when the worker has activated already.
 */
function askWaitingToActivate(
  registration: ServiceWorkerRegistration,
  expectedUrl: () => string | undefined,
): () => void {
  const asked = new WeakSet<ServiceWorker>();
  const ask = (): void => {
    // `?? null`: a partial registration may lack the slot altogether.
    const waiting = registration.waiting ?? null;
    if (!waiting || waiting.scriptURL !== expectedUrl() || asked.has(waiting)) {
      return;
    }
    asked.add(waiting);
    postSkipWaiting(waiting);
    window.setTimeout(() => {
      if (registration.waiting === waiting && waiting.scriptURL === expectedUrl()) {
        postSkipWaiting(waiting);
      }
    }, SKIP_WAITING_RETRY);
  };
  const watch = (worker: ServiceWorker | null | undefined): void => {
    if (typeof worker?.addEventListener !== 'function') {
      return;
    }
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed') {
        ask();
      }
    });
  };
  watch(registration.installing);
  registration.addEventListener('updatefound', () => {
    watch(registration.installing);
  });
  return ask;
}

function postSkipWaiting(worker: ServiceWorker): void {
  try {
    // A worker's postMessage takes a transfer list, not a target origin.
    worker.postMessage({ type: SKIP_WAITING }, []);
  } catch {
    // A worker that has gone (redundant) needs nothing.
  }
}

/**
 * Whether `register()` gave a registration this module can use. A browser or
 * a test harness that blocks workers may resolve it with nothing (Playwright's
 * `serviceWorkers: 'block'` resolves `undefined`) or with a partial object.
 */
function isUsableRegistration(value: unknown): value is ServiceWorkerRegistration {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'addEventListener') === 'function' &&
    typeof Reflect.get(value, 'removeEventListener') === 'function'
  );
}

async function register(
  container: ServiceWorkerContainer,
  base: URL,
  script: string,
): Promise<ServiceWorkerRegistration | null> {
  let registration: unknown;
  try {
    registration = await container.register(script, {
      scope: base.href,
      updateViaCache: 'none',
    });
  } catch (error: unknown) {
    console.warn('Service worker registration failed', error);
    return null;
  }
  return isUsableRegistration(registration) ? registration : null;
}

/**
 * Ask the origin for the release pointer instead of the worker at a fixed
 * URL: a CDN may still serve an old sw.js even with updateViaCache set to
 * 'none'. The nonce also bypasses shared HTTP caches for the marker.
 */
async function latestVersion(base: URL): Promise<string | null> {
  const address = new URL(VERSION_FILE, base);
  address.searchParams.set('check', `${Date.now()}-${Math.random()}`);
  const abort = new AbortController();
  const timer = window.setTimeout(() => abort.abort(), MARKER_TIMEOUT);
  try {
    const response = await fetch(address, {
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'error',
      signal: abort.signal,
    });
    return response.ok ? parseVersion(await response.json()) : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

function workerFor(
  registration: ServiceWorkerRegistration,
  url: string,
): ServiceWorker | undefined {
  return [registration.installing, registration.waiting, registration.active].find(
    (worker): worker is ServiceWorker => worker?.scriptURL === url,
  );
}

interface ReleaseInstall {
  readonly url: string;
  readonly registration: ServiceWorkerRegistration;
}

function waitForController(
  container: ServiceWorkerContainer,
  { url, registration }: ReleaseInstall,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve) => {
    let worker: ServiceWorker | undefined;
    const finish = (): void => {
      worker?.removeEventListener('statechange', check);
      registration.removeEventListener('updatefound', check);
      container.removeEventListener('controllerchange', check);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const check = (): void => {
      if (container.controller?.scriptURL === url || worker?.state === 'redundant') {
        finish();
        return;
      }
      const candidate = workerFor(registration, url);
      if (candidate && candidate !== worker) {
        worker?.removeEventListener('statechange', check);
        worker = candidate;
        worker.addEventListener('statechange', check);
      }
    };
    if (signal.aborted) {
      finish();
      return;
    }
    registration.addEventListener('updatefound', check);
    container.addEventListener('controllerchange', check);
    signal.addEventListener('abort', finish);
    check();
  });
}

/** Starts gameplay after checking a previously installed game for a newer release. */
export function startWithLatestBuild(startGame: () => void, showSplash: () => void): void {
  let container: ServiceWorkerContainer | undefined;
  if (import.meta.env.PROD) {
    try {
      container = navigator.serviceWorker;
    } catch {
      // Some browser contexts expose the property but deny access to it.
    }
  }
  if (!container) {
    startGame();
    return;
  }
  const base = new URL(import.meta.env.BASE_URL, window.location.href);
  if (base.origin !== window.location.origin) {
    startGame();
    return;
  }
  const legacy = new URL(SERVICE_WORKER_FILE, base).href;
  const handover = watchHandover(container, base);
  const watched = new WeakMap<ServiceWorkerRegistration, () => void>();
  let announced: string | undefined;
  const watch = (registration: ServiceWorkerRegistration | null): void => {
    if (!registration) {
      return;
    }
    let ask = watched.get(registration);
    if (!ask) {
      ask = askWaitingToActivate(registration, () => announced);
      watched.set(registration, ask);
    }
    ask();
  };

  const findRelease = async (): Promise<ReleaseInstall | null> => {
    if (!navigator.onLine) {
      return null;
    }
    const version = await latestVersion(base);
    if (!version) {
      announced = undefined;
      return null;
    }
    const existing = await container.getRegistration(base.href);
    // getRegistration can return a registration of the origin root when
    // the page is a new deploy inside it.
    const own = existing?.scope === base.href ? existing : null;
    const legacyWorker = own?.active?.scriptURL === legacy ? own.active : null;
    const legacyAnswer = legacyWorker ? await handover.readBuild(legacyWorker) : null;
    const url = new URL(versionedWorkerFile(version), base).href;
    announced = url;
    watch(own);
    // A matching active worker is not enough when another release is about to replace it.
    const newest = own?.installing ?? own?.waiting ?? own?.active;
    const registration =
      own && newest?.scriptURL === url ? own : await register(container, base, url);
    watch(registration);
    // Pin an already-installed version without holding up gameplay.
    if (container.controller === legacyWorker && parseVersion(legacyAnswer) === version) {
      return null;
    }
    return registration ? { url, registration } : null;
  };

  let checking: Promise<ReleaseInstall | null> | null = null;
  const check = (): Promise<ReleaseInstall | null> => {
    checking ??= findRelease()
      .catch(() => null)
      .finally(() => {
        checking = null;
      });
    return checking;
  };
  // A home-screen app often resumes the existing page instead of opening it again.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void check();
    }
  });
  const requested = check();
  if (!handover.waitOnStartup || !navigator.onLine) {
    handover.finish(startGame);
    return;
  }
  const limit = new AbortController();
  const timer = window.setTimeout(() => limit.abort(), STARTUP_TIMEOUT);
  const splash = window.setTimeout(showSplash, SPLASH_DELAY);
  const ready = Promise.all([
    handover.initialAnswer,
    requested.then((install) => install && waitForController(container, install, limit.signal)),
  ]);
  const fallback = new Promise<void>((resolve) =>
    limit.signal.addEventListener('abort', () => resolve(), { once: true }),
  );
  void Promise.race([ready, fallback]).then(() => {
    window.clearTimeout(timer);
    window.clearTimeout(splash);
    handover.finish(startGame);
  });
}
