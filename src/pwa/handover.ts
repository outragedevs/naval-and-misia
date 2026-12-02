/**
 * Page side of the hand-over to a new build (docs/pwa.md, Updates). It uses no
 * browser global, so the decisions can be unit tested. Imported only by the
 * page (register.ts, main.ts), never by the worker (see register.ts).
 *
 * A new worker activates as soon as it has verified and stored its complete
 * build (if the browser loses its own skipWaiting, the page asks it again:
 * `SKIP_WAITING`). A page it takes over keeps getting the files of its own build, so
 * nothing breaks if the page stays. A page the child has not touched yet
 * reloads once on its own, right then, and opens in the new build. A page in
 * play never reloads: it takes the new build at its next reload or opening.
 */

/** Events that mean the child has touched the game: play has begun. */
export const PLAY_EVENTS: readonly string[] = ['pointerdown', 'touchstart', 'mousedown'];

/**
 * Game event (on `game.events`) that the story has left the sleeping state: a
 * cat wakes, picked by the child or, after the hints, by itself. The room
 * scene emits it.
 */
export const PLAY_BEGUN = 'play-begun';

let begun = false;

/** Notes that play has begun: by an input event, or without one (`PLAY_BEGUN`). */
export function beginPlay(): void {
  begun = true;
}

/** Whether play has begun in this page. */
export function hasPlayBegun(): boolean {
  return begun;
}

/**
 * Input events kept from the game while the page is reloading on its own, so
 * a tap in that moment does not start play just before the page goes.
 */
export const HELD_EVENTS: readonly string[] = [
  'pointerdown',
  'pointerup',
  'touchstart',
  'touchend',
  'mousedown',
  'mouseup',
  'click',
];

/**
 * Session storage key marking that the next load of this tab is the
 * automatic reload of a hand-over. It holds no data beyond that and never
 * leaves the device.
 */
export const RELOAD_MARK = 'naval-i-misia:auto-reload';

/** The part of `sessionStorage` used here. */
export interface MarkStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * Whether this page load is the automatic reload of a hand-over, removing
 * the mark so the next load (say, a reload by hand) counts as new. When the
 * storage cannot be used, the answer is yes: without the mark a page could
 * not tell its own reload from a new start, so it never reloads on its own.
 * `storage` is a function because reading `window.sessionStorage` can throw.
 */
export function takeReloadMark(storage: () => MarkStorage): boolean {
  try {
    const store = storage();
    const marked = store.getItem(RELOAD_MARK) !== null;
    store.removeItem(RELOAD_MARK);
    return marked;
  } catch {
    return true;
  }
}

/** Marks the next load as an automatic reload; `false` when the storage cannot be used. */
export function setReloadMark(storage: () => MarkStorage): boolean {
  try {
    storage().setItem(RELOAD_MARK, '1');
    return true;
  } catch {
    return false;
  }
}

/** What the page knows when its controlling worker changes. */
export interface HandoverState {
  /**
   * The page was controlled by this deploy's own worker (same script URL)
   * before this change, so a newer build took over from an older one.
   * `false` when this deploy's first worker takes control
   * (`clients.claim()`), also of a page that another deploy's worker
   * controlled because its scope covers this one: that is the build the page
   * came with, nothing to reload for.
   */
  readonly replacedController: boolean;
  /** The child has touched the game, or its story has started (`hasPlayBegun`). */
  readonly playBegun: boolean;
  /** This load is itself the automatic reload of a hand-over (`takeReloadMark`). */
  readonly autoReloaded: boolean;
  /** The page is already reloading. */
  readonly reloading: boolean;
}

/**
 * Whether the page reloads into the new build now: only a page of an older
 * build that has not been touched yet, and at most once per load the user
 * started, so no host can drive it into a reload loop (for example one that
 * serves a different sw.js on every request).
 */
export function reloadsForNewBuild(state: HandoverState): boolean {
  return state.replacedController && !state.playBegun && !state.autoReloaded && !state.reloading;
}

/**
 * Message the page sends its controlling worker at start and when that worker
 * changes, with the URL of the script it runs and a `MessagePort` for the
 * answer. `BUILD_QUESTION` in ./precache (not
 * imported: the worker's module must not be shared with the page).
 */
export const BUILD_QUESTION = 'naval-i-misia:build?';

/** How long the page waits for that answer; without one it does nothing. */
export const ANSWER_TIMEOUT = 2_000;

/**
 * Message the page sends a waiting worker of its deploy so that it activates
 * now: the worker skips waiting at the end of its install, but Chromium
 * sometimes loses that call under load, and the new build would then wait
 * until every page of the older one has closed. `SKIP_WAITING` in ./precache
 * (not imported, see `BUILD_QUESTION`).
 */
export const SKIP_WAITING = 'SKIP_WAITING';

/** After this long, a worker that is still waiting is asked once more. */
export const SKIP_WAITING_RETRY = 3_000;

/**
 * Whether the controlling worker's answer to `BUILD_QUESTION` says this page
 * is served from an older build's cache: a newer worker took the page over
 * between the fetch of its HTML and the start of its script (another tab or
 * the browser finished an update), so the page saw no `controllerchange`.
 * Such a page is a page of an older build, as after a controller change.
 */
export function startedOnOlderBuild(answer: unknown): boolean {
  if (typeof answer !== 'object' || answer === null) {
    return false;
  }
  const older: unknown = Reflect.get(answer, 'older');
  return typeof older === 'string' && older !== '';
}
