import { describe, expect, it } from 'vitest';
import { BOWL_HINTS, BowlShow, BowlTiming, BowlWaitMax, TREATS } from './bowl';
import { GLASSES_HINTS, longestWait as longestGlassesWait } from './glasses';
import type { HintPlan } from './hints';
import { NightTiming } from './night';
import { CATCHES, PATCH_HINTS, PatchTiming } from './patch';
import { HintRounds } from './hints';
import {
  EARLIEST_DUSK,
  latestEnd,
  NO_TAP_REST,
  pastGate,
  restAfterPatchWait,
  SESSION,
  SOUND_SLACK,
} from './session';
import {
  FREE_PLAY_STRETCH,
  HELENKA_AT_LATEST_MS,
  HelenkaTiming,
  INTERACTIONS_BEFORE_HELENKA,
  PlayStretch,
  type StoryHint,
  type StretchTiming,
} from './story';
import { COMFORT_HINTS, ComfortTiming, SunTiming } from './sun';
import { shortestWait, WakeTiming } from './wake';

/**
 * The session's budget (session.ts; design principle 7: 5 to 10 minutes),
 * in a pure model of the whole story: the no-tap path, the shortest, playing
 * all the time, late answers then constant play, and a randomised sweep. The
 * waits and the stretches of free play come from the timings and the
 * classes themselves (PlayStretch, the hint waits' deadlines); what walks,
 * animations and a brisk child's answers take is measured on the stopped
 * clock and kept here, rounded up (docs/scenario-preview-1.md, "How long it
 * all takes").
 */

/** The most the whole no-tap story may take, in ms of play time. */
const NO_TAP_MAX = 9.5 * 60_000;

/** A wait for a tap that leads onward by itself, every hint shown or skipped at once. */
function hintWait<H extends StoryHint>({ order, timing: t }: HintPlan<H>): number {
  return t.firstHint + t.hintRounds * ((order.length - 1) * t.nextHint + t.hintsAgain);
}

const sum = (...ms: readonly number[]): number => ms.reduce((all, each) => all + each, 0);

/** Each scene's waits by the clock on the no-tap path, in ms. */
const WAITS = {
  wake: shortestWait() + WakeTiming.otherWakes,
  freePlay: HELENKA_AT_LATEST_MS,
  enters: HelenkaTiming.afterDoor + HelenkaTiming.afterGreeting,
  // Two waits: for the basket, then for the glasses.
  glasses: 2 * hintWait(GLASSES_HINTS),
  sun: sum(
    SunTiming.delighted,
    SunTiming.stroke,
    SunTiming.straighten,
    SunTiming.reachUp,
    SunTiming.curtainsToWindow,
    SunTiming.lowerArms,
    SunTiming.gustAfter,
  ),
  comfort: sum(
    hintWait(COMFORT_HINTS),
    ComfortTiming.lie,
    ComfortTiming.getUp,
    ComfortTiming.happy,
  ),
  patch: sum(
    PatchTiming.begin,
    hintWait(PATCH_HINTS),
    (CATCHES - 1) * PatchTiming.selfAgain,
    PatchTiming.dim,
  ),
  bowl: sum(
    hintWait(BOWL_HINTS),
    BowlTiming.reach,
    BowlTiming.lift,
    BowlTiming.setting,
    BowlTiming.straighten,
    BowlTiming.nudgeAfter,
  ),
  night: sum(
    NightTiming.free,
    NightTiming.restAlone,
    NightTiming.purring,
    NightTiming.fetch,
    NightTiming.hold,
    NightTiming.lift,
    NightTiming.setting,
    NightTiming.straighten,
    NightTiming.hum,
    NightTiming.leave,
  ),
} as const;

