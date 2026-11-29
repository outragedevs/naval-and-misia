/**
 * Registers the service worker (src/pwa/sw.ts) in production builds only; the
 * dev server never gets one. Failures are silent apart from a console warning:
 * the game runs the same without it, only not offline.
 *
 * Every start also asks the browser to check for a new sw.js. A new build then
 * installs in the background and takes over on the next start (docs/pwa.md).
 */

/**
 * `SERVICE_WORKER_FILE` in ./precache. Not imported: a module shared with the
 * page would become a chunk that the worker, a classic script, cannot load.
 */
const SERVICE_WORKER_FILE = 'sw.js';

async function register(base: string): Promise<void> {
  let registration: ServiceWorkerRegistration;
  try {
    registration = await navigator.serviceWorker.register(`${base}${SERVICE_WORKER_FILE}`, {
      scope: base,
      updateViaCache: 'none',
    });
  } catch (error: unknown) {
    console.warn('Service worker registration failed', error);
    return;
  }
  // A first install is already running; otherwise check for a new build. Fails
  // when offline, which is normal for a game started from the home screen.
  if (registration.active) {
    await registration.update().catch(() => undefined);
  }
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const base = import.meta.env.BASE_URL;
  window.addEventListener('load', () => {
    void register(base);
  });
}
