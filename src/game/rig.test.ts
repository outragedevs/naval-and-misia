import { describe, expect, it } from 'vitest';
import { POSES, RIGS, type CatName } from './art';
import {
  addPoseDelta,
  blendPoses,
  blendScale,
  childOrder,
  headLooks,
  drawOrder,
  resolvePose,
  transformPoint,
  worldMatrices,
  type PoseState,
} from './rig';

/**
 * Expected values were derived independently of this module and of the
 * relative pivots in rig.json: a script applied `art/cats/pose.py` to the
 * master SVG (absolute `data-pivot` joints and the pose.py transform
 * `translate(d) translate(p) rotate(a) scale(s) translate(-p)` per group),
 * multiplied the transform strings down the group tree and mapped the result
 * to canvas pixels with `canvas_mapping()` from `art/cats/export.py`. It used
 * the source poses in `art/cats/poses/`, not the exported `poses.json`.
 *
 * `joint` is where a part's joint lands; `plus10x` is where a point 10 canvas
 * units to the right of the joint (in the part's own rest coordinates) lands,
 * which pins down rotation and scale as well. Draw orders are the visible
 * groups of the posed master SVG in document order.
 */
const EXPECTED: ReadonlyArray<{
  cat: CatName;
  pose: string;
  parts: Record<string, { joint: [number, number]; plus10x: [number, number] }>;
  order: string[];
}> = [
  {
    cat: 'naval',
    pose: 'sit',
    parts: {
      'paw-fl': { joint: [166.37209, 221.803489], plus10x: [176.37209, 221.803489] },
      head: { joint: [165.952055, 128.735534], plus10x: [175.914002, 127.863977] },
      'ear-r': { joint: [197.742737, 60.234125], plus10x: [207.704684, 59.362568] },
    },
    order: [
      'body',
      'leg-br',
      'paw-br',
      'leg-fr',
      'paw-fr',
      'tail',
      'tail-1',
      'tail-2',
      'torso',
      'leg-bl',
      'paw-bl',
      'leg-fl',
      'paw-fl',
      'head',
      'ear-l',
      'ear-r',
      'cheeks',
      'eyes-open',
      'muzzle',
      'mouth',
      'whiskers',
    ],
  },
  {
    // Non-uniform and negative scale on the head, a "front" tail, hidden legs.
    cat: 'naval',
    pose: 'sleep',
    parts: {
      head: { joint: [196.6, 247.28], plus10x: [187.147823, 246.109557] },
      'ear-l': { joint: [230.315043, 205.01797], plus10x: [220.862866, 203.847527] },
      'tail-2': { joint: [125.240629, 241.921536], plus10x: [120.621471, 247.883668] },
    },
    order: [
      'body',
      'torso',
      'head',
      'ear-l',
      'ear-r',
      'cheeks',
      'eyes-closed',
      'muzzle',
      'mouth',
      'whiskers',
      'tail',
      'tail-1',
      'tail-2',
    ],
  },
  {
    // Misia's master is scaled into a smaller canvas by its viewBox.
    cat: 'misia',
    pose: 'scared',
    parts: {
      'paw-br': { joint: [96.287814, 169.743448], plus10x: [105.238496, 170.888727] },
      'ear-r': { joint: [184.15554, 85.595368], plus10x: [189.030797, 77.793326] },
      'tail-2': { joint: [101.048565, 159.817025], plus10x: [101.330532, 166.784424] },
    },
    order: [
      'body',
      'leg-br',
      'paw-br',
      'leg-fr',
      'paw-fr',
      'torso',
      'leg-bl',
      'paw-bl',
      'leg-fl',
      'paw-fl',
      'head',
      'ear-l',
      'ear-r',
      'cheeks',
      'eyes-wide',
      'muzzle',
      'mouth',
      'whiskers',
      'tail',
      'tail-1',
      'tail-2',
    ],
  },
];

