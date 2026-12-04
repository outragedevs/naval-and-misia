import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';
import { E2E_OUT_DIR } from '../playwright.config';

/** The requests for the build's sound index (its name carries a hash, see vite.config.ts). */
export const SOUND_INDEX_REQUESTS = '**/audio/index-*.json';

/** The file name of the build's sound index; null when it has no sound export. */
function soundIndexName(): string | null {
  const folder = join(import.meta.dirname, '..', E2E_OUT_DIR, 'audio');
  const names = existsSync(folder) ? readdirSync(folder) : [];
  return names.find((name) => /^index-[0-9a-f]{12}\.json$/.test(name)) ?? null;
}

/**
 * The exported files of `cues`, read from the build's sound index;
 * null when the build has no sound export. The private audio is not in the
 * repository, so a clean checkout (and CI) builds without it, and a host may
 * answer the missing index with its HTML fallback (status 200): only a JSON
 * index with cues counts. Tests that need the game to really play a cue skip
 * when this is null or holds no file of theirs.
 */
export async function exportedCueFiles(
  page: Page,
  cues: readonly string[],
): Promise<string[] | null> {
  const name = soundIndexName();
  if (name === null) {
    return null;
  }
  return page.evaluate(
    async ({ pool, indexName }) => {
      const response = await fetch(`./audio/${indexName}`);
      if (!response.ok || !(response.headers.get('content-type') ?? '').includes('json')) {
        return null;
      }
      let index: unknown;
      try {
        index = await response.json();
      } catch {
        return null;
      }
      const all =
        typeof index === 'object' && index !== null && 'cues' in index ? index.cues : null;
      if (typeof all !== 'object' || all === null) {
        return null;
      }
      const byId = new Map<string, unknown>(Object.entries(all));
      const files: string[] = [];
      for (const id of pool) {
        const cue = byId.get(id);
        const variants =
          typeof cue === 'object' &&
          cue !== null &&
          'variants' in cue &&
          Array.isArray(cue.variants)
            ? (cue.variants as unknown[])
            : [];
        for (const variant of variants) {
          if (typeof variant === 'object' && variant !== null && 'file' in variant) {
            files.push(String(variant.file));
          }
        }
      }
      return files;
    },
    { pool: cues, indexName: name },
  );
}

/** The answer of a host without the sound export to the sound index: its page. */
const NO_INDEX = {
  status: 200,
  contentType: 'text/html',
  body: '<!doctype html><title>Happy</title>',
} as const;

/**
 * Makes the build look like one without the sound export, the way a clean
 * checkout's preview answers: the sound index comes back as the app's
 * HTML with status 200, so the game finds no sound index and stays silent.
 * Leaves the exported files themselves alone.
 */
export async function hideSoundExport(target: Page | BrowserContext): Promise<void> {
  await target.route(SOUND_INDEX_REQUESTS, (route) => route.fulfill(NO_INDEX));
}

/**
 * Records every buffer the page starts playing (its length in seconds), so
 * a test hears what the game really plays, not what the test fetched. Each
 * start is also logged with when it plays on the audio clock and the room's
 * play time as it was asked for (see {@link soundStartsOf}). Call before the
 * page loads.
 */
export async function recordSoundStarts(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const started: number[] = [];
    const log: { duration: number; at: number; game: number | null; ended: number | null }[] = [];
    Object.assign(window, { soundStarts: started, soundStartLog: log });
    // oxlint-disable-next-line typescript/unbound-method -- re-applied with the node as `this`
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      const duration = this.buffer?.duration ?? 0;
      started.push(duration);
      Object.assign(window, { soundContext: this.context });
      // The room's play time, read untyped from the captured game (e2e/game.ts).
      const scenes: unknown = Reflect.get(Object(Reflect.get(window, 'capturedGame')), 'scene');
      const getScene: unknown = Reflect.get(Object(scenes), 'getScene');
      const room: unknown =
        typeof getScene === 'function' ? Reflect.apply(getScene, scenes, ['Room']) : undefined;
      const clock: unknown = Reflect.get(Object(room), 'playClock');
      const now: unknown = Reflect.get(Object(clock), 'now');
      const game: unknown = typeof now === 'function' ? Reflect.apply(now, clock, []) : null;
      const [when] = args;
      const entry: (typeof log)[number] = {
        duration,
        at: Math.max(typeof when === 'number' ? when : 0, this.context.currentTime),
        game: typeof game === 'number' ? game : null,
        ended: null,
      };
      this.addEventListener(
        'ended',
        () => {
          entry.ended = this.context.currentTime;
        },
        { once: true },
      );
      log.push(entry);
      return start.apply(this, args);
    };
  });
}

/** When the given buffer run actually ended, including one stopped early. */
export async function soundEndOf(page: Page, { at, duration }: SoundStart): Promise<number | null> {
  return page.evaluate(
    (start) => {
      const entries: unknown = Reflect.get(window, 'soundStartLog');
      const found: unknown = Array.isArray(entries)
        ? entries.find(
            (entry: unknown) =>
              Reflect.get(Object(entry), 'at') === start.at &&
              Reflect.get(Object(entry), 'duration') === start.duration,
          )
        : undefined;
      const ended: unknown = Reflect.get(Object(found), 'ended');
      return typeof ended === 'number' ? ended : null;
    },
    { at, duration },
  );
}

/** One buffer start logged by {@link recordSoundStarts}. */
export interface SoundStart {
  /** The buffer's length, in seconds. */
  readonly duration: number;
  /** When it plays, on the audio clock (seconds; runs in real time). */
  readonly at: number;
  /** The room's play time when it was started (ms), if the room ran. */
  readonly game: number | null;
}

/** Every logged start of a buffer of one of `lengths`, in order (see {@link recordSoundStarts}). */
export async function soundStartsOf(page: Page, lengths: readonly number[]): Promise<SoundStart[]> {
  const log = await page.evaluate(() => {
    const entries: unknown = Reflect.get(window, 'soundStartLog');
    return Array.isArray(entries)
      ? entries.map((entry: unknown) => ({
          duration: Number(Reflect.get(Object(entry), 'duration')),
          at: Number(Reflect.get(Object(entry), 'at')),
          game: ((value: unknown) => (typeof value === 'number' ? value : null))(
            Reflect.get(Object(entry), 'game'),
          ),
        }))
      : [];
  });
  return log.filter((entry) => lengths.some((length) => Math.abs(entry.duration - length) < 0.002));
}

/** The audio clock now (seconds), once the page has started a buffer; else 0. */
export async function audioClock(page: Page): Promise<number> {
  return page.evaluate(() => {
    const context: unknown = Reflect.get(window, 'soundContext');
    return context instanceof BaseAudioContext ? context.currentTime : 0;
  });
}

/** How long each of the exported `files` is, decoded as the page gets them. */
export async function decodedLengths(page: Page, files: readonly string[]): Promise<number[]> {
  return page.evaluate(
    async (names) =>
      Promise.all(
        names.map(async (name) => {
          const bytes = await (await fetch(`./audio/${name}`)).arrayBuffer();
          return (await new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes)).duration;
        }),
      ),
    [...files],
  );
}

/**
 * Whether the page has started playing a buffer of one of `lengths` (see
 * {@link recordSoundStarts} and {@link decodedLengths}).
 */
export async function startedOneOf(page: Page, lengths: readonly number[]): Promise<boolean> {
  return page.evaluate(
    (takes) =>
      [Reflect.get(window, 'soundStarts')]
        .flat()
        .some(
          (played) =>
            typeof played === 'number' && takes.some((length) => Math.abs(played - length) < 0.002),
        ),
    [...lengths],
  );
}
