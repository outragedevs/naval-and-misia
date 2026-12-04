import { describe, expect, it } from 'vitest';
import { CAT_NAMES, HELENKA_POSES, HELENKA_RIG, POSES, RIGS, ROOM_LAYOUT } from './art';
import { resolvePose } from './rig';
import {
  answerHint,
  basketPush,
  companionLook,
  companionLooks,
  glassesOnAt,
  dresserZone,
  fetchStance,
  GlassesBeat,
  GlassesTiming,
  handOverStance,
  HINTS,
  pushStance,
  SEARCH,
  STEP_TURN,
  watchStance,
  storyTap,
  hintGiveUp,
  longestWait,
} from './glasses';
import { PlayClock } from './clock';
import { narratorHintReply } from './hints';
import { handAtHandOver, HAND_OVER_FACING, helenkaSpot, nearHand } from './helenka';
import { anchorInRig, anchorInRoom } from './held';
import { catReach, rigAnchor, walkArea, type TapResult } from './play';
import { asideRect, propRect } from './props';
import type { StoryEffect, StoryHint, StoryTap } from './story';
import { NarratorRequests } from '../sound/availability';
import { NARRATOR_FILE_WAIT } from '../sound/events';
import { dropsLateFile } from '../sound/late';

const ZONE = dresserZone(ROOM_LAYOUT);
const HELENKA = helenkaSpot(ROOM_LAYOUT, { rig: HELENKA_RIG, poses: HELENKA_POSES });

/** The attempt number of the last hint asked for among `effects`, or -1. */
function lastAttempt(effects: readonly StoryEffect[]): number {
  let attempt = -1;
  for (const effect of effects) {
    if (effect.kind === 'hint') {
      attempt = effect.attempt;
    }
  }
  return attempt;
}

/**
 * Runs a beat frame by frame (16 ms) from `from` to `to`, collecting the
 * effects. As the scene does, every hint asked for is reported shown at once,
 * unless `shown` says the scene could not show it (a busy companion, say);
 * a last ask (`final`) not shown is reported given up at once.
 */
function run(
  beat: GlassesBeat,
  from: number,
  to: number,
  shown: (hint: StoryHint) => boolean = () => true,
): StoryEffect[] {
  const effects: StoryEffect[] = [];
  for (let now = from; now <= to; now += 16) {
    const frame = beat.update(now);
    effects.push(...frame);
    for (const effect of frame) {
      if (effect.kind === 'hint' && shown(effect.hint)) {
        effects.push(
          ...beat.report({ kind: 'hint-shown', hint: effect.hint, attempt: effect.attempt }, now),
        );
      } else if (effect.kind === 'hint' && effect.final === true) {
        // The last ask, not shown: answered at once, as the scene does.
        effects.push(...beat.report({ kind: 'hint-given-up', attempt: effect.attempt }, now));
      }
    }
  }
  return effects;
}

/** Whether `value` lies in [low, high). */
const inRange = (value: number, low: number, high: number) => value >= low && value < high;

const kinds = (effects: readonly StoryEffect[]) => effects.map((effect) => effect.kind);
const hints = (effects: readonly StoryEffect[]) =>
  effects.flatMap((effect) => (effect.kind === 'hint' ? [effect.hint] : []));
const DRESSER: StoryTap = { kind: 'dresser' };

describe('a tap near the dresser', () => {
  const inside = { x: 1400, y: 600 };
  const outside = { x: 600, y: 860 };
  it.each<[string, TapResult, { x: number; y: number }, StoryTap['kind']]>([
    ['the furniture there', { kind: 'none' }, inside, 'dresser'],
    ['the floor right in front', { kind: 'floor', point: inside }, inside, 'dresser'],
    ['a cat there', { kind: 'cat', cat: 'misia' }, inside, 'cat'],
    ['Mrs Helenka there', { kind: 'helenka' }, inside, 'helenka'],
    ['a toy there', { kind: 'prop', prop: 'box', point: inside }, inside, 'prop'],
    ['the floor elsewhere', { kind: 'floor', point: outside }, outside, 'floor'],
    ['nothing elsewhere', { kind: 'none' }, outside, 'none'],
  ])('maps a tap on %s', (_name, result, point, expected) => {
    expect(storyTap(result, point, ZONE).kind).toBe(expected);
  });

  it('covers the dresser, the basket in both places and the glasses, with room to spare', () => {
    for (const rect of [
      propRect(ROOM_LAYOUT, 'dresser'),
      propRect(ROOM_LAYOUT, 'basket'),
      asideRect(ROOM_LAYOUT, 'basket'),
      propRect(ROOM_LAYOUT, 'glasses'),
      propRect(ROOM_LAYOUT, 'glasses-peek'),
    ]) {
      expect(rect.x).toBeGreaterThan(ZONE.x + 30);
      expect(rect.y).toBeGreaterThan(ZONE.y + 10);
      expect(rect.x + rect.width).toBeLessThan(ZONE.x + ZONE.width - 30);
      expect(rect.y + rect.height).toBeLessThan(ZONE.y + ZONE.height);
    }
    // The floor in front stays for walking.
    expect(ZONE.y + ZONE.height).toBeLessThan(780);
  });
});

describe("the companion cat's look", () => {
  it.each([
    ['resting on the floor or on the windowsill', { resting: true, scripted: false }, true],
    ['walking, jumping, reacting or twitching', { resting: false, scripted: false }, false],
    ['doing a step of the story', { resting: true, scripted: true }, false],
  ] as const)('is given when the companion is %s: %s', (_name, companion, looks) => {
    expect(companionLooks(companion)).toBe(looks);
  });
});

