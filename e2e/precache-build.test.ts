import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { audioFileVersion } from '../vite.config';

/**
 * Builds the game for real (the build takes well under a second) into an
 * output directory that already holds another deploy, with a public folder
 * that has audio, and checks the precache list injected into sw.js.
 */
const ROOT = fileURLToPath(new URL('..', import.meta.url));

function write(path: string, contents: string): void {
  mkdirSync(resolve(path, '..'), { recursive: true });
  writeFileSync(path, contents);
}

/** The precache paths injected into a built sw.js. */
function precachedPaths(workerPath: string): string[] {
  const code = readFileSync(workerPath, 'utf8');
  const json = /\{"version":"[0-9a-f]+","files":\[[^\]]*\]\}/.exec(code)?.[0];
  if (!json) {
    throw new Error('no precache list in sw.js');
  }
  const parsed: unknown = JSON.parse(json);
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('files' in parsed) ||
    !Array.isArray(parsed.files)
  ) {
    throw new Error('malformed precache list');
  }
  return parsed.files.map((entry: unknown) =>
    typeof entry === 'object' && entry !== null && 'path' in entry ? String(entry.path) : '',
  );
}

/** Builds the game with the project's config and the given overrides. */
async function buildInto({
  outDir,
  publicDir,
  outputDir,
  base,
  mode,
}: {
  outDir: string;
  publicDir?: string;
  outputDir?: string;
  base?: string;
  mode?: string;
}): Promise<void> {
  await build({
    root: ROOT,
    configFile: join(ROOT, 'vite.config.ts'),
    logLevel: 'silent',
    ...(base === undefined ? {} : { base }),
    ...(mode === undefined ? {} : { mode }),
    ...(publicDir === undefined ? {} : { publicDir }),
    build: {
      outDir,
      emptyOutDir: false,
      ...(outputDir === undefined ? {} : { rolldownOptions: { output: { dir: outputDir } } }),
    },
  });
}

/**
 * Writes a minimal sound export into `publicDir/audio/` (one cue the game
 * plays), in the shape the build's sound guard accepts (see
 * src/sound/export-guard.ts), and returns the exported file's name.
 */
function writeSoundExport(publicDir: string, content = 'not really audio'): string {
  const recipe = 'test recipe';
  const source = createHash('sha256').update(`master of ${content}`).digest('hex');
  const file = `cat-yawn.${audioFileVersion(recipe, false, source)}.mp3`;
  write(join(publicDir, 'audio', file), content);
  const index = {
    version: 1,
    format: 'mp3',
    recipe,
    cues: {
      'cat-yawn': {
        kind: 'cat',
        loop: false,
        variants: [
          { file, source, fileSha256: createHash('sha256').update(content).digest('hex') },
        ],
      },
    },
  };
  write(join(publicDir, 'audio', 'index.json'), JSON.stringify(index));
  return file;
}