/** What walks and animations add to each scene's waits, measured and rounded up, in ms. */
const MOTION: Readonly<Record<keyof typeof WAITS, number>> = {
  wake: 0,
  freePlay: 0,
  enters: 6_000,
  glasses: 10_000,
  sun: 14_000,
  comfort: 4_000,
  patch: 12_000,
  bowl: 12_000,
  night: 9_000,
};

/** The scenes in story order. */
const SCENES: readonly (keyof typeof WAITS)[] = [
  'wake',
  'freePlay',
  'enters',
  'glasses',
  'sun',
  'comfort',
  'patch',
  'bowl',
  'night',
];

/** A scene with no tap: its waits and what walks and animations add, in ms. */
const total = (each: keyof typeof WAITS): number => WAITS[each] + MOTION[each];

describe('the whole story with no tap', () => {
  it('stays within 9:30 of play time, as the budget table says', () => {
    const all = sum(...SCENES.map(total));
    expect(all).toBeLessThanOrEqual(NO_TAP_MAX);
    // The table in docs/scenario-preview-1.md, in seconds.
    expect(SCENES.map((each) => WAITS[each] / 1_000)).toEqual([
      65, 60, 2.7, 118, 10.5, 63.4, 70.4, 50.2, 40.4,
    ]);
    expect(all).toBe(547_600);
  });
});

describe('the no-tap rests of the session budget', () => {
  const nightAfterEvening = total('night') - NightTiming.free;
  const bowlAfterWait = MOTION.bowl;
  const afterCatches = PatchTiming.dim + total('bowl') + total('night');

  it('cover what the rest of the story takes with no tap from each point held for the child', () => {
    const after = (from: keyof typeof WAITS) =>
      sum(...SCENES.slice(SCENES.indexOf(from) + 1).map(total));
    expect(NO_TAP_REST.afterWakeWait - SOUND_SLACK).toBeGreaterThanOrEqual(
      WakeTiming.otherWakes + after('wake'),
    );
    expect(NO_TAP_REST.afterFreePlay - SOUND_SLACK).toBeGreaterThanOrEqual(after('freePlay'));
    // Scene 2's walks and animations all counted after each of its waits.
    expect(NO_TAP_REST.afterBasketWait - SOUND_SLACK).toBeGreaterThanOrEqual(
      total('glasses') - hintWait(GLASSES_HINTS) + after('glasses'),
    );
    expect(NO_TAP_REST.afterGlassesWait - SOUND_SLACK).toBeGreaterThanOrEqual(
      MOTION.glasses + after('glasses'),
    );
    expect(NO_TAP_REST.afterComfortWait - SOUND_SLACK).toBeGreaterThanOrEqual(
      total('comfort') - hintWait(COMFORT_HINTS) + after('comfort'),
    );
    expect(NO_TAP_REST.afterPatchRest - SOUND_SLACK).toBeGreaterThanOrEqual(
      total('patch') - PatchTiming.begin + after('patch'),
    );
    expect(NO_TAP_REST.chase * CATCHES).toBeGreaterThanOrEqual(MOTION.patch);
    expect(NO_TAP_REST.afterCatches - SOUND_SLACK).toBeGreaterThanOrEqual(afterCatches);
    expect(NO_TAP_REST.afterBowlWait - SOUND_SLACK).toBeGreaterThanOrEqual(
      bowlAfterWait + total('night'),
    );
    expect(NO_TAP_REST.evening - SOUND_SLACK).toBeGreaterThanOrEqual(nightAfterEvening);
    // The shortest scene 7 is what a brisk child takes from the evening on.
    expect(NO_TAP_REST.eveningShortest).toBeLessThanOrEqual(BRISK.night);
  });

  it('cut nothing on the no-tap path: each latest end comes after its no-tap end', () => {
    expect(overrun(run(NO_TAP))).toEqual([]);
  });

  it('ends a wait at the gate however its hints are held up (slow lines, never shown)', () => {
    // s6 review case 1: free play held to its gate, then the glasses ignored
    // and none of their hints ever shown (their lines never arrive).
    const rest = NO_TAP_REST.afterBasketWait;
    const hints = new HintRounds(GLASSES_HINTS, () => rest);
    const from = latestEnd(FREE_PLAY_STRETCH.rest) + total('enters');
    hints.begin(from);
    let over = Infinity;
    for (let now = from; now <= SESSION.upper && over === Infinity; now += 100) {
      if (hints.update(now).over) {
        over = now;
      }
    }
    expect(over - latestEnd(rest)).toBeGreaterThanOrEqual(0);
    expect(over - latestEnd(rest)).toBeLessThan(100);
    // Without the gate it would have waited for hints given up one by one, longer.
    expect(from + longestGlassesWait()).toBeGreaterThan(over);
  });
});

