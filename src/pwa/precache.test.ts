import { describe, expect, it } from 'vitest';
import {
  acceptableType,
  cacheName,
  cacheScope,
  cleanupPlan,
  cachesInUse,
  CLIENT_REGISTRY,
  clientIdOf,
  clientRecordUrl,
  isPrecached,
  deletableCaches,
  INSTALL_REGISTRY,
  installRecordUrl,
  parsePageRecord,
  RECORD_GRACE,
  BUILD_QUESTION,
  isSkipWaitingRequest,
  parseBuildQuestion,
  SKIP_WAITING,
  parseInstallRecord,
  recordedBuild,
  recordForRefill,
  startedBefore,
  type InstallRecord,
  precacheFetchUrl,
  precacheUrl,
  precacheEntries,
  selectPrecached,
  sha256Hex,
  toHex,
  verifyPrecached,
  versionSource,
  deployVersion,
  type BuiltFile,
} from './precache';

const built: BuiltFile[] = [
  { path: 'manifest.webmanifest', hash: 'm1' },
  { path: 'sw.js', hash: 's1' },
  { path: 'assets/index-abc.js', hash: 'j1' },
  { path: 'assets/index-abc.js.map', hash: 'p1' },
  { path: 'index.html', hash: 'h1' },
  { path: 'audio/index.json', hash: 'a1' },
  { path: 'audio/meow.mp3', hash: 'a2' },
  { path: 'audio/.DS_Store', hash: 'x1' },
  { path: '.hidden', hash: 'x2' },
];

describe('isPrecached', () => {
  it('keeps the page, the manifest, assets and audio', () => {
    const paths = ['index.html', 'manifest.webmanifest', 'assets/a-1.png', 'audio/meow.mp3'];
    expect(paths.filter((path) => !isPrecached(path))).toEqual([]);
  });

  it('skips the worker itself, source maps and dotfiles', () => {
    const paths = [
      'sw.js',
      'sw-0123456789abcdef.js',
      'version.json',
      'assets/a.js.map',
      '.hidden',
      'audio/.DS_Store',
      '.well-known/x',
    ];
    expect(paths.filter((path) => isPrecached(path))).toEqual([]);
  });
});

describe('selectPrecached', () => {
  it('returns the precached files sorted by path', () => {
    expect(selectPrecached(built).map((file) => file.path)).toEqual([
      'assets/index-abc.js',
      'audio/index.json',
      'audio/meow.mp3',
      'index.html',
      'manifest.webmanifest',
    ]);
  });

  it('does not depend on the input order', () => {
    expect(selectPrecached(built.toReversed())).toEqual(selectPrecached(built));
  });
});

describe('versionSource', () => {
  it('lists every precached path with its hash, then the worker code', () => {
    expect(versionSource(built, 'worker();')).toBe(
      [
        'assets/index-abc.js j1',
        'audio/index.json a1',
        'audio/meow.mp3 a2',
        'index.html h1',
        'manifest.webmanifest m1',
        'sw.js',
        'worker();',
      ].join('\n'),
    );
  });
});

describe('deployVersion', () => {
  const code = 'self.addEventListener("fetch", () => {});';

  it('is 16 hex digits and the same for the same inputs', async () => {
    const id = await deployVersion(built, code);
    expect(id).toMatch(/^[0-9a-f]{16}$/);
    expect(await deployVersion(built.toReversed(), code)).toBe(id);
  });

  it('changes when only the worker code changes', async () => {
    expect(await deployVersion(built, `${code}\n// changed`)).not.toBe(
      await deployVersion(built, code),
    );
  });

  it('changes when only a precached file changes, is added or removed', async () => {
    const base = await deployVersion(built, code);
    const changed = built.map((file) =>
      file.path === 'index.html' ? { ...file, hash: 'h2' } : file,
    );
    expect(await deployVersion(changed, code)).not.toBe(base);
    expect(await deployVersion([...built, { path: 'audio/purr.mp3', hash: 'a3' }], code)).not.toBe(
      base,
    );
  });

  it('ignores files that are not precached', async () => {
    const base = await deployVersion(built, code);
    expect(
      await deployVersion(
        [...built, { path: 'sw.js', hash: 's2' }, { path: 'a.js.map', hash: 'x' }],
        code,
      ),
    ).toBe(base);
  });
});

