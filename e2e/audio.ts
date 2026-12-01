import type { BrowserContext, Page } from '@playwright/test';

/**
 * The exported files of `cues`, read from the build's `audio/index.json`;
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
  return page.evaluate(async (pool) => {
    const response = await fetch('./audio/index.json');
    if (!response.ok || !(response.headers.get('content-type') ?? '').includes('json')) {
      return null;
    }
    let index: unknown;
    try {
      index = await response.json();
    } catch {
      return null;
    }
    const all = typeof index === 'object' && index !== null && 'cues' in index ? index.cues : null;
    if (typeof all !== 'object' || all === null) {
      return null;
    }
    const byId = new Map<string, unknown>(Object.entries(all));
    const files: string[] = [];
    for (const id of pool) {
      const cue = byId.get(id);
      const variants =
        typeof cue === 'object' && cue !== null && 'variants' in cue && Array.isArray(cue.variants)
          ? (cue.variants as unknown[])
          : [];
      for (const variant of variants) {
        if (typeof variant === 'object' && variant !== null && 'file' in variant) {
          files.push(String(variant.file));
        }
      }
    }
    return files;
  }, cues);
}

/** The answer of a host without the sound export to `audio/index.json`: its page. */
const NO_INDEX = {
  status: 200,
  contentType: 'text/html',
  body: '<!doctype html><title>Happy</title>',
} as const;

/**
 * Makes the build look like one without the sound export, the way a clean
 * checkout's preview answers: `audio/index.json` comes back as the app's
 * HTML with status 200, so the game finds no sound index and stays silent.
 * Leaves the exported files themselves alone.
 */
export async function hideSoundExport(target: Page | BrowserContext): Promise<void> {
  await target.route('**/audio/index.json', (route) => route.fulfill(NO_INDEX));
}

/**
 * Records every buffer the page starts playing (its length in seconds), so
 * a test hears what the game really plays, not what the test fetched. Call
 * before the page loads.
 */
export async function recordSoundStarts(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const started: number[] = [];
    Object.assign(window, { soundStarts: started });
    // oxlint-disable-next-line typescript/unbound-method -- re-applied with the node as `this`
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      started.push(this.buffer?.duration ?? 0);
      return start.apply(this, args);
    };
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
