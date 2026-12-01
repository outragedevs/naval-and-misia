import { describe, expect, it } from 'vitest';
import {
  cacheName,
  deletableCaches,
  sha256Hex,
  type InstallRecord,
  type PrecacheEntry,
} from './precache';
import {
  fromCache,
  installBuild,
  installWithRecord,
  firstOf,
  pageBuilds,
  readTwice,
  refill,
  serveFile,
  servePage,
  type FileStore,
  type RecordSlot,
  type ServeContext,
} from './serve';

const PAGE_URL = 'https://example.test/naval/index.html';
const SCRIPT_URL = 'https://example.test/naval/assets/index-abc.js';
const PAGE = '<!doctype html><title>game</title>';
const SCRIPT = 'console.log("game")';

async function entryFor(url: string, body: string): Promise<[string, PrecacheEntry]> {
  const path = new URL(url).pathname.slice('/naval/'.length);
  return [url, { path, sha256: await sha256Hex(new TextEncoder().encode(body).buffer) }];
}

/** The type a correct host sends: JavaScript for scripts, HTML otherwise. */
const typeFor = (url: string): string =>
  url.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/html';

/** A same-origin, unredirected 200 like the network gives for a file. */
function networkAnswer(body: string, contentType: string): Response {
  const response = new Response(body, { status: 200, headers: { 'Content-Type': contentType } });
  // Node's Response reports type "default"; the worker sees "basic".
  Object.defineProperty(response, 'type', { value: 'basic' });
  return response;
}

/** An in-memory store whose reads or writes can be made to fail. */
class MemoryStore implements FileStore {
  readonly stored = new Map<string, Response>();
  failMatch = false;
  failPut = false;

  match(url: string): Promise<Response | undefined> {
    if (this.failMatch) {
      return Promise.reject(new Error('storage read failed'));
    }
    return Promise.resolve(this.stored.get(url)?.clone());
  }

  put(url: string, response: Response): Promise<void> {
    if (this.failPut) {
      return Promise.reject(new DOMException('over quota', 'QuotaExceededError'));
    }
    this.stored.set(url, response);
    return Promise.resolve();
  }
}

interface Setup {
  readonly context: ServeContext;
  readonly store: MemoryStore;
  readonly fetched: string[];
}

async function setup(
  network: Record<string, string>,
  {
    failOpen = false,
    types = {},
  }: { failOpen?: boolean; types?: Readonly<Record<string, string>> } = {},
): Promise<Setup> {
  const store = new MemoryStore();
  const fetched: string[] = [];
  const entries = new Map([await entryFor(PAGE_URL, PAGE), await entryFor(SCRIPT_URL, SCRIPT)]);
  const context: ServeContext = {
    open: () =>
      failOpen ? Promise.reject(new Error('Cache Storage unavailable')) : Promise.resolve(store),
    fetch: (request) => {
      fetched.push(request.url);
      const body = network[request.url];
      return body === undefined
        ? Promise.reject(new TypeError('offline'))
        : Promise.resolve(networkAnswer(body, types[request.url] ?? typeFor(request.url)));
    },
    entries,
  };
  return { context, store, fetched };
}

describe('refill', () => {
  it("stores a missing file again when it matches this build's hash", async () => {
    const { context, store } = await setup({ [SCRIPT_URL]: SCRIPT });
    const response = await refill(context, new Request(SCRIPT_URL), SCRIPT_URL);
    expect(await response.text()).toBe(SCRIPT);
    expect(store.stored.has(SCRIPT_URL)).toBe(true);
  });

  it('serves but never stores other contents, such as a newer deploy', async () => {
    const { context, store } = await setup({ [SCRIPT_URL]: 'console.log("newer")' });
    const response = await refill(context, new Request(SCRIPT_URL), SCRIPT_URL);
    expect(await response.text()).toBe('console.log("newer")');
    expect(store.stored.size).toBe(0);
  });

  it('serves but never stores a script with a non-JavaScript type', async () => {
    const { context, store } = await setup(
      { [SCRIPT_URL]: SCRIPT },
      { types: { [SCRIPT_URL]: 'text/plain' } },
    );
    const response = await refill(context, new Request(SCRIPT_URL), SCRIPT_URL);
    expect(await response.text()).toBe(SCRIPT);
    expect(store.stored.size).toBe(0);
  });

  it('serves but never stores the page with a non-HTML type', async () => {
    const root = 'https://example.test/naval/';
    const { context, store } = await setup(
      { [root]: PAGE },
      { types: { [root]: 'application/octet-stream' } },
    );
    const response = await servePage(context, new Request(root), PAGE_URL);
    expect(await response.text()).toBe(PAGE);
    expect(store.stored.size).toBe(0);
  });

  it('serves the network answer when the cache write is rejected (quota)', async () => {
    const { context, store } = await setup({ [SCRIPT_URL]: SCRIPT });
    store.failPut = true;
    const response = await refill(context, new Request(SCRIPT_URL), SCRIPT_URL);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(SCRIPT);
  });

  it('serves the network answer when Cache Storage cannot be opened', async () => {
    const { context } = await setup({ [SCRIPT_URL]: SCRIPT }, { failOpen: true });
    const response = await refill(context, new Request(SCRIPT_URL), SCRIPT_URL);
    expect(await response.text()).toBe(SCRIPT);
  });
});

