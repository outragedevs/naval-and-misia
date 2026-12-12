import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BUILD_QUESTION,
  cacheName,
  clientRecordUrl,
  CLIENT_REGISTRY,
  INSTALL_REGISTRY,
  installRecordUrl,
  sha256Hex,
  SKIP_WAITING,
  SKIP_WAITING_INSTALL_PAUSE,
  SKIP_WAITING_RETRIES,
  VERSION_FILE,
} from './precache';

/**
 * Runs the real worker (sw.ts) against a fake Cache Storage whose reads and
 * writes can be made to fail, with several builds on one origin, as browsers
 * run them: each `start` is a fresh worker instance with an empty memory.
 */
const SCOPE = 'https://example.test/';
/** Taken before any test fakes the timers. */
const realSetTimeout = globalThis.setTimeout;
const REGISTRIES = new Set([CLIENT_REGISTRY, INSTALL_REGISTRY]);

type Operation = 'match' | 'put' | 'keys' | 'delete';
const urlOf = (key: string | Request): string => (typeof key === 'string' ? key : key.url);

class FakeStorage {
  readonly data = new Map<string, Map<string, string>>();
  /** Throws for the storage operations that should fail. */
  fails: (name: string, operation: Operation) => boolean = () => false;

  private check(name: string, operation: Operation): void {
    if (this.fails(name, operation)) {
      throw new Error(`${operation} failed`);
    }
  }
  has = async (name: string): Promise<boolean> => this.data.has(name);
  keys = async (): Promise<string[]> => [...this.data.keys()];
  delete = async (name: string): Promise<boolean> => this.data.delete(name);
  match = async (key: string, { cacheName: name }: { cacheName: string }) => {
    this.check(name, 'match');
    const body = this.data.get(name)?.get(key);
    return body === undefined ? undefined : new Response(body);
  };
  open = async (name: string) => {
    const files = this.data.get(name) ?? new Map<string, string>();
    this.data.set(name, files);
    return {
      match: (key: string | Request) => this.match(urlOf(key), { cacheName: name }),
      put: async (key: string | Request, response: Response): Promise<void> => {
        this.check(name, 'put');
        files.set(urlOf(key), await response.text());
      },
      keys: async (): Promise<Request[]> => {
        this.check(name, 'keys');
        return [...files.keys()].map((url) => new Request(url));
      },
      delete: async (key: string | Request): Promise<boolean> => {
        this.check(name, 'delete');
        return files.delete(urlOf(key));
      },
    };
  };
}

interface Client {
  readonly id: string;
  readonly url: string;
}

type Files = Readonly<Record<string, string>>;
const TYPES: Record<string, string> = { html: 'text/html', js: 'text/javascript' };

/** One origin: its storage, its open pages and what its host serves. */
class Origin {
  readonly storage = new FakeStorage();
  open: Client[] = [];
  controlled = new Set<string>();
  host: Files = {};
  published: string | null | undefined;
  clock = 1_000;

  page(id: string, controlled = true, path = ''): string {
    this.open.push({ id, url: `${SCOPE}${path}` });
    if (controlled) {
      this.controlled.add(id);
    }
    return id;
  }

  close(id: string): void {
    this.open = this.open.filter((client) => client.id !== id);
  }

  /** Puts a build in place as a worker from before any page records left it. */
  async legacy(version: string, files: Files): Promise<string> {
    const name = cacheName(SCOPE, version);
    const cache = await this.storage.open(name);
    for (const [path, body] of Object.entries(files)) {
      // oxlint-disable-next-line no-await-in-loop -- in order
      await cache.put(`${SCOPE}${path}`, new Response(body));
    }
    const installs = await this.storage.open(INSTALL_REGISTRY);
    this.clock += 1;
    await installs.put(
      installRecordUrl(name, SCOPE),
      new Response(JSON.stringify({ started: this.clock, tie: 0 })),
    );
    return name;
  }

