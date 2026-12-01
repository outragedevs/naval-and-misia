import { afterEach, describe, expect, it } from 'vitest';
import { choosePublicDir, E2E_STAGE_PREFIX, type PublicDirPlace } from './e2e-public-dir';

const TEMP = '/private/var/folders/xy/T';
const STAGED = `${TEMP}/${E2E_STAGE_PREFIX}AbC123`;

/** A machine whose only paths are the temp folder, a staged copy and a few others. */
/** Paths that hold an `audio` entry of some kind (none by default). */
let withAudio: readonly string[] = [];

const place: PublicDirPlace = {
  realPath: (path) => {
    const links: Record<string, string> = {
      // The temp folder as the OS names it, through a link (as on macOS).
      [`/var/folders/xy/T/${E2E_STAGE_PREFIX}AbC123`]: STAGED,
      [STAGED]: STAGED,
      '/home/someone/public': '/home/someone/public',
      [`${TEMP}/other-folder`]: `${TEMP}/other-folder`,
      [`${TEMP}/deeper/${E2E_STAGE_PREFIX}x`]: `${TEMP}/deeper/${E2E_STAGE_PREFIX}x`,
      '/tmp/link-to-elsewhere': '/home/someone/public',
    };
    return links[path] ?? null;
  },
  exists: (path) => withAudio.includes(path),
  tempDir: () => TEMP,
  sep: '/',
};

describe('the public folder a build copies', () => {
  afterEach(() => {
    withAudio = [];
  });

  it('is public/ with no override, as every normal build has it', () => {
    expect(choosePublicDir({}, place)).toEqual({ publicDir: 'public', withoutAudio: false });
  });

  it('never takes the override without E2E_NO_AUDIO=1', () => {
    for (const noAudio of [undefined, '', '0', 'true', 'yes']) {
      expect(choosePublicDir({ E2E_PUBLIC_DIR: STAGED, E2E_NO_AUDIO: noAudio }, place)).toEqual({
        publicDir: 'public',
        withoutAudio: false,
      });
    }
  });

  it('keeps public/ in the run without sound when no override is given', () => {
    expect(choosePublicDir({ E2E_NO_AUDIO: '1' }, place).publicDir).toBe('public');
  });

  it('takes a staged copy in the temp folder, by its real path', () => {
    expect(choosePublicDir({ E2E_PUBLIC_DIR: STAGED, E2E_NO_AUDIO: '1' }, place)).toEqual({
      publicDir: STAGED,
      withoutAudio: true,
    });
    expect(
      choosePublicDir(
        { E2E_PUBLIC_DIR: `/var/folders/xy/T/${E2E_STAGE_PREFIX}AbC123`, E2E_NO_AUDIO: '1' },
        place,
      ).publicDir,
    ).toBe(STAGED);
  });

  it.each([
    ['a folder outside the temp folder', '/home/someone/public'],
    ['a folder of another name in the temp folder', `${TEMP}/other-folder`],
    ['a staged name deeper in the temp folder', `${TEMP}/deeper/${E2E_STAGE_PREFIX}x`],
    ['a link from the temp folder to elsewhere', '/tmp/link-to-elsewhere'],
    ['a folder that does not exist', `${TEMP}/${E2E_STAGE_PREFIX}gone`],
    ['the temp folder itself', TEMP],
  ])('refuses %s, failing the build', (_name, dir) => {
    expect(() => choosePublicDir({ E2E_PUBLIC_DIR: dir, E2E_NO_AUDIO: '1' }, place)).toThrow(
      /not a public folder staged for the e2e run without sound/,
    );
  });

  it('refuses a staged copy that has an audio entry (folder, file or link)', () => {
    withAudio = [`${STAGED}/audio`];
    expect(() => choosePublicDir({ E2E_PUBLIC_DIR: STAGED, E2E_NO_AUDIO: '1' }, place)).toThrow(
      /has an audio entry/,
    );
    // A normal build never looks.
    expect(choosePublicDir({ E2E_PUBLIC_DIR: STAGED }, place).publicDir).toBe('public');
  });
});
