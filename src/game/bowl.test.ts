import { describe, expect, it } from 'vitest';
import {
  CAT_NAMES,
  HELENKA_POSES,
  HELENKA_RIG,
  POSES,
  RIGS,
  ROOM_LAYOUT,
  type CatName,
} from './art';
import {
  besideBowl,
  besideCompanion,
  besideView,
  BOWL_CONTACT,
  BOWL_HINTS,
  BOWL_RIM,
  BOWL_ROW,
  BOWL_TAP_MARGIN,
  BOWL_X,
  bowlParts,
  bowlRect,
  bowlStances,
  bowlTap,
  BowlShow,
  BowlTiming,
  BowlWaitMax,
  clearEnd,
  droppedTreat,
  eatingMouth,
  giveSpot,
  hides,
  longestBowlWait,
  mouthAtBowl,
  nextTreat,
  NUDGE,
  NUDGE_MAX,
  SEAT,
  setDownSpot,
  ShareBeat,
  sharing,
  TREATS,
  treatSpots,
} from './bowl';
import { farHand, HELENKA_POSE_CHANGE, helenkaRow, helenkaSpot, helenkaStage } from './helenka';
import { shortestHintWait } from './hints';
import {
  catDepth,
  clearance,
  headContact,
  MIN_CAT_GAP,
  otherCat,
  rigAnchor,
  tooClose,
  walkArea,
  walkTarget,
  type Point,
} from './play';
import { frontProps, insideRect, PROP_SIZE } from './props';
import { resolvePose } from './rig';
import { alphaMask } from './mask';
import { headEllipse, paintedAt } from './shape';
import { planStep, StepEscalation } from './step-walk';
import { latestEnd, NO_TAP_REST } from './session';
import { Story, type StoryEffect, type StoryReport, type StoryTap } from './story';

const ART = { rig: HELENKA_RIG, poses: HELENKA_POSES };
const FRONTS = frontProps(ROOM_LAYOUT);
const ROW = helenkaRow(FRONTS);
const HOME = helenkaSpot(ROOM_LAYOUT, ART);
const AREAS: Readonly<Record<CatName, ReturnType<typeof walkArea>>> = {
  naval: walkArea(ROOM_LAYOUT, 'naval', RIGS.naval),
  misia: walkArea(ROOM_LAYOUT, 'misia', RIGS.misia),
};

const reach = (cat: CatName): number => eatingMouth(cat, RIGS[cat], POSES[cat]).x;

/** A cat's side of a head bump. */
function bump(cat: CatName) {
  const source = POSES[cat].headbump;
  if (!source) {
    throw new Error('no headbump');
  }
  return { name: cat, rig: RIGS[cat], pose: resolvePose(RIGS[cat], source) };
}

/** Where both cats stand at a bowl at `x`, the child playing `child`. */
function stancesFor(child: CatName, x = BOWL_X) {
  const companion = otherCat(child);
  const contact = headContact(bump(child), bump(companion), 0) ?? 0;
  return bowlStances(x, { left: reach(child), right: reach(companion) }, contact);
}

/** How far a cat's head reaches in front of its anchor and behind it, in a pose. */
function headReach(cat: CatName, pose: string): { front: number } {
  const source = POSES[cat][pose];
  if (!source) {
    throw new Error(`no ${pose}`);
  }
  const { center, axes } = headEllipse(
    RIGS[cat],
    resolvePose(RIGS[cat], source),
    rigAnchor(cat, RIGS[cat]),
  );
  return { front: center[0] + Math.hypot(axes[0], axes[2]) };
}

const kinds = (effects: readonly StoryEffect[]) => effects.map((effect) => effect.kind);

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

