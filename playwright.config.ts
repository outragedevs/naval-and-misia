import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const isCI = Boolean(process.env.CI);

/** Renderer a project expects Phaser.AUTO to pick; read by the tests. */
export type RendererMetadata = { renderer: 'webgl' | 'canvas' };

export default defineConfig({
  testDir: 'e2e',
  // Unit tests of the e2e helpers (*.test.ts) run under Vitest, not here.
  testMatch: '**/*.spec.ts',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: isCI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium-webgl',
      use: { ...devices['Desktop Chrome'] },
      metadata: { renderer: 'webgl' } satisfies RendererMetadata,
    },
    {
      // Without WebGL, Phaser.AUTO falls back to the Canvas renderer.
      name: 'chromium-canvas',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: { args: ['--disable-webgl', '--disable-webgl2'] },
      },
      metadata: { renderer: 'canvas' } satisfies RendererMetadata,
    },
  ],
  webServer: {
    // Smoke-test the production bundle, not the dev server.
    command: `npm run build && npm run preview -- --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: BASE_URL,
    // Always build and serve the current tree; a busy port fails the run
    // instead of silently testing a stale bundle.
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
