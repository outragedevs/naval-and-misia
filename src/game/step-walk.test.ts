import { describe, expect, it } from 'vitest';
import { HELENKA_POSES, HELENKA_RIG, RIGS, ROOM_LAYOUT, type CatName } from './art';
import { fetchStance, handOverStance, pushStance, watchStance, type Stance } from './glasses';
import { helenkaSpot, nearHand } from './helenka';
import { catReach, clearance, startPosition, tooClose, walkArea, type Point } from './play';
import { contactStance, headSpan, PUSH_POSES, REACTING_POSES } from './heads';
import {
  atStance,
  claimsOther,
  CONTACT_TOLERANCE,
  planStep,
  RELAX_AFTER,
  RELAXED_CLEARANCE,
  StepEscalation,
  stepStart,
  walkClearance,
  MOTIONS,
  type CatStatus,
  type Escalation,
  type OtherCat,
  type StanceKind,
  type StepPlan,
} from './step-walk';

const AREA: Record<CatName, ReturnType<typeof walkArea>> = {
  naval: walkArea(ROOM_LAYOUT, 'naval', RIGS.naval),
  misia: walkArea(ROOM_LAYOUT, 'misia', RIGS.misia),
};
const REACH = { naval: catReach('naval', RIGS.naval), misia: catReach('misia', RIGS.misia) };
const HELENKA = helenkaSpot(ROOM_LAYOUT, { rig: HELENKA_RIG, poses: HELENKA_POSES });
const TAKE = nearHand({ rig: HELENKA_RIG, poses: HELENKA_POSES }, 'take');
const HAND = { x: HELENKA.x + TAKE.x, y: HELENKA.y + TAKE.y };

/** Every stance of scene 2, with the cat that walks to it. */
const STANCES: readonly (readonly [string, CatName, Stance, StanceKind])[] = [
  ['the push', 'naval', pushStance(ROOM_LAYOUT, REACH.naval, AREA.naval), 'contact'],
  ['stepping away', 'naval', watchStance(ROOM_LAYOUT, REACH.naval, AREA.naval), 'free'],
  ['the fetch', 'misia', fetchStance(ROOM_LAYOUT, REACH.misia, AREA.misia), 'contact'],
  ['the hand-over', 'misia', handOverStance(HAND, REACH.misia, AREA.misia), 'contact'],
];

const other = (cat: CatName): CatName => (cat === 'naval' ? 'misia' : 'naval');

/** Whether a walk from `from` along `route` keeps clear of a cat standing at `obstacle`. */
function keepsClear(from: Point, route: readonly Point[], obstacle: Point): boolean {
  const limit = Math.min(1, clearance(from, obstacle)) - 1e-6;
  let start = from;
  for (const point of route) {
    for (let t = 0; t <= 1; t += 0.01) {
      const at = { x: start.x + (point.x - start.x) * t, y: start.y + (point.y - start.y) * t };
      if (clearance(at, obstacle) < limit) {
        return false;
      }
    }
    start = point;
  }
  return true;
}

function walkOf(plan: StepPlan): Extract<StepPlan, { kind: 'walk' }> {
  if (plan.kind !== 'walk') {
    throw new Error(`expected a walk, got ${plan.kind}`);
  }
  return plan;
}

