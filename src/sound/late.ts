/**
 * When a sound starts. Pure rules, no Web Audio. Times are in seconds on the
 * monotonic clock (`performance.now() / 1000`), never on the audio clock: the
 * audio clock stands still while the page is hidden (the context is
 * suspended), so a time read from it and used later would be off by however
 * long the page was away.
 *
 * Every start of a sound's first file goes through `startPlan`: it takes the
 * moment the sound was originally due and the current moment, and says to
 * start now, start in N seconds, or drop it. The engine turns N into an
 * audio-clock time (`currentTime + N`) at the moment it schedules, and never
 * keeps that time for scheduling later.
 *
 * - A one-shot (a meow, a head bump, a yawn) belongs to the moment it was
 *   asked for and is due its delay after that moment. It is dropped when it
 *   would start more than `LATE_LIMIT` after it was due. A play that first
 *   waited in the queue (see `pending.ts`) may instead start up to
 *   `PENDING_ONE_SHOT_MAX_AGE_MS` after it was asked for, if that is later
 *   (`lateAllowance`): a tap's sound (no delay) never comes more than a
 *   second after the tap, and a delayed yawn or purr never more than
 *   `LATE_LIMIT` after it was due, however long it waited.
 * - A loop with a hold (the purr after a head bump: fade in, hold, fade out)
 *   belongs to its moment too and is treated as a one-shot.
 * - A repeating play (footsteps) and a loop without a hold (ambience) are
 *   never late: they belong to something still going on, and stopping the
 *   channel is what ends them.
 * - A one-shot is never scheduled while audio is paused (page hidden or
 *   context not running, `waitsWhilePaused`): it waits and is planned again,
 *   with the time by then, once audio runs. Footsteps and loops without a
 *   hold are scheduled even while paused: they pause and resume with
 *   everything else.
 */

/** A one-shot that would start more than this after it was due is dropped. */
export const LATE_LIMIT = 0.5;

/**
 * A queued play without a delay may still start up to this long (ms) after it
 * was asked for (see `lateAllowance`); `pending.ts` re-exports it.
 */
export const PENDING_ONE_SHOT_MAX_AGE_MS = 1000;

/** What decides whether a sound can be late at all. */
export interface StartTraits {
  /** The play chains files until its channel is stopped. */
  readonly repeat: boolean;
  /** The file loops. */
  readonly loop: boolean;
  /** The play fades out by itself after a hold, instead of when its channel is stopped. */
  readonly hold: boolean;
}

/** Footsteps and endless loops: they last until their channel is stopped. */
export function ongoing({ repeat, loop, hold }: StartTraits): boolean {
  return repeat || (loop && !hold);
}

/**
 * How long after its original due time a play that waited in the queue may
 * still start: `LATE_LIMIT`, or up to `PENDING_ONE_SHOT_MAX_AGE_MS` after it
 * was asked for (its delay earlier), whichever is later.
 */
export function lateAllowance(delay: number): number {
  return Math.max(LATE_LIMIT, PENDING_ONE_SHOT_MAX_AGE_MS / 1000 - delay);
}

/**
 * How late a play may start after its due time: never too late for
 * footsteps and endless loops; for a play that may wait for its file
 * (`fileWait`, ms: the narrator's line) as long as it may wait, so a file
 * that arrives within its wait is heard; `lateAllowance` for a play that
 * waited in the queue; `LATE_LIMIT` otherwise.
 */
export function startLimit(
  traits: StartTraits & {
    readonly queued: boolean;
    readonly delay: number;
    readonly fileWait?: number | null;
  },
): number {
  if (ongoing(traits)) {
    return Infinity;
  }
  const usual = traits.queued ? lateAllowance(traits.delay) : LATE_LIMIT;
  const fileWait = traits.fileWait ?? null;
  return fileWait === null ? usual : Math.max(usual, fileWait / 1000);
}

/**
 * Whether a sound that starts in `delay` seconds, `now - due` seconds after
 * it was due, ends within its `longest` (seconds after it was due, or null:
 * no limit), being heard `heard` seconds. One that would not is not started.
 */
export function endsInTime({
  due,
  now,
  delay,
  heard,
  longest,
}: {
  readonly due: number;
  readonly now: number;
  readonly delay: number;
  readonly heard: number;
  readonly longest: number | null;
}): boolean {
  return longest === null || now - due + delay + heard <= longest;
}

