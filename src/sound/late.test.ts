import { describe, expect, it } from 'vitest';
import {
  arrivedFileStarts,
  chainedStart,
  endsInTime,
  lateAllowance,
  LATE_LIMIT,
  levelPlan,
  ongoing,
  startLimit,
  shortenedFade,
  startPlan,
  waitsWhilePaused,
} from './late';
import { NARRATOR_FILE_WAIT, Timing } from './events';
import { GlassesTiming } from '../game/glasses';
import { PENDING_ONE_SHOT_MAX_AGE_MS } from './pending';

const maxAge = PENDING_ONE_SHOT_MAX_AGE_MS / 1000;
const oneShot = { repeat: false, loop: false, hold: false } as const;
const purr = { repeat: false, loop: true, hold: true } as const;
const steps = { repeat: true, loop: false, hold: false } as const;
const ambience = { repeat: false, loop: true, hold: false } as const;

describe('a level change of a playing voice', () => {
  const voice = { start: 10, fadeIn: 0.6, hold: 7, ramp: 0.4 };
  it('ramps to the new level and keeps the hold’s fade-out where it was', () => {
    expect(levelPlan({ ...voice, now: 12 })).toEqual({ reach: 12.4, fadeStart: 17.6 });
  });
  it('settles within the ramp also from a fade-in still under way, its fade-out unmoved', () => {
    expect(levelPlan({ ...voice, now: 10.1 })).toEqual({ reach: 10.5, fadeStart: 17.6 });
    expect(levelPlan({ ...voice, now: 10 })).toEqual({ reach: 10.4, fadeStart: 17.6 });
    // Not started yet: it fades in to the new level.
    expect(levelPlan({ ...voice, now: 9 })).toEqual({ reach: 10.6, fadeStart: 17.6 });
  });
  it('reaches the level as the fade-out starts when there is no room for the ramp', () => {
    expect(levelPlan({ ...voice, now: 17.4 })).toEqual({ reach: 17.6, fadeStart: 17.6 });
  });
  it('leaves a voice already fading out alone, and has no fade-out for an endless sound', () => {
    expect(levelPlan({ ...voice, now: 18 })).toBeNull();
    expect(levelPlan({ ...voice, hold: null, now: 12 })).toEqual({ reach: 12.4, fadeStart: null });
  });
});

describe('start plan', () => {
  it('starts a sound on its original moment, or now if that has just passed', () => {
    expect(startPlan({ due: 0.8, now: 0.3, limit: LATE_LIMIT })).toEqual({
      action: 'start',
      delay: 0.5,
    });
    expect(startPlan({ due: 0.8, now: 1.3, limit: LATE_LIMIT })).toEqual({
      action: 'start',
      delay: 0,
    });
    expect(startPlan({ due: 0.8, now: 1.31, limit: LATE_LIMIT })).toEqual({ action: 'drop' });
  });

  it('starts a yawn whose file decoded while the tab was hidden on time, not 0.7 s late', () => {
    // The cat sits at 0 s; the yawn is due at 0.7 s. Its file finishes
    // decoding while the tab is hidden, and the tab returns at 1 s: it starts
    // now (0.3 s late), not 0.7 s after the stopped audio clock's old start
    // time (1.7 s), and it would be dropped after 1.2 s.
    expect(startPlan({ due: 0.7, now: 1, limit: LATE_LIMIT })).toEqual({
      action: 'start',
      delay: 0,
    });
    expect(startPlan({ due: 0.7, now: 1.21, limit: LATE_LIMIT })).toEqual({ action: 'drop' });
  });

  it('re-plans a purr scheduled 0.8 s ahead after the tab was hidden for 0.7 s', () => {
    const plan = startPlan({ due: 0.8, now: 0.7, limit: LATE_LIMIT });
    expect(plan.action).toBe('start');
    expect(plan.action === 'start' && plan.delay).toBeCloseTo(0.1, 9);
  });

  it('never drops footsteps or an endless loop', () => {
    const limit = startLimit({ ...steps, queued: false, delay: 0 });
    expect(limit).toBe(Infinity);
    expect(startLimit({ ...ambience, queued: true, delay: 0 })).toBe(Infinity);
    expect(startPlan({ due: 0, now: 600, limit })).toEqual({ action: 'start', delay: 0 });
  });
});

describe('start limit', () => {
  it('gives a one-shot and a held loop the late limit', () => {
    expect(startLimit({ ...oneShot, queued: false, delay: 0 })).toBe(LATE_LIMIT);
    expect(startLimit({ ...purr, queued: false, delay: 0.8 })).toBe(LATE_LIMIT);
  });

  it('gives a queued tap a second after the tap, a queued delayed sound the late limit', () => {
    expect(startLimit({ ...oneShot, queued: true, delay: 0 })).toBe(maxAge);
    expect(startLimit({ ...oneShot, queued: true, delay: 0.7 })).toBe(LATE_LIMIT);
    expect(startLimit({ ...purr, queued: true, delay: 0.8 })).toBe(LATE_LIMIT);
    expect(lateAllowance(0.3)).toBeCloseTo(0.7, 9);
  });
});

