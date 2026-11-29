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

/**
 * Answers a request for a file missing from the cache from the network and,
 * if it is this build's file (see `canRefill`) with a content type the
 * browser accepts for it (see `acceptableType`), stores it again under `key`
 * so the next start works offline. The network response is always served;
 * a failed hash read or cache write is ignored.
 */
export async function refill(
  context: ServeContext,
  request: Request,
  key: string,
): Promise<Response> {
  const response = await context.fetch(request);
  const entry = context.entries.get(key);
  if (!entry || !isCacheable(response)) {
    return response;
  }
  try {
    const actual = await sha256Hex(await response.clone().arrayBuffer());
    if (
      canRefill(entry, response, actual) &&
      acceptableType(entry.path, response.headers.get('Content-Type'))
    ) {
      await (await context.open()).put(key, response.clone());
      await context.recordCache?.();
    }
  } catch {
    // Best effort: the next visit tries again.
  }
  return response;
}

/** The precached page; the network (refilling) when it is missing or unreadable. */
export async function servePage(
  context: ServeContext,
  request: Request,
  pageUrl: string,
): Promise<Response> {
  return (await fromCache(context, pageUrl)) ?? refill(context, request, pageUrl);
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
  const previous = await slot.read();
  await slot.write(fresh);
  try {
    await install();
  } catch (error: unknown) {
    if (created) {
      await deleteCache();
      await slot.remove();
    } else if (previous) {
      await slot.write(previous);
    } else {
      await slot.remove();
    }
    throw error;
  }
}
