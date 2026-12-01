import { describe, expect, it } from 'vitest';
import {
  builtIndexName,
  distAudioProblems,
  symlinkProblem,
  unfinishedExport,
  unfinishedExportProblem,
} from './export-guard';
import { parseSoundIndex } from './catalog';
import { USED_CUES } from './cues';

/** The game's own index reader, as the build passes it. */
function readIndex(raw: unknown) {
  return parseSoundIndex(raw, '');
}

describe('unfinished sound export guard', () => {
  it('lets a finished export through: only MP3s and the index', () => {
    const names = ['index.json', 'amb-day.caa163fa7374.mp3', 'cat-yawn.9ffec069faa5.mp3'];
    expect(unfinishedExport(names)).toEqual([]);
    expect(unfinishedExportProblem('public/audio', names)).toBeNull();
    expect(unfinishedExportProblem('public/audio', [])).toBeNull();
  });

  it('stops the build on a lock or a working folder, naming them', () => {
    const names = ['index.json', '.export-work-Ab12Cd', '.export-lock', 'a.mp3'];
    expect(unfinishedExport(names)).toEqual(['.export-lock', '.export-work-Ab12Cd']);
    const problem = unfinishedExportProblem('public/audio', names);
    expect(problem).toMatch(/^public\/audio holds \.export-lock, \.export-work-Ab12Cd: /);
    expect(problem).toMatch(/running or was interrupted/);
    expect(problem).toMatch(/sound-guide\.md/);
    expect(unfinishedExportProblem('public/audio', ['.export-work-x'])).not.toBeNull();
  });

  it('ignores names that only look similar', () => {
    expect(unfinishedExport(['.export-lock-old', 'export-work-x', '.export-worker'])).toEqual([]);
  });
});

/** Folder entries that are all regular files. */
function asFiles(names: readonly string[]): { name: string; file: boolean }[] {
  return names.map((name) => ({ name, file: true }));
}

/** A stand-in for the real version hash: the loop flag and digits of the source. */
function version(_recipe: string, loop: boolean, source: string): string {
  return `${loop ? 'f' : 'e'}${source.slice(1, 12)}`;
}

/** The content hash of each file in the stand-in folder; any other file hashes to zeros. */
const FILE_HASH: Readonly<Record<string, string>> = {
  'amb-day.f00000000001.mp3': '1'.repeat(64),
  'cat-yawn.e00000000002.mp3': '2'.repeat(64),
  'n-hint-scared-naval.e00000000003.mp3': '3'.repeat(64),
};

function hashOf(name: string): string {
  return FILE_HASH[name] ?? '0'.repeat(64);
}

/** As `hashOf`, but the yawn's file was swapped for another recording. */
function swapped(name: string): string {
  return name === 'cat-yawn.e00000000002.mp3' ? 'f'.repeat(64) : hashOf(name);
}