describe('precacheEntries', () => {
  it('lists the precached files with their SHA-256, sorted by path', () => {
    expect(precacheEntries(built)).toEqual([
      { path: 'assets/index-abc.js', sha256: 'j1' },
      { path: 'audio/index.json', sha256: 'a1' },
      { path: 'audio/meow.mp3', sha256: 'a2' },
      { path: 'index.html', sha256: 'h1' },
      { path: 'manifest.webmanifest', sha256: 'm1' },
    ]);
  });
});

describe('cache names', () => {
  const ROOT = 'https://example.test/';
  const OTHER = 'https://example.test/other/';

  it('names a cache after the deploy version and the registration scope', () => {
    expect(cacheName(ROOT, 'abc')).toBe('naval-i-misia-abc https://example.test/');
    expect(cacheName(OTHER, 'abc')).not.toBe(cacheName(ROOT, 'abc'));
  });

  it('reads the scope back from a cache name', () => {
    expect(cacheScope(cacheName(OTHER, 'abc'))).toBe(OTHER);
    expect(cacheScope('naval-i-misia-abc')).toBeNull();
    expect(cacheScope('naval-i-misia-abc ')).toBeNull();
    expect(cacheScope('naval-i-misia- https://example.test/')).toBeNull();
    expect(cacheScope('some-other-app https://example.test/')).toBeNull();
  });
});

describe('install records', () => {
  it('parses a stored record and rejects anything else', () => {
    expect(parseInstallRecord('{"started":5,"tie":0.5}')).toEqual({ started: 5, tie: 0.5 });
    for (const text of ['', 'not json', '{}', '{"started":"5","tie":1}', 'null', '[1,2]']) {
      expect(parseInstallRecord(text)).toBeNull();
    }
  });

  it('keys a record by the cache name under the scope origin', () => {
    const name = cacheName('https://example.test/other/', 'abc');
    expect(installRecordUrl(name, 'https://example.test/other/')).toBe(
      `https://example.test/naval-i-misia-installs/${encodeURIComponent(name)}`,
    );
  });

  it('orders installs by start time, then by the tie-breaker', () => {
    expect(startedBefore({ started: 1, tie: 0.9 }, { started: 2, tie: 0.1 })).toBe(true);
    expect(startedBefore({ started: 2, tie: 0.1 }, { started: 2, tie: 0.2 })).toBe(true);
    expect(startedBefore({ started: 2, tie: 0.2 }, { started: 2, tie: 0.2 })).toBe(false);
    expect(startedBefore({ started: 3, tie: 0 }, { started: 2, tie: 0.9 })).toBe(false);
  });
});

/** An install record that started at `started` (no tie). */
const at = (started: number): InstallRecord => ({ started, tie: 0 });

describe('recordForRefill', () => {
  it('keeps an existing record', () => {
    expect(recordForRefill(at(1), at(2))).toBeNull();
  });

  it("writes the worker's own install start when it still knows it", () => {
    expect(recordForRefill(null, at(2))).toEqual(at(2));
  });

  it('writes the oldest possible record when the install start is unknown', () => {
    const record = recordForRefill(null, undefined);
    expect(record).toEqual({ started: 0, tie: 0 });
    // Any later install counts as newer, so its activation deletes this cache.
    expect(record && startedBefore(record, at(1))).toBe(true);
  });
});

describe('deletableCaches', () => {
  const ROOT = 'https://example.test/';
  const OTHER = 'https://example.test/other/';
  const v1 = cacheName(ROOT, 'v1');
  const v2 = cacheName(ROOT, 'v2');
  const v3 = cacheName(ROOT, 'v3');

  it('lets version 2 delete version 1 but not version 3, which started later', () => {
    // v1 active, v2 installed and waiting, v3 precaching (or waiting): v2
    // activates once v1's pages are closed.
    const records = new Map([
      [v1, at(1)],
      [v2, at(2)],
      [v3, at(3)],
    ]);
    expect(deletableCaches(v2, [v1, v2, v3], records)).toEqual([v1]);
    // When v3 activates later, it deletes v2 (and v1 if still there).
    expect(deletableCaches(v3, [v1, v2, v3], records)).toEqual([v1, v2]);
  });

  it('keeps caches without a record and deletes nothing without its own record', () => {
    const legacy = cacheName(ROOT, 'legacy');
    expect(
      deletableCaches(
        v2,
        [legacy, v1, v2],
        new Map([
          [v1, at(1)],
          [v2, at(2)],
        ]),
      ),
    ).toEqual([v1]);
    expect(deletableCaches(v2, [v1, v2], new Map([[v1, at(1)]]))).toEqual([]);
  });

  it('leaves deploys under other scopes, other apps and malformed names alone', () => {
    const other = cacheName(OTHER, 'v0');
    const nested = cacheName('https://example.test/other/x/', 'v0');
    const port = cacheName('https://example.test:8080/', 'v0');
    const records = new Map([
      [other, at(0)],
      [nested, at(0)],
      [port, at(0)],
      ['some-other-app', at(0)],
      ['naval-i-misia-old', at(0)],
      [v2, at(2)],
    ]);
    expect(
      deletableCaches(
        v2,
        [other, nested, port, 'some-other-app', 'naval-i-misia-old', INSTALL_REGISTRY, v2],
        records,
      ),
    ).toEqual([]);
    expect(deletableCaches('naval-i-misia-new', [v1], new Map([[v1, at(1)]]))).toEqual([]);
  });

  it('never takes the install registry for a version cache', () => {
    expect(cacheScope(INSTALL_REGISTRY)).toBeNull();
    expect(cacheScope(CLIENT_REGISTRY)).toBeNull();
  });

  it('keeps an older cache while an open page still uses it', () => {
    const records = new Map([
      [v1, at(1)],
      [v2, at(2)],
      [v3, at(3)],
    ]);
    expect(deletableCaches(v3, [v1, v2, v3], records, new Set([v2]))).toEqual([v1]);
    expect(deletableCaches(v3, [v1, v2, v3], records, new Set([v1, v2]))).toEqual([]);
  });
});