  /**
   * Starts a worker instance of a build. `own` is the worker as it sees
   * itself (`self.serviceWorker`); without it, the registration has no
   * waiting worker either, so the worker never retries skipWaiting.
   */
  async start(version: string, files: Files, own?: { state: string }, scriptFile = 'sw.js') {
    const handlers = new Map<string, (event: unknown) => void>();
    let skipped = 0;
    const list = await Promise.all(
      Object.entries(files).map(async ([path, body]) => ({
        path,
        sha256: await sha256Hex(new TextEncoder().encode(body).buffer),
      })),
    );
    vi.resetModules();
    vi.stubGlobal('NAVAL_PRECACHE_MANIFEST', { version, files: list });
    vi.stubGlobal('caches', this.storage);
    vi.stubGlobal('location', { href: new URL(scriptFile, SCOPE).href });
    vi.stubGlobal('registration', { scope: SCOPE });
    vi.stubGlobal('serviceWorker', own);
    vi.stubGlobal('skipWaiting', async () => {
      skipped += 1;
    });
    vi.stubGlobal('clients', {
      claim: async () => {
        this.controlled = new Set(this.open.map((client) => client.id));
      },
      matchAll: async (options?: { includeUncontrolled?: boolean }) =>
        this.open.filter(
          (client) => options?.includeUncontrolled === true || this.controlled.has(client.id),
        ),
    });
    vi.stubGlobal('addEventListener', (type: string, handler: (event: unknown) => void) => {
      handlers.set(type, handler);
    });
    vi.stubGlobal('fetch', async (input: string | Request) => {
      const path = new URL(urlOf(input)).pathname.slice(1) || 'index.html';
      if (path === VERSION_FILE) {
        return this.published === null
          ? new Response(null, { status: 404 })
          : Response.json({ version: this.published ?? version });
      }
      const body = this.host[path];
      if (body === undefined) {
        throw new TypeError('offline');
      }
      const type = TYPES[path.split('.').pop() ?? ''] ?? 'text/plain';
      const response = new Response(body, { headers: { 'Content-Type': type } });
      Object.defineProperty(response, 'type', { value: 'basic' });
      return response;
    });
    await import('./sw');

    const dispatch = async (type: string, fields: object = {}): Promise<Response | undefined> => {
      const waits: Promise<unknown>[] = [];
      let answer: Promise<Response> | undefined;
      handlers.get(type)?.({
        ...fields,
        waitUntil: (promise: Promise<unknown>) => waits.push(promise),
        respondWith: (promise: Promise<Response>) => {
          answer = promise;
        },
      });
      const response = await answer;
      await Promise.all(waits);
      return response;
    };
    /**
     * Runs the install event, its pause before the second skipWaiting on
     * fake timers (advanced exactly to each timer due within the event).
     */
    const install = async (): Promise<void> => {
      this.clock += 1;
      vi.spyOn(Date, 'now').mockReturnValue(this.clock);
      const ownTimers = !vi.isFakeTimers();
      if (ownTimers) {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      }
      let settled = false;
      const done = dispatch('install').finally(() => {
        settled = true;
      });
      done.catch(() => undefined);
      for (;;) {
        // A real turn of the event loop: the fake storage and hashing go on.
        // oxlint-disable-next-line no-await-in-loop -- in order
        await new Promise((resolve) => {
          realSetTimeout(resolve, 0);
        });
        if (settled) {
          break;
        }
        // oxlint-disable-next-line no-await-in-loop -- in order
        await vi.advanceTimersToNextTimerAsync();
      }
      if (ownTimers) {
        vi.useRealTimers();
      }
      await done;
      vi.restoreAllMocks();
    };
    return {
      name: cacheName(SCOPE, version),
      skipped: () => skipped,
      install,
      activate: () => dispatch('activate'),
      /** The text a page gets for a file, or `failed`. */
      file: async (clientId: string, path: string): Promise<string> =>
        dispatch('fetch', {
          request: new Request(`${SCOPE}${path}`),
          clientId,
          resultingClientId: '',
        }).then(
          async (response) => (response ? response.text() : 'not handled'),
          () => 'failed',
        ),
      /** Asks the worker as a page does (src/pwa/register.ts); its answer's `older`. */
      ask: async (id: string, script?: string, path = ''): Promise<unknown> => {
        const answers: unknown[] = [];
        await dispatch('message', {
          data: { type: BUILD_QUESTION, script: script && `${SCOPE}${script}` },
          ports: [{ postMessage: (data: unknown) => answers.push(data) }],
          source: { id, url: `${SCOPE}${path}` },
        });
        return answers.length === 1 ? Reflect.get(Object(answers[0]), 'older') : 'no answer';
      },
      /** Sends a message as `source` does; the worker gives no answer. */
      message: async (data: unknown, source: unknown): Promise<void> => {
        await dispatch('message', { data, ports: [], source });
      },
      /**
       * Opens a new page through the worker and answers its HTML. `known`:
       * the browser tells the worker which page that is (not Safari 15).
       */
      navigate: async (id: string, known = true): Promise<string> => {
        const request = new Request(SCOPE);
        Object.defineProperty(request, 'mode', { value: 'navigate' });
        const response = await dispatch('fetch', {
          request,
          clientId: '',
          ...(known ? { resultingClientId: id } : {}),
        });
        this.page(id);
        return (await response?.text()) ?? '';
      },
    };
  }

