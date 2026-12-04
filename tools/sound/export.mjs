#!/usr/bin/env node
// Converts the accepted masters named in the cue list into the files the game
// loads, plus an index the game reads at boot (see "How the game loads sound"
// in docs/sound/sound-guide.md).
//
// Usage:
//   node tools/sound/export.mjs [--cues sound/cues-preview-1.json] [--settings sound/settings.json] \
//     [--masters sound/audio/preview-1] [--out public/audio] [--dry-run] [--prune]
//
// Only accepted masters are exported. The project owner accepts a cue by ear;
// an accepted master is committed to the private audio repository. A master
// is therefore exported only when (a) its manifest entry is current, i.e. not
// stale, unknown or exhausted by the generator's own rules (`fileStatus` in
// generate.mjs), and (b) the file is byte for byte the version committed at
// HEAD of that repository. A new or replaced take that nobody has committed
// yet stays out of the game; every skipped file is named. An entry still
// flagged `open` (an automatic check failed) is exported when committed, with
// a note, because committing it is the owner's acceptance.
//
// Every accepted cue file (a cue, or one variant of it) becomes one MP3:
// mono, 48 kHz, LAME VBR quality 5. A looping cue is wrapped
// circularly before encoding: the last LOOP_PAD_SEC of the loop go in front of
// it and the first LOOP_PAD_SEC after it. The index records where the loop
// itself starts and ends in the file, so the game can loop exactly that span
// of the decoded audio. Because the audio on both sides of each loop point is
// the loop's own continuation, the seam stays continuous even if a decoder
// shifts the audio by its encoder delay (any shift shorter than the pad).
// A decode error stops ffmpeg (`-xerror`), and every encoded file must last
// as long as the index says (a little longer for encoder padding) before the
// index is replaced, so a master with damaged frames fails the run.
//
// The output folder (default `public/audio/`) is ignored by git; Vite serves
// it and copies it into `dist/`. The run is deterministic and idempotent: a
// file is encoded again only when its index entry would change (master
// SHA-256, loop flag, loop span), the encoding recipe changed or the file on
// disk no longer hashes to the SHA-256 the index records for it
// (`fileSha256`, written for every encoded file); files the
// previous index recorded that are no longer exported, and any other
// file named exactly as the export names its files (`<cue id>[-<n>].<12 hex>.mp3`)
// the new index does not list, are
// removed (nothing else in the folder is touched), and the index is
// rewritten only when its content changes. A run that would leave no cue
// never writes an index (`emptyExport`). --dry-run writes nothing.
//
// A run never leaves the output worse than it found it. It fails closed:
// every input (cue list, settings, manifest, the previous index, the masters'
// own git checkout, every master) is checked before any output file changes,
// and one it cannot read, parse or inspect stops the run with an error; only
// a file that does not exist (ENOENT) counts as missing. An --out inside the
// private audio checkout (also through a symlink) stops the run before the
// lock is taken, since that checkout is only read. Shrink guard: a run
// whose new index would drop a cue or variant the previous index lists stops
// before changing anything and names them, unless --prune is given. Only one
// run at a time works on an output folder: a real run holds the lock
// `<out>/.export-lock/` (with its process id) from reading the previous index
// to the end and releases it when it ends, normally or with an error. A run
// that finds the lock stops; a lock left by a crashed or killed run (Ctrl-C,
// SIGTERM: its ffmpeg children may still be writing) is never taken over and
// must be deleted by hand once no export runs.
//
// Exported file names carry a short hash of what shaped them
// (`<name>.<hash>.mp3`), so a new file never overwrites one the current
// index uses; the new index replaces the old one atomically as the last step,
// and only then are the files it no longer lists removed. A run that fails
// removes the files it created and leaves the previous set as it was. Every
// file is written in a fresh working folder `<out>/.export-work-XXXXXX/`
// (made under the lock, removed at the end, also on failure) and renamed
// into place, so nothing planted in the output folder redirects a write; a
// working folder left by a killed run is removed by the next run that holds
// the lock, but only if it carries the export's marker. The game build
// refuses to run while the lock or a working folder is in `public/audio/`
// (`src/sound/export-guard.ts`).
//
// When the masters folder is absent (any clone without the private audio
// checkout, CI), the run writes nothing and exits 0 after one line.
//
// Plain Node ESM with no npm dependencies. Needs ffmpeg, ffprobe and git on
// PATH; git is only read from (`git ls-tree`), never written to.

/* oxlint-disable no-await-in-loop -- files are checked one after another; encoding runs in a small pool */

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { availableParallelism, tmpdir } from 'node:os';
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  realpath,
  rename,
  rm,
  rmdir,
  stat,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { checkVoices, expandCues as expandGenerationCues, fileStatus } from './generate.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const MANIFEST_FILE = 'manifest.json';

const DEFAULTS = {
  cues: 'sound/cues-preview-1.json',
  // The generator's settings: part of what decides whether a master is stale.
  settings: 'sound/settings.json',
  masters: 'sound/audio/preview-1',
  out: 'public/audio',
};

export const INDEX_FILE = 'index.json';
export const INDEX_VERSION = 1;
export const SAMPLE_RATE = 48000;

/** Seconds of the loop repeated on each side of a looping cue. */
export const LOOP_PAD_SEC = 0.5;

/** LAME variable bit rate quality (0 best … 9 smallest). */
const MP3_VBR_QUALITY = 5;

/**
 * Names everything that shapes an exported file. Changing any encoding
 * parameter must change this string, so existing files are encoded again.
 */
export const RECIPE = `mp3 vbr${MP3_VBR_QUALITY} mono-average ${SAMPLE_RATE} loop-pad-${LOOP_PAD_SEC}`;

class UsageError extends Error {}

/** @param {unknown} value */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** @param {string} line */
function say(line) {
  process.stdout.write(`${line}\n`);
}

/** @param {string} line */
function warn(line) {
  process.stderr.write(`${line}\n`);
}

/**
 * The cue-id syntax: lowercase letters and digits in segments joined by
 * single hyphens, exactly what the generator accepts (`expandCues` in
 * generate.mjs; a test pins the two to the same examples). Every exported
 * file name is built from such an id (`exportedName`), so the cleanup's
 * pattern of the export's own names (`VERSIONED_NAME`) is derived from it.
 */
const CUE_ID = '[a-z0-9]+(?:-[a-z0-9]+)*';
export const CUE_ID_PATTERN = new RegExp(`^${CUE_ID}$`);

/**
 * One exported file: a cue, or one variant of a cue.
 * @typedef {{ name: string, cueId: string, kind: string, loop: boolean }} CueFile
 */

/**
 * Expands the cue list into one file per cue and variant, in cue-list order.
 * A cue with `variants: n` (n > 1) becomes `<id>-1` … `<id>-n`; otherwise `<id>`,
 * the same naming the masters use.
 * @param {unknown} cueList
 * @returns {CueFile[]}
 */
export function expandCues(cueList) {
  const cues = typeof cueList === 'object' && cueList !== null ? cueList.cues : undefined;
  if (!Array.isArray(cues)) throw new UsageError('cue list has no "cues" array');
  /** @type {CueFile[]} */
  const files = [];
  const seen = new Set();
  for (const cue of cues) {
    const id = cue?.id;
    if (typeof id !== 'string' || !CUE_ID_PATTERN.test(id)) {
      throw new UsageError(`cue with a missing or invalid id: ${JSON.stringify(id)}`);
    }
    if (seen.has(id)) throw new UsageError(`duplicate cue id ${id}`);
    seen.add(id);
    if (typeof cue.kind !== 'string') throw new UsageError(`cue ${id} has no kind`);
    const variants = cue.variants ?? 1;
    if (!Number.isInteger(variants) || variants < 1) {
      throw new UsageError(`cue ${id} has an invalid variant count`);
    }
    const loop = cue.loop === true;
    if (variants === 1) {
      files.push({ name: id, cueId: id, kind: cue.kind, loop });
    } else {
      for (let n = 1; n <= variants; n++) {
        files.push({ name: `${id}-${n}`, cueId: id, kind: cue.kind, loop });
      }
    }
  }
  return files;
}

/** Number of loop samples repeated on each side of a loop of `samples` samples. */
export function loopPadSamples(samples) {
  return Math.min(Math.round(LOOP_PAD_SEC * SAMPLE_RATE), Math.floor(samples / 4));
}

/**
 * ffmpeg arguments that encode one master. `samples` and `channels` describe
 * the master; a stereo master is averaged to mono, which never makes a sample
 * louder than the louder of its two channels.
 * @param {{ input: string, output: string, loop: boolean, samples: number, channels: number }} o
 * @returns {string[]}
 */