/** A fresh temporary directory, removed by the returned function. */
function tempDir(name: string): { dir: string; remove: () => void } {
  const dir = mkdtempSync(join(tmpdir(), `naval-precache-${name}-`));
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

describe('precache list of a build', () => {
  let dir = '';
  let paths: string[] = [];
  let audioFile = '';

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'naval-precache-build-'));
    const outDir = join(dir, 'out');
    const publicDir = join(dir, 'public');
    // Another deploy already lies in the output directory.
    write(join(outDir, 'other', 'index.html'), '<!doctype html><title>other</title>');
    write(join(outDir, 'other', 'sw.js'), '// another deploy');
    write(join(outDir, 'stray.txt'), 'left over');
    // The game's sound, as `npm run sound:export` writes it; any other public
    // file (here one whose name needs encoding) is listed too.
    audioFile = writeSoundExport(publicDir);
    write(join(publicDir, 'sounds', 'meow#2.mp3'), 'another clip');
    await buildInto({ outDir, publicDir });
    paths = precachedPaths(join(outDir, 'sw.js'));
  }, 60_000);

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('lists the page, the bundles, the icons, the manifest and the public files', () => {
    expect(paths).toContain('index.html');
    expect(paths).toContain('manifest.webmanifest');
    expect(paths.some((path) => /^assets\/index-[^/]+\.js$/.test(path))).toBe(true);
    expect(paths.some((path) => /^assets\/icon-192-[^/]+\.png$/.test(path))).toBe(true);
    expect(paths.some((path) => /^assets\/apple-touch-icon-[^/]+\.png$/.test(path))).toBe(true);
    expect(paths).toEqual(expect.arrayContaining([`audio/${audioFile}`, 'sounds/meow#2.mp3']));
    expect(paths.some((path) => /^audio\/index-[0-9a-f]{12}\.json$/.test(path))).toBe(true);
    expect(paths).not.toContain('audio/index.json');
  });

  it('ships the sound index only under a name that carries its hash, which the game asks for', () => {
    const outDir = join(dir, 'out');
    const source = readFileSync(join(dir, 'public', 'audio', 'index.json'));
    const name = `index-${createHash('sha256').update(source).digest('hex').slice(0, 12)}.json`;
    expect(readdirSync(join(outDir, 'audio')).toSorted()).toEqual([audioFile, name].toSorted());
    expect(readFileSync(join(outDir, 'audio', name))).toEqual(source);
    const script = paths.find((path) => /^assets\/index-[^/]+\.js$/.test(path)) ?? '';
    const code = readFileSync(join(outDir, script), 'utf8');
    expect(code).toContain(name);
    expect(code).not.toContain('audio/index.json');
    expect(paths).not.toContain('sw.js');
  });

  it('leaves out files that were already in the output directory', () => {
    expect(paths.filter((path) => path.startsWith('other/') || path === 'stray.txt')).toEqual([]);
  });

  it('publishes the matching version marker and keeps both worker URLs out of the precache', () => {
    const outDir = join(dir, 'out');
    const legacy = readFileSync(join(outDir, 'sw.js'), 'utf8');
    const version = /"version":"([0-9a-f]{16})"/.exec(legacy)?.[1];
    expect(version).toBeDefined();
    const marker: unknown = JSON.parse(readFileSync(join(outDir, 'version.json'), 'utf8'));
    expect(marker).toEqual({ version });
    const versioned = `sw-${version}.js`;
    expect(readFileSync(join(outDir, versioned), 'utf8')).toBe(legacy);
    expect(paths).not.toContain('version.json');
    expect(paths).not.toContain('sw.js');
    expect(paths).not.toContain(versioned);
  });
});