  /** The build cache recorded for a page, if any. */
  recordOf(id: string): string | undefined {
    const text = this.storage.data.get(CLIENT_REGISTRY)?.get(clientRecordUrl(id, SCOPE));
    return text === undefined ? undefined : String(Reflect.get(Object(JSON.parse(text)), 'cache'));
  }

  names(): string[] {
    return [...this.storage.data.keys()].filter((name) => !REGISTRIES.has(name));
  }
}

const build = (version: string): Files => ({
  'index.html': `page ${version}`,
  [`audio/index-${version}.json`]: `index ${version}`,
  [`assets/index-${version}.js`]: `script ${version}`,
});
/** skipWaiting calls of a successful install: at its end, and after a pause. */
const INSTALL_SKIPS = 2;

const A = build('a');
/** Build A as it was made before the sound index had a hash in its name. */
const LEGACY_A = { ...A, 'audio/index.json': 'index a' };
const B = build('b');
const C = build('c');

/** Deploys a build on the host, installs and activates it. */
async function deploy(origin: Origin, version: string, files: Files) {
  origin.host = files;
  const worker = await origin.start(version, files);
  await worker.install();
  await worker.activate();
  return worker;
}

/** Every file of build A, as a page of build A must get it, also offline. */
async function expectBuildA(
  worker: { file(id: string, path: string): Promise<string> },
  page: string,
): Promise<void> {
  expect(await worker.file(page, 'audio/index-a.json')).toBe('index a');
  expect(await worker.file(page, 'assets/index-a.js')).toBe('script a');
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a new build', () => {
  it.each([
    [null, 'sw.js'],
    ['a', 'sw-b.js'],
  ] as const)(
    'rejects a downloaded build whose published release is %s at %s',
    async (published, script) => {
      const origin = new Origin();
      const previous = await deploy(origin, 'a', A);
      origin.host = B;
      origin.published = published;
      // Both URLs must verify their publication, including a browser update
      // at sw.js whose older files are still available and internally consistent.
      const candidate = await origin.start('b', B, undefined, script);
      await expect(candidate.install()).rejects.toThrow('release is not published');
      expect(origin.names()).toEqual([previous.name]);
      expect(candidate.skipped()).toBe(0);
    },
  );

  it('rejects a versioned script URL carrying a different build before caching it', async () => {
    const origin = new Origin();
    origin.host = B;
    const worker = await origin.start('1111111111111111', B, undefined, 'sw-2222222222222222.js');
    await expect(worker.install()).rejects.toThrow('release does not match');
    expect(await origin.storage.keys()).toEqual([]);
    expect(worker.skipped()).toBe(0);
  });

  it('takes over at once from a worker without any bookkeeping, and breaks no open game', async () => {
    const origin = new Origin();
    const old = await origin.legacy('a', LEGACY_A);
    const page = origin.page('legacy');
    const b = await deploy(origin, 'b', B);
    expect(b.skipped()).toBe(INSTALL_SKIPS);
    origin.host = {};
    await expectBuildA(b, page);
    expect(await b.file(page, 'audio/index.json')).toBe('index a');
    // A reload opens the new build, with files of the new build only.
    expect(await b.navigate('reloaded')).toBe('page b');
    expect(await b.file('reloaded', 'audio/index-b.json')).toBe('index b');
    // The open game has no record: nothing is deleted, however many builds
    // come, and it still gets its own files, not those of the builds between.
    const c = await deploy(origin, 'c', C);
    expect(origin.names()).toEqual([old, b.name, c.name]);
    origin.host = {};
    await expectBuildA(c, page);
    expect(await c.file(page, 'audio/index.json')).toBe('index a');
    expect(await c.file('reloaded', 'audio/index-b.json')).toBe('index b');
  });

  it('takes over and deletes nothing when no bookkeeping can be written', async () => {
    const origin = new Origin();
    await origin.legacy('a', A);
    await origin.legacy('a2', A);
    const page = origin.page('legacy');
    origin.storage.fails = (name, operation) => operation === 'put' && REGISTRIES.has(name);
    const b = await deploy(origin, 'b', B);
    expect(b.skipped()).toBe(INSTALL_SKIPS);
    expect(origin.names()).toHaveLength(3);
    origin.host = {};
    await expectBuildA(b, page);
    // A page that cannot be recorded still opens, and knows its own build.
    expect(await b.navigate('new')).toBe('page b');
    expect(await b.file('new', 'audio/index-b.json')).toBe('index b');
    origin.close(page);
    await b.navigate('another');
    expect(origin.names()).toHaveLength(3);
  });

  it.each(['match', 'keys'] as const)(
    'takes over and deletes nothing when no bookkeeping can be read (%s)',
    async (failing) => {
      const origin = new Origin();
      await origin.legacy('a0', A);
      await origin.legacy('a', A);
      const page = origin.page('legacy');
      origin.storage.fails = (name, operation) =>
        operation === failing &&
        (failing === 'match' || name === CLIENT_REGISTRY) &&
        REGISTRIES.has(name);
      await origin.storage.open(CLIENT_REGISTRY);
      const b = await deploy(origin, 'b', B);
      expect(b.skipped()).toBe(INSTALL_SKIPS);
      expect(origin.names()).toHaveLength(3);
      // The open game still finds its files, also offline.
      origin.host = {};
      await expectBuildA(b, page);
    },
  );

  it('finds the files of an open game after a rollback that could not be recorded', async () => {
    const origin = new Origin();
    await deploy(origin, 'b', B);
    await deploy(origin, 'a', A);
    const page = origin.page('unrecorded');
    origin.storage.fails = (name, operation) => operation === 'put' && REGISTRIES.has(name);
    // Build B again: its install record still says it is older than A.
    const b = await deploy(origin, 'b', B);
    expect(b.skipped()).toBe(INSTALL_SKIPS);
    origin.host = {};
    expect(await b.file(page, 'assets/index-a.js')).toBe('script a');
  });

  it('does not take over, and leaves nothing behind, when a file is missing', async () => {
    const origin = new Origin();
    const a = await deploy(origin, 'a', A);
    origin.host = { ...B, 'assets/index-b.js': 'something else' };
    const b = await origin.start('b', B);
    await expect(b.install()).rejects.toThrow('precache');
    expect(b.skipped()).toBe(0);
    expect(origin.names()).toEqual([a.name]);
  });
});