describe('fromCache', () => {
  it('treats a failing read as a miss', async () => {
    const { context, store } = await setup({});
    store.stored.set(PAGE_URL, new Response(PAGE));
    store.failMatch = true;
    expect(await fromCache(context, PAGE_URL)).toBeUndefined();
  });
});

/** The page `servePage` answers from the host's `pages`, and how often it was recorded. */
async function recordedFor(pages: Record<string, string>): Promise<[string, number]> {
  const { context, store } = await setup(pages);
  store.failPut = true;
  let recorded = 0;
  const response = await servePage(
    context,
    new Request('https://example.test/naval/'),
    PAGE_URL,
    () => {
      recorded += 1;
      return Promise.resolve();
    },
  );
  return [await response.text(), recorded];
}

describe('servePage', () => {
  it('serves the cached page without the network', async () => {
    const { context, store, fetched } = await setup({});
    store.stored.set(PAGE_URL, new Response(PAGE));
    const response = await servePage(context, new Request('https://example.test/naval/'), PAGE_URL);
    expect(await response.text()).toBe(PAGE);
    expect(fetched).toEqual([]);
  });

  it('records the new page as one of this build before it answers', async () => {
    const { context, store } = await setup({});
    store.stored.set(PAGE_URL, new Response(PAGE));
    const order: string[] = [];
    const response = await servePage(
      context,
      new Request('https://example.test/naval/'),
      PAGE_URL,
      async () => {
        await Promise.resolve();
        order.push('recorded');
      },
    );
    order.push('answered');
    expect(order).toEqual(['recorded', 'answered']);
    expect(await response.text()).toBe(PAGE);
  });

  it('answers the cached page also when its record cannot be written', async () => {
    const { context, store } = await setup({});
    store.stored.set(PAGE_URL, new Response(PAGE));
    const response = await servePage(
      context,
      new Request('https://example.test/naval/'),
      PAGE_URL,
      quota,
    );
    expect(await response.text()).toBe(PAGE);
  });

  it("records a page from the network only if it is verified as this build's", async () => {
    expect(await recordedFor({ 'https://example.test/naval/': PAGE })).toEqual([PAGE, 1]);
    // The host already serves the next build's page: answered, not recorded.
    expect(await recordedFor({ 'https://example.test/naval/': 'next build' })).toEqual([
      'next build',
      0,
    ]);
  });

  it('serves the network page when the cache is missing it and the write fails', async () => {
    const { context, store } = await setup({ 'https://example.test/naval/': PAGE });
    store.failPut = true;
    const response = await servePage(context, new Request('https://example.test/naval/'), PAGE_URL);
    expect(await response.text()).toBe(PAGE);
  });

  it('serves the network page when Cache Storage cannot be opened', async () => {
    const { context } = await setup({ 'https://example.test/naval/': PAGE }, { failOpen: true });
    const response = await servePage(context, new Request('https://example.test/naval/'), PAGE_URL);
    expect(await response.text()).toBe(PAGE);
  });
});