export function encodeArgs({ input, output, loop, samples, channels }) {
  if (channels !== 1 && channels !== 2) {
    throw new Error(`${path.basename(input)}: ${channels} channels are not supported`);
  }
  const mono = channels === 2 ? 'pan=mono|c0=0.5*c0+0.5*c1' : 'anull';
  let graph;
  if (loop) {
    const pad = loopPadSamples(samples);
    graph = [
      '[0:a]asplit=3[head][body][tail]',
      `[head]atrim=start_sample=${samples - pad},asetpts=N/SR/TB[pre]`,
      `[tail]atrim=end_sample=${pad},asetpts=N/SR/TB[post]`,
      `[pre][body][post]concat=n=3:v=0:a=1,${mono}[out]`,
    ].join(';');
  } else {
    graph = `[0:a]${mono}[out]`;
  }
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostdin',
    // A decode error (a damaged master) stops ffmpeg with an error instead of
    // a shorter file and exit code 0.
    '-xerror',
    '-y',
    '-i',
    input,
    '-filter_complex',
    graph,
    '-map',
    '[out]',
    '-map_metadata',
    '-1',
    '-ar',
    String(SAMPLE_RATE),
    '-c:a',
    'libmp3lame',
    '-q:a',
    String(MP3_VBR_QUALITY),
    '-id3v2_version',
    '0',
    '-write_id3v1',
    '0',
    '-fflags',
    '+bitexact',
    '-flags:a',
    '+bitexact',
    '-f',
    'mp3',
    output,
  ];
}

/** Seconds an encoded file may be longer than expected (MP3 encoder padding). */
export const DURATION_EXCESS_SEC = 0.1;
/** Seconds an encoded file may be shorter than expected (rounding only). */
export const DURATION_SHORTFALL_SEC = 0.005;

/**
 * Seconds the encoded file of a master of `samples` samples must last: the
 * master itself, plus the pad on both sides for a loop.
 * @param {{ samples: number, loop: boolean }} o
 */
export function expectedDuration({ samples, loop }) {
  return (loop ? samples + 2 * loopPadSamples(samples) : samples) / SAMPLE_RATE;
}

/**
 * Why an encoded file's measured duration does not fit the expected one, or
 * null when it fits. It may be a little longer (encoder padding), never
 * noticeably shorter: a short file means the master did not decode in full.
 * @param {{ expected: number, actual: number }} o seconds
 * @returns {string | null}
 */
export function durationProblem({ expected, actual }) {
  if (!Number.isFinite(actual)) return 'encoded duration unknown';
  if (actual < expected - DURATION_SHORTFALL_SEC || actual > expected + DURATION_EXCESS_SEC) {
    return `encoded file lasts ${actual.toFixed(3)} s, expected ${expected.toFixed(3)} s`;
  }
  return null;
}

/**
 * The exported file name of one variant: `<name>.<version>.mp3`, where the
 * version is a short hash of everything that shapes the file (recipe, loop
 * flag, master SHA-256). A changed master therefore gets a new name and never
 * overwrites the file the current index points at.
 * @param {CueFile} file
 * @param {string} sha256 of the master
 */
export function exportedName(file, sha256) {
  const version = createHash('sha256')
    .update(`${RECIPE}\n${file.loop ? 'loop' : 'once'}\n${sha256}`)
    .digest('hex')
    .slice(0, 12);
  return `${file.name}.${version}.mp3`;
}

/**
 * The index entry of one variant. A loop records the span of the file that is
 * the loop itself, in seconds.
 * @param {CueFile} file
 * @param {{ samples: number, sha256: string }} master
 */
export function variantEntry(file, master) {
  /**
   * `fileSha256`, the SHA-256 of the encoded file itself, is added once the
   * file is encoded or checked (it is not known from the master).
   * @type {{ file: string, source: string, loopStart?: number, loopEnd?: number, fileSha256?: string | null }}
   */
  const entry = { file: exportedName(file, master.sha256), source: master.sha256 };
  if (file.loop) {
    const pad = loopPadSamples(master.samples);
    entry.loopStart = pad / SAMPLE_RATE;
    entry.loopEnd = (pad + master.samples) / SAMPLE_RATE;
  }
  return entry;
}

/**
 * Builds the index from the exported variants, in cue-list order. Cues without
 * any exported variant are left out.
 * @param {CueFile[]} files
 * @param {Map<string, ReturnType<typeof variantEntry>>} variants by file name
 */
export function buildIndex(files, variants) {
  // No prototype: a cue id such as `constructor` is an own key like any other.
  /** @type {Record<string, { kind: string, loop: boolean, variants: ReturnType<typeof variantEntry>[] }>} */
  const cues = Object.create(null);
  for (const file of files) {
    const variant = variants.get(file.name);
    if (!variant) continue;
    const cue = (cues[file.cueId] ??= { kind: file.kind, loop: file.loop, variants: [] });
    cue.variants.push(variant);
  }
  return { version: INDEX_VERSION, format: 'mp3', recipe: RECIPE, cues };
}

/**
 * The cues of a previous index, or an empty list when it is not one.
 * @param {unknown} previousIndex
 * @returns {{ loop: unknown, variants: Record<string, unknown>[] }[]}
 */
function previousCues(previousIndex) {
  if (
    typeof previousIndex !== 'object' ||
    previousIndex === null ||
    typeof previousIndex.cues !== 'object' ||
    previousIndex.cues === null
  ) {
    return [];
  }
  return Object.values(previousIndex.cues).map((cue) => ({
    loop: cue?.loop,
    variants: Array.isArray(cue?.variants)
      ? cue.variants.filter((v) => typeof v === 'object' && v !== null)
      : [],
  }));
}

/**
 * Whether an exported file can be kept: it exists, the previous index was
 * written under the same recipe, and it records exactly the entry this run
 * would write (same master hash, same loop span) under a cue with the same
 * loop flag. Everything per cue that shapes the encoding (the loop flag and,
 * through the master, its length and channels) is covered by that entry.
 * @param {{ outputExists: boolean, previousIndex: unknown, file: CueFile, entry: ReturnType<typeof variantEntry> }} o
 */
export function isUpToDate({ outputExists, previousIndex, file, entry }) {
  if (!outputExists) return false;
  if (typeof previousIndex !== 'object' || previousIndex?.recipe !== RECIPE) return false;
  for (const cue of previousCues(previousIndex)) {
    for (const v of cue.variants) {
      if (v.file !== entry.file) continue;
      return (
        cue.loop === file.loop &&
        v.source === entry.source &&
        v.loopStart === entry.loopStart &&
        v.loopEnd === entry.loopEnd
      );
    }
  }
  return false;
}

/**
 * Exported file names: plain names, never a path (the game's own rule too).
 * The version part is optional so that files of older, unversioned indexes
 * are still recognised and removed.
 */
const EXPORTED_NAME = /^[a-z0-9][a-z0-9-]*(?:\.[0-9a-f]{12})?\.mp3$/;

/**
 * Work file name older versions of the export wrote the new index to, in the
 * output folder itself; a leftover one is still removed.
 */
const INDEX_TMP = `.tmp-${INDEX_FILE}`;

/**
 * Prefix of a run's working folder inside the output folder. Every file a
 * run writes (the encoded MP3s and the new index) is first written there and
 * then renamed into place: the folder is new (`mkdtemp`, private to this
 * user), so nothing planted under a predictable name in the output folder,
 * such as a symlink, can redirect a write, and being on the same file system
 * keeps each rename atomic.
 */
export const WORK_PREFIX = '.export-work-';

/** The marker file the export writes into each working folder it makes. */
export const WORK_MARKER = 'owner.json';

/** What a working folder's marker holds besides the process id. */
const WORK_MARKER_TOOL = 'sound-export';

/**
 * Creates this run's working folder in `outDir` and writes the marker
 * (`WORK_MARKER`: the tool and the process id) into it right away, so a
 * later cleanup can tell the folder is the export's own. If the marker
 * cannot be written, the folder is removed again and the error thrown. Call
 * only while holding the lock; remove the folder with
 * `rm(…, { recursive: true })` when the run ends.
 * @param {string} outDir
 * @param {(file: string, text: string) => Promise<void>} [writeMarker]
 */
export async function makeWorkDir(outDir, writeMarker = writeOwnerFile) {
  const dir = await mkdtemp(path.join(outDir, WORK_PREFIX));
  try {
    await writeMarker(
      path.join(dir, WORK_MARKER),
      `${JSON.stringify({ tool: WORK_MARKER_TOOL, pid: process.pid })}\n`,
    );
  } catch (e) {
    await rm(dir, { recursive: true, force: true });
    throw e;
  }
  return dir;
}