function pose(cat: CatName, name: string): PoseState {
  const source = POSES[cat][name];
  if (!source) {
    throw new Error(`missing pose ${cat}/${name}`);
  }
  return resolvePose(RIGS[cat], source);
}

describe('rig world transforms', () => {
  for (const { cat, pose: name, parts, order } of EXPECTED) {
    it(`matches pose.py for ${cat} ${name}`, () => {
      const world = worldMatrices(RIGS[cat], pose(cat, name));
      for (const [id, expected] of Object.entries(parts)) {
        const matrix = world[id];
        if (!matrix) {
          throw new Error(`no matrix for ${id}`);
        }
        const joint = transformPoint(matrix, [0, 0]);
        const plus = transformPoint(matrix, [10, 0]);
        // rig.json rounds nothing, but pose translations went through float
        // scaling for Misia; a thousandth of a design pixel is far below one
        // screen pixel.
        expect(joint[0], `${id} joint x`).toBeCloseTo(expected.joint[0], 3);
        expect(joint[1], `${id} joint y`).toBeCloseTo(expected.joint[1], 3);
        expect(plus[0], `${id} +10x x`).toBeCloseTo(expected.plus10x[0], 3);
        expect(plus[1], `${id} +10x y`).toBeCloseTo(expected.plus10x[1], 3);
      }
    });

    it(`draws ${cat} ${name} in pose.py's order`, () => {
      expect(drawOrder(RIGS[cat], pose(cat, name))).toEqual(order);
    });
  }

  it('keeps every joint at its rest place in the stand pose', () => {
    for (const cat of ['naval', 'misia'] as const) {
      const rig = RIGS[cat];
      const world = worldMatrices(rig, pose(cat, 'stand'));
      for (const part of rig.parts) {
        const matrix = world[part.id];
        if (!matrix) {
          throw new Error(`no matrix for ${part.id}`);
        }
        // At rest a joint sits at the sum of the pivots up its parent chain.
        let expected: [number, number] = [0, 0];
        for (let id: string | null = part.id; id !== null;) {
          const current = rig.parts.find((candidate) => candidate.id === id);
          if (!current) {
            throw new Error(`broken parent chain at ${id}`);
          }
          expected = [expected[0] + current.pivot[0], expected[1] + current.pivot[1]];
          id = current.parent;
        }
        const joint = transformPoint(matrix, [0, 0]);
        expect(joint[0]).toBeCloseTo(expected[0], 9);
        expect(joint[1]).toBeCloseTo(expected[1], 9);
        // No rotation or scale at rest.
        expect(matrix[0]).toBeCloseTo(1, 12);
        expect(matrix[1]).toBeCloseTo(0, 12);
      }
    }
  });

  it('shows exactly one eye variant', () => {
    const order = drawOrder(RIGS.naval, pose('naval', 'happy'));
    expect(order.filter((id) => id.startsWith('eyes-'))).toEqual(['eyes-happy']);
  });
});

describe('pose blending', () => {
  it('interpolates transforms and switches discrete state at the midpoint', () => {
    const stand = pose('naval', 'stand');
    const happy = pose('naval', 'happy');

    const quarter = blendPoses(stand, happy, 0.25);
    expect(quarter.parts.head?.angle).toBeCloseTo(-1.5);
    expect(quarter.parts.tail?.angle).toBeCloseTo(6);
    expect(quarter.eyes).toBe('eyes-open');

    const late = blendPoses(stand, happy, 0.75);
    expect(late.eyes).toBe('eyes-happy');
    expect(blendPoses(stand, happy, 1)).toEqual(happy);
  });

  it('switches stacking order with the pose', () => {
    const stand = pose('misia', 'stand');
    const scared = pose('misia', 'scared');
    expect(childOrder(RIGS.misia, blendPoses(stand, scared, 0.4), 'body').at(-1)).toBe('head');
    expect(childOrder(RIGS.misia, blendPoses(stand, scared, 0.6), 'body').at(-1)).toBe('tail');
  });

  it('adds part motion on top of another pose', () => {
    const sit = pose('naval', 'sit');
    const stand = pose('naval', 'stand');
    const happy = pose('naval', 'happy');
    const flick = addPoseDelta(sit, stand, happy, 0.5, ['tail']);
    // happy turns the tail by 24 degrees; half of it is added to sit's -55.
    expect(flick.parts.tail?.angle).toBeCloseTo(-55 + 12);
    expect(flick.parts.tail?.scaleX).toBeCloseTo(0.72);
    expect(flick.parts.head).toEqual(sit.parts.head);
    expect(flick.eyes).toBe(sit.eyes);
  });
});

