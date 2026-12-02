import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';

/**
 * A static host for one deploy at the origin root, for the e2e tests that
 * change what the host serves (a new build, a partial rollout). Playwright's
 * request routing does not see the browser's own fetch of a service worker
 * script, so these tests need a real host whose files they can swap.
 *
 * Listens on an ephemeral port on 127.0.0.1 only.
 */
export interface TestHost {
  /** Origin with a trailing slash, e.g. `http://127.0.0.1:53211/`. */
  readonly url: string;
  /** Every request so far, in order. */
  readonly requests: readonly HostRequest[];
  /** Every request answered so far (its answer sent in full), in the order answered. */
  readonly answered: readonly HostRequest[];
  /**
   * From now on answers `path` with `body`, with 404 for `null`, with a `302`
   * to another URL for `{ redirect }`, never for `{ stall }` (the request
   * stays open until the host closes), with a cacheable answer for
   * `{ body, maxAge, contentType }`, or with what a function returns,
   * called anew for every request.
   */
  replace(path: string, body: Replacement): void;
  /**
   * `false` drops every request from now on without an answer, as if the
   * network were gone. Playwright's offline mode does not reach the
   * browser's fetch of `sw.js` for an update, nor a new worker's install.
   */
  setReachable(reachable: boolean): void;
  close(): Promise<void>;
}

export type Replacement =
  | string
  | null
  | { readonly redirect: string }
  | { readonly stall: true }
  | CachedAnswer
  | (() => string);

/** An answer the browser may keep in its HTTP cache for `maxAge` seconds. */
export interface CachedAnswer {
  readonly body: string;
  readonly maxAge: number;
  readonly contentType: string;
}

export interface HostRequest {
  readonly path: string;
  /** `Sec-Fetch-Dest`: `document` for a page, `script` for a page's script, `empty` for fetch(). */
  readonly dest: string;
  /** `Referer` of the request, or empty. */
  readonly referer: string;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
};

function contentType(path: string): string {
  return TYPES[extname(path)] ?? 'application/octet-stream';
}

/** Starts a host that serves the files below `root`, a folder as its index.html unless replaced. */
export async function startHost(root: string): Promise<TestHost> {
  const replaced = new Map<string, Replacement>();
  const requests: HostRequest[] = [];
  const answered: HostRequest[] = [];
  let reachable = true;

  async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://host');
    // A folder (`/`, `/other/`) is answered with its index.html.
    const path = url.pathname.endsWith('/') ? `${url.pathname}index.html` : url.pathname;
    const dest = request.headers['sec-fetch-dest'];
    const referer = request.headers.referer;
    const seen: HostRequest = {
      path: url.pathname,
      dest: typeof dest === 'string' ? dest : '',
      referer: typeof referer === 'string' ? referer : '',
    };
    requests.push(seen);
    response.once('finish', () => {
      answered.push(seen);
    });
    const headers = { 'Content-Type': contentType(path), 'Cache-Control': 'no-cache' };
    // Replacements match the path as requested, so `/` and `/index.html`
    // can be answered differently (say, one redirecting to the other).
    if (replaced.has(url.pathname)) {
      const replacement = replaced.get(url.pathname) ?? null;
      const body = typeof replacement === 'function' ? replacement() : replacement;
      if (body === null) {
        response.writeHead(404, headers).end('not found');
      } else if (typeof body === 'string') {
        response.writeHead(200, headers).end(body);
      } else if ('redirect' in body) {
        response.writeHead(302, { Location: body.redirect }).end();
      } else if ('body' in body) {
        response
          .writeHead(200, {
            'Content-Type': body.contentType,
            'Cache-Control': `max-age=${String(body.maxAge)}`,
          })
          .end(body.body);
      }
      // `{ stall }`: no answer at all; close() ends the connection.
      return;
    }
    const file = normalize(join(root, decodeURIComponent(path)));
    if (!file.startsWith(root + sep)) {
      response.writeHead(404).end();
      return;
    }
    try {
      const body = await readFile(file);
      response.writeHead(200, headers).end(body);
    } catch {
      response.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found');
    }
  }

  const server = createServer((request, response) => {
    if (!reachable) {
      request.socket.destroy();
      return;
    }
    answer(request, response).catch(() => response.destroy());
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('test host: no TCP address');
  }
  return {
    url: `http://127.0.0.1:${address.port}/`,
    requests,
    answered,
    replace(path, body) {
      replaced.set(path, body);
    },
    setReachable(value) {
      reachable = value;
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