/**
 * Whether `dir` is provably a working folder the export made: a real folder
 * (not a symlink, not a file) holding a regular-file marker that names the
 * export and an integer process id.
 * @param {string} dir
 */
async function isOwnWorkDir(dir) {
  try {
    if (!(await lstat(dir)).isDirectory()) return false;
    const marker = path.join(dir, WORK_MARKER);
    if (!(await lstat(marker)).isFile()) return false;
    const owner = JSON.parse(await readFile(marker, 'utf8'));
    return isRecord(owner) && owner.tool === WORK_MARKER_TOOL && Number.isInteger(owner.pid);
  } catch {
    return false;
  }
}

/**
 * Removes the working folders that runs killed by a signal left in `outDir`.
 * Call only while holding the lock: a run that is still going holds the lock
 * itself, so any working folder found then is a leftover. Only what the
 * export provably made is removed (`isOwnWorkDir`); anything else under that
 * name (a file, a symlink, a folder without a valid marker) is left alone
 * and returned as `ignored`. Working folders are never output: the index
 * never lists them and the cleanup of exported files never matches them.
 * @param {string} outDir
 * @returns {Promise<{ removed: string[], ignored: string[] }>}
 */
export async function removeLeftoverWorkDirs(outDir) {
  const names = (await readdir(outDir)).filter((name) => name.startsWith(WORK_PREFIX)).sort();
  /** @type {string[]} */
  const removed = [];
  /** @type {string[]} */
  const ignored = [];
  for (const name of names) {
    const dir = path.join(outDir, name);
    if (await isOwnWorkDir(dir)) {
      await rm(dir, { recursive: true, force: true });
      removed.push(name);
    } else {
      ignored.push(name);
    }
  }
  return { removed, ignored };
}

/**
 * Removes the export's own leftover working folders from `outDir` and says
 * what it removed and what it left alone (`removeLeftoverWorkDirs`). Call
 * only while holding the lock.
 * @param {string} outDir
 */
async function cleanLeftovers(outDir) {
  const leftovers = await removeLeftoverWorkDirs(outDir);
  for (const name of leftovers.removed) say(`  removed ${name}, left by an earlier run`);
  if (leftovers.ignored.length > 0) {
    warn(
      `  left alone, not made by the export (no valid ${WORK_MARKER}): ${leftovers.ignored.join(', ')}`,
    );
  }
}

/**
 * Leaves `outDir` with no cue (`emptyExport` said `clear`): removes the
 * export's own leftover working folders, which would keep the game build
 * blocked, then the index (`hadIndex`), then the exported files `stale`.
 * Anything else in the folder stays. Call only while holding the lock.
 * @param {{ outDir: string, hadIndex: boolean, stale: string[] }} o
 */
export async function clearOutput({ outDir, hadIndex, stale }) {
  // Every entry to remove must be a regular file, checked before anything is
  // removed, so the index never goes while a removal could still fail by type.
  const names = hadIndex ? [INDEX_FILE, ...stale] : stale;
  const notFiles = [];
  for (const name of names) {
    const info = await lstat(path.join(outDir, name)).catch((e) => {
      if (isMissing(e)) return null;
      throw e;
    });
    if (info !== null && !info.isFile()) notFiles.push(name);
  }
  if (notFiles.length > 0) {
    throw new Error(
      `stopped before changing anything: not regular files, so not the export's: ${notFiles.join(', ')}; move them away and run again`,
    );
  }
  await cleanLeftovers(outDir);
  if (hadIndex) {
    await rm(path.join(outDir, INDEX_FILE), { force: true });
    say(`  removed ${INDEX_FILE}`);
  }
  for (const name of stale) {
    await rm(path.join(outDir, name), { force: true });
    say(`  removed ${name}`);
  }
}

/**
 * Writes `text` to a new file in `workDir` and renames it over `target` in
 * one step. The rename replaces whatever sits at `target` (a symlink too)
 * instead of writing through it.
 * @param {string} workDir
 * @param {string} target
 * @param {string} text
 */
export async function replaceFile(workDir, target, text) {
  const tmp = path.join(workDir, path.basename(target));
  try {
    await writeFile(tmp, text, { flag: 'wx' });
    await rename(tmp, target);
  } finally {
    await rm(tmp, { force: true });
  }
}

/**
 * Files to delete from the output folder: those the previous index recorded
 * that this run no longer exports; every other file named exactly as the
 * export names its files (`VERSIONED_NAME`: `<cue id>[-<n>].<12 hex>.mp3`) that the new index
 * does not list, such as an orphan of a run interrupted before or after it
 * replaced the index, whatever the cue list says; and leftover work files (`.tmp-<name>`, written into
 * the output folder itself by older versions of the export) of a recorded or
 * exported file or of the index. Working folders (`WORK_PREFIX`) are cleaned
 * up separately. Nothing else in the folder is touched, so `--out` may point
 * at a folder that holds other files.
 * Only entries in `regular` (the regular files among `present`; by default
 * all of them) are ever removed: a folder or link under such a name is not
 * the export's and stays.
 * @param {{ present: string[], previousIndex: unknown, keep: Set<string>, regular?: Set<string> }} o
 * @returns {string[]}
 */
export function filesToRemove({ present, previousIndex, keep, regular = new Set(present) }) {
  const recorded = new Set();
  for (const cue of previousCues(previousIndex)) {
    for (const v of cue.variants) {
      if (typeof v.file === 'string' && EXPORTED_NAME.test(v.file)) recorded.add(v.file);
    }
  }
  const ours = new Set([...recorded, ...keep]);
  return present.filter((name) => {
    // Only regular files: anything else under such a name is not the export's.
    if (!regular.has(name)) return false;
    if (name === INDEX_TMP) return true;
    if (name.startsWith('.tmp-')) return ours.has(name.slice('.tmp-'.length));
    if (keep.has(name)) return false;
    // Recorded by the previous index, or versioned like the export names its
    // files: an orphan of an interrupted run once no index lists it.
    return recorded.has(name) || VERSIONED_NAME.test(name);
  });
}

/**
 * Exactly the names `exportedName` can produce: a file name, the 12-digit
 * version and `.mp3`. A file name is a cue id or `<cue id>-<n>`, and the
 * latter is itself in the cue-id syntax, so no separate suffix is needed and
 * none can admit a name the pipeline could not produce.
 */
export const VERSIONED_NAME = new RegExp(`^${CUE_ID}\\.[0-9a-f]{12}\\.mp3$`);

/**
 * Git's object id of a file's content: SHA-1 of `blob <length>\0<content>`,
 * or SHA-256 in a repository that uses it (a 64-digit id).
 * @param {Buffer} data
 * @param {'sha1' | 'sha256'} [algorithm]
 */
export function gitBlobId(data, algorithm = 'sha1') {
  return createHash(algorithm).update(`blob ${data.length}\0`).update(data).digest('hex');
}

/**
 * Parses `git ls-tree -z HEAD` output into a map from file name to object id.
 * Only blobs are kept.
 * @param {string} text
 * @returns {Map<string, string>}
 */
export function parseLsTree(text) {
  /** @type {Map<string, string>} */
  const blobs = new Map();
  for (const record of text.split('\0')) {
    const tab = record.indexOf('\t');
    if (tab < 0) continue;
    const [, type, id] = record.slice(0, tab).split(' ');
    if (type === 'blob' && id) blobs.set(record.slice(tab + 1), id);
  }
  return blobs;
}

/**
 * Whether a master may enter the game, and why not. `status` is the
 * generator's verdict on the master against its manifest entry and the
 * current cue list and settings; `committed` says whether the master is the
 * version committed in the private audio repository, which is where the
 * owner's acceptance is recorded; `open` is the entry's flag for a failed
 * automatic check.
 * @param {{ status: string, changed?: string[], reason?: string | null, committed: boolean, open: boolean }} o
 * @returns {{ accepted: true, note: string | null } | { accepted: false, why: string }}
 */
export function approval({ status, changed = [], reason = null, committed, open }) {
  if (status === 'stale') {
    return { accepted: false, why: `stale (changed: ${changed.join(', ')})` };
  }
  if (status !== 'current') {
    return { accepted: false, why: `${status}${reason ? ` (${reason})` : ''}` };
  }
  if (!committed) {
    return {
      accepted: false,
      why: 'not committed to the private audio repository, so not accepted yet',
    };
  }
  return {
    accepted: true,
    note: open ? 'open in the manifest, exported because it is committed (accepted)' : null,
  };
}

