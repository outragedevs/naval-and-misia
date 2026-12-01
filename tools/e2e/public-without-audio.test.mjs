import { execFileSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { E2E_STAGE_PREFIX } from '../../src/build/e2e-public-dir.ts';
import {
  linkInSource,
  REPOSITORY,
  STAGE_PREFIX,
  stagedProblem,
  stagePublicWithoutAudio,
} from './public-without-audio.mjs';

const SCRIPT = join(import.meta.dirname, 'public-without-audio.mjs');

// Test-only cleanup of the temp folders made here; the script itself never
// deletes anything (see the guard test below).
const made = [];
afterEach(() => {
  for (const dir of made.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A new empty temp folder, removed after the test. */
function tempDir(name) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `public-without-audio-${name}-`)));
  made.push(dir);
  return dir;
}

/**
 * A temporary repository with a public folder holding a stand-in export
 * (never the real public/), and a separate folder to stage into.
 */
function repository() {
  const root = tempDir('repo');
  const source = join(root, 'public');
  mkdirSync(join(source, 'audio'), { recursive: true });
  mkdirSync(join(source, 'icons', 'small'), { recursive: true });
  writeFileSync(join(source, 'audio', 'index.json'), '{"cues":{}}');
  writeFileSync(join(source, 'audio', 'n-wake.0123456789ab.mp3'), 'take');
  writeFileSync(join(source, 'icons', 'icon.png'), 'png');
  writeFileSync(join(source, 'icons', 'small', 'icon.png'), 'small');
  writeFileSync(join(source, 'audio-notes.txt'), 'not the export');
  return { root, source, stages: tempDir('stages') };
}

/**
 * Creates a symbolic link, or returns false where the system does not allow
 * it (the test then has nothing to check).
 */
function linkTo(to, at) {
  try {
    symlinkSync(to, at);
    return true;
  } catch {
    return false;
  }
}

/** Every path inside `dir`, relative to it, links included and not followed. */
function tree(dir, prefix = '') {
  const paths = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(prefix, entry.name);
    paths.push(path);
    if (entry.isDirectory()) {
      paths.push(...tree(join(dir, entry.name), path));
    }
  }
  return paths.toSorted((a, b) => a.localeCompare(b));
}

const STAGED = [
  'audio-notes.txt',
  'icons',
  join('icons', 'icon.png'),
  join('icons', 'small'),
  join('icons', 'small', 'icon.png'),
].toSorted((a, b) => a.localeCompare(b));

