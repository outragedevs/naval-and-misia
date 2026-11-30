import { describe, expect, it } from 'vitest';
import {
  INDEX_WAIT,
  lineAvailability,
  narratorAttempt,
  narratorCancel,
  NarratorRequests,
  type LineConditions,
} from './availability';

const READY: LineConditions = {
  exported: true,
  audio: true,
  index: 'loaded',
  waited: 0,
  unlocked: true,
  known: true,
  running: true,
  busy: false,
};

describe('whether the narrator can speak a line', () => {
  it('speaks when audio runs and the voice is free', () => {
    expect(lineAvailability(READY)).toBe('now');
  });

  it.each<[string, Partial<LineConditions>]>([
    ['the page is hidden', { running: false }],
    ['another line still plays', { busy: true }],
    ['the audio index is briefly on its way', { index: 'loading', known: false, waited: 1_000 }],
  ])('waits a moment while %s', (_name, change) => {
    expect(lineAvailability({ ...READY, ...change })).toBe('later');
  });

  it.each<[string, Partial<LineConditions>]>([
    ['audio is still locked: nobody has tapped yet', { unlocked: false, running: false }],
    ['the index takes too long', { index: 'loading', known: false, waited: INDEX_WAIT }],
    ['the build has no audio', { exported: false }],
    ['the browser has no Web Audio', { audio: false }],
    ['the index is missing', { index: 'failed', known: false }],
    ['the line is not in the index', { known: false }],
  ])('skips it, so the hints go on, when %s', (_name, change) => {
    expect(lineAvailability({ ...READY, ...change })).toBe('never');
  });
});

describe("the narrator's hint, attempt by attempt", () => {
  it('counts a line as played only once its delayed file has really started', () => {
    // Asked for: playback is requested, but nothing is heard yet.
    const first = narratorAttempt(undefined, { starts: 3, busy: false }, 'now', 7);
    expect(first).toEqual({
      answer: 'later',
      play: true,
      pending: { attempt: 7, startsBefore: 3 },
    });
    // Its file is still on its way (the channel waits for it): later, no new request.
    const loading = narratorAttempt(first.pending, { starts: 3, busy: true }, 'later', 7);
    expect(loading).toEqual({ answer: 'later', play: false, pending: first.pending });
    // The voice has started: played.
    expect(narratorAttempt(loading.pending, { starts: 4, busy: true }, 'later', 7)).toEqual({
      answer: 'played',
      play: false,
      pending: undefined,
    });
  });

  it('asks again when the request came to nothing (the file dropped as too late)', () => {
    const pending = { attempt: 7, startsBefore: 3 };
    expect(narratorAttempt(pending, { starts: 3, busy: false }, 'now', 7)).toEqual({
      answer: 'later',
      play: true,
      pending: { attempt: 7, startsBefore: 3 },
    });
    expect(narratorAttempt(pending, { starts: 3, busy: false }, 'never', 7)).toEqual({
      answer: 'unavailable',
      play: false,
      pending: undefined,
    });
  });

  it('waits while another line plays, without asking', () => {
    expect(narratorAttempt(undefined, { starts: 3, busy: true }, 'later', 7)).toEqual({
      answer: 'later',
      play: false,
      pending: undefined,
    });
  });

  it('drops a request when the child taps between the request and its start', () => {
    const asked = narratorAttempt(undefined, { starts: 3, busy: false }, 'now', 7).pending;
    // The wait ends while the file is still on its way: the channel is stopped.
    expect(narratorCancel(asked, { starts: 3 })).toBe(true);
    // A line that has already started is left to end.
    expect(narratorCancel(asked, { starts: 4 })).toBe(false);
    expect(narratorCancel(undefined, { starts: 3 })).toBe(false);
  });

  it("speaks the next wait's hint anew: an earlier request never counts for it", () => {
    // Asked for in attempt 7; that line starts only later, during attempt 9.
    const earlier = { attempt: 7, startsBefore: 3 };
    const next = narratorAttempt(earlier, { starts: 4, busy: true }, 'later', 9);
    expect(next.answer).not.toBe('played');
    // Once the voice is free, attempt 9 asks for its own line.
    expect(narratorAttempt(next.pending, { starts: 4, busy: false }, 'now', 9)).toEqual({
      answer: 'later',
      play: true,
      pending: { attempt: 9, startsBefore: 4 },
    });
  });
});

describe('the narrator line asked for, across a room restart', () => {
  it('forgets it when the room is left: the next room never counts the old playback', () => {
    const requests = new NarratorRequests();
    // Attempt 1 of this room asks for the line; its file is on its way.
    expect(requests.attempt({ starts: 0, busy: false }, 'now', 1)).toMatchObject({
      answer: 'later',
      play: true,
    });
    // The scene shuts down and starts again; the old line then starts.
    requests.leave();
    // The new room's story counts its attempts afresh: attempt 1 again. The
    // old playback must not count as its line; it asks for its own.
    expect(requests.attempt({ starts: 1, busy: false }, 'now', 1)).toMatchObject({
      answer: 'later',
      play: true,
    });
  });

  it('without leaving, the same attempt is confirmed by the playback it asked for', () => {
    const requests = new NarratorRequests();
    requests.attempt({ starts: 0, busy: false }, 'now', 1);
    expect(requests.attempt({ starts: 1, busy: false }, 'now', 1).answer).toBe('played');
  });

  it('cancel forgets the request and says whether to stop the channel', () => {
    const requests = new NarratorRequests();
    requests.attempt({ starts: 0, busy: false }, 'now', 3);
    expect(requests.cancel({ starts: 0 })).toBe(true);
    expect(requests.cancel({ starts: 0 })).toBe(false);
  });
});