describe("a cat's way to a step of the story", () => {
  it.each(STANCES)(
    'makes room at %s when the other cat rests on it, and nobody passes through anybody',
    (_name, cat, stance, kind) => {
      const walker = startPosition(cat, RIGS[cat]);
      const parked = stance.at;
      const area = AREA[other(cat)];
      const plan = planStep(
        walker,
        stance.at,
        AREA[cat],
        { at: parked, area, motion: 'resting', onStep: false },
        kind,
      );
      expect(plan.kind).toBe('make-room');
      if (plan.kind !== 'make-room') {
        return;
      }
      // The other cat walks to a lawful spot, round the walker.
      expect(tooClose(plan.to, stance.at)).toBe(false);
      expect(tooClose(plan.to, walker)).toBe(false);
      expect(plan.route.at(-1)).toEqual(plan.to);
      expect(keepsClear(parked, plan.route, walker)).toBe(true);
      // Then the walker reaches the stance itself, round the other cat.
      const then = walkOf(
        planStep(
          walker,
          stance.at,
          AREA[cat],
          { at: plan.to, area, motion: 'resting', onStep: false },
          kind,
        ),
      );
      expect(then.at).toEqual(stance.at);
      expect(atStance(then.at, stance.at, kind)).toBe(true);
      expect(keepsClear(walker, then.route, plan.to)).toBe(true);
    },
  );

  // Every motion × step ownership of the other cat standing on the stance.
  const statuses = MOTIONS.flatMap((motion) => [false, true].map((onStep) => ({ motion, onStep })));
  const cases = STANCES.flatMap(([name, cat, stance, kind]) =>
    statuses.map((status) => [name, status.motion, status.onStep, cat, stance, kind] as const),
  );

  it.each(cases)(
    'at %s, the other cat on it %s (on a step: %s): it moves only if free and resting',
    (_name, motion, onStep, cat, stance, kind) => {
      const walker = startPosition(cat, RIGS[cat]);
      const parked = stance.at;
      const plan = planStep(
        walker,
        stance.at,
        AREA[cat],
        { at: parked, area: AREA[other(cat)], motion, onStep },
        kind,
      );
      const free = motion === 'resting' && !onStep;
      const moving = motion === 'walking' || motion === 'jumping';
      // Asked to make room only when resting and not on a step of its own.
      expect(plan.kind === 'make-room').toBe(free);
      // While it walks or jumps it may end anywhere: wait for it, whatever it
      // walks for. A contact action never starts short of its stance; only a
      // free stance takes a spot beside a cat that cannot move.
      const expected = moving || (!free && kind === 'contact');
      expect(plan.kind === 'wait').toBe(expected);
      const lawful =
        plan.kind !== 'walk' ||
        (!tooClose(plan.at, parked) && keepsClear(walker, plan.route, parked));
      expect(lawful).toBe(true);
    },
  );

  it.each(STANCES)(
    'walks straight to %s when the other cat is up on the sill',
    (_name, cat, stance, kind) => {
      const walker = startPosition(cat, RIGS[cat]);
      expect(planStep(walker, stance.at, AREA[cat], undefined, kind)).toEqual({
        kind: 'walk',
        route: [stance.at],
        at: stance.at,
      });
    },
  );

  it('walks round the other cat when it only stands in the way', () => {
    const walker = startPosition('naval', RIGS.naval);
    const stance = pushStance(ROOM_LAYOUT, REACH.naval, AREA.naval);
    const misia = startPosition('misia', RIGS.misia);
    const plan = walkOf(
      planStep(
        walker,
        stance.at,
        AREA.naval,
        { at: misia, area: AREA.misia, motion: 'resting', onStep: false },
        'contact',
      ),
    );
    expect(plan.at).toEqual(stance.at);
    expect(keepsClear(walker, plan.route, misia)).toBe(true);
  });

  it('starts a contact action only at its stance, give or take rounding', () => {
    const stance = { x: 1_000, y: 736 };
    expect(atStance(stance, stance, 'contact')).toBe(true);
    expect(atStance({ x: 1_000 + CONTACT_TOLERANCE, y: 736 }, stance, 'contact')).toBe(true);
    expect(atStance({ x: 1_005, y: 736 }, stance, 'contact')).toBe(false);
    expect(atStance({ x: 820, y: 736 }, stance, 'contact')).toBe(false);
    // Standing somewhere (stepping away) needs no exact spot.
    expect(atStance({ x: 820, y: 736 }, stance, 'free')).toBe(true);
  });
});

