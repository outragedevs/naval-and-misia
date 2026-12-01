/**
 * Which public folder a Vite build copies: `public/`, or, only for the e2e
 * run without sound (`E2E_NO_AUDIO=1 npm run test:e2e`, see
 * playwright.config.ts), the copy of it without `audio/` that
 * tools/e2e/public-without-audio.mjs stages in the OS temp folder.
 *
 * Hard to trigger by accident: the override is read from `E2E_PUBLIC_DIR`
 * only when `E2E_NO_AUDIO=1` is set too, and then it must be a staged copy
 * (a folder named with {@link E2E_STAGE_PREFIX} right inside the OS temp
 * folder, real paths); anything else fails the build instead of quietly
 * shipping a game without its sound. Pure: the file system is passed in.
 */

/** Name prefix of every staged copy (STAGE_PREFIX in the staging script). */
export const E2E_STAGE_PREFIX = 'naval-misia-e2e-public-';

/** The environment variables the choice reads. */
export interface PublicDirEnv {
  readonly E2E_PUBLIC_DIR?: string | undefined;
  readonly E2E_NO_AUDIO?: string | undefined;
}

/** Where things are on this machine. */
export interface PublicDirPlace {
  /** The real path of `path` (links resolved), or null when it does not exist. */
  realPath(path: string): string | null;
  /** Whether `path` names anything at all: a folder, a file or a link (even a broken one). */
  exists(path: string): boolean;
  /** The OS temp folder, as a real path (asked only when an override is to be checked). */
  tempDir(): string;
  /** The path separator. */
  readonly sep: string;
}

/** The public folder to copy, and whether it is the e2e copy without sound. */
export interface PublicDirChoice {
  readonly publicDir: string;
  readonly withoutAudio: boolean;
}

/** The normal choice: `public/`, sound and all. */
const PUBLIC: PublicDirChoice = { publicDir: 'public', withoutAudio: false };

/**
 * The public folder for this build. Throws when `E2E_PUBLIC_DIR` is to be
 * honoured but is not a staged copy.
 */
export function choosePublicDir(env: PublicDirEnv, place: PublicDirPlace): PublicDirChoice {
  const wanted = env.E2E_PUBLIC_DIR;
  if (env.E2E_NO_AUDIO !== '1' || wanted === undefined || wanted === '') {
    return PUBLIC;
  }
  const real = place.realPath(wanted);
  const tempDir = place.tempDir();
  const inTemp = real?.startsWith(`${tempDir}${place.sep}`) === true;
  const name = inTemp && real ? real.slice(tempDir.length + place.sep.length) : '';
  if (!inTemp || name.includes(place.sep) || !name.startsWith(E2E_STAGE_PREFIX)) {
    throw new Error(
      `E2E_PUBLIC_DIR=${wanted} is not a public folder staged for the e2e run without sound ` +
        `(a folder ${E2E_STAGE_PREFIX}… right inside ${tempDir}, made by ` +
        'tools/e2e/public-without-audio.mjs). Unset E2E_PUBLIC_DIR for a normal build.',
    );
  }
  const publicDir = real ?? wanted;
  if (place.exists(`${publicDir}${place.sep}audio`)) {
    throw new Error(
      `E2E_PUBLIC_DIR=${wanted} has an audio entry: the e2e build without sound would ship ` +
        'sound after all. Stage it again with tools/e2e/public-without-audio.mjs.',
    );
  }
  return { publicDir, withoutAudio: true };
}
