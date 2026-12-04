import { describe, expect, it } from 'vitest';
import { HELENKA_POSES, HELENKA_RIG, POSES, RIGS, ROOM_LAYOUT, type CatName } from './art';
import {
  farHand,
  HELENKA_POSE_CHANGE,
  helenkaRow,
  helenkaSpot,
  helenkaStage,
  HELENKA_REACH,
  nearHand,
} from './helenka';
import { HINT_TIMING, longestHintWait, shortestHintWait } from './hints';
import { partMasks } from './part-alpha.testing';
import {
  catBodyDepth,
  catDepth,
  clampToRect,
  jumpPoint,
  MIN_CAT_GAP,
  rigAnchor,
  SAME_ROW,
  tooClose,
  walkArea,
  type Point,
} from './play';
import { planStep } from './step-walk';
import { boxTopSeat, frontProps, propRect } from './props';
import { blendPoses, resolvePose, type PoseState } from './rig';
import { drawnParts, paintedBounds } from './shape';
import { QuietBeat, Story, type StoryEffect, type StoryHint, type StoryTap } from './story';
import {
  behindRim,
  BOX_JUMP_LIFT,
  BOX_LAUNCH_NEAR,
  boxApproach,
  boxJumpLift,
  boxLanding,
  boxLaunch,
  boxRim,
  boxSeat,
  boxTap,
  boxZone,
  ComfortBeat,
  COMFORT_HINTS,
  comfortStance,
  longestComfortWait,
  stillPressed,
  clipWait,
  HeldPress,
  NO_CLIPS,
  SunBeat,
  SunTiming,
  SunWaitMax,
  type SunClips,
  windowHandle,
  windowMiddle,
  windowSpot,
} from './sun';

const ART = { rig: HELENKA_RIG, poses: HELENKA_POSES };
const ROW = helenkaRow(frontProps(ROOM_LAYOUT));
const STAGE = helenkaStage(ROOM_LAYOUT);
const AREAS: Readonly<Record<CatName, ReturnType<typeof walkArea>>> = {
  naval: walkArea(ROOM_LAYOUT, 'naval', RIGS.naval),
  misia: walkArea(ROOM_LAYOUT, 'misia', RIGS.misia),
};
const STROKE = { at: { x: 820, y: ROW }, facing: -1 as const };
const PLACES = {
  stroke: () => STROKE,
  strokes: (): readonly CatName[] => ['naval', 'misia'],
  window: windowSpot(ROOM_LAYOUT, ART),
  home: helenkaSpot(ROOM_LAYOUT, ART),
};

const kinds = (effects: readonly StoryEffect[]) => effects.map((effect) => effect.kind);

/** Runs a beat frame by frame (16 ms) from `from` to `to`, collecting its effects. */
function run(
  beat: { update(now: number): StoryEffect[] },
  from: number,
  to: number,
): StoryEffect[] {
  const effects: StoryEffect[] = [];
  for (let now = from; now <= to; now += 16) {
    effects.push(...beat.update(now));
  }
  return effects;
}

/** The first moment from `from` at which the beat asks for an effect of `kind`, within `limit`. */
function untilEffect(
  beat: { update(now: number): StoryEffect[] },
  from: number,
  kind: StoryEffect['kind'],
  limit = 60_000,
): { at: number; effects: StoryEffect[] } {
  for (let now = from; now <= from + limit; now += 16) {
    const effects = beat.update(now);
    if (effects.some((effect) => effect.kind === kind)) {
      return { at: now, effects };
    }
  }
  throw new Error(`no ${kind} within ${limit} ms`);
}

/** When each timed step comes, given what the scene says it hears. */
function timeline(clips: SunClips): { delighted: number; curtains: number; window: number } {
  const beat = new SunBeat(PLACES, () => clips);
  beat.enter(0);
  const walk = untilEffect(beat, 16, 'helenka-walk');
  beat.report({ kind: 'helenka-arrived' }, 10_000);
  untilEffect(beat, 10_016, 'helenka-walk');
  beat.report({ kind: 'helenka-arrived' }, 20_000);
  const curtains = untilEffect(beat, 20_016, 'curtains-open');
  const window = untilEffect(beat, curtains.at + 16, 'window-open');
  const lowered = untilEffect(beat, window.at + 16, 'helenka-pose');
  return {
    delighted: walk.at,
    curtains: window.at - curtains.at,
    window: lowered.at - window.at,
  };
}

/** Within one 16 ms frame of `expected`. */
function nearFrame(value: number, expected: number): void {
  expect(Math.abs(value - expected)).toBeLessThanOrEqual(16);
}