describe('the bowl and the cats round it', () => {
  it('holds six treats, all inside its drawing, left to right', () => {
    const spots = treatSpots(ROOM_LAYOUT);
    expect(spots).toHaveLength(TREATS);
    const { width, height } = PROP_SIZE.treat ?? { width: 0, height: 0 };
    for (const [i, spot] of spots.entries()) {
      expect(spot.x).toBeGreaterThanOrEqual(0);
      expect(spot.x + width).toBeLessThanOrEqual(bowlRect(0).width);
      expect(spot.y + height).toBeLessThanOrEqual(BOWL_RIM.y + 14);
      expect(spot.x).toBeGreaterThanOrEqual(spots[i - 1]?.x ?? -Infinity);
    }
  });

  it.each(CAT_NAMES)(
    'puts each bent head in its half of the opening (the child plays %s)',
    (child) => {
      const companion = otherCat(child);
      for (let x = BOWL_X; x <= BOWL_X + NUDGE_MAX; x += NUDGE) {
        const { left, right } = stancesFor(child, x);
        const mouths = [
          {
            x: left.at.x + reach(child),
            y: left.at.y + eatingMouth(child, RIGS[child], POSES[child]).y,
          },
          {
            x: right.at.x - reach(companion),
            y: right.at.y + eatingMouth(companion, RIGS[companion], POSES[companion]).y,
          },
        ] as const;
        for (const mouth of mouths) {
          expect(mouthAtBowl(mouth, bowlRect(x))).toBe(true);
        }
        expect(mouths[0].x).toBeLessThan(x);
        expect(mouths[1].x).toBeGreaterThan(x);
        // Not at the bowl: a mouth of a cat that has not got there.
        expect(mouthAtBowl({ x: mouths[0].x - 120, y: mouths[0].y }, bowlRect(x))).toBe(false);
        // Both stand where a cat may, never too close, facing each other.
        expect(insideRect(AREAS[child], left.at)).toBe(true);
        expect(insideRect(AREAS[companion], right.at)).toBe(true);
        expect(tooClose(left.at, right.at)).toBe(false);
        expect([left.facing, right.facing]).toEqual([1, -1]);
        // One head down never meets the other one up.
        const gap = right.at.x - left.at.x;
        expect(gap).toBeGreaterThanOrEqual(MIN_CAT_GAP);
        expect(headReach(child, 'stand').front).toBeLessThan(gap);
      }
    },
  );

  it('draws an eating cat in front of the bowl and one just behind it behind', () => {
    const bowl = catDepth(ROOM_LAYOUT, BOWL_CONTACT, FRONTS);
    expect(catDepth(ROOM_LAYOUT, BOWL_ROW, FRONTS)).toBeGreaterThan(bowl);
    const beside = besideBowl({ x: BOWL_X + 40, y: 860 }, bowlRect(BOWL_X));
    expect(catDepth(ROOM_LAYOUT, beside.y, FRONTS)).toBeLessThan(bowl);
    expect(insideRect(AREAS.naval, beside)).toBe(true);
    // Mrs Helenka, on her row, is always behind the bowl.
    expect(catDepth(ROOM_LAYOUT, ROW, FRONTS)).toBeLessThan(bowl);
  });

  it('keeps a walk from ending in front of the bowl, and no other', () => {
    const bowl = bowlRect(BOWL_X);
    expect(besideBowl({ x: BOWL_X - 300, y: 860 }, bowl)).toEqual({ x: BOWL_X - 300, y: 860 });
    expect(besideBowl({ x: BOWL_X, y: 735 }, bowl)).toEqual({ x: BOWL_X, y: 735 });
    expect(besideBowl({ x: BOWL_X + 10, y: BOWL_ROW + 60 }, bowl).y).toBe(BOWL_CONTACT - 1);
  });

  it('keeps a walk from ending in front of the seated companion, and no other', () => {
    const wide = { x: 0, y: 700, width: 2000, height: 300 };
    const front = { x: SEAT.x + 10, y: 860 };
    expect(besideCompanion(front, SEAT, wide)).toEqual({ x: SEAT.x + 210, y: 860 });
    expect(besideCompanion({ x: SEAT.x - 10, y: 860 }, SEAT, wide).x).toBe(SEAT.x - 210);
    // Behind it, and clear of it, nothing changes.
    for (const point of [
      { x: SEAT.x, y: SEAT.y - 10 },
      { x: SEAT.x + 300, y: 860 },
    ]) {
      expect(besideCompanion(point, SEAT, wide)).toEqual(point);
    }
    // In the cats' own areas it stays clear of it, also after the bowl's rule.
    for (const child of CAT_NAMES) {
      for (const aside of [-1, 1]) {
        const point = besideCompanion({ x: SEAT.x + aside, y: 860 }, SEAT, AREAS[child]);
        const kept = besideBowl(point, bowlRect(BOWL_X + NUDGE_MAX));
        expect(insideRect(AREAS[child], kept)).toBe(true);
        expect(Math.abs(kept.x - SEAT.x)).toBe(210);
      }
    }
  });

  it('lets no planned end hide the bowl or the seat, wherever the spacing rule moved it', () => {
    const view = { bowl: bowlRect(BOWL_X), seat: SEAT };
    expect(clearEnd({ x: 600, y: 860 }, view, SEAT, AREAS.naval)).toEqual({ x: 600, y: 860 });
    const bad: unknown[] = [];
    for (const child of CAT_NAMES) {
      const area = AREAS[child];
      for (let x = area.x; x <= area.x + area.width; x += 23) {
        for (let y = area.y; y <= area.y + area.height; y += 11) {
          const tapped = { x, y };
          for (const from of [
            { x: 700, y: 750 },
            { x: 1_100, y: 720 },
          ]) {
            // As RoomScene plans a floor tap: beside, kept apart, then its end checked again.
            const target = walkTarget(besideView(tapped, view, area), from, SEAT, area);
            const end = target && clearEnd(target, view, SEAT, area);
            const fine =
              end !== undefined &&
              !hides(end, view) &&
              !tooClose(end, SEAT) &&
              insideRect(area, end);
            if (!fine) {
              bad.push({ tapped, end });
            }
          }
        }
      }
    }
    expect(bad).toEqual([]);
    // Before the cats are called, and after the scene, nothing is kept clear.
    expect(besideView(SEAT, {}, AREAS.naval)).toEqual(SEAT);
    expect(hides({ x: BOWL_X, y: 860 }, {})).toBe(false);
  });

  it("judges a tap's own point against the bowl where it stands then (review case)", () => {
    // In front of the bowl as it was set down; beside it once it is nudged.
    const tapped = { x: 825, y: 865 };
    const before = { bowl: bowlRect(BOWL_X), seat: SEAT };
    const after = { bowl: bowlRect(BOWL_X + NUDGE), seat: SEAT };
    expect(besideView(tapped, before, AREAS.naval)).toEqual({ x: 825, y: BOWL_CONTACT - 1 });
    expect(besideView(tapped, after, AREAS.naval)).toEqual(tapped);
  });

  it('seats the companion at a clear distance, further than it shares at, at every nudge', () => {
    for (const child of CAT_NAMES) {
      const companion = otherCat(child);
      expect(insideRect(AREAS[companion], SEAT)).toBe(true);
      const { right } = stancesFor(child, BOWL_X + NUDGE_MAX);
      expect(SEAT.x - right.at.x).toBeGreaterThan(120);
      // Where it sits it hides nothing of the bowl.
      const front = headReach(companion, 'sit').front;
      expect(SEAT.x - front).toBeGreaterThan(BOWL_X + NUDGE_MAX + bowlRect(0).width / 2 + 40);
    }
  });

  it('lets her hand set the bowl down on the floor, her whole drawing on the stage', () => {
    const at = setDownSpot(ART);
    const hand = farHand(ART, 'bend-down');
    const rect = bowlRect(BOWL_X);
    expect(at.x - hand.x).toBeCloseTo(BOWL_X);
    expect(at.y + hand.y).toBeCloseTo(rect.y + BOWL_RIM.y);
    // A short step forward from her row.
    expect(at.y - ROW).toBeGreaterThan(0);
    expect(at.y - ROW).toBeLessThan(60);
    const stage = helenkaStage(ROOM_LAYOUT);
    expect(at.x).toBeGreaterThan(stage.x + 260);
    expect(at.x).toBeLessThan(stage.x + stage.width - 130);
  });

  it.each(CAT_NAMES)(
    'drops the treat under the mouth of %s bent down where it sits',
    (companion) => {
      const mouth = eatingMouth(companion, RIGS[companion], POSES[companion]);
      const treat = droppedTreat(SEAT, -1, mouth.x);
      expect(treat.x).toBeCloseTo(SEAT.x - mouth.x);
      expect(Math.abs(treat.y - (SEAT.y + mouth.y))).toBeLessThan(22);
      const at = giveSpot(ART, treat, ROW);
      const stage = helenkaStage(ROOM_LAYOUT);
      expect(at.y).toBe(ROW);
      expect(at.x).toBeLessThan(stage.x + stage.width - 130);
    },
  );

  it('takes the treats from the side a cat eats on', () => {
    expect(nextTreat([1, 3, 4], 'left')).toBe(1);
    expect(nextTreat([1, 3, 4], 'right')).toBe(4);
    expect(nextTreat([], 'left')).toBeUndefined();
  });
});

