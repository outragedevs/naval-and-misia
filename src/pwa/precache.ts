/**
 * Pure helpers shared by the build (vite.config.ts) and the service worker
 * (sw.ts): which built files are precached, how a deploy is versioned, how
 * a precached file is verified and which caches belong to an older deploy.
 */

/** File name of the service worker in the build output, next to index.html. */
export const SERVICE_WORKER_FILE = 'sw.js';

/** Network-only marker for the release currently served by the host. */
export const VERSION_FILE = 'version.json';

/** File name of the page, the deploy's entry point. */
export const PAGE_FILE = 'index.html';

/** File name of the web app manifest in the build output, next to index.html. */
export const MANIFEST_FILE = 'manifest.webmanifest';

/** Prefix of every cache this app creates; caches of other apps are left alone. */
export const CACHE_PREFIX = 'naval-i-misia-';

/** One precached file: its path and the SHA-256 of its contents. */
export interface PrecacheEntry {
  /** Path relative to the service worker scope, e.g. `assets/index-abc.js`. */
  readonly path: string;
  /** Lower-case hex SHA-256 of the file as built. */
  readonly sha256: string;
}

/** What the build injects into the service worker. */
export interface PrecacheManifest {
  /** Changes whenever any precached file changes. */
  readonly version: string;
  readonly files: readonly PrecacheEntry[];
}

/** A built file and the lower-case hex SHA-256 of its contents. */
export interface BuiltFile {
  readonly path: string;
  readonly hash: string;
}

/**
 * Whether a built file (path relative to the build output, `/`-separated) is
 * precached: everything except the worker scripts, release marker, source
 * maps and dotfiles.
 */
export function isPrecached(path: string): boolean {
  if (
    path === SERVICE_WORKER_FILE ||
    path === VERSION_FILE ||
    /^sw-[0-9a-f]{16}\.js$/.test(path) ||
    path.endsWith('.map')
  ) {
    return false;
  }
  return !path.split('/').some((segment) => segment.startsWith('.') || segment === '');
}

/** The precached files, sorted so the list does not depend on directory order. */
export function selectPrecached(files: readonly BuiltFile[]): BuiltFile[] {
  // `filter` makes a new array, so sorting it in place leaves `files` as is.
  return files
    .filter((file) => isPrecached(file.path))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/**
 * Text whose hash is the deploy version: every precached path with its
 * content hash, then the service worker's own code (as emitted, before the
 * precache list is injected). Any changed, added or removed file changes
 * it, and so does a change in the worker alone, so no two different worker
 * scripts ever share a cache.
 */
export function versionSource(files: readonly BuiltFile[], workerCode: string): string {
  const list = selectPrecached(files)
    .map((file) => `${file.path} ${file.hash}`)
    .join('\n');
  return `${list}\n${SERVICE_WORKER_FILE}\n${workerCode}`;
}

/**
 * The deploy version and cache id: the first 16 hex digits of the SHA-256
 * of `versionSource`. Same inputs, same id, so the build stays reproducible.
 */
export async function deployVersion(
  files: readonly BuiltFile[],
  workerCode: string,
): Promise<string> {
  const source = new TextEncoder().encode(versionSource(files, workerCode));
  return (await sha256Hex(source.buffer)).slice(0, 16);
}

/** The precache list the build injects: every precached path with its hash. */
export function precacheEntries(files: readonly BuiltFile[]): PrecacheEntry[] {
  return selectPrecached(files).map((file) => ({ path: file.path, sha256: file.hash }));
}

/**
 * Name of the cache holding one deploy's files: `naval-i-misia-<version> <scope>`.
 *
 * Cache Storage is shared by the whole origin, so two deploys on one origin
 * (say `/` and `/other/`) see each other's caches. The registration scope in
 * the name keeps them apart. The version is hex and a scope URL has no
 * unencoded space, so the first space separates the two.
 */
export function cacheName(scope: string, version: string): string {
  return `${CACHE_PREFIX}${version} ${scope}`;
}

/** The scope a cache name of this app belongs to, or `null` for other names. */
export function cacheScope(name: string): string | null {
  if (!name.startsWith(CACHE_PREFIX)) {
    return null;
  }
  const rest = name.slice(CACHE_PREFIX.length);
  const space = rest.indexOf(' ');
  return space > 0 && space < rest.length - 1 ? rest.slice(space + 1) : null;
}

/**
 * Name of the one cache that records when each version cache's install
 * started. It does not start with `CACHE_PREFIX`, so it is never taken for a
 * version cache.
 */
export const INSTALL_REGISTRY = 'naval-i-misia:installs';

/** When the install that created a version cache started. */
export interface InstallRecord {
  /** `Date.now()` at the start of the install. */
  readonly started: number;
  /** Breaks a tie between two installs started in the same millisecond. */
  readonly tie: number;
}

/** The registry key (a URL, as Cache Storage needs) for a version cache. */
export function installRecordUrl(name: string, scope: string): string {
  return new URL(`/naval-i-misia-installs/${encodeURIComponent(name)}`, scope).href;
}

/** A stored install record, or `null` if the text is not one. */
export function parseInstallRecord(text: string): InstallRecord | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    'started' in value &&
    'tie' in value &&
    typeof value.started === 'number' &&
    typeof value.tie === 'number' &&
    Number.isFinite(value.started) &&
    Number.isFinite(value.tie)
  ) {
    return { started: value.started, tie: value.tie };
  }
  return null;
}