describe('optional rooms', () => {
  it('precaches the optional rooms in the full game and both room previews', async () => {
    const { dir, remove } = tempDir('full-game');
    try {
      const full = join(dir, 'full');
      const classic = join(dir, 'classic');
      const kitchen = join(dir, 'kitchen');
      const garden = join(dir, 'garden');
      const publicDir = join(dir, 'public');
      await buildInto({ outDir: full, publicDir, base: '/', mode: 'full' });
      await buildInto({ outDir: classic, publicDir, base: '/' });
      await buildInto({ outDir: kitchen, publicDir, base: '/kuchnia/' });
      await buildInto({ outDir: garden, publicDir, base: '/ogrod/' });
      const optionalPath =
        /^assets\/(kitchen-(?:bg|top|bottom)|door-to-(?:kitchen|living-room|garden(?:-night)?)|chestnut|garden-(?:night-)?(?:bg|top|bottom)|bench|flowers-stems|flowers-heads|watering-(?:can|drops)|butterfly-(?:left|right|body)|bird|chime-(?:mount|low|mid|high)|faucet(?:-stream)?|bubble(?:-rose|-pop)?|lantern(?:-glow)?|firefly|orchard-(?:night-)?(?:bg|top|bottom)|gate-to-orchard(?:-night)?|log|boat|lily|frog|pear|basket-front|ripple|peeking|rolling)-[\w-]{8}\.svg$/;
      const orchardBasket = readFileSync(join(ROOT, 'art', 'orchard', 'basket.svg'));
      const basketPath = /^assets\/basket-[\w-]{8}\.svg$/;
      const roomPictures = (outDir: string) =>
        precachedPaths(join(outDir, 'sw.js'))
          .filter(
            (path) =>
              optionalPath.test(path) ||
              (basketPath.test(path) && readFileSync(join(outDir, path)).equals(orchardBasket)),
          )
          .toSorted();
      const fullPictures = roomPictures(full);
      expect(fullPictures).toHaveLength(55);
      expect(
        fullPictures.filter((path) => /^assets\/faucet-[\w-]{8}\.svg$/.test(path)),
      ).toHaveLength(1);
      expect(
        fullPictures.filter((path) => /^assets\/(?:peeking|rolling)-/.test(path)),
      ).toHaveLength(2);
      expect(fullPictures.filter((path) => path.startsWith('assets/garden-night-'))).toHaveLength(
        3,
      );
      expect(
        fullPictures.filter((path) => path.startsWith('assets/door-to-kitchen-')),
      ).toHaveLength(2);
      expect(fullPictures.filter((path) => path.startsWith('assets/orchard-'))).toHaveLength(6);
      expect(
        fullPictures.filter((path) => path.startsWith('assets/gate-to-orchard-')),
      ).toHaveLength(2);
      expect(fullPictures.filter((path) => path.startsWith('assets/door-to-garden-'))).toHaveLength(
        3,
      );
      expect(roomPictures(kitchen)).toEqual(fullPictures);
      expect(roomPictures(garden)).toEqual(fullPictures);
      expect(roomPictures(classic)).toEqual([]);
      expect(readFileSync(join(full, 'index.html'), 'utf8')).toContain(
        'href="/manifest.webmanifest"',
      );
      expect(readFileSync(join(garden, 'index.html'), 'utf8')).toContain(
        'href="/ogrod/manifest.webmanifest"',
      );
    } finally {
      remove();
    }
  }, 60_000);
});

describe('precache list with a symlink in the public folder', () => {
  it('lists the symlinked file, as Vite copies it', async (context) => {
    const { dir, remove } = tempDir('symlink');
    try {
      const publicDir = join(dir, 'public');
      // Not in audio/: the game's exported sound never holds links (the build
      // refuses them there).
      write(join(publicDir, 'sounds', 'meow.mp3'), 'not really audio');
      try {
        symlinkSync('meow.mp3', join(publicDir, 'sounds', 'purr.mp3'));
      } catch (error: unknown) {
        // Windows without the right to create symlinks.
        if (
          error instanceof Error &&
          'code' in error &&
          ['EPERM', 'EACCES'].includes(String(error.code))
        ) {
          context.skip('this system does not allow creating symlinks');
        }
        throw error;
      }
      const outDir = join(dir, 'out');
      await buildInto({ outDir, publicDir });
      expect(precachedPaths(join(outDir, 'sw.js'))).toEqual(
        expect.arrayContaining(['sounds/meow.mp3', 'sounds/purr.mp3']),
      );
    } finally {
      remove();
    }
  }, 60_000);
});

describe('precache list with a separate Rolldown output directory', () => {
  it('is injected into the sw.js that was written', async () => {
    const { dir, remove } = tempDir('output-dir');
    try {
      const outputDir = join(dir, 'written');
      await buildInto({ outDir: join(dir, 'configured'), outputDir });
      const code = readFileSync(join(outputDir, 'sw.js'), 'utf8');
      expect(code).not.toContain('NAVAL_PRECACHE_MANIFEST');
      expect(precachedPaths(join(outputDir, 'sw.js'))).toContain('index.html');
    } finally {
      remove();
    }
  }, 60_000);
});

/** The name a build ships `publicDir`'s sound index under. */
function builtIndex(publicDir: string): string {
  const source = readFileSync(join(publicDir, 'audio', 'index.json'));
  return `index-${createHash('sha256').update(source).digest('hex').slice(0, 12)}.json`;
}