describe('sharing', () => {
  it('goes turn by turn, Naval first as the narrator counts', () => {
    expect(sharing(6, 'misia')).toEqual(['naval', 'misia', 'naval', 'misia', 'naval', 'misia']);
    expect(sharing(2, 'naval')).toEqual(['naval', 'misia']);
    expect(sharing(0, 'naval')).toEqual([]);
  });

  it('gives an odd last one to the companion, so after one bite it is even', () => {
    for (const companion of CAT_NAMES) {
      for (const treats of [1, 3, 5]) {
        const turns = sharing(treats, companion);
        expect(turns[turns.length - 1]).toBe(companion);
        const mine = turns.filter((cat) => cat === companion).length;
        expect(mine).toBe((treats + 1) / 2);
      }
    }
  });

  it('never has two heads down at once', () => {
    // Head down 260 ms, held, up again 260 ms, before the other's turn begins.
    expect(260 + BowlShow.dip + 260).toBeLessThanOrEqual(BowlShow.turn);
  });
});

/** A mask painted where `inside` says. */
const solid = (w: number, h: number, inside: (x: number, y: number) => boolean) =>
  alphaMask(
    w,
    h,
    Array.from({ length: w * h }, (_, i) => (inside(i % w, Math.floor(i / w)) ? 255 : 0)),
  );

