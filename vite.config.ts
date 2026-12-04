import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import type { Plugin, ResolvedConfig } from 'vite';
import { defineConfig } from 'vitest/config';
import { choosePublicDir } from './src/build/e2e-public-dir.ts';
import { buildManifest, type ManifestIcons } from './src/pwa/manifest.ts';
import {
  MANIFEST_FILE,
  precacheEntries,
  SERVICE_WORKER_FILE,
  deployVersion,
  type BuiltFile,
  type PrecacheManifest,
} from './src/pwa/precache.ts';
import {
  AUDIO_INDEX,
  builtIndexName,
  distAudioProblems,
  symlinkProblem,
  unfinishedExportProblem,
} from './src/sound/export-guard.ts';
import { parseSoundIndex } from './src/sound/catalog.ts';
import { USED_CUES } from './src/sound/cues.ts';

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

/** The module that exports the sound index's name (see `soundPlugins`). */
const SOUND_INDEX_MODULE = 'virtual:sound-index';

/** The prototype ships its own drawings and uses the game's no-audio path. */
function kitchenPreview(): Plugin {
  const module = 'virtual:kitchen-art';
  const resolved = `\0${module}`;
  const shelfModule = 'virtual:room-shelf';
  const resolvedShelf = `\0${shelfModule}`;
  let enabled = false;
  return {
    name: 'kitchen-preview',
    config(config) {
      const base = config.base ?? '/';
      const path = base.startsWith('.') ? '/' : new URL(base, 'http://vite.test').pathname;
      enabled = path === '/kuchnia' || path === '/kuchnia/';
      // The public folder is for the game's sound export. A silent preview
      // neither copies it nor advertises sound to the room's wake-up logic.
      return {
        ...(enabled ? { publicDir: false } : {}),
        define: { 'import.meta.env.KITCHEN_PREVIEW': JSON.stringify(enabled) },
      };
    },
    resolveId(id) {
      return id === module || id === shelfModule ? `\0${id}` : undefined;
    },
    load(id) {
      if (id === resolvedShelf) {
        const path = enabled ? '/art/kitchen/living-room-shelf.svg' : '/art/room/props/shelf.svg';
        return `export { default } from '${path}?no-inline';`;
      }
      if (id !== resolved) {
        return undefined;
      }
      return enabled
        ? `export { default as background } from '/art/kitchen/kitchen-bg.svg?no-inline';
export { default as entry } from '/art/kitchen/door-to-kitchen.svg?no-inline';
export { default as exit } from '/art/kitchen/door-to-living-room.svg?no-inline';
export { default as chestnut } from '/art/kitchen/chestnut.svg?no-inline';`
        : 'export {};';
    },
  };
}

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
                // Shipped under its hashed name instead (see `soundPlugins`).
                .filter((path) => path !== `audio/${AUDIO_INDEX}`)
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

/**
 * The version in an exported audio file's name, as `exportedName` in
 * `tools/sound/export.mjs` computes it.
 */
export function audioFileVersion(recipe: string, loop: boolean, source: string): string {
  return createHash('sha256')
    .update(`${recipe}\n${loop ? 'loop' : 'once'}\n${source}`)
    .digest('hex')
    .slice(0, 12);
}

/**
 * The game's exported sound (see docs/sound/sound-guide.md), as two plugins
 * that share what they found:
 *
 * - The name of the sound index, the module `virtual:sound-index`. A build
 *   ships the index under a name that carries a hash of its content
 *   (`audio/index-<hash>.json`, emitted into the bundle) and drops the copy
 *   Vite makes of `audio/index.json`, so the index of one build can never be
 *   taken for another's (docs/pwa.md). The file is read once per (re)build, as
 *   that module is loaded, after the guard's check for links; the name the
 *   game uses and the emitted file come from that one read. The dev server
 *   serves the public `audio/index.json`.
 * - The flag `import.meta.env.SOUND_EXPORTED` (dev server and build): whether
 *   `audio/index.json` exists in the public folder this build copies. Without
 *   it the game does not even ask for the sound index, so a build without the
 *   private audio makes no failing request. Read when Vite starts: restart the
 *   dev server after the first export.
 * - The guard (build only, `src/sound/export-guard.ts`). At the start it stops
 *   a build while the public `audio/` folder is or holds a symbolic link, or
 *   holds the export's lock or a working folder. Once the build is written
 *   (after the service worker's precache list, see `pwaPlugin`) it checks the
 *   result: the written `audio/` folder must hold exactly the index and the
 *   files it names with their recorded hashes, and must match the flag the
 *   bundle was built with, whatever happened in between.
 */
