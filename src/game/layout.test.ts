import { describe, expect, it } from 'vitest';
import { computeLayout, MAX_RENDER_SCALE, SAFE_HEIGHT, SAFE_WIDTH, type Layout } from './layout';

function expectSafeAreaInsideWorld(layout: Layout): void {
  const { world, safeArea } = layout;
  expect(safeArea.width).toBe(SAFE_WIDTH);
  expect(safeArea.height).toBe(SAFE_HEIGHT);
  expect(safeArea.x).toBeGreaterThanOrEqual(0);
  expect(safeArea.y).toBeGreaterThanOrEqual(0);
  expect(safeArea.x + safeArea.width).toBeLessThanOrEqual(world.width);
  expect(safeArea.y + safeArea.height).toBeLessThanOrEqual(world.height);
  // Centred: equal margins on opposite sides.
  expect(safeArea.x).toBeCloseTo(world.width - safeArea.x - safeArea.width);
  expect(safeArea.y).toBeCloseTo(world.height - safeArea.y - safeArea.height);
}

describe('computeLayout', () => {
  it('maps a 16:10 tablet exactly onto the safe area', () => {
    const layout = computeLayout({ width: 1280, height: 800, devicePixelRatio: 1 });

    expect(layout.world).toEqual({ width: 1280, height: 800 });
    expect(layout.safeArea).toEqual({ x: 0, y: 0, width: 1280, height: 800 });
    expect(layout.renderScale).toBe(1);
    expect(layout.canvas).toEqual({ width: 1280, height: 800 });
  });

  it('extends the world horizontally on a 19.5:9 phone in landscape', () => {
    // iPhone 12 mini in landscape: 812×375 CSS px at DPR 3.
    const layout = computeLayout({ width: 812, height: 375, devicePixelRatio: 3 });

    expect(layout.world.height).toBe(SAFE_HEIGHT);
    expect(layout.world.width).toBe(1732);
    expect(layout.safeArea.x).toBe(226);
    expect(layout.safeArea.y).toBe(0);
    expectSafeAreaInsideWorld(layout);
    // The world keeps the viewport's aspect ratio, so nothing is letterboxed.
    expect(layout.world.width / layout.world.height).toBeCloseTo(812 / 375, 2);
  });

  it('extends the world vertically on screens narrower than 16:10', () => {
    const layout = computeLayout({ width: 800, height: 800, devicePixelRatio: 2 });

    expect(layout.world).toEqual({ width: SAFE_WIDTH, height: 1280 });
    expect(layout.safeArea.x).toBe(0);
    expect(layout.safeArea.y).toBe(240);
    expectSafeAreaInsideWorld(layout);
  });

  it('keeps the safe area visible in portrait orientation', () => {
    const layout = computeLayout({ width: 375, height: 812, devicePixelRatio: 3 });

    expect(layout.world.width).toBe(SAFE_WIDTH);
    expect(layout.world.height).toBeGreaterThan(SAFE_HEIGHT);
    expectSafeAreaInsideWorld(layout);
  });

  it('caps the render scale on high-DPR displays', () => {
    // Uncapped this would be 1.5 device px per design unit.
    const tablet = computeLayout({ width: 1280, height: 800, devicePixelRatio: 1.5 });
    expect(tablet.renderScale).toBe(MAX_RENDER_SCALE);
    expect(tablet.canvas).toEqual({ width: 1280, height: 800 });

    // Uncapped this would be about 1.41.
    const phone = computeLayout({ width: 812, height: 375, devicePixelRatio: 3 });
    expect(phone.renderScale).toBe(MAX_RENDER_SCALE);
    expect(phone.canvas).toEqual({ width: 1732, height: 800 });
  });

  it('honours a custom render scale cap', () => {
    const layout = computeLayout({ width: 812, height: 375, devicePixelRatio: 3 }, 1.25);

    expect(layout.renderScale).toBe(1.25);
    expect(layout.canvas).toEqual({ width: 2165, height: 1000 });
  });

  it('never renders more device pixels than the display has', () => {
    const layout = computeLayout({ width: 640, height: 400, devicePixelRatio: 1 });

    expect(layout.renderScale).toBe(0.5);
    expect(layout.canvas).toEqual({ width: 640, height: 400 });
  });

  it('survives a zero-size viewport and an invalid DPR', () => {
    const layout = computeLayout({ width: 0, height: 0, devicePixelRatio: Number.NaN });

    expect(layout.canvas.width).toBeGreaterThanOrEqual(1);
    expect(layout.canvas.height).toBeGreaterThanOrEqual(1);
    expectSafeAreaInsideWorld(layout);
  });

  it('keeps the safe area inside the world for a range of viewports', () => {
    for (let width = 200; width <= 3000; width += 173) {
      for (let height = 200; height <= 2000; height += 157) {
        expectSafeAreaInsideWorld(computeLayout({ width, height, devicePixelRatio: 2 }));
      }
    }
  });
});
