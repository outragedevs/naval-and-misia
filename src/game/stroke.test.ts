/**
 * Scene 3: where Mrs Helenka strokes the cats (strokeSpot, strokedCats in
 * sun.ts), checked against the painted pixels of the exported art: her hand
 * lands on a cat's back in both axes, wherever the cat stands on the floor.
 */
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
import { farHand, helenkaAnchor, helenkaRow, helenkaStage, nearHand } from './helenka';
import { partMasks } from './part-alpha.testing';
import { catReach, rigAnchor, tooClose, walkArea, type Point } from './play';
import { frontProps, windowsill } from './props';
import { blendPoses, resolvePose, type PoseState } from './rig';
import { drawnParts, paintedAt, paintedBounds, type DrawnPart } from './shape';
import {
  BACK_ABOVE,
  BACK_AIM,
  BACK_BELOW,
  CAT_BACK,
  HELENKA_BODY,
  HELENKA_LEAN,
  HELENKA_STROKE_EXTENT,
  onBack,
  strokedCats,
  strokeSpot,
  type CatPlace,
} from './sun';

const ART = { rig: HELENKA_RIG, poses: HELENKA_POSES };
const ROW = helenkaRow(frontProps(ROOM_LAYOUT));
const STAGE = helenkaStage(ROOM_LAYOUT);
const HANDS = { near: nearHand(ART, 'bend-down'), far: farHand(ART, 'bend-down') };
const REACHES = { naval: catReach('naval', RIGS.naval), misia: catReach('misia', RIGS.misia) };
const AREAS: Readonly<Record<CatName, ReturnType<typeof walkArea>>> = {
  naval: walkArea(ROOM_LAYOUT, 'naval', RIGS.naval),
  misia: walkArea(ROOM_LAYOUT, 'misia', RIGS.misia),
};
const WINDOW_X = 996;
const MASKS = { naval: await partMasks('naval'), misia: await partMasks('misia') };

/** A cat's parts drawn standing at the origin, facing `facing`. */
function standing(cat: CatName, facing: 1 | -1): DrawnPart[] {
  const rig = RIGS[cat];
  const stand = POSES[cat].stand;
  if (!stand) {
    throw new Error(`no stand pose for ${cat}`);
  }
  return drawnParts(rig, resolvePose(rig, stand), {
    position: { x: 0, y: 0 },
    anchor: rigAnchor(cat, rig),
    facing,
  });
}

const DRAWN: Readonly<Record<CatName, Readonly<Record<1 | -1, DrawnPart[]>>>> = {
  naval: { 1: standing('naval', 1), [-1]: standing('naval', -1) },
  misia: { 1: standing('misia', 1), [-1]: standing('misia', -1) },
};

/** Whether the cat's painted fur is at `point` (art coordinates), standing where `cat` says. */
function furAt(cat: CatPlace, point: Point): boolean {
  return paintedAt(DRAWN[cat.name][cat.facing], MASKS[cat.name], [
    point.x - cat.at.x,
    point.y - cat.at.y,
  ]);
}

/**
 * Whether a hand at `hand` really rests on the cat: fur under it, within
 * the hand's own reach below its holding point (the drawn hand is about 30
 * units tall round that point).
 */
function restsOnFur(cat: CatPlace, hand: Point): boolean {
  for (let dy = -4; dy <= BACK_ABOVE + 6; dy += 2) {
    if (furAt(cat, { x: hand.x, y: hand.y + dy })) {
      return true;
    }
  }
  return false;
}

/** A pose of a cat, resolved. */
function poseOf(cat: CatName, pose: string): PoseState {
  const found = POSES[cat][pose];
  if (!found) {
    throw new Error(`no ${pose} pose for ${cat}`);
  }
  return resolvePose(RIGS[cat], found);
}

/** The cat's parts as drawn in its pose. */
function partsOf(cat: CatPlace): DrawnPart[] {
  return drawnParts(RIGS[cat.name], cat.drawn?.pose ?? poseOf(cat.name, 'stand'), {
    position: cat.at,
    anchor: rigAnchor(cat.name, RIGS[cat.name]),
    facing: cat.facing,
  });
}

/** The cat's topmost painted part (of `parts`, partsOf) at `point`, if any. */
function topPart(cat: CatPlace, parts: readonly DrawnPart[], point: Point): string | undefined {
  return parts.findLast((part) => paintedAt([part], MASKS[cat.name], [point.x, point.y]))?.id;
}