describe('paused audio', () => {
  it('holds a one-shot or a held loop back while audio is paused', () => {
    expect(waitsWhilePaused(oneShot, true)).toBe(true);
    expect(waitsWhilePaused(purr, true)).toBe(true);
    expect(waitsWhilePaused(oneShot, false)).toBe(false);
  });

  it('schedules footsteps and endless loops while paused; they pause with everything else', () => {
    expect(waitsWhilePaused(steps, true)).toBe(false);
    expect(waitsWhilePaused(ambience, true)).toBe(false);
    expect(ongoing(steps) && ongoing(ambience) && !ongoing(purr) && !ongoing(oneShot)).toBe(true);
  });
});

describe('footsteps chain', () => {
  it('schedules the next file right where the current one ends, ahead of time', () => {
    // A file started at 10 s that lasts 1.2 s: its successor is scheduled now
    // for 11.2 s, not when the first one's ended event arrives.
    expect(chainedStart(10, 11.2)).toEqual({ at: 11.2, ahead: true });
  });

  it('starts at once when the previous file has already ended', () => {
    // The successor's file arrived late: no gap is left open, it starts now.
    expect(chainedStart(12, 11.2)).toEqual({ at: 12, ahead: false });
    expect(chainedStart(11.2, 11.2)).toEqual({ at: 11.2, ahead: false });
  });
});

describe('a fade shortened by a later stop', () => {
  it('ends a fading voice sooner when a later stop asks for less time', () => {
    expect(shortenedFade({ end: 2, now: 0.2, fadeOut: 0.4 })).toBeCloseTo(0.6, 9);
  });

  it('never makes a fade longer', () => {
    expect(shortenedFade({ end: 0.5, now: 0.2, fadeOut: 2 })).toBeNull();
    expect(shortenedFade({ end: 0.6, now: 0.2, fadeOut: 0.4 })).toBeNull();
  });

  it('ends a replaced purr within half a second once a cat walks away', () => {
    // The purr is replaced at 0 s and starts its own long fade-out; at 0.2 s a
    // cat walks off, which stops the purr channel with its short fade.
    const end = Timing.purrFadeOut;
    const walkAway = 0.2;
    const sooner = shortenedFade({ end, now: walkAway, fadeOut: Timing.purrPart });
    expect(sooner).not.toBeNull();
    expect((sooner ?? end) - walkAway).toBeLessThanOrEqual(0.5);
    // And a room restart (its own short fade) likewise.
    const leave = shortenedFade({ end, now: walkAway, fadeOut: Timing.leave });
    expect((leave ?? end) - walkAway).toBeLessThanOrEqual(0.5);
  });
});

describe("the narrator's line waits for its file as long as its request may wait", () => {
  const narrator = { ...oneShot, queued: false, delay: 0, fileWait: NARRATOR_FILE_WAIT };
  const ordinary = { ...oneShot, queued: false, delay: 0, fileWait: null };

  it('one number: its start limit is its file wait, and covers the hint wait', () => {
    expect(startLimit(narrator)).toBe(NARRATOR_FILE_WAIT / 1000);
    expect(NARRATOR_FILE_WAIT).toBeGreaterThanOrEqual(GlassesTiming.hintGiveUp);
  });

  it.each([
    ['narrator line, file ready at 5.7 s', narrator, 5.7, true],
    ['narrator line, file ready at the end of its wait', narrator, NARRATOR_FILE_WAIT / 1000, true],
    ['narrator line, file later than its wait', narrator, NARRATOR_FILE_WAIT / 1000 + 0.1, false],
    ['ordinary one-shot, 0.4 s late', ordinary, 0.4, true],
    ['ordinary one-shot, 0.6 s late', ordinary, 0.6, false],
    ['ordinary one-shot, file ready at 5.7 s', ordinary, 5.7, false],
  ] as const)('%s', (_name, traits, late, starts) => {
    expect(startLimit(traits)).toBe(
      traits.fileWait === null ? LATE_LIMIT : NARRATOR_FILE_WAIT / 1000,
    );
    expect(
      arrivedFileStarts({
        live: true,
        due: 10,
        now: 10 + late,
        limit: startLimit(traits),
      }),
    ).toBe(starts);
  });

  it('a cancelled request never starts, however soon its file arrives', () => {
    // A dresser tap, a step or the room left stops the channel: the request is no longer live.
    for (const late of [0, 0.2, 5.7]) {
      expect(
        arrivedFileStarts({
          live: false,
          due: 10,
          now: 10 + late,
          limit: startLimit(narrator),
        }),
      ).toBe(false);
    }
  });
});

describe('a sound that must be over by its longest', () => {
  it('starts only when its late start, delay and heard length end within it', () => {
    const at = { due: 100, delay: 0.5 };
    // No limit: always.
    expect(endsInTime({ ...at, now: 160, heard: 99, longest: null })).toBe(true);
    // 1 s late, 0.5 s delay, 3 s heard: over 4.5 s after it was due.
    expect(endsInTime({ ...at, now: 101, heard: 3, longest: 4.5 })).toBe(true);
    expect(endsInTime({ ...at, now: 101, heard: 3, longest: 4.4 })).toBe(false);
    // A 30 s hum never fits a 10 s room.
    expect(endsInTime({ ...at, now: 100, heard: 30, longest: 10 })).toBe(false);
  });
});
