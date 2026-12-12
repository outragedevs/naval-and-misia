/**
 * Decides how the service worker answers a request. Pure, so it can be unit
 * tested without a browser.
 */
import { PAGE_FILE, SERVICE_WORKER_FILE, VERSION_FILE, type PrecacheEntry } from './precache';

export { PAGE_FILE };

/**
 * - `page`: a navigation to one of the deploy's entry URLs (see
 *   `isEntryPath`); answered with the precached page of the same build as
 *   the precached files, never from the network race of a rollout.
 * - `file`: any other file inside the scope; served from this deploy's
 *   precache when it is there, else from the network without storing it. Only
 *   precached, hash-verified files are ever in the cache.
 * - `pass`: not handled; the browser fetches it as if there were no worker.
 *   Every navigation that is not an entry URL (redirects, other deploys under
 *   this scope, missing pages) goes this way, untouched.
 */
export type Route = 'page' | 'file' | 'pass';

export interface RouteInput {
  readonly url: string;
  readonly method: string;
  readonly mode: string;
  /** The service worker registration scope, e.g. `https://host/base/`. */
  readonly scope: string;
}

/** Path of `url` relative to `scope`, or `null` when it lies outside it. */
export function scopePath(url: string, scope: string): string | null {
  const target = new URL(url);
  const root = new URL(scope);
  if (target.origin !== root.origin || !target.pathname.startsWith(root.pathname)) {
    return null;
  }
  return target.pathname.slice(root.pathname.length);
}

/**
 * Whether a path inside the scope (query string already dropped) is an entry
 * URL of the deploy: the scope root itself or its `index.html`. Nothing else
 * is ever answered with the cached page, so a root deploy's worker cannot
 * show the game for another deploy's path or a missing page.
 */
export function isEntryPath(path: string): boolean {
  return path === '' || path === PAGE_FILE;
}

export function routeRequest({ url, method, mode, scope }: RouteInput): Route {
  // Only same-origin GETs inside the scope; never other hosts.
  if (method !== 'GET') {
    return 'pass';
  }
  const path = scopePath(url, scope);
  if (path === null) {
    return 'pass';
  }
  if (mode === 'navigate') {
    return isEntryPath(path) ? 'page' : 'pass';
  }
  if (path === SERVICE_WORKER_FILE || path === VERSION_FILE) {
    return 'pass';
  }
  return 'file';
}

/** Whether a response may be stored: a complete, same-origin, unredirected 200. */
export function isCacheable(response: Pick<Response, 'status' | 'type' | 'redirected'>): boolean {
  return response.status === 200 && response.type === 'basic' && !response.redirected;
}

/**
 * Whether a network answer for a precached file that is missing from the
 * cache (evicted, or the cache was cleared) may be stored again: only a
 * cacheable response whose contents match this build's hash. Anything else,
 * such as the same file of a newer deploy, is served but never stored, so
 * this version's cache never mixes in files of another version.
 */
export function canRefill(
  entry: PrecacheEntry,
  response: Pick<Response, 'status' | 'type' | 'redirected'>,
  actualSha256: string,
): boolean {
  return isCacheable(response) && actualSha256 === entry.sha256;
}