describe('serveFile', () => {
  it('answers a Range request from the cache', async () => {
    const { context, store, fetched } = await setup({});
    store.stored.set(SCRIPT_URL, new Response(SCRIPT));
    const response = await serveFile(
      context,
      new Request(SCRIPT_URL, { headers: { Range: 'bytes=0-6' } }),
    );
    expect(response.status).toBe(206);
    expect(await response.text()).toBe('console');
    expect(fetched).toEqual([]);
  });

  it('falls back to the network when the cached body cannot be read', async () => {
    const { context, store } = await setup({ [SCRIPT_URL]: SCRIPT });
    const broken = new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new Error('storage read failed'));
        },
      }),
    );
    store.stored.set(SCRIPT_URL, broken);
    // clone() of an errored stream keeps erroring, so every read fails.
    const response = await serveFile(
      context,
      new Request(SCRIPT_URL, { headers: { Range: 'bytes=0-6' } }),
    );
    expect(await response.text()).toBe(SCRIPT);
  });

  it('serves the network answer when a failing read and a failing write meet', async () => {
    const { context, store } = await setup({ [SCRIPT_URL]: SCRIPT });
    store.failMatch = true;
    store.failPut = true;
    const response = await serveFile(context, new Request(SCRIPT_URL));
    expect(await response.text()).toBe(SCRIPT);
  });

  it('does not refill from a partial answer', async () => {
    const { context, store } = await setup({ [SCRIPT_URL]: SCRIPT });
    await serveFile(context, new Request(SCRIPT_URL, { headers: { Range: 'bytes=0-6' } }));
    expect(store.stored.size).toBe(0);
  });
});

/** A cached response that differs from the network's only in a header. */
function storedAnswer(body: string, contentType: string): Response {
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': contentType, 'X-Stored': 'earlier' },
  });
}

/** Every entry of a store as body and headers, to compare stores exactly. */
async function snapshot(store: MemoryStore): Promise<[string, string, string[][]][]> {
  return Promise.all(
    [...store.stored].map(async ([url, response]) => {
      const copy = response.clone();
      return [
        url,
        await copy.text(),
        [...copy.headers].toSorted((a, b) => (a[0] ?? '').localeCompare(b[0] ?? '')),
      ] as [string, string, string[][]];
    }),
  );
}

/** The two files of the test build, as the install sees them. */
const items = async (): Promise<{ entry: PrecacheEntry; key: string }[]> => [
  { entry: (await entryFor(PAGE_URL, PAGE))[1], key: PAGE_URL },
  { entry: (await entryFor(SCRIPT_URL, SCRIPT))[1], key: SCRIPT_URL },
];

/** A network for the install that answers each path from `answers`. */
const network =
  (answers: Record<string, () => Response>) =>
  (entry: PrecacheEntry): Promise<Response> => {
    const answer = answers[entry.path];
    return answer ? Promise.resolve(answer()) : Promise.reject(new TypeError('offline'));
  };

describe('installBuild', () => {
  const good = {
    'index.html': () => networkAnswer(PAGE, 'text/html'),
    'assets/index-abc.js': () => networkAnswer(SCRIPT, 'text/javascript'),
  };

  it('stores every file of a complete install into an empty cache', async () => {
    const store = new MemoryStore();
    await installBuild(await items(), network(good), store);
    expect([...store.stored.keys()].toSorted()).toEqual([SCRIPT_URL, PAGE_URL].toSorted());
  });

  it('leaves an existing cache byte- and header-identical when a file fails', async () => {
    const store = new MemoryStore();
    store.stored.set(PAGE_URL, storedAnswer(PAGE, 'text/html'));
    const before = await snapshot(store);
    // The page verifies (it would carry other headers), the script fails.
    await expect(
      installBuild(
        await items(),
        network({
          'index.html': () => networkAnswer(PAGE, 'text/html'),
          'assets/index-abc.js': () => new Response('down', { status: 503 }),
        }),
        store,
      ),
    ).rejects.toThrow(/503/);
    expect(await snapshot(store)).toEqual(before);
  });

  it('writes nothing over an existing complete cache', async () => {
    const store = new MemoryStore();
    store.stored.set(PAGE_URL, storedAnswer(PAGE, 'text/html'));
    store.stored.set(SCRIPT_URL, storedAnswer(SCRIPT, 'text/javascript'));
    const before = await snapshot(store);
    let puts = 0;
    const put = store.put.bind(store);
    store.put = (url, response) => {
      puts += 1;
      return put(url, response);
    };
    await installBuild(await items(), network(good), store);
    expect(puts).toBe(0);
    expect(await snapshot(store)).toEqual(before);
  });

  it('adds only the missing entries, leaving existing ones as they are', async () => {
    const store = new MemoryStore();
    store.stored.set(PAGE_URL, storedAnswer(PAGE, 'text/html'));
    await installBuild(await items(), network(good), store);
    expect(store.stored.get(PAGE_URL)?.headers.get('X-Stored')).toBe('earlier');
    expect(await store.stored.get(SCRIPT_URL)?.clone().text()).toBe(SCRIPT);
  });

  it('fails for a script with the right bytes but another type, storing nothing', async () => {
    const store = new MemoryStore();
    await expect(
      installBuild(
        await items(),
        network({ ...good, 'assets/index-abc.js': () => networkAnswer(SCRIPT, 'text/plain') }),
        store,
      ),
    ).rejects.toThrow(/content type text\/plain/);
    expect(store.stored.size).toBe(0);
  });

  it('fails for the page with another type than HTML, and for other contents', async () => {
    await expect(
      installBuild(
        await items(),
        network({ ...good, 'index.html': () => networkAnswer(PAGE, 'text/plain') }),
        new MemoryStore(),
      ),
    ).rejects.toThrow(/content type/);
    await expect(
      installBuild(
        await items(),
        network({
          ...good,
          'assets/index-abc.js': () => networkAnswer('other', 'text/javascript'),
        }),
        new MemoryStore(),
      ),
    ).rejects.toThrow(/SHA-256/);
  });
});

