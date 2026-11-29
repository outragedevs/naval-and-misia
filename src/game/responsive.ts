import type Phaser from 'phaser';
import { computeLayout, type Layout } from './layout';

/** Registry key under which the current {@link Layout} is stored. */
export const LAYOUT_KEY = 'layout';

/** Measures the container and returns the layout for it. */
export function measureLayout(container: HTMLElement): Layout {
  return computeLayout({
    width: container.clientWidth,
    height: container.clientHeight,
    devicePixelRatio: window.devicePixelRatio,
  });
}

/** Checks that a registry value has the shape of a {@link Layout}. */
function isLayout(value: unknown): value is Layout {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { world, safeArea, canvas, renderScale } = value as Partial<Layout>;
  return (
    typeof renderScale === 'number' &&
    typeof world?.width === 'number' &&
    typeof safeArea?.x === 'number' &&
    typeof canvas?.width === 'number'
  );
}

/** Returns the current layout from the game registry, if one is stored. */
export function readLayout(registry: Phaser.Data.DataManager): Layout | undefined {
  const value: unknown = registry.get(LAYOUT_KEY);
  return isLayout(value) ? value : undefined;
}

/** The parts of a `MediaQueryList` the DPR watcher needs. */
export interface ChangeNotifier {
  addEventListener(type: 'change', listener: () => void, options?: AddEventListenerOptions): void;
  removeEventListener(type: 'change', listener: () => void): void;
}

/** The parts of `window` the DPR watcher needs; injectable for tests. */
export interface PixelRatioEnvironment {
  readonly devicePixelRatio: number;
  matchMedia(query: string): ChangeNotifier;
}

/**
 * Calls `onChange` whenever `devicePixelRatio` changes, e.g. on browser zoom or
 * when the window moves to a display with a different density. Such changes
 * fire neither `resize` nor a ResizeObserver if the CSS size stays the same.
 *
 * A `(resolution: Ndppx)` query only reports leaving the current ratio, so the
 * listener re-registers itself for the new ratio after every change.
 *
 * @returns A function that removes the listener.
 */
export function watchDevicePixelRatio(
  onChange: () => void,
  env: PixelRatioEnvironment = window,
): () => void {
  let query: ChangeNotifier | undefined;

  const listen = (): void => {
    query = env.matchMedia(`(resolution: ${env.devicePixelRatio}dppx)`);
    query.addEventListener('change', handleChange, { once: true });
  };

  function handleChange(): void {
    listen();
    onChange();
  }

  listen();
  return () => {
    query?.removeEventListener('change', handleChange);
    query = undefined;
  };
}

function sameLayout(a: Layout, b: Layout): boolean {
  return (
    a.canvas.width === b.canvas.width &&
    a.canvas.height === b.canvas.height &&
    a.world.width === b.world.width &&
    a.world.height === b.world.height
  );
}

/**
 * Keeps the game's canvas size and the registry layout in sync with the
 * container and the device pixel ratio. Scenes listen for `changedata-layout`
 * on the registry to re-layout their content.
 *
 * @returns A function that removes all listeners again.
 */
export function attachResponsiveLayout(
  game: Phaser.Game,
  container: HTMLElement,
  initial: Layout,
): () => void {
  game.registry.set(LAYOUT_KEY, initial);
  let frame = 0;

  const update = (): void => {
    frame = 0;
    const next = measureLayout(container);
    const current = readLayout(game.registry);
    if (current && sameLayout(current, next)) {
      return;
    }
    game.scale.setGameSize(next.canvas.width, next.canvas.height);
    game.registry.set(LAYOUT_KEY, next);
  };

  // Coalesce bursts of resize events (e.g. during rotation) into one update.
  const schedule = (): void => {
    if (frame === 0) {
      frame = requestAnimationFrame(update);
    }
  };

  const observer = new ResizeObserver(schedule);
  observer.observe(container);
  window.addEventListener('resize', schedule);
  window.addEventListener('orientationchange', schedule);
  // A DPR change alone (zoom, another display) fires none of the above.
  const unwatchPixelRatio = watchDevicePixelRatio(schedule);

  return () => {
    observer.disconnect();
    window.removeEventListener('resize', schedule);
    window.removeEventListener('orientationchange', schedule);
    unwatchPixelRatio();
    if (frame !== 0) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  };
}
