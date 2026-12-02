/**
 * The session's budget (design principle 7: a session lasts 5 to 10
 * minutes; docs/scenario-preview-1.md, "How long it all takes"). Pure: the
 * play time it works with is the room's PlayClock (src/game/clock.ts), play
 * time since the room started, which stands still while the page is hidden.
 *
 * Upper bound: whatever the child does, the story ends by {@link SESSION.upper}.
 * From any point, the longest the rest of the story can take is its no-tap
 * remainder (every wait ends by itself after its hints), provided nothing
 * that is held for the child may end later than the budget leaves for it.
 * So every wait and every stretch of free play ends by itself at the latest
 * when its end, plus the no-tap remainder after it, would no longer fit
 * ({@link latestEnd}, one gate for all), whatever delayed it: play, late
 * answers, slow lines, busy cats, hints asked again. A kept request that
 * would make a scene longer obeys the same gate. Late answers to hints thus
 * eat the time left for play.
 *
 * Lower bound: the evening does not come before {@link SESSION.lower} minus
 * the shortest scene 7; the last stretch of free play simply lasts until then.
 */

/** The session's bounds, in ms of play time. */
export const SESSION = {
  /** The latest the story may end: 9:45, leaving a margin below ten minutes. */
  upper: 585_000,
  /** The earliest it may end. */
  lower: 300_000,
} as const;

/**
 * What sound may add to the rest of the story at most, in ms: each stage that
 * lasts as long as its sound is heard waits at most its bound (window, gust,
 * bowl, box, her good night hum, the narrator's line), about 20 s in all.
 */
export const SOUND_SLACK = 20_000;

/**
 * The no-tap remainder of the story after each point that is held for the
 * child, in ms of play time: every wait as its hints and self-start make it,
 * with what walks and animations add (measured on the stopped clock and
 * rounded up: the per-scene budget table in docs/scenario-preview-1.md) and
 * {@link SOUND_SLACK}.
 */
export const NO_TAP_REST = {
  /** From the end of scene 0's wait for a cat: the other cat wakes, scene 1, then scenes 1 to 7. */
  afterWakeWait: 484_000 + SOUND_SLACK,
  /** From the end of scene 1's free play: Mrs Helenka enters, scenes 2 to 7. */
  afterFreePlay: 423_000 + SOUND_SLACK,
  /** From the end of scene 2's wait for the basket: the wait for the glasses, scenes 2 to 7. */
  afterBasketWait: 355_000 + SOUND_SLACK,
  /** From the end of scene 2's wait for the glasses: scenes 2 to 7. */
  afterGlassesWait: 296_000 + SOUND_SLACK,
  /** From the end of scene 4's wait for the box: the comforting, scenes 5 to 7. */
  afterComfortWait: 203_000 + SOUND_SLACK,
  /** From the end of the free play before the sun patch wanders: scenes 5 to 7. */
  afterPatchRest: 187_000 + SOUND_SLACK,
  /** One chase of the sun patch by itself, with its pounces. */
  chase: 3_000,
  /** After the last catch: the sun dims; then scenes 6 and 7. */
  afterCatches: 114_000 + SOUND_SLACK,
  /**
   * From the end of a wait at the bowl: a bite kept before its gate, the
   * sharing, then scene 7.
   */
  afterBowlWait: 66_000 + SOUND_SLACK,
  /** From the evening on: scene 7 with no tap. */
  evening: 30_000 + SOUND_SLACK,
  /** From the evening on: scene 7 at its shortest (a tap on the rug at once, no sound). */
  eveningShortest: 24_000,
} as const;

/**
 * The session's one gate: the latest a wait or a stretch of free play may
 * end, the no-tap rest of the story after it being `rest`. Every wait of the
 * story obeys it (HintRounds checks it every tick, PlayStretch ends on it),
 * and so does every kept request that would make a scene longer (another
 * bite, another chase): past it the scene goes on as it does by itself.
 */
export function latestEnd(rest: number): number {
  return SESSION.upper - rest;
}

/** Whether `now` is past the gate of a point with the no-tap rest `rest` after it. */
export function pastGate(rest: number, now: number): boolean {
  return now >= latestEnd(rest);
}

/**
 * The no-tap rest after a wait for a tap on the sun patch ends by itself,
 * `catches` catches made: the companion chases by itself until the last
 * catch, a chase every `selfAgain` ms.
 */
export function restAfterPatchWait(catches: number, total: number, selfAgain: number): number {
  const left = Math.max(0, total - catches);
  return left * NO_TAP_REST.chase + Math.max(0, left - 1) * selfAgain + NO_TAP_REST.afterCatches;
}

/** The earliest the evening may come (scene 7's free play lasts until then). */
export const EARLIEST_DUSK = SESSION.lower - NO_TAP_REST.eveningShortest;
