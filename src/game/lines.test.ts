import { describe, expect, it } from 'vitest';
import { LINE_RETRY, LineAsker } from './lines';
import type { StoryEffect } from './story';

/** The asks made while time passes to `until`, frame by frame: when, and whether the last. */
function asks(lines: LineAsker, from: number, until: number): { at: number; final: boolean }[] {
  const made: { at: number; final: boolean }[] = [];
  const note = (effects: readonly StoryEffect[], at: number): void => {
    for (const effect of effects) {
      if (effect.kind === 'narrator-line') {
        made.push({ at, final: effect.final === true });
      }
    }
  };
  for (let now = from; now <= until; now += 1) {
    note(lines.update(now), now);
  }
  return made;
}

describe('asking for a narrator’s line', () => {
  it('makes the last ask when a limit set between two asks is over, not at the next ask', () => {
    const lines = new LineAsker();
    lines.ask({ line: 'wake', giveUp: Infinity, waitsForAudio: true }, 0);
    expect(asks(lines, 1, 999)).toEqual([{ at: LINE_RETRY, final: false }]);
    // A touch at 1.1 s: at most 8 s more, so until 9.1 s. The asks go on
    // every half second (1 s, 1.5 s, ...) up to it.
    expect(asks(lines, 1_000, 1_100)).toEqual([{ at: 1_000, final: false }]);
    lines.limit(8_000, 1_100);
    const made = asks(lines, 1_101, 9_200);
    expect(made.filter(({ final }) => final)).toEqual([{ at: 9_100, final: true }]);
    expect(made.slice(0, -1).every(({ final }) => !final)).toBe(true);
    expect(made.at(0)).toEqual({ at: 1_500, final: false });
  });

  it('makes the last ask at once when a limit shorter than the next ask is over', () => {
    const lines = new LineAsker();
    lines.ask({ line: 'wake', giveUp: Infinity, waitsForAudio: true }, 0);
    lines.limit(120, 10);
    expect(asks(lines, 11, 200)).toEqual([{ at: 130, final: true }]);
  });

  it('never moves a give-up time later, nor the asks before it', () => {
    const lines = new LineAsker();
    lines.ask({ line: 'wake', giveUp: 700, waitsForAudio: true }, 0);
    lines.limit(8_000, 100);
    expect(asks(lines, 101, 800)).toEqual([
      { at: 500, final: false },
      { at: 700, final: true },
    ]);
  });
});
