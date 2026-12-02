import { describe, expect, it } from 'vitest';
import { CAT_NAMES, RIGS, ROOM_LAYOUT, type CatName } from './art';
import { HINT_TIMING, longestHintWait, shortestHintWait } from './hints';
import { clearance, jumpPoint, MIN_CAT_GAP, tooClose, walkArea, type Point } from './play';
import {
  CATCHES,
  CATCH_HALF_GAP,
  catchSpot,
  chaseStance,
  glideTime,
  hopClear,
  nearSide,
  onPatch,
  PATCH_HINTS,
  PATCH_STOPS,
  PATCH_TAP_MARGIN,
  patchHome,
  PatchShow,
  patchTap,
  PatchTiming,
  planChase,
  POUNCE,
  POUNCE_LIFT,
  POUNCE_TIME,
  RUN_SPEED,
  runDuration,
  longestPatchWait,
  SunPatchBeat,
  type ChasePlan,
} from './patch';
import { insideRect, propRect } from './props';
import { artSafeArea } from './room';
import { planStep, StepEscalation, type StanceKind } from './step-walk';
import { latestEnd, restAfterPatchWait } from './session';
import { Story, type StoryEffect, type StoryTap } from './story';

const AREAS: Readonly<Record<CatName, ReturnType<typeof walkArea>>> = {
  naval: walkArea(ROOM_LAYOUT, 'naval', RIGS.naval),
  misia: walkArea(ROOM_LAYOUT, 'misia', RIGS.misia),
};
const PATCH = propRect(ROOM_LAYOUT, 'sun-patch');
const PLACES = [patchHome(ROOM_LAYOUT), ...PATCH_STOPS];

const kinds = (effects: readonly StoryEffect[]) => effects.map((effect) => effect.kind);

/** A small deterministic PRNG (mulberry32). */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function somewhere(next: () => number, cat: CatName): Point {
  const area = AREAS[cat];
  return { x: area.x + next() * area.width, y: area.y + next() * area.height };
}

/** The patch's drawing with its middle at `at`. */
function drawnAt(at: Point) {
  return { ...PATCH, x: at.x - PATCH.width / 2, y: at.y - PATCH.height / 2 };
}

describe('the patch and its places', () => {
  it('stays on the floor inside the safe area, with room for both cats at every place', () => {
    const safe = artSafeArea(ROOM_LAYOUT);
    for (const place of PLACES) {
      const rect = drawnAt(place);
      expect(rect.x).toBeGreaterThanOrEqual(safe.x);
      expect(rect.x + rect.width).toBeLessThanOrEqual(safe.x + safe.width);
      expect(rect.y + rect.height).toBeLessThanOrEqual(safe.y + safe.height);
      for (const cat of CAT_NAMES) {
        for (const side of ['left', 'right'] as const) {
          const far = { x: side === 'left' ? -1e4 : 1e4, y: place.y };
          const spot = catchSpot(place, side, far);
          expect(insideRect(AREAS[cat], spot.land)).toBe(true);
          expect(insideRect(AREAS[cat], spot.launch)).toBe(true);
          expect(onPatch(spot.land, rect)).toBe(true);
          // They face each other over the patch.
          expect(spot.facing).toBe(side === 'left' ? 1 : -1);
        }
      }
    }
    expect(2 * CATCH_HALF_GAP).toBeGreaterThanOrEqual(MIN_CAT_GAP);
  });

  it('slips far enough that a chase is a run, at a calm pace', () => {
    for (const [i, stop] of PATCH_STOPS.entries()) {
      const next = PATCH_STOPS[(i + 1) % PATCH_STOPS.length];
      expect(next && Math.abs(next.x - stop.x)).toBeGreaterThan(300);
      expect(next && glideTime(stop, next)).toBeLessThan(2_500);
    }
    expect(glideTime({ x: 0, y: 0 }, { x: 1, y: 0 })).toBe(PatchShow.glideMin);
  });

  it('never sends a cat away from the patch to take off', () => {
    const patch = { x: 900, y: 800 };
    const land = catchSpot(patch, 'left', patch).land.x;
    // From far off it takes off POUNCE away; from nearer, where it is; from on the patch, at once.
    expect(catchSpot(patch, 'left', { x: 500, y: 800 }).launch.x).toBe(land - POUNCE);
    expect(catchSpot(patch, 'left', { x: land - 30, y: 800 }).launch.x).toBe(land - 30);
    expect(catchSpot(patch, 'left', { x: land + 50, y: 800 }).launch.x).toBe(land);
    expect(catchSpot(patch, 'right', { x: 1_800, y: 800 }).launch.x).toBe(
      2 * patch.x - land + POUNCE,
    );
  });

  it('counts a catch only with the paws on the patch as it is drawn then', () => {
    const rect = drawnAt({ x: 900, y: 800 });
    expect(onPatch({ x: 800, y: 806 }, rect)).toBe(true);
    expect(onPatch({ x: 800, y: 806 }, drawnAt({ x: 1_300, y: 800 }))).toBe(false);
    expect(onPatch({ x: 900, y: 872 }, rect)).toBe(false);
  });

  it('takes the side a cat comes from', () => {
    expect(nearSide(500, { x: 900, y: 800 })).toBe('left');
    expect(nearSide(1_000, { x: 900, y: 800 })).toBe('right');
  });
});