describe('bowlTap', () => {
  const bowl = bowlRect(BOWL_X);
  const on: Point = { x: BOWL_X, y: bowl.y + 30 };
  const near: Point = { x: bowl.x - BOWL_TAP_MARGIN + 2, y: bowl.y + 30 };
  const floor: StoryTap = { kind: 'floor', point: on };

  const bare = { drawn: false, painted: false, covered: false };
  const onIt = { drawn: true, painted: false, covered: false };

  it('takes a tap on the bowl, whatever is drawn behind it, but none on what covers it', () => {
    expect(bowlTap(floor, on, bowl, onIt)).toEqual({ kind: 'bowl' });
    // The child's cat with its head in the bowl, Mrs Helenka or a toy behind it.
    for (const told of [
      { kind: 'cat', cat: 'naval' },
      { kind: 'helenka' },
      { kind: 'prop', prop: 'yarn', point: on },
    ] as const) {
      expect(bowlTap(told, on, bowl, { ...onIt, painted: true })).toEqual({ kind: 'bowl' });
      const covered = { drawn: true, painted: true, covered: true };
      expect(bowlTap(told, on, bowl, covered)).toBeUndefined();
    }
  });

  it('is hit on its painted pixels, on the floor and in her hand; a corner is only margin', () => {
    const { width, height } = PROP_SIZE.bowl ?? { width: 0, height: 0 };
    // A bowl whose drawing leaves its rectangle's corners bare, and a full square treat.
    const masks = {
      bowl: solid(
        width,
        height,
        (x, y) =>
          ((x - width / 2) / (width / 2)) ** 2 + ((y - height / 2) / (height / 2)) ** 2 <= 1,
      ),
      treat: solid(8, 8, () => true),
    };
    // On the floor, and in her hand, higher up.
    for (const corner of [
      { x: bowl.x, y: bowl.y },
      { x: 1_190, y: 560 },
    ]) {
      const rect = { ...corner, width, height };
      const treat = { x: corner.x + 4, y: corner.y - 6 };
      const parts = bowlParts(corner, [treat], masks, 50);
      const hit = (point: Point): boolean => paintedAt(parts, masks, [point.x, point.y]);
      const middle = { x: corner.x + width / 2, y: corner.y + height / 2 };
      const bareCorner = { x: corner.x + width - 2, y: corner.y + height - 2 };
      expect(hit(middle)).toBe(true);
      expect(hit(bareCorner)).toBe(false);
      // A treat that stands out over the rim counts too.
      expect(hit({ x: treat.x + 2, y: treat.y + 2 })).toBe(true);
      expect(bowlParts(corner, [], masks, 50)).toHaveLength(1);
      // Bare floor or wall at the corner is the bowl's margin; anything else there is not.
      const at = { ...bare, drawn: hit(bareCorner) };
      expect(bowlTap({ kind: 'floor', point: bareCorner }, bareCorner, rect, at)).toEqual({
        kind: 'bowl',
      });
      expect(bowlTap({ kind: 'none' }, bareCorner, rect, at)).toEqual({ kind: 'bowl' });
      for (const told of [
        { kind: 'cat', cat: 'misia' },
        { kind: 'cat', cat: 'naval' },
        { kind: 'helenka' },
        { kind: 'prop', prop: 'yarn', point: bareCorner },
      ] as const) {
        expect(bowlTap(told, bareCorner, rect, at)).toBeUndefined();
        expect(bowlTap(told, bareCorner, rect, { ...at, painted: true })).toBeUndefined();
      }
    }
  });

  it('takes a tap near it only where nothing else is meant', () => {
    expect(bowlTap({ kind: 'floor', point: near }, near, bowl, bare)).toEqual({ kind: 'bowl' });
    expect(bowlTap({ kind: 'cat', cat: 'misia' }, near, bowl, bare)).toBeUndefined();
    const toy: StoryTap = { kind: 'prop', prop: 'yarn', point: near };
    expect(bowlTap(toy, near, bowl, bare)).toBeUndefined();
    expect(bowlTap({ kind: 'helenka' }, near, bowl, { ...bare, painted: true })).toBeUndefined();
    const far = { x: bowl.x - BOWL_TAP_MARGIN - 2, y: near.y };
    expect(bowlTap({ kind: 'floor', point: far }, far, bowl, bare)).toBeUndefined();
  });
});