describe('build question', () => {
  it('is recognised', () => {
    const script = 'https://example.test/assets/index-a.js';
    expect(parseBuildQuestion({ type: BUILD_QUESTION, script })).toEqual({ script });
    for (const none of [undefined, '', 1]) {
      expect(parseBuildQuestion({ type: BUILD_QUESTION, script: none })).toEqual({ script: null });
    }
    for (const data of [null, BUILD_QUESTION, {}, { type: 'other' }]) {
      expect(parseBuildQuestion(data)).toBeNull();
    }
  });
});

describe('skip-waiting request', () => {
  const SCOPE = 'https://example.test/game/';
  const page = { type: 'window', url: 'https://example.test/game/' };

  it('is accepted from a page of the same origin', () => {
    expect(isSkipWaitingRequest({ type: SKIP_WAITING }, page, SCOPE)).toBe(true);
    // Any page of the origin, also outside the scope.
    const other = { type: 'window', url: 'https://example.test/other/' };
    expect(isSkipWaitingRequest({ type: SKIP_WAITING }, other, SCOPE)).toBe(true);
  });

  it('is ignored from another origin or a sender that is not a page', () => {
    const data = { type: SKIP_WAITING };
    for (const source of [
      { type: 'window', url: 'https://elsewhere.test/game/' },
      { type: 'window', url: 'http://example.test/game/' },
      { type: 'worker', url: 'https://example.test/game/' },
      { type: 'sharedworker', url: 'https://example.test/game/' },
      { type: 'window', url: 'not a url' },
      { type: 'window' },
      { url: 'https://example.test/game/' },
      null,
      undefined,
      'window',
    ]) {
      expect(isSkipWaitingRequest(data, source, SCOPE)).toBe(false);
    }
  });

  it('ignores every other message', () => {
    for (const data of [null, SKIP_WAITING, {}, { type: 'other' }, { type: BUILD_QUESTION }]) {
      expect(isSkipWaitingRequest(data, page, SCOPE)).toBe(false);
    }
  });
});

describe('cleanup plan', () => {
  const ROOT = 'https://example.test/';
  const a = cacheName(ROOT, 'a');
  const b = cacheName(ROOT, 'b');
  const c = cacheName(ROOT, 'c');
  const d = cacheName(ROOT, 'd');
  const legacy = cacheName(ROOT, 'legacy');
  const other = cacheName('https://example.test/other/', 'a');
  const installs = new Map([
    [a, at(1)],
    [b, at(2)],
    [c, at(3)],
    [d, at(4)],
  ]);
  const plan = (overrides: Partial<Parameters<typeof cleanupPlan>[0]> = {}) =>
    cleanupPlan({
      own: c,
      // Neither an unrecorded cache nor another scope's is ever deleted.
      names: [legacy, other, b, a, c, d],
      installs,
      pages: [],
      live: new Set(),
      open: [],
      now: 0,
      ...overrides,
    });

  it('always keeps the previous build, and deletes the ones before it', () => {
    expect(plan()).toEqual({ caches: [a], stale: [] });
  });

  it('keeps every cache an open page uses', () => {
    const pages = [{ clientId: 'page', cache: a, at: 0 }];
    expect(plan({ pages, live: new Set(['page']), open: ['page'] })?.caches).toEqual([]);
  });

  it('deletes nothing while an open game page has no record', () => {
    expect(plan({ live: new Set(['page']), open: ['page'] })).toBeNull();
  });

  it('deletes no cache without its own install record', () => {
    expect(plan({ installs: new Map([[a, at(1)]]) })?.caches).toEqual([]);
  });
});

