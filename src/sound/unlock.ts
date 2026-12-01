/**
 * Which input started audio, and whether it could start at all. Pure rules,
 * no DOM access; the sound engine (engine.ts) keeps one {@link UnlockTrack}
 * and moves it on with these functions, and reads from it what a touch
 * needs to know (src/game/wake.ts holdsTouch): whether audio exists, whether
 * it has been set starting, and whether the input event handled last is the
 * one that set it starting.
 */

/** What the engine knows of starting audio. */
export interface UnlockTrack {
  /** Input events seen that may carry a tap (GESTURE_EVENTS), counted. */
  readonly gestures: number;
  /** The count of the event that set audio starting, or -1. */
  readonly unlockGesture: number;
  /** A resume set going by that event has not settled yet. */
  readonly pending: boolean;
  /** Creating the audio context failed at the last tap: there is no audio. */
  readonly failed: boolean;
}

export const NO_UNLOCK: UnlockTrack = {
  gestures: 0,
  unlockGesture: -1,
  pending: false,
  failed: false,
};

/** Any input event that may carry a tap: counted before any check. */
export function gestureSeen(track: UnlockTrack): UnlockTrack {
  return { ...track, gestures: track.gestures + 1 };
}

/**
 * A tap (the event counted last) tried to start audio: `failed`, no audio
 * context could be created; `running`, audio runs at once; `resuming`, a
 * resume is under way. `unlocked`: audio had started before this tap. The
 * event that first set audio starting stays the one, also while its resume
 * is still under way when the next tap comes.
 */
export function tapTried(
  track: UnlockTrack,
  unlocked: boolean,
  outcome: 'failed' | 'running' | 'resuming',
): UnlockTrack {
  if (outcome === 'failed') {
    return { ...track, failed: true };
  }
  if (unlocked) {
    return { ...track, failed: false };
  }
  const unlockGesture = track.pending ? track.unlockGesture : track.gestures;
  return { ...track, failed: false, unlockGesture, pending: outcome === 'resuming' };
}

/** The resume under way has settled (audio runs, or it did not start). */
export function resumeSettled(track: UnlockTrack): UnlockTrack {
  return { ...track, pending: false };
}

/** Whether the input event handled last is the one that set audio starting. */
export function startedByLastGesture(track: UnlockTrack): boolean {
  return track.unlockGesture === track.gestures;
}

/** Whether the game has audio: Web Audio in the browser, and a context that could be made. */
export function hasAudio(constructorExists: boolean, track: UnlockTrack): boolean {
  return constructorExists && !track.failed;
}

/** Whether audio has been set starting by a tap: started, or its resume still under way. */
export function audioStarted(unlocked: boolean, track: UnlockTrack): boolean {
  return unlocked || track.pending;
}
