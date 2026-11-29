import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Plugin, ResolvedConfig } from 'vite';
import { defineConfig } from 'vitest/config';
import { buildManifest, type ManifestIcons } from './src/pwa/manifest.ts';
import {
  MANIFEST_FILE,
  precacheEntries,
  SERVICE_WORKER_FILE,
  deployVersion,
  type BuiltFile,
  type PrecacheManifest,
} from './src/pwa/precache.ts';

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

/** Identifier in src/pwa/sw.ts that the build replaces with the precache list. */
const PRECACHE_PLACEHOLDER = 'NAVAL_PRECACHE_MANIFEST';

/** The exported app icons (made by the artist role), as the manifest uses them. */
const MANIFEST_ICONS: readonly (readonly [keyof ManifestIcons, string])[] = [
  ['icon192', 'art/icon/export/icon-192.png'],
  ['icon512', 'art/icon/export/icon-512.png'],
  ['maskable512', 'art/icon/export/icon-maskable-512.png'],
];

const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');

/**
 * The files Vite copies from the public folder into the output directory,
 * with `/`-separated paths, following Vite's own copy rules (`copyDir` in
 * Vite 8.4.0): every entry is stat'ed through symlinks, directories are
 * walked, everything else is copied as a file, and the output directory is
 * skipped if it lies inside the public folder.
 */
function listPublicFiles(publicDir: string, outDir: string, prefix = ''): string[] {
  return readdirSync(publicDir).flatMap((name) => {
    const source = resolve(publicDir, name);
    if (source === outDir) {
      return [];
    }
    return statSync(source).isDirectory()
      ? listPublicFiles(source, outDir, `${prefix}${name}/`)
      : [`${prefix}${name}`];
  });
}

/**
 * Makes the production build an installable, offline-capable web app (see
 * docs/pwa.md): emits the service worker `src/pwa/sw.ts` as `sw.js`, the icons
 * and `manifest.webmanifest`, links the manifest from index.html and, once
 * every file is written, injects the list of built files into `sw.js`.
 *
 * The list holds only what this build wrote: the bundle (chunks, index.html,
 * emitted assets such as the icons and the manifest) and the copied public
 * folder. The output directory is never scanned, so files already lying there
 * (say another deploy in `other/`) never enter the precache.
 */
function pwaPlugin(): Plugin {
  let config: ResolvedConfig | undefined;
  const iconRefs: Partial<Record<keyof ManifestIcons, string>> = {};
  const resolved = (): ResolvedConfig => {
    if (!config) {
      throw new Error('pwa: config not resolved');
    }
    return config;
  };
  return {
    name: 'naval-pwa',
    apply: 'build',
    configResolved(value) {
      config = value;
    },
    buildStart() {
      const { root } = resolved();
      this.emitFile({
        type: 'chunk',
        id: resolve(root, 'src/pwa/sw.ts'),
        fileName: SERVICE_WORKER_FILE,
      });
      for (const [key, path] of MANIFEST_ICONS) {
        iconRefs[key] = this.emitFile({
          type: 'asset',
          name: path.slice(path.lastIndexOf('/') + 1),
          originalFileName: path,
          source: readFileSync(resolve(root, path)),
        });
      }
    },
    generateBundle() {
      const icon = (key: keyof ManifestIcons): string => {
        const ref = iconRefs[key];
        if (ref === undefined) {
          throw new Error(`pwa: icon ${key} was not emitted`);
        }
        return this.getFileName(ref);
      };
      const manifest = buildManifest({
        icon192: icon('icon192'),
        icon512: icon('icon512'),
        maskable512: icon('maskable512'),
      });
      this.emitFile({
        type: 'asset',
        fileName: MANIFEST_FILE,
        source: `${JSON.stringify(manifest, null, 2)}\n`,
      });
    },
    transformIndexHtml() {
      return [
        {
          tag: 'link',
          attrs: { rel: 'manifest', href: `${resolved().base}${MANIFEST_FILE}` },
          injectTo: 'head',
        },
      ];
    },
    // After every file of this build is on disk (Vite copies the public
    // folder before writing). writeBundle rather than closeBundle: Rollup runs
    // closeBundle only when a watcher closes; Vite 8.4.0 also runs it after
    // each rebuild, but this hook does not depend on that.
    writeBundle: {
      order: 'post',
      sequential: true,
      async handler(options, bundle) {
        const { root, build, publicDir } = resolved();
        // Where this bundle was written: `build.rolldownOptions.output.dir`
        // can differ from `build.outDir`.
        const outDir = options.dir
          ? resolve(root, options.dir)
          : options.file
            ? dirname(resolve(root, options.file))
            : resolve(root, build.outDir);
        const workerPath = join(outDir, SERVICE_WORKER_FILE);
        if (!(SERVICE_WORKER_FILE in bundle) || !existsSync(workerPath)) {
          return;
        }
        const publicFiles =
          build.copyPublicDir && publicDir && existsSync(publicDir)
            ? listPublicFiles(publicDir, outDir)
            : [];
        const files: BuiltFile[] = [...new Set([...Object.keys(bundle), ...publicFiles])].map(
          (path) => ({ path, hash: sha256(readFileSync(join(outDir, path))) }),
        );
        const code = readFileSync(workerPath, 'utf8');
        const precache: PrecacheManifest = {
          version: await deployVersion(files, code),
          files: precacheEntries(files),
        };
        const parts = code.split(PRECACHE_PLACEHOLDER);
        if (parts.length !== 2) {
          throw new Error(`pwa: expected one ${PRECACHE_PLACEHOLDER} in ${SERVICE_WORKER_FILE}`);
        }
        if (/^\s*(import|export)\b/m.test(code)) {
          throw new Error(`pwa: ${SERVICE_WORKER_FILE} must be a classic script`);
        }
        writeFileSync(workerPath, parts.join(JSON.stringify(precache)));
      },
    },
  };
}

export default defineConfig({
  base: basePath(),
  plugins: [pwaPlugin()],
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