/**
 * The install record a worker writes for its own cache when a refill finds
 * none (Cache Storage was cleared while the registration stayed): its own
 * install start if this worker instance still knows it, else the oldest
 * possible record (time 0). Only the active worker refills, and it is older
 * than any version installing behind it, so every later version
 * may delete the rebuilt cache. `null` when a record exists already, which
 * is then left as it is.
 */
export function recordForRefill(
  existing: InstallRecord | null,
  ownInstall: InstallRecord | undefined,
): InstallRecord | null {
  if (existing) {
    return null;
  }
  return ownInstall ?? { started: 0, tie: 0 };
}

/** Whether install `a` started before install `b`. */
export function startedBefore(a: InstallRecord, b: InstallRecord): boolean {
  return a.started < b.started || (a.started === b.started && a.tie < b.tie);
}

/**
 * The caches the worker owning `own` may delete: this app's version caches of
 * the same scope whose install started before its own, except those in
 * `keep` (the previous build and caches open pages use, see `cleanupPlan`).
 * A cache of a worker that started installing later (still precaching) is
 * kept, and so is every cache without a record (made before the registry
 * existed, or whose record is gone): its age is unknown. Without its own record the worker deletes nothing. Caches
 * of other scopes and other apps are never touched.
 */
export function deletableCaches(
  own: string,
  names: readonly string[],
  records: ReadonlyMap<string, InstallRecord>,
  keep: ReadonlySet<string> = new Set(),
): string[] {
  const scope = cacheScope(own);
  const mine = records.get(own);
  if (scope === null || !mine) {
    return [];
  }
  return names.filter((name) => {
    const record = records.get(name);
    return (
      name !== own &&
      !keep.has(name) &&
      cacheScope(name) === scope &&
      record !== undefined &&
      startedBefore(record, mine)
    );
  });
}

/**
 * Message a page sends its worker at start and when its worker changes, with
 * the URL of the script it runs and a `MessagePort` for the answer. Must match `BUILD_QUESTION` in ./handover.ts (the page side, which
 * cannot import this module).
 */
export const BUILD_QUESTION = 'naval-i-misia:build?';

/**
 * A worker's answer to `BUILD_QUESTION`: its version and the older cache the
 * asking page's record names (`null`: this build's, or no usable record).
 */
export interface BuildAnswer {
  readonly older: string | null;
  readonly version: string;
}

/**
 * A message that is `BUILD_QUESTION`, with the URL of the script the page runs
 * (`null` if it does not say); `null` for any other message.
 */
export function parseBuildQuestion(data: unknown): { readonly script: string | null } | null {
  if (typeof data !== 'object' || data === null || Reflect.get(data, 'type') !== BUILD_QUESTION) {
    return null;
  }
  const script: unknown = Reflect.get(data, 'script');
  return { script: typeof script === 'string' && script !== '' ? script : null };
}

/**
 * Message a page sends a waiting worker of its deploy to make it activate
 * now. The worker already skips waiting at the end of its install; Chromium
 * sometimes loses that call under load, and the worker then waits until every
 * page of the older build has closed. Must match `SKIP_WAITING` in
 * ./handover.ts (the page side, which cannot import this module).
 */
export const SKIP_WAITING = 'SKIP_WAITING';

/**
 * When a worker that still waits after its install calls skipWaiting again by
 * itself, in milliseconds after the install: Chromium sometimes loses the
 * call at the end of the install, and a page of an older build may not send
 * `SKIP_WAITING` (it may run code from before that message existed).
 */
export const SKIP_WAITING_RETRIES: readonly number[] = [1_000, 3_000, 10_000];

/**
 * Pause, in milliseconds, before the install calls skipWaiting a second time,
 * still inside the install event: the browser may stop a waiting worker
 * before its later retries (`SKIP_WAITING_RETRIES`) are due.
 */
export const SKIP_WAITING_INSTALL_PAUSE = 300;

/**
 * Whether a message is `SKIP_WAITING` from a page (a window client) of the
 * origin of `scope`; `false` for any other message or sender.
 */