/** Where the cat's back takes a hand, every 6 units around it. */
function taken(cat: CatPlace): Point[] {
  const points: Point[] = [];
  for (let x = -144; x <= 144; x += 6) {
    for (let y = -222; y <= 18; y += 6) {
      if (onBack(cat, { x, y })) {
        points.push({ x, y });
      }
    }
  }
  return points;
}

/** The part a hand at `point` comes down on: the first one from it down to the fur it reaches. */
function under(cat: CatPlace, parts: readonly DrawnPart[], point: Point): string | undefined {
  for (let dy = 0; dy <= BACK_ABOVE + BACK_AIM; dy += 2) {
    const part = topPart(cat, parts, { x: point.x, y: point.y + dy });
    if (part !== undefined) {
      return part;
    }
  }
  return undefined;
}

/** Her hands where a plan puts them. */
function handsOf(plan: { at: Point; facing: 1 | -1 }): Point[] {
  return [HANDS.near, HANDS.far].map((hand) => ({
    x: plan.at.x + plan.facing * hand.x,
    y: plan.at.y + hand.y,
  }));
}

/** Every row a cat walks on and every place along it, `step` apart. */
function floorPlaces(cat: CatName, step: number): Point[] {
  const area = AREAS[cat];
  const places: Point[] = [];
  for (let y = area.y; y <= area.y + area.height; y += step) {
    for (let x = area.x; x <= area.x + area.width; x += step) {
      places.push({ x, y });
    }
  }
  return places;
}

