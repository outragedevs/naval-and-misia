import { defineConfig, devices } from '@playwright/test';

/**
 * Port of the preview server. `E2E_PORT` lets several checkouts run their e2e
 * tests at the same time; CI uses the default.
 */
const PORT = Number(process.env.E2E_PORT ?? 4173);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const isCI = Boolean(process.env.CI);

/** Sub-path of the second deploy on the same origin (see webServer). */
export const SUB_PATH = '/other/';

/**
 * Where the e2e builds are staged and served from, outside `dist/`, so the
 * tests never touch the output of `npm run build`.
 */
export const E2E_OUT_DIR = '.e2e-dist';

/** Renderer a project expects Phaser.AUTO to pick; read by the tests. */
export type RendererMetadata = { renderer: 'webgl' | 'canvas' };

export default defineConfig({
  testDir: 'e2e',
  // Unit tests of the e2e helpers (*.test.ts) run under Vitest, not here.
  testMatch: '**/*.spec.ts',
  fullyParallel: true,
  // Every test drives a full WebGL or Canvas game; more parallel pages than
  // this starve each other on a loaded machine (locally and in CI).
  workers: 4,
  // Room for the generous first-render waits in the specs (30 s each).
  timeout: 90_000,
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
      use: {
        ...devices['Desktop Chrome'],
        // `E2E_SOFTWARE_GL=1` renders WebGL in software (SwiftShader), as
        // GitHub's runners do, to reproduce their slow frames and screenshots
        // locally.
        ...(process.env.E2E_SOFTWARE_GL
          ? { launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } }
          : {}),
      },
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
    // Smoke-test the production bundle, not the dev server, staged in
    // E2E_OUT_DIR. The root build and the preview are pinned to base `/`, so
    // an exported BASE_PATH does not leak in. A second build for the sub-path
    // SUB_PATH goes into E2E_OUT_DIR/other/, so one origin serves two deploys
    // (`/` and `/other/`), as e2e/pwa.spec.ts needs. It runs after the root
    // build, whose precache list therefore does not include it. `--base`
    // instead of a BASE_PATH=… prefix, which cmd.exe does not understand.
    command: [
      `npm run build -- --base / --outDir ${E2E_OUT_DIR}`,
      `npx vite build --base ${SUB_PATH} --outDir ${E2E_OUT_DIR}${SUB_PATH}`,
      `npm run preview -- --base / --outDir ${E2E_OUT_DIR} --host 127.0.0.1 --port ${PORT} --strictPort`,
    ].join(' && '),
    url: BASE_URL,
    // Always build and serve the current tree; a busy port fails the run
    // instead of silently testing a stale bundle.
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