describe('the public folder staged for the e2e build without sound', () => {
  it('copies everything but the exported sound into a new temp folder', () => {
    const { root, source, stages } = repository();
    const before = tree(root);

    const staged = stagePublicWithoutAudio(root, stages);

    expect(dirname(staged)).toBe(stages);
    expect(basename(staged).startsWith(STAGE_PREFIX)).toBe(true);
    expect(lstatSync(staged).isDirectory()).toBe(true);
    expect(tree(staged)).toEqual(STAGED);
    expect(readFileSync(join(staged, 'icons', 'small', 'icon.png'), 'utf8')).toBe('small');
    expect(stagedProblem(staged)).toBeNull();
    expect(tree(root)).toEqual(before);
    expect(readFileSync(join(source, 'audio', 'n-wake.0123456789ab.mp3'), 'utf8')).toBe('take');
  });

  it('stages into the OS temp folder by default', () => {
    const { root } = repository();
    const staged = stagePublicWithoutAudio(root);
    made.push(staged);
    expect(dirname(realpathSync(staged))).toBe(realpathSync(tmpdir()));
    expect(tree(staged)).toEqual(STAGED);
  });

  it('makes a new folder every run, leaving the repository and the last one alone', () => {
    const { root, stages } = repository();
    const before = tree(root);
    const first = stagePublicWithoutAudio(root, stages);
    const second = stagePublicWithoutAudio(root, stages);
    expect(second).not.toBe(first);
    expect(tree(first)).toEqual(STAGED);
    expect(tree(second)).toEqual(STAGED);
    expect(tree(root)).toEqual(before);
  });

  it('stages an empty folder when there is no public folder', () => {
    const { root, source, stages } = repository();
    renameSync(source, join(root, 'elsewhere'));
    const staged = stagePublicWithoutAudio(root, stages);
    expect(readdirSync(staged)).toEqual([]);
  });

  for (const [name, makeLink] of [
    [
      'public is a link',
      (root, source) => {
        renameSync(source, join(root, 'real-public'));
        return linkTo(join(root, 'real-public'), source);
      },
    ],
    [
      'audio is a link',
      (root, source) => {
        renameSync(join(source, 'audio'), join(root, 'export'));
        return linkTo(join(root, 'export'), join(source, 'audio'));
      },
    ],
    [
      'a link lies deeper in the folder',
      (root, source) => linkTo(join(root, 'anywhere'), join(source, 'icons', 'small', 'more')),
    ],
    [
      'a link is broken',
      (_root, source) => linkTo(join(source, 'nowhere'), join(source, 'icons', 'gone.png')),
    ],
  ]) {
    it(`refuses, before creating anything, when ${String(name)}`, () => {
      const { root, source, stages } = repository();
      mkdirSync(join(root, 'anywhere'));
      if (!makeLink(root, source)) {
        return;
      }
      const before = tree(root);
      expect(linkInSource(source)).not.toBeNull();
      expect(() => stagePublicWithoutAudio(root, stages)).toThrow(/is a symbolic link/);
      expect(readdirSync(stages)).toEqual([]);
      expect(tree(root)).toEqual(before);
    });
  }

  it('finds a staged folder unsafe when it is a link, has audio or holds a link', () => {
    const { root, source } = repository();
    const staged = join(tempDir('check'), 'staged');
    if (!linkTo(source, staged)) {
      return;
    }
    expect(stagedProblem(staged)).toMatch(/not a real directory/);
    const real = join(root, 'staged');
    mkdirSync(join(real, 'audio'), { recursive: true });
    expect(stagedProblem(real)).toMatch(/audio entry/);
    renameSync(join(real, 'audio'), join(real, 'sounds'));
    linkTo(source, join(real, 'sounds', 'more'));
    expect(stagedProblem(real)).toMatch(/holds a link/);
  });

  it('names its copies as the build expects them (src/build/e2e-public-dir.ts)', () => {
    expect(STAGE_PREFIX).toBe(E2E_STAGE_PREFIX);
  });

  it('stages in the repository it lives in, found from its own location', () => {
    expect(REPOSITORY).toBe(join(import.meta.dirname, '..', '..'));
    expect(existsSync(join(REPOSITORY, 'package.json'))).toBe(true);
  });

  it('takes no argument on the command line: exits 1 and changes nothing', () => {
    const { root } = repository();
    const before = tree(root);
    for (const argument of ['.e2e-public-no-audio', 'public', root]) {
      let failed;
      try {
        execFileSync(process.execPath, [SCRIPT, argument], { cwd: root, stdio: 'pipe' });
      } catch (error) {
        failed = error;
      }
      expect(failed?.status).toBe(1);
      expect(String(failed?.stderr)).toMatch(/no arguments/);
      expect(String(failed?.stdout)).toBe('');
    }
    expect(tree(root)).toEqual(before);
  });

  it('never deletes anything: the script calls no rm, rmSync or unlink', () => {
    const code = readFileSync(SCRIPT, 'utf8')
      .replaceAll(/\/\*[\s\S]*?\*\//g, '')
      .replaceAll(/\/\/.*$/gm, '');
    for (const call of [/\brmSync\b/, /\brm\s*\(/, /\bunlink/, /\brmdir/, /\bfs\.rm\b/]) {
      expect(code).not.toMatch(call);
    }
  });
});
