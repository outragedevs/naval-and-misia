import { describe, expect, it } from 'vitest';
import { ROOM_LAYOUT, RIGS } from './art';
import { clearWalk, tooClose, walkArea } from './play';
import { insideRect, YARN_BALL, yarnFloor } from './props';
import { yarnCatch } from './yarn';

describe('the yarn catch', () => {
  it('approaches the nearest side and sends the ball away from the paw', () => {
    const ball = { x: 760, y: 792 };
    const from = { x: 550, y: 790 };
    const plan = yarnCatch('naval', from, undefined, ball);
    expect(plan).toBeDefined();
    expect(plan?.facing).toBe(1);
    expect(plan?.end.x).toBeGreaterThan(ball.x);
    expect(plan?.route.at(-1)?.x).toBeLessThan(ball.x);
  });

  it('finds the other side when a companion occupies the near stance', () => {
    const ball = { x: 720, y: 786 };
    const from = { x: 1100, y: 868 };
    const companion = { x: 870, y: 782 };
    const plan = yarnCatch('naval', from, companion, ball);
    expect(plan).toBeDefined();
    expect(plan?.facing).toBe(1);
    const end = plan?.route.at(-1);
    expect(end && !tooClose(end, companion)).toBe(true);
    expect(
      plan?.route.every((point, index, route) =>
        clearWalk(route[index - 1] ?? from, point, [companion]),
      ),
    ).toBe(true);
  });

  it('can bat down the boundary and stays on the floor', () => {
    const floor = yarnFloor(ROOM_LAYOUT);
    const ball = { x: floor.x, y: floor.y + floor.height - YARN_BALL.radius };
    const plan = yarnCatch('misia', { x: 700, y: 839 }, undefined, ball);
    expect(plan).toBeDefined();
    if (!plan) {
      return;
    }
    expect(plan.facing).toBe(-1);
    expect(plan.end).not.toEqual(ball);
    expect(insideRect(floor, { x: plan.end.x, y: plan.end.y + YARN_BALL.radius })).toBe(true);
    expect(
      plan.route.every((point) => insideRect(walkArea(ROOM_LAYOUT, 'misia', RIGS.misia), point)),
    ).toBe(true);
  });

  it('leaves the ball alone when its only reachable side is occupied', () => {
    const ball = { x: yarnFloor(ROOM_LAYOUT).x, y: 812 };
    const cat = { x: 725, y: 745 };
    const companion = { x: 550, y: 820 };
    expect(yarnCatch('naval', cat, companion, ball)).toBeUndefined();
  });
});
