/**
 * How the service worker answers the requests it handles, with the cache and
 * the network passed in, so the decisions can be unit tested without a
 * browser.
 *
 * The cache only ever helps: a storage error (Cache Storage unavailable, a
 * read that fails, a write over quota) never breaks a request the network can
 * answer. Reads that fail count as misses, and refill writes are best effort.
 */
import {
  acceptableType,
  sha256Hex,
  verifyPrecached,
  type InstallRecord,
  type PrecacheEntry,
} from './precache';
import { rangeResponse } from './range';
import { canRefill, isCacheable } from './route';

/** The part of a `Cache` the worker uses at request time. */
export interface FileStore {
  match(url: string): Promise<Response | undefined>;
  put(url: string, response: Response): Promise<void>;
}

export interface ServeContext {
  /** Opens this version's cache (`caches.open`). */
  readonly open: () => Promise<FileStore>;
  /** The network (`fetch`). */
  readonly fetch: (request: Request) => Promise<Response>;
  /** This build's precached files by the URL they are stored under. */
  readonly entries: ReadonlyMap<string, PrecacheEntry>;
  /**
   * Makes sure this version's cache has an install record, after a refill
   * stored a file (the cache may have been recreated after Cache Storage was
   * cleared). Best effort: a failure is ignored.
   */
  readonly recordCache?: () => Promise<void>;
  /**
   * Keeps the worker alive until `promise` settles (the fetch event's
   * `waitUntil`), for work that goes on after the answer: storing a refill
   * in the background. Without it, that work runs unwatched.
   */
  readonly waitUntil?: (promise: Promise<unknown>) => void;
}

/**
 * Checks one fetched file of the install: a complete same-origin answer, the
 * build's contents (SHA-256) and a content type the browser accepts for it.
 * Throws on any failed check.
 */
export async function verifyInstalled(entry: PrecacheEntry, response: Response): Promise<void> {
  if (!isCacheable(response)) {
    throw new Error(`precache: ${entry.path} answered ${response.status}`);
  }
  verifyPrecached(entry, await sha256Hex(await response.clone().arrayBuffer()));
  const contentType = response.headers.get('Content-Type');
  if (!acceptableType(entry.path, contentType)) {
    throw new Error(`precache: ${entry.path} has content type ${contentType ?? 'none'}`);
  }
}

/** One file of the install: its precache entry and the URL it is stored under. */
export interface InstallItem {
  readonly entry: PrecacheEntry;
  readonly key: string;
}

/**
 * Installs a build into `store`: fetches and verifies every file first,
 * holding the responses in memory, and writes nothing unless all of them
 * passed. Then it adds only the entries `store` does not have yet; an entry
 * already there was verified when it was stored and is left exactly as it
 * is. So a failed install never touches the cache, even when that cache is
 * a cache an earlier install of the same script already filled.
 */
export async function installBuild(
  items: readonly InstallItem[],
  fetchFile: (entry: PrecacheEntry) => Promise<Response>,
  store: FileStore,
): Promise<void> {
  const results = await Promise.allSettled(
    items.map(async (item) => {
      const response = await fetchFile(item.entry);
      await verifyInstalled(item.entry, response);
      return { key: item.key, response };
    }),
  );
  const verified: { key: string; response: Response }[] = [];
  for (const result of results) {
    if (result.status === 'rejected') {
      throw result.reason;
    }
    verified.push(result.value);
  }
  await Promise.all(
    verified.map(async ({ key, response }) => {
      if (!(await store.match(key))) {
        await store.put(key, response);
      }
    }),
  );
}

/** The cached response for `url`, or `undefined` on a miss or a storage error. */
export async function fromCache(context: ServeContext, url: string): Promise<Response | undefined> {
  try {
    return await (await context.open()).match(url);
  } catch {
    return undefined;
  }
}

/** What checking one answer for a file of the build's list found (see `checkOfBuild`). */
type Checked = 'build' | 'other' | 'unread';

/**
 * Whether `response` is this build's file (see `canRefill`) with a content
 * type the browser accepts for it (see `acceptableType`): `build`, `other`
 * for an answer that is not, `unread` when its body could not be read.
 */
async function checkOfBuild(entry: PrecacheEntry, response: Response): Promise<Checked> {
  let actual: string;
  try {
    actual = await sha256Hex(await response.clone().arrayBuffer());
  } catch {
    return 'unread';
  }
  return canRefill(entry, response, actual) &&
    acceptableType(entry.path, response.headers.get('Content-Type'))
    ? 'build'
    : 'other';
}

