import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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
}: {
  outDir: string;
  publicDir?: string;
  outputDir?: string;
}): Promise<void> {
  await build({
    root: ROOT,
    configFile: join(ROOT, 'vite.config.ts'),
    logLevel: 'silent',
    ...(publicDir === undefined ? {} : { publicDir }),
    build: {
      outDir,
      emptyOutDir: false,
      ...(outputDir === undefined ? {} : { rolldownOptions: { output: { dir: outputDir } } }),
    },
  });
}

/** A fresh temporary directory, removed by the returned function. */
function tempDir(name: string): { dir: string; remove: () => void } {
  const dir = mkdtempSync(join(tmpdir(), `naval-precache-${name}-`));
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

describe('precache list of a build', () => {
  let dir = '';
  let paths: string[] = [];

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'naval-precache-build-'));
    const outDir = join(dir, 'out');
    const publicDir = join(dir, 'public');
    // Another deploy already lies in the output directory.
    write(join(outDir, 'other', 'index.html'), '<!doctype html><title>other</title>');
    write(join(outDir, 'other', 'sw.js'), '// another deploy');
    write(join(outDir, 'stray.txt'), 'left over');
    write(join(publicDir, 'audio', 'index.json'), '{"clips":[]}');
    write(join(publicDir, 'audio', 'meow.mp3'), 'not really audio');
    write(join(publicDir, 'audio', 'meow#2.mp3'), 'another clip');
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
    expect(paths).toEqual(
      expect.arrayContaining(['audio/index.json', 'audio/meow.mp3', 'audio/meow#2.mp3']),
    );
    expect(paths).not.toContain('sw.js');
  });

  it('leaves out files that were already in the output directory', () => {
    expect(paths.filter((path) => path.startsWith('other/') || path === 'stray.txt')).toEqual([]);
  });
});

describe('precache list with a symlink in the public folder', () => {
  it('lists the symlinked file, as Vite copies it', async (context) => {
    const { dir, remove } = tempDir('symlink');
    try {
      const publicDir = join(dir, 'public');
      write(join(publicDir, 'audio', 'meow.mp3'), 'not really audio');
      try {
        symlinkSync('meow.mp3', join(publicDir, 'audio', 'purr.mp3'));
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
        expect.arrayContaining(['audio/meow.mp3', 'audio/purr.mp3']),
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