describe('built audio folder', () => {
  const index = {
    version: 1,
    format: 'mp3',
    recipe: 'mp3 test',
    cues: {
      'amb-day': {
        kind: 'ambience',
        loop: true,
        variants: [
          {
            file: 'amb-day.f00000000001.mp3',
            source: '000000000001aaaa',
            loopStart: 0.5,
            loopEnd: 30.5,
            fileSha256: '1'.repeat(64),
          },
        ],
      },
      'cat-yawn': {
        kind: 'cat',
        loop: false,
        variants: [
          {
            file: 'cat-yawn.e00000000002.mp3',
            source: '000000000002bbbb',
            fileSha256: '2'.repeat(64),
          },
        ],
      },
    },
  };
  const indexText = JSON.stringify(index);
  const clean = ['index.json', 'amb-day.f00000000001.mp3', 'cat-yawn.e00000000002.mp3'];
  const check = (names: readonly string[], text: string | null = indexText) =>
    distAudioProblems({
      entries: asFiles(names),
      indexText: text,
      version,
      hashOf,
      readIndex,
      usedCues: USED_CUES,
      soundExported: true,
    });

  it('accepts exactly the index and the files it names', () => {
    expect(check(clean)).toEqual([]);
  });

  it('takes the index under the name the build ships it by, and no other', () => {
    const indexName = builtIndexName('0123456789abcdef');
    expect(indexName).toBe('index-0123456789ab.json');
    const named = (names: readonly string[]) =>
      distAudioProblems({
        entries: asFiles(names),
        indexName,
        indexText,
        version,
        hashOf,
        readIndex,
        usedCues: USED_CUES,
        soundExported: true,
      });
    expect(named([indexName, ...clean.slice(1)])).toEqual([]);
    expect(named([indexName, ...clean])).toEqual(['index.json: not named by the index']);
  });

  it('fails on a copied lock or working folder', () => {
    expect(check([...clean, '.export-lock'])).toEqual(['.export-lock: not named by the index']);
    expect(check([...clean, '.export-work-Ab12Cd'])).toEqual([
      '.export-work-Ab12Cd: not named by the index',
    ]);
  });

  it('fails on an orphan MP3 the index does not name', () => {
    expect(check([...clean, 'cat-yawn.e99999999999.mp3'])).toEqual([
      'cat-yawn.e99999999999.mp3: not named by the index',
    ]);
  });

  it('fails on a file the index names that is missing', () => {
    expect(check(['index.json', 'amb-day.f00000000001.mp3'])).toEqual([
      'cat-yawn.e00000000002.mp3: named by the index but missing',
    ]);
  });

  it('fails on a file whose name does not carry its entry’s version', () => {
    const wrong = structuredClone(index);
    wrong.cues['cat-yawn'].variants[0] = {
      file: 'cat-yawn.e00000000002.mp3',
      source: '0ffffffffffffff',
      fileSha256: '2'.repeat(64),
    };
    expect(check(clean, JSON.stringify(wrong))).toEqual([
      'cat-yawn.e00000000002.mp3: its name does not match its index entry',
    ]);
  });

  it('fails without a readable index', () => {
    expect(check(clean.slice(1), null)).toEqual([
      'index.json: missing',
      'amb-day.f00000000001.mp3: not named by the index',
      'cat-yawn.e00000000002.mp3: not named by the index',
    ]);
    expect(check(clean, '{')).toContain('index.json: not an audio index');
  });

  it('fails on a file whose content does not hash to what the index records', () => {
    // Another recording of the same length swapped in under the export's name.
    expect(
      distAudioProblems({
        entries: asFiles(clean),
        indexText,
        version,
        hashOf: swapped,
        readIndex,
        usedCues: USED_CUES,
        soundExported: true,
      }),
    ).toEqual(['cat-yawn.e00000000002.mp3: its content does not match the hash the index records']);
  });

  it('fails on an index entry that records no hash of its file', () => {
    const unhashed = structuredClone(index);
    unhashed.cues['cat-yawn'].variants = [
      { file: 'cat-yawn.e00000000002.mp3', source: '000000000002bbbb', fileSha256: '' },
    ];
    expect(check(clean, JSON.stringify(unhashed))).toEqual([
      'cat-yawn.e00000000002.mp3: the index records no hash of its content',
    ]);
  });

  it('fails on an index the game itself would not read', () => {
    const problem =
      'index.json: the game reads no playable cue from it (unsupported version or format?)';
    expect(check(clean, JSON.stringify({ ...index, version: 2 }))).toEqual([problem]);
    expect(check(clean, JSON.stringify({ ...index, format: 'ogg' }))).toEqual([problem]);
  });

  it('fails on an index that holds only cues the game never plays', () => {
    const unused = {
      ...index,
      cues: {
        'n-hint-scared-naval': {
          kind: 'speech',
          loop: false,
          variants: [
            {
              file: 'n-hint-scared-naval.e00000000003.mp3',
              source: '000000000003cccc',
              fileSha256: '3'.repeat(64),
            },
          ],
        },
      },
    };
    expect(
      check(['index.json', 'n-hint-scared-naval.e00000000003.mp3'], JSON.stringify(unused)),
    ).toEqual(['index.json: it holds none of the cues the game plays']);
  });

  it('fails on an entry that is not a regular file, such as a folder under a file name', () => {
    const entries = [
      ...asFiles(clean.filter((name) => name !== 'cat-yawn.e00000000002.mp3')),
      { name: 'cat-yawn.e00000000002.mp3', file: false },
    ];
    expect(
      distAudioProblems({
        entries,
        indexText,
        version,
        hashOf,
        readIndex,
        usedCues: USED_CUES,
        soundExported: true,
      }),
    ).toEqual(['cat-yawn.e00000000002.mp3: not a regular file']);
  });

  it('fails when the result does not match how the game was built', () => {
    // Built silent, but the first export finished before public/ was copied.
    expect(
      distAudioProblems({
        entries: asFiles(clean),
        indexText,
        version,
        hashOf,
        readIndex,
        usedCues: USED_CUES,
        soundExported: false,
      }),
    ).toEqual([
      'audio: present, although the game was built silent (there was no index.json when the build started)',
    ]);
    // Built to load sound, but no audio reached the build.
    expect(
      distAudioProblems({
        entries: null,
        indexText: null,
        version,
        hashOf,
        readIndex,
        usedCues: USED_CUES,
        soundExported: true,
      }),
    ).toEqual(['audio: missing, although the game was built to load sound']);
    // Matching: silent with no audio or an empty folder (what Vite copies of
    // an empty public/audio/), or sound with a valid set.
    expect(
      distAudioProblems({
        entries: [],
        indexText: null,
        version,
        hashOf,
        readIndex,
        usedCues: USED_CUES,
        soundExported: false,
      }),
    ).toEqual([]);
    expect(
      distAudioProblems({
        entries: null,
        indexText: null,
        version,
        hashOf,
        readIndex,
        usedCues: USED_CUES,
        soundExported: false,
      }),
    ).toEqual([]);
    expect(
      distAudioProblems({
        entries: asFiles(clean),
        indexText,
        version,
        hashOf,
        readIndex,
        usedCues: USED_CUES,
        soundExported: true,
      }),
    ).toEqual([]);
  });
});

describe('symbolic links in the audio folder', () => {
  it('accepts a folder of plain entries', () => {
    expect(
      symlinkProblem('public/audio', false, [
        { name: 'index.json', symlink: false },
        { name: 'a.0123456789ab.mp3', symlink: false },
      ]),
    ).toBeNull();
    expect(symlinkProblem('public/audio', false, [])).toBeNull();
  });

  it('fails on a linked MP3 or index, naming them', () => {
    const problem = symlinkProblem('public/audio', false, [
      { name: 'index.json', symlink: true },
      { name: 'a.0123456789ab.mp3', symlink: true },
      { name: 'b.0123456789ab.mp3', symlink: false },
    ]);
    expect(problem).toMatch(/symbolic links \(a\.0123456789ab\.mp3, index\.json\)/);
  });

  it('fails when the audio folder itself is a link', () => {
    expect(symlinkProblem('public/audio', true, [])).toMatch(/public\/audio is a symbolic link/);
  });
});
