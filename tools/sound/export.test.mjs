import { spawn } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readdir,
  lstat,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  acquireLock,
  approval,
  buildIndex,
  checkReusable,
  clearOutput,
  CUE_ID_PATTERN,
  checkSettings,
  checkoutProblem,
  DURATION_EXCESS_SEC,
  DURATION_SHORTFALL_SEC,
  durationProblem,
  emptyExport,
  entriesInTheWay,
  INDEX_FILE,
  recordedFiles,
  removeWorkDir,
  GAME_CUES,
  gameCueProblem,
  newJournal,
  placeFile,
  rollBack,
  encodeArgs,
  expandCues,
  expectedDuration,
  exportedName,
  contentProblem,
  recordedFileHash,
  sha256Hex,
  filesToRemove,
  gitBlobId,
  indexLosses,
  isUpToDate,
  LOCK_NAME,
  makeWorkDir,
  parseLsTree,
  parseManifest,
  parsePreviousIndex,
  pool,
  releaseLock,
  removeLeftoverWorkDirs,
  replaceFile,
  LOOP_PAD_SEC,
  loopPadSamples,
  masterToProbe,
  outProblem,
  RECIPE,
  renderIndex,
  resolveReal,
  SAMPLE_RATE,
  variantEntry,
  variantName,
  verifiedCopy,
  VERSIONED_NAME,
  withLock,
  WORK_MARKER,
  WORK_PREFIX,
} from './export.mjs';
import { EXPORT_LOCK_NAME, EXPORT_WORK_PREFIX } from '../../src/sound/export-guard.ts';
import { audioFileVersion } from '../../vite.config.ts';
import { USED_CUES } from '../../src/sound/events.ts';
import { expandCues as expandGenerationCues } from './generate.mjs';

const cueList = {
  cues: [
    { id: 'n-hello', kind: 'speech', text: 'Dzień dobry.' },
    { id: 'cat-meow', kind: 'cat', variants: 2, description: 'A soft meow.' },
    { id: 'amb-room', kind: 'ambience', loop: true, description: 'A quiet room.' },
  ],
};

describe('expandCues', () => {
  it('names one file per cue and variant like the masters, in cue-list order', () => {
    expect(expandCues(cueList)).toEqual([
      { name: 'n-hello', cueId: 'n-hello', kind: 'speech', loop: false },
      { name: 'cat-meow-1', cueId: 'cat-meow', kind: 'cat', loop: false },
      { name: 'cat-meow-2', cueId: 'cat-meow', kind: 'cat', loop: false },
      { name: 'amb-room', cueId: 'amb-room', kind: 'ambience', loop: true },
    ]);
  });

  it('refuses ids that could leave the folder and duplicates', () => {
    expect(() => expandCues({ cues: [{ id: '../x', kind: 'cat' }] })).toThrow(/invalid id/);
    expect(() =>
      expandCues({
        cues: [
          { id: 'a', kind: 'cat' },
          { id: 'a', kind: 'cat' },
        ],
      }),
    ).toThrow(/duplicate/);
    expect(() => expandCues({})).toThrow(/cues/);
  });
});

describe('loops', () => {
  it('pads a loop with half a second of itself, or a quarter of a short loop', () => {
    expect(loopPadSamples(30 * SAMPLE_RATE)).toBe(LOOP_PAD_SEC * SAMPLE_RATE);
    expect(loopPadSamples(1000)).toBe(250);
  });

  it('records the loop span in the index', () => {
    const [, , , room] = expandCues(cueList);
    if (!room) throw new Error('missing cue');
    expect(variantEntry(room, { samples: 30 * SAMPLE_RATE, sha256: 'h' })).toEqual({
      file: exportedName(room, 'h'),
      source: 'h',
      loopStart: 0.5,
      loopEnd: 30.5,
    });
  });

  it('wraps the loop circularly before encoding and averages stereo to mono', () => {
    const args = encodeArgs({
      input: 'in.flac',
      output: 'out.mp3',
      loop: true,
      samples: 100_000,
      channels: 2,
    });
    const graph = args[args.indexOf('-filter_complex') + 1];
    expect(graph).toContain('atrim=start_sample=76000');
    expect(graph).toContain('atrim=end_sample=24000');
    expect(graph).toContain('[pre][body][post]concat=n=3:v=0:a=1');
    expect(graph).toContain('pan=mono|c0=0.5*c0+0.5*c1');
    expect(args.slice(-3)).toEqual(['-f', 'mp3', 'out.mp3']);
    // A decode error must stop ffmpeg, before the input is opened.
    expect(args.indexOf('-xerror')).toBeGreaterThan(-1);
    expect(args.indexOf('-xerror')).toBeLessThan(args.indexOf('-i'));
  });

  it('expects the master length, plus both pads for a loop', () => {
    expect(expectedDuration({ samples: 96_000, loop: false })).toBe(2);
    expect(expectedDuration({ samples: 1_440_000, loop: true })).toBe(31);
    // A short loop is padded by a quarter of its length on each side.
    expect(expectedDuration({ samples: 40_000, loop: true })).toBe(60_000 / SAMPLE_RATE);
  });

  it('accepts encoder padding and rejects a file shorter than the master', () => {
    expect(durationProblem({ expected: 5, actual: 5 })).toBeNull();
    expect(durationProblem({ expected: 5, actual: 5 + DURATION_EXCESS_SEC })).toBeNull();
    expect(durationProblem({ expected: 5, actual: 5 - DURATION_SHORTFALL_SEC })).toBeNull();
    // A truncated master: the header says 5 s, the frames hold 2.8 s.
    expect(durationProblem({ expected: 5, actual: 2.794667 })).toBe(
      'encoded file lasts 2.795 s, expected 5.000 s',
    );
    expect(durationProblem({ expected: 5, actual: 4.99 })).not.toBeNull();
    expect(durationProblem({ expected: 5, actual: 5.2 })).not.toBeNull();
    expect(durationProblem({ expected: 5, actual: Number.NaN })).toBe('encoded duration unknown');
  });

  it('leaves a mono one-shot as it is', () => {
    const args = encodeArgs({
      input: 'in.flac',
      output: 'out.mp3',
      loop: false,
      samples: 100,
      channels: 1,
    });
    expect(args[args.indexOf('-filter_complex') + 1]).toBe('[0:a]anull[out]');
    expect(() =>
      encodeArgs({ input: 'in.flac', output: 'o.mp3', loop: false, samples: 1, channels: 6 }),
    ).toThrow(/channels/);
  });
});

