/**
 * Pure layout math for the responsive game world. No Phaser imports, so it can
 * be unit-tested in isolation.
 *
 * Coordinates are in "design units". The design safe area is 1280×800 (16:10)
 * and is always fully visible and centred. On screens wider than 16:10 the
 * world grows horizontally, on narrower screens it grows vertically, so there
 * is never any letterboxing.
 */

/** Width of the design safe area in design units. */
export const SAFE_WIDTH = 1280;

/** Height of the design safe area in design units. */
export const SAFE_HEIGHT = 800;

/**
 * Upper bound for backing-store pixels per design unit.
 *
 * At 1.0 the canvas never renders the safe area at more than 1280×800 pixels,
 * however dense the display. This keeps the fill rate low on weak tablet GPUs
 * (e.g. Mali-G57 MP1) at the cost of slightly softer edges on high-DPR phones.
 * Raise towards 1.25 only if sharpness becomes a problem on target devices.
 */
export const MAX_RENDER_SCALE = 1;

export interface Viewport {
  /** Viewport width in CSS pixels. */
  readonly width: number;
  /** Viewport height in CSS pixels. */
  readonly height: number;
  /** `window.devicePixelRatio` of the display. */
  readonly devicePixelRatio: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Rect extends Size {
  readonly x: number;
  readonly y: number;
}

export interface Layout {
  /** Size of the whole visible world in design units. */
  readonly world: Size;
  /** The 1280×800 safe area, centred inside the world, in design units. */
  readonly safeArea: Rect;
  /** Backing-store pixels per design unit (camera zoom). */
  readonly renderScale: number;
  /** Canvas backing-store size in device pixels (world × renderScale, rounded). */
  readonly canvas: Size;
}

/** Returns `value` if it is a finite number above zero, otherwise `fallback`. */
function positiveOr(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * Computes the world size, the safe-area rectangle inside it and the render
 * resolution for a viewport.
 *
 * @param viewport Viewport size in CSS pixels plus the device pixel ratio.
 * @param maxRenderScale Cap for backing-store pixels per design unit.
 */
export function computeLayout(viewport: Viewport, maxRenderScale = MAX_RENDER_SCALE): Layout {
  // A hidden or not-yet-laid-out container can report 0×0; fall back to 1 px.
  const cssWidth = positiveOr(viewport.width, 1);
  const cssHeight = positiveOr(viewport.height, 1);
  const dpr = positiveOr(viewport.devicePixelRatio, 1);

  const aspect = cssWidth / cssHeight;
  const safeAspect = SAFE_WIDTH / SAFE_HEIGHT;

  // Fit the safe area into the viewport and let the world fill the remainder.
  // Rounding up keeps the world at least as large as the safe area.
  const world: Size =
    aspect >= safeAspect
      ? { width: Math.max(SAFE_WIDTH, Math.round(SAFE_HEIGHT * aspect)), height: SAFE_HEIGHT }
      : { width: SAFE_WIDTH, height: Math.max(SAFE_HEIGHT, Math.round(SAFE_WIDTH / aspect)) };

  const safeArea: Rect = {
    x: (world.width - SAFE_WIDTH) / 2,
    y: (world.height - SAFE_HEIGHT) / 2,
    width: SAFE_WIDTH,
    height: SAFE_HEIGHT,
  };

  // Device pixels available per design unit, capped to protect the GPU.
  const cssPerUnit = cssWidth / world.width;
  const renderScale = Math.min(cssPerUnit * dpr, positiveOr(maxRenderScale, MAX_RENDER_SCALE));

  const canvas: Size = {
    width: Math.max(1, Math.round(world.width * renderScale)),
    height: Math.max(1, Math.round(world.height * renderScale)),
  };

  return { world, safeArea, renderScale, canvas };
}
