/**
 * Build guard for the exported audio. Vite copies all of `public/` into
 * `dist/`, hidden folders included, so a build while `npm run sound:export`
 * runs, or after one was interrupted, could ship its lock, a working folder
 * or a file no index names. The rule is checked on the result: after Vite
 * has written the build, `dist/audio/` must hold exactly the index and the
 * files it names (`distAudioProblems`), or the build fails. A quick check of
 * `public/audio/` at the start (`unfinishedExportProblem`) fails early in the
 * common case. Both run in `vite.config.ts`, for builds only; the dev server
 * is not stopped. Pure rules, no file system access. The names match
 * `tools/sound/export.mjs`.
 */

/** The export's lock folder inside the audio folder. */

export const EXPORT_LOCK_NAME = '.export-lock';

/** Prefix of the export's working folders inside the audio folder. */
export const EXPORT_WORK_PREFIX = '.export-work-';

/** The entries of the audio folder that show an export running or interrupted, sorted. */
export function unfinishedExport(names: readonly string[]): string[] {
  return names
    .filter((name) => name === EXPORT_LOCK_NAME || name.startsWith(EXPORT_WORK_PREFIX))
    .sort();
}

/** One entry of `public/audio/`: its name and whether it is a symbolic link. */
export interface LinkEntry {
  readonly name: string;
  readonly symlink: boolean;
}

/**
 * Why the build must stop because of a symbolic link, or null. Vite copies a
 * link as its target, so a linked file (or a linked `folder` itself) would
 * ship something the export never wrote while its name looks right. The
 * export never creates links, so any link is foreign.
 */
export function symlinkProblem(
  folder: string,
  folderIsSymlink: boolean,
  entries: readonly LinkEntry[],
): string | null {
  if (folderIsSymlink) {
    return `${folder} is a symbolic link; the build copies only audio the export wrote there itself`;
  }
  const links = entries
    .filter((entry) => entry.symlink)
    .map((entry) => entry.name)
    .sort();
  if (links.length === 0) {
    return null;
  }
  return `${folder} holds symbolic links (${links.join(', ')}); the build copies only audio the export wrote there itself, so remove them and run \`npm run sound:export\` again`;
}

/**
 * Why the build must stop, or null: names what was found in `folder` and
 * what to do about it.
 */
export function unfinishedExportProblem(folder: string, names: readonly string[]): string | null {
  const found = unfinishedExport(names);
  if (found.length === 0) {
    return null;
  }
  return (
    `${folder} holds ${found.join(', ')}: a sound export is running or was interrupted, ` +
    'and the build would ship its unfinished files. Let the export finish, or once no export ' +
    'runs, clear the leftover as docs/sound/sound-guide.md describes ' +
    '(run `npm run sound:export` again, or delete the lock by hand), then build again.'
  );
}

/** A SHA-256 in hex, as the index records each file's (`fileSha256`). */
const SHA256_HEX = /^[0-9a-f]{64}$/;

/** An exported file name: `<name>.<12 hex>.mp3`; group 2 is the version. */
const VERSIONED_FILE = /^([a-z0-9][a-z0-9-]*)\.([0-9a-f]{12})\.mp3$/;

/** The index file the export writes into `public/audio/` (the dev server's index). */
export const AUDIO_INDEX = 'index.json';

/**
 * The name a build ships the index under, from the SHA-256 (hex) of its
 * content: one name never stands for the indexes of two builds.
 */
export function builtIndexName(hash: string): string {
  return `index-${hash.slice(0, 12)}.json`;
}

/**
 * The version an exported file's name must carry: a short hash of the
 * recipe, the loop flag and the master's SHA-256, as `exportedName` in
 * `tools/sound/export.mjs` computes it. Injected, so this module needs no
 * Node.js crypto.
 */
export type FileVersion = (recipe: string, loop: boolean, source: string) => string;