/** A contact step from rest: where both cats end (planStep and its escalation). */
function stepTo(
  cat: CatName,
  from: Point,
  to: Point,
  other: { readonly at: Point; readonly onStep: boolean },
): { cat: Point; other: Point } {
  const name = otherCat(cat);
  const escalation = new StepEscalation(0);
  let at = from;
  let there = other.at;
  for (let now = 150; now <= 9_000; now += 150) {
    const plan = planStep(
      at,
      to,
      AREAS[cat],
      { at: there, area: AREAS[name], motion: 'resting', onStep: other.onStep },
      'contact',
      undefined,
      escalation.stage(now),
    );
    if (plan.kind === 'walk') {
      at = plan.at;
      if (plan.reposition !== true) {
        return { cat: at, other: there };
      }
    } else if (plan.kind === 'make-room') {
      there = plan.to;
    } else if (plan.blocked) {
      escalation.blocked(now);
    }
  }
  throw new Error(`${cat} never got to ${JSON.stringify(to)} from ${JSON.stringify(from)}`);
}

describe('the ways to the bowl', () => {
  it('gathers, bites and shares from anywhere (200 random places): never a deadlock', () => {
    const next = random(21);
    const somewhere = (cat: CatName): Point => ({
      x: AREAS[cat].x + next() * AREAS[cat].width,
      y: AREAS[cat].y + next() * AREAS[cat].height,
    });
    for (let run = 0; run < 200; run++) {
      const child: CatName = next() < 0.5 ? 'naval' : 'misia';
      const companion = otherCat(child);
      const at = { naval: somewhere('naval'), misia: somewhere('misia') };
      if (clearance(at.naval, at.misia) < 1) {
        continue;
      }
      // Gathering: the companion to its seat (the child's cat may make room), then the child's cat.
      const seated = stepTo(companion, at[companion], SEAT, { at: at[child], onStep: false });
      expect(seated.cat).toEqual(SEAT);
      const { left } = stancesFor(child);
      stepTo(child, seated.other, left.at, { at: SEAT, onStep: true });
      // The child plays on and taps: from anywhere back to the bowl, past the seated companion.
      const away = somewhere(child);
      if (clearance(away, SEAT) < 1) {
        continue;
      }
      const x = BOWL_X + Math.floor(next() * 4) * NUDGE;
      const stances = stancesFor(child, x);
      const back = stepTo(child, away, stances.left.at, { at: SEAT, onStep: true });
      const shared = stepTo(companion, SEAT, stances.right.at, { at: back.cat, onStep: true });
      expect(tooClose(shared.cat, shared.other)).toBe(false);
    }
  }, 20_000);
});

const PLACES = { bowl: setDownSpot(ART), give: () => ({ x: 1_380, y: ROW }), home: HOME };
const BOWL: StoryTap = { kind: 'bowl' };
const MISIA: StoryTap = { kind: 'cat', cat: 'misia' };

/** Plays the beat: every effect with a simple scene's answers, at once or after a moment. */
class Player {
  now = 0;
  left = TREATS;
  readonly log: StoryEffect[] = [];
  private due: { readonly at: number; readonly report: StoryReport }[] = [];

  constructor(
    readonly beat: ShareBeat,
    /** Reports of these kinds never come by themselves. */
    private readonly mute: readonly StoryReport['kind'][] = [],
    private readonly line:
      'played' | 'later' | 'unavailable' | (() => 'played' | 'later') = 'unavailable',
  ) {
    this.take(beat.enter(0));
  }

  private later(ms: number, report: StoryReport): void {
    if (!this.mute.includes(report.kind)) {
      this.due.push({ at: this.now + ms, report });
    }
  }

  report(report: StoryReport): void {
    this.take(this.beat.report(report, this.now));
  }

  tap(tap: StoryTap): StoryEffect[] {
    if (!this.beat.handlesTap(tap)) {
      throw new Error(`nobody takes ${JSON.stringify(tap)}`);
    }
    const effects = this.beat.tap(tap, this.now);
    this.take(effects);
    return effects;
  }