export function isSkipWaitingRequest(data: unknown, source: unknown, scope: string): boolean {
  if (typeof data !== 'object' || data === null || Reflect.get(data, 'type') !== SKIP_WAITING) {
    return false;
  }
  if (typeof source !== 'object' || source === null || Reflect.get(source, 'type') !== 'window') {
    return false;
  }
  const url: unknown = Reflect.get(source, 'url');
  if (typeof url !== 'string') {
    return false;
  }
  try {
    return new URL(url).origin === new URL(scope).origin;
  } catch {
    return false;
  }
}

/**
 * Name of the cache that records, for each page, the version cache it was
 * served from (written by the worker that serves the page, before it answers
 * it), so its later requests get the files of that build (see
 * `recordedBuild`). Like the install registry, it does not start with
 * `CACHE_PREFIX`.
 */
export const CLIENT_REGISTRY = 'naval-i-misia:clients';

/**
 * Path prefix of a scope's keys in the client registry. Each scope has its
 * own keys, so the workers of two deploys on one origin (the root deploy's
 * scope covers `/other/`) never overwrite each other's record for a page.
 */
function clientPath(scope: string): string {
  return `/naval-i-misia-clients/${encodeURIComponent(scope)}/`;
}

/** The client registry key (a URL, as Cache Storage needs) for a page of `scope`. */
export function clientRecordUrl(clientId: string, scope: string): string {
  return new URL(`${clientPath(scope)}${encodeURIComponent(clientId)}`, scope).href;
}

/** The page id a client registry key of `scope` stands for, or `null` for other URLs. */
export function clientIdOf(recordUrl: string, scope: string): string | null {
  const { pathname } = new URL(recordUrl);
  const prefix = clientPath(scope);
  if (!pathname.startsWith(prefix) || pathname.length === prefix.length) {
    return null;
  }
  try {
    return decodeURIComponent(pathname.slice(prefix.length));
  } catch {
    return null;
  }
}

/** What a stored client record holds: the page's build and when it was written. */
export interface PageRecord {
  readonly cache: string;
  /** `Date.now()` when it was written; 0 if unknown. */
  readonly at: number;
}

/** A stored client record, or `null` if the text is not one. */
export function parsePageRecord(text: string): PageRecord | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (
    typeof value !== 'object' ||
    value === null ||
    !('cache' in value) ||
    typeof value.cache !== 'string' ||
    cacheScope(value.cache) === null
  ) {
    return null;
  }
  const at =
    'at' in value && typeof value.at === 'number' && Number.isFinite(value.at) ? value.at : 0;
  return { cache: value.cache, at };
}

/** One client record: a page, the version cache serving it and when it was written. */
export interface ClientRecord extends PageRecord {
  readonly clientId: string;
}

/**
 * How long a record of a page that is not among the open pages is kept: a
 * page is recorded while its navigation is answered, a moment before it
 * counts as open, and a browser may hide a page for a while (back/forward
 * cache) before it shows it again.
 */
export const RECORD_GRACE = 24 * 60 * 60_000;

/**
 * Splits the client records of `scope` into the caches still used by an open
 * page (`live`: the ids of every page and worker of the origin) and the
 * records of pages that are gone (`stale`: not open and written more than
 * `RECORD_GRACE` before `now`). Records of other scopes are left out of
 * both: their own worker looks after them.
 */
export function cachesInUse(
  records: readonly ClientRecord[],
  live: ReadonlySet<string>,
  scope: string,
  now: number,
): { inUse: Set<string>; stale: string[] } {
  const inUse = new Set<string>();
  const stale: string[] = [];
  for (const { clientId, cache, at } of records) {
    if (cacheScope(cache) !== scope) {
      continue;
    }
    if (live.has(clientId)) {
      inUse.add(cache);
    } else if (now - at > RECORD_GRACE) {
      stale.push(clientId);
    }
  }
  return { inUse, stale };
}

/**
 * The build a page's record names, as a version cache of `scope`; `null`
 * without a usable record (none, unreadable, or of another scope: another
 * deploy's worker served the page, the root deploy's scope covers
 * `/other/`).
 */
export function recordedBuild(scope: string, recorded: string | null): string | null {
  return recorded !== null && cacheScope(recorded) === scope ? recorded : null;
}

/**
 * What a cleanup by the worker owning `own` may delete, or `null` for
 * nothing. Nothing while a game page is open (`open`) that no record names:
 * it may use any cache. Otherwise the caches `deletableCaches` allows, except
 * the previous build's (the latest install before its own) and every cache an
 * open page's record names; and the records of pages that are gone.
 */