/**
 * Reads the masters' manifest (`null` when the file is missing or unreadable)
 * into a map from file id to entry. Anything that is not a manifest stops the
 * run: treating it as empty would mark every master unaccepted and wipe the
 * exported set.
 * @param {string | null} text
 * @returns {Map<string, Record<string, any>>}
 */
export function parseManifest(text) {
  if (text === null) throw new Error(`${MANIFEST_FILE} is missing or unreadable`);
  let manifest;
  try {
    manifest = JSON.parse(text);
  } catch (e) {
    throw new Error(
      `${MANIFEST_FILE} is not valid JSON (${e instanceof Error ? e.message : String(e)})`,
      { cause: e },
    );
  }
  if (!isRecord(manifest) || !Array.isArray(manifest.entries)) {
    throw new Error(`${MANIFEST_FILE} has no "entries" array`);
  }
  /** @type {Map<string, Record<string, any>>} */
  const entries = new Map();
  manifest.entries.forEach((entry, i) => {
    if (!isRecord(entry) || typeof entry.id !== 'string' || entry.id === '') {
      throw new Error(`${MANIFEST_FILE}: entry ${i} has no id`);
    }
    if (entries.has(entry.id)) throw new Error(`${MANIFEST_FILE}: duplicate entry ${entry.id}`);
    entries.set(entry.id, entry);
  });
  return entries;
}

/**
 * Why the git repository found for the masters folder cannot say which
 * masters are accepted, or null when it can. `top` is that repository's top
 * level, `gameTop` the game repository's (null when the game is not a git
 * checkout); both are real paths. A masters folder that is not its own
 * checkout resolves to an enclosing repository, usually the game itself,
 * where no master is committed.
 * @param {{ top: string, gameTop: string | null }} o
 */
export function checkoutProblem({ top, gameTop }) {
  if (gameTop === null) return null;
  if (top === gameTop) return 'it is not its own git checkout but part of the game repository';
  if (gameTop.startsWith(`${top}${path.sep}`)) {
    return `it is not its own git checkout but part of ${top}, which holds the game repository`;
  }
  return null;
}

/**
 * The `code` of a Node.js system error, if any.
 * @param {unknown} e
 */
function errorCode(e) {
  return typeof e === 'object' && e !== null && 'code' in e ? e.code : undefined;
}

/** @param {unknown} value */
function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

/**
 * @param {string} why
 * @param {unknown} [cause]
 */
function settingsError(why, cause) {
  return new Error(`settings: ${why}`, { cause });
}

/**
 * Checks every settings field the export and the generator's `fileStatus`
 * read, so a broken settings file stops the run instead of marking every
 * master stale (which would empty the export). `generationFiles` are the
 * generator's files of the cue list; their character voices are checked too.
 * @param {unknown} settings
 * @param {ReturnType<typeof expandGenerationCues>} generationFiles
 */
export function checkSettings(settings, generationFiles) {
  const fail = settingsError;
  if (!isRecord(settings)) throw fail('not an object');
  if (!isRecord(settings.master) || settings.master.sampleRate !== SAMPLE_RATE) {
    throw fail(`master.sampleRate must be ${SAMPLE_RATE}`);
  }
  if (!isRecord(settings.narrator)) throw fail('no narrator');
  for (const field of ['voiceId', 'model', 'languageCode']) {
    if (!isNonEmptyString(settings.narrator[field])) throw fail(`narrator has no ${field}`);
  }
  if (!isRecord(settings.effects) || !isNonEmptyString(settings.effects.model)) {
    throw fail('effects has no model');
  }
  try {
    checkVoices(generationFiles, settings);
  } catch (e) {
    throw fail(messageOf(e), e);
  }
}

/**
 * Reads the previous index: null when there is none (`text` null), otherwise
 * it must be an index (a `cues` object whose cues each list their variants
 * with a `file`). Anything else stops the run, since the export could no
 * longer tell what the folder holds.
 * @param {string | null} text
 * @param {string} where for messages
 */
export function parsePreviousIndex(text, where) {
  if (text === null) return null;
  const fail = (/** @type {string} */ why, /** @type {unknown} */ cause) =>
    new Error(`${where} ${why}; fix or remove it`, { cause });
  let index;
  try {
    index = JSON.parse(text);
  } catch (e) {
    throw fail(`is not valid JSON (${messageOf(e)})`, e);
  }
  if (!isRecord(index) || !isRecord(index.cues)) throw fail('has no "cues" object', undefined);
  for (const [id, cue] of Object.entries(index.cues)) {
    if (
      !isRecord(cue) ||
      !Array.isArray(cue.variants) ||
      !cue.variants.every((v) => isRecord(v) && typeof v.file === 'string')
    ) {
      throw fail(`lists cue ${id} without a "variants" list of files`, undefined);
    }
  }
  return index;
}

/**
 * The variant an exported file belongs to: its name without the version
 * hash (`cat-meow-2.0123456789ab.mp3` → `cat-meow-2`), so a replaced take
 * counts as the same variant.
 * @param {string} file
 */
export function variantName(file) {
  return /^(.+?)(?:\.[0-9a-f]{12})?\.mp3$/.exec(file)?.[1] ?? file;
}

/**
 * The variant name used to compare indexes: a cue with a single take names
 * it after the cue (`cat-yawn`), a cue with several numbers them
 * (`cat-yawn-1`, `cat-yawn-2`), so the single take counts as variant 1.
 * @param {string} cueId
 * @param {string} name a variant name (see `variantName`)
 */
function comparableVariant(cueId, name) {
  return name === cueId ? `${cueId}-1` : name;
}

/**
 * What a new index would drop from the previous one: every cue the previous
 * index lists that the new one does not (`variant: null`), and every variant
 * of a kept cue that the new one does not list. Growing or replacing a file
 * is no loss; a single take counts as variant 1, so a cue that grows from one
 * take to two loses nothing, while two takes shrinking to one lose variant 2.
 * The shrink guard stops a run that would drop anything, unless `--prune` is
 * given.
 * @param {unknown} previousIndex a parsed previous index, or null
 * @param {{ cues: Record<string, { variants: { file: string }[] }> }} index
 * @returns {{ cue: string, variant: string | null }[]}
 */
export function indexLosses(previousIndex, index) {
  if (!isRecord(previousIndex) || !isRecord(previousIndex.cues)) return [];
  /** @type {{ cue: string, variant: string | null }[]} */
  const losses = [];
  for (const [id, cue] of Object.entries(previousIndex.cues)) {
    const now = Object.hasOwn(index.cues, id) ? index.cues[id] : undefined;
    if (!now) {
      losses.push({ cue: id, variant: null });
      continue;
    }
    const kept = new Set(now.variants.map((v) => comparableVariant(id, variantName(v.file))));
    const previous = Array.isArray(cue?.variants) ? cue.variants : [];
    for (const v of previous) {
      const name = variantName(String(v?.file));
      if (!kept.has(comparableVariant(id, name))) losses.push({ cue: id, variant: name });
    }
  }
  return losses;
}

/**
 * The cues the game plays, a copy of `USED_CUES` in `src/sound/events.ts`
 * (the build guard imports that constant; this plain Node script cannot
 * import the game's TypeScript, which pulls in the game's art data). A test
 * pins the two to the same list.
 */
export const GAME_CUES = Object.freeze([
  'amb-day',
  'cat-naval-trill',
  'cat-naval-meow',
  'cat-misia-trill',
  'cat-misia-meow',
  'cat-steps',
  'cat-headbump',
  'cat-purr',
  'cat-purr-two',
  'cat-yawn',
  'cat-jump',
  'obj-yarn',
  'obj-cup-fall',
  'obj-box-tail',
  'obj-door',
  'hum-steps',
  'hum-helenka-enter',
  'hum-helenka-puzzled',
  'hum-helenka-tender',
  'hum-helenka-delighted',
  'obj-basket-push',
  'obj-glasses-wiggle',
  'obj-glasses-pick',
  'obj-glasses-on',
  'cat-crawl',
  'n-wake',
  'n-pick-naval',
  'n-pick-misia',
  'n-hint-glasses',
  'amb-morning',
  'hum-stroke',
  'obj-curtains',
  'obj-window',
  'obj-gust',
  'cat-startled',
  'obj-box-in',
  'obj-box-tremble',
  'cat-purr-deep',
  'n-hint-scared-naval',
  'n-hint-scared-misia',
  'obj-sun-catch',
  'obj-bowl-down',
  'obj-bowl-nudge',
  'cat-lick',
  'cat-eat',
  'cat-eat-two',
  'hum-pocket',
  'obj-treat-drop',
  'n-share',
  'amb-evening',
  'obj-box-windowsill',
  'hum-helenka-goodnight',
  'n-goodnight',
  'n-yarn-invite',
  'n-chestnut-invite',
  'n-chestnut-turn',
]);

