import { describe, expect, it } from 'vitest';
import {
  audioStarted,
  gestureSeen,
  hasAudio,
  NO_UNLOCK,
  resumeSettled,
  startedByLastGesture,
  tapTried,
  type UnlockTrack,
} from './unlock';

/** A tap: its event is counted, then it tries to start audio. */
function tap(
  track: UnlockTrack,
  unlocked: boolean,
  outcome: 'failed' | 'running' | 'resuming',
): UnlockTrack {
  return tapTried(gestureSeen(track), unlocked, outcome);
}

describe('whether audio exists (hasAudio)', () => {
  it('has none when creating the audio context failed, so the first tap picks a cat', () => {
    const failed = tap(NO_UNLOCK, false, 'failed');
    expect(hasAudio(true, failed)).toBe(false);
    expect(audioStarted(false, failed)).toBe(false);
    expect(startedByLastGesture(failed)).toBe(false);
  });

  it('has audio with Web Audio and no failed context, and none without Web Audio', () => {
    expect(hasAudio(true, NO_UNLOCK)).toBe(true);
    expect(hasAudio(false, NO_UNLOCK)).toBe(false);
  });

  it('has audio again once a later tap could make a context', () => {
    const failed = tap(NO_UNLOCK, false, 'failed');
    expect(hasAudio(true, tap(failed, false, 'resuming'))).toBe(true);
  });
});

describe('which input event started audio (startedByLastGesture)', () => {
  it('names the press that started audio at once (a mouse press)', () => {
    const track = tap(NO_UNLOCK, false, 'running');
    expect(startedByLastGesture(track)).toBe(true);
    expect(audioStarted(true, track)).toBe(true);
  });

  it('names the press whose resume is still under way, and counts audio as started', () => {
    const track = tap(NO_UNLOCK, false, 'resuming');
    expect(startedByLastGesture(track)).toBe(true);
    expect(audioStarted(false, track)).toBe(true);
  });

  it('keeps the press that set a resume going when the next press comes before it settles', () => {
    // A press outside the canvas starts audio; the press on a cat follows
    // before the resume has settled (review case): not the one that started it.
    const first = tap(NO_UNLOCK, false, 'resuming');
    const second = tap(first, false, 'resuming');
    expect(second.unlockGesture).toBe(first.unlockGesture);
    expect(startedByLastGesture(second)).toBe(false);
    expect(audioStarted(false, second)).toBe(true);
  });

  it('never names a later event once audio runs', () => {
    const started = resumeSettled(tap(NO_UNLOCK, false, 'resuming'));
    const later = tap(started, true, 'running');
    expect(startedByLastGesture(later)).toBe(false);
    // Any other input event (a finger lifting, a second press) too.
    expect(startedByLastGesture(gestureSeen(tap(NO_UNLOCK, false, 'running')))).toBe(false);
  });

  it('lets a later press start audio when a resume settled without it', () => {
    const settled = resumeSettled(tap(NO_UNLOCK, false, 'resuming'));
    expect(audioStarted(false, settled)).toBe(false);
    const again = tap(settled, false, 'resuming');
    expect(startedByLastGesture(again)).toBe(true);
  });

  it('names no event before any tap', () => {
    expect(startedByLastGesture(NO_UNLOCK)).toBe(false);
    expect(startedByLastGesture(gestureSeen(NO_UNLOCK))).toBe(false);
  });
});