  private take(effects: readonly StoryEffect[]): void {
    for (const effect of effects) {
      this.log.push(effect);
      if (effect.kind === 'helenka-walk') {
        this.later(800, { kind: 'helenka-arrived' });
      }
      if (effect.kind === 'gather') {
        this.report({ kind: 'companion-seated', cat: 'misia' });
        this.later(2_500, { kind: 'gathered' });
      }
      if (effect.kind === 'bite') {
        this.left -= 1;
        this.later(500, { kind: 'treat-eaten', left: this.left });
        this.later(1_500, { kind: 'bite-over' });
      }
      if (effect.kind === 'share') {
        this.later(2_000, { kind: 'eating', treats: this.left });
        this.later(2_500 + this.left * 1_200, { kind: 'shared' });
      }
      if (effect.kind === 'treat-drop') {
        this.later(3_000, { kind: 'companion-fed' });
      }
      if (effect.kind === 'hint') {
        this.report({ kind: 'hint-shown', hint: effect.hint, attempt: effect.attempt });
      }
      if (effect.kind === 'narrator-line') {
        const answer = typeof this.line === 'function' ? this.line() : this.line;
        this.report({ kind: 'line-answer', attempt: effect.attempt, answer });
      }
    }
  }

  run(ms: number): StoryEffect[] {
    const from = this.log.length;
    const end = this.now + ms;
    while (this.now < end) {
      this.now += 16;
      const reports = this.due.filter(({ at }) => at <= this.now);
      this.due = this.due.filter(({ at }) => at > this.now);
      for (const { report } of reports) {
        this.report(report);
      }
      this.take(this.beat.update(this.now));
    }
    return this.log.slice(from);
  }

  /** Runs until the beat is at `stage`. */
  until(stage: string, limit = 60_000): this {
    const end = this.now + limit;
    while (this.beat.progress().stage !== stage) {
      if (this.now >= end) {
        throw new Error(`no ${stage} in time`);
      }
      this.run(16);
    }
    return this;
  }
}

const player = (mute?: readonly StoryReport['kind'][], line?: 'played' | 'later' | 'unavailable') =>
  new Player(new ShareBeat(PLACES), mute, line);

