import { execFileSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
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

/** The game build with the optional door and kitchen enabled. */
export const KITCHEN_PATH = '/kuchnia/';

/**
 * `E2E_NO_AUDIO=1`: build and test the game without its sound export, as a
 * clean checkout and CI have it (the private audio is not in the
 * repository), also on a machine whose `public/audio/` holds one. The build
 * copies a staged public folder without `audio/` (tools/e2e/
 * public-without-audio.mjs, a new temp folder every run), so its output and
 * its precache list hold no audio and the game asks for none;
 * `public/audio/` is only ever read.
 */
export const NO_AUDIO = process.env.E2E_NO_AUDIO === '1';

/**
 * Where the e2e builds are staged and served from, outside `dist/`, so the
 * tests never touch the output of `npm run build`; the build without sound
 * has its own folder.
 */
export const E2E_OUT_DIR = NO_AUDIO ? '.e2e-dist-no-audio' : '.e2e-dist';

/** Served at a separate test origin's root by the full-game test. */
export const E2E_FULL_GAME_DIR = `${E2E_OUT_DIR}/full-game`;

/**
 * Vite empties the out folder before a build, reading it as a directory: a
 * link there would have it empty whatever the link leads to. So the run
 * refuses to start unless the out folder is missing or a real directory.
 */
const outDir = lstatSync(join(import.meta.dirname, E2E_OUT_DIR), { throwIfNoEntry: false });
if (outDir && (outDir.isSymbolicLink() || !outDir.isDirectory())) {
  throw new Error(`${E2E_OUT_DIR} must be a real directory (or missing), not a link or a file`);
}

/**
 * The public folder without the sound export, for the build without sound:
 * a new folder in the OS temp folder, made by the staging script, which
 * prints its path. Staged once, in the runner that starts the web server;
 * the test workers load this file too but need no server (TEST_WORKER_INDEX
 * is set only there).
 */
const PUBLIC_NO_AUDIO =
  NO_AUDIO && process.env.TEST_WORKER_INDEX === undefined
    ? execFileSync(
        process.execPath,
        [join(import.meta.dirname, 'tools', 'e2e', 'public-without-audio.mjs')],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
      ).trim()
    : undefined;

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
    // instead of a BASE_PATH=… prefix, which cmd.exe does not understand. The
    // kitchen preview has its own scope too. A separate static host serves
    // E2E_FULL_GAME_DIR for the full-game test at its own origin root.
    command: [
      `npm run build -- --base / --outDir ${E2E_OUT_DIR}`,
      `npx vite build --base ${SUB_PATH} --outDir ${E2E_OUT_DIR}${SUB_PATH}`,
      `npx vite build --base ${KITCHEN_PATH} --outDir ${E2E_OUT_DIR}${KITCHEN_PATH}`,
      `npm run build:full -- --outDir ${E2E_FULL_GAME_DIR}`,
      `npm run preview -- --base / --outDir ${E2E_OUT_DIR} --host 127.0.0.1 --port ${PORT} --strictPort`,
    ].join(' && '),
    url: BASE_URL,
    // Always build and serve the current tree; a busy port fails the run
    // instead of silently testing a stale bundle.
    reuseExistingServer: false,
    timeout: 120_000,
    ...(PUBLIC_NO_AUDIO ? { env: { E2E_PUBLIC_DIR: PUBLIC_NO_AUDIO, E2E_NO_AUDIO: '1' } } : {}),
  },
});
