/**
 * Stages a copy of the public folder without the exported sound
 * (`public/audio/`), for the e2e build that runs as a clean checkout or CI
 * does: `E2E_NO_AUDIO=1 npm run test:e2e` (see playwright.config.ts). The
 * build reads it through `E2E_PUBLIC_DIR` (honoured only with `E2E_NO_AUDIO=1`,
 * see src/build/e2e-public-dir.ts), so its output and precache list hold
 * no audio at all.
 *
 * Safe by construction rather than by checks: the script never deletes
 * anything, and never follows a link.
 * - Every run copies into a brand-new directory under the OS temp folder
 *   (`mkdtemp`), whose path it prints on stdout (the only output there).
 *   Old staged copies are left to the OS to clear.
 * - A source that is, or holds, a symbolic link anywhere is refused before
 *   anything is copied, so the copy is a plain copy of real files and
 *   directories, minus the top-level `audio` entry.
 *
 * Usage: node tools/e2e/public-without-audio.mjs (no arguments)
 */
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/** The repository this script belongs to (it lives in tools/e2e/). */
export const REPOSITORY = resolve(import.meta.dirname, '..', '..');

/** Name prefix of every staged copy in the temp folder. */
export const STAGE_PREFIX = 'naval-misia-e2e-public-';

/**
 * The first symbolic link at or inside `source` (lstat only, never
 * following one), or null when there is none.
 * @param {string} source
 * @returns {string | null}
 */
export function linkInSource(source) {
  const top = lstatSync(source, { throwIfNoEntry: false });
  if (!top) {
    return null;
  }
  if (top.isSymbolicLink()) {
    return source;
  }
  const pending = top.isDirectory() ? [source] : [];
  for (let dir = pending.pop(); dir !== undefined; dir = pending.pop()) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        return path;
      }
      if (entry.isDirectory()) {
        pending.push(path);
      }
    }
  }
  return null;
}

/**
 * Copies the real files and directories of `from` into the existing
 * directory `to`; at the top, the `audio` entry is left out.
 * @param {string} from
 * @param {string} to
 * @param {boolean} top
 */
function copyPlain(from, to, top) {
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (top && entry.name === 'audio') {
      continue;
    }
    const source = join(from, entry.name);
    const target = join(to, entry.name);
    if (entry.isDirectory()) {
      mkdirSync(target);
      copyPlain(source, target, false);
    } else if (entry.isFile()) {
      copyFileSync(source, target);
    } else {
      throw new Error(`refusing to stage ${source}: not a plain file or directory`);
    }
  }
}

/**
 * Why the staged `target` is unsafe to build from, or null when it is a
 * real directory without an `audio` entry or any link.
 * @param {string} target
 * @returns {string | null}
 */
export function stagedProblem(target) {
  const top = lstatSync(target, { throwIfNoEntry: false });
  if (!top?.isDirectory()) {
    return `staged ${target} is not a real directory`;
  }
  if (lstatSync(join(target, 'audio'), { throwIfNoEntry: false })) {
    return `staged ${target} still has an audio entry`;
  }
  const link = linkInSource(target);
  return link === null ? null : `staged ${target} holds a link: ${link}`;
}

/**
 * Copies `<root>/public` without its `audio` entry into a new directory in
 * `parent` (the OS temp folder) and returns its path. Throws, before
 * creating anything, when the source is or holds a symbolic link, and when
 * the result is not safe to build from ({@link stagedProblem}). Deletes
 * nothing.
 * @param {string} root the repository
 * @param {string} [parent] where the new directory is made
 * @returns {string}
 */
export function stagePublicWithoutAudio(root, parent = tmpdir()) {
  const source = join(root, 'public');
  const link = linkInSource(source);
  if (link !== null) {
    throw new Error(`refusing to stage ${source}: ${link} is a symbolic link`);
  }
  const found = lstatSync(source, { throwIfNoEntry: false });
  if (found && !found.isDirectory()) {
    throw new Error(`refusing to stage ${source}: it is not a directory`);
  }
  const target = mkdtempSync(join(parent, STAGE_PREFIX));
  if (found) {
    copyPlain(source, target, true);
  }
  const problem = stagedProblem(target);
  if (problem) {
    throw new Error(problem);
  }
  return target;
}

const [, script, ...extra] = process.argv;
if (script && resolve(script) === resolve(import.meta.filename)) {
  try {
    if (extra.length > 0) {
      throw new Error(
        'usage: node tools/e2e/public-without-audio.mjs (no arguments: it stages public/ into a new temp directory and prints its path)',
      );
    }
    process.stdout.write(`${stagePublicWithoutAudio(REPOSITORY)}\n`);
  } catch (error) {
    console.error(String(error instanceof Error ? error.message : error));
    process.exitCode = 1;
  }
}