/** How long she stays bent down by the bowl, the clip of setting it down being that long. */
const setting = (bowlDown: number | undefined): number => {
  const play = new Player(new ShareBeat(PLACES, () => ({ bowlDown, pocket: undefined })));
  while (play.beat.progress().serving !== 'setting') {
    play.run(16);
  }
  const from = play.now;
  while (play.beat.progress().serving === 'setting') {
    play.run(16);
  }
  return play.now - from;
};
describe('ShareBeat', () => {
  it('serves: she takes the bowl and sets it down, heard as it touches the floor; both cats come', () => {
    const play = player();
    play.until('waiting');
    const order = kinds(play.log);
    for (const [first, then] of [
      ['bowl-take', 'bowl-lower'],
      ['gather', 'bowl-set'],
      ['bowl-lower', 'bowl-set'],
      ['bowl-set', 'lick'],
    ] as const) {
      expect(order.indexOf(first)).toBeGreaterThanOrEqual(0);
      expect(order.indexOf(first)).toBeLessThan(order.indexOf(then));
    }
    const set = play.log.findIndex(({ kind }) => kind === 'bowl-set');
    expect(play.log[set + 1]).toEqual({ kind: 'sound', sound: 'bowl-down' });
    // The bowl is set down only when her hand has come down.
    const lowerAt = order.indexOf('bowl-lower');
    expect(lowerAt).toBeLessThan(set);
    expect(HELENKA_POSE_CHANGE).toBeGreaterThan(0);
    // The opening: the companion licks its lips, then the child's cat nudges the bowl, once each.
    const opening = play.run(BowlTiming.nudgeAfter + 100);
    expect(opening.filter(({ kind }) => kind === 'bowl-nudge')).toHaveLength(1);
    expect(play.beat.companion()).toBe('misia');
  });

  it('holds her hand at the bowl while it is heard, bounded, and never waits on audio', () => {
    expect(setting(undefined)).toBeLessThanOrEqual(BowlTiming.setting + 32);
    expect(setting(2_500)).toBeGreaterThanOrEqual(2_480);
    expect(setting(60_000)).toBeLessThanOrEqual(BowlWaitMax.setting + 32);
  });

  it('goes on only once her change of pose has ended, however late the frames come', () => {
    let posed = true;
    const play = new Player(new ShareBeat(PLACES, undefined, () => posed));
    for (const stage of ['reach', 'bending', 'setting']) {
      while (play.beat.progress().serving !== stage) {
        play.run(16);
      }
      posed = false;
      play.run(6_000);
      expect(play.beat.progress().serving).toBe(stage);
      posed = true;
      play.run(16);
      expect(play.beat.progress().serving).not.toBe(stage);
    }
    play.until('waiting');
  });

  it('takes one bite per tap on the bowl', () => {
    const play = player().until('waiting');
    expect(kinds(play.tap(BOWL))).toEqual(['bite']);
    play.until('waiting');
    expect(play.beat.progress().left).toBe(5);
    expect(play.log.filter(({ kind }) => kind === 'bite')).toHaveLength(1);
  });

  it('keeps one tap made during a bite, however often it is tapped', () => {
    const play = player().until('waiting');
    play.tap(BOWL);
    for (let i = 0; i < 5; i++) {
      // Each is the child's cat's newest movement tap, though the bite comes later.
      expect(kinds(play.tap(BOWL))).toEqual(['tap-kept', 'cat-voice']);
    }
    play.run(10_000);
    expect(play.log.filter(({ kind }) => kind === 'bite')).toHaveLength(2);
    expect(play.beat.progress()).toMatchObject({ stage: 'waiting', left: 4 });
  });

  it('keeps a bite only before the session gate, and carries out what it kept (review case)', () => {
    const gate = latestEnd(NO_TAP_REST.afterBowlWait);
    const play = player().until('waiting');
    // The room ran late: the wait is still on just before the gate.
    play.now = gate - 200;
    expect(play.beat.progress().stage).toBe('waiting');
    expect(kinds(play.tap(BOWL))).toEqual(['bite']);
    // Before the gate a tap during the bite is kept, and carried out.
    expect(kinds(play.tap(BOWL))).toEqual(['tap-kept', 'cat-voice']);
    while (play.log.filter(({ kind }) => kind === 'bite').length < 2) {
      play.run(16);
    }
    // Past the gate a tap during the bite is only heard: nothing kept.
    expect(kinds(play.tap(BOWL))).toEqual(['cat-voice']);
    play.until('sharing');
    expect(play.log.filter(({ kind }) => kind === 'bite')).toHaveLength(2);
    // A tap on the bowl right at the gate is only heard; they share by themselves.
    const late = player().until('waiting');
    late.now = gate;
    expect(kinds(late.tap(BOWL))).toEqual(['cat-voice']);
    late.run(16);
    expect(late.beat.progress().stage).toBe('sharing');
  });

  it('shares at once with a tap on the companion, and the narrator counts', () => {
    const play = player([], 'played').until('waiting');
    expect(kinds(play.tap(MISIA))).toEqual(['cat-voice', 'share']);
    play.until('done');
    expect(play.log.filter(({ kind }) => kind === 'narrator-line')).toEqual([
      { kind: 'narrator-line', line: 'share', attempt: 1 },
    ]);
    play.run(5_000);
    expect(play.beat.done(play.now)).toBe(true);
    expect(play.log.some(({ kind }) => kind === 'treat-drop')).toBe(false);
  });

  it('shares what is left after some bites; a line asked for too late is dropped', () => {
    const play = player([], 'later').until('waiting');
    play.tap(BOWL);
    play.until('waiting');
    play.tap(MISIA);
    play.until('done');
    const asks = play.log.filter(({ kind }) => kind === 'narrator-line');
    // Sharing ends first: the line is dropped even though its file could still arrive.
    expect(asks.length).toBeGreaterThan(1);
    expect(asks[asks.length - 1]).not.toMatchObject({ final: true });
    expect(play.log.some(({ kind }) => kind === 'hint-cancel')).toBe(true);
  });

  it('lets a late count start while the cats are still sharing', () => {
    let answered = 0;
    const play = new Player(new ShareBeat(PLACES), [], () =>
      ++answered === 4 ? 'played' : 'later',
    );
    play.until('waiting');
    play.tap(MISIA);
    play.until('done');
    expect(answered).toBe(4);
    expect(kinds(play.log)).not.toContain('hint-cancel');
  });

  it('does not count where only one treat is left: the companion gets it', () => {
    const play = player([], 'played').until('waiting');
    for (let i = 0; i < 5; i++) {
      play.tap(BOWL);
      play.until('waiting');
    }
    play.tap(MISIA);
    play.until('done');
    expect(play.log.some(({ kind }) => kind === 'narrator-line')).toBe(false);
  });

  it('keeps a tap on the companion made during a bite or before the bowl stands', () => {
    const during = player().until('waiting');
    during.tap(BOWL);
    expect(kinds(during.tap(MISIA))).toEqual(['tap-kept', 'cat-voice']);
    during.until('sharing');
    expect(during.beat.progress().left).toBe(5);

    const early = player();
    early.run(BowlTiming.reach + 100);
    expect(early.beat.progress().stage).toBe('serving');
    expect(kinds(early.tap(MISIA))).toEqual(['tap-kept', 'cat-voice']);
    early.until('sharing');
    expect(early.log.some(({ kind }) => kind === 'bowl-set')).toBe(true);
  });

  it('gives the companion a treat from her pocket when the child has eaten everything', () => {
    const play = player().until('waiting');
    for (let i = 0; i < TREATS - 1; i++) {
      play.tap(BOWL);
      play.until('waiting');
    }
    play.tap(BOWL);
    play.until('giving');
    // A tap on either is still heard.
    expect(kinds(play.tap(MISIA))).toEqual(['cat-voice']);
    expect(kinds(play.tap(BOWL))).toEqual(['cat-voice']);
    play.until('done');
    const order = kinds(play.log);
    expect(
      play.log.filter((effect) => effect.kind === 'helenka-pose').map((e) => e.pose),
    ).toContain('pocket');
    expect(order.lastIndexOf('treat-drop')).toBeGreaterThan(order.lastIndexOf('bite'));
    // Silently: no hum, no narrator.
    const sounds = play.log.flatMap((effect) => (effect.kind === 'sound' ? [effect.sound] : []));
    expect(sounds).toEqual(['bowl-down', 'pocket']);
    expect(order).not.toContain('narrator-line');
    play.run(5_000);
    expect(play.beat.done(play.now)).toBe(true);
    expect(play.beat.progress().serving).toBe('home');
  });

  it('gives it even when she is still on her way home from the bowl', () => {
    const play = player(['helenka-arrived']);
    play.run(BowlTiming.reach + BowlTiming.lift + 100);
    play.report({ kind: 'helenka-arrived' });
    play.until('waiting');
    expect(play.beat.progress().serving).toBe('to-home');
    play.tap(BOWL);
    play.run(400);
    play.report({ kind: 'treat-eaten', left: 0 });
    play.report({ kind: 'bite-over' });
    expect(play.beat.progress()).toMatchObject({ stage: 'giving', serving: 'to-home' });
    play.report({ kind: 'helenka-arrived' });
    expect(play.beat.progress().serving).toBe('to-companion');
  });

  it('leads onward with no tap at all: hints, then the sharing by itself', () => {
    const play = player().until('waiting');
    const from = play.now;
    play.until('sharing', longestBowlWait() + 1_000);
    expect(play.now - from).toBeLessThanOrEqual(shortestHintWait(BOWL_HINTS) + 500);
    expect(play.log.flatMap((effect) => (effect.kind === 'hint' ? [effect.hint] : []))).toEqual([
      'nudge',
      'lick',
      'nudge',
      'lick',
    ]);
    play.until('done');
  });

  it('cannot stall on hints nobody shows', () => {
    const beat = new ShareBeat(PLACES);
    const play = new Player(beat).until('waiting');
    let now = play.now;
    const from = now;
    let share = false;
    while (!share) {
      now += 16;
      expect(now - from).toBeLessThanOrEqual(longestBowlWait() + 500);
      for (const effect of beat.update(now)) {
        if (effect.kind === 'hint' && effect.final === true) {
          beat.report({ kind: 'hint-given-up', attempt: effect.attempt }, now);
        }
        share ||= effect.kind === 'share';
      }
    }
    expect(beat.progress().stage).toBe('sharing');
  });

  it('answers Mrs Helenka, leaves the child its own cat, and lets go when it is over', () => {
    const play = player().until('waiting');
    expect(kinds(play.beat.tap({ kind: 'helenka' }, play.now))).toEqual(['sound', 'helenka-nod']);
    expect(play.beat.handlesTap({ kind: 'cat', cat: 'naval' })).toBe(false);
    expect(play.beat.handlesTap({ kind: 'floor', point: { x: 1, y: 1 } })).toBe(false);
    play.tap(MISIA);
    play.until('done');
    expect(play.beat.handlesTap(MISIA)).toBe(false);
    expect(play.beat.handlesTap(BOWL)).toBe(false);

    // With the treat from her pocket it lets go once that is eaten; the scene
    // itself is over only when she is back at her place.
    const fed = player().until('waiting');
    for (let i = 0; i < TREATS; i++) {
      fed.tap(BOWL);
      fed.until(i < TREATS - 1 ? 'waiting' : 'done');
    }
    expect(fed.beat.progress().serving).not.toBe('home');
    expect(fed.beat.handlesTap(MISIA)).toBe(false);
    expect(fed.beat.done(fed.now)).toBe(false);
    fed.run(5_000);
    expect(fed.beat.done(fed.now)).toBe(true);
  });

  it('starts afresh when the room is restarted', () => {
    const play = player().until('waiting');
    play.tap(BOWL);
    const story = new Story([play.beat]);
    expect(kinds(story.start(0))).toEqual(['helenka-face', 'helenka-pose']);
    expect(play.beat.progress()).toEqual({ stage: 'serving', serving: 'reach', left: TREATS });
    expect(play.beat.companion()).toBeUndefined();
  });
});