/** The latest any path may take, and the least, in ms of play time (design principle 7). */
const TEN_MINUTES = 10 * 60_000;
const FIVE_MINUTES = 5 * 60_000;

/**
 * What a brisk child takes in each scene, doing what it asks the moment it
 * can, in ms (measured on the stopped clock). Scene 6 is the bowl set down,
 * scene 7 from the evening on.
 */
const BRISK = {
  bowlServe: sum(
    BowlTiming.reach,
    BowlTiming.lift,
    BowlTiming.setting,
    BowlTiming.straighten,
    BowlTiming.nudgeAfter,
  ),
  night: 26_000,
} as const;

/** What scene 2's walks and animations add after each of its two waits, in ms. */
const GLASSES_STEP = MOTION.glasses / 2;

/** One bite from the bowl at most: the bite, with the longest wait for its sound. */
const BITE = BowlShow.bite + BowlWaitMax.bite;

/** The model's time step, in ms. */
const STEP = 100;

/** The waits for a tap, by scene. */
type Ask = 'wake' | 'basket' | 'glasses' | 'comfort' | 'patch' | 'bowl' | 'night';

/** How a child plays one path, and how slow the room is: Infinity is never. */
interface Child {
  /**
   * How long after the n-th wait of a scene began (at `start`, its gate at
   * `gate`) the child does what it asks, in ms.
   */
  answer(ask: Ask, n: number, start: number, gate: number): number;
  /**
   * How much longer than with every hint shown at once the n-th wait's
   * hints take, in ms: slow or never-arriving narrator files, a busy
   * companion, hints asked again while a file loads.
   */
  slow(ask: Ask, n: number): number;
  /** Whether the child taps the bowl again during its n-th bite (a kept bite). */
  keepsBite(n: number): boolean;
  /** How long the child plays in the n-th stretch of free play (0, 1, 2), in ms. */
  play(stretch: number): number;
  /** How often a playing child makes a real interaction, in ms. */
  readonly every: number;
}

interface Path {
  readonly end: number;
  /** When each wait and stretch ended. */
  readonly held: readonly { readonly point: string; readonly at: number }[];
  /** The latest each may end by the budget (or its start, when it began past it). */
  readonly latest: Readonly<Record<string, number>>;
}

/** A stretch of free play from `start`, simulated with PlayStretch itself. */
function stretch(
  timing: StretchTiming,
  start: number,
  play: number,
  every: number,
  ready: (now: number, plays: number) => boolean,
): number {
  const held = new PlayStretch(timing);
  held.begin(start);
  let plays = 0;
  for (let now = start; ; now += STEP) {
    if (now - start < play && (now - start) % every < STEP && now > start) {
      held.notice(now);
      plays += 1;
    }
    if (held.over(now, ready(now, plays))) {
      return now;
    }
  }
}

