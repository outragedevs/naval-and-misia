import type Phaser from 'phaser';

/**
 * A small loader for a picture the room needs only later in the session (the
 * evening light, see LATE_LIGHTS in RoomScene.ts). Unlike Phaser's loader, it
 * checks that the answer is an SVG picture before it uses it, and every
 * failure (network, status, an answer that is no SVG, decoding) ends in a
 * rejected promise, so the caller can always try again.
 */

/**
 * Game event (on `game.events`) when a late light's load has ended, loaded
 * or failed, with a {@link LateLightSettled}: whether the room used it, and
 * the run of the room it was for (a restarted room drops older loads).
 */
export const LATE_LIGHT_SETTLED = 'late-light-settled';

/** What {@link LATE_LIGHT_SETTLED} carries. */
export interface LateLightSettled {
  readonly light: string;
  readonly run: number;
  readonly loaded: boolean;
  readonly used: boolean;
}

/**
 * Game event (on `game.events`) when the room's request in the background
 * for a late light's picture has ended (see {@link warmUp}), with a
 * {@link LateLightWarmed}: whether the page now keeps the picture's text.
 */
export const LATE_LIGHT_WARMED = 'late-light-warmed';

/** What {@link LATE_LIGHT_WARMED} carries: the light, and what its request came to. */
export interface LateLightWarmed extends WarmUpResult {
  readonly light: string;
}

/** How long a late picture may take to load and decode before the load counts as failed. */
export const LATE_LOAD_TIMEOUT = 15_000;

/** A promise that rejects when `signal` aborts (never resolves). */
function whenAborted(signal: AbortSignal): Promise<never> {
  return new Promise<never>((_resolve, reject) => {
    const fail = (): void => {
      reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'));
    };
    if (signal.aborted) {
      fail();
    } else {
      signal.addEventListener('abort', fail, { once: true });
    }
  });
}

/** What the room's request in the background for a late picture came to (see {@link warmUp}). */
export interface WarmUpResult {
  /** Whether the page keeps the picture's text now. */
  readonly kept: boolean;
  /**
   * How many requests the page made: 1 when the first, as the page asks,
   * brought the picture (or failed on the network), 2 when it took the
   * second, past the HTTP cache.
   */
  readonly requests: number;
}

/** Each late picture asked for in the background in this page, by URL (see {@link warmUp}). */
const warming = new Map<string, Promise<WarmUpResult>>();

/**
 * The text of each late picture {@link warmUp} received, by URL: only 2xx
 * answers its check accepted. A load decodes from it first (see
 * {@link fromKeptOr}), so the picture needs no network later, even where
 * neither a worker nor the HTTP cache keeps it (an answer marked
 * `no-store`).
 */
const kept = new Map<string, string>();

/** The text {@link warmUp} kept for `url`, if any. */
export function keptText(url: string): string | undefined {
  return kept.get(url);
}

/**
 * Asks once per page for `url` in the background, without decoding the
 * answer. The request goes through the service worker, which answers it
 * from its cache, or, where Cache Storage was cleared while the worker
 * stayed, refills its cache from the network (docs/pwa.md, Refill). A 2xx
 * answer that `accept` takes is kept in page memory (see {@link kept}). So
 * an online visit that ends before the story needs the picture still leaves
 * it for an offline session, and a session that loses the network has it at
 * hand. An answer it does not accept (not 2xx, or no picture) gets one
 * more request past the HTTP cache, as a load's does. Every failure is
 * ignored; requests without an answer within
 * {@link LATE_LOAD_TIMEOUT} are given up. The promise settles with what
 * it came to (the room reports it, and does not wait for it).
 */
export async function warmUp(
  url: string,
  accept: (text: string) => boolean = (text) => parseSvg(text) !== undefined,
  network: typeof fetch = fetch,
): Promise<WarmUpResult> {
  // Asked once per page: a later caller (a restarted room) waits for the
  // same request, and learns its real result when it settles.
  const known = warming.get(url);
  if (known) {
    // Whether the text is kept is read when it settles, or now: a failed
    // decode may have forgotten it since (fromKeptOr).
    const { requests } = await known;
    return { kept: kept.has(url), requests };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, LATE_LOAD_TIMEOUT);
  let requests = 0;
  const counted: typeof fetch = async (input, init) => {
    requests += 1;
    return network(input, init);
  };
  // The same order as a load (fetchAccepted): as the page asks, and once
  // more past the HTTP cache only if that answer is not accepted (not 2xx,
  // or no picture), never after a network error or an abort. No referrer:
  // the request needs none, and it tells it apart from a load.
  const result = fetchAccepted(
    url,
    controller.signal,
    (text) => (accept(text) ? text : undefined),
    counted,
    { referrerPolicy: 'no-referrer' },
  )
    .then((text) => {
      kept.set(url, text);
      return true;
    })
    .catch(() => false)
    .then((done): WarmUpResult => ({ kept: done, requests }))
    .finally(() => {
      clearTimeout(timer);
    });
  warming.set(url, result);
  return result;
}

/**
 * The picture for `url` from the text {@link warmUp} kept, by `fromText`;
 * if there is none, or `fromText` fails on it, from the network by
 * `fromNetwork`. A text that fails is forgotten, unless `signal` has
 * aborted (the load ran out of time): then the text stays for the next try,
 * and the abort is passed on.
 */
export async function fromKeptOr<T>(
  url: string,
  signal: AbortSignal,
  fromText: (text: string) => Promise<T>,
  fromNetwork: () => Promise<T>,
): Promise<T> {
  const text = kept.get(url);
  if (text !== undefined) {
    try {
      return await fromText(text);
    } catch (error) {
      if (signal.aborted) {
        throw error;
      }
      kept.delete(url);
    }
  }
  return fromNetwork();
}