/**
 * Her arrival at the cats and her hand coming down, with `under` saying
 * who lies under her hand each time she asks.
 */
function bendDown(under: () => readonly CatName[]): {
  arrival: StoryEffect[];
  down: { at: number; effects: StoryEffect[] };
} {
  const beat = new SunBeat({ ...PLACES, strokes: under });
  beat.enter(0);
  untilEffect(beat, 16, 'helenka-walk');
  // Asked once as she arrives (the cat is there as she starts to bend).
  under();
  const arrival = beat.report({ kind: 'helenka-arrived' }, 9_000);
  const down = untilEffect(beat, 9_016, 'cats-stroked');
  return { arrival, down };
}

describe('scene 3: where things are', () => {
  it('puts Mrs Helenka below the window with her raised hand on the casement handle', () => {
    const spot = windowSpot(ROOM_LAYOUT, ART);
    expect(spot.y).toBe(ROW);
    const raised = farHand(ART, 'reach-up');
    const handle = windowHandle(ROOM_LAYOUT);
    expect(spot.x + raised.x).toBeCloseTo(handle.x);
    // The raised hand is the far one, up at the handle's height (within a
    // few art units), inside the window; the near hand stays below the sill.
    expect(Math.abs(spot.y + raised.y - handle.y)).toBeLessThan(10);
    const sash = propRect(ROOM_LAYOUT, 'window-sash-ajar');
    expect(handle.x).toBeGreaterThan(windowMiddle(ROOM_LAYOUT));
    expect(handle.x).toBeLessThan(sash.x + sash.width);
    expect(spot.y + nearHand(ART, 'reach-up').y).toBeGreaterThan(
      propRect(ROOM_LAYOUT, 'windowsill').y,
    );
    // On the stage with her whole silhouette.
    expect(spot.x - HELENKA_REACH).toBeGreaterThanOrEqual(STAGE.x);
    expect(spot.x + HELENKA_REACH).toBeLessThanOrEqual(STAGE.x + STAGE.width);
  });

  it('seats the hiding cat in the box: behind its front edge, in front of the box, off the floor rules', () => {
    const box = propRect(ROOM_LAYOUT, 'box');
    const front = propRect(ROOM_LAYOUT, 'box-front');
    const fronts = frontProps(ROOM_LAYOUT);
    for (const cat of ['naval', 'misia'] as const) {
      const seat = boxSeat(ROOM_LAYOUT, cat);
      expect(seat.x).toBeGreaterThan(box.x);
      expect(seat.x).toBeLessThan(box.x + box.width);
      // Its paws behind the front edge.
      expect(seat.y).toBeGreaterThan(front.y);
      expect(seat.y).toBeLessThan(front.y + front.height);
      // Drawn in front of the box and behind its front edge (CatActor.depth).
      const depth = catDepth(ROOM_LAYOUT, seat.y, fronts);
      expect(depth).toBeGreaterThan(ROOM_LAYOUT.props.box?.z ?? Infinity);
      expect(depth).toBeLessThan(ROOM_LAYOUT.props['box-front']?.z ?? -Infinity);
      // No point a cat may walk to is too close to it: the floor rules leave it alone.
      const area = AREAS[cat === 'naval' ? 'misia' : 'naval'];
      for (let x = area.x; x <= area.x + area.width; x += 10) {
        expect(tooClose({ x, y: area.y }, seat)).toBe(false);
      }
    }
  });

  it('jumps over the box’s rim both ways: behind its front edge inside it, in front outside', () => {
    const front = propRect(ROOM_LAYOUT, 'box-front');
    const fronts = frontProps(ROOM_LAYOUT);
    const frontZ = ROOM_LAYOUT.props['box-front']?.z ?? Number.NaN;
    const rim = boxRim(ROOM_LAYOUT);
    for (const cat of ['naval', 'misia'] as const) {
      const seat = boxSeat(ROOM_LAYOUT, cat);
      const outside = boxLaunch(ROOM_LAYOUT, AREAS[cat]).at;
      for (const into of [true, false]) {
        const [start, target] = into ? [outside, seat] : [seat, outside];
        let behind = !into;
        const changes: number[] = [];
        for (let frame = 0; frame <= 100; frame += 1) {
          const { y } = jumpPoint(start, target, BOX_JUMP_LIFT, frame / 100);
          const now = behindRim(behind, into, y, rim);
          if (now !== behind) {
            changes.push(y);
          }
          behind = now;
          // As drawn (CatActor.depth): behind the cardboard below the rim
          // inside the box, in front of it outside.
          const depth = behind
            ? catDepth(ROOM_LAYOUT, y, fronts)
            : catBodyDepth(ROOM_LAYOUT, y, fronts);
          expect(depth < frontZ, `${cat} ${into ? 'in' : 'out'} at ${frame}`).toBe(behind);
        }
        // It changes sides once, its paws above the rim, and ends on its own side.
        expect(changes).toHaveLength(1);
        expect(changes[0]).toBeLessThanOrEqual(rim);
        expect(behind).toBe(into);
        // The old, lower hop went through the cardboard: never above the rim.
        const low = Array.from(
          { length: 101 },
          (_, frame) => jumpPoint(start, target, 36, frame / 100).y,
        );
        expect(Math.min(...low)).toBeGreaterThan(front.y);
      }
    }
  });

  it('has nothing painted below its paws while it jumps in or out of the box', async () => {
    for (const cat of ['naval', 'misia'] as const) {
      // oxlint-disable-next-line no-await-in-loop -- one cat after the other
      const masks = await partMasks(cat);
      const pose = (name: string): PoseState => {
        const found = POSES[cat][name];
        if (!found) {
          throw new Error(`no ${name} pose for ${cat}`);
        }
        return resolvePose(RIGS[cat], found);
      };
      const takeoffs = ['scared', 'stand'].flatMap((from) =>
        [0, 0.25, 0.5, 0.75, 1].map((t) => blendPoses(pose(from), pose('walk-a'), t)),
      );
      for (const state of takeoffs) {
        const parts = drawnParts(RIGS[cat], state, {
          position: { x: 0, y: 0 },
          anchor: rigAnchor(cat, RIGS[cat]),
          facing: 1,
        });
        const bounds = paintedBounds(parts, masks);
        expect((bounds?.y ?? Infinity) + (bounds?.height ?? 0)).toBeLessThanOrEqual(2);
      }
    }
  });

  it('lands the companion in front of the box and lays the child’s cat beside it, head-bump apart', () => {
    for (const [hider, child] of [
      ['naval', 'misia'],
      ['misia', 'naval'],
    ] as const) {
      const landing = boxLaunch(ROOM_LAYOUT, AREAS[hider]);
      expect(landing.facing).toBe(-1);
      const box = propRect(ROOM_LAYOUT, 'box');
      expect(Math.abs(landing.at.x - (box.x + box.width / 2))).toBeLessThan(40);
      const stance = comfortStance(landing.at, 230, AREAS[child]);
      expect(stance.facing).toBe(-1);
      expect(stance.at.x - landing.at.x).toBe(226);
      expect(tooClose(stance.at, landing.at)).toBe(false);
      // Never nearer than the spacing rule, however the heads would meet.
      const near = comfortStance(landing.at, 100, AREAS[child]);
      expect(near.at.x - landing.at.x).toBe(MIN_CAT_GAP);
    }
  });

  it('can hop from and back to a clear row when the companion still stands by the box', () => {
    const rim = boxRim(ROOM_LAYOUT);
    for (const cat of ['naval', 'misia'] as const) {
      const { at: front } = boxLaunch(ROOM_LAYOUT, AREAS[cat]);
      const start = comfortStance(front, 230, AREAS[cat]).at;
      const approach = boxApproach(start, front, front, AREAS[cat]);
      const launch = approach?.points.at(-1);
      const seat = boxSeat(ROOM_LAYOUT, cat);
      const landing = boxLanding(seat, front, front, AREAS[cat]);
      if (!launch || !landing) {
        throw new Error(`no clear route for ${cat}`);
      }
      expect(launch.y).toBeGreaterThan(front.y);
      expect(landing.y).toBeGreaterThan(front.y);
      expect(tooClose(launch, front)).toBe(false);
      expect(tooClose(landing, front)).toBe(false);
      expect(jumpPoint(launch, seat, boxJumpLift(launch, seat, rim), 0.75).y).toBeLessThan(rim);
      expect(jumpPoint(seat, landing, boxJumpLift(seat, landing, rim), 0.25).y).toBeLessThan(rim);
    }
  });

  it('finds a clear take-off row when the companion stands partway forward', () => {
    const rim = boxRim(ROOM_LAYOUT);
    for (const cat of ['naval', 'misia'] as const) {
      const { at: front } = boxLaunch(ROOM_LAYOUT, AREAS[cat]);
      const from = comfortStance(front, 230, AREAS[cat]).at;
      const other = { x: front.x, y: front.y + 45 };
      const launch = boxApproach(from, front, other, AREAS[cat])?.points.at(-1);
      if (!launch) {
        throw new Error(`no clear route for ${cat}`);
      }
      expect(launch.y).toBeGreaterThanOrEqual(other.y + SAME_ROW);
      expect(launch.y).toBeLessThanOrEqual(AREAS[cat].y + AREAS[cat].height);
      const seat = boxSeat(ROOM_LAYOUT, cat);
      expect(jumpPoint(launch, seat, boxJumpLift(launch, seat, rim), 0.75).y).toBeLessThan(rim);
    }
  });

  it.each([550, 575])('approaches the roof from the side with a companion at x=%i', (x) => {
    const area = AREAS.naval;
    const front = boxLaunch(ROOM_LAYOUT, area).at;
    const roof = boxTopSeat(ROOM_LAYOUT);
    const from = { x: 900, y: 800 };
    const other = { x, y: 800 };
    expect(boxApproach(from, front, other, area)).toBeUndefined();
    const route = boxApproach(from, front, other, area, roof);
    const launch = route?.points.at(-1);
    if (!launch) {
      throw new Error('no clear route beside the box');
    }
    expect(route?.reached).toBe(true);
    expect(launch.x).toBeGreaterThanOrEqual(other.x + MIN_CAT_GAP);
    expect(tooClose(launch, other)).toBe(false);
  });

  it('jumps into the box only from right in front of it: else it waits for the other cat', () => {
    for (const [hider, child] of [
      ['naval', 'misia'],
      ['misia', 'naval'],
    ] as const) {
      const launch = boxLaunch(ROOM_LAYOUT, AREAS[hider]);
      const allowed = launch.allowed ?? (() => true);
      let walks = 0;
      const ends: Point[] = [];
      // The child's cat stands or still reacts on or around the launch spot
      // (it cannot be asked to make room while it reacts), the companion
      // anywhere on the floor.
      for (let dx = -300; dx <= 300; dx += 30) {
        for (const dy of [0, 50, 120]) {
          for (const motion of ['reacting', 'resting'] as const) {
            const other = {
              at: clampToRect({ x: launch.at.x + dx, y: launch.at.y + dy }, AREAS[child]),
              area: AREAS[child],
              motion,
              onStep: false,
            };
            for (const walker of [
              { x: 760, y: 740 },
              { x: 1000, y: 860 },
              { x: 1300, y: 760 },
              { x: AREAS[hider].x + 20, y: 860 },
            ]) {
              if (tooClose(walker, other.at)) {
                continue;
              }
              for (const stage of [0, 1, 2, 3] as const) {
                const plan = planStep(
                  walker,
                  launch.at,
                  AREAS[hider],
                  other,
                  'free',
                  allowed,
                  stage,
                );
                if (plan.kind === 'walk' && plan.reposition !== true) {
                  walks += 1;
                  // Wherever it ends to jump from: on the launch row, a short hop off at most.
                  ends.push(plan.at);
                }
              }
            }
          }
        }
      }
      expect(walks).toBeGreaterThan(0);
      expect(
        ends.filter(
          (end) => end.y !== launch.at.y || Math.abs(end.x - launch.at.x) > BOX_LAUNCH_NEAR,
        ),
      ).toEqual([]);
      // Without the limit the planner would have sent it far off to jump sideways.
      const reacting = {
        at: launch.at,
        area: AREAS[child],
        motion: 'reacting' as const,
        onStep: false,
      };
      const loose = planStep({ x: 900, y: 760 }, launch.at, AREAS[hider], reacting, 'free');
      expect(loose.kind === 'walk' && Math.abs(loose.at.x - launch.at.x)).toBeGreaterThan(
        BOX_LAUNCH_NEAR,
      );
      const kept = planStep({ x: 900, y: 760 }, launch.at, AREAS[hider], reacting, 'free', allowed);
      expect(kept.kind).toBe('wait');
    }
  });

  it('takes a tap on and around the box as a tap on the box', () => {
    const zone = boxZone(ROOM_LAYOUT);
    const onBox = { x: 500, y: 560 };
    const elsewhere = { x: 1300, y: 860 };
    const cases: [StoryTap, Point, StoryTap['kind']][] = [
      [{ kind: 'prop', prop: 'box', point: onBox }, onBox, 'box'],
      [{ kind: 'none' }, { x: zone.x + 2, y: zone.y + 2 }, 'box'],
      [{ kind: 'floor', point: { x: 600, y: 700 } }, { x: 600, y: 700 }, 'box'],
      [{ kind: 'cat', cat: 'misia' }, onBox, 'cat'],
      [{ kind: 'prop', prop: 'yarn', point: onBox }, onBox, 'prop'],
      [{ kind: 'helenka' }, onBox, 'helenka'],
      [{ kind: 'floor', point: elsewhere }, elsewhere, 'floor'],
      [{ kind: 'dresser' }, elsewhere, 'dresser'],
    ];
    for (const [tap, point, expected] of cases) {
      expect(boxTap(tap, point, zone).kind).toBe(expected);
    }
    // The zone holds the whole box with a margin.
    const box = propRect(ROOM_LAYOUT, 'box');
    expect(zone.x).toBeLessThan(box.x - 40);
    expect(zone.x + zone.width).toBeGreaterThan(box.x + box.width + 40);
  });
});

