/**
 * Service worker: lets the game start offline after the first visit.
 *
 * - Install: precaches every file of this deploy (the list with each file's
 *   SHA-256 is injected by the build, see `pwaPlugin` in vite.config.ts) into
 *   a cache named after the registration scope and the deploy version. A file
 *   whose contents do not match its hash fails the install.
 * - Activate: right after a successful install (skipWaiting, called again
 *   while it still waits: `SKIP_WAITING_RETRIES`), and when a page of the
 *   origin asks a waiting worker to (`SKIP_WAITING`). Takes
 *   control of uncontrolled pages and deletes old caches, always keeping the
 *   previous build and every cache an open page may use.
 * - Page (app shell): a navigation to the deploy's entry URL (the scope root
 *   or its index.html) is answered from the precache, so the page always
 *   belongs to the same verified build as the cached files; before it is
 *   answered, the new page is recorded as a page of this build (a client
 *   registry); a page that could not be recorded says itself what it runs.
 *   Every other navigation goes to the network untouched.
 * - Other files: from this deploy's precache, else the network; for a page of
 *   an older build (or an unknown one), from the cache its record names, then
 *   by URL from the other caches, then from this deploy's. A missing file of
 *   this build's list is stored again only if its contents match its hash, so
 *   only hash-verified files are ever cached. A storage error never
 *   breaks a request the network can answer (src/pwa/serve.ts). Range
 *   requests are answered from the cache (Safari media).
 *
 * Updates: the page registers the worker script named by the release marker;
 * the worker precaches and verifies the complete build, then activates. If
 * the browser loses that skipWaiting, the page asks again (`SKIP_WAITING`).
 * A running game keeps the files it was built with; a page that has not been
 * touched yet reloads into the new build (src/pwa/register.ts).
 * Only precached files whose contents match their hash are ever stored, and
 * no request goes to another host.
 *
 * Built as a classic script (no imports at run time); the DOM lib does not
 * declare the worker scope, so the few members used are declared below.
 */
import {
  type BuildAnswer,
  cacheName,
  cacheScope,
  cleanupPlan,
  CLIENT_REGISTRY,
  clientIdOf,
  clientRecordUrl,
  type ClientRecord,
  INSTALL_REGISTRY,
  installRecordUrl,
  isSkipWaitingRequest,
  parseBuildQuestion,
  parsePageRecord,
  parseInstallRecord,
  recordedBuild,
  recordForRefill,
  type InstallRecord,
  PAGE_FILE,
  SERVICE_WORKER_FILE,
  precacheFetchUrl,
  precacheUrl,
  type PrecacheManifest,
  SKIP_WAITING_INSTALL_PAUSE,
  SKIP_WAITING_RETRIES,
  VERSION_FILE,
} from './precache';
import { isEntryPath, routeRequest, scopePath } from './route';
import {
  installBuild,
  installWithRecord,
  firstOf,
  pageBuilds,
  readTwice,
  serveFile,
  servePage,
  type ServeContext,
} from './serve';

/** Replaced with the precache manifest by the build. */
declare const NAVAL_PRECACHE_MANIFEST: PrecacheManifest;

interface ExtendableEventLike extends Event {
  waitUntil(promise: Promise<unknown>): void;
}

interface FetchEventLike extends ExtendableEventLike {
  readonly request: Request;
  /** The page (or worker) that sent the request; empty for navigations. */
  readonly clientId: string;
  /** For a navigation, the id of the page it creates (not in Safari 15). */
  readonly resultingClientId?: string;
  respondWith(response: Promise<Response>): void;
}

interface ClientsLike {
  claim(): Promise<void>;
  matchAll(options?: {
    includeUncontrolled?: boolean;
    type?: 'window' | 'worker' | 'sharedworker' | 'all';
  }): Promise<readonly { readonly id: string; readonly url: string }[]>;
}

interface WorkerScope {
  readonly location: { readonly href: string };
  readonly registration: ServiceWorkerRegistration;
  readonly clients: ClientsLike;
  /** This worker itself; not in every browser (Safari before 16.4, say). */
  readonly serviceWorker?: { readonly state: string };
  skipWaiting(): Promise<void>;
  addEventListener(
    type: 'install' | 'activate',
    listener: (event: ExtendableEventLike) => void,
  ): void;
  addEventListener(type: 'fetch', listener: (event: FetchEventLike) => void): void;
  addEventListener(type: 'message', listener: (event: MessageEventLike) => void): void;
}