describe('client records', () => {
  const ROOT = 'https://example.test/';
  const OTHER = 'https://example.test/other/';
  const v1 = cacheName(ROOT, 'v1');
  const v2 = cacheName(ROOT, 'v2');
  const o1 = cacheName(OTHER, 'o1');

  it('keys a record by scope and page id and reads the id back', () => {
    const id = 'a1b2-c3 d4/é';
    const url = clientRecordUrl(id, OTHER);
    expect(url.startsWith('https://example.test/naval-i-misia-clients/')).toBe(true);
    expect(clientIdOf(url, OTHER)).toBe(id);
    // Each scope has its own keys: the root worker never reads or overwrites
    // the /other/ worker's record for the same page.
    expect(clientRecordUrl(id, ROOT)).not.toBe(url);
    expect(clientIdOf(url, ROOT)).toBeNull();
    const prefix = clientRecordUrl('', OTHER);
    expect(clientIdOf(prefix, OTHER)).toBeNull();
    expect(clientIdOf('https://example.test/naval-i-misia-installs/x', OTHER)).toBeNull();
    expect(clientIdOf(`${prefix}%E0%A4%A`, OTHER)).toBeNull();
  });

  it('parses a stored record and rejects anything else', () => {
    expect(parsePageRecord(JSON.stringify({ cache: v1, at: 5 }))).toEqual({ cache: v1, at: 5 });
    expect(parsePageRecord(JSON.stringify({ cache: v1 }))).toEqual({ cache: v1, at: 0 });
    for (const text of ['', 'not json', '{}', '{"cache":5}', '{"cache":"some-other-app"}']) {
      expect(parsePageRecord(text)).toBeNull();
    }
  });

  it('splits the records of its scope into caches in use and pages that are gone', () => {
    const now = 1_000_000;
    const { inUse, stale } = cachesInUse(
      [
        { clientId: 'open', cache: v1, at: 0 },
        { clientId: 'closed', cache: v2, at: now - RECORD_GRACE - 1 },
        // Recorded while its navigation was answered, not open yet: kept.
        { clientId: 'opening', cache: v2, at: now - 10 },
        { clientId: 'other-deploy', cache: o1, at: 0 },
      ],
      new Set(['open']),
      ROOT,
      now,
    );
    expect([...inUse]).toEqual([v1]);
    // The other deploy's record belongs to its own worker.
    expect(stale).toEqual(['closed']);
  });

  it('reads the build a page record names, never one of another scope', () => {
    expect(recordedBuild(ROOT, v1)).toBe(v1);
    expect(recordedBuild(ROOT, null)).toBeNull();
    // The root deploy's worker served the page: no record for /other/.
    expect(recordedBuild(OTHER, v1)).toBeNull();
    expect(recordedBuild(OTHER, o1)).toBe(o1);
  });
});

const bytes = (text: string): ArrayBuffer => new TextEncoder().encode(text).buffer;

