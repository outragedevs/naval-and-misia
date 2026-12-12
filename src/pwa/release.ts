/**
 * The release marker and script URLs used by the build and the page. The
 * classic worker has no imports from the page bundle.
 */
export const VERSION_FILE = 'version.json';
export const SERVICE_WORKER_FILE = 'sw.js';

const VERSION = /^[0-9a-f]{16}$/;

export function parseVersion(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const version: unknown = Reflect.get(value, 'version');
  return typeof version === 'string' && VERSION.test(version) ? version : null;
}

export function versionedWorkerFile(version: string): string {
  return `sw-${version}.js`;
}

export function isOwnWorker(worker: Pick<ServiceWorker, 'scriptURL'> | null, base: URL): boolean {
  if (!worker) {
    return false;
  }
  const url = new URL(worker.scriptURL);
  return (
    url.origin === base.origin &&
    !url.search &&
    !url.hash &&
    (url.pathname === `${base.pathname}${SERVICE_WORKER_FILE}` ||
      (url.pathname.startsWith(base.pathname) &&
        /^sw-[0-9a-f]{16}\.js$/.test(url.pathname.slice(base.pathname.length))))
  );
}