describe('an open page', () => {
  it('keeps its build when it opened after the next build had installed', async () => {
    // Finding: its HTML comes from A between the install and the activation of B.
    const origin = new Origin();
    const a = await deploy(origin, 'a', A);
    origin.host = B;
    const b = await origin.start('b', B);
    await b.install();
    expect(await a.navigate('late')).toBe('page a');
    await b.activate();
    origin.host = {};
    await expectBuildA(b, 'late');
  });

  it('keeps its build after the worker restarts, through two further builds', async () => {
    const origin = new Origin();
    const a = await deploy(origin, 'a', A);
    await a.navigate('page');
    await deploy(origin, 'b', B);
    await deploy(origin, 'c', C);
    origin.host = {};
    // A fresh instance: nothing is left in memory.
    await expectBuildA(await origin.start('c', C), 'page');
    expect(origin.names()).toContain(a.name);
  });

  it('gets a file without a hash in its name from the build its record names', async () => {
    const origin = new Origin();
    const a = await deploy(origin, 'a', A);
    await a.navigate('page a');
    const b = await deploy(origin, 'b', B);
    await b.navigate('page b');
    const c = await deploy(origin, 'c', C);
    expect(await c.file('page a', 'index.html')).toBe('page a');
    expect(await c.file('page b', 'index.html')).toBe('page b');
  });

  it('keeps its build when its record cannot be read for a moment', async () => {
    const origin = new Origin();
    const a = await deploy(origin, 'a', A);
    await a.navigate('page');
    const b = await deploy(origin, 'b', B);
    origin.host = {};
    origin.storage.fails = (name, operation) => name === CLIENT_REGISTRY && operation === 'match';
    await expectBuildA(b, 'page');
    origin.storage.fails = () => false;
    await expectBuildA(b, 'page');
  });

  it('without a worker is recorded once it says which build it runs', async () => {
    const origin = new Origin();
    origin.page('first', false);
    const a = await deploy(origin, 'a', A);
    expect(origin.recordOf('first')).toBeUndefined();
    expect(await a.ask('first', 'assets/index-a.js')).toBeNull();
    expect(origin.recordOf('first')).toBe(a.name);
    await expectBuildA(await deploy(origin, 'b', B), 'first');
  });

  it('keeps its sound index when all records are cleared and two older builds are kept', async () => {
    const origin = new Origin();
    const a = await deploy(origin, 'a', A);
    await a.navigate('page a');
    const b = await deploy(origin, 'b', B);
    await b.navigate('page b');
    for (const registry of REGISTRIES) {
      origin.storage.data.delete(registry);
    }
    const c = await deploy(origin, 'c', C);
    origin.host = {};
    await expectBuildA(c, 'page a');
    expect(await c.file('page b', 'audio/index-b.json')).toBe('index b');
    expect(await c.file('page b', 'assets/index-b.js')).toBe('script b');
  });
});