describe('the sound index in a watching build', () => {
  it('is read anew for every rebuild: the game asks for the index that is shipped', async () => {
    const { dir, remove } = tempDir('watch');
    // File watchers report real paths (the temp folder may be a link).
    const publicDir = join(realpathSync(dir), 'public');
    const outDir = join(realpathSync(dir), 'out');
    const first = writeSoundExport(publicDir);
    /** Whether `outDir` holds a finished build with the sound now in `publicDir`. */
    const shipped = (file: string): void => {
      const name = builtIndex(publicDir);
      expect(readdirSync(join(outDir, 'audio')).toSorted()).toEqual([file, name].toSorted());
      const paths = precachedPaths(join(outDir, 'sw.js'));
      expect(paths.filter((path) => path.startsWith('audio/')).toSorted()).toEqual(
        [`audio/${file}`, `audio/${name}`].toSorted(),
      );
      const script = paths.find((path) => /^assets\/index-[^/]+\.js$/.test(path)) ?? '';
      const names = readFileSync(join(outDir, script), 'utf8').match(/index-[0-9a-f]{12}\.json/g);
      expect(new Set(names)).toEqual(new Set([name]));
    };
    const watcher = await build({
      root: ROOT,
      configFile: join(ROOT, 'vite.config.ts'),
      logLevel: 'silent',
      base: '/',
      publicDir,
      build: { outDir, emptyOutDir: true, watch: {} },
    });
    if (!('on' in watcher)) {
      throw new Error('not a watching build');
    }
    try {
      let finished: (() => void) | undefined;
      watcher.on('event', (event) => {
        if (event.code === 'END' && existsSync(join(outDir, 'audio', builtIndex(publicDir)))) {
          finished?.();
        }
      });
      /** The end of the (re)build that ships the index now in `publicDir`. */
      const nextBuild = (): Promise<void> =>
        new Promise((resolveBuild) => {
          finished = resolveBuild;
        });
      await nextBuild();
      shipped(first);
      // Another export: its file first, the index last, as the export does it.
      rmSync(join(publicDir, 'audio', first));
      const rebuilt = nextBuild();
      const second = writeSoundExport(publicDir, 'another take');
      await rebuilt;
      expect(second).not.toBe(first);
      shipped(second);
    } finally {
      await watcher.close();
      remove();
    }
  }, 60_000);
});

describe('the sound guard in a build with the service worker', () => {
  it('refuses a linked sound index before reading it', async (context) => {
    const { dir, remove } = tempDir('linked-index');
    try {
      const publicDir = join(dir, 'public');
      mkdirSync(join(publicDir, 'audio'), { recursive: true });
      mkdirSync(join(dir, 'elsewhere'));
      try {
        // A link to a folder: reading it would fail in its own way.
        symlinkSync(join(dir, 'elsewhere'), join(publicDir, 'audio', 'index.json'));
      } catch {
        context.skip('this system does not allow creating symlinks');
      }
      await expect(buildInto({ outDir: join(dir, 'out'), publicDir })).rejects.toThrow(
        /holds symbolic links \(index\.json\)/,
      );
    } finally {
      remove();
    }
  }, 60_000);

  it('builds without exported sound as before: nothing of audio/ in the list', async () => {
    const { dir, remove } = tempDir('silent');
    try {
      const publicDir = join(dir, 'public');
      write(join(publicDir, 'robots.txt'), 'User-agent: *\n');
      const outDir = join(dir, 'out');
      await buildInto({ outDir, publicDir });
      const paths = precachedPaths(join(outDir, 'sw.js'));
      expect(paths).toContain('robots.txt');
      expect(paths.filter((path) => path.startsWith('audio/'))).toEqual([]);
    } finally {
      remove();
    }
  }, 60_000);

  it('fails a build whose audio/ folder is not the export, after the list was written', async () => {
    const { dir, remove } = tempDir('bad-audio');
    try {
      const publicDir = join(dir, 'public');
      writeSoundExport(publicDir);
      // A file no index names, as an interrupted export can leave it.
      write(join(publicDir, 'audio', 'cat-yawn.000000000000.mp3'), 'orphan');
      await expect(buildInto({ outDir: join(dir, 'out'), publicDir })).rejects.toThrow(
        /cat-yawn\.000000000000\.mp3: not named by the index/,
      );
    } finally {
      remove();
    }
  }, 60_000);
});