const at = (x: number, y: number): Point => ({ x, y });
const floor = (point: Point): StoryTap => ({ kind: 'floor', point });

describe('patchTap', () => {
  const rect = drawnAt({ x: 900, y: 800 });

  const bare = { drawn: false, painted: false };
  const onIt = { drawn: true, painted: false };

  it('takes a tap on the patch or near it, where nothing is painted', () => {
    expect(patchTap(floor(at(900, 800)), at(900, 800), rect, onIt)).toEqual({ kind: 'sun-patch' });
    for (const point of [at(rect.x + 1, rect.y + 1), at(rect.x - PATCH_TAP_MARGIN + 1, 800)]) {
      expect(patchTap(floor(point), point, rect, bare)).toEqual({ kind: 'sun-patch' });
    }
    const far = at(rect.x - PATCH_TAP_MARGIN - 1, 800);
    expect(patchTap(floor(far), far, rect, bare)).toBeUndefined();
  });

  it('follows the patch where it is drawn', () => {
    const point = at(900, 800);
    expect(patchTap(floor(point), point, drawnAt({ x: 1_300, y: 800 }), bare)).toBeUndefined();
  });
});

/** Both cats at `time` of a chase run together, by the same motion the scene plays. */
function chaseAt(
  from: Readonly<Record<CatName, Point>>,
  patch: Point,
  plan: ChasePlan,
  time: number,
): Record<CatName, Point> {
  const place = (cat: CatName): Point => {
    const { land, launch } = catchSpot(patch, plan[cat], from[cat]);
    const run = runDuration(from[cat], launch);
    return time < run
      ? jumpPoint(from[cat], launch, 0, time / run)
      : jumpPoint(launch, land, POUNCE_LIFT, Math.min(1, (time - run) / POUNCE_TIME));
  };
  return { naval: place('naval'), misia: place('misia') };
}