/** The size an SVG picture is drawn at, in its own units, from its root's attributes. */
export function svgSize(
  width: string | null,
  height: string | null,
  viewBox: string | null,
): { width: number; height: number } | undefined {
  const w = Number.parseFloat(width ?? '');
  const h = Number.parseFloat(height ?? '');
  if (w > 0 && h > 0) {
    return { width: w, height: h };
  }
  // Like Phaser's SVG loader: without both sizes, the viewBox gives them.
  const box = (viewBox ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const [, , boxWidth = Number.NaN, boxHeight = Number.NaN] = box;
  return box.length === 4 && boxWidth > 0 && boxHeight > 0
    ? { width: boxWidth, height: boxHeight }
    : undefined;
}

/**
 * The answer for `url` as `accept` reads it from its text (undefined: not
 * the picture). The request goes out as the page's would, so the browser's
 * HTTP cache may answer it (a good copy kept from warmUp serves offline);
 * the service worker answers it from its own cache either way. Only if that
 * answer is not 2xx or `accept` turns it down (a copy the browser kept of an
 * error page, say) is it asked once more past the HTTP cache. A request
 * that skips the HTTP cache is never the first: one that fails can drop the
 * browser's good copy. A network error or an abort rejects at once, without
 * the second request.
 */
export async function fetchAccepted<T>(
  url: string,
  signal: AbortSignal,
  accept: (text: string) => T | undefined,
  network: typeof fetch = fetch,
  init: RequestInit = {},
): Promise<T> {
  const first = await network(url, { ...init, signal });
  if (first.ok) {
    const read = accept(await first.text());
    if (read !== undefined) {
      return read;
    }
  }
  const fresh = await network(url, { ...init, cache: 'reload', signal });
  if (!fresh.ok) {
    throw new Error(`${url}: status ${String(fresh.status)}`);
  }
  const read = accept(await fresh.text());
  if (read === undefined) {
    throw new Error(`${url}: not an SVG picture with a size`);
  }
  return read;
}

/** The SVG namespace: a root outside it parses, but no browser draws it as a picture. */
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/** Whether a document's root is that of an SVG picture: `svg` in the SVG namespace. */
export function isSvgRoot(root: Pick<Element, 'localName' | 'namespaceURI'>): boolean {
  return root.localName === 'svg' && root.namespaceURI === SVG_NAMESPACE;
}

/** The root of an SVG picture with a size, parsed from `text`; undefined for anything else. */
/** An SVG picture parsed from text, with its size. */
interface ParsedSvg {
  readonly root: Element;
  readonly width: number;
  readonly height: number;
}

function parseSvg(text: string): ParsedSvg | undefined {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  if (!isSvgRoot(root) || doc.getElementsByTagName('parsererror').length > 0) {
    return undefined;
  }
  const size = svgSize(
    root.getAttribute('width'),
    root.getAttribute('height'),
    root.getAttribute('viewBox'),
  );
  return size ? { root, ...size } : undefined;
}

/**
 * Fetches the SVG picture at `url` and decodes it as an image rasterised at
 * `scale` pixels per unit (as Phaser's `load.svg` with `scale` does). Rejects
 * if the request fails, the answer is not 2xx, it does not parse as an SVG
 * document, it has no size, the image does not decode, or `signal` aborts
 * first (a timeout).
 *
 * The text {@link warmUp} kept is used first, without the network; only
 * without one, or if it does not decode, does the answer come from
 * {@link fetchAccepted}: as the page would ask, and past the HTTP cache only
 * if that answer is no SVG picture.
 */
export async function loadSvgImage(
  url: string,
  scale: number,
  signal: AbortSignal,
): Promise<HTMLImageElement> {
  const aborted = whenAborted(signal);
  // Handled here so an abort after the load has ended is no unhandled rejection.
  aborted.catch(() => undefined);
  const decode = async ({ root, width, height }: ParsedSvg): Promise<HTMLImageElement> => {
    if (!root.hasAttribute('viewBox')) {
      root.setAttribute('viewBox', `0 0 ${String(width)} ${String(height)}`);
    }
    root.setAttribute('width', `${String(width * scale)}px`);
    root.setAttribute('height', `${String(height * scale)}px`);
    const blob = new Blob([new XMLSerializer().serializeToString(root)], {
      type: 'image/svg+xml;charset=utf-8',
    });
    const source = URL.createObjectURL(blob);
    try {
      const image = new Image();
      image.src = source;
      await Promise.race([image.decode(), aborted]);
      return image;
    } finally {
      URL.revokeObjectURL(source);
    }
  };
  return fromKeptOr(
    url,
    signal,
    async (text) => {
      const svg = parseSvg(text);
      if (!svg) {
        throw new Error(`${url}: the kept text is no SVG picture`);
      }
      return decode(svg);
    },
    async () => decode(await Promise.race([fetchAccepted(url, signal, parseSvg), aborted])),
  );
}

/** Load room artwork outside Phaser's queue. A failed drawing neither holds the batch nor enters the texture cache. */
export async function loadSvgTextures(
  textures: Phaser.Textures.TextureManager,
  assets: readonly (readonly [key: string, url: string | undefined])[],
  scale: number,
  controller: AbortController,
  added?: () => void,
): Promise<void> {
  const { signal } = controller;
  const timer = window.setTimeout(() => controller.abort(), LATE_LOAD_TIMEOUT);
  try {
    await Promise.allSettled(
      assets.map(async ([key, url]) => {
        if (!url || textures.exists(key)) {
          return;
        }
        const image = await loadSvgImage(url, scale, signal);
        if (!signal.aborted && !textures.exists(key)) {
          textures.addImage(key, image);
          added?.();
        }
      }),
    );
  } finally {
    window.clearTimeout(timer);
  }
}