describe("the companion's look is always a visible change", () => {
  it.each([
    ['facing away, with motion', -1, false],
    ['facing away, reduced motion', -1, true],
    ['already facing the dresser, with motion', 1, false],
    ['already facing the dresser, reduced motion', 1, true],
  ] as const)('%s', (_name, facing, reduced) => {
    // The cat stands left of the dresser.
    for (const perch of ['floor', 'sill'] as const) {
      const plan = companionLook(facing, 1_000, 1_400, perch, reduced);
      expect(plan.turn).toBe(facing === 1 ? undefined : 1);
      expect(plan.hold).toBeGreaterThanOrEqual(1_000);
      expect(plan.animate).toBe(!reduced);
      // A held change whichever way it faced: never an empty one. On the
      // floor the look pose, on the sill wide eyes and pricked ears.
      expect(plan.expression).toMatchObject(
        perch === 'floor' ? { kind: 'pose', pose: 'look' } : { kind: 'face', eyes: 'eyes-wide' },
      );
      const ears = plan.expression.kind === 'face' ? plan.expression.ears : 1;
      expect(ears).toBeGreaterThan(0);
    }
  });

  it.each(CAT_NAMES)("%s's look pose moves its head away from standing", (cat) => {
    const look = POSES[cat]['look'];
    const stand = POSES[cat]['stand'];
    expect(look).toBeDefined();
    expect(stand).toBeDefined();
    if (!look || !stand) {
      return;
    }
    const head = (pose: typeof look) => resolvePose(RIGS[cat], pose).parts['head'];
    const [a, b] = [head(look), head(stand)];
    expect(
      a && b && Math.abs(a.angle - b.angle) + Math.hypot(a.x - b.x, a.y - b.y),
    ).toBeGreaterThan(5);
  });
});

describe('where the cats stand for their steps', () => {
  const area = {
    naval: walkArea(ROOM_LAYOUT, 'naval', RIGS.naval),
    misia: walkArea(ROOM_LAYOUT, 'misia', RIGS.misia),
  };
  const reach = { naval: catReach('naval', RIGS.naval), misia: catReach('misia', RIGS.misia) };
  const within = (point: { x: number; y: number }, rect: typeof area.naval) =>
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height;

  it('lets Naval push the basket from its left towards its aside place', () => {
    const push = pushStance(ROOM_LAYOUT, reach.naval, area.naval);
    const basket = propRect(ROOM_LAYOUT, 'basket');
    expect(within(push.at, area.naval)).toBe(true);
    expect(push.facing).toBe(1);
    expect(push.at.x).toBeLessThan(basket.x);
    const { from, to } = basketPush(ROOM_LAYOUT);
    expect(to.x).toBeGreaterThan(from.x);
    expect(from).toEqual({ x: basket.x, y: basket.y });
  });

  it("sends Naval out of the way afterwards: nearer the viewer, left of Misia's steps", () => {
    const watch = watchStance(ROOM_LAYOUT, reach.naval, area.naval);
    expect(within(watch.at, area.naval)).toBe(true);
    expect(watch.facing).toBe(1);
    const fetch = fetchStance(ROOM_LAYOUT, reach.misia, area.misia);
    expect(watch.at.y - fetch.at.y).toBeGreaterThan(80);
    // His head stays left of where Misia stands for both her steps.
    expect(watch.at.x + reach.naval).toBeLessThan(fetch.at.x - reach.misia / 2);
  });

  it('lets Misia reach for the glasses and hand them to Mrs Helenka, facing her', () => {
    const fetch = fetchStance(ROOM_LAYOUT, reach.misia, area.misia);
    const glasses = propRect(ROOM_LAYOUT, 'glasses');
    expect(within(fetch.at, area.misia)).toBe(true);
    expect(fetch.facing).toBe(1);
    // Her head (about `reach` in front of her anchor) over the glasses.
    expect(fetch.at.x).toBeLessThan(glasses.x + glasses.width / 2);
    expect(fetch.at.x + reach.misia).toBeGreaterThan(glasses.x + glasses.width / 2);
    const take = nearHand({ rig: HELENKA_RIG, poses: HELENKA_POSES }, 'take');
    const hand = { x: HELENKA.x + take.x, y: HELENKA.y + take.y };
    const handOver = handOverStance(hand, reach.misia, area.misia);
    expect(within(handOver.at, area.misia)).toBe(true);
    expect(handOver.facing).toBe(-1);
    expect(handOver.at.x).toBeGreaterThan(hand.x);
    expect(handOver.at.x - reach.misia).toBeLessThan(hand.x);
  });
});

/** A beat at the moment Misia has delivered the glasses (at 40 s): she takes them. */
function taking(): GlassesBeat {
  const beat = new GlassesBeat();
  beat.enter(0);
  beat.tap(DRESSER, 5_000);
  beat.report({ kind: 'basket-pushed' }, 20_000);
  beat.tap(DRESSER, 21_000);
  beat.report({ kind: 'glasses-delivered' }, 40_000);
  expect(beat.progress()).toBe('taking');
  return beat;
}
/** When she puts them on between `from` and `to`, if she does. */
const onAt = (beat: GlassesBeat, from: number, to: number): number | undefined => {
  for (let now = from; now <= to; now += 4) {
    if (beat.update(now).some((effect) => effect.kind === 'helenka-glasses-on')) {
      return now;
    }
  }
  return undefined;
};

