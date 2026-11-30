import { describe, expect, it } from 'vitest';
import { PendingCompletions } from './completions';
import { InteractionCounter } from './story';

describe('plays waiting to be over', () => {
  it('reports nothing while the thing moves, then every play in order once it rests', () => {
    const pending = new PendingCompletions<string>();
    const reported: string[] = [];
    pending.add('cup', () => reported.push('first'));
    // Tapped again while it rolls: the first roll is replaced, not over.
    pending.add('cup', () => reported.push('second'));
    pending.add('yarn', () => reported.push('yarn'));
    expect(reported).toEqual([]);
    pending.rest('cup');
    expect(reported).toEqual(['first', 'second']);
    // Reported once only.
    pending.rest('cup');
    expect(reported).toEqual(['first', 'second']);
    pending.rest('yarn');
    expect(reported).toEqual(['first', 'second', 'yarn']);
  });

  it('forgets cancelled plays and everything when the room is left', () => {
    const pending = new PendingCompletions<string>();
    const reported: string[] = [];
    pending.add('sill', () => reported.push('climb'));
    pending.drop('sill');
    pending.rest('sill');
    pending.add('box', () => reported.push('box'));
    pending.clear();
    pending.rest('box');
    expect(reported).toEqual([]);
  });

  it('lets the counter count each play for the run of its own tap', () => {
    // Same run: the cup tapped at 0 and again at 1 s, at rest at 2.6 s: once.
    const counter = new InteractionCounter();
    const pending = new PendingCompletions<string>();
    const play = (thing: 'cup' | 'yarn', at: number) => {
      counter.notice(thing, at, true);
      pending.add(thing, () => {
        counter.notice(thing, now, false, at);
      });
    };
    let now = 0;
    play('cup', 0);
    play('cup', 1_000);
    expect(counter.total()).toBe(0);
    now = 2_600;
    pending.rest('cup');
    expect(counter.total()).toBe(1);
    // A later run: the yarn at 10 s and again at 12.5 s, at rest at 14 s: two.
    play('yarn', 10_000);
    play('yarn', 12_500);
    now = 14_000;
    pending.rest('yarn');
    expect(counter.total()).toBe(3);
  });
});
