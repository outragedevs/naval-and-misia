import { describe, expect, it } from 'vitest';
import { coversLoop, cueUrls, parseSoundIndex, poolEntries } from './catalog';

const BASE = '/game/audio/';

const index = {
  version: 1,
  format: 'mp3',
  recipe: 'anything',
  cues: {
    'cat-naval-meow': {
      kind: 'cat',
      loop: false,
      variants: [
        { file: 'cat-naval-meow-1.mp3', source: 'a' },
        { file: 'cat-naval-meow-2.mp3', source: 'b' },
      ],
    },
    'amb-day': {
      kind: 'ambience',
      loop: true,
      variants: [{ file: 'amb-day.mp3', loopStart: 0.5, loopEnd: 30.5 }],
    },
  },
};

describe('parseSoundIndex', () => {
  it('reads cues, resolves file URLs and keeps loop spans', () => {
    const catalog = parseSoundIndex(index, BASE);
    expect([...catalog.keys()]).toEqual(['cat-naval-meow', 'amb-day']);
    expect(catalog.get('cat-naval-meow')).toEqual({
      kind: 'cat',
      loop: false,
      variants: [
        { url: '/game/audio/cat-naval-meow-1.mp3', loop: null },
        { url: '/game/audio/cat-naval-meow-2.mp3', loop: null },
      ],
    });
    expect(catalog.get('amb-day')?.variants).toEqual([
      { url: '/game/audio/amb-day.mp3', loop: { start: 0.5, end: 30.5 } },
    ]);
  });

  it('accepts and ignores the hash of each file the export records', () => {
    const hashed = parseSoundIndex(
      {
        version: 1,
        format: 'mp3',
        cues: {
          'cat-yawn': {
            kind: 'cat',
            loop: false,
            variants: [
              {
                file: 'cat-yawn.0123456789ab.mp3',
                source: 'a'.repeat(64),
                fileSha256: 'b'.repeat(64),
              },
            ],
          },
        },
      },
      BASE,
    );
    // The game does no hashing; the variant carries only what it plays.
    expect(hashed.get('cat-yawn')?.variants).toEqual([
      { url: '/game/audio/cat-yawn.0123456789ab.mp3', loop: null },
    ]);
    expect(poolEntries(hashed, ['cat-yawn'], ['cat-yawn'])).toHaveLength(1);
    expect(poolEntries(hashed, ['cat-yawn'], ['cat-yawn-1'])).toEqual([]);
  });

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['an array', []],
    ['a string', 'index'],
    ['another version', { ...index, version: 2 }],
    ['another format', { ...index, format: 'ogg' }],
    ['cues that are not an object', { ...index, cues: [] }],
  ])('gives an empty catalog for %s', (_name, raw) => {
    expect(parseSoundIndex(raw, BASE).size).toBe(0);
  });

  it('leaves out malformed cues and variants but keeps the rest', () => {
    const catalog = parseSoundIndex(
      {
        version: 1,
        format: 'mp3',
        cues: {
          'bad-kind': { kind: 'music', loop: false, variants: [{ file: 'a.mp3' }] },
          'no-variants': { kind: 'cat', loop: false, variants: [] },
          'not-a-cue': 'x',
          mixed: {
            kind: 'object',
            loop: false,
            variants: [
              { file: '../secret.mp3' },
              { file: 'sub/dir.mp3' },
              { file: 'https://elsewhere.example/a.mp3' },
              { file: 'wrong.flac' },
              { file: 42 },
              null,
              { file: 'good-1.mp3' },
              { file: 'good-2.0123456789ab.mp3' },
              { file: 'bad.0123.mp3' },
              { file: 'bad.0123456789AB.mp3' },
              { file: 'bad.0123456789ab.ogg' },
            ],
          },
          'loop-without-span': { kind: 'cat', loop: true, variants: [{ file: 'purr.mp3' }] },
          'loop-backwards': {
            kind: 'cat',
            loop: true,
            variants: [{ file: 'purr.mp3', loopStart: 2, loopEnd: 1 }],
          },
          'loop-not-finite': {
            kind: 'cat',
            loop: true,
            variants: [{ file: 'purr.mp3', loopStart: 0, loopEnd: null }],
          },
        },
      },
      BASE,
    );
    expect([...catalog.keys()]).toEqual(['mixed']);
    expect(catalog.get('mixed')?.variants).toEqual([
      { url: '/game/audio/good-1.mp3', loop: null },
      { url: '/game/audio/good-2.0123456789ab.mp3', loop: null },
    ]);
  });
});

describe('coversLoop', () => {
  it('accepts a decoded file that holds its indexed loop span, and any one-shot', () => {
    expect(coversLoop(31, { start: 0.5, end: 30.5 })).toBe(true);
    expect(coversLoop(30.5, { start: 0.5, end: 30.5 })).toBe(true);
    expect(coversLoop(0.2, null)).toBe(true);
  });

  it('rejects a damaged loop that ends before its indexed loop end', () => {
    expect(coversLoop(15.48, { start: 0.5, end: 30.5 })).toBe(false);
    expect(coversLoop(0, { start: 0.5, end: 30.5 })).toBe(false);
  });
});

describe('poolEntries', () => {
  const catalog = parseSoundIndex(index, BASE);

  it('lists every file of the pool in pool order and skips missing cues', () => {
    expect(
      poolEntries(catalog, ['amb-day', 'missing', 'cat-naval-meow']).map((entry) => [
        entry.cue,
        entry.variant.url,
      ]),
    ).toEqual([
      ['amb-day', '/game/audio/amb-day.mp3'],
      ['cat-naval-meow', '/game/audio/cat-naval-meow-1.mp3'],
      ['cat-naval-meow', '/game/audio/cat-naval-meow-2.mp3'],
    ]);
  });

  it('is empty for an empty catalog', () => {
    expect(poolEntries(parseSoundIndex(null, BASE), ['amb-day'])).toEqual([]);
  });

  it('gives each URL once', () => {
    expect(cueUrls(catalog, ['amb-day', 'amb-day'])).toEqual(['/game/audio/amb-day.mp3']);
  });
});
