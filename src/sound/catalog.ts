/**
 * The sound index written by `tools/sound/export.mjs`: which cues exist, their
 * files and where a loop's seamless span lies in its file. Parsing is
 * defensive: anything malformed is left out, and an index that cannot be read
 * at all gives an empty catalog, so the game simply stays silent. Fields the
 * game does not play from, such as the master's hash (`source`) and the
 * encoded file's hash (`fileSha256`, checked by the build), are ignored; a
 * `SoundVariant` holds only what playing needs. No Phaser imports.
 */

export const SOUND_KINDS = ['speech', 'cat', 'human', 'object', 'ambience'] as const;
export type SoundKind = (typeof SOUND_KINDS)[number];

/** The index format this game reads. */
export const SOUND_INDEX_VERSION = 1;

/** The span of a decoded file that loops without a seam, in seconds. */
export interface LoopSpan {
  readonly start: number;
  readonly end: number;
}

export interface SoundVariant {
  readonly url: string;
  /** Present exactly when the cue loops. */
  readonly loop: LoopSpan | null;
}

export interface SoundCue {
  readonly kind: SoundKind;
  readonly loop: boolean;
  readonly variants: readonly SoundVariant[];
}

export type SoundCatalog = ReadonlyMap<string, SoundCue>;

export const EMPTY_CATALOG: SoundCatalog = new Map();

/**
 * Exported file names: plain names next to the index, no paths. The export
 * versions them by content (`cat-naval-meow-1.0123456789ab.mp3`); the game
 * only ever takes the name from the index.
 */
const FILE_NAME = /^[a-z0-9][a-z0-9-]*(?:\.[0-9a-f]{12})?\.mp3$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isKind(value: unknown): value is SoundKind {
  return typeof value === 'string' && (SOUND_KINDS as readonly string[]).includes(value);
}

function isTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function parseVariant(raw: unknown, loop: boolean, baseUrl: string): SoundVariant | null {
  if (!isRecord(raw) || typeof raw['file'] !== 'string' || !FILE_NAME.test(raw['file'])) {
    return null;
  }
  const url = `${baseUrl}${raw['file']}`;
  if (!loop) {
    return { url, loop: null };
  }
  const start = raw['loopStart'];
  const end = raw['loopEnd'];
  if (!isTime(start) || !isTime(end) || end <= start) {
    return null;
  }
  return { url, loop: { start, end } };
}

/**
 * Reads the sound index. `baseUrl` is the folder the index was fetched from,
 * ending in `/`; file URLs are resolved against it.
 */
export function parseSoundIndex(raw: unknown, baseUrl: string): SoundCatalog {
  if (
    !isRecord(raw) ||
    raw['version'] !== SOUND_INDEX_VERSION ||
    raw['format'] !== 'mp3' ||
    !isRecord(raw['cues'])
  ) {
    return EMPTY_CATALOG;
  }
  const catalog = new Map<string, SoundCue>();
  for (const [id, cue] of Object.entries(raw['cues'])) {
    if (!isRecord(cue) || !isKind(cue['kind']) || !Array.isArray(cue['variants'])) {
      continue;
    }
    const loop = cue['loop'] === true;
    const variants = cue['variants']
      .map((variant) => parseVariant(variant, loop, baseUrl))
      .filter((variant) => variant !== null);
    if (variants.length > 0) {
      catalog.set(id, { kind: cue['kind'], loop, variants });
    }
  }
  return catalog;
}

/**
 * Whether a decoded file of `duration` seconds holds its indexed loop span
 * (`loop`, null for a file that does not loop). A damaged file that decodes
 * but ends before the loop's end cannot loop as indexed: the engine treats
 * it as a failed file, so the pool plays another variant instead.
 */
export function coversLoop(duration: number, loop: LoopSpan | null): boolean {
  return loop === null || loop.end <= duration;
}

/** One playable file of a pool of cues. */
export interface PoolEntry {
  readonly cue: string;
  readonly variant: SoundVariant;
}

/**
 * Available files of the cues in `pool`, in pool order. A take name stays the
 * same when its encoding hash changes or another take is absent.
 */
export function poolEntries(
  catalog: SoundCatalog,
  pool: readonly string[],
  names?: readonly string[],
): PoolEntry[] {
  return pool.flatMap((cue) =>
    (catalog.get(cue)?.variants ?? []).flatMap((variant) => {
      if (names) {
        const file = variant.url.slice(variant.url.lastIndexOf('/') + 1);
        const name = file.slice(0, file.indexOf('.'));
        if (!names.includes(name)) {
          return [];
        }
      }
      return [{ cue, variant }];
    }),
  );
}

/** Every file URL of the given cues, without duplicates. */
export function cueUrls(catalog: SoundCatalog, cues: readonly string[]): string[] {
  return [...new Set(poolEntries(catalog, cues).map((entry) => entry.variant.url))];
}
