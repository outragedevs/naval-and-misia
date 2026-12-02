import { describe, expect, it, vi } from 'vitest';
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
  REFILL_RETRY_TIMEOUT,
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

/** A file the build's list does not have. */
const OUTSIDE_URL = 'https://example.test/naval/elsewhere.json';

/** `context` with its network watched: the cache mode of every request it gets. */
function watchCacheModes(context: ServeContext): { context: ServeContext; seen: RequestCache[] } {
  const seen: RequestCache[] = [];
  const network = context.fetch;
  return {
    seen,
    context: {
      ...context,
      fetch: async (request) => {
        seen.push(request.cache);
        return network(request);
      },
    },
  };
}

/**
 * `context` whose network answers by cache mode: `cached` for a request the
 * HTTP cache may answer (the browser's copy), `network` for one past it;
 * a function that throws stands for a network that cannot be reached.
 * Notes every request's cache mode.
 */
function byCacheMode(
  context: ServeContext,
  cached: () => Response,
  network: () => Response,
): { context: ServeContext; seen: RequestCache[] } {
  const seen: RequestCache[] = [];
  return {
    seen,
    context: {
      ...context,
      fetch: async (request) => {
        seen.push(request.cache);
        return request.cache === 'reload' ? network() : cached();
      },
    },
  };
}

const offline = (): never => {
  throw new TypeError('offline');
};

/** An answer that came by a redirect. */
function redirectedAnswer(body: string, contentType: string): Response {
  const response = networkAnswer(body, contentType);
  Object.defineProperty(response, 'redirected', { value: true });
  return response;
}

/** A kept redirect to the host's error page, answered 200. */
const redirectedErrorPage = (): Response =>
  redirectedAnswer('<!doctype html><h1>Not here</h1>', 'text/html');

/** `value()` after the retry's time (on fake timers). */
async function later<T>(value: () => T): Promise<T> {
  return new Promise<T>((resolve) => {
    setTimeout(() => {
      resolve(value());
    }, REFILL_RETRY_TIMEOUT);
  });
}

