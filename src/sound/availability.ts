/**
 * Whether a spoken line (the narrator's hint) can be heard now, later, or
 * never in this game. Pure; `sound.ts` asks it before it speaks, so a hint
 * the child could not hear does not count as given.
 */

/** What is known about the game's audio when a line is due. */
export interface LineConditions {
  /** The build has exported audio at all (vite.config.ts `SOUND_EXPORTED`). */
  readonly exported: boolean;
  /** The browser has Web Audio. */
  readonly audio: boolean;
  /** The audio index: still on its way, arrived, or missing for good. */
  readonly index: 'loading' | 'loaded' | 'failed';
  /** How long the index has been on its way, in ms (0 once it arrived). */
  readonly waited: number;
  /** A first tap has unlocked audio (browsers keep it locked until then). */
  readonly unlocked: boolean;
  /** The line's cue is in the index, with a file not known to have failed (download or decode). */
  readonly known: boolean;
  /** Audio runs: unlocked, and the page is shown. */
  readonly running: boolean;
  /** Another line still plays on the narrator's channel. */
  readonly busy: boolean;
}

/**
 * How long the audio index may be on its way before a line is told it is
 * `pending` instead of `later`, in ms: a hint is skipped then, while a line
 * that may wait for audio (the pick line) goes on asking within its own
 * give-up time.
 */
export const INDEX_WAIT = 5_000;

/**
 * How an ask for a narrator's line went: `played` once its voice has
 * started, `later` while it waits, `locked` while audio waits for the first
 * tap, `pending` while the audio index is still on its way after
 * {@link INDEX_WAIT}, `unavailable` when it cannot be heard in this game at
 * all.
 */
export type NarratorAnswer = 'played' | 'later' | 'locked' | 'pending' | 'unavailable';

/** Whether a line can be heard: see {@link lineAvailability}. */
export type LineAvailability = 'now' | 'later' | 'locked' | 'pending' | 'never';

/**
 * `now`: speak it. `later`: only a short-lived state is in the way (another
 * line playing, the page hidden, the index still on its way, at most
 * {@link INDEX_WAIT}); ask again. `locked`: audio has not started because
 * nobody has tapped yet; it will once someone does, which may take long.
 * `pending`: the index is still on its way after {@link INDEX_WAIT}, tapped
 * or not; it may yet arrive. For both, a hint is skipped, so the hints go
 * on, while a line that may wait for audio (the wake-up's pick line) asks
 * again within its own give-up time. `never`: it cannot be heard in this
 * game at all, for good: no audio export, no Web Audio, an index request
 * that finished without an index, no such cue in the index that arrived,
 * or every file of it failed to download or decode.
 */
export function lineAvailability(conditions: LineConditions): LineAvailability {
  if (!conditions.exported || !conditions.audio || conditions.index === 'failed') {
    return 'never';
  }
  if (conditions.index === 'loaded' && !conditions.known) {
    return 'never';
  }
  // A late index is told apart from locked audio even before the first tap:
  // the wake-up holds the first touch for its greeting only while sound may
  // start soon (src/game/wake.ts holdsTouch).
  if (conditions.index === 'loading' && conditions.waited >= INDEX_WAIT) {
    return 'pending';
  }
  if (!conditions.unlocked) {
    return 'locked';
  }
  if (conditions.index === 'loading') {
    return 'later';
  }
  if (!conditions.known) {
    return 'never';
  }
  return conditions.running && !conditions.busy ? 'now' : 'later';
}

/**
 * A line asked for and not yet confirmed heard: the story's hint attempt it
 * was asked for, and the channel's start count at that moment.
 */
export interface PendingLine {
  readonly attempt: number;
  readonly startsBefore: number;
}

/**
 * One attempt of the narrator's hint (asked for again and again by the
 * story until `played`). A line counts as played only once its voice has
 * really started on the channel; while its file is on its way the answer is
 * `later`. `asked`: a line asked for earlier; `starts`, `busy`: the
 * channel now; `availability`: lineAvailability now; `attempt`: the story's
 * hint attempt (the `hint` effect's); `confirmOnly`: the attempt's
 * last ask before it is given up, which only confirms a line that has
 * started and asks for nothing new. Returns the answer,
 * whether to ask the engine to play now, and the pending line after this.
 */
export function narratorAttempt(
  asked: PendingLine | undefined,
  channel: { readonly starts: number; readonly busy: boolean },
  availability: LineAvailability,
  attempt: number,
  confirmOnly = false,
): {
  readonly answer: NarratorAnswer;
  readonly play: boolean;
  readonly pending: PendingLine | undefined;
} {
  // Only a request of this very attempt can be confirmed by it; one of an
  // earlier attempt was dropped when that attempt ended (narratorCancel).
  const pending = asked?.attempt === attempt ? asked : undefined;
  if (pending && channel.starts > pending.startsBefore) {
    return { answer: 'played', play: false, pending: undefined };
  }
  if (pending && channel.busy) {
    // Its file is still being fetched or decoded.
    return { answer: 'later', play: false, pending };
  }
  if (confirmOnly) {
    // The attempt's last ask (it is about to be given up): nothing new is
    // asked for, so nothing can start after it.
    return { answer: 'later', play: false, pending };
  }
  // Nothing asked for, or the last request came to nothing (dropped as too
  // late, its file missing): ask afresh if it can be heard now.
  if (availability === 'never') {
    return { answer: 'unavailable', play: false, pending: undefined };
  }
  if (availability === 'locked' || availability === 'pending') {
    return { answer: availability, play: false, pending: undefined };
  }
  if (availability === 'later') {
    return { answer: 'later', play: false, pending: undefined };
  }
  return { answer: 'later', play: true, pending: { attempt, startsBefore: channel.starts } };
}

/**
 * A hint attempt ends unshown (the child tapped, a step began, it was
 * skipped): a request still on its way is dropped, so it never starts
 * late, out of its wait; a line already playing is left to end. Returns
 * whether to stop the channel; the pending request is forgotten either way.
 */
export function narratorCancel(
  pending: PendingLine | undefined,
  channel: { readonly starts: number },
): boolean {
  return pending !== undefined && channel.starts === pending.startsBefore;
}

/**
 * The narrator's line asked for and not yet heard, kept for the hint
 * attempts that ask for it (see narratorAttempt and narratorCancel).
 */
export class NarratorRequests {
  private pending: PendingLine | undefined;

  /** One attempt of the hint line; see narratorAttempt. */
  attempt(
    channel: { readonly starts: number; readonly busy: boolean },
    availability: LineAvailability,
    attempt: number,
    confirmOnly = false,
  ): ReturnType<typeof narratorAttempt> {
    const result = narratorAttempt(this.pending, channel, availability, attempt, confirmOnly);
    this.pending = result.pending;
    return result;
  }

  /** The attempt ended unshown; returns whether to stop the channel (see narratorCancel). */
  cancel(channel: { readonly starts: number }): boolean {
    const stop = this.waitingToStart(channel);
    this.pending = undefined;
    return stop;
  }

  /** A paused room can defer this playback while retaining the story's attempt. */
  waitingToStart(channel: { readonly starts: number }): boolean {
    return narratorCancel(this.pending, channel);
  }

  /**
   * The room is left (the scene shuts down, e.g. to restart): what was asked
   * for belongs to it. Forgotten, so a new room's story, which counts its
   * hint attempts afresh, never takes a playback of the old one for its own.
   */
  leave(): void {
    this.pending = undefined;
  }
}