/**
 * Why an index holding the cues `cueIds` would be rejected by the game build,
 * or null: the same rule as the build guard, at least one cue the game plays
 * (`GAME_CUES`). An index without any cue is `emptyExport`'s case.
 * @param {string[]} cueIds
 * @returns {string | null}
 */
export function gameCueProblem(cueIds) {
  if (cueIds.length === 0 || GAME_CUES.some((cue) => cueIds.includes(cue))) return null;
  return `the index would hold none of the cues the game plays (${GAME_CUES.join(', ')}), so the game build would reject it`;
}

/**
 * What to do when the new index would hold `cues` cues: with at least one,
 * export as usual (`export`). With none, never write an index, since an index
 * without cues turns the game's sound on with nothing to play: with
 * `--prune` and something left to clear (a previous index, or files named as
 * the export names them, as an interrupted clearing run leaves them), remove
 * the index and every such file, so the game builds silent (`clear`);
 * otherwise stop before changing anything (`fail`).
 * @param {{ cues: number, prune: boolean, hasPreviousIndex: boolean, hasExportFiles: boolean }} o
 * @returns {'export' | 'fail' | 'clear'}
 */
export function emptyExport({ cues, prune, hasPreviousIndex, hasExportFiles }) {
  if (cues > 0) return 'export';
  return prune && (hasPreviousIndex || hasExportFiles) ? 'clear' : 'fail';
}

/** Name of the export's lock folder inside the output folder. */
export const LOCK_NAME = '.export-lock';

/**
 * Whether a process is alive. `kill(pid, 0)` only checks: ESRCH means gone,
 * EPERM means it exists under another user.
 * @param {number} pid
 */
function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return errorCode(e) === 'EPERM';
  }
}

/**
 * Takes the lock of an output folder (which must exist): creates
 * `<out>/.export-lock/` (atomic; fails if it exists) and writes the process
 * id into it. An existing lock always stops the run, even one whose process
 * is gone: a leftover lock from a crashed run is deleted by hand, never taken
 * over automatically (two runs could otherwise both decide it is stale and
 * both take it). If the owner file cannot be written, the folder this call
 * has just created is removed again before the error is thrown, so a failed
 * start leaves no lock behind. Returns the lock folder; remove it with
 * `releaseLock`.
 * @param {string} outDir
 * @param {(pid: number) => boolean} [alive]
 * @param {(file: string, text: string) => Promise<void>} [writeOwner]
 */
export async function acquireLock(outDir, alive = processAlive, writeOwner = writeOwnerFile) {
  const lockDir = path.join(outDir, LOCK_NAME);
  const ownerFile = path.join(lockDir, 'owner.json');
  try {
    await mkdir(lockDir);
  } catch (e) {
    if (errorCode(e) !== 'EEXIST') throw e;
    /** @type {unknown} */
    let owner = null;
    try {
      owner = JSON.parse(await readFile(ownerFile, 'utf8'));
    } catch {
      // Not written yet (a run that is just starting) or damaged.
    }
    const pid = isRecord(owner) ? owner.pid : undefined;
    const holder =
      typeof pid === 'number' && Number.isInteger(pid)
        ? `process ${pid}, ${alive(pid) ? 'still running' : 'no longer running'}`
        : 'no process id recorded';
    throw new Error(
      `the output folder is locked: ${lockDir} (${holder}); a lock left by a stopped or crashed run must be deleted by hand once no export is running`,
      { cause: e },
    );
  }
  try {
    await writeOwner(ownerFile, `${JSON.stringify({ pid: process.pid })}\n`);
  } catch (e) {
    await rm(lockDir, { recursive: true, force: true });
    throw e;
  }
  return lockDir;
}

/**
 * @param {string} file
 * @param {string} text
 */
async function writeOwnerFile(file, text) {
  await writeFile(file, text, { flag: 'wx' });
}

/** @param {string} lockDir */
export async function releaseLock(lockDir) {
  await rm(lockDir, { recursive: true, force: true });
}

/** The index as written to disk: two-space JSON with a trailing newline. */
export function renderIndex(index) {
  return `${JSON.stringify(index, null, 2)}\n`;
}

/**
 * @param {string} cmd
 * @param {string[]} args
 * @param {{ cwd?: string, env?: NodeJS.ProcessEnv }} [options]
 * @returns {Promise<string>} stdout
 */
function run(cmd, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    /** @type {Buffer[]} */
    const out = [];
    /** @type {Buffer[]} */
    const err = [];
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    child.on('error', (e) => reject(new Error(`cannot run ${cmd}: ${e.message}`)));
    child.on('close', (code) => {
      if (code === 0) {
        resolve(Buffer.concat(out).toString('utf8'));
        return;
      }
      const stderr = Buffer.concat(err).toString('utf8').trim().split('\n').slice(-5).join(' | ');
      reject(new Error(`${cmd} exited with ${code}: ${stderr}`));
    });
  });
}

/**
 * Writes `data` (a master already read, hashed and accepted) to a private
 * file `name` in `dir`, a folder of this run's own, and returns its path. The
 * export probes and encodes that copy, so what it encodes is exactly what it
 * checked, whatever happens to the master on disk meanwhile.
 * @param {string} dir
 * @param {string} name
 * @param {Uint8Array} data
 * @returns {Promise<string>}
 */
export async function verifiedCopy(dir, name, data) {
  const file = path.join(dir, path.basename(name));
  await writeFile(file, data, { mode: 0o600, flag: 'wx' });
  return file;
}

/**
 * The file to probe (and later encode) for a master: its verified copy in
 * `workDir`, or, in a dry run (`workDir` null), the master itself, so that a
 * dry run writes nothing.
 * @param {string | null} workDir
 * @param {string} input
 * @param {Uint8Array} data
 * @returns {Promise<string>}
 */
export async function masterToProbe(workDir, input, data) {
  return workDir === null ? input : verifiedCopy(workDir, path.basename(input), data);
}

/** Sample count and channel count of a master, checked to be 48 kHz. */
async function probeMaster(file) {
  const out = await run('ffprobe', [
    '-v',
    'error',
    '-select_streams',
    'a:0',
    '-show_entries',
    'stream=sample_rate,channels,duration_ts,time_base',
    '-of',
    'json',
    file,
  ]);
  const stream = JSON.parse(out).streams?.[0];
  if (!stream) throw new Error(`${path.basename(file)}: no audio stream`);
  const sampleRate = Number(stream.sample_rate);
  if (sampleRate !== SAMPLE_RATE || stream.time_base !== `1/${SAMPLE_RATE}`) {
    throw new Error(`${path.basename(file)}: expected ${SAMPLE_RATE} Hz, found ${sampleRate} Hz`);
  }
  const samples = Number(stream.duration_ts);
  if (!Number.isInteger(samples) || samples <= 0) {
    throw new Error(`${path.basename(file)}: unknown length`);
  }
  return { samples, channels: Number(stream.channels) };
}

/** Duration of an encoded file in seconds, as ffprobe measures it. */
async function probeDuration(file) {
  const out = await run('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'csv=p=0',
    file,
  ]);
  return Number(out.trim());
}

/** SHA-256 of `data`, in hex. @param {Uint8Array} data */
export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

/** A SHA-256 in hex, as the index records it. */
const SHA256_HEX = /^[0-9a-f]{64}$/;

/**
 * The SHA-256 of the encoded file `file` that a previous index records
 * (`fileSha256` of its variant entry), or null when it records none.
 * @param {unknown} previousIndex
 * @param {string} file
 * @returns {string | null}
 */
export function recordedFileHash(previousIndex, file) {
  for (const cue of previousCues(previousIndex)) {
    for (const v of cue.variants) {
      if (v.file === file) {
        return typeof v.fileSha256 === 'string' && SHA256_HEX.test(v.fileSha256)
          ? v.fileSha256
          : null;
      }
    }
  }
  return null;
}

/**
 * Why an exported file the previous index lists cannot be reused as it is,
 * or null when it can: its bytes must hash to the SHA-256 that index records
 * for it (`recorded`; null when it records none). This catches a file that
 * was truncated, emptied or replaced by another recording since, whatever
 * its length.
 * @param {{ actual: string, recorded: string | null }} o
 * @returns {string | null}
 */