describe('how a step begins: from rest, one cat moving at a time', () => {
  // Exhaustive: every motion of the acting cat (on its step) × every motion,
  // step ownership and perch of the other cat (none: no other cat).
  const others: (CatStatus | undefined)[] = [
    undefined,
    ...MOTIONS.flatMap((motion) =>
      [false, true].flatMap((onStep) =>
        (['floor', 'sill'] as const).map((perch) => ({ motion, onStep, perch })),
      ),
    ),
  ];
  const table = MOTIONS.flatMap((acting) => others.map((otherCat) => [acting, otherCat] as const));

  it.each(table)('acting cat %s, other cat %o', (acting, otherCat) => {
    const expected =
      acting === 'walking' || acting === 'jumping' || acting === 'reacting'
        ? 'wait'
        : otherCat && (otherCat.motion === 'walking' || otherCat.motion === 'jumping')
          ? // Motion alone decides: a cat walking on its own step, or
            // jumping up onto the sill (already perched there), is moving.
            'wait'
          : 'plan';
    expect(stepStart(acting, otherCat)).toBe(expected);
  });

  it('never has both cats walk on plans made against each other', () => {
    // The turn stopped the acting cat's walk, the other stands on the stance:
    // it waits until it has settled, then (at rest) the other is asked to
    // make room, then it waits while the other walks, and plans its own way
    // only after.
    const stance = pushStance(ROOM_LAYOUT, REACH.naval, AREA.naval);
    const naval = startPosition('naval', RIGS.naval);
    const area = AREA.misia;
    const still = { motion: 'resting', onStep: false, perch: 'floor' } as const;
    expect(stepStart('walking', still)).toBe('wait');
    const plan = planStep(
      naval,
      stance.at,
      AREA.naval,
      { at: stance.at, area, motion: 'resting', onStep: false },
      'contact',
    );
    expect(plan.kind).toBe('make-room');
    expect(stepStart('resting', { motion: 'walking', onStep: false, perch: 'floor' })).toBe('wait');
    // Also when the other cat walks on a step of its own (stepping away).
    expect(stepStart('resting', { motion: 'walking', onStep: true, perch: 'floor' })).toBe('wait');
    // Arrived, it stands still; only now the acting cat's own way is planned,
    // against where the other really stands.
    const to = plan.kind === 'make-room' ? plan.to : stance.at;
    expect(stepStart('resting', still)).toBe('plan');
    const own = planStep(
      naval,
      stance.at,
      AREA.naval,
      { at: to, area, motion: 'resting', onStep: false },
      'contact',
    );
    expect(own).toMatchObject({ kind: 'walk', at: stance.at });
  });
});

/** The least clearance a walk from `from` along `route` keeps from `obstacle`. */
function routeClearance(from: Point, route: readonly Point[], obstacle: Point): number {
  let least = clearance(from, obstacle);
  let start = from;
  for (const point of route) {
    least = Math.min(least, walkClearance(start, point, obstacle));
    start = point;
  }
  return least;
}

function resting(at: Point, area: OtherCat['area']): OtherCat {
  return { at, area, motion: 'resting', onStep: false };
}

/** The first escalation stage at which a plan other than waiting comes out. */
function stageNeeded(
  walker: Point,
  stance: Point,
  area: OtherCat['area'],
  obstacle: OtherCat,
): Escalation | undefined {
  for (const stage of [0, 1, 2, 3] as const) {
    if (planStep(walker, stance, area, obstacle, 'contact', undefined, stage).kind !== 'wait') {
      return stage;
    }
  }
  return undefined;
}

/** A small floor (no room art) on which the near spots do not open the way. */
const NARROW = { x: 0, y: 0, width: 1107, height: 61 };
/** A floor so shallow that the cats can only pass each other brushing past. */
const SHALLOW = { x: 0, y: 0, width: 1082, height: 88 };

