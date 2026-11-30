import { describe, expect, it } from 'vitest';

/**
 * The game runs on Safari 15 (iPadOS 15) and Chrome of the same age (see
 * `build.target` in vite.config.ts). The build lowers newer syntax, but not
 * newer library calls: those would throw on an older tablet. This test keeps
 * the ones those browsers lack out of the game's code (tests run in Node and
 * may use them).
 */
const SOURCES = import.meta.glob<string>(['./**/*.ts', '!./**/*.test.ts', '!./**/*.testing.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

/** Calls newer than Safari 15.0 / Chrome 94, with the Safari version that added them. */
const DENIED: readonly { readonly name: string; readonly pattern: RegExp }[] = [
  { name: 'Array/String .at() (Safari 15.4)', pattern: /\.at\(/ },
  { name: 'findLast / findLastIndex (Safari 15.4)', pattern: /\.findLast(Index)?\(/ },
  {
    name: 'toSorted / toReversed / toSpliced (Safari 16)',
    pattern: /\.to(Sorted|Reversed|Spliced)\(/,
  },
  { name: 'Array .with() (Safari 16)', pattern: /\]\.with\(|\.with\(\s*-?\d/ },
  { name: 'Object.hasOwn (Safari 15.4)', pattern: /Object\.hasOwn\(/ },
  { name: 'Object.groupBy / Map.groupBy (Safari 17.4)', pattern: /(Object|Map)\.groupBy\(/ },
  { name: 'Array.fromAsync (Safari 16.4)', pattern: /Array\.fromAsync\(/ },
  { name: 'structuredClone (Safari 15.4)', pattern: /structuredClone\(/ },
  {
    name: 'Set methods such as union (Safari 17)',
    pattern:
      /\.(union|intersection|difference|symmetricDifference|isSubsetOf|isSupersetOf|isDisjointFrom)\(/,
  },
  { name: 'Promise.withResolvers (Safari 17.4)', pattern: /Promise\.withResolvers\(/ },
  { name: 'String isWellFormed / toWellFormed (Safari 16.4)', pattern: /\.(is|to)WellFormed\(/ },
  { name: 'crypto.randomUUID (Safari 15.4)', pattern: /randomUUID\(/ },
  { name: 'BroadcastChannel (Safari 15.4)', pattern: /BroadcastChannel/ },
  { name: 'AbortSignal.timeout / any (Safari 16 / 17.4)', pattern: /AbortSignal\.(timeout|any)\(/ },
  { name: 'requestIdleCallback (not in Safari)', pattern: /requestIdleCallback/ },
];

describe('browser support', () => {
  it('finds the game sources', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(20);
    expect(Object.keys(SOURCES)).toContain('./game/story.ts');
  });

  it('uses no library call that Safari 15 or Chrome 94 lacks', () => {
    const found: string[] = [];
    for (const [file, text] of Object.entries(SOURCES)) {
      for (const [index, line] of text.split('\n').entries()) {
        // Comments may name them.
        const code = line.replace(/\/\/.*$/, '').replace(/^\s*\*.*$/, '');
        for (const { name, pattern } of DENIED) {
          if (pattern.test(code)) {
            found.push(`${file}:${index + 1}: ${name}`);
          }
        }
      }
    }
    expect(found).toEqual([]);
  });

  it('would catch them', () => {
    const sample = 'const last = list.at(-1); const sorted = list.toSorted();';
    const caught = DENIED.filter(({ pattern }) => pattern.test(sample)).map(({ name }) => name);
    expect(caught).toHaveLength(2);
  });
});