describe('scene 3: sun and gust', () => {
  it('plays by itself, on time and her arrivals only, to the companion hiding in the box', () => {
    const beat = new SunBeat(PLACES);
    // Delighted at her glasses (scene 2's last pose, held on).
    expect(beat.enter(0)).toEqual([{ kind: 'helenka-pose', pose: 'delighted' }]);
    expect(run(beat, 16, SunTiming.delighted - 16)).toEqual([]);
    // She walks to the cats...
    expect(beat.update(SunTiming.delighted)).toEqual([
      { kind: 'helenka-pose', pose: 'stand' },
      { kind: 'helenka-walk', to: STROKE.at },
    ]);
    expect(run(beat, 3_000, 9_000)).toEqual([]);
    // ...and bends down to them with her tender hum; once her hand is down
    // the strokes are heard and the cats it lies on are happy.
    expect(beat.report({ kind: 'helenka-arrived' }, 9_000)).toEqual([
      { kind: 'helenka-face', facing: -1 },
      { kind: 'helenka-pose', pose: 'bend-down' },
      { kind: 'cats-upright', on: true },
      { kind: 'sound', sound: 'stroke-hum' },
    ]);
    const down = untilEffect(beat, 9_016, 'cats-stroked');
    expect(down.effects).toEqual([
      { kind: 'sound', sound: 'stroke' },
      { kind: 'cats-stroked', cats: ['naval', 'misia'] },
    ]);
    // She straightens up: her strokes end with her hand on the fur.
    const up = untilEffect(beat, down.at + 16, 'helenka-pose');
    expect(up.at).toBeGreaterThanOrEqual(down.at + SunTiming.stroke);
    expect(up.effects).toEqual([
      { kind: 'helenka-pose', pose: 'stand' },
      { kind: 'cats-upright', on: false },
      { kind: 'sound-end', sound: 'stroke' },
    ]);
    // She sets off to the window: her tender hum fades as she goes.
    const toWindow = untilEffect(beat, up.at + 16, 'helenka-walk');
    expect(toWindow.effects).toEqual([
      { kind: 'helenka-walk', to: PLACES.window },
      { kind: 'sound-end', sound: 'stroke-hum' },
    ]);
    // At the window she reaches up; the curtains open, then the window, and
    // the light turns sunny.
    expect(beat.report({ kind: 'helenka-arrived' }, 20_000)).toEqual([
      { kind: 'helenka-face', facing: 1 },
      { kind: 'helenka-pose', pose: 'reach-up' },
    ]);
    const curtains = untilEffect(beat, 20_016, 'curtains-open');
    expect(curtains.effects).toEqual([
      { kind: 'curtains-open' },
      { kind: 'sound', sound: 'curtains' },
    ]);
    const window = untilEffect(beat, curtains.at + 16, 'window-open');
    expect(window.effects).toEqual([
      { kind: 'window-open' },
      { kind: 'sound', sound: 'window' },
      { kind: 'light', light: 'sunny' },
    ]);
    expect(window.at - curtains.at).toBeGreaterThanOrEqual(SunTiming.curtainsToWindow);
    // She lowers her arms and walks back to her place.
    const home = untilEffect(beat, window.at + 16, 'helenka-walk');
    expect(home.effects).toEqual([{ kind: 'helenka-walk', to: PLACES.home }]);
    expect(beat.report({ kind: 'helenka-arrived' }, 40_000)).toEqual([
      { kind: 'helenka-face', facing: 1 },
      { kind: 'helenka-pose', pose: 'stand' },
    ]);
    // The gust; the scene names the companion it startles and hides.
    const gust = untilEffect(beat, 40_016, 'gust');
    expect(gust.at).toBe(40_000 + SunTiming.gustAfter);
    expect(gust.effects).toEqual([{ kind: 'gust' }, { kind: 'sound', sound: 'gust' }]);
    expect(beat.done(gust.at)).toBe(false);
    beat.report({ kind: 'companion-hiding', cat: 'misia' }, gust.at);
    expect(beat.companion()).toBe('misia');
    expect(run(beat, gust.at + 16, gust.at + 30_000)).toEqual([]);
    beat.report({ kind: 'companion-hidden' }, gust.at + 3_000);
    expect(beat.done(gust.at + 3_000)).toBe(true);
  });

  it('strokes only once her hand has come down, and only a cat still under it', () => {
    // A cat under her hand when she starts to bend, and still when the hand
    // is down: both the strokes and its happy face come then, not before.
    const both = bendDown(() => ['naval']);
    expect(kinds(both.arrival)).not.toContain('cats-stroked');
    expect(both.arrival).not.toContainEqual({ kind: 'sound', sound: 'stroke' });
    expect(both.down.at).toBeGreaterThanOrEqual(9_000 + HELENKA_POSE_CHANGE);
    expect(both.down.effects).toEqual([
      { kind: 'sound', sound: 'stroke' },
      { kind: 'cats-stroked', cats: ['naval'] },
    ]);
    // There as she starts to bend, walked off before her hand is down: no
    // strokes heard, nobody happy (it only looks).
    let asked = 0;
    const gone = bendDown(() => {
      asked += 1;
      return asked === 1 ? ['naval'] : [];
    });
    expect(gone.down.effects).toEqual([{ kind: 'cats-stroked', cats: [] }]);
  });

  it('fades the strokes once when the cat walks away from under her hand', () => {
    let under: readonly CatName[] = ['naval'];
    const beat = new SunBeat({ ...PLACES, strokes: () => under });
    beat.enter(0);
    untilEffect(beat, 16, 'helenka-walk');
    beat.report({ kind: 'helenka-arrived' }, 9_000);
    const down = untilEffect(beat, 9_016, 'cats-stroked');
    expect(down.effects).toContainEqual({ kind: 'sound', sound: 'stroke' });
    // Still under her hand: nothing changes while she strokes.
    expect(run(beat, down.at + 16, down.at + 1_000)).toEqual([]);
    // The cat walks off (free play: nothing holds it): the strokes fade, once.
    under = [];
    expect(beat.update(down.at + 1_016)).toEqual([{ kind: 'sound-end', sound: 'stroke' }]);
    expect(run(beat, down.at + 1_032, down.at + SunTiming.stroke - 16)).toEqual([]);
    // Straightening up later fades nothing more.
    const up = untilEffect(beat, down.at + SunTiming.stroke - 16, 'helenka-pose');
    expect(up.effects).toEqual([
      { kind: 'helenka-pose', pose: 'stand' },
      { kind: 'cats-upright', on: false },
    ]);
  });

  it('waits for her delighted hum, the curtains and the window to be heard out, within bounds', () => {
    // No audio: the fixed timing.
    const fixed = timeline(NO_CLIPS());
    nearFrame(fixed.delighted, SunTiming.delighted);
    nearFrame(fixed.curtains, SunTiming.curtainsToWindow);
    nearFrame(fixed.window, SunTiming.lowerArms);
    // The exported clips: each step waits until its sound has ended.
    const heard = timeline({ delighted: 5_355, curtains: 2_550, window: 1_700 });
    nearFrame(heard.delighted, 5_355);
    nearFrame(heard.curtains, 2_550);
    nearFrame(heard.window, 1_700);
    // A clip shorter than the fixed timing never hurries the scene...
    const short = timeline({ delighted: 900, curtains: 300, window: 200 });
    nearFrame(short.delighted, SunTiming.delighted);
    nearFrame(short.curtains, SunTiming.curtainsToWindow);
    nearFrame(short.window, SunTiming.lowerArms);
    // ...and a far too long one (a damaged file) never holds it.
    const long = timeline({ delighted: 60_000, curtains: 60_000, window: 60_000 });
    nearFrame(long.delighted, SunWaitMax.delighted);
    nearFrame(long.curtains, SunWaitMax.curtainsToWindow);
    nearFrame(long.window, SunWaitMax.lowerArms);
    expect(clipWait(1_100, undefined, 3_000)).toBe(1_100);
    expect(clipWait(1_100, 2_750, 3_000)).toBe(2_750);
  });

  it('answers her taps, and taps on the companion after the gust with its voice only', () => {
    const beat = new SunBeat(PLACES);
    beat.enter(0);
    expect(beat.tap({ kind: 'helenka' }, 100)).toEqual([
      { kind: 'sound', sound: 'helenka-tender' },
      { kind: 'helenka-nod' },
    ]);
    // Before the gust a tap on a cat is free play's (the child may switch cats).
    expect(beat.handlesTap({ kind: 'cat', cat: 'misia' })).toBe(false);
    expect(beat.handlesTap({ kind: 'box' })).toBe(false);
    // Fast-forward to the gust.
    beat.update(SunTiming.delighted);
    beat.report({ kind: 'helenka-arrived' }, 5_000);
    untilEffect(beat, 5_016, 'helenka-walk');
    beat.report({ kind: 'helenka-arrived' }, 15_000);
    const home = untilEffect(beat, 15_016, 'helenka-walk');
    beat.report({ kind: 'helenka-arrived' }, home.at + 3_000);
    const gust = untilEffect(beat, home.at + 3_016, 'gust');
    beat.report({ kind: 'companion-hiding', cat: 'naval' }, gust.at);
    expect(beat.handlesTap({ kind: 'cat', cat: 'naval' })).toBe(true);
    expect(beat.tap({ kind: 'cat', cat: 'naval' }, gust.at + 10)).toEqual([
      { kind: 'cat-voice', cat: 'naval' },
    ]);
    // The child's own cat stays free play's.
    expect(beat.handlesTap({ kind: 'cat', cat: 'misia' })).toBe(false);
  });
});