describe('scene 2: the glasses', () => {
  it('goes from the basket to the glasses on her nose with two taps near the dresser', () => {
    const beat = new GlassesBeat();
    expect(beat.enter(0)).toEqual([]);
    // She searches, bending down by the dresser too.
    const searching = run(beat, 0, 5_000);
    expect(searching).toContainEqual({ kind: 'helenka-pose', pose: 'touch-nose' });
    // First tap: Naval pushes the basket aside; she stops to watch.
    expect(beat.handlesTap(DRESSER)).toBe(true);
    // (She is bending down, turned away: she straightens up first, still
    // turned to the room, and turns to the dresser to watch once upright.)
    expect(beat.tap(DRESSER, 5_000)).toEqual([
      { kind: 'helenka-pose', pose: 'stand' },
      { kind: 'push-basket' },
    ]);
    // Taps while he pushes are heard and skip nothing.
    expect(beat.tap(DRESSER, 5_500)).toEqual([{ kind: 'glasses-heard' }]);
    expect(run(beat, 5_000, 5_000 + GlassesTiming.straighten - 4)).toEqual([]);
    expect(run(beat, 5_000 + GlassesTiming.straighten, 30_000)).toEqual([
      { kind: 'helenka-face', facing: 1 },
    ]);
    // A report out of turn changes nothing.
    expect(beat.report({ kind: 'glasses-delivered' }, 30_000)).toEqual([]);
    expect(beat.report({ kind: 'basket-pushed' }, 30_000)).toEqual([]);
    expect(beat.progress()).toBe('open');
    // The whole glasses in view: she searches on until the second tap.
    expect(run(beat, 30_000, 31_000)).toContainEqual({ kind: 'helenka-pose', pose: 'touch-nose' });
    expect(beat.tap(DRESSER, 31_000)).toEqual([
      { kind: 'helenka-pose', pose: 'stand' },
      { kind: 'fetch-glasses' },
    ]);
    expect(beat.tap(DRESSER, 31_500)).toEqual([{ kind: 'glasses-heard' }]);
    expect(beat.report({ kind: 'glasses-delivered' }, 40_000)).toEqual([
      { kind: 'helenka-pose', pose: 'take' },
      { kind: 'helenka-take-glasses' },
    ]);
    expect(beat.tap(DRESSER, 40_200)).toEqual([{ kind: 'glasses-heard' }]);
    expect(beat.done(40_500)).toBe(false);
    // She holds them until Misia has stepped clear of them, then shows them
    // a moment longer.
    expect(kinds(run(beat, 40_000, 40_496))).toEqual([]);
    expect(beat.report({ kind: 'glasses-clear' }, 40_500)).toEqual([]);
    expect(kinds(run(beat, 40_512, 40_500 + GlassesTiming.takeToWear - 16))).toEqual([]);
    // She puts them on, delighted, then stands, happy: done.
    const wearing = run(beat, 40_500 + GlassesTiming.takeToWear, 40_500 + GlassesTiming.takeToWear);
    expect(wearing).toEqual([
      { kind: 'helenka-glasses-on' },
      { kind: 'sound', sound: 'glasses-on' },
      { kind: 'helenka-pose', pose: 'delighted' },
      { kind: 'sound', sound: 'helenka-delighted' },
    ]);
    expect(beat.done(42_000)).toBe(true);
    const after = run(beat, 41_600, 60_000);
    expect(after).toEqual([{ kind: 'helenka-pose', pose: 'stand' }]);
    // Afterwards taps near the dresser are free play's again; she still answers.
    expect(beat.handlesTap(DRESSER)).toBe(false);
    expect(beat.tap({ kind: 'helenka' }, 61_000)).toEqual([
      { kind: 'sound', sound: 'helenka-tender' },
      { kind: 'helenka-nod' },
    ]);
  });

  it('puts them on a moment after Misia has stepped clear of them', () => {
    const beat = taking();
    expect(onAt(beat, 40_000, 41_196)).toBeUndefined();
    beat.report({ kind: 'glasses-clear' }, 41_200);
    // A second report changes nothing.
    beat.report({ kind: 'glasses-clear' }, 41_800);
    expect(onAt(beat, 41_200, 45_000)).toBe(41_200 + GlassesTiming.takeToWear);
    expect(glassesOnAt(40_000, 41_200)).toBe(41_200 + GlassesTiming.takeToWear);
  });

  it('puts them on after at most handClearMax when Misia never steps clear', () => {
    const beat = taking();
    expect(onAt(beat, 40_000, 45_000)).toBe(40_000 + GlassesTiming.handClearMax);
    expect(glassesOnAt(40_000, undefined)).toBe(40_000 + GlassesTiming.handClearMax);
    // Clear only after the longest wait: too late to matter.
    expect(glassesOnAt(40_000, 40_000 + GlassesTiming.handClearMax)).toBe(
      40_000 + GlassesTiming.handClearMax,
    );
    // A clear report after she has put them on changes nothing.
    expect(beat.report({ kind: 'glasses-clear' }, 44_000)).toEqual([]);
    expect(beat.progress()).toBe('happy');
  });

  it('turns her to watch only once she is upright, whatever pose a step finds her in', () => {
    // Each moment of her search: facing the dresser she just stands up; turned
    // to the room (bending down, straightening up) she stands up first and
    // turns a straightening's time later, never in the same frame.
    for (let tapAt = 0; tapAt < 14_000; tapAt += 250) {
      const beat = new GlassesBeat();
      beat.enter(0);
      const before = run(beat, 0, tapAt);
      let awayFromDresser = false;
      for (const effect of before) {
        if (effect.kind === 'helenka-face') {
          awayFromDresser = effect.facing === -1;
        }
      }
      const atTap = beat.tap(DRESSER, tapAt + 4);
      expect(atTap.some((effect) => effect.kind === 'helenka-face')).toBe(false);
      expect(atTap).toContainEqual({ kind: 'helenka-pose', pose: 'stand' });
      const turned = run(beat, tapAt + 4, tapAt + 4 + GlassesTiming.straighten - 4);
      expect(turned.some((effect) => effect.kind === 'helenka-face')).toBe(false);
      const later = run(beat, tapAt + 4 + GlassesTiming.straighten, tapAt + 4 + 5_000);
      expect(later.filter((effect) => effect.kind === 'helenka-face')).toEqual(
        awayFromDresser ? [{ kind: 'helenka-face', facing: 1 }] : [],
      );
    }
  });

  it('hands over on her hand side whatever pose the second tap finds her in', () => {
    const art = { rig: HELENKA_RIG, poses: HELENKA_POSES };
    const area = walkArea(ROOM_LAYOUT, 'misia', RIGS.misia);
    const reach = catReach('misia', RIGS.misia);
    const carry = POSES.misia['carry'];
    if (!carry) {
      throw new Error('misia has no carry pose');
    }
    const mouthLocal = anchorInRig(RIGS.misia, carry, 'mouth');
    const origin = rigAnchor('misia', RIGS.misia);
    // Every moment of her search loop in the second wait (after the push),
    // every 250 ms: touching her nose, patting, bending down turned to the
    // room, straightening up, standing.
    for (let tapAt = 20_000; tapAt < 34_000; tapAt += 250) {
      const beat = new GlassesBeat();
      beat.enter(0);
      beat.tap(DRESSER, 1_000);
      run(beat, 1_000, 19_000);
      beat.report({ kind: 'basket-pushed' }, 19_000);
      let facing: 1 | -1 = 1;
      const follow = (effects: readonly StoryEffect[]): void => {
        for (const effect of effects) {
          if (effect.kind === 'helenka-face') {
            facing = effect.facing;
          }
        }
      };
      follow(run(beat, 19_000, tapAt));
      follow(beat.tap(DRESSER, tapAt + 4));
      // By the time Misia can be at her hand (she reaches under the dresser
      // first), she has turned to the hand-over side and stays so.
      follow(run(beat, tapAt + 4, tapAt + 4 + GlassesTiming.straighten + 16));
      expect({ tapAt, facing }).toEqual({ tapAt, facing: HAND_OVER_FACING });
      follow(run(beat, tapAt + 1_000, tapAt + 8_000));
      expect({ tapAt, facing }).toEqual({ tapAt, facing: HAND_OVER_FACING });
      // Worked out from the facing she has at the hand-over: Misia stands
      // on her hand side, and the glasses' grip travels from Misia's mouth
      // to the hand without passing her hand towards her body.
      const hand = handAtHandOver(art, HELENKA, facing);
      const stance = handOverStance(hand, reach, area);
      const mouth = anchorInRoom(mouthLocal, origin, stance.at, stance.facing);
      expect(Math.sign(stance.at.x - hand.x)).toBe(HAND_OVER_FACING);
      expect(Math.sign(mouth.x - hand.x)).toBe(HAND_OVER_FACING);
      expect(Math.sign(HELENKA.x - hand.x)).toBe(-HAND_OVER_FACING);
    }
  });

  it('answers taps on her at every step, and leaves cats, toys and the floor to free play', () => {
    const beat = new GlassesBeat();
    beat.enter(0);
    for (const tap of [
      { kind: 'cat', cat: 'naval' },
      { kind: 'floor', point: { x: 1, y: 1 } },
      { kind: 'none' },
    ] as const) {
      expect(beat.handlesTap(tap)).toBe(false);
    }
    expect(beat.handlesTap({ kind: 'helenka' })).toBe(true);
    beat.tap(DRESSER, 100);
    expect(beat.handlesTap({ kind: 'helenka' })).toBe(true);
  });

  it('lets a tap on her ask for the spoken clue while she searches', () => {
    const beat = new GlassesBeat();
    beat.enter(0);
    const helenka = { kind: 'helenka' } as const;
    const asked = beat.tap(helenka, 100);
    expect(asked).toMatchObject([{ kind: 'helenka-nod' }, { kind: 'hint', hint: 'narrator' }]);
    expect(beat.tap(helenka, 110)).toEqual([{ kind: 'helenka-nod' }]);
    expect(beat.tap(DRESSER, 200)).toContainEqual({ kind: 'hint-cancel' });
    expect(beat.tap(helenka, 210)).toEqual([
      { kind: 'sound', sound: 'helenka-tender' },
      { kind: 'helenka-nod' },
    ]);

    beat.report({ kind: 'basket-pushed' }, 1_000);
    const clue = beat.tap(helenka, 1_100).find((effect) => effect.kind === 'hint');
    expect(clue?.hint).toBe('narrator');
    if (!clue) {
      throw new Error('no spoken hint for the second search');
    }
    beat.report({ kind: 'hint-shown', hint: 'narrator', attempt: clue.attempt }, 1_100);
    expect(beat.tap(helenka, 2_000)).toEqual([{ kind: 'helenka-nod' }]);
  });

  it('keeps the visual hint sequence when the requested clue cannot be heard', () => {
    const beat = new GlassesBeat();
    const helenka = { kind: 'helenka' } as const;
    beat.enter(0);
    const clue = beat.tap(helenka, 100).find((effect) => effect.kind === 'hint');
    expect(clue).toMatchObject({ hint: 'narrator', direct: true });
    if (!clue) {
      throw new Error('no spoken hint to give up');
    }
    const reply = narratorHintReply(clue, 'unavailable');
    expect(reply).toEqual({ kind: 'hint-given-up', attempt: clue.attempt });
    if (reply) {
      beat.report(reply, 100);
    }
    expect(beat.tap(helenka, 200)).toEqual([{ kind: 'helenka-nod' }]);
    const first = GlassesTiming.firstHint;
    expect(hints(run(beat, first, first + GlassesTiming.nextHint + 16))).toEqual([
      'wiggle',
      'look',
    ]);
  });

  it('holds a clue requested on a touch until the audio unlocks', () => {
    const beat = new GlassesBeat();
    beat.enter(0);
    const clue = beat.tap({ kind: 'helenka' }, 100).find((effect) => effect.kind === 'hint');
    if (!clue) {
      throw new Error('no spoken hint to retry');
    }
    expect(narratorHintReply(clue, 'locked')).toBeUndefined();
    expect(narratorHintReply(clue, 'pending')).toBeUndefined();
    const retry = beat
      .update(100 + GlassesTiming.hintRetry)
      .find((effect) => effect.kind === 'hint');
    expect(retry).toEqual(clue);
    expect(narratorHintReply(clue, 'played')).toEqual({
      kind: 'hint-shown',
      hint: 'narrator',
      attempt: clue.attempt,
    });
    expect(narratorHintReply({ ...clue, final: true }, 'locked')).toEqual({
      kind: 'hint-given-up',
      attempt: clue.attempt,
    });
  });

  it('lets timed visual clues go on while the touched clue’s file is pending', () => {
    const beat = new GlassesBeat();
    beat.enter(0);
    const wiggleAt = GlassesTiming.firstHint;
    const direct = beat
      .tap({ kind: 'helenka' }, wiggleAt - GlassesTiming.hintRetry)
      .find((effect) => effect.kind === 'hint');
    if (!direct) {
      throw new Error('no direct clue');
    }
    expect(narratorHintReply(direct, 'later')).toBeUndefined();
    expect(hints(beat.update(wiggleAt - 1))).toEqual([]);
    const due = beat.update(wiggleAt);
    const wiggle = due.find((effect) => effect.kind === 'hint' && effect.hint === 'wiggle');
    if (!wiggle || wiggle.kind !== 'hint') {
      throw new Error('the timed wiggle did not run at its due time');
    }
    expect(due).toContainEqual(direct);
    expect(wiggle.attempt).not.toBe(direct.attempt);
    beat.report({ kind: 'hint-shown', hint: 'wiggle', attempt: wiggle.attempt }, wiggleAt);
    const lookAt = wiggleAt + GlassesTiming.nextHint;
    expect(hints(beat.update(lookAt - 1))).not.toContain('look');
    expect(hints(beat.update(lookAt))).toContain('look');
  });

  it('keeps only the direct voice when the timed narrator slot comes due', () => {
    const beat = new GlassesBeat();
    beat.enter(0);
    const narratorAt = GlassesTiming.firstHint + 2 * GlassesTiming.nextHint + 32;
    run(beat, 0, narratorAt - GlassesTiming.hintRetry);
    const direct = beat
      .tap({ kind: 'helenka' }, narratorAt - GlassesTiming.hintRetry)
      .find((effect) => effect.kind === 'hint');
    if (!direct) {
      throw new Error('no direct clue');
    }
    const due = beat.update(narratorAt).filter((effect) => effect.kind === 'hint');
    expect(due).toEqual([direct]);
  });

  it.each([
    { directAnswer: 'played', fallback: undefined, deadline: undefined },
    { directAnswer: 'later', fallback: 'played', deadline: undefined },
    { directAnswer: 'later', fallback: 'later', deadline: true },
  ] as const)(
    'keeps one timed fallback within its original window (direct: $directAnswer, fallback: $fallback)',
    ({ directAnswer, fallback, deadline }) => {
      const beat = new GlassesBeat();
      beat.enter(0);
      // Use the exact due frames for this schedule.
      for (const at of [7_000, 14_000]) {
        const visual = beat.update(at).find((effect) => effect.kind === 'hint');
        if (!visual) {
          throw new Error('no visual clue');
        }
        beat.report({ kind: 'hint-shown', hint: visual.hint, attempt: visual.attempt }, at);
      }
      const direct = beat.tap({ kind: 'helenka' }, 14_500).find((effect) => effect.kind === 'hint');
      if (!direct) {
        throw new Error('no direct clue');
      }
      expect(beat.update(21_000).filter((effect) => effect.kind === 'hint')).toEqual([direct]);
      const final = { ...direct, final: true } as const;
      expect(beat.update(22_500).filter((effect) => effect.kind === 'hint')).toEqual([final]);
      const directReply = narratorHintReply(final, directAnswer);
      if (directReply) {
        beat.report(directReply, 22_500);
      }

      const timed = beat.update(23_000).find((effect) => effect.kind === 'hint');
      expect(timed?.hint).toBe(fallback ? 'narrator' : undefined);
      expect(timed?.direct).toBeUndefined();
      if (timed && fallback) {
        const reply = narratorHintReply(timed, fallback);
        if (reply) {
          beat.report(reply, 23_000);
        }
      }
      expect(beat.update(28_999).find((effect) => effect.kind === 'hint')?.final).toBeUndefined();
      expect(beat.update(29_000).find((effect) => effect.kind === 'hint')?.final).toBe(deadline);
    },
  );

  it.each(['locked', 'unavailable'] as const)(
    'lets a touch ask after the timed voice was %s and keeps the second round on schedule',
    (initialAnswer) => {
      const beat = new GlassesBeat();
      const helenka = { kind: 'helenka' } as const;
      beat.enter(0);
      const timedAt = GlassesTiming.firstHint + 2 * GlassesTiming.nextHint + 32;
      run(beat, 0, timedAt - 32);
      const timed = beat.update(timedAt).find((effect) => effect.kind === 'hint');
      if (!timed) {
        throw new Error('no timed clue');
      }
      expect(timed.hint).toBe('narrator');
      const skipped = narratorHintReply(timed, initialAnswer);
      expect(skipped).toEqual({ kind: 'hint-skipped', attempt: timed.attempt });
      if (skipped) {
        beat.report(skipped, timedAt);
      }

      const tappedAt = timedAt + 500;
      const direct = beat.tap(helenka, tappedAt).find((effect) => effect.kind === 'hint');
      if (!direct) {
        throw new Error('no direct clue after the silent round');
      }
      expect(direct).toMatchObject({ hint: 'narrator', direct: true });
      expect(narratorHintReply(direct, 'locked')).toBeUndefined();
      const retryAt = tappedAt + GlassesTiming.hintRetry;
      expect(beat.update(retryAt)).toContainEqual(direct);
      const heard = narratorHintReply(direct, 'played');
      if (heard) {
        beat.report(heard, retryAt);
      }
      expect(beat.tap(helenka, retryAt + 1)).toEqual([{ kind: 'helenka-nod' }]);

      const second = timedAt + GlassesTiming.hintsAgain;
      expect(hints(run(beat, second, second + 2 * GlassesTiming.nextHint + 32))).toEqual([
        'wiggle',
        'look',
      ]);
    },
  );

  it('a late direct request does not extend the last quiet pause', () => {
    const beat = new GlassesBeat();
    beat.enter(0);
    const silence = (at: number): void => {
      const clue = beat.update(at).find((effect) => effect.kind === 'hint');
      if (!clue || clue.hint !== 'narrator') {
        throw new Error('no timed clue');
      }
      const skipped = narratorHintReply(clue, 'locked');
      if (skipped) {
        beat.report(skipped, at);
      }
    };
    const first = GlassesTiming.firstHint + 2 * GlassesTiming.nextHint + 32;
    run(beat, 0, first - 32);
    silence(first);
    const second = first + GlassesTiming.hintsAgain;
    const lastClue = second + 2 * GlassesTiming.nextHint + 32;
    run(beat, second, lastClue - 32);
    silence(lastClue);

    const end = lastClue + GlassesTiming.hintsAgain;
    expect(beat.tap({ kind: 'helenka' }, end - 20)).toContainEqual(
      expect.objectContaining({ kind: 'hint', hint: 'narrator', direct: true }),
    );
    expect(
      beat
        .update(end)
        .map(({ kind }) => kind)
        .slice(-3),
    ).toEqual(['hint-cancel', 'helenka-pose', 'push-basket']);
  });

  it('only nods when the timed clue already spoke', () => {
    const beat = new GlassesBeat();
    beat.enter(0);
    const timedAt = GlassesTiming.firstHint + 2 * GlassesTiming.nextHint + 32;
    expect(hints(run(beat, 0, timedAt))).toEqual(['wiggle', 'look', 'narrator']);
    expect(beat.tap({ kind: 'helenka' }, timedAt + 500)).toEqual([{ kind: 'helenka-nod' }]);
  });

  it('gives the hints in order when nobody taps near the dresser, then again, gently', () => {
    const beat = new GlassesBeat();
    beat.enter(0);
    const first = GlassesTiming.firstHint;
    const next = GlassesTiming.nextHint;
    expect(hints(run(beat, 0, first - 32))).toEqual([]);
    expect(hints(run(beat, first - 16, first + 16))).toEqual(['wiggle']);
    expect(hints(run(beat, first + 32, first + next + 16))).toEqual(['look']);
    const third = run(beat, first + next + 32, first + 2 * next + 16);
    expect(hints(third)).toEqual(['narrator']);
    // A quiet while, then from the start.
    const again = first + 2 * next + GlassesTiming.hintsAgain;
    expect(hints(run(beat, first + 2 * next + 32, again - 32))).toEqual([]);
    expect(hints(run(beat, again - 16, again + 16))).toEqual(['wiggle']);
    expect(HINTS).toEqual(['wiggle', 'look', 'narrator']);
  });

  it('counts a hint only once it was shown, asking again until then', () => {
    const beat = new GlassesBeat();
    beat.enter(0);
    const first = GlassesTiming.firstHint;
    const lookDue = first + GlassesTiming.nextHint;
    // The wiggle was shown; the companion is busy for a while when its look is due.
    run(beat, 0, first + 16);
    const busyUntil = lookDue + GlassesTiming.hintGiveUp - 1_000;
    const busy = run(beat, first + 32, busyUntil, (hint) => hint !== 'look');
    const asked = hints(busy);
    // The look is asked for again and again, gently spaced; nothing after it.
    expect(new Set(asked)).toEqual(new Set(['look']));
    expect(asked.length).toBeGreaterThan(5);
    expect(asked.length).toBeLessThanOrEqual((busyUntil - lookDue) / GlassesTiming.hintRetry + 1);
    // A report of another hint changes nothing.
    const attempt = lastAttempt(busy);
    expect(beat.report({ kind: 'hint-shown', hint: 'narrator', attempt }, busyUntil)).toEqual([]);
    // Once it could give its look, the narrator follows a full gap later.
    const after = run(
      beat,
      busyUntil + 16,
      busyUntil + GlassesTiming.hintRetry + GlassesTiming.nextHint + 48,
    );
    expect(hints(after)).toEqual(['look', 'narrator']);
  });

  it('never stalls: a hint that cannot be shown is skipped after a bounded wait', () => {
    const beat = new GlassesBeat();
    beat.enter(0);
    // Nothing can ever be shown (a companion kept busy, a sound that never
    // comes): each hint is asked for during hintGiveUp at most, then the next.
    const effects = run(beat, 0, 200_000, () => false);
    const asked = hints(effects);
    // The whole round comes and starts over: wiggle, look, narrator, wiggle...
    const order = asked.filter((hint, index) => hint !== asked[index - 1]);
    expect(order.slice(0, 5)).toEqual(['wiggle', 'look', 'narrator', 'wiggle', 'look']);
    // Each hint was asked for within its bound only (its last ask included).
    const perHint = hintGiveUp('narrator') / GlassesTiming.hintRetry + 2;
    expect(hintGiveUp('narrator')).toBeGreaterThanOrEqual(hintGiveUp('wiggle'));
    const longest = Math.max(
      ...asked.reduce<number[]>((counts, hint, index) => {
        if (hint === asked[index - 1]) {
          counts[counts.length - 1] = (counts.at(-1) ?? 0) + 1;
        } else {
          counts.push(1);
        }
        return counts;
      }, []),
    );
    expect(longest).toBeLessThanOrEqual(perHint);
    // The look is first asked for a full gap after the wiggle was skipped.
    const lookAt = effects.findIndex((effect) => effect.kind === 'hint' && effect.hint === 'look');
    expect(lookAt).toBeGreaterThan(0);
  });

  it.each([
    [5_700, true],
    [7_000, true],
    // Started after the last regular ask, confirmed by the last ask.
    [7_990, true],
    [8_100, false],
  ] as const)(
    "gives the narrator's line as long as its file may take (file ready after %i ms: heard %s)",
    (ready, heard) => {
      // One number for both limits; the other hints keep theirs.
      expect(hintGiveUp('narrator')).toBe(NARRATOR_FILE_WAIT);
      expect(hintGiveUp('wiggle')).toBe(GlassesTiming.hintGiveUp);
      expect(hintGiveUp('look')).toBe(GlassesTiming.hintGiveUp);
      const beat = new GlassesBeat();
      beat.enter(0);
      // The scene's narrator requests and a model of the sound engine: the
      // file arrives `ready` ms after the request, and the engine drops it
      // if that is NARRATOR_FILE_WAIT or later (dropsLateFile).
      const requests = new NarratorRequests();
      const channel = { starts: 0, busy: false };
      let requestAt = Infinity;
      let startedAt = Infinity;
      let narratorDue = Infinity;
      let countedAt = Infinity;
      let givenUpAt = Infinity;
      let wiggleAgainAt = Infinity;
      const apply = (effects: readonly StoryEffect[], now: number): void => {
        for (const effect of effects) {
          if (effect.kind === 'hint-cancel' && requests.cancel(channel)) {
            // narrator-cancel: the request on its way is stopped.
            channel.busy = false;
          }
          if (effect.kind !== 'hint') {
            continue;
          }
          if (effect.hint !== 'narrator') {
            if (narratorDue !== Infinity && effect.hint === 'wiggle') {
              wiggleAgainAt = Math.min(wiggleAgainAt, now);
            }
            const shown = {
              kind: 'hint-shown',
              hint: effect.hint,
              attempt: effect.attempt,
            } as const;
            apply(beat.report(shown, now), now);
            continue;
          }
          narratorDue = Math.min(narratorDue, now);
          const result = requests.attempt(channel, 'now', effect.attempt, effect.final === true);
          if (result.play) {
            requestAt = now;
            channel.busy = true;
          }
          if (result.answer !== 'later') {
            countedAt = Math.min(countedAt, now);
            const shown = {
              kind: 'hint-shown',
              hint: 'narrator',
              attempt: effect.attempt,
            } as const;
            apply(beat.report(shown, now), now);
          } else if (effect.final === true) {
            givenUpAt = now;
            apply(beat.report({ kind: 'hint-given-up', attempt: effect.attempt }, now), now);
          }
        }
      };
      for (let now = 0; now <= 90_000; now += 16) {
        if (wiggleAgainAt !== Infinity) {
          // The next round has begun: this hint is over.
          break;
        }
        if (channel.busy && now - requestAt >= Math.min(ready, NARRATOR_FILE_WAIT)) {
          channel.busy = false;
          if (!dropsLateFile({ fileWait: NARRATOR_FILE_WAIT }, ready)) {
            channel.starts += 1;
            startedAt = now;
          }
        }
        apply(beat.update(now), now);
      }
      // The hint ended when it was counted (heard) or given up (dropped);
      // the next round of hints is timed from then.
      const endedAt = Math.min(countedAt, givenUpAt);
      expect({
        asked: narratorDue < Infinity && requestAt === narratorDue,
        heard: startedAt < Infinity,
        counted: countedAt < Infinity,
        givenUp: givenUpAt < Infinity,
        // Heard when its file came...
        heardInTime: startedAt === Infinity || inRange(startedAt - requestAt, ready, ready + 16),
        // ...and counted at the next ask at the latest.
        countedSoon:
          countedAt === Infinity || inRange(countedAt - startedAt, 0, GlassesTiming.hintRetry + 1),
        // Given up at the first ask at or after the limit (asks come every
        // hintRetry, on whole frames).
        givenUpAtLimit:
          givenUpAt === Infinity ||
          inRange(
            givenUpAt - narratorDue,
            NARRATOR_FILE_WAIT,
            NARRATOR_FILE_WAIT + GlassesTiming.hintRetry + 16,
          ),
        nextRound: inRange(
          wiggleAgainAt - endedAt,
          GlassesTiming.hintsAgain,
          GlassesTiming.hintsAgain + 16,
        ),
      }).toEqual({
        asked: true,
        heard,
        counted: heard,
        givenUp: !heard,
        heardInTime: true,
        countedSoon: true,
        givenUpAtLimit: true,
        nextRound: true,
      });
    },
  );

  it('ties each hint attempt to its wait: a tap ends it, a late report of it is ignored', () => {
    const beat = new GlassesBeat();
    beat.enter(0);
    const first = GlassesTiming.firstHint;
    // The wiggle is asked for but not shown yet when the child taps.
    const stale = lastAttempt(run(beat, 0, first + 16, () => false));
    expect(stale).toBeGreaterThanOrEqual(0);
    // The tap ends the wait: what the attempt set going is dropped.
    expect(beat.tap(DRESSER, first + 100)).toContainEqual({ kind: 'hint-cancel' });
    beat.report({ kind: 'basket-pushed' }, 20_000);
    // A confirmation of the old attempt, arriving now, counts for nothing.
    expect(beat.report({ kind: 'hint-shown', hint: 'wiggle', attempt: stale }, 20_000)).toEqual([]);
    // The next wait asks anew, under a new attempt, and only that counts.
    const next = run(beat, 20_000, 20_000 + first + 16, () => false);
    expect(hints(next)).toEqual(['wiggle']);
    const fresh = lastAttempt(next);
    expect(fresh).not.toBe(stale);
    beat.report({ kind: 'hint-shown', hint: 'wiggle', attempt: fresh }, 20_000 + first + 32);
    expect(
      hints(run(beat, 20_000 + first + 48, 20_000 + first + GlassesTiming.nextHint + 64)),
    ).toEqual(['look']);
    // A skipped attempt drops what it set going, too.
    const skipped = run(beat, 40_000, 60_000, () => false);
    expect(skipped).toContainEqual({ kind: 'hint-cancel' });
  });

  it('starts the hints over after a step, and gives none while a cat is at work', () => {
    const beat = new GlassesBeat();
    beat.enter(0);
    run(beat, 0, GlassesTiming.firstHint + 16);
    beat.tap(DRESSER, 10_000);
    expect(hints(run(beat, 10_000, 60_000))).toEqual([]);
    beat.report({ kind: 'basket-pushed' }, 60_000);
    const open = run(beat, 60_000, 60_000 + GlassesTiming.firstHint + 16);
    expect(hints(open)).toEqual(['wiggle']);
  });

  it('turns her away from the dresser only to bend down, and back to face it', () => {
    const beat = new GlassesBeat();
    beat.enter(0);
    const turns = run(beat, 0, 20_000).filter(
      (effect) => effect.kind === 'helenka-face' || effect.kind === 'helenka-pose',
    );
    const bend = turns.findIndex(
      (effect) => effect.kind === 'helenka-pose' && effect.pose === 'bend-down',
    );
    expect(turns[bend - 1]).toEqual({ kind: 'helenka-face', facing: -1 });
    // She straightens up first, still turned away, and only then turns back.
    expect(turns.slice(bend + 1, bend + 4)).toEqual([
      { kind: 'helenka-pose', pose: 'stand' },
      { kind: 'helenka-face', facing: 1 },
      { kind: 'helenka-pose', pose: 'stand' },
    ]);
    expect(GlassesTiming.straighten).toBeGreaterThan(520);
    // A step begun while she bends down: she straightens up first, still
    // turned away, then turns to the dresser to watch.
    const mid = new GlassesBeat();
    mid.enter(0);
    run(mid, 0, GlassesTiming.touchNose + GlassesTiming.patSpot + 100);
    expect(mid.tap(DRESSER, 4_200)).toEqual([
      { kind: 'helenka-pose', pose: 'stand' },
      { kind: 'push-basket' },
    ]);
    expect(run(mid, 4_200, 4_200 + GlassesTiming.straighten + 16)).toEqual([
      { kind: 'helenka-face', facing: 1 },
    ]);
  });

  it('searches once per wait under reduced motion; the steps and hints still come', () => {
    const beat = new GlassesBeat({ repeat: false });
    beat.enter(0);
    // Up to just before the wait could start its step by itself.
    const end = SHORTEST_SELF_START - 1_000;
    const effects = run(beat, 0, end);
    const poses = effects.flatMap((effect) =>
      effect.kind === 'helenka-pose' ? [effect.pose] : [],
    );
    expect(poses).toEqual(SEARCH.map((step) => step.pose));
    expect(hints(effects).length).toBeGreaterThan(0);
    expect(beat.tap(DRESSER, end)).toContainEqual({ kind: 'push-basket' });
  });
});