/** The width of a pose's head, whichever way it is drawn. */
const headWidth = (state: PoseState): number => Math.abs(state.parts.head?.scaleX ?? 0);

describe('blending a part drawn mirrored in one pose and not in the other', () => {
  it('never passes a scale through zero: it flips at once at the midpoint', () => {
    expect(blendScale(-0.87, 1, 0)).toBe(-0.87);
    expect(blendScale(-0.87, 1, 0.49)).toBeCloseTo(-(0.87 + (1 - 0.87) * 0.49));
    expect(blendScale(-0.87, 1, 0.5)).toBeCloseTo(0.935);
    expect(blendScale(-0.87, 1, 1)).toBe(1);
    for (let t = 0; t <= 1; t += 0.01) {
      expect(Math.abs(blendScale(-0.87, 1, t))).toBeGreaterThanOrEqual(0.87 - 1e-9);
    }
    // Same signs blend as before.
    expect(blendScale(0.5, 1, 0.5)).toBe(0.75);
  });

  for (const cat of ['naval', 'misia'] as const) {
    it(`keeps ${cat}'s head its full width while waking from sleep to sit`, () => {
      const sleep = pose(cat, 'sleep');
      const sit = pose(cat, 'sit');
      const least = Math.min(headWidth(sleep), headWidth(sit));
      for (let t = 0; t <= 1; t += 0.02) {
        expect(headWidth(blendPoses(sleep, sit, t))).toBeGreaterThanOrEqual(least - 1e-9);
      }
      // A small motion added on top keeps it whole too.
      const stand = pose(cat, 'stand');
      for (let t = 0; t <= 1; t += 0.05) {
        expect(headWidth(addPoseDelta(stand, sleep, stand, t, ['head']))).toBeGreaterThan(0.5);
      }
    });
  }

  it('finds no other pose pair of the game that crosses zero on a part except through the guard', () => {
    // Every pair of poses: a blend never shrinks a part below the smaller of
    // its two sizes.
    for (const cat of ['naval', 'misia'] as const) {
      const poses = Object.values(POSES[cat]).map((each) => resolvePose(RIGS[cat], each));
      for (const a of poses) {
        for (const b of poses) {
          const mid = blendPoses(a, b, 0.5);
          for (const [id, part] of Object.entries(mid.parts)) {
            const from = a.parts[id];
            const to = b.parts[id];
            if (!from || !to) {
              continue;
            }
            const least = Math.min(Math.abs(from.scaleX), Math.abs(to.scaleX));
            expect(Math.abs(part.scaleX)).toBeGreaterThanOrEqual(least - 1e-9);
          }
        }
      }
    }
  });
});

describe('which way a head looks as drawn (headLooks)', () => {
  for (const cat of ['naval', 'misia'] as const) {
    it(`finds ${cat}'s head looking its way standing, and the other way asleep (curled back)`, () => {
      const stand = pose(cat, 'stand');
      const sleep = pose(cat, 'sleep');
      expect(headLooks(RIGS[cat], stand, 1)).toBe(1);
      expect(headLooks(RIGS[cat], stand, -1)).toBe(-1);
      expect(headLooks(RIGS[cat], sleep, 1)).toBe(-1);
      expect(headLooks(RIGS[cat], sleep, -1)).toBe(1);
    });
  }
});