describe('exportedName', () => {
  const [hello, , , room] = expandCues(cueList);
  if (!hello || !room) throw new Error('missing cue');

  it('versions the file name by what shapes the file', () => {
    expect(exportedName(hello, 'a')).toMatch(/^n-hello\.[0-9a-f]{12}\.mp3$/);
    // Deterministic, so an unchanged master keeps its file.
    expect(exportedName(hello, 'a')).toBe(exportedName(hello, 'a'));
    // A new master, or the same master looping, gets a new name and never
    // overwrites the file the current index uses.
    expect(exportedName(hello, 'b')).not.toBe(exportedName(hello, 'a'));
    expect(exportedName({ ...hello, loop: true }, 'a')).not.toBe(exportedName(hello, 'a'));
    expect(exportedName(room, 'a').startsWith('amb-room.')).toBe(true);
  });
});

describe('index', () => {
  const files = expandCues(cueList);
  const variants = new Map([
    ['cat-meow-2', { file: 'cat-meow-2.mp3', source: 'b' }],
    ['n-hello', { file: 'n-hello.mp3', source: 'a' }],
  ]);
  const index = buildIndex(files, variants);

  it('lists exported cues in cue-list order and leaves out cues without files', () => {
    expect(index).toEqual({
      version: 1,
      format: 'mp3',
      recipe: RECIPE,
      cues: {
        'n-hello': { kind: 'speech', loop: false, variants: [variants.get('n-hello')] },
        'cat-meow': { kind: 'cat', loop: false, variants: [variants.get('cat-meow-2')] },
      },
    });
    expect(renderIndex(index)).toBe(`${JSON.stringify(index, null, 2)}\n`);
  });

  it('keeps a file only when it exists and its master and recipe are unchanged', () => {
    const [, meow1, meow2] = files;
    if (!meow1 || !meow2) throw new Error('missing cue');
    const base = {
      outputExists: true,
      previousIndex: index,
      file: meow2,
      entry: { file: 'cat-meow-2.mp3', source: 'b' },
    };
    expect(isUpToDate(base)).toBe(true);
    expect(isUpToDate({ ...base, outputExists: false })).toBe(false);
    expect(isUpToDate({ ...base, entry: { ...base.entry, source: 'changed' } })).toBe(false);
    expect(
      isUpToDate({ ...base, file: meow1, entry: { file: 'cat-meow-1.mp3', source: 'b' } }),
    ).toBe(false);
    expect(isUpToDate({ ...base, previousIndex: { ...index, recipe: 'older' } })).toBe(false);
    expect(isUpToDate({ ...base, previousIndex: null })).toBe(false);
  });

  it('encodes again when only the loop flag of a cue changes', () => {
    const samples = 30 * SAMPLE_RATE;
    const asOneShot = expandCues({ cues: [{ id: 'amb-room', kind: 'ambience' }] });
    const asLoop = expandCues({ cues: [{ id: 'amb-room', kind: 'ambience', loop: true }] });
    const [oneShot] = asOneShot;
    const [loop] = asLoop;
    if (!oneShot || !loop) throw new Error('missing cue');
    const oneShotEntry = variantEntry(oneShot, { samples, sha256: 'h' });
    const loopEntry = variantEntry(loop, { samples, sha256: 'h' });
    const oneShotIndex = buildIndex(asOneShot, new Map([['amb-room', oneShotEntry]]));
    const loopIndex = buildIndex(asLoop, new Map([['amb-room', loopEntry]]));

    // Same master, same recipe: only the loop flag differs, in either direction.
    const up = { outputExists: true };
    expect(isUpToDate({ ...up, previousIndex: oneShotIndex, file: loop, entry: loopEntry })).toBe(
      false,
    );
    expect(
      isUpToDate({ ...up, previousIndex: loopIndex, file: oneShot, entry: oneShotEntry }),
    ).toBe(false);
    expect(isUpToDate({ ...up, previousIndex: loopIndex, file: loop, entry: loopEntry })).toBe(
      true,
    );
    // A loop span that no longer matches (e.g. a hand-edited index) is not trusted either.
    expect(
      isUpToDate({
        ...up,
        previousIndex: loopIndex,
        file: loop,
        entry: { ...loopEntry, loopEnd: 31 },
      }),
    ).toBe(false);
  });
});

describe('filesToRemove', () => {
  it('removes every versioned file the new index does not list, and nothing else', () => {
    const previousIndex = { cues: { a: { variants: [{ file: 'a.0123456789ab.mp3' }] } } };
    const present = [
      'a.0123456789ab.mp3',
      'a.fedcba987654.mp3',
      'b-2.111111111111.mp3',
      'a.mp3',
      'a.0123456789AB.mp3',
      'notes.txt',
      'song.mp3',
    ];
    expect(
      filesToRemove({ present, previousIndex, keep: new Set(['a.0123456789ab.mp3']) }),
    ).toEqual(['a.fedcba987654.mp3', 'b-2.111111111111.mp3']);
  });

  it('keeps a file whose name the export can never produce', () => {
    expect(
      filesToRemove({
        present: [
          'draft_mix.0123456789ab.mp3',
          'Cat-Yawn.0123456789ab.mp3',
          'my song.0123456789ab.mp3',
          'cat-yawn-2.0123456789ab.mp3',
        ],
        previousIndex: null,
        keep: new Set(),
      }),
    ).toEqual(['cat-yawn-2.0123456789ab.mp3']);
  });

  it('removes a pruned cue’s file left behind when the pruning run died after replacing the index', () => {
    // The --prune run replaced the index (which no longer lists `gone`) and
    // died before removing gone's file; `gone` is not in the cue list either.
    const indexAfterPrune = { cues: { a: { variants: [{ file: 'a.0123456789ab.mp3' }] } } };
    expect(
      filesToRemove({
        present: ['index.json', 'a.0123456789ab.mp3', 'gone.333333333333.mp3'],
        previousIndex: indexAfterPrune,
        keep: new Set(['a.0123456789ab.mp3']),
      }),
    ).toEqual(['gone.333333333333.mp3']);
  });

  const previousIndex = {
    recipe: RECIPE,
    cues: {
      a: { loop: false, variants: [{ file: 'a.mp3' }, { file: 'gone.mp3' }] },
      b: { loop: false, variants: [{ file: '../escape.mp3' }] },
    },
  };

  it('removes only files the previous index recorded and leftover work files of ours', () => {
    const present = [
      'a.mp3',
      'gone.mp3',
      'music.mp3',
      'index.json',
      'notes.txt',
      '.tmp-gone.mp3',
      '.tmp-new.mp3',
      '.tmp-other.mp3',
      '.tmp-index.json',
    ];
    const keep = new Set(['a.mp3', 'new.mp3']);
    expect(filesToRemove({ present, previousIndex, keep })).toEqual([
      'gone.mp3',
      '.tmp-gone.mp3',
      '.tmp-new.mp3',
      '.tmp-index.json',
    ]);
  });

  it('removes the unversioned files of an older index once versioned ones replace them', () => {
    const older = { recipe: RECIPE, cues: { a: { loop: false, variants: [{ file: 'a.mp3' }] } } };
    const versioned = 'a.0123456789ab.mp3';
    expect(
      filesToRemove({
        present: ['a.mp3', versioned],
        previousIndex: older,
        keep: new Set([versioned]),
      }),
    ).toEqual(['a.mp3']);
  });

  it('removes no unrelated file when there is no previous index', () => {
    expect(
      filesToRemove({ present: ['x.mp3', 'y.mp3'], previousIndex: null, keep: new Set() }),
    ).toEqual([]);
  });
});

