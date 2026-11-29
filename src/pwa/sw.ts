/**
 * Service worker: lets the game start offline after the first visit.
 *
 * - Install: precaches every file of this deploy (the list with each file's
 *   SHA-256 is injected by the build, see `pwaPlugin` in vite.config.ts) into
 *   a cache named after the registration scope and the deploy version. A file
 *   whose contents do not match its hash fails the install.
 * - Activate: deletes the caches of the same scope whose install started
 *   before its own (an install registry records the start of each) and takes
 *   control; later installs and deploys under other scopes are left alone.
 * - Page (app shell): a navigation to the deploy's entry URL (the scope root
 *   or its index.html) is answered from the precache, so the page always
 *   belongs to the same verified build as the cached files. Every other
 *   navigation goes to the network untouched.
 * - Other files: from this deploy's precache, else the network; a missing
 *   file of the build's list is stored again only if its contents match its
 *   hash, so only hash-verified files are ever cached. A storage error never
 *   breaks a request the network can answer (src/pwa/serve.ts). Range requests are
 *   answered from the cache (Safari media).
 *
 * Updates: the browser's update check fetches a new sw.js; the new worker
 * precaches and verifies the complete new build, then waits. It does not call
 * skipWaiting(): it takes over once no page of the old version is open (the
 * next start), so a running game never loses the files it was built with. Only precached files whose contents match their hash are ever stored,
 * and no request goes to another host.
 *
 * Built as a classic script (no imports at run time); the DOM lib does not
 * declare the worker scope, so the few members used are declared below.
 */
import {
  cacheName,
  deletableCaches,
  INSTALL_REGISTRY,
  installRecordUrl,
  parseInstallRecord,
  recordForRefill,
  type InstallRecord,
  PAGE_FILE,
  precacheFetchUrl,
  precacheUrl,
  type PrecacheManifest,
} from './precache';
import { routeRequest } from './route';
import { installBuild, installWithRecord, serveFile, servePage, type ServeContext } from './serve';

/** Replaced with the precache manifest by the build. */
declare const NAVAL_PRECACHE_MANIFEST: PrecacheManifest;

interface ExtendableEventLike extends Event {
  waitUntil(promise: Promise<unknown>): void;
}

interface FetchEventLike extends ExtendableEventLike {
  readonly request: Request;
  respondWith(response: Promise<Response>): void;
}

interface WorkerScope {
  readonly registration: ServiceWorkerRegistration;
  readonly clients: { claim(): Promise<void> };
  addEventListener(
    type: 'install' | 'activate',
    listener: (event: ExtendableEventLike) => void,
  ): void;
  addEventListener(type: 'fetch', listener: (event: FetchEventLike) => void): void;
}

function isWorkerScope(scope: unknown): scope is WorkerScope {
  return (
    typeof scope === 'object' && scope !== null && 'registration' in scope && 'clients' in scope
  );
}

function workerScope(): WorkerScope {
  const scope: unknown = globalThis;
  if (!isWorkerScope(scope)) {
    throw new Error('sw.js must run as a service worker');
  }
  return scope;
}

const worker = workerScope();
const PRECACHE = NAVAL_PRECACHE_MANIFEST;
/** Scoped, so other deploys on the same origin keep their own caches. */
const SCOPE = worker.registration.scope;
const CACHE = cacheName(SCOPE, PRECACHE.version);
/** This build's precached files by the URL they are stored under. */
const ENTRIES = new Map(PRECACHE.files.map((entry) => [precacheUrl(entry.path, SCOPE), entry]));
const PAGE_URL = precacheUrl(PAGE_FILE, SCOPE);

/** This version's key in the install registry. */
const RECORD_URL = installRecordUrl(CACHE, SCOPE);

/** Start of this worker instance's install, if it ran one (lost on restart). */
let ownInstall: InstallRecord | undefined;