/** Stores a checked answer under `key`; best effort, a failure is ignored. */
async function storeChecked(context: ServeContext, key: string, response: Response): Promise<void> {
  // Copied at once, before any wait: the answer may be served (its body
  // read) while this runs in the background.
  const copy = response.clone();
  try {
    await (await context.open()).put(key, copy);
    await context.recordCache?.();
  } catch {
    // Best effort: the next visit tries again.
  }
}

/**
 * Time the second request of a refill (see `refillChecked`) may take, its
 * body read and checked included, before the first answer is served. Storing
 * a good second answer is not part of it.
 */
export const REFILL_RETRY_TIMEOUT = 5_000;

/**
 * Answers a request for a file missing from the cache from the network and,
 * if it is this build's file (see `checkOfBuild`), stores it again under
 * `key` so the next start works offline. The request goes out as it is, so
 * the browser's HTTP cache may answer it, offline too. Only if that answer
 * is not 2xx, not storable as it is (a redirect), or complete but not this
 * build's file (a copy the browser kept of an error page, of a 404 or of a
 * redirect to an error page, say), does a file of the list get one
 * more request past the HTTP cache, bounded by `REFILL_RETRY_TIMEOUT`. A
 * request that skips the HTTP cache is never the first: one that fails can
 * drop the browser's good copy. No second request follows a network error,
 * a navigation (a request made anew could not stay one), or a request with
 * a cache mode other than `default` (its sender chose it). The second answer
 * is served only if it is this build's file, and stored without holding up
 * the answer (kept alive by `waitUntil`); otherwise
 * (an HTTP error, other contents, a network error, no answer in time) the
 * first one is, unstored. `verified` says whether the answer served is this
 * build's file.
 */
async function refillChecked(
  context: ServeContext,
  request: Request,
  key: string,
): Promise<{ readonly response: Response; readonly verified: boolean }> {
  const entry = context.entries.get(key);
  const response = await context.fetch(request);
  if (!entry) {
    return { response, verified: false };
  }
  if (isCacheable(response)) {
    const checked = await checkOfBuild(entry, response);
    if (checked === 'build') {
      await storeChecked(context, key, response);
      return { response, verified: true };
    }
    if (checked === 'unread') {
      return { response, verified: false };
    }
  }
  // Not this build's file, not 2xx, or not storable as it is (a redirect the
  // browser kept, say): asked once more, unless the request is a navigation
  // or its sender chose its cache mode.
  if (request.mode === 'navigate' || request.cache !== 'default') {
    // Checked and stored like any file, but never asked again: a navigation,
    // or a request whose cache mode its sender chose (it skipped the HTTP
    // cache already, or must not use the network, say).
    return { response, verified: false };
  }
  const fresh = await retryPastCache(context, entry, request);
  if (!fresh) {
    return { response, verified: false };
  }
  // Stored in the background: a slow cache write must not hold up the
  // answer. The event lives on until it is done (errors are ignored there).
  const write = storeChecked(context, key, fresh);
  context.waitUntil?.(write);
  return { response: fresh, verified: true };
}

/**
 * Asks for `request` once more past the HTTP cache and returns the answer if
 * it is this build's file. Undefined for anything else: an HTTP error, other
 * contents, a network error, or no answer (body read and checked) within
 * `REFILL_RETRY_TIMEOUT`.
 */