describe('content verification', () => {
  const GAME = 'console.log("game");';

  it('writes bytes as lower-case hex with leading zeros', () => {
    expect(toHex(new Uint8Array([0, 1, 15, 16, 171, 255]).buffer)).toBe('00010f10abff');
    expect(toHex(new ArrayBuffer(0))).toBe('');
  });

  it('hashes like the build (hex SHA-256, FIPS 180-2 test vectors)', async () => {
    expect(await sha256Hex(bytes(''))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(await sha256Hex(bytes('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('accepts the file the build listed', async () => {
    const entry = { path: 'assets/index-abc.js', sha256: await sha256Hex(bytes(GAME)) };
    const actual = await sha256Hex(bytes(GAME));
    expect(() => {
      verifyPrecached(entry, actual);
    }).not.toThrow();
  });

  it('rejects an index page served in place of a missing file', async () => {
    const entry = { path: 'assets/index-abc.js', sha256: await sha256Hex(bytes(GAME)) };
    const fallback = await sha256Hex(bytes('<!doctype html><html></html>'));
    expect(() => {
      verifyPrecached(entry, fallback);
    }).toThrow(/assets\/index-abc\.js/);
  });
});

describe('precacheUrl', () => {
  const scope = 'https://example.test/naval/';

  it('encodes each segment so #, ? and % stay part of the file name', () => {
    expect(precacheUrl('audio/meow#2.mp3', scope)).toBe(
      'https://example.test/naval/audio/meow%232.mp3',
    );
    expect(precacheUrl('audio/what?.mp3', scope)).toBe(
      'https://example.test/naval/audio/what%3F.mp3',
    );
    expect(precacheUrl('audio/100%.mp3', scope)).toBe(
      'https://example.test/naval/audio/100%25.mp3',
    );
    expect(precacheUrl('a\\b/c.mp3', scope)).toBe('https://example.test/naval/a%5Cb/c.mp3');
  });

  it('keeps a name with a colon relative instead of reading it as a scheme', () => {
    expect(precacheUrl('credits:pl.txt', scope)).toBe('https://example.test/naval/credits:pl.txt');
    expect(precacheUrl('audio/credits:pl.txt', scope)).toBe(
      'https://example.test/naval/audio/credits:pl.txt',
    );
  });

  it('keeps spaces, tabs and newlines that the URL parser would strip or drop', () => {
    expect(precacheUrl('notes.txt ', scope)).toBe('https://example.test/naval/notes.txt%20');
    expect(precacheUrl(' notes.txt', scope)).toBe('https://example.test/naval/%20notes.txt');
    expect(precacheUrl('a\tb\nc.txt', scope)).toBe('https://example.test/naval/a%09b%0Ac.txt');
    // Same URL as the parser gives a page request for the encoded name.
    expect(precacheUrl('my notes.txt', scope)).toBe(new URL('my notes.txt', scope).href);
  });

  it('keeps slashes and leaves other characters to the URL parser, as page requests do', () => {
    expect(precacheUrl('assets/index-abc.js', scope)).toBe(
      'https://example.test/naval/assets/index-abc.js',
    );
    for (const name of ['miau łapka.mp3', 'a,b;c=d@e.mp3']) {
      expect(precacheUrl(`audio/${name}`, scope)).toBe(new URL(`audio/${name}`, scope).href);
    }
  });
});

describe('precacheFetchUrl', () => {
  it('fetches the page from the scope URL and every other file from its own URL', () => {
    expect(precacheFetchUrl('index.html', 'https://example.test/naval/')).toBe(
      'https://example.test/naval/',
    );
    expect(precacheFetchUrl('index.html', 'https://example.test/')).toBe('https://example.test/');
    expect(precacheFetchUrl('audio/meow#2.mp3', 'https://example.test/')).toBe(
      'https://example.test/audio/meow%232.mp3',
    );
  });
});

describe('acceptableType', () => {
  it('requires a JavaScript type for scripts, ignoring parameters and case', () => {
    for (const type of [
      'text/javascript',
      'application/javascript',
      'text/javascript; charset=utf-8',
      'Application/JavaScript;charset=UTF-8',
      ' text/javascript ',
    ]) {
      expect(acceptableType('assets/index-abc.js', type)).toBe(true);
    }
    expect(acceptableType('assets/worker.mjs', 'text/javascript')).toBe(true);
  });

  it('accepts every JavaScript MIME type essence browsers recognise', () => {
    for (const type of [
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
      'TEXT/X-JavaScript; charset=utf-8',
    ]) {
      expect(acceptableType('assets/index-abc.js', type)).toBe(true);
    }
  });

  it('refuses near misses of a JavaScript type', () => {
    for (const type of ['text/javascript1.6', 'application/json', 'text/x-script', 'text/plain']) {
      expect(acceptableType('assets/index-abc.js', type)).toBe(false);
    }
  });

  it('refuses scripts with any other type or none', () => {
    for (const type of ['text/plain', 'text/html', 'application/octet-stream', '']) {
      expect(acceptableType('assets/index-abc.js', type)).toBe(false);
    }
    expect(acceptableType('assets/index-abc.js', null)).toBe(false);
    expect(acceptableType('assets/worker.mjs', 'text/plain')).toBe(false);
  });

  it('requires text/html for the page', () => {
    expect(acceptableType('index.html', 'text/html; charset=utf-8')).toBe(true);
    expect(acceptableType('index.html', 'text/plain')).toBe(false);
    expect(acceptableType('index.html', null)).toBe(false);
  });

  it('accepts every other file as it comes', () => {
    expect(acceptableType('assets/room.svg', 'text/plain')).toBe(true);
    expect(acceptableType('audio/meow.mp3', null)).toBe(true);
    expect(acceptableType('other/index.html', 'text/plain')).toBe(true);
  });
});