function recordResponse(record: InstallRecord): Response {
  return new Response(JSON.stringify(record), {
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * Fetches every file of this deploy (the page from the scope URL), bypassing
 * the HTTP cache and refusing redirects, and checks it; only when every file
 * passed does it add the files missing from the cache (see `installBuild`).
 * Any failure rejects, which fails the install; the previous worker stays in
 * charge and its cache is never touched.
 *
 * At its start every install records when it started in the install
 * registry, also over an existing record, so activation knows which caches
 * are older (see `deletableCaches` and `installWithRecord`). A failed install
 * deletes its cache and its record only if it created them; otherwise it
 * puts the previous record back. The cache name is unique per worker script
 * (the build hashes the worker code into the version), so a cache of the
 * same name that already exists belongs to this very script; it is only
 * added to, never overwritten or deleted.
 */
async function precache(): Promise<void> {
  const created = !(await caches.has(CACHE));
  const registry = await caches.open(INSTALL_REGISTRY);
  ownInstall = { started: Date.now(), tie: Math.random() };
  await installWithRecord({
    created,
    fresh: ownInstall,
    slot: {
      read: async () => {
        const stored = await registry.match(RECORD_URL);
        return stored ? parseInstallRecord(await stored.text()) : null;
      },
      write: (record) => registry.put(RECORD_URL, recordResponse(record)),
      remove: async () => {
        await registry.delete(RECORD_URL);
      },
    },
    install: async () =>
      installBuild(
        PRECACHE.files.map((entry) => ({ entry, key: precacheUrl(entry.path, SCOPE) })),
        (entry) =>
          fetch(precacheFetchUrl(entry.path, SCOPE), {
            cache: 'reload',
            credentials: 'same-origin',
            redirect: 'error',
          }),
        await caches.open(CACHE),
      ),
    deleteCache: () => caches.delete(CACHE),
  });
}

/**
 * Writes this version's install record if it has none, after a refill (see
 * `recordForRefill`), so later versions can delete the rebuilt cache.
 */
async function recordCache(): Promise<void> {
  const registry = await caches.open(INSTALL_REGISTRY);
  const stored = await registry.match(RECORD_URL);
  const existing = stored ? parseInstallRecord(await stored.text()) : null;
  const record = recordForRefill(existing, ownInstall);
  if (record) {
    await registry.put(RECORD_URL, recordResponse(record));
  }
}

/**
 * Deletes the caches (and their records) of workers that started installing
 * before this one; caches of later installs and unrecorded caches stay.
 */
async function removeOlderCaches(): Promise<void> {
  const names = await caches.keys();
  const registry = await caches.open(INSTALL_REGISTRY);
  const records = new Map<string, InstallRecord>();
  await Promise.all(
    names.map(async (name) => {
      const stored = await registry.match(installRecordUrl(name, SCOPE));
      const record = stored ? parseInstallRecord(await stored.text()) : null;
      if (record) {
        records.set(name, record);
      }
    }),
  );
  await Promise.all(
    deletableCaches(CACHE, names, records).map(async (name) => {
      await caches.delete(name);
      await registry.delete(installRecordUrl(name, SCOPE));
    }),
  );
}

/** This version's cache and the network, for answering requests. */
const SERVE: ServeContext = {
  open: () => caches.open(CACHE),
  fetch: (request) => fetch(request),
  entries: ENTRIES,
  recordCache,
};

worker.addEventListener('install', (event) => {
  event.waitUntil(precache());
});

worker.addEventListener('activate', (event) => {
  event.waitUntil(removeOlderCaches().then(() => worker.clients.claim()));
});

worker.addEventListener('fetch', (event) => {
  const { request } = event;
  const route = routeRequest({
    url: request.url,
    method: request.method,
    mode: request.mode,
    scope: worker.registration.scope,
  });
  switch (route) {
    case 'pass':
      return;
    case 'page':
      event.respondWith(servePage(SERVE, request, PAGE_URL));
      return;
    case 'file':
      event.respondWith(serveFile(SERVE, request));
      return;
  }
});
