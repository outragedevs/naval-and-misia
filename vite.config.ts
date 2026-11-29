import { defineConfig } from 'vitest/config';

/**
 * Public base path of the app. Defaults to `/`; set `BASE_PATH` when the game
 * is served from a sub-path, e.g. `BASE_PATH=/naval-and-misia/` for GitHub Pages.
 */
function basePath(): string {
  const raw = process.env.BASE_PATH?.trim();
  if (!raw) {
    return '/';
  }
  const withLeading = raw.startsWith('/') ? raw : `/${raw}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

/**
 * Vite's built-in `server.fs.deny` list (Vite 8.4.0). Setting `server.fs.deny`
 * replaces these defaults, so they are repeated here and extended explicitly.
 */
const VITE_DEFAULT_FS_DENY = [
  '.env',
  '.env.*',
  '*.{crt,pem,key,p12,pfx,cer,der}',
  '.npmrc',
  '.yarnrc.yml',
  '**/.git/**',
];

export default defineConfig({
  base: basePath(),
  server: {
    fs: {
      // Deny patterns are matched against absolute paths, so directory
      // patterns need a leading `**/`. `voice-samples/` holds untracked
      // reference recordings and `sound/audio/` the private generated audio
      // (see why/sound-audio-private.md); neither may be served by the dev
      // server.
      deny: [
        ...VITE_DEFAULT_FS_DENY,
        '**/voice-samples',
        '**/voice-samples/**',
        '**/sound/audio',
        '**/sound/audio/**',
      ],
    },
  },
  build: {
    target: 'es2022',
    // Phaser alone is larger than Vite's default 500 kB warning threshold.
    chunkSizeWarningLimit: 1600,
  },
  test: {
    include: ['src/**/*.test.ts', 'e2e/**/*.test.ts', 'tools/**/*.test.mjs'],
    environment: 'node',
  },
});
