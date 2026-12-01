import { describe, expect, it } from 'vitest';
import { POSES, RIGS } from './art';
import { rigAnchor } from './play';
import { blendPoses, resolvePose, type PoseState } from './rig';
import { partMasks } from './part-alpha.testing';
import {
  contactDistance,
  drawnReach,
  drawnShapeContains,
  drawnUpright,
  headEllipse,
} from './shape';

const NAVAL_MASKS = await partMasks('naval');

/** A circle of radius r around (cx, cy), as an ellipse. */
function circle(cx: number, cy: number, r: number) {
  return { center: [cx, cy] as const, axes: [r, 0, 0, r] as const };
}

function stand(name: 'naval' | 'misia'): PoseState {
  const source = POSES[name].stand;
  if (!source) {
    throw new Error('missing stand pose');
  }
  return resolvePose(RIGS[name], source);
}

describe('contactDistance', () => {
  it('matches the analytic distance for two circles', () => {
    // Left head centre 50 in front of its anchor, radius 40; the right cat is
    // the mirror image. Touching: (D - 100)^2 + dy^2 = 80^2.
    const head = circle(50, -120, 40);
    for (const dy of [0, 20, -35, 60]) {
      expect(contactDistance(head, head, dy)).toBeCloseTo(100 + Math.sqrt(80 * 80 - dy * dy), 1);
    }
  });

  it('handles heads of different sizes', () => {
    // Radii 40 and 25, centres 50 and 30 in front of the anchors.
    expect(contactDistance(circle(50, -120, 40), circle(30, -120, 25), 0)).toBeCloseTo(145, 1);
  });

  it('reports heads that cannot meet', () => {
    expect(contactDistance(circle(50, -120, 40), circle(50, -120, 40), 90)).toBeUndefined();
  });

  it('puts the head ellipse where the face is', () => {
    // At rest Naval's face is up front: centre ahead of the anchor, above it.
    const head = headEllipse(RIGS.naval, stand('naval'), rigAnchor('naval', RIGS.naval));
    expect(head.center[0]).toBeGreaterThan(0);
    expect(head.center[1]).toBeLessThan(-100);
  });
});

function placement(x: number, y: number, facing: 1 | -1) {
  return { position: { x, y }, anchor: rigAnchor('naval', RIGS.naval), facing };
}

describe('drawnShapeContains', () => {
  it('covers the torso and misses the empty corner of the canvas', () => {
    const naval = stand('naval');
    expect(
      drawnShapeContains(RIGS.naval, naval, placement(740, 761, 1), [710, 700], NAVAL_MASKS),
    ).toBe(true);
    // Top-left corner of the rig canvas: empty paper.
    expect(
      drawnShapeContains(RIGS.naval, naval, placement(740, 761, 1), [590, 510], NAVAL_MASKS),
    ).toBe(false);
  });

  it('follows the mirror when the cat faces left', () => {
    const naval = stand('naval');
    // The face is ahead of the anchor: right when facing right, left when mirrored.
    expect(
      drawnShapeContains(RIGS.naval, naval, placement(740, 761, 1), [790, 640], NAVAL_MASKS),
    ).toBe(true);
    expect(
      drawnShapeContains(RIGS.naval, naval, placement(740, 761, -1), [690, 640], NAVAL_MASKS),
    ).toBe(true);
    // Above the back there is empty paper; mirrored, the head is there.
    expect(
      drawnShapeContains(RIGS.naval, naval, placement(740, 761, 1), [690, 560], NAVAL_MASKS),
    ).toBe(false);
    expect(
      drawnShapeContains(RIGS.naval, naval, placement(740, 761, -1), [690, 560], NAVAL_MASKS),
    ).toBe(true);
  });
});

function resolved(name: 'naval' | 'misia', pose: string): PoseState {
  const source = POSES[name][pose];
  if (!source) {
    throw new Error(`missing ${pose} pose`);
  }
  return resolvePose(RIGS[name], source);
}

describe('drawn upright: when a waking cat stops counting as lying', () => {
  for (const name of ['naval', 'misia'] as const) {
    const rig = RIGS[name];
    const upright = (pose: PoseState) => drawnUpright(rig, pose, stand(name));

    it(`${name}: reaches its standing height standing, far less asleep`, () => {
      expect(drawnReach(rig, stand(name))).toBeCloseTo(rig.standingHeight, -1);
      expect(drawnReach(rig, resolved(name, 'sleep'))).toBeLessThan(rig.standingHeight / 2);
      expect(upright(resolved(name, 'sleep'))).toBe(false);
      for (const pose of ['sit', 'stand', 'happy']) {
        expect(upright(resolved(name, pose))).toBe(true);
      }
    });

    it(`${name}: a rise cut short stays low until the pose drawn reaches standing height`, () => {
      const sleep = resolved(name, 'sleep');
      // Getting up into `sit`, cut short at any point of the way.
      for (const cut of [0.1, 0.3, 0.5, 0.7]) {
        const halfway = blendPoses(sleep, resolved(name, 'sit'), cut);
        expect(upright(halfway)).toBe(false);
        // A tap takes over: it eases from there into `happy`; low at first,
        // upright only once the drawing is (nearly) there.
        const happy = resolved(name, 'happy');
        expect(upright(blendPoses(halfway, happy, 0))).toBe(false);
        expect(upright(blendPoses(halfway, happy, 0.3))).toBe(false);
        expect(upright(blendPoses(halfway, happy, 1))).toBe(true);
      }
    });
  }
});