describe('refill and the install record', () => {
  it('asks for the record after storing a refilled file', async () => {
    const { context } = await setup({ [SCRIPT_URL]: SCRIPT });
    let recorded = 0;
    const withRecord: ServeContext = {
      ...context,
      recordCache: () => {
        recorded += 1;
        return Promise.resolve();
      },
    };
    await refill(withRecord, new Request(SCRIPT_URL), SCRIPT_URL);
    expect(recorded).toBe(1);
  });

  it('does not ask when nothing was stored', async () => {
    const { context } = await setup({ [SCRIPT_URL]: 'console.log("newer")' });
    let recorded = 0;
    await refill(
      {
        ...context,
        recordCache: () => {
          recorded += 1;
          return Promise.resolve();
        },
      },
      new Request(SCRIPT_URL),
      SCRIPT_URL,
    );
    expect(recorded).toBe(0);
  });

  it('serves the network answer when writing the record fails', async () => {
    const { context, store } = await setup({ [SCRIPT_URL]: SCRIPT });
    const response = await refill(
      { ...context, recordCache: () => Promise.reject(new Error('registry over quota')) },
      new Request(SCRIPT_URL),
      SCRIPT_URL,
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(SCRIPT);
    expect(store.stored.has(SCRIPT_URL)).toBe(true);
  });
});

/** An install registry in memory: one record slot per cache name. */
class MemoryRegistry {
  readonly records = new Map<string, InstallRecord>();

  slot(name: string): RecordSlot {
    return {
      read: () => Promise.resolve(this.records.get(name) ?? null),
      write: (record) => {
        this.records.set(name, record);
        return Promise.resolve();
      },
      remove: () => {
        this.records.delete(name);
        return Promise.resolve();
      },
    };
  }
}

/** An install step that succeeds. */
const ok = (): Promise<void> => Promise.resolve();
/** A cache deletion that must not happen. */
const noDelete = (): Promise<void> => Promise.reject(new Error('must not delete'));

describe('installWithRecord', () => {
  const ROOT = 'https://example.test/';
  const A = cacheName(ROOT, 'a');
  const B = cacheName(ROOT, 'b');
  const C = cacheName(ROOT, 'c');

  it('re-installing a script over its existing cache makes it newer than a worker installed in between', async () => {
    const registry = new MemoryRegistry();
    // A installs (t1), B installs (t2), C installs (t3) and replaces B as waiting.
    await installWithRecord({
      created: true,
      slot: registry.slot(A),
      fresh: { started: 1, tie: 0 },
      install: ok,
      deleteCache: noDelete,
    });
    await installWithRecord({
      created: true,
      slot: registry.slot(B),
      fresh: { started: 2, tie: 0 },
      install: ok,
      deleteCache: noDelete,
    });
    await installWithRecord({
      created: true,
      slot: registry.slot(C),
      fresh: { started: 3, tie: 0 },
      install: ok,
      deleteCache: noDelete,
    });
    // The server rolls back to B: B installs again (t4); its cache still exists.
    await installWithRecord({
      created: false,
      slot: registry.slot(B),
      fresh: { started: 4, tie: 0 },
      install: ok,
      deleteCache: noDelete,
    });
    expect(registry.records.get(B)).toEqual({ started: 4, tie: 0 });
    // C activates: it may delete A, but not B, which installed after it.
    expect(deletableCaches(C, [A, B, C], registry.records)).toEqual([A]);
    // B activates later and deletes A and C.
    expect(deletableCaches(B, [A, B, C], registry.records)).toEqual([A, C]);
  });

  it('a failed re-install puts the previous record back and keeps the cache', async () => {
    const registry = new MemoryRegistry();
    registry.records.set(B, { started: 2, tie: 0.5 });
    await expect(
      installWithRecord({
        created: false,
        slot: registry.slot(B),
        fresh: { started: 4, tie: 0 },
        install: () => Promise.reject(new Error('manifest 503')),
        deleteCache: noDelete,
      }),
    ).rejects.toThrow('manifest 503');
    expect(registry.records.get(B)).toEqual({ started: 2, tie: 0.5 });
  });

  it('a failed install over a cache without a record leaves no record', async () => {
    const registry = new MemoryRegistry();
    await expect(
      installWithRecord({
        created: false,
        slot: registry.slot(B),
        fresh: { started: 4, tie: 0 },
        install: () => Promise.reject(new Error('offline')),
        deleteCache: noDelete,
      }),
    ).rejects.toThrow('offline');
    expect(registry.records.has(B)).toBe(false);
  });

  it('a failed first install deletes the cache it created and its record', async () => {
    const registry = new MemoryRegistry();
    let deleted = 0;
    await expect(
      installWithRecord({
        created: true,
        slot: registry.slot(B),
        fresh: { started: 4, tie: 0 },
        install: () => Promise.reject(new Error('offline')),
        deleteCache: () => {
          deleted += 1;
          return Promise.resolve();
        },
      }),
    ).rejects.toThrow('offline');
    expect(deleted).toBe(1);
    expect(registry.records.has(B)).toBe(false);
  });

  it('installs although its record can be neither read nor written', async () => {
    const broken = {
      read: () => Promise.reject(new Error('gone')),
      write: () => Promise.reject(new Error('QuotaExceededError')),
      remove: () => Promise.reject(new Error('gone')),
    };
    const run = (install: () => Promise<void>): Promise<void> =>
      installWithRecord({
        created: true,
        slot: broken,
        fresh: { started: 1, tie: 0 },
        install,
        deleteCache: noDelete,
      });
    await expect(run(ok)).resolves.toBeUndefined();
    // A failed install still reports its own error.
    await expect(run(() => Promise.reject(new Error('offline')))).rejects.toThrow('offline');
  });
});

/** A storage write over quota. */
const quota = (): Promise<void> => Promise.reject(new Error('QuotaExceededError'));

describe('readTwice', () => {
  it('reads again after a failed read, and never keeps a failure', async () => {
    let calls = 0;
    const flaky = (): Promise<string> => {
      calls += 1;
      return calls === 1 ? Promise.reject(new Error('busy')) : Promise.resolve('a');
    };
    expect(await readTwice(flaky)).toEqual({ ok: true, value: 'a' });
    expect(calls).toBe(2);
  });

  it('reports a failure after two failed reads, and reads anew next time', async () => {
    let calls = 0;
    const broken = (): Promise<string> => {
      calls += 1;
      return Promise.reject(new Error('gone'));
    };
    expect(await readTwice(broken)).toEqual({ ok: false });
    expect(await readTwice(broken)).toEqual({ ok: false });
    expect(calls).toBe(4);
  });
});

describe('pageBuilds', () => {
  it('reads again after a failed lookup instead of keeping it as a miss', async () => {
    let failing = true;
    const builds = pageBuilds(() =>
      failing ? Promise.reject(new Error('busy')) : Promise.resolve('build-a'),
    );
    expect(await builds.lookup('page')).toBeNull();
    failing = false;
    expect(await builds.lookup('page')).toBe('build-a');
    // A found record is kept, even when storage fails later.
    failing = true;
    expect(await builds.lookup('page')).toBe('build-a');
  });

  it('knows a page it has just served, and nothing about a request without a page', async () => {
    const builds = pageBuilds(() => Promise.reject(new Error('gone')));
    builds.remember('page', 'build-b');
    expect(await builds.lookup('page')).toBe('build-b');
    expect(await builds.lookup('')).toBeNull();
  });
});

describe('firstOf', () => {
  it('answers from the first cache that has the file, past one that cannot be read', async () => {
    const broken = { match: () => Promise.reject(new Error('gone')) };
    const old = { match: async (url: string) => (url === 'a' ? new Response('old') : undefined) };
    const own = { match: async (url: string) => (url === 'n' ? undefined : new Response('own')) };
    const store = firstOf(() => Promise.resolve([broken, old, own]), quota);
    expect(await (await store.match('a'))?.text()).toBe('old');
    expect(await (await store.match('b'))?.text()).toBe('own');
    expect(await store.match('n')).toBeUndefined();
  });
});