describe('planChase', () => {
  it('sends the cat further left to the left side and lets both run at once', () => {
    expect(
      planChase(
        { naval: { x: 560, y: 760 }, misia: { x: 1_400, y: 760 } },
        { x: 960, y: 800 },
        AREAS,
      ),
    ).toEqual({ naval: 'left', misia: 'right' });
    expect(runDuration({ x: 0, y: 0 }, { x: RUN_SPEED, y: 0 })).toBe(1_000);
  });

  it("keeps free play's clearance at every moment, from anywhere (800 random places)", () => {
    const next = random(5);
    let planned = 0;
    let tried = 0;
    let nearest = Infinity;
    for (let run = 0; run < 800; run++) {
      const cats = { naval: somewhere(next, 'naval'), misia: somewhere(next, 'misia') };
      const patch = PLACES[Math.floor(next() * PLACES.length)] ?? { x: 900, y: 800 };
      if (tooClose(cats.naval, cats.misia)) {
        continue;
      }
      tried += 1;
      const plan = planChase(cats, patch, AREAS);
      if (!plan) {
        continue;
      }
      planned += 1;
      for (let time = 0; time < 4_500; time += 16) {
        const now = chaseAt(cats, patch, plan, time);
        nearest = Math.min(nearest, clearance(now.naval, now.misia));
      }
      const end = chaseAt(cats, patch, plan, 10_000);
      expect(tooClose(end.naval, end.misia)).toBe(false);
    }
    expect(nearest).toBeGreaterThan(1 - 1e-3);
    // Both run at once nearly always (else one after the other).
    expect(planned / tried).toBeGreaterThan(0.75);
  });

  it('checks the way through the air the jump really takes (review case)', () => {
    // Running at once, the arcs would have taken the cats to 0.875 of the
    // clearance: they do not run so.
    const cats = { naval: { x: 850, y: 749 }, misia: { x: 986, y: 835 } };
    const patch = { x: 760, y: 825 };
    const nearest = (plan: ChasePlan): number =>
      Math.min(
        ...Array.from({ length: 600 }, (_, i) => {
          const now = chaseAt(cats, patch, plan, i * 4);
          return clearance(now.naval, now.misia);
        }),
      );
    expect(nearest({ naval: 'left', misia: 'right' })).toBeLessThan(0.95);
    const plan = planChase(cats, patch, AREAS);
    expect(plan === undefined || nearest(plan) >= 1 - 1e-3).toBe(true);
  });

  it('plans nothing outside the walk areas', () => {
    expect(
      planChase(
        { naval: { x: 600, y: 800 }, misia: { x: 900, y: 800 } },
        { x: 450, y: 800 },
        AREAS,
      ),
    ).toBeUndefined();
  });
});

/**
 * A step of the story carried out from rest by the planner and its
 * escalation, the other cat resting (`other.onStep`: it is the story's and
 * never makes room): how many asks it took until the cat stood at its
 * stance, and where both ended.
 */
function stepTo(
  cat: CatName,
  from: Point,
  to: Point,
  kind: StanceKind,
  other: { readonly at: Point; readonly onStep: boolean },
  rules: Pick<ReturnType<typeof chaseStance>, 'allowed' | 'clearOf'>,
): { cat: Point; other: Point; asks: number } {
  const name = cat === 'naval' ? 'misia' : 'naval';
  const escalation = new StepEscalation(0);
  let here = from;
  let there = other.at;
  for (let asks = 1; asks <= 60; asks++) {
    const now = asks * 150;
    const plan = planStep(
      here,
      to,
      AREAS[cat],
      { at: there, area: AREAS[name], motion: 'resting', onStep: other.onStep },
      kind,
      rules.allowed,
      escalation.stage(now),
      rules.clearOf,
    );
    if (plan.kind === 'walk') {
      here = plan.at;
      if (plan.reposition !== true) {
        return { cat: here, other: there, asks };
      }
    } else if (plan.kind === 'make-room') {
      there = plan.to;
    } else if (plan.blocked) {
      escalation.blocked(now);
    }
  }
  throw new Error(`${cat} never got to ${JSON.stringify(to)} from ${JSON.stringify(from)}`);
}