/** The whole story along one child's play, in ms of play time. */
function run(child: Child): Path {
  const held: { point: string; at: number }[] = [];
  const latest: Record<string, number> = {};
  const counts = new Map<Ask, number>();
  /**
   * A wait for a tap from `t` with the no-tap rest `rest` after it: over at
   * the child's tap, after its hints, or at the session's gate, whichever
   * comes first. Whether the child's tap ended it.
   */
  const wait = (ask: Ask, t: number, noTap: number, rest: number) => {
    const n = counts.get(ask) ?? 0;
    counts.set(ask, n + 1);
    const gate = latestEnd(rest);
    const over = Math.max(t, Math.min(t + noTap + child.slow(ask, n), gate));
    const tap = t + child.answer(ask, n, t, gate);
    const point = `${ask}-${n}`;
    const end = Math.min(tap, over);
    held.push({ point, at: end });
    latest[point] = Math.max(gate, t);
    return { end, tapped: tap < over, gate };
  };
  /** A stretch of free play from `t`, recorded with its gate. */
  const free = (point: string, t: number, end: number, timing: StretchTiming) => {
    held.push({ point, at: end });
    latest[point] = Math.max(latestEnd(timing.rest), timing.earliest ?? -Infinity, t);
    return end;
  };

  // Scene 0, then free play (ready after three things played, or a minute).
  let t = wait('wake', 0, shortestWait(), NO_TAP_REST.afterWakeWait).end;
  t += WakeTiming.otherWakes;
  const start = t;
  t = free(
    'free-play',
    t,
    stretch(FREE_PLAY_STRETCH, t, child.play(0), child.every, (now, plays) => {
      return plays >= INTERACTIONS_BEFORE_HELENKA || now - start >= HELENKA_AT_LATEST_MS;
    }),
    FREE_PLAY_STRETCH,
  );
  // Scenes 1 to 4: her entrance, the two waits of the glasses, sun and gust, the box.
  t += total('enters');
  t = wait('basket', t, hintWait(GLASSES_HINTS), NO_TAP_REST.afterBasketWait).end + GLASSES_STEP;
  t = wait('glasses', t, hintWait(GLASSES_HINTS), NO_TAP_REST.afterGlassesWait).end + GLASSES_STEP;
  t += total('sun');
  t = wait('comfort', t, hintWait(COMFORT_HINTS), NO_TAP_REST.afterComfortWait).end;
  t += total('comfort') - hintWait(COMFORT_HINTS);
  // Scene 5: the free play before the patch wanders, then its catches.
  const patchRest = { quiet: PatchTiming.begin, rest: NO_TAP_REST.afterPatchRest };
  const restFrom = t;
  t = free(
    'patch-rest',
    t,
    stretch(patchRest, t, child.play(1), child.every, (now) => now - restFrom >= PatchTiming.begin),
    patchRest,
  );
  let bySelf = false;
  for (let catches = 0; catches < CATCHES; catches += 1) {
    const rest = restAfterPatchWait(catches, CATCHES, PatchTiming.selfAgain);
    if (bySelf) {
      // It goes on by itself, at the latest at the gate; a tap before the
      // gate leads again, past it the companion still does.
      const gate = latestEnd(rest);
      const from = t;
      const tap = t + child.answer('patch', catches, t, gate);
      const self = Math.min(t + PatchTiming.selfAgain, Math.max(t, gate));
      bySelf = tap >= self || pastGate(rest, tap);
      t = Math.min(tap, self);
      held.push({ point: `patch-self-${catches}`, at: t });
      latest[`patch-self-${catches}`] = Math.max(gate, from);
    } else {
      const { end, tapped, gate } = wait('patch', t, hintWait(PATCH_HINTS), rest);
      bySelf = !tapped || end >= gate;
      t = end;
    }
    t += NO_TAP_REST.chase;
  }
  t += PatchTiming.dim;
  // Scene 6: the bowl set down; a bite starts the wait again, a kept bite
  // follows at once, but past the gate the cats share instead.
  t += BRISK.bowlServe;
  let biteFrom = -Infinity;
  for (let bites = 0; bites < TREATS; bites += 1) {
    // A tap during the bite (at its start, the earliest) is kept only before
    // the gate, and a kept bite is carried out even if the gate passes meanwhile.
    const kept =
      bites > 0 && child.keepsBite(bites - 1) && !pastGate(NO_TAP_REST.afterBowlWait, biteFrom);
    if (kept) {
      biteFrom = t;
      t += BITE;
      continue;
    }
    const { end, tapped, gate } = wait('bowl', t, hintWait(BOWL_HINTS), NO_TAP_REST.afterBowlWait);
    t = end;
    if (!tapped || end >= gate) {
      break;
    }
    biteFrom = t;
    t += BITE;
  }
  t += MOTION.bowl;
  // Scene 7: the evening comes not before EARLIEST_DUSK.
  const evening = { quiet: NightTiming.free, rest: NO_TAP_REST.evening, earliest: EARLIEST_DUSK };
  const eveningFrom = t;
  t = free(
    'evening',
    t,
    stretch(evening, t, child.play(2), child.every, (now) => now - eveningFrom >= NightTiming.free),
    evening,
  );
  const noTapEvening = WAITS.night + MOTION.night - NightTiming.free;
  t += Math.min(NO_TAP_REST.eveningShortest + child.answer('night', 0, t, Infinity), noTapEvening);
  return { end: t, held, latest };
}