function soundPlugins(): Plugin[] {
  let exported = false;
  /** The index a build ships: its content and the name that carries its hash. */
  let built: { readonly name: string; readonly source: Buffer } | null = null;
  let publicAudio: string | null = null;
  let root = process.cwd();
  let building = false;
  const flag: Plugin = {
    name: 'sound-exported-flag',
    config(userConfig, { command }) {
      const base = resolve(userConfig.root ?? process.cwd());
      const publicDir = userConfig.publicDir ?? 'public';
      publicAudio = publicDir === false ? null : resolve(base, publicDir, 'audio');
      exported = publicAudio !== null && existsSync(join(publicAudio, AUDIO_INDEX));
      building = command === 'build';
      return { define: { 'import.meta.env.SOUND_EXPORTED': JSON.stringify(exported) } };
    },
    resolveId(id) {
      return id === SOUND_INDEX_MODULE ? `\0${SOUND_INDEX_MODULE}` : null;
    },
    load(id) {
      if (id !== `\0${SOUND_INDEX_MODULE}`) {
        return null;
      }
      built = null;
      if (building && exported && publicAudio !== null) {
        const file = join(publicAudio, AUDIO_INDEX);
        this.addWatchFile(file);
        // Anything else (or none) fails in the guard.
        if (lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
          const source = readFileSync(file);
          built = { name: builtIndexName(sha256(source)), source };
        }
      }
      return `export const SOUND_INDEX = ${JSON.stringify(built?.name ?? AUDIO_INDEX)};`;
    },
    generateBundle() {
      if (built) {
        this.emitFile({ type: 'asset', fileName: `audio/${built.name}`, source: built.source });
      }
    },
  };
  const guard: Plugin = {
    name: 'unfinished-sound-export-guard',
    apply: 'build',
    configResolved(config) {
      root = config.root;
    },
    buildStart() {
      if (publicAudio === null) {
        return;
      }
      const folder = relative(process.cwd(), publicAudio) || publicAudio;
      let isLink: boolean;
      try {
        isLink = lstatSync(publicAudio).isSymbolicLink();
      } catch {
        return; // No exported audio: nothing to check.
      }
      const entries = isLink
        ? []
        : readdirSync(publicAudio, { withFileTypes: true }).map((entry) => ({
            name: entry.name,
            symlink: entry.isSymbolicLink(),
          }));
      const problem =
        symlinkProblem(folder, isLink, entries) ??
        unfinishedExportProblem(
          folder,
          entries.map((entry) => entry.name),
        );
      if (problem) {
        this.error(problem);
      }
    },
    // After every file is written, in the folder this bundle was written to
    // (as `pwaPlugin` finds it), and after the precache list was injected.
    writeBundle: {
      order: 'post',
      sequential: true,
      handler(options) {
        const outDir = options.dir
          ? resolve(root, options.dir)
          : options.file
            ? dirname(resolve(root, options.file))
            : null;
        if (outDir === null) {
          return;
        }
        const builtAudio = join(outDir, 'audio');
        const present = existsSync(builtAudio);
        if (built) {
          // Vite's copy of the public index, under the name no build reads.
          rmSync(join(builtAudio, AUDIO_INDEX), { force: true });
        }
        const indexName = built?.name ?? AUDIO_INDEX;
        const indexFile = join(builtAudio, indexName);
        const problems = distAudioProblems({
          entries: present
            ? readdirSync(builtAudio, { withFileTypes: true }).map((entry) => ({
                name: entry.name,
                file: entry.isFile(),
              }))
            : null,
          indexName,
          indexText: present && existsSync(indexFile) ? readFileSync(indexFile, 'utf8') : null,
          version: audioFileVersion,
          hashOf: (name) => sha256(readFileSync(join(builtAudio, name))),
          // The game's own reader and cue list: one schema, no copy.
          readIndex: (raw) => parseSoundIndex(raw, ''),
          usedCues: USED_CUES,
          // The flag the bundle was built with (see `flag` above).
          soundExported: exported,
        });
        if (problems.length > 0) {
          this.error(
            `${relative(process.cwd(), builtAudio)} does not match the game's sound:\n  ${problems.join('\n  ')}\n` +
              'A sound export ran during the build or was interrupted. Let it finish (after an ' +
              'interruption run `npm run sound:export` again, as docs/sound/sound-guide.md ' +
              'describes) and build again.',
          );
        }
      },
    },
  };
  return [flag, guard];
}

/**
 * The public folder to copy: `public/`, unless the e2e run without sound
 * (`E2E_NO_AUDIO=1` and `E2E_PUBLIC_DIR`, see playwright.config.ts) hands
 * over its staged copy without the audio; a wrong one fails the build (see
 * src/build/e2e-public-dir.ts).
 */
const publicChoice = choosePublicDir(process.env, {
  realPath: (path) => (existsSync(path) ? realpathSync(path) : null),
  // lstat: a link counts, even a broken one.
  exists: (path) => lstatSync(path, { throwIfNoEntry: false }) !== undefined,
  tempDir: () => realpathSync(tmpdir()),
  sep,
});

/** Says in the build log that this build ships no audio, for the e2e run. */
function withoutAudioNotice(publicDir: string): Plugin {
  return {
    name: 'naval-misia-e2e-without-audio',
    apply: 'build',
    configResolved(config) {
      config.logger.info(`building WITHOUT audio for e2e (public folder ${publicDir})`);
    },
  };
}

export default defineConfig({
  base: basePath(),
  publicDir: publicChoice.publicDir,
  // The sound guard comes after the PWA plugin: both check the written build
  // in `writeBundle`, the guard once the precache list is in `sw.js`.
  plugins: [
    pwaPlugin(),
    kitchenPreview(),
    ...soundPlugins(),
    ...(publicChoice.withoutAudio ? [withoutAudioNotice(publicChoice.publicDir)] : []),
  ],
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
    // The oldest browsers the game supports: Safari 15 (iPadOS 15, autumn
    // 2021) and Chrome of the same age. esbuild lowers newer syntax for them;
    // newer library calls (such as `toSorted`) are kept out of src/ by
    // src/browser-support.test.ts.
    target: ['safari15', 'chrome94'],
    // Phaser alone is larger than Vite's default 500 kB warning threshold.
    chunkSizeWarningLimit: 1600,
  },
  test: {
    include: ['src/**/*.test.ts', 'e2e/**/*.test.ts', 'tools/**/*.test.mjs'],
    environment: 'node',
  },
});