describe('refill', () => {
  it("stores a missing file again when it matches this build's hash", async () => {
    const { context, store } = await setup({ [SCRIPT_URL]: SCRIPT });
    const response = await refill(context, new Request(SCRIPT_URL), SCRIPT_URL);
    expect(await response.text()).toBe(SCRIPT);
    expect(store.stored.has(SCRIPT_URL)).toBe(true);
  });

  it("asks as the page does first, and stores the browser's copy of this build's file", async () => {
    const { context, store } = await setup({});
    const modes = byCacheMode(
      context,
      () => networkAnswer(SCRIPT, typeFor(SCRIPT_URL)),
      () => networkAnswer('console.log("never asked")', typeFor(SCRIPT_URL)),
    );
    const response = await refill(modes.context, new Request(SCRIPT_URL), SCRIPT_URL);
    expect(await response.text()).toBe(SCRIPT);
    expect(modes.seen).toEqual(['default']);
    expect(store.stored.has(SCRIPT_URL)).toBe(true);
  });

  it("asks once more past the HTTP cache when the browser's copy is not this build's", async () => {
    const { context, store } = await setup({});
    const modes = byCacheMode(
      context,
      () => networkAnswer('<!doctype html><h1>Not here</h1>', typeFor(SCRIPT_URL)),
      () => networkAnswer(SCRIPT, typeFor(SCRIPT_URL)),
    );
    const response = await refill(modes.context, new Request(SCRIPT_URL), SCRIPT_URL);
    expect(await response.text()).toBe(SCRIPT);
    expect(modes.seen).toEqual(['default', 'reload']);
    expect(store.stored.has(SCRIPT_URL)).toBe(true);
  });

  it("serves the first answer, unstored, when neither is this build's", async () => {
    const { context, store } = await setup({});
    const modes = byCacheMode(
      context,
      () => networkAnswer('console.log("stale")', typeFor(SCRIPT_URL)),
      () => networkAnswer('console.log("newer")', typeFor(SCRIPT_URL)),
    );
    const response = await refill(modes.context, new Request(SCRIPT_URL), SCRIPT_URL);
    expect(await response.text()).toBe('console.log("stale")');
    expect(modes.seen).toEqual(['default', 'reload']);
    expect(store.stored.size).toBe(0);
  });

  it('serves the first answer, unstored, when the request past the HTTP cache gets an HTTP error', async () => {
    const { context, store } = await setup({});
    const modes = byCacheMode(
      context,
      () => networkAnswer('console.log("stale")', typeFor(SCRIPT_URL)),
      () => new Response('not found', { status: 404 }),
    );
    const response = await refill(modes.context, new Request(SCRIPT_URL), SCRIPT_URL);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('console.log("stale")');
    expect(modes.seen).toEqual(['default', 'reload']);
    expect(store.stored.size).toBe(0);
  });

  it("serves the browser's copy when the request past the HTTP cache fails", async () => {
    const { context, store } = await setup({});
    const modes = byCacheMode(
      context,
      () => networkAnswer('console.log("stale")', typeFor(SCRIPT_URL)),
      offline,
    );
    const response = await refill(modes.context, new Request(SCRIPT_URL), SCRIPT_URL);
    expect(await response.text()).toBe('console.log("stale")');
    expect(store.stored.size).toBe(0);
  });

  it('asks once more past the HTTP cache when the first answer is not 2xx (a kept 404)', async () => {
    const { context, store } = await setup({});
    const modes = byCacheMode(
      context,
      () => new Response('not found', { status: 404 }),
      () => networkAnswer(SCRIPT, typeFor(SCRIPT_URL)),
    );
    const response = await refill(modes.context, new Request(SCRIPT_URL), SCRIPT_URL);
    expect(await response.text()).toBe(SCRIPT);
    expect(modes.seen).toEqual(['default', 'reload']);
    expect(store.stored.has(SCRIPT_URL)).toBe(true);
  });

  it('serves the first 404 when the second request gets none of this build either', async () => {
    const { context, store } = await setup({});
    const modes = byCacheMode(
      context,
      () => new Response('not found', { status: 404 }),
      () => new Response('still not found', { status: 404 }),
    );
    const response = await refill(modes.context, new Request(SCRIPT_URL), SCRIPT_URL);
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('not found');
    expect(store.stored.size).toBe(0);
  });

  it('stores the page of a navigation, and never asks a navigation again', async () => {
    const { context, store } = await setup({});
    const modes = byCacheMode(
      context,
      () => networkAnswer(PAGE, typeFor(PAGE_URL)),
      () => networkAnswer(PAGE, typeFor(PAGE_URL)),
    );
    // Node cannot make a navigation request; one that says it is one stands in.
    const navigation = new Request(PAGE_URL);
    Object.defineProperty(navigation, 'mode', { value: 'navigate' });
    const stored = await refill(modes.context, navigation, PAGE_URL);
    expect(await stored.text()).toBe(PAGE);
    expect(store.stored.has(PAGE_URL)).toBe(true);
    const other = byCacheMode(
      context,
      () => new Response('not found', { status: 404 }),
      () => networkAnswer(PAGE, typeFor(PAGE_URL)),
    );
    const missing = await refill(other.context, navigation, PAGE_URL);
    expect(missing.status).toBe(404);
    expect(other.seen).toEqual(['default']);
  });

  it('never asks a file outside the list again, whatever its answer', async () => {
    const { context } = await setup({});
    const modes = byCacheMode(
      context,
      () => new Response('not found', { status: 404 }),
      () => new Response('found', { status: 200 }),
    );
    const response = await refill(modes.context, new Request(OUTSIDE_URL), OUTSIDE_URL);
    expect(response.status).toBe(404);
    expect(modes.seen).toEqual(['default']);
  });

  it('serves the first answer, unstored, when the second request never ends', async () => {
    // Only the timers are faked: hashing the first answer runs as it really does.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { context, store } = await setup({});
      const signals: AbortSignal[] = [];
      const hanging: ServeContext = {
        ...context,
        fetch: async (request) => {
          if (request.cache !== 'reload') {
            return networkAnswer('console.log("stale")', typeFor(SCRIPT_URL));
          }
          signals.push(request.signal);
          return new Promise<Response>(() => undefined);
        },
      };
      const answer = refill(hanging, new Request(SCRIPT_URL), SCRIPT_URL);
      // The first answer is checked before the second request goes out.
      await vi.waitFor(() => {
        expect(signals).toHaveLength(1);
      });
      await vi.advanceTimersByTimeAsync(REFILL_RETRY_TIMEOUT);
      const response = await answer;
      expect(await response.text()).toBe('console.log("stale")');
      expect(store.stored.size).toBe(0);
      // The request that never ended is cancelled.
      expect(signals.map(({ aborted }) => aborted)).toEqual([true]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('serves a good second answer at once, however long storing it takes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { context, store } = await setup({});
      // Opening the cache and writing to it each take the retry's time.
      const slow: FileStore = {
        match: async (url) => store.match(url),
        put: async (url, response) =>
          later(() => {
            store.stored.set(url, response);
          }),
      };
      const modes = byCacheMode(
        { ...context, open: async () => later(() => slow) },
        () => new Response('not found', { status: 404 }),
        () => networkAnswer(SCRIPT, typeFor(SCRIPT_URL)),
      );
      const answer = refill(modes.context, new Request(SCRIPT_URL), SCRIPT_URL);
      let served: Response | undefined;
      void answer.then((response) => {
        served = response;
      });
      await vi.waitFor(() => {
        expect(served).toBeDefined();
      });
      // Served (its body read) while the write is still under way.
      expect(await served?.text()).toBe(SCRIPT);
      expect(store.stored.has(SCRIPT_URL)).toBe(false);
      // The write still lands, after the answer, with the whole file.
      await vi.advanceTimersByTimeAsync(REFILL_RETRY_TIMEOUT * 2);
      expect(await store.stored.get(SCRIPT_URL)?.text()).toBe(SCRIPT);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never asks again a request that already skipped the HTTP cache, and stores a good one', async () => {
    const { context, store } = await setup({});
    const bad = byCacheMode(
      context,
      () => networkAnswer('console.log("never asked")', typeFor(SCRIPT_URL)),
      () => new Response('not found', { status: 404 }),
    );
    const missing = await refill(
      bad.context,
      new Request(SCRIPT_URL, { cache: 'reload' }),
      SCRIPT_URL,
    );
    expect(missing.status).toBe(404);
    expect(bad.seen).toEqual(['reload']);
    const good = byCacheMode(
      context,
      () => networkAnswer('console.log("never asked")', typeFor(SCRIPT_URL)),
      () => networkAnswer(SCRIPT, typeFor(SCRIPT_URL)),
    );
    await refill(good.context, new Request(SCRIPT_URL, { cache: 'reload' }), SCRIPT_URL);
    expect(good.seen).toEqual(['reload']);
    expect(store.stored.has(SCRIPT_URL)).toBe(true);
  });

  it('hands the background write to waitUntil, without holding up the answer', async () => {
    const { context, store } = await setup({});
    let finishWrite: (() => void) | undefined;
    const held: FileStore = {
      match: async (url) => store.match(url),
      put: async (url, response) =>
        new Promise<void>((resolve) => {
          finishWrite = () => {
            store.stored.set(url, response);
            resolve();
          };
        }),
    };
    const kept: Promise<unknown>[] = [];
    const modes = byCacheMode(
      { ...context, open: async () => held, waitUntil: (promise) => kept.push(promise) },
      () => new Response('not found', { status: 404 }),
      () => networkAnswer(SCRIPT, typeFor(SCRIPT_URL)),
    );
    // Answered while the write is still waiting.
    const response = await refill(modes.context, new Request(SCRIPT_URL), SCRIPT_URL);
    expect(await response.text()).toBe(SCRIPT);
    expect(kept).toHaveLength(1);
    let settled = false;
    void kept[0]?.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    finishWrite?.();
    await kept[0];
    expect(store.stored.has(SCRIPT_URL)).toBe(true);
  });

  it.each(['no-store', 'only-if-cached', 'no-cache', 'force-cache'] as const)(
    'never asks again a request whose cache mode its sender chose (%s)',
    async (cache) => {
      const { context, store } = await setup({});
      const modes = byCacheMode(
        context,
        () => new Response('not found', { status: 404 }),
        () => networkAnswer(SCRIPT, typeFor(SCRIPT_URL)),
      );
      // Node rejects some modes on a request it makes; the mode is what counts here.
      const request = new Request(SCRIPT_URL);
      Object.defineProperty(request, 'cache', { value: cache });
      const response = await refill(modes.context, request, SCRIPT_URL);
      expect(response.status).toBe(404);
      expect(modes.seen).toEqual([cache]);
      expect(store.stored.size).toBe(0);
    },
  );

  it('asks once more past the HTTP cache when the first answer was redirected', async () => {
    const { context, store } = await setup({});
    const fixed = byCacheMode(context, redirectedErrorPage, () =>
      networkAnswer(SCRIPT, typeFor(SCRIPT_URL)),
    );
    const good = await refill(fixed.context, new Request(SCRIPT_URL), SCRIPT_URL);
    expect(await good.text()).toBe(SCRIPT);
    expect(fixed.seen).toEqual(['default', 'reload']);
    expect(store.stored.has(SCRIPT_URL)).toBe(true);
  });

  it('serves the first redirected answer, unstored, when the second is redirected too', async () => {
    const { context, store } = await setup({});
    // Even this build's bytes: a redirected answer is never stored.
    const redirectedScript = (): Response => redirectedAnswer(SCRIPT, typeFor(SCRIPT_URL));
    const modes = byCacheMode(context, redirectedScript, redirectedScript);
    const response = await refill(modes.context, new Request(SCRIPT_URL), SCRIPT_URL);
    expect(response.redirected).toBe(true);
    expect(modes.seen).toEqual(['default', 'reload']);
    expect(store.stored.size).toBe(0);
  });

  it('never asks past the HTTP cache after a network error', async () => {
    const { context, store } = await setup({});
    const modes = byCacheMode(context, offline, () => networkAnswer(SCRIPT, typeFor(SCRIPT_URL)));
    await expect(refill(modes.context, new Request(SCRIPT_URL), SCRIPT_URL)).rejects.toThrow(
      'offline',
    );
    expect(modes.seen).toEqual(['default']);
    expect(store.stored.size).toBe(0);
  });

  it('keeps the request, HTTP cache included, for a file outside the list', async () => {
    const { context } = await setup({ [OUTSIDE_URL]: 'outside' });
    const modes = watchCacheModes(context);
    const response = await refill(modes.context, new Request(OUTSIDE_URL), OUTSIDE_URL);
    expect(await response.text()).toBe('outside');
    expect(modes.seen).toEqual(['default']);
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