const NEVER = Infinity;
/** No tap at all, the room as quick as it can be. */
const NO_TAP: Child = {
  answer: () => NEVER,
  slow: () => 0,
  keepsBite: () => false,
  play: () => 0,
  every: 4_000,
};
/** Every ask done at once, three quick things in scene 1, no play. */
const SHORTEST: Child = {
  ...NO_TAP,
  answer: (ask, n) => (ask === 'bowl' && n > 0 ? NEVER : 0),
  play: (n) => (n === 0 ? 3_000 : 0),
  every: 1_000,
};
/** Every ask done at once, playing all the time. */
const ALWAYS: Child = { ...SHORTEST, play: () => NEVER, every: 4_000 };
/** The hint wait of each ask with every hint shown at once. */
const HINT_WAIT: Readonly<Record<Ask, number>> = {
  wake: shortestWait(),
  basket: hintWait(GLASSES_HINTS),
  glasses: hintWait(GLASSES_HINTS),
  comfort: hintWait(COMFORT_HINTS),
  patch: hintWait(PATCH_HINTS),
  bowl: hintWait(BOWL_HINTS),
  night: NightTiming.restAlone,
};
/** The s5 reviewer's path: every ask answered just before it would go on by itself, constant play. */
const LATE_THEN_PLAY: Child = {
  ...NO_TAP,
  answer: (ask) => HINT_WAIT[ask] - STEP,
  play: () => NEVER,
};
/** s6 review case 1: plays to the gate in scene 1, then ignores the glasses, whose hint lines never arrive. */
const PLAY_THEN_SLOW_GLASSES: Child = {
  ...SHORTEST,
  answer: (ask) => (ask === 'basket' || ask === 'glasses' ? NEVER : 0),
  slow: (ask) => (ask === 'basket' || ask === 'glasses' ? NEVER : 0),
  play: (n) => (n === 0 ? NEVER : 0),
  every: 4_000,
};

/** A small deterministic random source (mulberry32). */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * A random child in a random room: answers at once, any time, just before
 * the self-start or never; hints slow by any amount or never shown; kept
 * bites or not; plays any while.
 */