/** The wait's length when every hint is shown at once: no step may start by itself sooner. */
const SHORTEST_SELF_START =
  GlassesTiming.firstHint +
  GlassesTiming.hintRounds * (2 * GlassesTiming.nextHint + GlassesTiming.hintsAgain);
/** Frame rounding of the beat's timers over one wait (each ask lands on a whole frame). */
const SLACK = 3_000;

/** When `kind` was first asked for in `run`'s frames from `from`, or Infinity. */
function firstAt(
  beat: GlassesBeat,
  from: number,
  to: number,
  kind: StoryEffect['kind'],
  shown: (hint: StoryHint) => boolean = () => true,
): { at: number; frame: readonly StoryEffect[] } {
  for (let now = from; now <= to; now += 16) {
    const frame = run(beat, now, now, shown);
    if (frame.some((effect) => effect.kind === kind)) {
      return { at: now, frame };
    }
  }
  return { at: Infinity, frame: [] };
}

describe('a wait for a tap near the dresser leads onward on its own', () => {
  it('starts both steps by themselves after two hint sequences, saying nothing more', () => {
    expect(GlassesTiming.hintRounds).toBe(2);
    const beat = new GlassesBeat();
    beat.enter(0);
    // Two full sequences: wiggle, look, narrator, quiet pause; twice.
    const push = firstAt(beat, 0, 400_000, 'push-basket');
    expect(push.at).toBeGreaterThanOrEqual(SHORTEST_SELF_START);
    expect(push.at).toBeLessThan(SHORTEST_SELF_START + SLACK);
    // As a tap would start it, with nothing that reads as a timer: no sound,
    // no narrator's line, no hint.
    expect(
      kinds(push.frame).filter((kind) => !['helenka-pose', 'helenka-face'].includes(kind)),
    ).toEqual(['push-basket']);
    expect(beat.progress()).toBe('pushing');
    // The second wait the same, counted afresh from the basket pushed aside.
    beat.report({ kind: 'basket-pushed' }, push.at + 5_000);
    const fetch = firstAt(beat, push.at + 5_000, push.at + 400_000, 'fetch-glasses');
    expect(fetch.at - (push.at + 5_000)).toBeGreaterThanOrEqual(SHORTEST_SELF_START);
    expect(fetch.at - (push.at + 5_000)).toBeLessThan(SHORTEST_SELF_START + SLACK);
    expect(
      kinds(fetch.frame).filter((kind) => !['helenka-pose', 'helenka-face'].includes(kind)),
    ).toEqual(['fetch-glasses']);
    // The scene completes: delivered, Misia clear, the glasses on.
    beat.report({ kind: 'glasses-delivered' }, fetch.at + 8_000);
    beat.report({ kind: 'glasses-clear' }, fetch.at + 8_500);
    run(beat, fetch.at + 8_500, fetch.at + 20_000);
    expect(beat.done(fetch.at + 20_000)).toBe(true);
  });

  it.each([
    ['sequence 1', GlassesTiming.firstHint + 4_000],
    ['sequence 2', SHORTEST_SELF_START - 10_000],
  ] as const)(
    'a tap during %s starts the step at once and the next wait counts afresh',
    (_, at) => {
      const beat = new GlassesBeat();
      beat.enter(0);
      run(beat, 0, at - 16);
      expect(kinds(beat.tap(DRESSER, at))).toContain('push-basket');
      // Nothing starts by itself during the step.
      expect(kinds(run(beat, at, at + 60_000))).not.toContain('fetch-glasses');
      const open = at + 60_000;
      beat.report({ kind: 'basket-pushed' }, open);
      // The new wait begins with the first hint, not where the old one stopped,
      // and gets its own two sequences.
      expect(hints(run(beat, open, open + GlassesTiming.firstHint - 16))).toEqual([]);
      const fetch = firstAt(beat, open, open + 400_000, 'fetch-glasses');
      expect(fetch.at - open).toBeGreaterThanOrEqual(SHORTEST_SELF_START);
      expect(fetch.at - open).toBeLessThan(SHORTEST_SELF_START + SLACK);
    },
  );

  it('starts by itself even when no hint can be shown (skipped and given up hints count)', () => {
    const beat = new GlassesBeat();
    beat.enter(0);
    const push = firstAt(beat, 0, 400_000, 'push-basket', () => false);
    expect(push.at).toBeGreaterThan(SHORTEST_SELF_START);
    expect(push.at).toBeLessThanOrEqual(longestWait() + SLACK);
  });

  it('counts only play time: a hidden page brings the step no sooner', () => {
    const beat = new GlassesBeat();
    const clock = new PlayClock();
    beat.enter(clock.now());
    let started = Infinity;
    for (let frame = 0; frame < 20_000 && started === Infinity; frame++) {
      // Ten minutes hidden halfway through the first sequence: the room is
      // not stepped meanwhile, and the first frame back adds one short frame.
      const now = clock.tick(frame === 1_000 ? 600_000 : 16);
      const effects = run(beat, now, now);
      if (effects.some((effect) => effect.kind === 'push-basket')) {
        started = now;
      }
    }
    expect(started).toBeGreaterThanOrEqual(SHORTEST_SELF_START);
    expect(started).toBeLessThan(SHORTEST_SELF_START + SLACK);
  });
});