/**
 * Whether a file that has arrived may still start its sound: not once the
 * request was cancelled or replaced on its channel (a stop, a dresser tap's
 * narrator-cancel, the room left, a handover that took over: `live` is
 * false, ChannelRequests), else as `startPlan` decides with `limit`
 * (`startLimit`).
 */
export function arrivedFileStarts({
  live,
  due,
  now,
  limit,
}: {
  readonly live: boolean;
  readonly due: number;
  readonly now: number;
  readonly limit: number;
}): boolean {
  return live && startPlan({ due, now, limit }).action === 'start';
}

export type StartPlan =
  { readonly action: 'start'; readonly delay: number } | { readonly action: 'drop' };

/**
 * The one rule for starting a sound: `due` is when it was originally due,
 * `now` the current moment (both on the monotonic clock), `limit` how late it
 * may start (`startLimit`). It starts in `delay` seconds (0: now), or is
 * dropped when `due` is more than `limit` ago.
 */
export function startPlan({
  due,
  now,
  limit,
}: {
  readonly due: number;
  readonly now: number;
  readonly limit: number;
}): StartPlan {
  if (now - due > limit) {
    return { action: 'drop' };
  }
  return { action: 'start', delay: Math.max(0, due - now) };
}

/**
 * When the next file of footsteps starts: right where the previous file ends
 * (`previousEnd`), or now if that has passed. Both times are on the audio
 * clock: a chain continues a sound that is playing and pauses with it, the
 * one place an audio-clock time is kept. `ahead` says it starts later, so it
 * is scheduled in advance and its own successor waits until it starts.
 */
export function chainedStart(now: number, previousEnd: number): { at: number; ahead: boolean } {
  return { at: Math.max(now, previousEnd), ahead: previousEnd > now };
}

/**
 * When a fading voice ends after another stop of its channel at `now` with
 * `fadeOut` seconds: earlier than its current fade end `end`, or null to
 * leave the fade as it is. A later stop can shorten a fade, never lengthen
 * it. Times on the audio clock: both fades belong to a sound that plays.
 */
export function shortenedFade({
  end,
  now,
  fadeOut,
}: {
  readonly end: number;
  readonly now: number;
  readonly fadeOut: number;
}): number | null {
  const requested = now + fadeOut;
  return requested < end ? requested : null;
}

/** Whether a sound must wait instead of being scheduled now: a one-shot while audio is paused. */
export function waitsWhilePaused(traits: StartTraits, paused: boolean): boolean {
  return paused && !ongoing(traits);
}

/**
 * Whether a sound still waiting for its file after `waited` ms is dropped:
 * only one with a `fileWait` (the narrator's line), once that has passed.
 * The ambience and every ongoing sound have none and start whenever their
 * file arrives, however late.
 */
export function dropsLateFile(
  action: { readonly fileWait: number | null },
  waited: number,
): boolean {
  return action.fileWait !== null && waited >= action.fileWait;
}

/**
 * How a playing voice's level changes to a new one (LevelAction): it
 * reaches the new level at `reach`, `ramp` seconds from now, from wherever
 * its level is (a fade-in still under way goes straight to the new level; a
 * voice that has not started fades in to it), and a hold's fade-out, if it
 * has one, still starts at `fadeStart`, from the new level. Null when the voice is
 * already fading out (or its hold has ended): it is left alone. `start`,
 * `now`: audio-clock seconds; `fadeIn`: the fade-in it really has.
 */
export function levelPlan({
  now,
  start,
  fadeIn,
  hold,
  ramp,
}: {
  readonly now: number;
  readonly start: number;
  readonly fadeIn: number;
  readonly hold: number | null;
  readonly ramp: number;
}): { readonly reach: number; readonly fadeStart: number | null } | null {
  const fadeStart = hold === null ? null : start + fadeIn + hold;
  if (fadeStart !== null && fadeStart <= now) {
    return null;
  }
  const reach = now < start ? Math.max(now + ramp, start + fadeIn) : now + ramp;
  if (fadeStart !== null && reach >= fadeStart) {
    // No room for the ramp before the fade-out: reach the level as it starts.
    return { reach: fadeStart, fadeStart };
  }
  return { reach, fadeStart };
}