function randomChild(next: () => number): Child {
  // Whole model steps, so that a stretch ends on its step.
  const steps = (most: number): number => Math.round(next() * (most / STEP)) * STEP;
  const pick = (ask: Ask): number => {
    const r = next();
    return r < 0.2 ? 0 : r < 0.45 ? steps(60_000) : r < 0.7 ? HINT_WAIT[ask] - STEP : NEVER;
  };
  const slowly = (): number => {
    const r = next();
    return r < 0.4 ? 0 : r < 0.8 ? steps(120_000) : NEVER;
  };
  const answerOf = new Map<string, number>();
  const slows = new Map<string, number>();
  const keeps = new Map<number, boolean>();
  const plays = [0, 1, 2].map(() => (next() < 0.3 ? NEVER : steps(400_000)));
  return {
    answer: (ask, n) => {
      const key = `${ask}-${n}`;
      const value = answerOf.get(key) ?? pick(ask);
      answerOf.set(key, value);
      return value;
    },
    slow: (ask, n) => {
      const key = `${ask}-${n}`;
      const value = slows.get(key) ?? slowly();
      slows.set(key, value);
      return value;
    },
    keepsBite: (n) => {
      const value = keeps.get(n) ?? next() < 0.5;
      keeps.set(n, value);
      return value;
    },
    play: (n) => plays[n] ?? 0,
    every: 1_000 + Math.floor(next() * 8_000),
  };
}

/**
 * Around each gate: a room whose hints never end, and a child who answers
 * every wait `offset` ms from its gate (just before it, at it, just after),
 * keeps every bite and plays all the time.
 */
function aroundGates(offset: number): Child {
  return {
    ...NO_TAP,
    answer: (_ask, _n, start, gate) => Math.max(0, gate - start + offset),
    slow: () => NEVER,
    keepsBite: () => true,
    play: () => NEVER,
  };
}

/** The waits and stretches that ended after the latest end the budget leaves them. */
function overrun(path: Path): string[] {
  return path.held
    .filter(({ point, at }) => at > (path.latest[point] ?? Infinity))
    .map(({ point, at }) => `${point} at ${at}`);
}

/** What is wrong with a path: before 5:00, no room left for sound in the budget, overruns. */
function outside(path: Path): string[] {
  return [
    ...(path.end < FIVE_MINUTES ? [`ends at ${path.end}, before five minutes`] : []),
    // The sound allowance on top still fits the budget, and so under ten minutes.
    ...(path.end + SOUND_SLACK > SESSION.upper ? [`ends at ${path.end}, no room for sound`] : []),
    ...(path.end + SOUND_SLACK > TEN_MINUTES ? [`ends at ${path.end}, near ten minutes`] : []),
    ...overrun(path),
  ];
}

describe('the whole story within the session budget', () => {
  it('keeps the named paths within 5:00 and the budget, sound allowance included', () => {
    const lengths = [
      NO_TAP,
      SHORTEST,
      ALWAYS,
      LATE_THEN_PLAY,
      PLAY_THEN_SLOW_GLASSES,
      ...[-STEP, 0, STEP].map(aroundGates),
    ].map(run);
    expect(lengths.flatMap(outside)).toEqual([]);
    // The table in docs/scenario-preview-1.md, to the second.
    expect(lengths.map(({ end }) => Math.round(end / 1_000))).toEqual([
      548, 300, 559, 564, 413, 564, 564, 564,
    ]);
  });

  it('keeps 5,000 random paths and rooms within 5:00 and the budget, sound allowance included', () => {
    const next = random(7);
    const wrong = Array.from({ length: 5_000 }, () => outside(run(randomChild(next)))).flat();
    expect(wrong).toEqual([]);
  });

  it('holds no stretch for a child that stops playing', () => {
    for (const timing of [
      FREE_PLAY_STRETCH,
      { quiet: PatchTiming.begin, rest: NO_TAP_REST.afterPatchRest },
    ]) {
      expect(stretch(timing, 0, 0, 4_000, (now) => now >= timing.quiet)).toBe(timing.quiet);
    }
    // Scene 1 with no tap: Mrs Helenka after a minute.
    expect(stretch(FREE_PLAY_STRETCH, 0, 0, 4_000, (now) => now >= HELENKA_AT_LATEST_MS)).toBe(
      HELENKA_AT_LATEST_MS,
    );
  });
});