describe('the chase one after the other', () => {
  it('always gets the first cat onto the patch and the second near it (600 random places)', () => {
    const next = random(11);
    let asksAtMost = 0;
    for (let run = 0; run < 600; run++) {
      const first: CatName = next() < 0.5 ? 'naval' : 'misia';
      const second: CatName = first === 'naval' ? 'misia' : 'naval';
      const cats = { naval: somewhere(next, 'naval'), misia: somewhere(next, 'misia') };
      if (clearance(cats.naval, cats.misia) < 1) {
        continue;
      }
      const patch = PLACES[Math.floor(next() * PLACES.length)] ?? { x: 900, y: 800 };
      const side = nearSide(cats[first].x, patch);
      const stance = chaseStance(patch, side);
      const spot = stance.at;
      const other = { at: cats[second], onStep: false };
      const one = stepTo(first, cats[first], spot, 'contact', other, stance);
      expect(one.cat).toEqual(spot);
      expect(hopClear(one.cat, one.other)).toBe(true);
      expect(onPatch(one.cat, drawnAt(patch))).toBe(true);
      const beside = chaseStance(patch, side === 'left' ? 'right' : 'left', one.cat);
      const done = { at: one.cat, onStep: false };
      const two = stepTo(second, one.other, beside.at, 'free', done, beside);
      expect(tooClose(two.cat, two.other)).toBe(false);
      expect(hopClear(two.cat, two.other)).toBe(true);
      asksAtMost = Math.max(asksAtMost, one.asks, two.asks);
    }
    expect(asksAtMost).toBeLessThan(40);
  }, 20_000);

  it('hops on the spot only where the arc keeps clear of the other cat (review case)', () => {
    const patch = { x: 1_240, y: 815 };
    const cats = { naval: { x: 850, y: 819 }, misia: { x: 1_050, y: 735 } };
    const stance = chaseStance(patch, 'left');
    // On the floor they are far enough apart, at the top of the hop they were not.
    expect(clearance(stance.at, cats.misia)).toBeGreaterThanOrEqual(1);
    const top = { x: stance.at.x, y: stance.at.y - POUNCE_LIFT };
    expect(clearance(top, cats.misia)).toBeLessThan(0.8);
    expect(hopClear(stance.at, cats.misia)).toBe(false);
    // So the other cat makes room first.
    const other = { at: cats.misia, onStep: false };
    const one = stepTo('naval', cats.naval, stance.at, 'contact', other, stance);
    expect(one.cat).toEqual(stance.at);
    expect(hopClear(one.cat, one.other)).toBe(true);
  });
});

/** Runs a beat frame by frame (16 ms) over `(from, to]`, collecting its effects. */
function play(beat: SunPatchBeat, from: number, to: number): StoryEffect[] {
  const effects: StoryEffect[] = [];
  for (let now = from + 16; now <= to; now += 16) {
    for (const effect of beat.update(now)) {
      effects.push(effect);
      if (effect.kind === 'hint') {
        effects.push(
          ...beat.report({ kind: 'hint-shown', hint: effect.hint, attempt: effect.attempt }, now),
        );
      }
    }
  }
  return effects;
}

const TAP: StoryTap = { kind: 'sun-patch' };

/** A beat waiting for its first tap; `now`: the moment. */
function waiting(): { beat: SunPatchBeat; now: number } {
  const beat = new SunPatchBeat();
  expect(beat.enter(0)).toEqual([]);
  expect(kinds(play(beat, 0, PatchTiming.begin + 32))).toEqual(['patch-glide']);
  const now = 10_000;
  expect(beat.report({ kind: 'patch-settled' }, now)).toEqual([]);
  expect(beat.progress()).toEqual({ stage: 'waiting', catches: 0 });
  return { beat, now };
}