export function contentProblem({ actual, recorded }) {
  if (recorded === null) return 'the previous index records no hash of it';
  if (actual !== recorded) return 'its content does not match the hash the index records';
  return null;
}

/**
 * Checks the files a run would keep (`problemOf`, at most `limit` at once)
 * and splits them, in their order, into those to keep and those to encode
 * again with the reason.
 * @template T
 * @param {T[]} items
 * @param {(item: T) => Promise<string | null>} problemOf
 * @param {number} limit
 * @returns {Promise<{ keep: T[], rebuild: { item: T, problem: string }[] }>}
 */
export async function checkReusable(items, problemOf, limit) {
  /** @type {(string | null)[]} */
  const problems = Array.from({ length: items.length }, () => null);
  await pool(
    items.map((_, i) => i),
    limit,
    async (i) => {
      problems[i] = await problemOf(items[i]);
    },
  );
  /** @type {T[]} */
  const keep = [];
  /** @type {{ item: T, problem: string }[]} */
  const rebuild = [];
  items.forEach((item, i) => {
    const problem = problems[i];
    if (problem === null) keep.push(item);
    else rebuild.push({ item, problem });
  });
  return { keep, rebuild };
}

/** @param {unknown} e */
function messageOf(e) {
  return e instanceof Error ? e.message : String(e);
}

/** git's environment: no optional locks, and no variables that point git elsewhere. */
function gitEnv() {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) {
    delete env[name];
  }
  return env;
}

/** The real path of the top level of the git checkout around `dir`. */
async function gitTop(dir) {
  const out = await run('git', ['rev-parse', '--show-toplevel'], { cwd: dir, env: gitEnv() });
  return realpath(out.trim());
}

/**
 * Object ids of the files committed at HEAD in the masters folder of the
 * private audio repository, and the real path of that checkout's top level.
 * Read-only: `git rev-parse` and `git ls-tree` take no lock and write
 * nothing. Stops the run when the folder is not inside its own checkout or
 * nothing in it is committed, since either would make every master look
 * unaccepted.
 * @param {string} mastersDir
 * @returns {Promise<{ top: string, blobs: Map<string, string> }>}
 */
async function committedMasters(mastersDir) {
  const fail = (/** @type {string} */ why, /** @type {unknown} */ cause) =>
    new Error(
      `cannot tell which masters are accepted: ${mastersDir} must be in a checkout of the private audio repository with its masters committed; ${why}`,
      { cause },
    );
  let top;
  try {
    top = await gitTop(mastersDir);
  } catch (e) {
    throw fail(messageOf(e), e);
  }
  const gameTop = await gitTop(REPO_ROOT).catch(() => null);
  const problem = checkoutProblem({ top, gameTop });
  if (problem) throw fail(problem, undefined);
  let blobs;
  try {
    blobs = parseLsTree(
      await run('git', ['ls-tree', '-z', 'HEAD'], { cwd: mastersDir, env: gitEnv() }),
    );
  } catch (e) {
    throw fail(messageOf(e), e);
  }
  if (blobs.size === 0) throw fail(`no file in it is committed at HEAD of ${top}`, undefined);
  return { top, blobs };
}

/**
 * The real path of `p`, also when it does not exist yet: symlinks are
 * followed as far as the path exists (a dangling one to its target), and the
 * missing rest is appended. Any error other than a missing file is thrown.
 * @param {string} p
 */
export async function resolveReal(p) {
  /** @type {string[]} */
  const rest = [];
  let current = path.resolve(p);
  let links = 0;
  for (;;) {
    try {
      return path.join(await realpath(current), ...rest);
    } catch (e) {
      if (!isMissing(e)) throw new Error(`cannot resolve ${p}: ${messageOf(e)}`, { cause: e });
    }
    /** @type {string | null} */
    let target = null;
    try {
      target = await readlink(current);
    } catch (e) {
      if (!isMissing(e) && errorCode(e) !== 'EINVAL') {
        throw new Error(`cannot resolve ${p}: ${messageOf(e)}`, { cause: e });
      }
    }
    if (target !== null) {
      // A dangling symlink: go on from where it points.
      if (++links > 40) throw new Error(`cannot resolve ${p}: too many symbolic links`);
      current = path.resolve(path.dirname(current), target);
      continue;
    }
    const parent = path.dirname(current);
    if (parent === current) throw new Error(`cannot resolve ${p}: no part of it exists`);
    rest.unshift(path.basename(current));
    current = parent;
  }
}

/**
 * Why the output folder may not be used, or null: it must not lie in the
 * private audio checkout (`checkout`, its real top level), which the export
 * only reads. `out` is the output folder's real path (see `resolveReal`).
 * @param {{ out: string, checkout: string }} o
 * @returns {string | null}
 */
export function outProblem({ out, checkout }) {
  if (out === checkout || out.startsWith(`${checkout}${path.sep}`)) {
    return `the output folder ${out} is inside the private audio checkout ${checkout}, which the export never writes to`;
  }
  return null;
}

/** @param {unknown} e */
function isMissing(e) {
  return errorCode(e) === 'ENOENT';
}

/**
 * Whether a file exists. Only ENOENT means no; any other error (permissions,
 * a symlink loop) is thrown, so an unreadable file never counts as missing.
 * @param {string} file
 */
async function exists(file) {
  try {
    await stat(file);
    return true;
  } catch (e) {
    if (isMissing(e)) return false;
    throw new Error(`cannot inspect ${file}: ${messageOf(e)}`, { cause: e });
  }
}

/**
 * A file's text, or null when it does not exist. Any other error is thrown.
 * @param {string} file
 */
async function readText(file) {
  try {
    return await readFile(file, 'utf8');
  } catch (e) {
    if (isMissing(e)) return null;
    throw new Error(`cannot read ${file}: ${messageOf(e)}`, { cause: e });
  }
}

/**
 * Runs `task` over `items` with at most `limit` running at once. After the
 * first failure no new item starts; the pool waits for the running ones to
 * settle and then rejects with that first error, so the caller can clean up
 * knowing nothing is still writing.
 * @template T
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T) => Promise<void>} task
 */