describe('parseManifest', () => {
  it('reads the entries by id', () => {
    const entries = parseManifest(
      JSON.stringify({ entries: [{ id: 'a', open: true }, { id: 'b' }] }),
    );
    expect([...entries.keys()]).toEqual(['a', 'b']);
    expect(entries.get('a')).toEqual({ id: 'a', open: true });
    expect(parseManifest('{"entries":[]}').size).toBe(0);
  });

  it.each([
    ['a missing file', null, /missing/],
    ['broken JSON', '{"entries": [', /not valid JSON/],
    ['no entries', '{"cueList": {}}', /"entries" array/],
    ['entries that are not a list', '{"entries": {}}', /"entries" array/],
    ['an array', '[]', /"entries" array/],
    ['an entry without id', '{"entries": [{"id": "a"}, {}]}', /entry 1 has no id/],
    ['a duplicate entry', '{"entries": [{"id": "a"}, {"id": "a"}]}', /duplicate entry a/],
  ])('stops on %s instead of treating it as empty', (_name, text, error) => {
    expect(() => parseManifest(text)).toThrow(error);
  });
});

describe('checkoutProblem', () => {
  const gameTop = '/work/game';

  it('accepts a masters checkout of its own, inside the game folder or elsewhere', () => {
    expect(checkoutProblem({ top: '/work/game/sound/audio', gameTop })).toBeNull();
    expect(checkoutProblem({ top: '/elsewhere/audio', gameTop })).toBeNull();
    expect(checkoutProblem({ top: '/work/gamesounds', gameTop })).toBeNull();
    expect(checkoutProblem({ top: '/elsewhere/audio', gameTop: null })).toBeNull();
  });

  it('refuses a masters folder that only resolves to the game repository or one around it', () => {
    expect(checkoutProblem({ top: gameTop, gameTop })).toMatch(/game repository/);
    expect(checkoutProblem({ top: '/work', gameTop })).toMatch(/holds the game repository/);
  });
});

describe('pool', () => {
  it('starts nothing after a failure and rejects only once the running tasks settled', async () => {
    const started = [];
    const finished = [];
    const run = pool([1, 2, 3, 4, 5], 2, async (n) => {
      started.push(n);
      await new Promise((resolve) => setTimeout(resolve, n === 1 ? 1 : 20));
      if (n === 1) throw new Error('encode failed');
      finished.push(n);
    });
    await expect(run).rejects.toThrow('encode failed');
    // Task 2 was running when task 1 failed: the pool waited for it.
    expect(finished).toEqual([2]);
    expect(started).toEqual([1, 2]);
  });

  it('runs every item when nothing fails', async () => {
    const done = [];
    await pool([1, 2, 3], 2, async (n) => {
      done.push(n);
    });
    expect(done.toSorted((a, b) => a - b)).toEqual([1, 2, 3]);
  });
});

describe('approval', () => {
  it('names git object ids like git does', () => {
    expect(gitBlobId(Buffer.from(''))).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
    expect(gitBlobId(Buffer.from('hello\n'))).toBe('ce013625030ba8dba906f756967f9e9ca394464a');
    expect(gitBlobId(Buffer.from(''), 'sha256')).toHaveLength(64);
  });

  it('reads the committed blobs from git ls-tree', () => {
    const out =
      '100644 blob 1111111111111111111111111111111111111111\tamb-day.flac\0' +
      '040000 tree 2222222222222222222222222222222222222222\tsub\0' +
      '100644 blob 3333333333333333333333333333333333333333\tmanifest.json\0';
    expect(parseLsTree(out)).toEqual(
      new Map([
        ['amb-day.flac', '1111111111111111111111111111111111111111'],
        ['manifest.json', '3333333333333333333333333333333333333333'],
      ]),
    );
  });

  it('exports a current, committed master and nothing else', () => {
    const accepted = { status: 'current', committed: true, open: false };
    expect(approval(accepted)).toEqual({ accepted: true, note: null });
    expect(approval({ ...accepted, committed: false })).toMatchObject({
      accepted: false,
      why: expect.stringMatching(/not committed/),
    });
    expect(approval({ ...accepted, status: 'stale', changed: ['text'] })).toEqual({
      accepted: false,
      why: 'stale (changed: text)',
    });
    expect(approval({ ...accepted, status: 'exhausted', reason: 'all 3 takes unusable' })).toEqual({
      accepted: false,
      why: 'exhausted (all 3 takes unusable)',
    });
    expect(approval({ ...accepted, status: 'unknown', reason: 'no manifest entry' })).toEqual({
      accepted: false,
      why: 'unknown (no manifest entry)',
    });
    // An uncommitted new take that is still open stays out.
    expect(approval({ ...accepted, committed: false, open: true }).accepted).toBe(false);
  });

  it('exports a committed master flagged open, with a note', () => {
    expect(approval({ status: 'current', committed: true, open: true })).toEqual({
      accepted: true,
      note: expect.stringMatching(/open/),
    });
  });
});