/** Worker A, whose cache lost some files, answers the page the host has: build B's. */
async function nextPageUnder(evicted: (path: string) => boolean) {
  const origin = new Origin();
  const a = await deploy(origin, 'a', A);
  const files = origin.storage.data.get(a.name);
  for (const url of files?.keys() ?? []) {
    if (evicted(url)) {
      files?.delete(url);
    }
  }
  origin.host = B;
  expect(await a.navigate('page')).toBe('page b');
  const b = await origin.start('b', B);
  await b.install();
  await b.activate();
  origin.host = {};
  return { origin, b };
}

describe('a page of the next build from the network, when its own page was evicted', () => {
  it.each([
    ['everything', () => true],
    ['only the page', (url: string) => url.endsWith('index.html')],
  ])(
    'is not recorded as a page of the old build, and gets its own files (%s evicted)',
    async (_, evicted) => {
      const { origin, b } = await nextPageUnder(evicted);
      expect(origin.storage.data.get(CLIENT_REGISTRY)?.size ?? 0).toBe(0);
      expect(await b.file('page', 'assets/index-b.js')).toBe('script b');
      expect(await b.file('page', 'audio/index-b.json')).toBe('index b');
    },
  );
});

describe('a page the browser does not name at its navigation (Safari 15)', () => {
  it('is recorded when it says which script it runs, so old caches still go', async () => {
    const origin = new Origin();
    const a = await deploy(origin, 'a', A);
    expect(await a.navigate('page', false)).toBe('page a');
    expect(origin.storage.data.get(CLIENT_REGISTRY)?.size ?? 0).toBe(0);
    expect(await a.ask('page', 'assets/index-a.js')).toBeNull();
    expect(origin.recordOf('page')).toBe(a.name);

    // It keeps its build through two updates, and its worker's restart.
    const b = await deploy(origin, 'b', B);
    const c = await deploy(origin, 'c', C);
    origin.host = {};
    await expectBuildA(await origin.start('c', C), 'page');
    expect(origin.names()).toEqual([a.name, b.name, c.name]);

    // Closed, its cache goes once every open page has said what it runs.
    await c.navigate('next', false);
    origin.close('page');
    await c.navigate('another', false);
    expect(origin.names()).toEqual([a.name, b.name, c.name]);
    await c.ask('next', 'assets/index-c.js');
    expect(origin.names()).toEqual([a.name, b.name, c.name]);
    await c.ask('another', 'assets/index-c.js');
    expect(origin.names()).toEqual([b.name, c.name]);
  });

  it('is recorded as a page of the older build when a newer worker took over meanwhile', async () => {
    const origin = new Origin();
    const a = await deploy(origin, 'a', A);
    await a.navigate('page', false);
    const b = await deploy(origin, 'b', B);
    expect(await b.ask('page', 'assets/index-a.js')).toBe(a.name);
    expect(origin.recordOf('page')).toBe(a.name);
  });

  it('counts as a page of the running build when that build has the same script', async () => {
    const origin = new Origin();
    const a = await deploy(origin, 'a', A);
    await a.navigate('page', false);
    const b = await deploy(origin, 'b', { ...A, 'index.html': 'other page, same script' });
    expect(await b.ask('page', 'assets/index-a.js')).toBeNull();
    expect(origin.recordOf('page')).toBe(b.name);
    await expectBuildA(b, 'page');
  });

  it('stays unrecorded when two older builds have its script', async () => {
    const origin = new Origin();
    const a = await deploy(origin, 'a', A);
    await a.navigate('page', false);
    await deploy(origin, 'a2', A);
    const b = await deploy(origin, 'b', B);
    expect(await b.ask('page', 'assets/index-a.js')).toBeNull();
    expect(origin.recordOf('page')).toBeUndefined();
    origin.host = {};
    await expectBuildA(b, 'page');
    expect(origin.names()).toHaveLength(3);
  });
});

