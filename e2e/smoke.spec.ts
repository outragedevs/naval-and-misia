import { expect, test } from '@playwright/test';
import type { RendererMetadata } from '../playwright.config';
import { computeLayout } from '../src/game/layout';
import { colorDistance, rgb, samplePixels } from './pixels';

const viewports = [
  { name: 'phone landscape', width: 812, height: 375 },
  { name: 'tablet 16:10', width: 1280, height: 800 },
];

/** Canvas clear colour (`BACKGROUND_COLOR` in src/game/config.ts). */
const CLEAR = rgb(0x1b1c1e);

/** Anything closer than this to the clear colour counts as "not drawn". */
const MIN_DISTANCE_FROM_CLEAR = 60;

/** Renderer the current Playwright project expects (see playwright.config.ts). */
function expectedRenderer(metadata: Record<string, unknown>): RendererMetadata['renderer'] {
  const { renderer } = metadata;
  if (renderer !== 'webgl' && renderer !== 'canvas') {
    throw new Error(`project metadata lacks a renderer: ${JSON.stringify(metadata)}`);
  }
  return renderer;
}

for (const viewport of viewports) {
  test(`boots and renders the room (${viewport.name})`, async ({ page }, testInfo) => {
    const renderer = expectedRenderer(testInfo.project.metadata);

    const problems: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') {
        problems.push(`console error: ${message.text()}`);
      }
    });
    page.on('pageerror', (error) => {
      problems.push(`page error: ${error.message}`);
    });

    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/');

    const canvas = page.locator('#game canvas');
    await expect(canvas).toHaveCount(1);

    // Wait until Phaser has sized the canvas and scaled it to the viewport.
    await expect
      .poll(async () => {
        const box = await canvas.boundingBox();
        return box ? Math.min(box.width, box.height) : 0;
      })
      .toBeGreaterThan(0);

    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    // FIT mode fills the container because the canvas matches its aspect ratio.
    expect(box?.width).toBeCloseTo(viewport.width, -1);
    expect(box?.height).toBeCloseTo(viewport.height, -1);

    const backing = await canvas.evaluate((element: HTMLCanvasElement) => ({
      width: element.width,
      height: element.height,
      // A canvas that already holds a WebGL context returns null for '2d'.
      canvas2d: element.getContext('2d') !== null,
    }));
    expect(backing.width).toBeGreaterThan(0);
    expect(backing.height).toBeGreaterThan(0);
    expect(backing.canvas2d ? 'canvas' : 'webgl').toBe(renderer);

    // Let a few frames render so late errors surface.
    await page.waitForTimeout(500);

    // Sample points in design units, converted to fractions of the world.
    // Geometry mirrors src/scenes/RoomScene.ts.
    const { world, safeArea } = computeLayout({ ...viewport, devicePixelRatio: 1 });
    const floorY = safeArea.y + safeArea.height * 0.64;
    const at = (x: number, y: number) => ({ x: x / world.width, y: y / world.height });
    const windowX = safeArea.x + safeArea.width * 0.62;
    const windowY = safeArea.y + 90;

    const [wall, floor, pane] = await samplePixels(page, canvas, [
      at(20, floorY * 0.1),
      at(20, floorY + (world.height - floorY) * 0.95),
      // Centre of the top-left window pane (window is 300×260).
      at(windowX + 75, windowY + 65),
    ]);
    if (!wall || !floor || !pane) {
      throw new Error('pixel sampling returned too few values');
    }

    expect(colorDistance(wall, CLEAR), `wall ${JSON.stringify(wall)}`).toBeGreaterThan(
      MIN_DISTANCE_FROM_CLEAR,
    );
    expect(colorDistance(floor, CLEAR), `floor ${JSON.stringify(floor)}`).toBeGreaterThan(
      MIN_DISTANCE_FROM_CLEAR,
    );
    // Warm placeholder palette: wall and floor are red-dominant browns.
    expect(wall.r, `wall ${JSON.stringify(wall)}`).toBeGreaterThan(wall.b);
    expect(floor.r, `floor ${JSON.stringify(floor)}`).toBeGreaterThan(floor.b);
    // The glass shows sky blue, not the cream window frame.
    expect(pane.b, `pane ${JSON.stringify(pane)}`).toBeGreaterThan(pane.r);

    expect(problems).toEqual([]);
  });
}