export function cleanupPlan({
  own,
  names,
  installs,
  pages,
  live,
  open,
  now,
}: {
  readonly own: string;
  readonly names: readonly string[];
  readonly installs: ReadonlyMap<string, InstallRecord>;
  readonly pages: readonly ClientRecord[];
  /** The ids of every page and worker of the origin. */
  readonly live: ReadonlySet<string>;
  /** The ids of the open game pages of the scope. */
  readonly open: readonly string[];
  readonly now: number;
}): { caches: string[]; stale: string[] } | null {
  const scope = cacheScope(own);
  const recorded = new Set(pages.map((page) => page.clientId));
  if (scope === null || open.some((id) => !recorded.has(id))) {
    return null;
  }
  const { inUse, stale } = cachesInUse(pages, live, scope, now);
  const older = deletableCaches(own, names, installs);
  const started = (name: string): InstallRecord => installs.get(name) ?? { started: 0, tie: 0 };
  const [previous] = older
    .slice()
    .sort((one, two) => (startedBefore(started(two), started(one)) ? -1 : 1));
  return { caches: older.filter((name) => name !== previous && !inUse.has(name)), stale };
}

/** Lower-case hex of a byte buffer, e.g. a digest. */
export function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Lower-case hex SHA-256 of `data` (Web Crypto: works in the worker and in Node). */
export async function sha256Hex(data: ArrayBuffer): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', data));
}

/**
 * Checks that a fetched file is the file the build listed. A host that
 * answers a missing file with its index page and status 200 (an SPA fallback)
 * would otherwise get that page stored under the file's URL and served from
 * the cache for good. Throws on a mismatch, which fails the install so the
 * previous version stays in charge.
 */
export function verifyPrecached(entry: PrecacheEntry, actualSha256: string): void {
  if (actualSha256 !== entry.sha256) {
    throw new Error(
      `precache: ${entry.path} has SHA-256 ${actualSha256}, expected ${entry.sha256}`,
    );
  }
}

/**
 * Encodes one path segment so that the URL parser keeps it a single, literal
 * segment: `%`, `#`, `?` and `\\` (a slash in http URLs) are escaped, and so
 * are spaces, tabs, newlines and other control characters, which the parser
 * would otherwise strip at the ends of the input or drop. The parser
 * percent-encodes those characters in paths anyway, so the result is the URL
 * a page request for the file has. Every other character is left to the
 * parser.
 */
function encodeSegment(segment: string): string {
  return Array.from(segment, (char) => (needsEscape(char) ? encodeURIComponent(char) : char)).join(
    '',
  );
}

/** Characters that would end, split or vanish from a path segment unescaped. */
function needsEscape(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return '%#?\\'.includes(char) || code <= 0x20 || code === 0x7f;
}

/**
 * The URL a precached file is stored under (and requested at): `path`
 * resolved against the scope, each segment encoded separately so a name
 * with `#`, `?`, `%` or spaces resolves to that file. The `./` prefix keeps
 * the path relative, so a first segment like `credits:pl.txt` is not read as
 * a URL scheme.
 */
export function precacheUrl(path: string, scope: string): string {
  return new URL(`./${path.split('/').map(encodeSegment).join('/')}`, scope).href;
}

/**
 * The URL the install fetches a precached file from. The page is fetched
 * from the scope URL itself, which is how the browser opens the deploy:
 * hosts that redirect `index.html` to its folder answer it without a
 * redirect. Its contents are still checked against the hash of `index.html`.
 */
export function precacheFetchUrl(path: string, scope: string): string {
  return path === PAGE_FILE ? new URL(scope).href : precacheUrl(path, scope);
}

/** JavaScript MIME types a browser runs a script with. */
const JAVASCRIPT_TYPES = new Set([
  // The JavaScript MIME type essences of the WHATWG MIME Sniffing standard.
  'application/ecmascript',
  'application/javascript',
  'application/x-ecmascript',
  'application/x-javascript',
  'text/ecmascript',
  'text/javascript',
  'text/javascript1.0',
  'text/javascript1.1',
  'text/javascript1.2',
  'text/javascript1.3',
  'text/javascript1.4',
  'text/javascript1.5',
  'text/jscript',
  'text/livescript',
  'text/x-ecmascript',
  'text/x-javascript',
]);

/**
 * Whether a fetched precached file has a content type the browser accepts
 * for it once served from the cache: a JavaScript type for `.js`/`.mjs`
 * (module scripts are refused otherwise, even with the right bytes) and
 * `text/html` for the page. Every other file is accepted as it comes.
 * Parameters (`; charset=utf-8`) and case are ignored.
 */
export function acceptableType(path: string, contentType: string | null): boolean {
  const mime = (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (/\.m?js$/i.test(path)) {
    return JAVASCRIPT_TYPES.has(mime);
  }
  if (path === PAGE_FILE) {
    return mime === 'text/html';
  }
  return true;
}