async function retryPastCache(
  context: ServeContext,
  entry: PrecacheEntry,
  request: Request,
): Promise<Response | undefined> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(undefined);
    }, REFILL_RETRY_TIMEOUT);
  });
  const attempt = (async (): Promise<Response | undefined> => {
    const fresh = await context.fetch(
      new Request(request, { cache: 'reload', signal: controller.signal }),
    );
    return isCacheable(fresh) && (await checkOfBuild(entry, fresh)) === 'build' ? fresh : undefined;
  })().catch(() => undefined);
  try {
    return await Promise.race([attempt, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** The answer of `refillChecked`. */
export async function refill(
  context: ServeContext,
  request: Request,
  key: string,
): Promise<Response> {
  return (await refillChecked(context, request, key)).response;
}

/**
 * The precached page; the network (refilling) when it is missing or
 * unreadable. `recordPage` (which notes that the new page belongs to this
 * build) runs before the page is answered, so every later request of that
 * page finds the record; a failed record still answers the page. A page from
 * the network that is not verified as this build's (the host may already
 * serve the next one) is answered without a record.
 */
export async function servePage(
  context: ServeContext,
  request: Request,
  pageUrl: string,
  recordPage?: () => Promise<void>,
): Promise<Response> {
  const cached = await fromCache(context, pageUrl);
  const { response, verified } = cached
    ? { response: cached, verified: true }
    : await refillChecked(context, request, pageUrl);
  if (verified) {
    await recordPage?.().catch(() => undefined);
  }
  return response;
}

/**
 * A file from the precache (Range requests answered from it), else the
 * network. Only a full request for a missing file of the build's list is
 * refilled; a partial answer cannot be checked against the hash.
 */
export async function serveFile(context: ServeContext, request: Request): Promise<Response> {
  const range = request.headers.get('Range');
  // Matched by URL: a Range header must not make a cached file miss.
  const hit = await fromCache(context, request.url);
  if (hit) {
    try {
      return await rangeResponse(hit, range, request.headers.get('If-Range'));
    } catch {
      // The cached body could not be read; the network can still answer.
      return context.fetch(request);
    }
  }
  return range === null ? refill(context, request, request.url) : context.fetch(request);
}

/** This version's entry in the install registry. */
export interface RecordSlot {
  read(): Promise<InstallRecord | null>;
  write(record: InstallRecord): Promise<void>;
  remove(): Promise<void>;
}

/**
 * Runs one install with its bookkeeping. At its start it always writes a
 * fresh record (`record` stands for "the last install start of this script"),
 * also when the cache and a record already exist, for example after a
 * rollback to a script installed before: install order is the order of
 * these records, so a worker that installed in between never takes this
 * cache for an older one. If `install` fails, the cache is deleted with its
 * record only when this install created it; otherwise the previous record
 * is put back (or removed if there was none) and the cache is left alone.
 * The records are bookkeeping: failing to read or write one never fails an
 * install (without its record a worker deletes no cache).
 */
export async function installWithRecord({
  created,
  slot,
  fresh,
  install,
  deleteCache,
}: {
  readonly created: boolean;
  readonly slot: RecordSlot;
  readonly fresh: InstallRecord;
  readonly install: () => Promise<void>;
  readonly deleteCache: () => Promise<unknown>;
}): Promise<void> {
  const previous = await slot.read().then(
    (value) => ({ known: true, value }) as const,
    () => ({ known: false }) as const,
  );
  await slot.write(fresh).catch(() => undefined);
  try {
    await install();
  } catch (error: unknown) {
    try {
      if (created) {
        await deleteCache();
        await slot.remove();
      } else if (previous.known) {
        await (previous.value ? slot.write(previous.value) : slot.remove());
      }
    } catch {
      // The install's own error matters.
    }
    throw error;
  }
}

/** The outcome of a storage read: its value, or that it failed. */
export type ReadResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false };

/**
 * Reads once and, if that throws, once more; `{ ok: false }` when both fail.
 * Stateless, so a failed read is never remembered as a miss: the next request
 * reads again.
 */
export async function readTwice<T>(read: () => Promise<T>): Promise<ReadResult<T>> {
  for (const attempt of [1, 2]) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- the second read only after the first failed
      return { ok: true, value: await read() };
    } catch {
      if (attempt === 2) {
        return { ok: false };
      }
    }
  }
  return { ok: false };
}

/** Finds the build of a page (see `pageBuilds`). */
export interface PageBuilds {
  readonly lookup: (clientId: string) => Promise<string | null>;
  /** Notes the build of a page this worker has just served. */
  readonly remember: (clientId: string, build: string) => void;
}

/**
 * Looks up the build a page's record names. A found record is kept (it never
 * changes for a page); a missing record or a failed read answers `null` and
 * is not kept, so the next request reads again.
 */
export function pageBuilds(read: (clientId: string) => Promise<string | null>): PageBuilds {
  const found = new Map<string, string>();
  return {
    remember: (clientId, build) => {
      found.set(clientId, build);
    },
    lookup: async (clientId) => {
      const known = found.get(clientId);
      if (known !== undefined || clientId === '') {
        return known ?? null;
      }
      const result = await readTwice(() => read(clientId));
      if (!result.ok || result.value === null) {
        return null;
      }
      found.set(clientId, result.value);
      return result.value;
    },
  };
}

/**
 * Looks a URL up in several caches in turn, for a page of an older build; a
 * cache that cannot be read (twice) counts as a miss. `put` stores a refill.
 */
export function firstOf(
  candidates: () => Promise<readonly Pick<FileStore, 'match'>[]>,
  put: FileStore['put'],
): FileStore {
  return {
    match: async (url) => {
      for (const store of await candidates()) {
        // oxlint-disable-next-line no-await-in-loop -- the first cache that has it answers
        const result = await readTwice(() => store.match(url));
        if (result.ok && result.value) {
          return result.value;
        }
      }
      return undefined;
    },
    put,
  };
}