describe('verifiedCopy', () => {
  it('keeps the checked bytes even when the master is replaced afterwards', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'export-test-'));
    try {
      const master = path.join(dir, 'cat-meow-1.flac');
      await writeFile(master, 'accepted take');
      const checked = await readFile(master);
      const work = await mkdtemp(path.join(dir, 'work-'));
      const copy = await verifiedCopy(work, path.basename(master), checked);
      // The generator replaces the master after it was hashed and accepted.
      await writeFile(master, 'new, unaccepted take');
      expect(path.basename(copy)).toBe('cat-meow-1.flac');
      expect(path.dirname(copy)).toBe(work);
      expect(await readFile(copy, 'utf8')).toBe('accepted take');
      expect((await stat(copy)).mode & 0o777).toBe(0o600);
      // Never overwrites a file already there.
      await expect(verifiedCopy(work, 'cat-meow-1.flac', checked)).rejects.toThrow('EEXIST');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('masterToProbe', () => {
  it('probes the master in place in a dry run, writing nothing', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'export-probe-'));
    try {
      const master = path.join(dir, 'cat-meow-1.flac');
      await writeFile(master, 'checked');
      expect(await masterToProbe(null, master, new Uint8Array([1]))).toBe(master);
      expect(await readdir(dir)).toEqual(['cat-meow-1.flac']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('probes a verified copy of the checked bytes in a real run', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'export-probe-'));
    try {
      const work = path.join(dir, 'work');
      await mkdir(work);
      const master = path.join(dir, 'cat-meow-1.flac');
      await writeFile(master, 'replaced meanwhile');
      const copy = await masterToProbe(work, master, new TextEncoder().encode('checked'));
      expect(copy).toBe(path.join(work, 'cat-meow-1.flac'));
      expect(await readFile(copy, 'utf8')).toBe('checked');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('checkSettings', () => {
  const settings = {
    narrator: { voiceId: 'v1', model: 'm1', languageCode: 'pl' },
    helenka: { voiceId: 'v2', model: 'm1', languageCode: 'pl' },
    effects: { model: 'fx' },
    master: { format: 'flac', sampleRate: SAMPLE_RATE },
  };
  const voiced = expandGenerationCues({
    cues: [
      ...cueList.cues,
      {
        id: 'hum-hm',
        kind: 'human',
        description: 'A puzzled hum.',
        voice: 'helenka',
        performance: 'hmm?',
      },
    ],
  });

  it('accepts complete settings', () => {
    expect(() => checkSettings(settings, voiced)).not.toThrow();
  });

  it('refuses empty or broken settings instead of marking every master stale', () => {
    expect(() => checkSettings({}, voiced)).toThrow(/settings/);
    expect(() => checkSettings(null, voiced)).toThrow(/not an object/);
    expect(() => checkSettings({ ...settings, master: { sampleRate: 44100 } }, voiced)).toThrow(
      /sampleRate/,
    );
    expect(() =>
      checkSettings(
        { ...settings, narrator: { voiceId: 'v1', model: '', languageCode: 'pl' } },
        voiced,
      ),
    ).toThrow(/narrator has no model/);
    expect(() => checkSettings({ ...settings, effects: {} }, voiced)).toThrow(/effects/);
  });

  it('refuses settings without a voice a cue names', () => {
    const { helenka: _, ...withoutVoice } = settings;
    expect(() => checkSettings(withoutVoice, voiced)).toThrow(/helenka/);
  });
});

describe('parsePreviousIndex', () => {
  it('reads no index as none and a valid one as it is', () => {
    expect(parsePreviousIndex(null, 'index.json')).toBeNull();
    const index = { version: 1, cues: { a: { variants: [{ file: 'a.0123456789ab.mp3' }] } } };
    expect(parsePreviousIndex(JSON.stringify(index), 'index.json')).toEqual(index);
  });

  it('stops on an index it cannot parse or that is not an index', () => {
    expect(() => parsePreviousIndex('{', 'index.json')).toThrow(/index.json is not valid JSON/);
    expect(() => parsePreviousIndex('[]', 'index.json')).toThrow(/no "cues"/);
    expect(() => parsePreviousIndex('{"cues":{"a":{}}}', 'index.json')).toThrow(/cue a/);
    expect(() => parsePreviousIndex('{"cues":{"a":{"variants":[{}]}}}', 'index.json')).toThrow(
      /cue a/,
    );
  });
});

/** One variant entry of an index. */
const v = (/** @type {string} */ name, /** @type {string} */ hash = '0123456789ab') => ({
  file: `${name}.${hash}.mp3`,
});

describe('shrink guard', () => {
  const previous = {
    cues: {
      'cat-meow': { variants: [v('cat-meow-1'), v('cat-meow-2')] },
      'amb-room': { variants: [v('amb-room')] },
    },
  };

  it('names a variant by its file without the version hash', () => {
    expect(variantName('cat-meow-2.0123456789ab.mp3')).toBe('cat-meow-2');
    expect(variantName('cat-meow-2.mp3')).toBe('cat-meow-2');
  });

  it('finds nothing lost when the index grows or a take is replaced', () => {
    const next = {
      cues: {
        'cat-meow': {
          variants: [v('cat-meow-1', 'aaaaaaaaaaaa'), v('cat-meow-2'), v('cat-meow-3')],
        },
        'amb-room': { variants: [v('amb-room', 'bbbbbbbbbbbb')] },
        'n-hello': { variants: [v('n-hello')] },
      },
    };
    expect(indexLosses(previous, next)).toEqual([]);
    expect(indexLosses(null, next)).toEqual([]);
  });

  it('lists every dropped cue and variant', () => {
    const next = { cues: { 'cat-meow': { variants: [v('cat-meow-2')] } } };
    expect(indexLosses(previous, next)).toEqual([
      { cue: 'cat-meow', variant: 'cat-meow-1' },
      { cue: 'amb-room', variant: null },
    ]);
    expect(indexLosses(previous, { cues: {} })).toEqual([
      { cue: 'cat-meow', variant: null },
      { cue: 'amb-room', variant: null },
    ]);
  });

  it('counts a single take as variant 1 when a cue grows to several', () => {
    const one = { cues: { 'cat-yawn': { variants: [v('cat-yawn')] } } };
    const two = {
      cues: { 'cat-yawn': { variants: [v('cat-yawn-1', 'cccccccccccc'), v('cat-yawn-2')] } },
    };
    expect(indexLosses(one, two)).toEqual([]);
    // The reverse still loses variant 2.
    expect(indexLosses(two, one)).toEqual([{ cue: 'cat-yawn', variant: 'cat-yawn-2' }]);
    // A cue whose own id ends in a number is matched by the whole id only.
    const numbered = { cues: { 'n-line-2': { variants: [v('n-line-2')] } } };
    expect(
      indexLosses(numbered, {
        cues: { 'n-line-2': { variants: [v('n-line-2-1'), v('n-line-2-2')] } },
      }),
    ).toEqual([]);
    expect(indexLosses({ cues: { 'cat-yawn': { variants: [v('cat-yawn-2')] } } }, one)).toEqual([
      { cue: 'cat-yawn', variant: 'cat-yawn-2' },
    ]);
  });

  it('counts an older unversioned file as the same variant', () => {
    const old = { cues: { a: { variants: [{ file: 'a.mp3' }] } } };
    expect(indexLosses(old, { cues: { a: { variants: [v('a')] } } })).toEqual([]);
  });
});

/** An owner-file writer that fails like a full disk. */
async function full() {
  throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
}

describe('output folder lock', () => {
  it('lets one run hold the lock, refuses a second and frees it on release', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'export-lock-'));
    try {
      const lock = await acquireLock(dir);
      expect(path.basename(lock)).toBe(LOCK_NAME);
      const owner = JSON.parse(await readFile(path.join(lock, 'owner.json'), 'utf8'));
      expect(owner.pid).toBe(process.pid);
      await expect(acquireLock(dir)).rejects.toThrow(/the output folder is locked/);
      await releaseLock(lock);
      await releaseLock(await acquireLock(dir));
      expect(await readdir(dir)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('never takes over an existing lock, and names its path, process and whether it runs', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'export-lock-'));
    try {
      const lockDir = path.join(dir, LOCK_NAME);
      await mkdir(lockDir);
      // No owner yet: a run that is just starting, or a damaged lock.
      await expect(acquireLock(dir, () => false)).rejects.toThrow(/no process id recorded/);
      await writeFile(path.join(lockDir, 'owner.json'), JSON.stringify({ pid: 999_999 }));
      await expect(acquireLock(dir, () => true)).rejects.toThrow(/process 999999, still running/);
      // A dead owner is reported, not taken over: the lock stays as it was.
      await expect(acquireLock(dir, () => false)).rejects.toThrow(
        /process 999999, no longer running/,
      );
      await expect(acquireLock(dir, () => false)).rejects.toThrow(lockDir);
      await expect(acquireLock(dir, () => false)).rejects.toThrow(/must be deleted by hand/);
      expect(await readdir(dir)).toEqual([LOCK_NAME]);
      const owner = JSON.parse(await readFile(path.join(lockDir, 'owner.json'), 'utf8'));
      expect(owner.pid).toBe(999_999);
      // Deleted by hand, the next run takes it.
      await rm(lockDir, { recursive: true });
      await releaseLock(await acquireLock(dir));
      expect(await readdir(dir)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('is released when the locked task ends, also with an error', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'export-lock-'));
    try {
      const out = path.join(dir, 'out');
      expect(await withLock(out, async () => readdir(out))).toEqual([LOCK_NAME]);
      await expect(
        withLock(dir, async () => {
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      // The folder the first run created is gone again, and no lock is left.
      expect(await readdir(dir)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('stays behind when a run is killed by a signal', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'export-lock-'));
    try {
      const moduleUrl = new URL('./export.mjs', import.meta.url).href;
      // A child holds the lock with a task that never ends, then is killed.
      const child = spawn(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `const { withLock } = await import(${JSON.stringify(moduleUrl)});
           await withLock(${JSON.stringify(dir)}, () => {
             process.stdout.write('locked\\n');
             return new Promise(() => setInterval(() => {}, 1000));
           });`,
        ],
        { stdio: ['ignore', 'pipe', 'inherit'] },
      );
      const exited = new Promise((resolve) => {
        child.on('exit', (code, signal) => resolve(signal));
      });
      await new Promise((resolve, reject) => {
        child.stdout.on('data', (d) => {
          if (String(d).includes('locked')) resolve(undefined);
        });
        child.on('exit', () => reject(new Error('child exited before locking')));
      });
      child.kill('SIGINT');
      // No handler catches the signal: the run dies and its lock stays.
      expect(await exited).toBe('SIGINT');
      expect(await readdir(dir)).toEqual([LOCK_NAME]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('removes the folder it just created when the owner file cannot be written', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'export-lock-'));
    try {
      await expect(acquireLock(dir, () => false, full)).rejects.toThrow(/no space left/);
      expect(await readdir(dir)).toEqual([]);
      // The next run is not blocked by it.
      await releaseLock(await acquireLock(dir));
      expect(await readdir(dir)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('is never removed by the cleanup', () => {
    const previousIndex = { cues: { a: { variants: [{ file: 'a.0123456789ab.mp3' }] } } };
    expect(
      filesToRemove({
        present: [LOCK_NAME, 'a.0123456789ab.mp3', `.tmp-${LOCK_NAME}`],
        previousIndex,
        keep: new Set(),
      }),
    ).toEqual(['a.0123456789ab.mp3']);
  });
});

describe('reusing exported files', () => {
  const original = new TextEncoder().encode('the encoded take');
  const recorded = sha256Hex(original);
  const previousIndex = {
    cues: {
      'cat-yawn': {
        loop: false,
        variants: [
          { file: 'cat-yawn.0123456789ab.mp3', source: 'a'.repeat(64), fileSha256: recorded },
        ],
      },
      old: { loop: false, variants: [{ file: 'old.0123456789ab.mp3', source: 'b'.repeat(64) }] },
    },
  };

  it('reads the hash the previous index records for an exported file', () => {
    expect(recordedFileHash(previousIndex, 'cat-yawn.0123456789ab.mp3')).toBe(recorded);
    expect(recordedFileHash(previousIndex, 'old.0123456789ab.mp3')).toBeNull();
    expect(recordedFileHash(previousIndex, 'other.0123456789ab.mp3')).toBeNull();
    expect(recordedFileHash(null, 'cat-yawn.0123456789ab.mp3')).toBeNull();
  });

  it('keeps an intact file and encodes again one replaced by another recording', () => {
    expect(contentProblem({ actual: sha256Hex(original), recorded })).toBeNull();
    // Another recording of the same length under the export's name: its
    // duration fits, but its bytes do not hash to what the index records.
    const swapped = new TextEncoder().encode('another take, same length');
    expect(contentProblem({ actual: sha256Hex(swapped), recorded })).toMatch(
      /does not match the hash/,
    );
  });

  it('encodes again a file the previous index records no hash for', () => {
    expect(contentProblem({ actual: sha256Hex(original), recorded: null })).toMatch(
      /records no hash/,
    );
  });

  it('keeps only the files that check out and encodes the others again, in order', async () => {
    const items = ['a', 'b', 'c', 'd'];
    const { keep, rebuild } = await checkReusable(
      items,
      async (name) => (name === 'b' || name === 'd' ? `${name} is short` : null),
      2,
    );
    expect(keep).toEqual(['a', 'c']);
    expect(rebuild).toEqual([
      { item: 'b', problem: 'b is short' },
      { item: 'd', problem: 'd is short' },
    ]);
  });
});

describe('output folder outside the private audio checkout', () => {
  it('refuses an output folder in the checkout, directly or through a symlink', async () => {
    const dir = await realpath(await mkdtemp(path.join(tmpdir(), 'export-out-')));
    try {
      const checkout = path.join(dir, 'audio');
      await mkdir(path.join(checkout, 'preview-1'), { recursive: true });
      await mkdir(path.join(dir, 'game'));
      await symlink(checkout, path.join(dir, 'game', 'link'));
      await symlink(path.join(checkout, 'later'), path.join(dir, 'game', 'dangling'));
      const problemOf = async (/** @type {string} */ out) =>
        outProblem({ out: await resolveReal(out), checkout });
      expect(await problemOf(checkout)).toMatch(/inside the private audio checkout/);
      expect(await problemOf(path.join(checkout, 'preview-1'))).toMatch(/inside/);
      expect(await problemOf(path.join(checkout, 'new', 'out'))).toMatch(/inside/);
      expect(await problemOf(path.join(dir, 'game', 'link', 'out'))).toMatch(/inside/);
      expect(await problemOf(path.join(dir, 'game', 'dangling'))).toMatch(/inside/);
      expect(await problemOf(path.join(dir, 'game', 'public', 'audio'))).toBeNull();
      // A sibling whose name only starts like the checkout is outside it.
      expect(await problemOf(`${checkout}-copy`)).toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('working folder', () => {
  it('writes the new index through a fresh folder, never through a planted symlink', async () => {
    const dir = await realpath(await mkdtemp(path.join(tmpdir(), 'export-work-')));
    try {
      const out = path.join(dir, 'out');
      const outside = path.join(dir, 'outside.txt');
      await mkdir(out);
      await writeFile(outside, 'untouched\n');
      // Symlinks under the names a write could use: the target, and the
      // predictable work file names older runs used.
      await symlink(outside, path.join(out, '.tmp-index.json'));
      await symlink(outside, path.join(out, 'index.json'));
      const work = await makeWorkDir(out);
      expect(path.dirname(work)).toBe(out);
      expect(path.basename(work).startsWith(WORK_PREFIX)).toBe(true);
      expect(await makeWorkDir(out)).not.toBe(work);
      await replaceFile(work, path.join(out, 'index.json'), '{"cues":{}}\n');
      expect(await readFile(outside, 'utf8')).toBe('untouched\n');
      expect((await lstat(path.join(out, 'index.json'))).isFile()).toBe(true);
      expect(await readFile(path.join(out, 'index.json'), 'utf8')).toBe('{"cues":{}}\n');
      expect(await readdir(work)).toEqual([WORK_MARKER]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('removes working folders left by killed runs, and only those it provably made', async () => {
    const dir = await realpath(await mkdtemp(path.join(tmpdir(), 'export-work-')));
    try {
      const out = path.join(dir, 'out');
      const elsewhere = path.join(dir, 'elsewhere');
      await mkdir(out);
      await mkdir(elsewhere);
      // A valid marker behind the symlink: the symlink is still not followed.
      await writeFile(
        path.join(elsewhere, WORK_MARKER),
        JSON.stringify({ tool: 'sound-export', pid: 1 }),
      );
      const leftover = await makeWorkDir(out);
      await writeFile(path.join(leftover, 'cat-yawn.0123456789ab.mp3'), 'half');
      // Not provably the export's: all left alone.
      await symlink(elsewhere, path.join(out, `${WORK_PREFIX}link`));
      await writeFile(path.join(out, `${WORK_PREFIX}file`), 'x');
      await mkdir(path.join(out, `${WORK_PREFIX}backup`));
      await writeFile(path.join(out, `${WORK_PREFIX}backup`, 'keep.mp3'), 'x');
      await mkdir(path.join(out, `${WORK_PREFIX}bad`));
      await writeFile(path.join(out, `${WORK_PREFIX}bad`, WORK_MARKER), '{"pid":1}');
      await mkdir(path.join(out, `${WORK_PREFIX}linked`));
      await symlink(
        path.join(leftover, WORK_MARKER),
        path.join(out, `${WORK_PREFIX}linked`, WORK_MARKER),
      );
      await writeFile(path.join(out, 'a.0123456789ab.mp3'), 'x');
      const { removed, ignored } = await removeLeftoverWorkDirs(out);
      expect(removed).toEqual([path.basename(leftover)]);
      expect(ignored).toEqual(
        ['backup', 'bad', 'file', 'link', 'linked'].map((n) => `${WORK_PREFIX}${n}`),
      );
      expect((await readdir(out)).sort()).toEqual(
        [
          'a.0123456789ab.mp3',
          ...['backup', 'bad', 'file', 'link', 'linked'].map((n) => `${WORK_PREFIX}${n}`),
        ].sort(),
      );
      expect(await readdir(path.join(out, `${WORK_PREFIX}backup`))).toEqual(['keep.mp3']);
      // Never taken for output by the cleanup of exported files.
      const previousIndex = { cues: { a: { variants: [{ file: 'a.0123456789ab.mp3' }] } } };
      expect(
        filesToRemove({
          present: [path.basename(leftover), 'a.0123456789ab.mp3'],
          previousIndex,
          keep: new Set(['a.0123456789ab.mp3']),
        }),
      ).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('marks its working folder at once, and removes it if the marker cannot be written', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'export-work-'));
    try {
      const work = await makeWorkDir(dir);
      const marker = JSON.parse(await readFile(path.join(work, WORK_MARKER), 'utf8'));
      expect(marker).toEqual({ tool: 'sound-export', pid: process.pid });
      await rm(work, { recursive: true });
      await expect(makeWorkDir(dir, full)).rejects.toThrow(/no space left/);
      expect(await readdir(dir)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('uses the names the game build guards against', () => {
    expect(LOCK_NAME).toBe(EXPORT_LOCK_NAME);
    expect(WORK_PREFIX).toBe(EXPORT_WORK_PREFIX);
    // The build checks each file's version the way the export names it.
    const sha = 'ab'.repeat(32);
    for (const loop of [false, true]) {
      const file = { name: 'cat-yawn', cueId: 'cat-yawn', kind: 'cat', loop };
      expect(exportedName(file, sha)).toBe(`cat-yawn.${audioFileVersion(RECIPE, loop, sha)}.mp3`);
    }
  });
});

describe('an export without cues', () => {
  it('never writes an index: fails without --prune, or with nothing to clear', () => {
    expect(
      emptyExport({ cues: 0, prune: false, hasPreviousIndex: false, hasExportFiles: false }),
    ).toBe('fail');
    expect(
      emptyExport({ cues: 0, prune: false, hasPreviousIndex: true, hasExportFiles: true }),
    ).toBe('fail');
    expect(
      emptyExport({ cues: 0, prune: true, hasPreviousIndex: false, hasExportFiles: false }),
    ).toBe('fail');
  });

  it('clears the index and the files when --prune drops the last cue', () => {
    expect(
      emptyExport({ cues: 0, prune: true, hasPreviousIndex: true, hasExportFiles: true }),
    ).toBe('clear');
    // A clearing run interrupted after removing the index: re-running it
    // removes the files it left.
    expect(
      emptyExport({ cues: 0, prune: true, hasPreviousIndex: false, hasExportFiles: true }),
    ).toBe('clear');
  });

  it('exports as usual with at least one cue', () => {
    expect(
      emptyExport({ cues: 1, prune: false, hasPreviousIndex: false, hasExportFiles: false }),
    ).toBe('export');
    expect(
      emptyExport({ cues: 3, prune: true, hasPreviousIndex: true, hasExportFiles: true }),
    ).toBe('export');
  });
});

describe('clearing the output when no cue is left', () => {
  it('also removes the export’s own leftover working folder, so the build is not blocked', async () => {
    const out = await realpath(await mkdtemp(path.join(tmpdir(), 'export-clear-')));
    try {
      const leftover = await makeWorkDir(out);
      await writeFile(path.join(leftover, 'cat-yawn.0123456789ab.mp3'), 'half');
      await mkdir(path.join(out, `${WORK_PREFIX}backup`));
      await writeFile(path.join(out, 'index.json'), '{}');
      await writeFile(path.join(out, 'a.0123456789ab.mp3'), 'x');
      await writeFile(path.join(out, 'notes.txt'), 'x');
      await clearOutput({ outDir: out, hadIndex: true, stale: ['a.0123456789ab.mp3'] });
      // Only what is not the export's stays: a folder without its marker and
      // an unrelated file.
      expect((await readdir(out)).sort()).toEqual([`${WORK_PREFIX}backup`, 'notes.txt']);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  });
});

/**
 * Whether the generator accepts `id` as a cue id.
 * @param {string} id
 */
function generatorAccepts(id) {
  try {
    expandGenerationCues({ cues: [{ id, kind: 'object', description: 'a soft sound' }] });
    return true;
  } catch {
    return false;
  }
}

describe('cue-id syntax', () => {
  const examples = [
    'cat',
    'a',
    '123',
    'cat-yawn',
    'cat-yawn-2',
    'n-hint-scared-naval',
    'draft--mix',
    '-cat',
    'cat-',
    '-',
    'Cat',
    'draft_mix',
    'cat yawn',
    '',
  ];

  it('is exactly what the generator accepts', () => {
    for (const id of examples) {
      expect([id, CUE_ID_PATTERN.test(id)]).toEqual([id, generatorAccepts(id)]);
    }
    expect(generatorAccepts('draft--mix')).toBe(false);
    expect(generatorAccepts('cat-yawn-2')).toBe(true);
  });

  it('lets the cleanup match only names the pipeline can produce', () => {
    const tail = '.0123456789ab.mp3';
    for (const id of examples) {
      expect([id, VERSIONED_NAME.test(`${id}${tail}`)]).toEqual([id, generatorAccepts(id)]);
    }
    // A variant suffix never admits an impossible name.
    expect(VERSIONED_NAME.test(`cat--2${tail}`)).toBe(false);
    expect(VERSIONED_NAME.test(`cat-${tail}`)).toBe(false);
    expect(VERSIONED_NAME.test(`cat-yawn-2${tail}`)).toBe(true);
    expect(
      filesToRemove({ present: [`draft--mix${tail}`], previousIndex: null, keep: new Set() }),
    ).toEqual([]);
  });
});

describe('an index the game build would reject', () => {
  it('uses exactly the cues the game plays', () => {
    expect([...GAME_CUES]).toEqual([...USED_CUES]);
  });

  it('is never written: an index without any cue the game plays fails', () => {
    expect(gameCueProblem(['n-hint-scared-naval', 'obj-cup'])).toMatch(
      /none of the cues the game plays/,
    );
    expect(gameCueProblem(['n-hint-scared-naval', 'cat-yawn'])).toBeNull();
    // No cue at all is the empty-export case (fail, or clear with --prune).
    expect(gameCueProblem([])).toBeNull();
  });
});

describe('replacing an exported file', () => {
  it('puts the old bytes back when the run fails after overwriting it', async () => {
    const dir = await realpath(await mkdtemp(path.join(tmpdir(), 'export-place-')));
    try {
      const out = path.join(dir, 'out');
      const work = path.join(out, `${WORK_PREFIX}test`);
      await mkdir(work, { recursive: true });
      const output = path.join(out, 'cat-yawn.0123456789ab.mp3');
      await writeFile(output, 'old take');
      await writeFile(path.join(work, 'cat-yawn.0123456789ab.mp3'), 'new take');
      await writeFile(path.join(work, 'n-new.0123456789ab.mp3'), 'brand new');
      const journal = newJournal();
      await placeFile({
        tmp: path.join(work, 'cat-yawn.0123456789ab.mp3'),
        output,
        workOut: work,
        journal,
      });
      await placeFile({
        tmp: path.join(work, 'n-new.0123456789ab.mp3'),
        output: path.join(out, 'n-new.0123456789ab.mp3'),
        workOut: work,
        journal,
      });
      expect(await readFile(output, 'utf8')).toBe('new take');
      // The run fails later: everything goes back as it was.
      expect(await rollBack(journal)).toEqual({ removed: 1, restored: 1 });
      expect(await readFile(output, 'utf8')).toBe('old take');
      expect((await readdir(out)).sort()).toEqual([
        `${WORK_PREFIX}test`,
        'cat-yawn.0123456789ab.mp3',
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('removing only regular files', () => {
  it('leaves a folder under an exported name alone in the normal cleanup', () => {
    const present = ['a.0123456789ab.mp3', 'b.0123456789ab.mp3', 'index.json'];
    expect(
      filesToRemove({
        present,
        previousIndex: null,
        keep: new Set(),
        regular: new Set(['a.0123456789ab.mp3', 'index.json']),
      }),
    ).toEqual(['a.0123456789ab.mp3']);
  });

  it('checks every entry before clearing, so the index never goes first and alone', async () => {
    const out = await realpath(await mkdtemp(path.join(tmpdir(), 'export-clear-')));
    try {
      await writeFile(path.join(out, 'index.json'), '{}');
      await writeFile(path.join(out, 'a.0123456789ab.mp3'), 'x');
      await mkdir(path.join(out, 'b.0123456789ab.mp3'));
      await expect(
        clearOutput({
          outDir: out,
          hadIndex: true,
          stale: ['a.0123456789ab.mp3', 'b.0123456789ab.mp3'],
        }),
      ).rejects.toThrow(/not regular files.*b\.0123456789ab\.mp3/);
      expect((await readdir(out)).sort()).toEqual([
        'a.0123456789ab.mp3',
        'b.0123456789ab.mp3',
        'index.json',
      ]);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  });
});

describe('cue ids that are object property names', () => {
  it('handles a cue called constructor like any other', () => {
    const files = expandCues({ cues: [{ id: 'constructor', kind: 'object' }] });
    const variants = new Map([
      ['constructor', { file: 'constructor.0123456789ab.mp3', source: 'a' }],
    ]);
    const index = buildIndex(files, variants);
    expect(Object.keys(index.cues)).toEqual(['constructor']);
    expect(JSON.parse(renderIndex(index)).cues.constructor.variants).toHaveLength(1);
  });

  it('never meets __proto__: the cue-id syntax rejects it', () => {
    expect(() => expandCues({ cues: [{ id: '__proto__', kind: 'object' }] })).toThrow(/invalid id/);
    expect(CUE_ID_PATTERN.test('__proto__')).toBe(false);
  });
});

describe('paths the export writes, replaces or removes', () => {
  it('stops on anything but a regular file at a target, the index or an indexed file', () => {
    const present = [
      'a.0123456789ab.mp3',
      'b.0123456789ab.mp3',
      'index.json',
      'c.0123456789ab.mp3',
      'x.0123456789ab.mp3',
    ];
    // b is a folder (target), c a link (listed by the previous index), x a
    // folder no index ever listed.
    const regular = new Set(['a.0123456789ab.mp3', 'index.json']);
    const previousIndex = { cues: { c: { variants: [{ file: 'c.0123456789ab.mp3' }] } } };
    expect(
      entriesInTheWay({
        present,
        regular,
        paths: [
          'a.0123456789ab.mp3',
          'b.0123456789ab.mp3',
          'index.json',
          ...recordedFiles(previousIndex),
        ],
      }),
    ).toEqual(['b.0123456789ab.mp3', 'c.0123456789ab.mp3']);
    // A folder in place of the index stops it too; absent paths are fine.
    expect(
      entriesInTheWay({
        present: ['index.json'],
        regular: new Set(),
        paths: ['index.json', 'new.0123456789ab.mp3'],
      }),
    ).toEqual(['index.json']);
  });

  it('stops a --prune of the last cue when an indexed file is now a folder', () => {
    // The previous index lists a.mp3, which is now a folder: the check (run
    // before the index is touched, also in a dry run) names it.
    const previousIndex = { cues: { a: { variants: [{ file: 'a.0123456789ab.mp3' }] } } };
    expect(
      entriesInTheWay({
        present: ['index.json', 'a.0123456789ab.mp3'],
        regular: new Set(['index.json']),
        paths: [INDEX_FILE, ...recordedFiles(previousIndex)],
      }),
    ).toEqual(['a.0123456789ab.mp3']);
  });

  it('never replaces a folder at a target path, and leaves it and its contents untouched', async () => {
    const dir = await realpath(await mkdtemp(path.join(tmpdir(), 'export-place-')));
    try {
      const out = path.join(dir, 'out');
      const work = path.join(out, `${WORK_PREFIX}test`);
      await mkdir(work, { recursive: true });
      const output = path.join(out, 'cat-yawn.0123456789ab.mp3');
      await mkdir(output);
      await writeFile(path.join(output, 'precious.txt'), 'keep me');
      await writeFile(path.join(work, 'cat-yawn.0123456789ab.mp3'), 'new take');
      const journal = newJournal();
      await expect(
        placeFile({
          tmp: path.join(work, 'cat-yawn.0123456789ab.mp3'),
          output,
          workOut: work,
          journal,
        }),
      ).rejects.toThrow(/not a regular file/);
      await rollBack(journal);
      await removeWorkDir(work);
      expect(await readFile(path.join(output, 'precious.txt'), 'utf8')).toBe('keep me');
      expect(await readdir(out)).toEqual(['cat-yawn.0123456789ab.mp3']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('removes its working folder without recursing into anything it did not write', async () => {
    const dir = await realpath(await mkdtemp(path.join(tmpdir(), 'export-work-')));
    try {
      const work = await makeWorkDir(dir);
      await writeFile(path.join(work, 'previous-a.0123456789ab.mp3'), 'old');
      await mkdir(path.join(work, 'stranger'));
      await writeFile(path.join(work, 'stranger', 'inside.txt'), 'x');
      await removeWorkDir(work);
      expect(await readdir(work)).toEqual(['stranger']);
      expect(await readdir(path.join(work, 'stranger'))).toEqual(['inside.txt']);
      const clean = await makeWorkDir(dir);
      await removeWorkDir(clean);
      expect((await readdir(dir)).includes(path.basename(clean))).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