describe('scene 3: stroking the cats', () => {
  it('knows each cat’s back from its painted fur, mirrored with its facing', () => {
    for (const name of CAT_NAMES) {
      const back = CAT_BACK[name];
      for (const facing of [1, -1] as const) {
        const cat: CatPlace = { name, at: { x: 0, y: 0 }, facing, onFloor: true };
        for (let along = back.from; along <= back.to; along += 5) {
          const x = along * facing;
          // The fur line along the back starts at most 14 below its top...
          let line = Infinity;
          for (let y = back.top - 20; y <= back.top + 20; y += 1) {
            if (furAt(cat, { x, y })) {
              line = y;
              break;
            }
          }
          expect(line, `${name} ${facing} ${along}`).toBeGreaterThanOrEqual(back.top);
          expect(line, `${name} ${facing} ${along}`).toBeLessThanOrEqual(back.top + BACK_ABOVE);
          // ...and everything from where the hand aims down to the band's end is fur.
          for (let y = back.top + BACK_AIM; y <= back.top + BACK_BELOW; y += 2) {
            expect(furAt(cat, { x, y }), `${name} ${facing} ${along} ${y}`).toBe(true);
          }
        }
      }
    }
  });

  /**
   * Every pose of the exported art a cat may be drawn in, and those between
   * sitting and standing. Not `sleep` (below) and not `scared`: only the
   * companion in the box or on its way there shows it, after the stroking.
   */
  const shown = CAT_NAMES.flatMap((name) => [
    ...Object.keys(POSES[name])
      .filter((pose) => pose !== 'sleep' && pose !== 'scared')
      .map((label) => ({ name, label, pose: poseOf(name, label) })),
    ...[0.25, 0.5, 0.75].map((t) => ({
      name,
      label: `sit to stand ${t}`,
      pose: blendPoses(poseOf(name, 'sit'), poseOf(name, 'stand'), t),
    })),
  ]);

  it.each(shown)('finds the back of $name in $label where it is painted', ({ name, pose }) => {
    for (const facing of [1, -1] as const) {
      const cat: CatPlace = {
        name,
        at: { x: 0, y: 0 },
        facing,
        onFloor: true,
        drawn: { rig: RIGS[name], pose },
      };
      const points = taken(cat);
      expect(points.length).toBeGreaterThan(30);
      const parts = partsOf(cat);
      // Always its fur under the hand, its body's and never its head's.
      const wrong = points
        .map((point) => ({ point, part: under(cat, parts, point) }))
        .filter(({ part }) => !/^(torso|tail|leg|paw)/.test(part ?? ''));
      expect(wrong).toEqual([]);
    }
  });

  it.each(CAT_NAMES)('finds no back on %s curled up asleep, its head over its back', (name) => {
    for (const facing of [1, -1] as const) {
      const pose = poseOf(name, 'sleep');
      expect(
        taken({
          name,
          at: { x: 0, y: 0 },
          facing,
          onFloor: true,
          drawn: { rig: RIGS[name], pose },
        }),
      ).toEqual([]);
    }
  });

  it('strokes a sitting cat only once it stands: sitting, its back is not where her hand is', () => {
    // Misia at rest facing right, Naval clear to the right.
    const misia: CatPlace = { name: 'misia', at: { x: 800, y: 800 }, facing: 1, onFloor: true };
    const naval: CatPlace = { name: 'naval', at: { x: 1300, y: 800 }, facing: 1, onFloor: true };
    const plan = strokeSpot([misia, naval], 'misia', ROW, STAGE, WINDOW_X, HANDS, REACHES);
    expect(plan.stroked).toEqual(['misia']);
    const strokedIn = (pose: string): CatName[] =>
      strokedCats(
        [
          { ...misia, drawn: { rig: RIGS.misia, pose: poseOf('misia', pose) } },
          { ...naval, drawn: { rig: RIGS.naval, pose: poseOf('naval', 'stand') } },
        ],
        plan.at,
        plan.facing,
        HANDS,
        'misia',
      );
    // Still sitting, nobody is stroked; standing (or happy, as she is stroked) she is.
    expect(strokedIn('sit')).toEqual([]);
    expect(strokedIn('stand')).toEqual(['misia']);
    expect(strokedIn('happy')).toEqual(['misia']);
  });

  it('keeps her whole drawing on the stage by her measured extent while she strokes', async () => {
    const masks = await partMasks('helenka');
    for (const pose of ['stand', 'walk-a', 'walk-b', 'bend-down'] as const) {
      const state = HELENKA_POSES[pose];
      if (!state) {
        throw new Error(`no ${pose}`);
      }
      const parts = drawnParts(HELENKA_RIG, resolvePose(HELENKA_RIG, state), {
        position: { x: 0, y: 0 },
        anchor: helenkaAnchor(HELENKA_RIG),
        facing: 1,
      });
      const bounds = paintedBounds(parts, masks);
      expect(bounds).toBeDefined();
      expect(-(bounds?.x ?? 0)).toBeLessThanOrEqual(HELENKA_STROKE_EXTENT.back);
      expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeLessThanOrEqual(
        HELENKA_STROKE_EXTENT.front,
      );
      // Her body (not her arms) at a cat's height stays inside HELENKA_BODY.
      const body = parts.filter(({ id }) => !/arm|hand/.test(id));
      for (let y = -250; y <= 0; y += 5) {
        for (const x of [-HELENKA_BODY.back - 2, HELENKA_BODY.front + 2]) {
          expect(paintedAt(body, masks, [x, y]), `${pose} ${x},${y}`).toBe(false);
        }
      }
    }
  });

  it('lays a hand on the child’s cat anywhere on the floor, every row and the whole walk range', () => {
    let plans = 0;
    let misses = 0;
    const wrong: string[] = [];
    const { back, front } = HELENKA_STROKE_EXTENT;
    for (const name of CAT_NAMES) {
      const area = AREAS[name];
      for (const facing of [1, -1] as const) {
        for (const at of floorPlaces(name, 4)) {
          const cat: CatPlace = { name, at, facing, onFloor: true };
          const plan = strokeSpot([cat], name, ROW, STAGE, WINDOW_X, HANDS, REACHES);
          const where = `${name} facing ${facing} at ${at.x},${at.y}`;
          plans += 1;
          // The one place she cannot reach: the last 32 units by a wall on
          // the back rows, tail to that wall. Her near hand would need her
          // leaning head off the stage; her far hand is too low there.
          const byWall =
            (facing === 1 ? at.x <= area.x + 32 : at.x >= area.x + area.width - 32) &&
            at.y <= area.y + 48;
          const left = plan.facing === 1 ? plan.at.x - back : plan.at.x - front;
          const right = plan.facing === 1 ? plan.at.x + front : plan.at.x + back;
          const problems = [
            // A hand really rests on its fur, in both axes...
            plan.stroked.length === 0
              ? !byWall && 'nobody'
              : !handsOf(plan).some((hand) => onBack(cat, hand) && restsOnFur(cat, hand)) &&
                'no fur under her hand',
            plan.stroked.length > 0 && plan.stroked[0] !== name && 'another cat',
            // ...standing behind the cat (drawn behind it, never on it), never
            // behind her row, her whole drawing on the stage.
            plan.at.y >= at.y && 'not behind the cat',
            plan.at.y < ROW && 'behind her row',
            (left < STAGE.x || right > STAGE.x + STAGE.width) && 'off the stage',
          ].filter((problem) => problem !== false);
          if (plan.stroked.length === 0) {
            misses += 1;
          }
          wrong.push(...problems.map((problem) => `${where}: ${problem}`));
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(plans).toBeGreaterThan(20_000);
    expect(misses / plans).toBeLessThan(0.005);
  });

  it('reaches a cat with both cats on the floor, apart as the spacing rule keeps them, nearly always', () => {
    let plans = 0;
    let nobody = 0;
    let other = 0;
    // Every seventh pair of places on the 24-unit grid, in a fixed order: a
    // sample of all its pairs (pairs grow with the fourth power of the grid),
    // with the places by the walls as frequent as they are.
    const step = 24;
    const every = 7;
    let pairs = 0;
    const wrong: string[] = [];
    for (const child of CAT_NAMES) {
      const friend: CatName = child === 'naval' ? 'misia' : 'naval';
      const places = floorPlaces(friend, step);
      for (const at of floorPlaces(child, step)) {
        for (const there of places) {
          if (tooClose(at, there)) {
            continue;
          }
          pairs += 1;
          if (pairs % every !== 0) {
            continue;
          }
          for (const facing of [1, -1] as const) {
            const cats: CatPlace[] = [
              { name: child, at, facing, onFloor: true },
              { name: friend, at: there, facing: facing === 1 ? -1 : 1, onFloor: true },
            ];
            const plan = strokeSpot(cats, child, ROW, STAGE, WINDOW_X, HANDS, REACHES);
            plans += 1;
            if (plan.stroked.length === 0) {
              nobody += 1;
            } else if (plan.stroked[0] !== child) {
              other += 1;
            }
            // Whoever she strokes, her hand rests on its fur.
            for (const name of plan.stroked) {
              const cat = cats.find((candidate) => candidate.name === name);
              if (
                !cat ||
                !handsOf(plan).some((hand) => onBack(cat, hand) && restsOnFur(cat, hand))
              ) {
                wrong.push(`${name}: ${JSON.stringify({ at, there, facing })}`);
              }
            }
          }
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(plans).toBeGreaterThan(30_000);
    // Nobody reached only by a wall (above) or where the other cat stands
    // in the way of every stance that reaches the first: under one in a
    // thousand.
    expect(nobody / plans).toBeLessThan(0.001);
    // The other cat instead of the child's: where her body would hide it
    // in every stance that reaches the child's cat.
    expect(other / plans).toBeLessThan(0.1);
  });

  it('never hides the cat on the windowsill: right below it nobody is stroked, further off the floor cat is', async () => {
    const helenkaMasks = await partMasks('helenka');
    const seat = windowsill(ROOM_LAYOUT).seat;
    const misia: CatPlace = { name: 'misia', at: seat, facing: 1, onFloor: false };
    const sitting = POSES.misia.sit;
    if (!sitting) {
      throw new Error('no sit pose for misia');
    }
    const misiaParts = drawnParts(RIGS.misia, resolvePose(RIGS.misia, sitting), {
      position: seat,
      anchor: rigAnchor('misia', RIGS.misia),
      facing: 1,
    });
    // Misia's painted pixels as she sits on the windowsill.
    const fur: [number, number][] = [];
    for (let y = seat.y - 220; y <= seat.y; y += 3) {
      for (let x = seat.x - 180; x <= seat.x + 180; x += 3) {
        if (paintedAt(misiaParts, MASKS.misia, [x, y])) {
          fur.push([x, y]);
        }
      }
    }
    /** How much of Misia her bent-down drawing covers, standing where `plan` says. */
    const covered = (plan: { at: Point; facing: 1 | -1 }): number => {
      const bent = HELENKA_POSES['bend-down'];
      if (!bent) {
        throw new Error('no bend-down');
      }
      const her = drawnParts(HELENKA_RIG, resolvePose(HELENKA_RIG, bent), {
        position: plan.at,
        anchor: helenkaAnchor(HELENKA_RIG),
        facing: plan.facing,
      });
      return fur.filter((point) => paintedAt(her, helenkaMasks, point)).length / fur.length;
    };
    // Naval stands right below the windowsill, facing right: every stance
    // from which a hand reaches his back covers more than half of Misia
    // (her head leans over him), so she strokes nobody and stands clear.
    const below: CatPlace = { name: 'naval', at: { x: 1020, y: 760 }, facing: 1, onFloor: true };
    const blocked = strokeSpot([below, misia], 'naval', ROW, STAGE, WINDOW_X, HANDS, REACHES);
    expect(blocked.stroked).toEqual([]);
    expect(covered(blocked)).toBeLessThan(0.5);
    // Naval further off: he is stroked, and Misia stays in view.
    const off: CatPlace = { name: 'naval', at: { x: 640, y: 760 }, facing: 1, onFloor: true };
    const stroked = strokeSpot([off, misia], 'naval', ROW, STAGE, WINDOW_X, HANDS, REACHES);
    expect(stroked.stroked).toEqual(['naval']);
    expect(covered(stroked)).toBeLessThan(0.5);
  });

  it('searches along the back and in depth for a stance that hides nobody before giving up', () => {
    // Naval near the left wall towards the viewer, Misia behind him on the
    // back row, both facing right: the first stance tried would hide Misia.
    const naval: CatPlace = { name: 'naval', at: { x: 525, y: 824 }, facing: 1, onFloor: true };
    const misia: CatPlace = { name: 'misia', at: { x: 495, y: 728 }, facing: 1, onFloor: true };
    const plan = strokeSpot([naval, misia], 'naval', ROW, STAGE, WINDOW_X, HANDS, REACHES);
    expect(plan.stroked[0]).toBe('naval');
    expect(handsOf(plan).some((hand) => onBack(naval, hand) && restsOnFur(naval, hand))).toBe(true);
    // Misia is behind her, and not under her body.
    const left = plan.facing === 1 ? plan.at.x - HELENKA_BODY.back : plan.at.x - HELENKA_BODY.front;
    const right =
      plan.facing === 1 ? plan.at.x + HELENKA_BODY.front : plan.at.x + HELENKA_BODY.back;
    const hidden =
      misia.at.y < plan.at.y &&
      misia.at.x + REACHES.misia > left &&
      misia.at.x - REACHES.misia < right;
    expect(hidden).toBe(false);
  });

  it('knows how far she leans at the height of the windowsill, from her painted pixels', async () => {
    const helenkaMasks = await partMasks('helenka');
    const bent = HELENKA_POSES['bend-down'];
    if (!bent) {
      throw new Error('no bend-down');
    }
    const her = drawnParts(HELENKA_RIG, resolvePose(HELENKA_RIG, bent), {
      position: { x: 0, y: 0 },
      anchor: helenkaAnchor(HELENKA_RIG),
      facing: 1,
    });
    const outside: string[] = [];
    for (let y = -520; y <= -240; y += 4) {
      for (const x of [-HELENKA_LEAN.back - 2, HELENKA_LEAN.front + 2]) {
        if (paintedAt(her, helenkaMasks, [x, y])) {
          outside.push(`${x},${y}`);
        }
      }
    }
    expect(outside).toEqual([]);
  });

  it('strokes the cat on the floor when the other is up or in the air, and nobody with none on the floor', () => {
    const naval: CatPlace = { name: 'naval', at: { x: 996, y: 485 }, facing: 1, onFloor: false };
    const misia: CatPlace = { name: 'misia', at: { x: 700, y: 800 }, facing: 1, onFloor: true };
    const plan = strokeSpot([naval, misia], 'naval', ROW, STAGE, WINDOW_X, HANDS, REACHES);
    expect(plan.stroked).toEqual(['misia']);
    const none = strokeSpot(
      [naval, { ...misia, onFloor: false }],
      'naval',
      ROW,
      STAGE,
      WINDOW_X,
      HANDS,
      REACHES,
    );
    expect(none).toEqual({ at: { x: WINDOW_X, y: ROW }, facing: 1, stroked: [] });
  });

  it('checks again on her arrival, in both axes: moved forward, walked off, jumped up or still there', () => {
    const cat: CatPlace = { name: 'misia', at: { x: 900, y: 790 }, facing: 1, onFloor: true };
    const plan = strokeSpot([cat], 'misia', ROW, STAGE, WINDOW_X, HANDS, REACHES);
    expect(strokedCats([cat], plan.at, plan.facing, HANDS, 'misia')).toEqual(['misia']);
    // Walked towards the viewer at the same x: her hand is now above its back.
    const forward = { ...cat, at: { x: 900, y: 872 } };
    expect(strokedCats([forward], plan.at, plan.facing, HANDS, 'misia')).toEqual([]);
    // Walked off along the row, or up onto the windowsill / into the air.
    const off = { ...cat, at: { x: 1150, y: 790 } };
    expect(strokedCats([off], plan.at, plan.facing, HANDS, 'misia')).toEqual([]);
    expect(strokedCats([{ ...cat, onFloor: false }], plan.at, plan.facing, HANDS, 'misia')).toEqual(
      [],
    );
    // Turned round on the spot: its back is on the other side of its feet now.
    const turned = { ...cat, facing: -1 as const };
    expect(strokedCats([turned], plan.at, plan.facing, HANDS, 'misia')).toEqual([]);
  });
});