interface MessageEventLike extends ExtendableEventLike {
  readonly data: unknown;
  readonly ports: readonly MessagePort[];
  /** A page (with an `id`) or another worker. */
  readonly source: unknown;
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

/** Opens the install registry, only where needed: it may be unusable. */
function openInstalls(): Promise<Cache> {
  return caches.open(INSTALL_REGISTRY);
}

/** Confirms that this build is still published after its files have been verified. */
async function confirmPublishedRelease(): Promise<void> {
  const marker = new URL(VERSION_FILE, SCOPE);
  marker.searchParams.set('install', `${Date.now()}-${Math.random()}`);
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 3_000);
  try {
    const response = await fetch(marker.href, {
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'error',
      signal: abort.signal,
    });
    const release: unknown = response.ok ? await response.json() : null;
    if (
      typeof release !== 'object' ||
      release === null ||
      Reflect.get(release, 'version') !== PRECACHE.version
    ) {
      throw new Error('Service worker release is not published');
    }
  } finally {
    clearTimeout(timeout);
  }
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
  const script = worker.location.href;
  if (
    script !== new URL(SERVICE_WORKER_FILE, SCOPE).href &&
    script !== new URL(`sw-${PRECACHE.version}.js`, SCOPE).href
  ) {
    // A rollout must not install a different build under the advertised URL.
    throw new Error('Service worker release does not match its script URL');
  }
  const created = !(await caches.has(CACHE));
  ownInstall = { started: Date.now(), tie: Math.random() };
  await installWithRecord({
    created,
    fresh: ownInstall,
    slot: {
      read: async () => {
        const stored = await (await openInstalls()).match(RECORD_URL);
        return stored ? parseInstallRecord(await stored.text()) : null;
      },
      write: async (record) => (await openInstalls()).put(RECORD_URL, recordResponse(record)),
      remove: async () => {
        await (await openInstalls()).delete(RECORD_URL);
      },
    },
    install: async () => {
      await installBuild(
        PRECACHE.files.map((entry) => ({ entry, key: precacheUrl(entry.path, SCOPE) })),
        (entry) =>
          fetch(precacheFetchUrl(entry.path, SCOPE), {
            cache: 'reload',
            credentials: 'same-origin',
            redirect: 'error',
          }),
        await caches.open(CACHE),
      );
      await confirmPublishedRelease();
    },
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

/** The install records of the caches in `names` (caches without one are left out). */
async function installRecords(names: readonly string[]): Promise<Map<string, InstallRecord>> {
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
  return records;
}

/** The client registry, or `null` when it does not exist (it is not created to look). */
async function clientRegistry(): Promise<Cache | null> {
  return (await caches.has(CLIENT_REGISTRY)) ? caches.open(CLIENT_REGISTRY) : null;
}

/** A stored JSON record. */
function jsonRecord(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    headers: { 'Content-Type': 'application/json' },
  });
}

/** The build recorded for page `clientId` when it was served (see `recordedBuild`). */
async function readClient(clientId: string): Promise<string | null> {
  const stored = await (await clientRegistry())?.match(clientRecordUrl(clientId, SCOPE));
  return recordedBuild(
    SCOPE,
    stored ? (parsePageRecord(await stored.text())?.cache ?? null) : null,
  );
}

/** The build a page was served from, as its record says. */
const BUILDS = pageBuilds(readClient);

/** Records that page `clientId` belongs to a build, by default this one. */
async function recordPage(clientId: string, build = CACHE): Promise<void> {
  BUILDS.remember(clientId, build);
  const registry = await caches.open(CLIENT_REGISTRY);
  await registry.put(
    clientRecordUrl(clientId, SCOPE),
    jsonRecord({ cache: build, at: Date.now() }),
  );
}

/**
 * Whether a client is a page of the game. The navigations of other pages
 * under the scope go to the network, so those pages use no version cache.
 */
function isGamePage(client: { readonly url: string }): boolean {
  const path = scopePath(client.url, SCOPE);
  return path !== null && isEntryPath(path);
}

/**
 * The build of a page that runs the script `script`: the version cache of the
 * scope that has it. The script's name carries a hash of its content, which
 * names every file it loads. Builds that differ only elsewhere share it, and
 * any of them has the page's files: this version's cache is taken if it has
 * the script, else the only one that does; `null` for none or several.
 */
async function buildOfScript(script: string): Promise<string | null> {
  const names = (await caches.keys()).filter((name) => cacheScope(name) === SCOPE);
  const having = await Promise.all(
    names.map(async (name) => ((await caches.match(script, { cacheName: name })) ? name : null)),
  );
  const found = having.filter((name) => name !== null);
  if (found.includes(CACHE)) {
    return CACHE;
  }
  return found.length === 1 ? (found[0] ?? null) : null;
}

/**
 * Records a page that says which script it runs, if it has no record: it was
 * loaded without a worker, or the browser does not tell a worker which page
 * a navigation creates (Safari 15 has no `resultingClientId`). A record that
 * exists is never changed. Then old caches can go that the page's unknown
 * build has kept.
 */
async function recordByScript(clientId: string, script: string): Promise<void> {
  if (await (await clientRegistry())?.match(clientRecordUrl(clientId, SCOPE))) {
    return;
  }
  const build = (await BUILDS.lookup(clientId)) ?? (await buildOfScript(script));
  if (build !== null) {
    await recordPage(clientId, build);
  }
}

/** Every page record of this scope in the client registry; throws if one cannot be read. */
async function allPageRecords(): Promise<ClientRecord[]> {
  const registry = await clientRegistry();
  if (!registry) {
    return [];
  }
  const records = await Promise.all(
    (await registry.keys()).map(async (request) => {
      const clientId = clientIdOf(request.url, SCOPE);
      const stored = clientId === null ? undefined : await registry.match(request);
      const record = stored ? parsePageRecord(await stored.text()) : null;
      return clientId !== null && record !== null
        ? { clientId, cache: record.cache, at: record.at }
        : null;
    }),
  );
  return records.filter((record) => record !== null);
}

/**
 * Deletes old caches with their install records and the records of pages that
 * are gone, as far as `cleanupPlan` allows. Everything is read first; if any
 * of it cannot be read, this throws and nothing is deleted.
 */
async function removeOlderCaches(): Promise<void> {
  const names = await caches.keys();
  const installs = await installRecords(names);
  const pages = await allPageRecords();
  const clients = await worker.clients.matchAll({ includeUncontrolled: true, type: 'all' });
  const plan = cleanupPlan({
    own: CACHE,
    names,
    installs,
    pages,
    live: new Set(clients.map((client) => client.id)),
    open: clients.filter(isGamePage).map((client) => client.id),
    now: Date.now(),
  });
  if (!plan) {
    return;
  }
  const registry = await caches.open(INSTALL_REGISTRY);
  const clientRecords = await clientRegistry();
  await Promise.all([
    ...plan.stale.map((id) => clientRecords?.delete(clientRecordUrl(id, SCOPE))),
    ...plan.caches.map(async (name) => {
      await caches.delete(name);
      await registry.delete(installRecordUrl(name, SCOPE));
    }),
  ]);
}

/** The cleanup running now, so a navigation meanwhile does not start another. */
let cleaning: Promise<void> | null = null;

/** Runs `removeOlderCaches` once at a time, never failing (the next navigation tries again). */
function cleanUp(): Promise<void> {
  cleaning ??= removeOlderCaches()
    .catch(() => undefined)
    .finally(() => {
      cleaning = null;
    });
  return cleaning;
}

/** This version's cache and the network, for answering requests. */
const SERVE: ServeContext = {
  open: () => caches.open(CACHE),
  fetch: (request) => fetch(request),
  entries: ENTRIES,
  recordCache,
};

/**
 * For a page that is not known to be of this build: the cache its record
 * names (`build`), then every other cache of the scope, in the order they
 * were created, this version's last. Every file a page asks for by itself
 * has a name that stands for one content (a content hash), so it does not
 * matter which cache has it. The caches are only read, never created
 * (`caches.match`); a refill only ever stores into this version's cache,
 * checked against its hashes.
 */
function anyBuild(build: string | null): ServeContext {
  const store = firstOf(
    async () => {
      const names = await readTwice(() => caches.keys());
      const others = names.ok ? names.value.filter((name) => cacheScope(name) === SCOPE) : [];
      const order = new Set([...(build ? [build] : []), ...others]);
      order.delete(CACHE);
      order.add(CACHE);
      return Array.from(order, (name) => ({
        match: (url: string) => caches.match(url, { cacheName: name }),
      }));
    },
    async (url, response) => (await caches.open(CACHE)).put(url, response),
  );
  return { ...SERVE, open: () => Promise.resolve(store) };
}

/** Where the requests of page `clientId` are answered from. */
async function contextFor(clientId: string): Promise<ServeContext> {
  if (clientId === '') {
    return SERVE;
  }
  const build = await BUILDS.lookup(clientId);
  return build === CACHE ? SERVE : anyBuild(build);
}

/** The game page that sent a message, or `null` for anything else. */
function sendingPage(source: unknown): string | null {
  if (typeof source !== 'object' || source === null) {
    return null;
  }
  const id: unknown = Reflect.get(source, 'id');
  const url: unknown = Reflect.get(source, 'url');
  return typeof id === 'string' && id !== '' && typeof url === 'string' && isGamePage({ url })
    ? id
    : null;
}

// Learns a page's build from the page itself if it has no record, and tells it
// whether its record names an older build (src/pwa/register.ts). A waiting
// worker activates when a page of the origin asks it to.
worker.addEventListener('message', (event) => {
  if (isSkipWaitingRequest(event.data, event.source, SCOPE)) {
    // Only ever asked of a complete build: a worker is waiting only after
    // its install succeeded. An active worker ignores it.
    event.waitUntil(worker.skipWaiting().catch(() => undefined));
    return;
  }
  const [port] = event.ports;
  const question = parseBuildQuestion(event.data);
  if (!question || !port) {
    return;
  }
  const clientId = sendingPage(event.source) ?? '';
  const { script } = question;
  const recorded =
    clientId !== '' && script !== null
      ? recordByScript(clientId, script).catch(() => undefined)
      : Promise.resolve();
  event.waitUntil(
    recorded
      .then(() => BUILDS.lookup(clientId))
      .then((build) => {
        const older = build !== null && build !== CACHE ? build : null;
        port.postMessage({ older, version: PRECACHE.version } satisfies BuildAnswer);
      })
      .then(cleanUp),
  );
});

/** Whether a registration slot holds a worker (the stub in tests may lack it). */
function isWorker(slot: ServiceWorker | null | undefined): boolean {
  return slot !== null && slot !== undefined;
}

/**
 * Calls skipWaiting again at `SKIP_WAITING_RETRIES` while this worker still
 * waits: Chromium sometimes loses the call at the end of the install, and a
 * page of an older build may never send `SKIP_WAITING`. Plain timers, so the
 * install is not held open; a waiting worker stays alive for a while. The
 * timers start while the install event is still finishing (the browser
 * stores the registration first), so a worker still `installing` keeps
 * going; it stops only once it is activating, activated or redundant.
 * Without `self.serviceWorker`, a waiting or installing worker of the
 * registration stands for this one (one that is not this worker ignores the
 * call, or only notes it for when it has installed).
 */
function retrySkipWaiting(): void {
  // Taken now: these are this worker's own, whatever runs later.
  const own = worker.serviceWorker;
  const { registration } = worker;
  const skip = worker.skipWaiting.bind(worker);
  const waits = (): boolean =>
    own
      ? own.state === 'installing' || own.state === 'installed'
      : isWorker(registration.waiting) || isWorker(registration.installing);
  const run = (index: number, previous: number): void => {
    const delay = SKIP_WAITING_RETRIES[index];
    if (delay === undefined) {
      return;
    }
    setTimeout(() => {
      if (!waits()) {
        return;
      }
      skip().catch(() => undefined);
      run(index + 1, delay);
    }, delay - previous);
  };
  run(0, 0);
}

worker.addEventListener('install', (event) => {
  // Takes over as soon as the complete build is verified and stored, always:
  // open pages keep finding their own build's files (see `contextFor`).
  // The browser sometimes loses the first skipWaiting: a second one follows
  // within the install event (`SKIP_WAITING_INSTALL_PAUSE`), which does not
  // depend on the worker staying alive afterwards; the timers of
  // `retrySkipWaiting` are an extra.
  event.waitUntil(
    precache().then(async () => {
      await worker.skipWaiting();
      await new Promise((resolve) => {
        setTimeout(resolve, SKIP_WAITING_INSTALL_PAUSE);
      });
      await worker.skipWaiting();
      retrySkipWaiting();
    }),
  );
});

worker.addEventListener('activate', (event) => {
  // Takes control of pages that had no worker (a first visit, loaded from the
  // network); they then say which build they run (src/pwa/register.ts).
  event.waitUntil(
    worker.clients
      .claim()
      .catch(() => undefined)
      .then(cleanUp),
  );
});

worker.addEventListener('fetch', (event) => {
  const { request } = event;
  const route = routeRequest({
    url: request.url,
    method: request.method,
    mode: request.mode,
    scope: worker.registration.scope,
  });
  if (route === 'pass') {
    return;
  }
  if (route === 'page') {
    const clientId = event.resultingClientId;
    const waitUntil = event.waitUntil.bind(event);
    event.respondWith(
      servePage(
        { ...SERVE, waitUntil },
        request,
        PAGE_URL,
        clientId ? () => recordPage(clientId) : undefined,
      ),
    );
    // An older cache goes at a navigation after its last page has closed.
    event.waitUntil(cleanUp());
  } else {
    const waitUntil = event.waitUntil.bind(event);
    event.respondWith(
      contextFor(event.clientId).then((context) => serveFile({ ...context, waitUntil }, request)),
    );
  }
});