describe('escalation when no ordinary plan fits', () => {
  const push = pushStance(ROOM_LAYOUT, REACH.naval, AREA.naval);
  /** The reported deadlock: Misia at rest by the right wall, Naval stopped close by on his way. */
  const REPORTED = { naval: { x: 1316, y: 783 }, misia: { x: 1475, y: 728 } };

  it('the reported deadlock: blocked at stage 0, then planned within a bounded time', () => {
    expect(
      planStep(REPORTED.naval, push.at, AREA.naval, resting(REPORTED.misia, AREA.misia), 'contact'),
    ).toEqual({ kind: 'wait', blocked: true });
    // Retried every 150 ms as the scene does, plans carried out at once.
    const escalation = new StepEscalation();
    let naval = REPORTED.naval;
    let misia = REPORTED.misia;
    let started = false;
    let now = 0;
    // The least clearance any walk kept, and whether every wait was a blocked one.
    let least = Infinity;
    let waitsBlocked = true;
    for (; now <= RELAX_AFTER + 1_000 && !started; now += 150) {
      const plan = planStep(
        naval,
        push.at,
        AREA.naval,
        resting(misia, AREA.misia),
        'contact',
        undefined,
        escalation.stage(now),
      );
      escalation.used(plan);
      if (plan.kind === 'wait') {
        waitsBlocked &&= plan.blocked;
        escalation.blocked(now);
      } else if (plan.kind === 'make-room') {
        least = Math.min(least, routeClearance(misia, plan.route, naval));
        misia = plan.to;
      } else {
        least = Math.min(least, routeClearance(naval, plan.route, misia));
        naval = plan.at;
        started = plan.reposition !== true;
      }
    }
    expect(waitsBlocked).toBe(true);
    expect(least).toBeGreaterThanOrEqual(1 - 1e-6);
    expect(started).toBe(true);
    expect(atStance(naval, push.at, 'contact')).toBe(true);
    // Stage 1 (a) did it, well before the last resort.
    expect(escalation.reached).toBe(1);
    expect(now).toBeLessThan(RELAX_AFTER);
  });

  it('(a) moves the cat at work off its stopping place to a spot it can plan from', () => {
    const misia = resting(REPORTED.misia, AREA.misia);
    const plan = planStep(REPORTED.naval, push.at, AREA.naval, misia, 'contact', undefined, 1);
    expect(plan).toMatchObject({ kind: 'walk', reposition: true, stage: 1 });
    const walk = walkOf(plan);
    expect(routeClearance(REPORTED.naval, walk.route, misia.at)).toBeGreaterThanOrEqual(1 - 1e-6);
    expect(planStep(walk.at, push.at, AREA.naval, misia, 'contact').kind).not.toBe('wait');
  });

  it('(b) sends the other cat at rest to a far spot when no near one opens the way', () => {
    const walker = { x: 1101, y: 20 };
    const stance = { x: 213, y: 21 };
    const helper = resting({ x: 747, y: 38 }, NARROW);
    expect(stageNeeded(walker, stance, NARROW, helper)).toBe(2);
    const plan = planStep(walker, stance, NARROW, helper, 'contact', undefined, 2);
    expect(plan).toMatchObject({ kind: 'make-room', stage: 2 });
    if (plan.kind !== 'make-room') {
      throw new Error('expected make-room');
    }
    expect(plan.relaxed).toBeUndefined();
    expect(routeClearance(helper.at, plan.route, walker)).toBeGreaterThanOrEqual(1 - 1e-6);
    // From there the ordinary plan walks straight on.
    expect(planStep(walker, stance, NARROW, resting(plan.to, NARROW), 'contact').kind).toBe('walk');
  });

  it('(c) relaxes the clearance as the last resort, never ending overlapping', () => {
    const walker = { x: 293, y: 73 };
    const stance = { x: 173, y: 41 };
    const helper = resting({ x: 17, y: 76 }, SHALLOW);
    expect(stageNeeded(walker, stance, SHALLOW, helper)).toBe(3);
    const plan = planStep(walker, stance, SHALLOW, helper, 'contact', undefined, 3);
    expect(plan).toMatchObject({ relaxed: true, stage: 3 });
    // Whichever cat walks keeps the relaxed clearance from the one standing
    // and ends no nearer.
    const [from, route, standing, end] =
      plan.kind === 'walk'
        ? [walker, plan.route, helper.at, plan.at]
        : plan.kind === 'make-room'
          ? [helper.at, plan.route, walker, plan.to]
          : [walker, [], helper.at, walker];
    expect(plan.kind).not.toBe('wait');
    expect(routeClearance(from, route, standing)).toBeGreaterThanOrEqual(RELAXED_CLEARANCE - 1e-9);
    // Relaxed only while passing: the end keeps the full end-point rule,
    // and the stance is left free.
    expect(tooClose(end, standing)).toBe(false);
    expect(tooClose(plan.kind === 'make-room' ? plan.to : helper.at, stance)).toBe(false);
  });

  it('(c) brushes past a cat that cannot be asked to make room (reacting to a child)', () => {
    const walker = { x: 548.2216067204387, y: 871.1934955049953 };
    const busy: OtherCat = { ...resting({ x: 684, y: 800 }, AREA.misia), motion: 'reacting' };
    expect(planStep(walker, push.at, AREA.naval, busy, 'contact', undefined, 2)).toEqual({
      kind: 'wait',
      blocked: true,
    });
    const walk = walkOf(planStep(walker, push.at, AREA.naval, busy, 'contact', undefined, 3));
    expect(walk).toMatchObject({ relaxed: true, stage: 3, at: push.at });
    expect(routeClearance(walker, walk.route, busy.at)).toBeGreaterThanOrEqual(
      RELAXED_CLEARANCE - 1e-9,
    );
  });

  it('waits without escalating while the other cat holds a pose of its own step', () => {
    const holding: OtherCat = {
      at: REPORTED.misia,
      area: AREA.misia,
      motion: 'holding',
      onStep: true,
    };
    for (const stage of [0, 1, 2, 3] as const) {
      expect(
        planStep(REPORTED.naval, push.at, AREA.naval, holding, 'contact', undefined, stage),
      ).toEqual({ kind: 'wait', blocked: false });
    }
  });

  it('measures the least clearance along a straight walk exactly', () => {
    let seed = 3;
    const next = () => {
      seed = (seed * 16_807) % 2_147_483_647;
      return seed / 2_147_483_647;
    };
    for (let i = 0; i < 500; i++) {
      const from = { x: next() * 1000, y: next() * 200 };
      const to = { x: next() * 1000, y: next() * 200 };
      const obstacle = { x: next() * 1000, y: next() * 200 };
      let sampled = Infinity;
      for (let t = 0; t <= 1; t += 0.001) {
        const at = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
        sampled = Math.min(sampled, clearance(at, obstacle));
      }
      const exact = walkClearance(from, to, obstacle);
      expect(exact).toBeLessThanOrEqual(sampled + 1e-9);
      expect(sampled - exact).toBeLessThan(5e-3);
    }
  });

  it('counts the time to the last resort from the request of the step when given', () => {
    // Asked for at 1000; it first found nothing at 2500 (waiting for a
    // landing before that): the last resort comes 3 s after the request.
    const escalation = new StepEscalation(1_000);
    expect(escalation.stage(2_000)).toBe(0);
    escalation.blocked(2_500);
    expect(escalation.stage(1_000 + RELAX_AFTER - 1)).toBe(1);
    expect(escalation.stage(1_000 + RELAX_AFTER)).toBe(3);
  });

  it('escalates one stage per blocked retry, to the last resort after RELAX_AFTER', () => {
    const escalation = new StepEscalation();
    expect(escalation.stage(0)).toBe(0);
    escalation.blocked(100);
    expect(escalation.stage(250)).toBe(1);
    escalation.blocked(250);
    expect(escalation.stage(400)).toBe(2);
    expect(escalation.stage(100 + RELAX_AFTER - 1)).toBe(2);
    expect(escalation.stage(100 + RELAX_AFTER)).toBe(3);
    // Only stages a followed plan needed count.
    expect(escalation.reached).toBe(0);
    escalation.used({ kind: 'walk', route: [], at: { x: 0, y: 0 } });
    escalation.used({ kind: 'wait', blocked: true });
    expect(escalation.reached).toBe(0);
    escalation.used({ kind: 'walk', route: [], at: { x: 0, y: 0 }, reposition: true, stage: 1 });
    expect(escalation.reached).toBe(1);
  });
});