/** Runs a comfort beat as the scene does: each hint shown unless `shown` says no. */
function runComfort(
  beat: ComfortBeat,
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
        effects.push(...beat.report({ kind: 'hint-given-up', attempt: effect.attempt }, now));
      }
    }
  }
  return effects;
}

const hintsOf = (effects: readonly StoryEffect[]) =>
  effects.flatMap((effect) => (effect.kind === 'hint' ? [effect.hint] : []));

describe('scene 4: comforting', () => {
  it('starts the comforting with one tap on the box, or on the companion in it', () => {
    for (const tap of [{ kind: 'box' }, { kind: 'cat', cat: 'misia' }] as const) {
      const beat = new ComfortBeat(() => 'misia');
      beat.enter(0);
      expect(beat.handlesTap(tap)).toBe(true);
      expect(beat.tap(tap, 1_000)).toEqual([{ kind: 'comfort' }]);
      // Taps there while it plays are heard; nothing starts twice.
      expect(beat.tap(tap, 1_500)).toEqual([{ kind: 'cat-voice', cat: 'misia' }]);
      expect(beat.done(2_000)).toBe(false);
      beat.report({ kind: 'comforted' }, 9_000);
      expect(beat.done(9_000)).toBe(true);
      // Then the box is free play's again (it wobbles as in scene 1).
      expect(beat.handlesTap(tap)).toBe(false);
      expect(beat.handlesTap({ kind: 'helenka' })).toBe(true);
    }
  });

  it("leaves a tap on the child's own cat to free play", () => {
    const beat = new ComfortBeat(() => 'misia');
    beat.enter(0);
    expect(beat.handlesTap({ kind: 'cat', cat: 'naval' })).toBe(false);
    expect(beat.handlesTap({ kind: 'floor', point: { x: 1200, y: 800 } })).toBe(false);
  });

  it('lets only the press that tapped the box extend the purr, while it is held', () => {
    const press = { id: 1, downTime: 5000, button: 0 };
    const now = { id: 1, downTime: 5000, isDown: true, canceled: false, buttons: 1 };
    expect(stillPressed(press, now)).toBe(true);
    // Released, or taken away by the system.
    expect(stillPressed(press, { ...now, isDown: false })).toBe(false);
    expect(stillPressed(press, { ...now, canceled: true })).toBe(false);
    // The same pointer object pressed again later, elsewhere: another press.
    expect(stillPressed(press, { ...now, downTime: 6200 })).toBe(false);
    // Another finger.
    expect(stillPressed(press, { ...now, id: 2 })).toBe(false);
    // The left button tapped; the right one pressed too, then the left let
    // go: the mouse pointer stays down (same downTime), the press is over.
    expect(stillPressed(press, { ...now, buttons: 1 | 2 })).toBe(true);
    expect(stillPressed(press, { ...now, buttons: 2 })).toBe(false);
    // The middle button down instead: not the press that tapped either.
    expect(stillPressed(press, { ...now, buttons: 4 })).toBe(false);
    // A press made with another button counts by its own button's bit.
    expect(stillPressed({ ...press, button: 2 }, { ...now, buttons: 2 })).toBe(true);
    expect(stillPressed({ ...press, button: 1 }, { ...now, buttons: 4 })).toBe(true);
    expect(stillPressed({ ...press, button: 1 }, { ...now, buttons: 1 })).toBe(false);
  });

  it('ends the press for good when its own button is let go, even with another one still down', () => {
    const tap = new HeldPress({ id: 1, downTime: 5000, button: 0 });
    const now = { id: 1, downTime: 5000, isDown: true, canceled: false, buttons: 1 };
    expect(tap.held(now)).toBe(true);
    // The secondary button goes down too, and stays down.
    expect(tap.held({ ...now, buttons: 1 | 2 })).toBe(true);
    // Another pointer's release, or the secondary button's own, changes nothing.
    expect(tap.released({ id: 2, button: 0 })).toBe(false);
    expect(tap.released({ id: 1, button: 2 })).toBe(false);
    expect(tap.held({ ...now, buttons: 1 })).toBe(true);
    // The primary goes up and down again while the secondary stays down: the
    // pointer never came up, so its downTime is the same, but the press that
    // tapped the box is over.
    // That release itself says it ended the press (the purr settles on it), once.
    expect(tap.released({ id: 1, button: 0 })).toBe(true);
    expect(tap.held({ ...now, buttons: 1 | 2 })).toBe(false);
    expect(tap.held(now)).toBe(false);
    expect(tap.released({ id: 1, button: 0 })).toBe(false);
  });

  it('hints with the box, then the child’s cat, then the line about the scared cat', () => {
    const beat = new ComfortBeat(() => 'naval');
    beat.enter(0);
    const effects = runComfort(beat, 16, HINT_TIMING.firstHint + 2 * HINT_TIMING.nextHint + 200);
    expect(hintsOf(effects)).toEqual(['tremble', 'box-look', 'scared-line']);
    // A tap drops a hint still asked for.
    const busy = new ComfortBeat(() => 'naval');
    busy.enter(0);
    runComfort(busy, 16, HINT_TIMING.firstHint + 16, () => false);
    expect(busy.tap({ kind: 'box' }, HINT_TIMING.firstHint + 100)).toEqual([
      { kind: 'hint-cancel' },
      { kind: 'comfort' },
    ]);
  });

  it('starts by itself after two full hint rounds: no failure, no dead end', () => {
    const beat = new ComfortBeat(() => 'misia');
    beat.enter(0);
    const effects = runComfort(beat, 16, shortestHintWait(COMFORT_HINTS) + 500);
    expect(kinds(effects)).toContain('comfort');
    expect(hintsOf(effects)).toHaveLength(2 * COMFORT_HINTS.order.length);
    expect(beat.progress()).toBe('comforting');
  });

  it('starts by itself even when no hint can ever be shown (no audio, a cat kept busy)', () => {
    const beat = new ComfortBeat(() => 'misia');
    beat.enter(0);
    const effects = runComfort(beat, 16, longestComfortWait() + 32, () => false);
    expect(kinds(effects)).toContain('comfort');
    expect(longestComfortWait()).toBe(longestHintWait(COMFORT_HINTS));
  });

  it('starts by itself even when the scene never answers a hint', () => {
    const beat = new ComfortBeat(() => 'misia');
    beat.enter(0);
    expect(kinds(run(beat, 16, longestComfortWait() + 1_000))).toContain('comfort');
  });
});