export async function pool(items, limit, task) {
  let next = 0;
  /** @type {{ error: unknown } | null} */
  let failure = null;
  const worker = async () => {
    while (failure === null && next < items.length) {
      const item = items[next++];
      try {
        await task(item);
      } catch (error) {
        failure ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (failure !== null) throw failure.error;
}

export function parseCliArgs(argv) {
  try {
    const { values } = parseArgs({
      args: argv,
      options: {
        cues: { type: 'string', default: DEFAULTS.cues },
        settings: { type: 'string', default: DEFAULTS.settings },
        masters: { type: 'string', default: DEFAULTS.masters },
        out: { type: 'string', default: DEFAULTS.out },
        'dry-run': { type: 'boolean', default: false },
        prune: { type: 'boolean', default: false },
        help: { type: 'boolean', default: false },
      },
      strict: true,
    });
    return values;
  } catch (e) {
    throw new UsageError(e instanceof Error ? e.message : String(e));
  }
}

function usage() {
  return [
    'usage: node tools/sound/export.mjs [--cues <cue list>] [--settings <file>] [--masters <folder>] [--out <folder>] [--dry-run] [--prune]',
    '--prune lets the run drop cues or variants the previous index lists (otherwise it stops)',
    `defaults: --cues ${DEFAULTS.cues} --settings ${DEFAULTS.settings} --masters ${DEFAULTS.masters} --out ${DEFAULTS.out}`,
  ].join('\n');
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help) {
    say(usage());
    return;
  }
  const dryRun = args['dry-run'];
  const mastersDir = path.resolve(REPO_ROOT, args.masters);
  const outDir = path.resolve(REPO_ROOT, args.out);
  const rel = (p) => path.relative(REPO_ROOT, p) || '.';

  if (!(await exists(mastersDir))) {
    say(`no masters at ${rel(mastersDir)}: nothing exported, the game runs silent`);
    return;
  }

  if (dryRun) {
    // A dry run writes nothing anywhere: no lock, no copies of the masters.
    await exportMasters({ args, dryRun, mastersDir, outDir, rel, workDir: null });
    return;
  }
  // Private copies of the checked masters live here (see `verifiedCopy`).
  const workDir = await mkdtemp(path.join(tmpdir(), 'sound-export-'));
  try {
    await exportMasters({ args, dryRun, mastersDir, outDir, rel, workDir });
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

/**
 * Runs `task` holding the lock of `outDir`, creating the folder if needed. A
 * folder this created is removed again if it is still empty at the end. The
 * lock is released only when the task ends, normally or with an error. A run
 * killed by a signal (Ctrl-C, SIGTERM) leaves its lock behind on purpose: its
 * ffmpeg children may still be writing, so the lock is deleted by hand once
 * no export runs.
 * @template T
 * @param {string} outDir
 * @param {() => Promise<T>} task
 * @returns {Promise<T>}
 */
export async function withLock(outDir, task) {
  const createdDir = !(await exists(outDir));
  await mkdir(outDir, { recursive: true });
  const lockDir = await acquireLock(outDir);
  try {
    return await task();
  } finally {
    await releaseLock(lockDir);
    if (createdDir) await rmdir(outDir).catch(() => undefined);
  }
}

/**
 * @param {{ args: ReturnType<typeof parseCliArgs>, dryRun: boolean, mastersDir: string,
 *   outDir: string, rel: (p: string) => string, workDir: string | null }} o
 */
async function exportMasters({ args, dryRun, mastersDir, outDir, rel, workDir }) {
  // Every input is checked here, before any output file changes.
  const cueList = JSON.parse(await readFile(path.resolve(REPO_ROOT, args.cues), 'utf8'));
  const files = expandCues(cueList);
  const generationList = expandGenerationCues(cueList);
  const generationFiles = new Map(generationList.map((f) => [f.id, f]));
  const settings = JSON.parse(await readFile(path.resolve(REPO_ROOT, args.settings), 'utf8'));
  checkSettings(settings, generationList);
  const { top: checkout, blobs: committed } = await committedMasters(mastersDir);
  // Checked before the lock is taken, since the lock is written into the
  // output folder too.
  const problem = outProblem({ out: await resolveReal(outDir), checkout });
  if (problem) throw new Error(`stopped before writing anything: ${problem}; choose another --out`);
  const entries = parseManifest(await readText(path.join(mastersDir, MANIFEST_FILE)));
  // A dry run writes nothing and takes no lock; a real run holds the lock
  // from reading the previous index to the end of its cleanup.
  const body = () =>
    exportLocked({
      dryRun,
      prune: args.prune,
      mastersDir,
      outDir,
      rel,
      workDir,
      files,
      generationFiles,
      settings,
      committed,
      entries,
    });
  await (dryRun ? body() : withLock(outDir, body));
}

/**
 * The part of a run that reads and changes the output folder.
 * @param {{ dryRun: boolean, prune: boolean, mastersDir: string, outDir: string,
 *   rel: (p: string) => string, workDir: string | null, files: CueFile[],
 *   generationFiles: Map<string, any>, settings: unknown,
 *   committed: Map<string, string>, entries: Map<string, Record<string, any>> }} o
 */
async function exportLocked({
  dryRun,
  prune,
  mastersDir,
  outDir,
  rel,
  workDir,
  files,
  generationFiles,
  settings,
  committed,
  entries,
}) {
  const indexPath = path.join(outDir, INDEX_FILE);
  const previousIndexText = await readText(indexPath);
  const previousIndex = parsePreviousIndex(previousIndexText, rel(indexPath));

  /** @type {Map<string, ReturnType<typeof variantEntry>>} */
  const variants = new Map();
  /** @type {CueFile[]} */
  const missing = [];
  /** @type {{ file: CueFile, why: string }[]} */
  const skipped = [];
  /** @type {{ file: CueFile, note: string }[]} */
  const notes = [];
  /** @type {{ file: CueFile, input: string, output: string, samples: number, channels: number }[]} */
  const todo = [];
  /**
   * Files the previous index lists unchanged; kept once the files themselves check out.
   * @type {{ file: CueFile, input: string, output: string, samples: number, channels: number }[]}
   */
  const candidates = [];

  for (const file of files) {
    const input = path.join(mastersDir, `${file.name}.flac`);
    const entry = entries.get(file.name);
    const hasMaster = await exists(input);
    if (!hasMaster && !entry) {
      missing.push(file);
      continue;
    }
    const data = hasMaster ? await readFile(input) : null;
    const sha256 = data ? createHash('sha256').update(data).digest('hex') : null;
    const generationFile = generationFiles.get(file.name);
    if (!generationFile)
      throw new Error(`${file.name}: not in the generator's view of the cue list`);
    const status = fileStatus({ file: generationFile, settings, entry, hasMaster, sha256 });
    const committedId = committed.get(`${file.name}.flac`);
    const verdict = approval({
      ...status,
      committed:
        data !== null &&
        committedId !== undefined &&
        committedId === gitBlobId(data, committedId.length === 64 ? 'sha256' : 'sha1'),
      open: entry?.open === true,
    });
    if (!verdict.accepted || !data || !sha256) {
      skipped.push({ file, why: verdict.accepted ? 'no master' : verdict.why });
      continue;
    }
    if (verdict.note) notes.push({ file, note: verdict.note });
    // A real run probes and encodes exactly the bytes that were hashed and
    // checked, never the master on disk, which the generator may replace in
    // the meantime. A dry run encodes nothing and probes the master in place.
    const verified = await masterToProbe(workDir, input, data);
    const { samples, channels } = await probeMaster(verified);
    const variant = variantEntry(file, { samples, sha256 });
    const output = path.join(outDir, variant.file);
    variants.set(file.name, variant);
    const outputExists = await exists(output);
    const job = { file, input: verified, output, samples, channels, variant };
    if (isUpToDate({ outputExists, previousIndex, file, entry: variant })) {
      candidates.push(job);
    } else {
      todo.push(job);
    }
  }

  // The index can be intact while a file it lists was changed since: a file
  // is kept only when its bytes hash to what the previous index records for
  // it, and is encoded again from its master otherwise.
  const parallel = Math.max(1, Math.min(4, availableParallelism()));
  const { keep, rebuild } = await checkReusable(
    candidates,
    async (t) => {
      let bytes;
      try {
        bytes = await readFile(t.output);
      } catch (e) {
        return `it cannot be read (${messageOf(e)})`;
      }
      return contentProblem({
        actual: sha256Hex(bytes),
        recorded: recordedFileHash(previousIndex, t.variant.file),
      });
    },
    parallel,
  );
  const kept = keep.length;
  // A kept file keeps the hash recorded for it, which it was just checked against.
  for (const t of keep) t.variant.fileSha256 = recordedFileHash(previousIndex, t.variant.file);
  // A real run's private copy of a kept master is no longer needed.
  if (workDir !== null) for (const t of keep) await rm(t.input, { force: true });
  for (const { item, problem } of rebuild) {
    warn(`  ${item.file.name}: exported file cannot be reused (${problem}), encoding it again`);
    todo.push(item);
  }

  const expected = new Set([...variants.values()].map((v) => v.file));
  const listing = (await exists(outDir)) ? await readdir(outDir, { withFileTypes: true }) : [];
  const present = listing.map((entry) => entry.name);
  const regular = new Set(listing.filter((entry) => entry.isFile()).map((entry) => entry.name));
  // Every path the run may write, replace or remove must be absent or a
  // regular file, checked before anything changes, also in a dry run.
  const recorded = recordedFiles(previousIndex);
  const inTheWay = entriesInTheWay({
    present,
    regular,
    paths: [...expected, INDEX_FILE, ...recorded],
  });
  if (inTheWay.length > 0) {
    throw new Error(
      `stopped before changing anything: not regular files where the export writes, replaces or removes files: ${inTheWay.join(', ')}; move them away and run again`,
    );
  }
  const stale = filesToRemove({ present, previousIndex, keep: expected, regular });
  // Only names no index ever listed are left alone when they are not files.
  const foreign = filesToRemove({ present, previousIndex, keep: expected }).filter(
    (name) => !regular.has(name),
  );
  if (foreign.length > 0) {
    warn(`  left alone, named like exported files but not regular files: ${foreign.join(', ')}`);
  }
  // The variant entries get the hash of each encoded file once it is known
  // (kept above, encoded below); the index renders them when it is written.
  const index = buildIndex(files, variants);
  const losses = indexLosses(previousIndex, index);

  for (const file of missing) warn(`  ${file.name}: no master, left out`);
  for (const { file, why } of skipped) warn(`  ${file.name}: not exported, ${why}`);
  for (const { file, note } of notes) say(`  ${file.name}: ${note}`);

  // An export that would leave no cue never writes an index (`emptyExport`).
  const emptyAction = emptyExport({
    cues: Object.keys(index.cues).length,
    prune,
    hasPreviousIndex: previousIndex !== null,
    hasExportFiles: present.some((name) => regular.has(name) && VERSIONED_NAME.test(name)),
  });
  if (emptyAction === 'fail') {
    throw new Error(
      "nothing to export: no accepted master is left, and an index without cues would turn the game's sound on with nothing to play; nothing changed",
    );
  }
  // An index the game build would reject is never written either, with or
  // without --prune (`gameCueProblem`).
  const gameProblem = gameCueProblem(Object.keys(index.cues));
  if (gameProblem) throw new Error(`stopped before changing anything: ${gameProblem}`);

  // Shrink guard: dropping what the game has needs --prune.
  if (losses.length > 0) {
    const lines = losses.map(({ cue, variant }) =>
      variant === null ? `    cue ${cue} (all variants)` : `    variant ${variant} of cue ${cue}`,
    );
    if (!prune) {
      warn(`  the new index would drop what ${rel(indexPath)} lists:`);
      for (const line of lines) warn(line);
      throw new Error(
        `stopped before changing anything: ${losses.length} cue(s) or variant(s) would be dropped; pass --prune to drop them`,
      );
    }
    say(`  --prune: dropping`);
    for (const line of lines) say(line);
  }

  if (emptyAction === 'clear') {
    // --prune dropped the last cue: no index, no exported files, so the game
    // builds silent. The index goes first, so an interruption leaves only
    // unindexed files, which the next run removes.
    if (dryRun) {
      say(`  would remove ${INDEX_FILE}`);
      for (const name of stale) say(`  would remove ${name}`);
      say(`dry run: no cue left; the game would build silent`);
      return;
    }
    await clearOutput({ outDir, hadIndex: previousIndex !== null, stale });
    say(
      `done: no cue left; ${stale.length} files removed and no ${INDEX_FILE}, the game builds silent`,
    );
    return;
  }

  if (dryRun) {
    for (const t of todo) say(`  would encode ${t.file.name}${t.file.loop ? ' (loop)' : ''}`);
    for (const name of stale) say(`  would remove ${name}`);
    say(
      `dry run: ${todo.length} to encode, ${kept} up to date, ${stale.length} to remove, ${missing.length} without master, ${skipped.length} not accepted; index ${todo.length > 0 || renderIndex(index) !== previousIndexText ? 'would change' : 'unchanged'}`,
    );
    return;
  }

  // Under the lock, any working folder in the output folder is a leftover of
  // a killed run; this run then writes only into a fresh one of its own.
  await cleanLeftovers(outDir);
  const workOut = await makeWorkDir(outDir);
  try {
    await writeOutput({
      workOut,
      todo,
      parallel,
      indexText: () => renderIndex(index),
      previousIndexText,
      indexPath,
    });
  } finally {
    await removeWorkDir(workOut);
  }
  // Only now, with the new index in place, go the files it no longer lists.
  for (const name of stale) {
    await rm(path.join(outDir, name), { force: true });
    say(`  removed ${name}`);
  }

  let bytes = 0;
  for (const name of expected) bytes += (await stat(path.join(outDir, name))).size;
  say(
    `done: ${todo.length} encoded, ${kept} up to date, ${stale.length} removed, ${missing.length} without master, ${skipped.length} not accepted; ${expected.size} files, ${(bytes / 1024 / 1024).toFixed(2)} MB in ${rel(outDir)}`,
  );
}

/**
 * Encodes the files of `todo`, recording each encoded file's SHA-256 in its
 * variant entry, and then replaces the index (`indexText`, rendered once all
 * hashes are known) if it differs from `previousIndexText`. Every file is
 * written in the working folder `workOut` first and renamed into place. If
 * anything fails, the files this created are removed again.
 * @param {{ workOut: string,
 *   todo: { file: CueFile, input: string, output: string, samples: number, channels: number,
 *     variant: { fileSha256?: string | null } }[],
 *   parallel: number, indexText: () => string, previousIndexText: string | null,
 *   indexPath: string }} o
 */
async function writeOutput({ workOut, todo, parallel, indexText, previousIndexText, indexPath }) {
  // What this run changes in the output folder, so a failed run can undo it.
  const journal = newJournal();
  try {
    await pool(todo, parallel, async (t) => {
      const tmp = path.join(workOut, path.basename(t.output));
      try {
        await run('ffmpeg', encodeArgs({ ...t, input: t.input, output: tmp, loop: t.file.loop }));
        // The index states the master's full length; a shorter file fails the run.
        const problem = durationProblem({
          expected: expectedDuration({ samples: t.samples, loop: t.file.loop }),
          actual: await probeDuration(tmp),
        });
        if (problem) throw new Error(`${t.file.name}: ${problem}`);
        // The index records exactly the bytes that are moved into place.
        t.variant.fileSha256 = sha256Hex(await readFile(tmp));
        await placeFile({ tmp, output: t.output, workOut, journal });
      } finally {
        await rm(tmp, { force: true });
      }
      say(`  encoded ${t.file.name}${t.file.loop ? ' (loop)' : ''}`);
    });
    // The new index replaces the old one in one step, after every file it
    // lists is in place.
    const text = indexText();
    if (text !== previousIndexText) await replaceFile(workOut, indexPath, text);
  } catch (e) {
    const { removed, restored } = await rollBack(journal);
    if (removed + restored > 0) {
      warn(
        `  removed the ${removed} files this run created and put back the ${restored} it replaced; the previous set is unchanged`,
      );
    }
    throw e;
  }
}

/**
 * What a run changed in the output folder: files it created, and files it
 * replaced with their previous version kept in the run's working folder.
 * @returns {{ created: string[], replaced: { output: string, previous: string }[] }}
 */
export function newJournal() {
  return { created: [], replaced: [] };
}

/**
 * Moves the finished file `tmp` (in the working folder `workOut`) to
 * `output`. A file already at `output` (one encoded again under its name) is
 * first moved into `workOut`, so a failed run can put it back (`rollBack`);
 * on success it goes with the working folder.
 * @param {{ tmp: string, output: string, workOut: string,
 *   journal: ReturnType<typeof newJournal> }} o
 */
export async function placeFile({ tmp, output, workOut, journal }) {
  const info = await lstat(output).catch((e) => {
    if (isMissing(e)) return null;
    throw e;
  });
  // Checked for the whole run before it starts; refused here once more, so
  // nothing but a regular file is ever moved into the working folder.
  if (info !== null && !info.isFile()) {
    throw new Error(`${output} is not a regular file; the export does not replace it`);
  }
  if (info !== null) {
    const previous = path.join(workOut, `previous-${path.basename(output)}`);
    await rename(output, previous);
    journal.replaced.push({ output, previous });
  } else {
    journal.created.push(output);
  }
  await rename(tmp, output);
}

/**
 * The files a previous index lists.
 * @param {unknown} previousIndex
 * @returns {string[]}
 */
export function recordedFiles(previousIndex) {
  const files = [];
  for (const cue of previousCues(previousIndex)) {
    for (const v of cue.variants) if (typeof v.file === 'string') files.push(v.file);
  }
  return files;
}

/**
 * The entries among `paths` that exist (`present`) but are not regular
 * files (`regular`, from `lstat`: a link is not one), sorted. The run writes,
 * replaces or removes exactly these paths (each target file, the index, every
 * file the previous index lists), so any such entry stops it before it
 * changes anything.
 * @param {{ present: string[], regular: Set<string>, paths: string[] }} o
 * @returns {string[]}
 */
export function entriesInTheWay({ present, regular, paths }) {
  const there = new Set(present);
  return [...new Set(paths)].filter((name) => there.has(name) && !regular.has(name)).sort();
}

/**
 * Removes this run's working folder without ever recursing: only regular
 * files in it are removed (the marker, and previous versions of replaced
 * files); anything else is left with the folder and named.
 * @param {string} workOut
 */
export async function removeWorkDir(workOut) {
  for (const name of await readdir(workOut)) {
    const file = path.join(workOut, name);
    if ((await lstat(file)).isFile()) await rm(file);
  }
  try {
    await rmdir(workOut);
  } catch (e) {
    warn(
      `  left ${workOut} in place: it holds something the export did not write (${messageOf(e)})`,
    );
  }
}

/**
 * Undoes what `journal` records: removes the files the run created and puts
 * back the previous version of each file it replaced.
 * @param {ReturnType<typeof newJournal>} journal
 */
export async function rollBack(journal) {
  for (const file of journal.created) await rm(file, { force: true });
  for (const { output, previous } of journal.replaced) await rename(previous, output);
  return { removed: journal.created.length, restored: journal.replaced.length };
}

if (import.meta.main) {
  main().catch((e) => {
    warn(`error: ${e instanceof Error ? e.message : String(e)}`);
    if (e instanceof UsageError) warn(usage());
    process.exitCode = 1;
  });
}