describe('SunPatchBeat', () => {
  it('past the session gate a tap or a kept tap no longer makes it longer: the companion chases', () => {
    const { beat } = waiting();
    const gate = latestEnd(restAfterPatchWait(0, CATCHES, PatchTiming.selfAgain));
    // However far its hints got (the room ran late, none reported shown),
    // the wait ends at the gate, as with no tap.
    const chases = (now: number) => beat.update(now).filter(({ kind }) => kind === 'chase');
    expect(chases(gate - 16)).toEqual([]);
    expect(chases(gate)).toEqual([{ kind: 'chase', lead: 'companion' }]);
    // The chases by itself go on no later than the gate either (review case):
    // after the first catch, a self wait that would run past the next gate.
    beat.report({ kind: 'patch-caught' }, gate + 1_000);
    beat.report({ kind: 'chase-over' }, gate + 1_500);
    const nextGate = latestEnd(restAfterPatchWait(1, CATCHES, PatchTiming.selfAgain));
    const settled = nextGate - 2_000;
    beat.report({ kind: 'patch-settled' }, settled);
    expect(beat.progress()).toEqual({ stage: 'waiting', catches: 1 });
    expect(settled + PatchTiming.selfAgain).toBeGreaterThan(nextGate);
    expect(chases(nextGate - 16)).toEqual([]);
    expect(chases(nextGate)).toEqual([{ kind: 'chase', lead: 'companion' }]);
    // A tap past the gate is only heard; the companion leads by itself.
    const next = waiting().beat;
    expect(next.tap(TAP, gate)).toEqual([{ kind: 'child-voice' }]);
    expect(next.update(gate).filter(({ kind }) => kind === 'chase')).toEqual([
      { kind: 'chase', lead: 'companion' },
    ]);
  });

  it('lies still for some seconds, glides off, and a tap sends both cats', () => {
    const { beat, now } = waiting();
    expect(beat.handlesTap(TAP)).toBe(true);
    expect(beat.tap(TAP, now)).toEqual([{ kind: 'chase', lead: 'child' }]);
    expect(beat.progress().stage).toBe('chasing');
    // The catch is heard the moment it lands, and the patch slips away.
    expect(beat.report({ kind: 'patch-caught' }, now + 1_000)).toEqual([
      { kind: 'sound', sound: 'sun-catch' },
      { kind: 'patch-glide', to: PATCH_STOPS[1] },
    ]);
    // The second cat's landing is no second catch.
    expect(beat.report({ kind: 'patch-caught' }, now + 1_200)).toEqual([]);
    expect(beat.report({ kind: 'chase-over' }, now + 1_500)).toEqual([]);
    expect(beat.progress().stage).toBe('slipping');
    expect(beat.report({ kind: 'patch-settled' }, now + 2_000)).toEqual([]);
    expect(beat.progress()).toEqual({ stage: 'waiting', catches: 1 });
  });

  it('starts a chase where the patch lies before it has set off at all', () => {
    const beat = new SunPatchBeat();
    beat.enter(0);
    expect(beat.tap(TAP, 500)).toEqual([{ kind: 'chase', lead: 'child' }]);
  });

  it('keeps a late tap, while the patch slips away: still a chase', () => {
    const { beat, now } = waiting();
    beat.tap(TAP, now);
    beat.report({ kind: 'patch-caught' }, now);
    // From now on it is both cats' newest movement tap, though the chase starts later.
    expect(beat.tap(TAP, now + 100)).toEqual([
      { kind: 'tap-kept', cats: 'both' },
      { kind: 'child-voice' },
    ]);
    beat.report({ kind: 'chase-over' }, now + 900);
    expect(beat.report({ kind: 'patch-settled' }, now + 1_500)).toEqual([
      { kind: 'chase', lead: 'child' },
    ]);
  });

  it('hears a tap while the cats run and changes nothing', () => {
    const { beat, now } = waiting();
    beat.tap(TAP, now);
    expect(beat.tap(TAP, now + 100)).toEqual([{ kind: 'child-voice' }]);
    expect(beat.progress().stage).toBe('chasing');
  });

  it('counts a chase that touched nothing, without its sound: no failure', () => {
    const { beat, now } = waiting();
    beat.tap(TAP, now);
    expect(kinds(beat.report({ kind: 'chase-over' }, now + 3_000))).toEqual(['patch-glide']);
    expect(beat.progress()).toEqual({ stage: 'slipping', catches: 1 });
  });

  it('dims the sun after the last catch and is done', () => {
    const { beat } = waiting();
    let now = 20_000;
    for (let i = 1; i <= CATCHES; i++) {
      expect(beat.tap(TAP, now)).toEqual([{ kind: 'chase', lead: 'child' }]);
      const caught = beat.report({ kind: 'patch-caught' }, now + 1_000);
      expect(kinds(caught)).toEqual(i < CATCHES ? ['sound', 'patch-glide'] : ['sound']);
      beat.report({ kind: 'patch-settled' }, now + 1_500);
      const over = beat.report({ kind: 'chase-over' }, now + 2_000);
      expect(over).toEqual(i < CATCHES ? [] : [{ kind: 'light', light: 'cloudy' }]);
      now += 3_000;
    }
    expect(beat.progress()).toEqual({ stage: 'dimming', catches: CATCHES });
    expect(beat.handlesTap(TAP)).toBe(false);
    expect(beat.done(now)).toBe(false);
    play(beat, now, now + PatchTiming.dim);
    expect(beat.done(now)).toBe(true);
    expect(CATCHES).toBeGreaterThanOrEqual(3);
    expect(CATCHES).toBeLessThanOrEqual(4);
  });

  it('leads onward with no tap: hints, then the companion chases by itself to the end', () => {
    const { beat } = waiting();
    const effects = play(beat, 10_000, 10_000 + shortestHintWait(PATCH_HINTS) + 200);
    expect(effects.flatMap((effect) => (effect.kind === 'hint' ? [effect.hint] : []))).toEqual([
      'shimmer',
      'patch-look',
      'shimmer',
      'patch-look',
    ]);
    expect(effects.filter(({ kind }) => kind === 'chase')).toEqual([
      { kind: 'chase', lead: 'companion' },
    ]);
    // From then on it goes on by itself, without another round of hints.
    let now = 200_000;
    for (let i = 1; i < CATCHES; i++) {
      beat.report({ kind: 'patch-caught' }, now);
      beat.report({ kind: 'patch-settled' }, now);
      beat.report({ kind: 'chase-over' }, now);
      const again = play(beat, now, now + PatchTiming.selfAgain + 32);
      expect(again).toEqual([{ kind: 'chase', lead: 'companion' }]);
      now += 20_000;
    }
    beat.report({ kind: 'patch-caught' }, now);
    expect(beat.report({ kind: 'chase-over' }, now)).toEqual([{ kind: 'light', light: 'cloudy' }]);
  });

  it("gives the child the hints' time again once it has tapped after a chase by itself", () => {
    const { beat } = waiting();
    play(beat, 10_000, 10_000 + shortestHintWait(PATCH_HINTS) + 200);
    beat.report({ kind: 'patch-caught' }, 200_000);
    beat.report({ kind: 'patch-settled' }, 200_000);
    beat.report({ kind: 'chase-over' }, 200_000);
    expect(beat.tap(TAP, 201_000)).toEqual([{ kind: 'chase', lead: 'child' }]);
    beat.report({ kind: 'patch-caught' }, 202_000);
    beat.report({ kind: 'patch-settled' }, 202_000);
    beat.report({ kind: 'chase-over' }, 202_000);
    const effects = play(beat, 202_000, 202_000 + PatchTiming.firstHint + 500);
    expect(kinds(effects)).toEqual(['hint']);
  });

  it('cannot stall: hints nobody shows are given up in time', () => {
    const { beat } = waiting();
    let chase: StoryEffect | undefined;
    let when = 0;
    for (let now = 10_016; chase === undefined && now < 400_000; now += 16) {
      for (const effect of beat.update(now)) {
        if (effect.kind === 'hint' && effect.final === true) {
          beat.report({ kind: 'hint-given-up', attempt: effect.attempt }, now);
        }
        if (effect.kind === 'chase') {
          chase = effect;
          when = now;
        }
      }
    }
    expect(chase).toEqual({ kind: 'chase', lead: 'companion' });
    expect(when - 10_000).toBeLessThanOrEqual(longestPatchWait() + 500);
    expect(longestPatchWait()).toBe(longestHintWait(PATCH_HINTS));
    expect(PatchTiming.firstHint).toBe(HINT_TIMING.firstHint);
  });

  it('answers Mrs Helenka and leaves every other tap to free play', () => {
    const { beat, now } = waiting();
    expect(kinds(beat.tap({ kind: 'helenka' }, now))).toEqual(['sound', 'helenka-nod']);
    expect(beat.handlesTap({ kind: 'cat', cat: 'misia' })).toBe(false);
    expect(beat.handlesTap({ kind: 'floor', point: { x: 1, y: 1 } })).toBe(false);
    expect(beat.handlesTap({ kind: 'bowl' })).toBe(false);
  });

  it('starts afresh when the room is restarted', () => {
    const { beat, now } = waiting();
    beat.tap(TAP, now);
    beat.report({ kind: 'patch-caught' }, now);
    const story = new Story([beat]);
    story.start(0);
    expect(beat.progress()).toEqual({ stage: 'resting', catches: 0 });
    expect(kinds(play(beat, 0, PatchTiming.begin + 32))).toEqual(['patch-glide']);
  });
});