/** One entry of the built audio folder: its name and whether it is a regular file. */
export interface AudioEntry {
  readonly name: string;
  readonly file: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * What is wrong with the built audio folder (`dist/audio/`), one line per
 * offending entry; empty when it is exactly the index (`indexName`) plus the files that
 * index names, each present and each carrying the version its index entry
 * gives (`version`). Anything else fails: the export's lock or a working
 * folder copied mid-export, a file no index names (an orphan of an
 * interrupted export), a file the index names that is missing, or a name
 * that does not belong to its entry, or a file whose content does not hash to
 * the SHA-256 its index entry records (`fileSha256`; `hashOf` reads it), such
 * as another recording of the same length under the right name, or an entry
 * that records none. Every entry must be a regular file (a
 * folder under a file's name would be copied with all it holds), and the
 * game's own parser (`parseSoundIndex`) must read at least one playable cue
 * from the index that the game actually plays (`USED_CUES`): an index of
 * another version or format, or one with only cues the game never asks for,
 * would leave the game silent. `entries` lists the folder (null when there is none), `indexText`
 * is the content of its index (null when it has none).
 *
 * The result must also match how the game was built (`soundExported`, the
 * flag the bundle reads, set from whether `public/audio/index.json` existed
 * when the build started): a game built to load sound needs a valid
 * `dist/audio/`, and a game built silent must have no `dist/audio/` or an
 * empty one (Vite copies an empty `public/audio/` as an empty folder),
 * since an export that finished during the build would otherwise ship audio
 * the silent game never loads.
 */
export function distAudioProblems({
  entries,
  indexName = AUDIO_INDEX,
  indexText,
  version,
  hashOf,
  readIndex,
  usedCues,
  soundExported,
}: {
  readonly entries: readonly AudioEntry[] | null;
  /** The name of the index in the folder (see `builtIndexName`). */
  readonly indexName?: string;
  readonly indexText: string | null;
  readonly version: FileVersion;
  /** SHA-256 (hex) of the content of the regular file `name` in the folder. */
  readonly hashOf: (name: string) => string;
  /**
   * The game's own index reader (`parseSoundIndex` in `catalog.ts`): the cue
   * ids it reads as playable. Passed in, with `usedCues` (`USED_CUES` in
   * `cues.ts`), so this module has no imports and the build config loads
   * with Vite's native config loader.
   */
  readonly readIndex: (raw: unknown) => { readonly size: number; has(cue: string): boolean };
  readonly usedCues: readonly string[];
  readonly soundExported: boolean;
}): string[] {
  if (entries === null) {
    return soundExported ? ['audio: missing, although the game was built to load sound'] : [];
  }
  if (!soundExported) {
    // Vite copies an empty `public/audio/` (as an export that pruned the last
    // cue leaves it) as an empty folder: nothing to ship, so that is fine.
    if (entries.length === 0) {
      return [];
    }
    return [
      'audio: present, although the game was built silent (there was no index.json when the build started)',
    ];
  }
  const problems: string[] = [];
  const names = new Set(entries.map((entry) => entry.name));
  const regular = new Set(entries.filter((entry) => entry.file).map((entry) => entry.name));
  const named = new Set<string>();
  if (indexText === null) {
    problems.push(`${indexName}: missing`);
  } else {
    let index: unknown;
    try {
      index = JSON.parse(indexText);
    } catch {
      index = null;
    }
    const recipe = isRecord(index) ? index.recipe : undefined;
    const cues = isRecord(index) ? index.cues : undefined;
    if (typeof recipe !== 'string' || !isRecord(cues)) {
      problems.push(`${indexName}: not an audio index`);
    } else {
      const catalog = readIndex(index);
      if (catalog.size === 0) {
        problems.push(
          `${indexName}: the game reads no playable cue from it (unsupported version or format?)`,
        );
      } else if (!usedCues.some((cue) => catalog.has(cue))) {
        problems.push(`${indexName}: it holds none of the cues the game plays`);
      }
      for (const [id, cue] of Object.entries(cues)) {
        const variants = isRecord(cue) && Array.isArray(cue.variants) ? cue.variants : [];
        for (const variant of variants as unknown[]) {
          const file = isRecord(variant) ? variant.file : undefined;
          const source = isRecord(variant) ? variant.source : undefined;
          if (typeof file !== 'string' || typeof source !== 'string' || !isRecord(cue)) {
            problems.push(`${indexName}: cue ${id} lists a variant without file and source`);
            continue;
          }
          named.add(file);
          const match = VERSIONED_FILE.exec(file);
          const fileSha256 = isRecord(variant) ? variant.fileSha256 : undefined;
          if (!names.has(file)) {
            problems.push(`${file}: named by the index but missing`);
          } else if (!match || match[2] !== version(recipe, cue.loop === true, source)) {
            problems.push(`${file}: its name does not match its index entry`);
          } else if (typeof fileSha256 !== 'string' || !SHA256_HEX.test(fileSha256)) {
            problems.push(`${file}: the index records no hash of its content`);
          } else if (regular.has(file) && hashOf(file) !== fileSha256) {
            problems.push(`${file}: its content does not match the hash the index records`);
          }
        }
      }
    }
  }
  for (const { name, file } of [...entries].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (!file) {
      problems.push(`${name}: not a regular file`);
    } else if (name !== indexName && !named.has(name)) {
      problems.push(`${name}: not named by the index`);
    }
  }
  return problems;
}
