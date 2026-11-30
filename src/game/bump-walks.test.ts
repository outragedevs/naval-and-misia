import { describe, expect, it } from 'vitest';
import { RIGS, ROOM_LAYOUT, type CatName } from './art';
import { BumpWalks, type BumpLedger } from './bump-walks';
import { planTap, walkArea, walkRoute, type CatMotion, type TapResult } from './play';
import { windowsill } from './props';
import { InteractionCounter, tappedThing } from './story';

const AREAS = {
  naval: walkArea(ROOM_LAYOUT, 'naval', RIGS.naval),
  misia: walkArea(ROOM_LAYOUT, 'misia', RIGS.misia),
};

/** A cat standing at (x, y). */
const standing = (x: number, y: number): CatMotion => ({
  position: { x, y },
  destination: { x, y },
  walking: false,
});

/** A ledger that writes down what it is told. */
function recording(): { ledger: BumpLedger; log: string[] } {
  const log: string[] = [];
  return {
    log,
    ledger: {
      notice: (thing, _now, busy, since) => log.push(`notice ${thing} ${busy} ${since}`),
      withdraw: (thing, at) => log.push(`withdraw ${thing} ${at}`),
    },
  };
}

describe('head-bump predictions owned by their walk', () => {
  it('finds no way for the reported tap, so no walk and no prediction (review case)', () => {
    // Naval at (696, 845), Misia at (907, 800), a floor tap at (1129, 736):
    // the tap is predicted to end in a head bump, but no route leads there.
    // The scene records a prediction only when a walk starts (after a route
    // is found), so this tap records nothing.
    const cats: Record<CatName, CatMotion> = {
      naval: standing(696, 845),
      misia: standing(907, 800),
    };
    const tap: TapResult = { kind: 'floor', point: { x: 1129, y: 736 } };
    const { action } = planTap(tap, 'naval', cats, AREAS, windowsill(ROOM_LAYOUT));
    expect(tappedThing(tap, 'naval', cats, action, AREAS)).toBe('headbump');
    if (action.kind !== 'walk') {
      throw new Error(`expected a walk, got ${action.kind}`);
    }
    expect(
      walkRoute(cats.naval.position, action.target, [cats.misia.position], AREAS.naval),
    ).toEqual({ points: [], reached: false });
  });

  it('records a prediction when its walk starts and takes it back when it ends without', () => {
    const { ledger, log } = recording();
    const walks = new BumpWalks(ledger);
    walks.started('naval', 1_000, true);
    expect(log).toEqual(['notice headbump true 1000']);
    // A newer walk replaces it (the older one was cut short).
    walks.started('naval', 2_000, true);
    // The end of the old walk arrives late: it is no longer the owner.
    walks.ended('naval', false, 1_000);
    expect(log).toEqual([
      'notice headbump true 1000',
      'withdraw headbump 1000',
      'notice headbump true 2000',
    ]);
    // The newer one ends in its head bump: kept.
    walks.ended('naval', true, 2_000);
    expect(walks.holds('naval')).toBe(false);
    // A walk that predicted nothing records nothing; one that did and ends
    // elsewhere takes it back.
    walks.started('misia', 3_000, false);
    walks.started('misia', 4_000, true);
    walks.ended('misia', false, 4_000);
    expect(log.slice(3)).toEqual(['notice headbump true 4000', 'withdraw headbump 4000']);
    expect(walks.holds('misia')).toBe(false);
  });

  it('keeps a redirected walk from bridging two real head bumps', () => {
    const counter = new InteractionCounter();
    const walks = new BumpWalks(counter);
    counter.notice('headbump', 1_500, false, 0);
    walks.started('naval', 1_800, true); // a walk towards Misia...
    walks.started('naval', 2_500, false); // ...sent elsewhere
    walks.started('misia', 3_700, true);
    walks.ended('misia', true, 3_700); // a real head bump
    counter.notice('headbump', 5_200, false, 3_700);
    expect(counter.total()).toBe(2);
  });
});