describe('a waiting worker', () => {
  it('skips waiting when a page of the origin asks it to, and for nobody else', async () => {
    const origin = new Origin();
    await deploy(origin, 'a', A);
    origin.host = B;
    const b = await origin.start('b', B);
    await b.install();
    // The install itself asks (twice); the browser may lose those calls.
    expect(b.skipped()).toBe(INSTALL_SKIPS);
    const ask = { type: SKIP_WAITING };
    await b.message(ask, { id: 'p', type: 'window', url: SCOPE });
    expect(b.skipped()).toBe(INSTALL_SKIPS + 1);
    for (const source of [
      { id: 'x', type: 'window', url: 'https://elsewhere.test/' },
      { id: 'w', type: 'worker', url: `${SCOPE}worker.js` },
      null,
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- in order
      await b.message(ask, source);
    }
    await b.message({ type: 'other' }, { id: 'p', type: 'window', url: SCOPE });
    expect(b.skipped()).toBe(INSTALL_SKIPS + 1);
    // Nothing else changed: no build question was answered, no cache added.
    expect(origin.names()).toEqual([cacheName(SCOPE, 'a'), b.name]);
  });
});

describe('a worker whose skipWaiting is lost', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('calls it again by itself while it waits, a few times at most', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const origin = new Origin();
    origin.host = A;
    const own = { state: 'installing' };
    const a = await origin.start('a', A, own);
    await a.install();
    own.state = 'installed';
    expect(a.skipped()).toBe(INSTALL_SKIPS);
    const last = SKIP_WAITING_RETRIES.at(-1) ?? 0;
    for (const [index, at] of SKIP_WAITING_RETRIES.entries()) {
      // oxlint-disable-next-line no-await-in-loop -- in order
      await vi.advanceTimersByTimeAsync(at - (SKIP_WAITING_RETRIES[index - 1] ?? 0) - 1);
      expect(a.skipped()).toBe(INSTALL_SKIPS + index);
      // oxlint-disable-next-line no-await-in-loop -- in order
      await vi.advanceTimersByTimeAsync(1);
      expect(a.skipped()).toBe(INSTALL_SKIPS + 1 + index);
    }
    await vi.advanceTimersByTimeAsync(10 * last);
    expect(a.skipped()).toBe(INSTALL_SKIPS + SKIP_WAITING_RETRIES.length);
  });

  it('keeps going while the browser still finishes its install', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const origin = new Origin();
    origin.host = A;
    const own = { state: 'installing' };
    const a = await origin.start('a', A, own);
    await a.install();
    // Still `installing` at the first retry: storing the registration took long.
    await vi.advanceTimersByTimeAsync(SKIP_WAITING_RETRIES[0] ?? 0);
    expect(a.skipped()).toBe(INSTALL_SKIPS + 1);
    own.state = 'installed';
    await vi.advanceTimersByTimeAsync(10 * (SKIP_WAITING_RETRIES.at(-1) ?? 0));
    expect(a.skipped()).toBe(INSTALL_SKIPS + SKIP_WAITING_RETRIES.length);
  });

  it('stops once it is redundant', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const origin = new Origin();
    origin.host = A;
    const own = { state: 'installed' };
    const a = await origin.start('a', A, own);
    await a.install();
    own.state = 'redundant';
    await vi.advanceTimersByTimeAsync(10 * (SKIP_WAITING_RETRIES.at(-1) ?? 0));
    expect(a.skipped()).toBe(INSTALL_SKIPS);
  });

  it('stops as soon as it has activated', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const origin = new Origin();
    origin.host = A;
    const own = { state: 'installing' };
    const a = await origin.start('a', A, own);
    await a.install();
    own.state = 'installed';
    await vi.advanceTimersByTimeAsync(SKIP_WAITING_RETRIES[0] ?? 0);
    expect(a.skipped()).toBe(INSTALL_SKIPS + 1);
    own.state = 'activating';
    await vi.advanceTimersByTimeAsync(10 * (SKIP_WAITING_RETRIES.at(-1) ?? 0));
    expect(a.skipped()).toBe(INSTALL_SKIPS + 1);
  });

  it('calls it a second time within its install, after a short pause', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const origin = new Origin();
    origin.host = A;
    const a = await origin.start('a', A, { state: 'installing' });
    // install() returns once the install event is done: both calls are in.
    await a.install();
    expect(a.skipped()).toBe(2);
    expect(SKIP_WAITING_INSTALL_PAUSE).toBeLessThan(1_000);
  });

  it('does not retry when it activated right after its install', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const origin = new Origin();
    origin.host = A;
    const own = { state: 'installing' };
    const a = await origin.start('a', A, own);
    await a.install();
    own.state = 'activated';
    await vi.advanceTimersByTimeAsync(10 * (SKIP_WAITING_RETRIES.at(-1) ?? 0));
    expect(a.skipped()).toBe(INSTALL_SKIPS);
  });
});

