import { describe, expect, it } from 'vitest';
import { canRefill, isCacheable, isEntryPath, routeRequest, scopePath } from './route';

const scope = 'https://example.test/naval/';

const route = (url: string, mode = 'cors', method = 'GET') =>
  routeRequest({ url, method, mode, scope });

describe('scopePath', () => {
  it('returns the path inside the scope', () => {
    expect(scopePath('https://example.test/naval/assets/a.js?x=1', scope)).toBe('assets/a.js');
    expect(scopePath('https://example.test/naval/', scope)).toBe('');
  });

  it('returns null outside the scope or origin', () => {
    expect(scopePath('https://example.test/other/a.js', scope)).toBeNull();
    expect(scopePath('https://elsewhere.test/naval/a.js', scope)).toBeNull();
  });
});

describe('isEntryPath', () => {
  it('accepts the scope root and its index.html', () => {
    expect(isEntryPath('')).toBe(true);
    expect(isEntryPath('index.html')).toBe(true);
  });

  it('rejects every other path', () => {
    for (const path of [
      'other/',
      'other',
      'other/index.html',
      'index.htm',
      'a.html',
      'index.html/',
    ]) {
      expect(isEntryPath(path)).toBe(false);
    }
  });
});

describe('routeRequest', () => {
  it('answers navigations to the entry URLs with the cached page, ignoring the query', () => {
    expect(route('https://example.test/naval/', 'navigate')).toBe('page');
    expect(route('https://example.test/naval/?source=pwa', 'navigate')).toBe('page');
    expect(route('https://example.test/naval/index.html', 'navigate')).toBe('page');
    expect(route('https://example.test/naval/index.html?x#y', 'navigate')).toBe('page');
  });

  it('leaves every other navigation in the scope to the network', () => {
    // Another deploy below this scope, a folder redirect, a missing page.
    expect(route('https://example.test/naval/other/', 'navigate')).toBe('pass');
    expect(route('https://example.test/naval/other', 'navigate')).toBe('pass');
    expect(route('https://example.test/naval/other/index.html', 'navigate')).toBe('pass');
    expect(route('https://example.test/naval/missing.html', 'navigate')).toBe('pass');
    expect(route('https://example.test/naval/assets/index-abc.js', 'navigate')).toBe('pass');
    // The scope without its trailing slash lies outside the scope.
    expect(route('https://example.test/naval', 'navigate')).toBe('pass');
  });

  it('serves every other file in the scope from the precache, else the network', () => {
    expect(route('https://example.test/naval/assets/index-abc.js')).toBe('file');
    expect(route('https://example.test/naval/assets/not-precached.js')).toBe('file');
    expect(route('https://example.test/naval/manifest.webmanifest')).toBe('file');
    expect(route('https://example.test/naval/audio/meow.mp3', 'no-cors')).toBe('file');
  });

  it('leaves other methods, hosts, paths and the worker itself alone', () => {
    expect(route('https://example.test/naval/assets/a.js', 'cors', 'POST')).toBe('pass');
    expect(route('https://example.test/naval/', 'navigate', 'POST')).toBe('pass');
    expect(route('https://elsewhere.test/naval/assets/a.js')).toBe('pass');
    expect(route('https://elsewhere.test/naval/', 'navigate')).toBe('pass');
    expect(route('https://example.test/other/', 'navigate')).toBe('pass');
    expect(route('https://example.test/naval/sw.js')).toBe('pass');
    expect(route('https://example.test/naval/version.json?check=fresh')).toBe('pass');
  });
});

describe('isCacheable', () => {
  const ok = { status: 200, type: 'basic', redirected: false } as const;

  it('accepts a complete same-origin response', () => {
    expect(isCacheable(ok)).toBe(true);
  });

  it('rejects errors, partial content, other origins and redirects', () => {
    expect(isCacheable({ ...ok, status: 404 })).toBe(false);
    expect(isCacheable({ ...ok, status: 206 })).toBe(false);
    expect(isCacheable({ ...ok, status: 500 })).toBe(false);
    expect(isCacheable({ ...ok, type: 'opaque' })).toBe(false);
    expect(isCacheable({ ...ok, type: 'cors' })).toBe(false);
    expect(isCacheable({ ...ok, redirected: true })).toBe(false);
  });
});

describe('canRefill', () => {
  const entry = { path: 'assets/a.js', sha256: 'ab'.repeat(32) };
  const ok = { status: 200, type: 'basic', redirected: false } as const;

  it("stores a complete answer with this build's contents", () => {
    expect(canRefill(entry, ok, entry.sha256)).toBe(true);
  });

  it('never stores other contents (a newer deploy) or an uncacheable answer', () => {
    expect(canRefill(entry, ok, 'cd'.repeat(32))).toBe(false);
    expect(canRefill(entry, { ...ok, status: 404 }, entry.sha256)).toBe(false);
    expect(canRefill(entry, { ...ok, redirected: true }, entry.sha256)).toBe(false);
    expect(canRefill(entry, { ...ok, type: 'opaqueredirect' }, entry.sha256)).toBe(false);
  });
});
