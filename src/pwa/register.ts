/**
 * Registers the service worker (src/pwa/sw.ts) in production builds only; the
 * dev server never gets one. Failures are silent apart from a console warning:
 * the game runs the same without it, only not offline.
 *
 * Every start, and every time the page becomes visible again, asks the
 * browser to check for a new sw.js. A new build installs in the background
 * and activates as soon as it is complete (a waiting worker is asked to:
 * `SKIP_WAITING`). If play has not begun
 * yet, the page then reloads once on its own into the new build; a game
 * in play is never reloaded and keeps the files of its own build until its
 * next reload or start (docs/pwa.md, see ./handover.ts).
 *
 * Imports only ./handover, which the worker does not import: a module shared
 * with the worker would become a chunk that the worker, a classic script,
 * cannot load.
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

/** `SERVICE_WORKER_FILE` in ./precache (not imported, see above). */
const SERVICE_WORKER_FILE = 'sw.js';

const session = (): Storage => window.sessionStorage;

/**
 * Set up at once, before the game can see a tap or a worker can take over.
 * `ownWorker` is the URL of this deploy's sw.js: only a change away from a
 * controller with that URL replaces an older build of this deploy. A page
 * under another deploy's scope (`/other/` inside the root deploy's) starts
 * out controlled by that deploy's worker; its own worker taking over is a
 * first install, nothing to reload for.
 */
function watchHandover(container: ServiceWorkerContainer, ownWorker: string): void {
  const autoReloaded = takeReloadMark(session);
  const isOwn = (): boolean => container.controller?.scriptURL === ownWorker;
  let controlled = isOwn();
  let reloading = false;

  const onInput = (event: Event): void => {
    if (reloading) {
      // The page is about to go: the game does not get this tap.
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
  const ask = (): void => {
    const controller = container.controller;
    if (reloading || !controller || !isOwn()) {
      return;
    }
    void askBuild(controller).then((answer) => {
      if (startedOnOlderBuild(answer) && container.controller === controller) {
        reloadIfAllowed(true);
      }
    });
  };

  container.addEventListener('controllerchange', () => {
    const replacedController = controlled;
    controlled = isOwn();
    reloadIfAllowed(replacedController);
    ask();
  });

  ask();
}

/** The worker's answer to `BUILD_QUESTION`; `null` without one in time. */
function askBuild(worker: ServiceWorker): Promise<unknown> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = window.setTimeout(() => {
      resolve(null);
    }, ANSWER_TIMEOUT);
    channel.port1.addEventListener('message', (event: MessageEvent<unknown>) => {
      window.clearTimeout(timer);
      resolve(event.data);
    });
    channel.port1.start();
    try {
      // The build's only game script: its name carries a hash of its content.
      worker.postMessage({ type: BUILD_QUESTION, script: import.meta.url }, [channel.port2]);
    } catch {
      window.clearTimeout(timer);
      resolve(null);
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
function askWaitingToActivate(registration: ServiceWorkerRegistration): void {
  const asked = new WeakSet<ServiceWorker>();
  const ask = (): void => {
    // `?? null`: a partial registration may lack the slot altogether.
    const waiting = registration.waiting ?? null;
    if (!waiting || asked.has(waiting)) {
      return;
    }
    asked.add(waiting);
    postSkipWaiting(waiting);
    window.setTimeout(() => {
      if (registration.waiting === waiting) {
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
  ask();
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
    typeof Reflect.get(value, 'update') === 'function'
  );
}

async function register(base: string): Promise<ServiceWorkerRegistration | null> {
  let registration: unknown;
  try {
    registration = await navigator.serviceWorker.register(`${base}${SERVICE_WORKER_FILE}`, {
      scope: base,
      updateViaCache: 'none',
    });
  } catch (error: unknown) {
    console.warn('Service worker registration failed', error);
    return null;
  }
  if (!isUsableRegistration(registration)) {
    // Nothing to watch or update: the game runs the same, only not offline.
    return null;
  }
  askWaitingToActivate(registration);
  await checkForUpdate(registration);
  return registration;
}

/**
 * Asks the browser for a new sw.js, unless a first install is already
 * running. Fails when offline, which is normal for a game started from the
 * home screen.
 */
async function checkForUpdate(registration: ServiceWorkerRegistration): Promise<void> {
  if (registration.active) {
    await registration.update().catch(() => undefined);
  }
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const base = import.meta.env.BASE_URL;
  watchHandover(
    navigator.serviceWorker,
    new URL(`${base}${SERVICE_WORKER_FILE}`, window.location.href).href,
  );
  window.addEventListener('load', () => {
    void register(base).then((registration) => {
      if (!registration) {
        return;
      }
      // A home-screen app often resumes instead of starting again.
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          void checkForUpdate(registration);
        }
      });
    });
  });
}