/** A hint of any kind: whether it has begun, and a record of what started it. */
function hintThat(begun: boolean) {
  const started: string[] = [];
  return {
    started,
    hint: {
      begun: () => begun,
      start: () => {
        started.push('start');
        return true;
      },
    },
  };
}

describe('the confirm-only last ask of a hint (answerHint)', () => {
  it('gives a last ask up when nothing has begun, and starts nothing', () => {
    const { started, hint } = hintThat(false);
    expect(answerHint(true, hint)).toBe(false);
    expect(started).toEqual([]);
  });

  it('confirms a last ask when the hint has begun, without starting it again', () => {
    const { started, hint } = hintThat(true);
    expect(answerHint(true, hint)).toBe(true);
    expect(started).toEqual([]);
  });

  it('lets an ordinary ask start the hint', () => {
    const { started, hint } = hintThat(false);
    expect(answerHint(false, hint)).toBe(true);
    expect(started).toEqual(['start']);
  });

  // The narrator's line under the same rule, as the scene asks for it
  // (NarratorRequests behind gameSound.narratorHints): begun only once its
  // voice has started.
  for (const begun of [false, true]) {
    it(`narrator: a last ask ${begun ? 'confirms a line that has started' : 'with no line started gives up, asking for nothing'}`, () => {
      const requests = new NarratorRequests();
      const channel = { starts: 0, busy: false };
      const plays: number[] = [];
      const narrator = {
        begun: () => requests.attempt(channel, 'now', 1, true).answer === 'played',
        start: () => {
          const result = requests.attempt(channel, 'now', 1);
          if (result.play) {
            plays.push(1);
          }
          return result.answer !== 'later';
        },
      };
      if (begun) {
        // An ordinary ask asked for the line; its voice has started since.
        answerHint(false, narrator);
        channel.starts = 1;
      }
      const asked = plays.length;
      expect(answerHint(true, narrator)).toBe(begun);
      expect(plays.length).toBe(asked);
    });
  }
});

describe("what a step's story turn lasts for (STEP_TURN)", () => {
  it("ends the push with Naval's step, and the fetch only once she wears the glasses too", () => {
    expect(STEP_TURN['push-basket']).toEqual(['naval']);
    expect(STEP_TURN['fetch-glasses']).toEqual(['misia', 'glasses-on']);
  });
});