describe('a build question', () => {
  it('never changes a record', async () => {
    const origin = new Origin();
    const a = await deploy(origin, 'a', A);
    await a.navigate('page');
    const b = await deploy(origin, 'b', B);
    expect(await b.ask('page', 'assets/index-b.js')).toBe(a.name);
    expect(origin.recordOf('page')).toBe(a.name);
  });

  it('writes again a record that could not be written at the navigation', async () => {
    const origin = new Origin();
    const a = await deploy(origin, 'a', A);
    origin.storage.fails = (_, operation) => operation === 'put';
    await a.navigate('page');
    origin.storage.fails = () => false;
    await a.ask('page', 'assets/unknown.js');
    expect(origin.recordOf('page')).toBe(a.name);
  });

  it.each([
    ['of an unknown build', 'page', 'assets/index-z.js', ''],
    ['without a script', 'page', undefined, ''],
    ['of a page that is not the game', 'page', 'assets/index-a.js', 'privacy.html'],
    ['of nobody', '', 'assets/index-a.js', ''],
  ])('%s records nothing', async (_, id, script, path) => {
    const origin = new Origin();
    const a = await deploy(origin, 'a', A);
    expect(await a.ask(id, script, path)).toBeNull();
    expect(origin.storage.data.get(CLIENT_REGISTRY)?.size ?? 0).toBe(0);
  });

  it('is answered, and changes no record, while records cannot be read', async () => {
    const origin = new Origin();
    const a = await deploy(origin, 'a', A);
    await a.navigate('page');
    const b = await deploy(origin, 'b', B);
    origin.storage.fails = (name, operation) => name === CLIENT_REGISTRY && operation === 'match';
    expect(await b.ask('page', 'assets/index-b.js')).toBeNull();
    expect(origin.recordOf('page')).toBe(a.name);
  });
});

describe('cleanup', () => {
  it('keeps the previous build and deletes the ones before it once their pages are closed', async () => {
    const origin = new Origin();
    const a = await deploy(origin, 'a', A);
    await a.navigate('page');
    const b = await deploy(origin, 'b', B);
    const c = await deploy(origin, 'c', C);
    expect(origin.names()).toEqual([a.name, b.name, c.name]);
    origin.close('page');
    // Another site's page under the scope has no record and needs none.
    origin.page('privacy', true, 'privacy.html');
    await c.navigate('next');
    expect(origin.names()).toEqual([b.name, c.name]);
  });
});