describe('scenes 2 to 4 in the story', () => {
  /** A beat standing for scene 2, done at once. */
  class Done extends QuietBeat {
    readonly id = 'glasses';
    done(): boolean {
      return true;
    }
  }

  it('goes from the glasses to the sun and the gust to the comforting, then stays in free play', () => {
    const sun = new SunBeat(PLACES);
    const comfort = new ComfortBeat(() => sun.companion());
    const story = new Story([new Done(), sun, comfort]);
    story.start(0);
    expect(kinds(story.update(16))).toEqual(['helenka-pose']);
    expect(story.current()).toBe(sun);
    story.update(SunTiming.delighted + 16);
    story.report({ kind: 'helenka-arrived' }, 6_000);
    untilEffect(story, 6_016, 'helenka-walk');
    story.report({ kind: 'helenka-arrived' }, 14_000);
    const home = untilEffect(story, 14_016, 'helenka-walk');
    story.report({ kind: 'helenka-arrived' }, home.at + 2_000);
    const gust = untilEffect(story, home.at + 2_016, 'gust');
    story.report({ kind: 'companion-hiding', cat: 'naval' }, gust.at);
    story.report({ kind: 'companion-hidden' }, gust.at + 2_500);
    story.update(gust.at + 2_516);
    expect(story.current()).toBe(comfort);
    expect(story.handlesTap({ kind: 'cat', cat: 'naval' })).toBe(true);
    expect(story.tap({ kind: 'box' }, gust.at + 3_000)).toEqual([{ kind: 'comfort' }]);
    story.report({ kind: 'comforted' }, gust.at + 12_000);
    story.update(gust.at + 12_016);
    expect(story.current()).toBe(comfort);
    expect(comfort.done(gust.at + 12_016)).toBe(true);
    expect(story.handlesTap({ kind: 'box' })).toBe(false);
  });
});
