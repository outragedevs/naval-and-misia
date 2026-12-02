/**
 * Sound actions asked for before the game can play anything: before the
 * first gesture has started audio, or before `audio/index.json` has arrived.
 * Pure rules, no Web Audio; the engine keeps the queue and replays what is
 * still worth playing once both are ready.
 *
 * - A stop cancels every queued play on its channel: a walk that ended while
 *   waiting gets no footsteps; one with a tag only a play with that tag, as
 *   for a sound already playing (a tap answer queued since stays). Stops themselves are not kept, since nothing
 *   can be playing yet.
 * - A play that replaces its channel (`restart`) replaces any queued play on
 *   that channel; one that does not is dropped if its channel already has one.
 * - A one-shot (a play without `repeat`) is dropped once it could no longer
 *   start in time by `lateAllowance` (`late.ts`): one without a delay
 *   `PENDING_ONE_SHOT_MAX_AGE_MS` after it was asked for, since a meow long
 *   after the tap no longer belongs to it; a delayed one (a yawn, a purr)
 *   `LATE_LIMIT` after it was due; one with a `fileWait` (the narrator's line,
 *   her good night hum) as long as it may wait. A repeating play (footsteps) is kept until
 *   a stop cancels it, because the walk is still going on.
 * - A play stays tied to the moment it was asked for. It leaves the queue
 *   with its original due time (asked-for time plus delay), so a yawn asked
 *   for 0.3 s ago with a 0.7 s delay starts 0.4 s later, not 0.7 s, and the
 *   time its file then takes to arrive counts against that due time
 *   (`startPlan` in `late.ts`).
 */
import type { PlayAction, SoundAction } from './events';
import { PENDING_ONE_SHOT_MAX_AGE_MS, startLimit } from './late';

export { PENDING_ONE_SHOT_MAX_AGE_MS };

/** At most this many plays wait; the oldest go first. */
export const PENDING_MAX = 8;

export interface PendingPlay {
  /** `performance.now()` when the play was asked for. */
  readonly at: number;
  readonly action: PlayAction;
}

/**
 * A queued one-shot is dropped once it is further past its planned start
 * (its delay after it was asked for) than `lateAllowance` lets it start: the
 * same rule `late.ts` applies when it leaves the queue. Without a delay that
 * is `PENDING_ONE_SHOT_MAX_AGE_MS` after it was asked for; a delayed yawn or
 * purr is kept until `LATE_LIMIT` after it was due.
 */
function expired(entry: PendingPlay, now: number): boolean {
  if (entry.action.repeat) {
    return false;
  }
  const { delay, fileWait } = entry.action;
  const overdue = (now - entry.at) / 1000 - delay;
  // A play that may start late (its `fileWait`) stays as long.
  const limit = startLimit({
    repeat: false,
    loop: false,
    hold: false,
    queued: true,
    delay,
    fileWait,
  });
  return overdue > limit;
}

/** The queue after `actions`, asked for at `now`, have been added. */
export function enqueuePending(
  queue: readonly PendingPlay[],
  actions: readonly SoundAction[],
  now: number,
): PendingPlay[] {
  let next = queue.filter((entry) => !expired(entry, now));
  for (const action of actions) {
    const sameChannel = (entry: PendingPlay): boolean => entry.action.channel === action.channel;
    if (action.op === 'stop') {
      next = next.filter(
        (entry) =>
          !sameChannel(entry) || (action.tag !== undefined && entry.action.tag !== action.tag),
      );
    } else if (action.op === 'level') {
      // A queued sound of the channel will start at the new level.
      next = next.map((entry) =>
        sameChannel(entry) ? { ...entry, action: { ...entry.action, level: action.level } } : entry,
      );
    } else if (action.restart) {
      next = next.filter((entry) => !sameChannel(entry));
      next.push({ at: now, action });
    } else if (!next.some(sameChannel)) {
      next.push({ at: now, action });
    }
  }
  return next.slice(-PENDING_MAX);
}

export interface DuePlay {
  readonly action: PlayAction;
  /** When the play was originally due: seconds on the monotonic clock (see `late.ts`). */
  readonly due: number;
}

/** The queued plays still worth starting at `now`, oldest first. */
export function duePending(queue: readonly PendingPlay[], now: number): DuePlay[] {
  return queue
    .filter((entry) => !expired(entry, now))
    .map((entry) => ({ action: entry.action, due: entry.at / 1000 + entry.action.delay }));
}