describe('the end-point rule at a contact stance', () => {
  const push = contactStance('naval', pushStance(ROOM_LAYOUT, REACH.naval, AREA.naval), PUSH_POSES);
  /** The review case: Misia at (1410, 760), kept reacting by a child. */
  const MISIA = { x: 1410, y: 760 };

  it('the push reaches further than standing, from the rigs', () => {
    expect(headSpan('naval', PUSH_POSES).right).toBeGreaterThan(headSpan('naval', ['stand']).right);
    expect(headSpan('misia', REACTING_POSES).right).toBeGreaterThanOrEqual(
      headSpan('misia', ['stand']).right,
    );
  });

  it('never walks Naval onto the push stance while Misia stands at (1410, 760), in any stage', () => {
    expect(push.clearOf(MISIA)).toBe(false);
    for (const motion of ['resting', 'reacting'] as const) {
      const misia: OtherCat = { at: MISIA, area: AREA.misia, motion, onStep: false };
      for (const stage of [0, 1, 2, 3] as const) {
        const plan = planStep(
          { x: 700, y: 800 },
          push.at,
          AREA.naval,
          misia,
          'contact',
          undefined,
          stage,
          push.clearOf,
        );
        // Either Misia makes room to a spot that leaves the stance free, or
        // Naval moves only to a better place to start from, or he waits.
        const reachesStance = plan.kind === 'walk' && plan.reposition !== true;
        const roomTo = plan.kind === 'make-room' ? plan.to : undefined;
        expect({
          motion,
          stage,
          reachesStance,
          roomFree: roomTo === undefined || (push.clearOf(roomTo) && !tooClose(roomTo, push.at)),
        }).toEqual({ motion, stage, reachesStance: false, roomFree: true });
      }
    }
  });

  it('keeps the stance free of a cat outside the spacing rule but within the push head reach', () => {
    // 215 units to the right in the same row: not tooClose, but the push
    // head (facing right) and her reacting head would touch.
    const near = { x: push.at.x + 215, y: push.at.y + 24 };
    expect(tooClose(near, push.at)).toBe(false);
    expect(push.clearOf(near)).toBe(false);
    const misia: OtherCat = { at: near, area: AREA.misia, motion: 'reacting', onStep: false };
    for (const stage of [0, 1, 2, 3] as const) {
      const plan = planStep(
        { x: 700, y: 800 },
        push.at,
        AREA.naval,
        misia,
        'contact',
        undefined,
        stage,
        push.clearOf,
      );
      expect({ stage, reachesStance: plan.kind === 'walk' && plan.reposition !== true }).toEqual({
        stage,
        reachesStance: false,
      });
    }
  });

  it('asks a resting Misia to make room to a spot that leaves the stance free', () => {
    const misia: OtherCat = { at: MISIA, area: AREA.misia, motion: 'resting', onStep: false };
    const plan = planStep(
      { x: 700, y: 800 },
      push.at,
      AREA.naval,
      misia,
      'contact',
      undefined,
      0,
      push.clearOf,
    );
    expect(plan.kind).toBe('make-room');
    if (plan.kind !== 'make-room') {
      throw new Error('expected make-room');
    }
    expect(push.clearOf(plan.to)).toBe(true);
    expect(tooClose(plan.to, push.at)).toBe(false);
  });

  it('claims a cat kept reacting once the step has been blocked for the escalation time', () => {
    const reacting: OtherCat = { at: MISIA, area: AREA.misia, motion: 'reacting', onStep: false };
    expect(claimsOther(3, reacting)).toBe(true);
    // Not before the last stage, not a cat at rest (it is simply asked), not
    // a cat on a step of its own, not a cat off the floor.
    expect(claimsOther(2, reacting)).toBe(false);
    expect(claimsOther(3, { ...reacting, motion: 'resting' })).toBe(false);
    expect(claimsOther(3, { ...reacting, onStep: true })).toBe(false);
    expect(claimsOther(3, undefined)).toBe(false);
  });
});
