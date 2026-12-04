import { describe, expect, it } from 'vitest';
import { GlassesBeat, GlassesTiming, SEARCH } from './glasses';
import { RIGS, ROOM_LAYOUT, type CatName } from './art';
import {
  planTap,
  startPosition,
  walkArea,
  type BoxPlay,
  type CatMotion,
  type TapAction,
  type TapResult,
} from './play';
import { windowsill, type PropId } from './props';
import { latestEnd } from './session';
import {
  FREE_PLAY_STRETCH,
  FreePlayBeat,
  HELENKA_AT_LATEST_MS,
  HelenkaEntersBeat,
  HelenkaTiming,
  INTERACTIONS_BEFORE_HELENKA,
  InteractionCounter,
  SAME_THING_MS,
  YARN_INVITE_GAP_MS,
  YARN_INVITE_IDLE_MS,
  Story,
  tappedThing,
  type Beat,
  type Interaction,
  type StoryEffect,
} from './story';

const THINGS: readonly Interaction[] = ['yarn', 'cup', 'sill'];

interface Notice {
  readonly thing: Interaction;
  readonly at: number;
  readonly busy: boolean;
}

// Reference: split each thing's notices into runs at gaps of at least
// SAME_THING_MS and count the runs that hold a real one.
function reference(notices: readonly Notice[]): number {
  let total = 0;
  for (const thing of THINGS) {
    let last: number | undefined;
    let real = false;
    for (const { at, busy } of notices.filter((notice) => notice.thing === thing)) {
      if (last !== undefined && at - last >= SAME_THING_MS) {
        total += real ? 1 : 0;
        real = false;
      }
      last = at;
      real ||= !busy;
    }
    total += real ? 1 : 0;
  }
  return total;
}

const FROM = { x: 1900, y: 725.5 };
const TO = { x: 1321, y: 725.5 };

function story(options: { readonly repeat?: boolean } = {}): Story {
  return new Story([
    new FreePlayBeat(),
    new HelenkaEntersBeat(() => FROM, TO, 1),
    new GlassesBeat(options),
  ]);
}

/** Runs a story frame by frame (16 ms) from `from` to `to`, collecting the effects. */
function run(s: Story, from: number, to: number): StoryEffect[] {
  const effects: StoryEffect[] = [];
  for (let now = from; now <= to; now += 16) {
    const frame = s.update(now);
    effects.push(...frame);
    if (frame.some((effect) => effect.kind === 'yarn-look')) {
      effects.push(...s.report({ kind: 'yarn-look-shown' }, now));
    }
  }
  return effects;
}

describe('counting interactions', () => {
  it('counts each different thing, and a burst on one thing once', () => {
    const counter = new InteractionCounter();
    counter.notice('yarn', 0);
    counter.notice('yarn', 300);
    counter.notice('yarn', 600);
    expect(counter.total()).toBe(1);
    counter.notice('cup', 700);
    counter.notice('box', 800);
    expect(counter.total()).toBe(3);
  });

  it('counts the same thing again after a moment without it', () => {
    const counter = new InteractionCounter();
    counter.notice('sill', 0);
    counter.notice('sill', SAME_THING_MS);
    expect(counter.total()).toBe(2);
    // Each tap of a burst moves the window on: steady tapping stays one.
    for (let now = SAME_THING_MS + 500; now < 20_000; now += 500) {
      counter.notice('sill', now);
    }
    expect(counter.total()).toBe(2);
  });
});

describe('the story', () => {
  it('invites the child to tap untouched yarn once after a lull', () => {
    const free = new FreePlayBeat();
    free.enter(0);
    free.report({ kind: 'free-play-touch' }, YARN_INVITE_IDLE_MS - 100);
    expect(free.update(YARN_INVITE_IDLE_MS)).toEqual([]);
    const due = YARN_INVITE_IDLE_MS * 2 - 100;
    expect(free.update(due)).toEqual([{ kind: 'yarn-rock' }]);
    const look = due + YARN_INVITE_GAP_MS;
    expect(free.update(look - 1)).toEqual([]);
    expect(free.update(look)).toEqual([{ kind: 'yarn-look' }]);
    // The first attempt found the other cat busy. Only a look really shown advances the clue.
    expect(free.update(look + 500)).toEqual([{ kind: 'yarn-look' }]);
    free.report({ kind: 'yarn-look-shown' }, look + 500);
    const voice = look + 500 + YARN_INVITE_GAP_MS;
    expect(free.update(voice - 1)).toEqual([]);
    expect(free.update(voice)).toEqual([{ kind: 'yarn-invite' }]);
    expect(free.report({ kind: 'free-play-touch' }, voice + 500)).toEqual([
      { kind: 'yarn-invite-end' },
    ]);
    expect(free.update(voice + YARN_INVITE_IDLE_MS)).toEqual([]);
  });

  it.each([false, true])(
    'cancels the remaining yarn clues at a touch (look shown: %s)',
    (looked) => {
      const free = new FreePlayBeat();
      free.enter(0);
      expect(free.update(YARN_INVITE_IDLE_MS)).toEqual([{ kind: 'yarn-rock' }]);
      const look = YARN_INVITE_IDLE_MS + YARN_INVITE_GAP_MS;
      if (looked) {
        free.update(look);
        free.report({ kind: 'yarn-look-shown' }, look);
      }
      expect(free.report({ kind: 'free-play-touch' }, looked ? look + 500 : look - 500)).toEqual(
        [],
      );
      expect(free.update(look + YARN_INVITE_IDLE_MS)).toEqual([]);
    },
  );

  it('skips the invitation if the yarn has already been tapped', () => {
    const free = new FreePlayBeat();
    free.enter(0);
    free.notice('yarn', 100, true);
    expect(free.update(YARN_INVITE_IDLE_MS * 2)).toEqual([]);
  });

  it('starts with free play, which lets Mrs Helenka in after three interactions', () => {
    const s = story();
    expect(s.start(0)).toEqual([]);
    expect(s.current().id).toBe('free-play');
    s.notice('yarn', 1_000);
    s.notice('yarn', 1_500); // the same burst
    s.notice('cup', 2_000);
    expect(run(s, 2_000, 2_100)).toEqual([]);
    expect(s.current().id).toBe('free-play');
    s.notice('headbump', 3_000);
    expect(INTERACTIONS_BEFORE_HELENKA).toBe(3);
    // The child plays on: she comes once it has been quiet for a moment.
    const quiet = 3_000 + FREE_PLAY_STRETCH.quiet;
    expect(run(s, 3_000, quiet - 16)).toEqual([]);
    expect(run(s, quiet, quiet + 16)).toEqual([{ kind: 'sound', sound: 'door' }]);
    expect(s.current().id).toBe('helenka-enters');
  });

  it('holds free play while the child plays, as long as the session budget leaves room', () => {
    // Playing all the time: she comes when the rest of the story would no longer fit.
    const latest = latestEnd(FREE_PLAY_STRETCH.rest);
    const playing = story();
    playing.start(0);
    let door = Infinity;
    for (let now = 0; now <= latest + 1_000 && door === Infinity; now += 16) {
      if (now % 4_000 === 0) {
        playing.notice(now % 8_000 === 0 ? 'yarn' : 'cup', now);
      }
      if (playing.update(now).some((effect) => effect.kind === 'sound')) {
        door = now;
      }
    }
    expect(door).toBeGreaterThanOrEqual(latest);
    expect(door).toBeLessThan(latest + 32);
    // Past its latest end it has no room to grow: it ends as soon as it is met.
    const late = new FreePlayBeat();
    late.enter(latest);
    for (const [i, thing] of (['yarn', 'cup', 'box'] as const).entries()) {
      late.notice(thing, latest + 1_000 * (i + 1));
    }
    expect(late.done(latest + 3_000)).toBe(true);
  });

  it('lets her in after a minute of game time at the latest, without any tap', () => {
    const s = story();
    s.start(500);
    expect(run(s, 500, 500 + HELENKA_AT_LATEST_MS - 16)).toEqual([
      { kind: 'yarn-rock' },
      { kind: 'yarn-look' },
      { kind: 'yarn-invite' },
    ]);
    expect(run(s, 500 + HELENKA_AT_LATEST_MS, 500 + HELENKA_AT_LATEST_MS)).toEqual([
      { kind: 'yarn-invite-end' },
      { kind: 'sound', sound: 'door' },
    ]);
  });

  it('runs the entrance: door, then she steps in from off screen and walks to her spot', () => {
    const s = story();
    s.start(0);
    expect(run(s, 0, HELENKA_AT_LATEST_MS)).toEqual([
      { kind: 'yarn-rock' },
      { kind: 'yarn-look' },
      { kind: 'yarn-invite' },
      { kind: 'yarn-invite-end' },
      { kind: 'sound', sound: 'door' },
    ]);
    const t = HELENKA_AT_LATEST_MS;
    expect(run(s, t + 16, t + HelenkaTiming.afterDoor - 16)).toEqual([]);
    expect(run(s, t + HelenkaTiming.afterDoor, t + HelenkaTiming.afterDoor + 15)).toEqual([
      { kind: 'helenka-appear', at: FROM, facing: -1 },
      { kind: 'helenka-walk', to: TO },
    ]);
    // Nothing more until the scene reports her arrival, however long it takes.
    expect(run(s, t + 1_000, t + 30_000)).toEqual([]);
  });

  it('greets, then searches for her glasses in a sparse loop', () => {
    const s = story();
    s.start(0);
    run(s, 0, HELENKA_AT_LATEST_MS + HelenkaTiming.afterDoor + 16);
    const arrived = 70_000;
    expect(s.report({ kind: 'helenka-arrived' }, arrived)).toEqual([
      { kind: 'helenka-face', facing: 1 },
      { kind: 'helenka-pose', pose: 'stand' },
      { kind: 'sound', sound: 'helenka-enter' },
    ]);
    // A second report changes nothing.
    expect(s.report({ kind: 'helenka-arrived' }, arrived + 10)).toEqual([]);
    const effects = run(s, arrived, arrived + 60_000);
    const poses = effects.flatMap((effect) =>
      effect.kind === 'helenka-pose' ? [effect.pose] : [],
    );
    // Scene 2 begins after her greeting: she searches, bending down by the
    // dresser too.
    const round = SEARCH.map((step) => step.pose);
    expect(round).toEqual(['touch-nose', 'pat-spot', 'bend-down', 'stand', 'stand']);
    expect(poses.slice(0, 2 * round.length)).toEqual([...round, ...round]);
    // A puzzled hum with every pat; no greeting again. (The narrator's hint
    // is the glasses beat's, see glasses.test.ts.)
    const sounds = effects.flatMap((effect) => (effect.kind === 'sound' ? [effect.sound] : []));
    expect(sounds).not.toContain('helenka-enter');
    expect(sounds.filter((sound) => sound === 'helenka-puzzled').length).toBe(
      poses.filter((pose) => pose === 'pat-spot').length,
    );
    // Sparse: one round takes long, most of it standing still.
    const length = SEARCH.reduce((sum, step) => sum + step.hold, 0);
    const still = SEARCH.reduce((sum, step) => sum + (step.pose === 'stand' ? step.hold : 0), 0);
    expect(length).toBeGreaterThanOrEqual(10_000);
    expect(still / length).toBeGreaterThan(0.5);
    expect(GlassesTiming.pause).toBeGreaterThan(GlassesTiming.straighten);
  });

  it('lets taps on a busy thing keep a burst going without counting them', () => {
    // The box at 0, 0.5, 2.2, 2.7 and 4.4 s; the taps at 0.5 and 2.7 s come
    // mid-wobble. No gap between taps reaches two seconds: one game.
    const counter = new InteractionCounter();
    counter.notice('box', 0);
    counter.notice('box', 500, true);
    counter.notice('box', 2_200);
    counter.notice('box', 2_700, true);
    counter.notice('box', 4_400);
    expect(counter.total()).toBe(1);
    // A busy tap alone never counts, even after a long pause.
    counter.notice('cup', 10_000, true);
    expect(counter.total()).toBe(1);
  });

  it('counts a jump onto the sill after a tap during it (review case)', () => {
    // A sill tap starts the walk and jump; a second one lands while the cat
    // is in the air; the finished jump is the real interaction of that run.
    const counter = new InteractionCounter();
    counter.notice('sill', 0, true);
    counter.notice('sill', 900);
    expect(counter.total()).toBe(1);
    // Yarn, cup and such a jump: three, so she comes.
    counter.notice('yarn', 3_000);
    counter.notice('cup', 3_500);
    expect(counter.total()).toBe(INTERACTIONS_BEFORE_HELENKA);
  });

  it('counts each run with a real interaction once, as the definition says', () => {
    // A small seeded generator, so a failure repeats.
    let seed = 20_261_130;
    const random = (): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    for (let round = 0; round < 500; round++) {
      const notices: Notice[] = [];
      let at = 0;
      const length = Math.floor(random() * 30);
      for (let i = 0; i < length; i++) {
        // Steps around the window: often well inside it, sometimes at or past it.
        const step = random() < 0.15 ? SAME_THING_MS : Math.floor(random() * 3_000);
        at += step;
        notices.push({
          thing: THINGS[Math.floor(random() * THINGS.length)] ?? 'yarn',
          at,
          busy: random() < 0.5,
        });
      }
      const counter = new InteractionCounter();
      for (const { thing, at: time, busy } of notices) {
        counter.notice(thing, time, busy);
      }
      // The notices go along, so a failure shows the sequence.
      expect([counter.total(), notices]).toEqual([reference(notices), notices]);
    }
  });

  it('searches once and then stands still under reduced motion', () => {
    const s = story({ repeat: false });
    s.start(0);
    run(s, 0, HELENKA_AT_LATEST_MS + HelenkaTiming.afterDoor + 16);
    s.report({ kind: 'helenka-arrived' }, 70_000);
    // Up to just before the first wait could start its step by itself.
    const wait = GlassesTiming.hintRounds * (2 * GlassesTiming.nextHint + GlassesTiming.hintsAgain);
    const effects = run(s, 70_000, 70_000 + GlassesTiming.firstHint + wait - 1_000);
    const poses = effects.flatMap((effect) =>
      effect.kind === 'helenka-pose' ? [effect.pose] : [],
    );
    // She still reaches the search, once; then nothing moves any more.
    expect(poses).toEqual(SEARCH.map((step) => step.pose));
    expect(
      effects.filter((effect) => effect.kind === 'sound' && effect.sound === 'helenka-puzzled'),
    ).toHaveLength(1);
  });

  it('answers a tap on her once she is in the room; free play keeps every other tap', () => {
    const s = story();
    s.start(0);
    const onHer = { kind: 'helenka' } as const;
    const onCat = { kind: 'cat', cat: 'naval' } as const;
    // Before she enters there is nobody to tap.
    expect(s.handlesTap(onHer)).toBe(false);
    run(s, 0, HELENKA_AT_LATEST_MS);
    expect(s.handlesTap(onHer)).toBe(false); // still behind the door
    run(s, HELENKA_AT_LATEST_MS, HELENKA_AT_LATEST_MS + HelenkaTiming.afterDoor + 16);
    expect(s.handlesTap(onHer)).toBe(true);
    expect(s.handlesTap(onCat)).toBe(false);
    expect(s.handlesTap({ kind: 'floor', point: { x: 900, y: 800 } })).toBe(false);
    expect(s.tap(onHer, 70_000)).toEqual([
      { kind: 'sound', sound: 'helenka-tender' },
      { kind: 'helenka-nod' },
    ]);
  });

  it('makes adding a beat a matter of appending it', () => {
    const log: string[] = [];
    const beat = (id: string, doneAt: number): Beat => ({
      id,
      enter: (now) => {
        log.push(`${id}@${now}`);
        return [];
      },
      update: () => [],
      notice: () => {},
      withdraw: () => {},
      report: () => [],
      handlesTap: () => false,
      tap: () => [],
      done: (now) => now >= doneAt,
    });
    const s = new Story([beat('a', 100), beat('b', 100), beat('c', 300)]);
    s.start(0);
    s.update(50);
    expect(s.current().id).toBe('a');
    // Two beats done at once: the story moves on through both in one frame.
    s.update(100);
    expect(s.current().id).toBe('c');
    // The last beat stays.
    s.update(1_000);
    expect(s.current().id).toBe('c');
    expect(log).toEqual(['a@0', 'b@100', 'c@100']);
  });
});

// ---------------------------------------------------------------------------
// Feeding the counter: what a tap went to

const SILL = windowsill(ROOM_LAYOUT);
const AREAS = {
  naval: walkArea(ROOM_LAYOUT, 'naval', RIGS.naval),
  misia: walkArea(ROOM_LAYOUT, 'misia', RIGS.misia),
};
const resting = (cat: CatName): CatMotion => {
  const position = startPosition(cat, RIGS[cat]);
  return { position, destination: position, walking: false };
};
const REST: Record<CatName, CatMotion> = { naval: resting('naval'), misia: resting('misia') };
/** Naval sits on the sill; on the jump up he is in the air as well. */
const NAVAL_ON_SILL: Record<CatName, CatMotion> = {
  ...REST,
  naval: { position: SILL.seat, destination: SILL.seat, walking: false, onSill: true },
};
const NAVAL_IN_AIR: Record<CatName, CatMotion> = {
  ...REST,
  naval: { ...NAVAL_ON_SILL.naval, airborne: true },
};
const BOX_SEAT = { x: 497, y: 647 };
const NAVAL_IN_BOX: Record<CatName, CatMotion> = {
  ...REST,
  naval: { position: BOX_SEAT, destination: BOX_SEAT, walking: false, onBox: true },
};

const at = { x: 1000, y: 500 };
/** A floor tap left of Misia, within head-bump reach of her (canHeadbump). */
const BESIDE_MISIA: TapResult = {
  kind: 'floor',
  point: { x: REST.misia.position.x - 200, y: REST.misia.position.y },
};
/** A floor tap on the wall above BESIDE_MISIA, outside the walk area. */
const ABOVE_MISIA: TapResult = {
  kind: 'floor',
  point: { x: REST.misia.position.x - 200, y: AREAS.naval.y - 300 },
};
/** The thing a tap feeds the counter with, the action planned as the scene does. */
const thingOf = (tap: TapResult, cats: Record<CatName, CatMotion>, box?: BoxPlay) =>
  tappedThing(tap, 'naval', cats, planTap(tap, 'naval', cats, AREAS, SILL, box).action, AREAS);
const prop = (id: PropId): TapResult => ({ kind: 'prop', prop: id, point: at });

/**
 * Every tap target in every situation that gives it a different action: the
 * thing it feeds the counter with never depends on the action.
 */
const TABLE: readonly {
  readonly tap: TapResult;
  readonly cats: Record<CatName, CatMotion>;
  readonly box?: BoxPlay;
  readonly action: TapAction['kind'];
  readonly thing: Interaction | undefined;
}[] = [
  { tap: prop('yarn'), cats: REST, action: 'prop', thing: 'yarn' },
  { tap: prop('cup'), cats: REST, action: 'prop', thing: 'cup' },
  { tap: prop('box'), cats: REST, action: 'prop', thing: 'box' },
  {
    tap: prop('box'),
    cats: REST,
    box: { request: 'enter', launch: { x: 506, y: 736 }, landing: undefined },
    action: 'box-enter',
    thing: 'box',
  },
  { tap: prop('windowsill'), cats: REST, action: 'climb', thing: 'sill' },
  { tap: prop('windowsill'), cats: NAVAL_ON_SILL, action: 'react', thing: 'sill' },
  { tap: prop('windowsill'), cats: NAVAL_IN_AIR, action: 'wait', thing: 'sill' },
  { tap: prop('shelf'), cats: REST, action: 'none', thing: 'shelf' },
  { tap: prop('shelf'), cats: NAVAL_ON_SILL, action: 'perch-jump', thing: 'shelf' },
  { tap: { kind: 'cat', cat: 'naval' }, cats: NAVAL_ON_SILL, action: 'react', thing: 'sill' },
  { tap: { kind: 'cat', cat: 'naval' }, cats: NAVAL_IN_AIR, action: 'react', thing: 'sill' },
  {
    tap: { kind: 'cat', cat: 'naval' },
    cats: NAVAL_IN_BOX,
    box: { request: 'leave', launch: { x: 525, y: 736 }, landing: { x: 525, y: 736 } },
    action: 'descend',
    thing: 'box',
  },
  { tap: { kind: 'cat', cat: 'misia' }, cats: REST, action: 'react', thing: 'headbump' },
  { tap: { kind: 'cat', cat: 'naval' }, cats: REST, action: 'react', thing: undefined },
  {
    tap: { kind: 'floor', point: { x: 600, y: 860 } },
    cats: REST,
    action: 'walk',
    thing: undefined,
  },
  {
    tap: { kind: 'floor', point: { x: 600, y: 860 } },
    cats: NAVAL_ON_SILL,
    action: 'descend',
    thing: undefined,
  },
  {
    tap: { kind: 'floor', point: { x: 600, y: 860 } },
    cats: NAVAL_IN_AIR,
    action: 'wait',
    thing: undefined,
  },
  // Floor taps that walk Naval up to Misia: the walk ends in a head bump.
  { tap: BESIDE_MISIA, cats: REST, action: 'walk', thing: 'headbump' },
  { tap: BESIDE_MISIA, cats: NAVAL_ON_SILL, action: 'descend', thing: 'headbump' },
  { tap: BESIDE_MISIA, cats: NAVAL_IN_AIR, action: 'wait', thing: 'headbump' },
  // On the wall above Misia: the walk clamps the tap down to the floor
  // beside her, so these walks end in a head bump too (review case).
  { tap: ABOVE_MISIA, cats: REST, action: 'walk', thing: 'headbump' },
  { tap: ABOVE_MISIA, cats: NAVAL_ON_SILL, action: 'descend', thing: 'headbump' },
  { tap: ABOVE_MISIA, cats: NAVAL_IN_AIR, action: 'wait', thing: 'headbump' },
  { tap: { kind: 'helenka' }, cats: REST, action: 'none', thing: undefined },
  { tap: { kind: 'toy' }, cats: REST, action: 'none', thing: undefined },
  { tap: { kind: 'none' }, cats: REST, action: 'none', thing: undefined },
];

// Records over the union types: a new tap target, prop or action kind is a
// type error here until the table covers it.
const TAP_KINDS: Record<TapResult['kind'], true> = {
  cat: true,
  helenka: true,
  toy: true,
  prop: true,
  floor: true,
  none: true,
};
const PROPS: Record<PropId, true> = {
  yarn: true,
  cup: true,
  box: true,
  windowsill: true,
  shelf: true,
};
const ACTION_KINDS: Record<TapAction['kind'], true> = {
  react: true,
  walk: true,
  climb: true,
  'box-enter': true,
  'perch-jump': true,
  descend: true,
  prop: true,
  wait: true,
  none: true,
};

describe('real interactions counted when they are over', () => {
  it('counts a reaction longer than two seconds once, for the run of its tap', () => {
    const counter = new InteractionCounter();
    counter.notice('cup', 0, true); // the tap
    counter.notice('cup', 1_000, true); // a tap while it falls
    counter.notice('cup', 3_200, false, 0); // landed and stopped rolling
    expect(counter.total()).toBe(1);
    // Over long after its tap, with no tap in between: still that run, once.
    counter.notice('box', 10_000, true);
    counter.notice('box', 13_000, false, 10_000);
    expect(counter.total()).toBe(2);
    // A tap 3.5 s after the last one is a play of its own, however late
    // the one before it ended: runs are made of tap times.
    counter.notice('box', 13_500, true);
    counter.notice('box', 14_200, false, 13_500);
    expect(counter.total()).toBe(3);
  });

  it('counts a reaction cut short by a later run for its own run', () => {
    // The yarn rolls from 0; a tap at 2.5 s, a new run, starts a new roll,
    // and the first roll is over then. Two games, two counts.
    const counter = new InteractionCounter();
    counter.notice('yarn', 0, true);
    counter.notice('yarn', 2_500, true);
    counter.notice('yarn', 2_500, false, 0);
    counter.notice('yarn', 4_000, false, 2_500);
    expect(counter.total()).toBe(2);
  });

  it('lets her in only once the third thing is over, not at its tap (review case)', () => {
    const s = story();
    s.start(0);
    s.notice('yarn', 600, false, 100);
    s.notice('box', 1_300, false, 700);
    // The cup is tapped at 1.5 s and falls; nothing yet while it is in the air.
    s.notice('cup', 1_500, true);
    const falling = run(s, 1_500, 2_600);
    expect(falling.filter((effect) => effect.kind === 'sound')).toEqual([]);
    // It has landed and stopped rolling: now the door.
    s.notice('cup', 2_700, false, 1_500);
    const after = run(s, 2_700, 2_800 + FREE_PLAY_STRETCH.quiet);
    expect(after).toContainEqual({ kind: 'sound', sound: 'door' });
  });
});

describe('plays counted by the time of their tap', () => {
  it('never folds a play into an older run it is not part of (review case)', () => {
    // An earlier head bump, counted. Then a floor tap at 5 s walks a cat to
    // a head bump without a notice of its own, a tap on the other cat at 6 s
    // opens a run, and the bump is over at 7 s: it counts, for 5 s.
    const counter = new InteractionCounter();
    counter.notice('headbump', 0, true);
    counter.notice('headbump', 1_000, false, 0);
    counter.notice('headbump', 6_000, true);
    counter.notice('headbump', 7_000, false, 5_000);
    expect(counter.total()).toBe(2);
  });

  it('counts every completed play once whose tap is more than 2 s from the others', () => {
    let seed = 2_026_113_008;
    const random = (): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    for (let round = 0; round < 400; round++) {
      // Taps on several things; some plays are over later (up to 4 s), in
      // any order with other taps; every tap gives its busy notice.
      const taps: { thing: Interaction; at: number; over?: number }[] = [];
      let time = 0;
      for (let i = 0, n = Math.floor(random() * 25); i < n; i++) {
        time += random() < 0.15 ? SAME_THING_MS : Math.floor(random() * 3_000);
        const done = random() < 0.6;
        taps.push({
          thing: THINGS[Math.floor(random() * THINGS.length)] ?? 'yarn',
          at: time,
          ...(done ? { over: time + Math.floor(random() * 4_000) } : {}),
        });
      }
      const events = [
        ...taps.map((tap) => ({ thing: tap.thing, now: tap.at, busy: true, since: tap.at })),
        ...taps.flatMap((tap) =>
          tap.over === undefined
            ? []
            : [{ thing: tap.thing, now: tap.over, busy: false, since: tap.at }],
        ),
      ].toSorted((a, b) => a.now - b.now || Number(!a.busy) - Number(!b.busy));
      const counter = new InteractionCounter();
      for (const { thing, now, busy, since } of events) {
        counter.notice(thing, now, busy, since);
      }
      // Reference: per thing, runs of taps less than 2 s apart; a run counts
      // once if any of its plays was over. So each isolated completed play
      // counts exactly once.
      let expected = 0;
      for (const thing of THINGS) {
        let last: number | undefined;
        let done = false;
        for (const tap of taps.filter((each) => each.thing === thing)) {
          if (last !== undefined && tap.at - last >= SAME_THING_MS) {
            expected += done ? 1 : 0;
            done = false;
          }
          last = tap.at;
          done ||= tap.over !== undefined;
        }
        expected += done ? 1 : 0;
      }
      const isolated = taps.filter(
        (tap) =>
          tap.over !== undefined &&
          taps.every(
            (other) =>
              other === tap ||
              other.thing !== tap.thing ||
              Math.abs(other.at - tap.at) > SAME_THING_MS,
          ),
      ).length;
      expect(expected).toBeGreaterThanOrEqual(isolated);
      expect([counter.total(), taps]).toEqual([expected, taps]);
    }
  });
});

describe('the counter as a function of its data', () => {
  it('counts the same for every order the notices arrive in, as plain clustering does', () => {
    let seed = 2_026_113_009;
    const random = (): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    for (let round = 0; round < 300; round++) {
      // Taps on several things; some plays are over (up to 5 s later), each
      // reported with the time of its tap.
      // Some taps not over were a guess withdrawn later (a walk that ended
      // without its head bump).
      const taps: { thing: Interaction; at: number; done: boolean; withdrawn: boolean }[] = [];
      let time = 0;
      for (let i = 0, n = Math.floor(random() * 20); i < n; i++) {
        time += random() < 0.15 ? SAME_THING_MS : Math.floor(random() * 3_000);
        const done = random() < 0.5;
        taps.push({
          thing: THINGS[Math.floor(random() * THINGS.length)] ?? 'yarn',
          at: time,
          done,
          withdrawn: !done && random() < 0.4,
        });
      }
      type Arrival =
        | { kind: 'notice'; thing: Interaction; now: number; busy: boolean; since: number }
        | { kind: 'withdraw'; thing: Interaction; now: number; at: number };
      const notices: Arrival[] = [
        ...taps.map((tap): Arrival => ({
          kind: 'notice',
          thing: tap.thing,
          now: tap.at,
          busy: true,
          since: tap.at,
        })),
        ...taps.flatMap((tap): Arrival[] =>
          tap.done
            ? [
                {
                  kind: 'notice',
                  thing: tap.thing,
                  now: tap.at + random() * 5_000,
                  busy: false,
                  since: tap.at,
                },
              ]
            : [],
        ),
        ...taps.flatMap((tap): Arrival[] =>
          tap.withdrawn
            ? [{ kind: 'withdraw', thing: tap.thing, now: tap.at + random() * 5_000, at: tap.at }]
            : [],
        ),
      ];
      // Reference: per thing, sort the tap times (without the withdrawn
      // ones), split where neighbours are 2 s or more apart, count the
      // clusters holding a completed play.
      let expected = 0;
      for (const thing of THINGS) {
        const mine = taps
          .filter((tap) => tap.thing === thing && !tap.withdrawn)
          .toSorted((a, b) => a.at - b.at);
        let done = false;
        for (const [index, tap] of mine.entries()) {
          const previous = mine[index - 1];
          if (previous && tap.at - previous.at >= SAME_THING_MS) {
            expected += done ? 1 : 0;
            done = false;
          }
          done ||= tap.done;
        }
        expected += done ? 1 : 0;
      }
      // Several arrival orders: in time, reversed and shuffled.
      const orders = [
        notices.toSorted((a, b) => a.now - b.now),
        notices.toSorted((a, b) => b.now - a.now),
        ...Array.from({ length: 4 }, () =>
          notices
            .map((notice) => ({ notice, key: random() }))
            .toSorted((a, b) => a.key - b.key)
            .map(({ notice }) => notice),
        ),
      ];
      for (const order of orders) {
        const counter = new InteractionCounter();
        for (const arrival of order) {
          if (arrival.kind === 'notice') {
            counter.notice(arrival.thing, arrival.now, arrival.busy, arrival.since);
          } else {
            counter.withdraw(arrival.thing, arrival.at);
          }
        }
        expect([counter.total(), taps]).toEqual([expected, taps]);
      }
    }
  });

  it('forgets a floor tap whose walk ended without its head bump (review case)', () => {
    // A head bump at 0 s. A floor tap at 1.8 s is to walk a cat into another
    // one, but the child sends it elsewhere first: its time is withdrawn and
    // cannot bridge to the next real head bump, tapped at 3.7 s (each 1.8 or
    // 1.9 s from it, but 3.7 s apart).
    const counter = new InteractionCounter();
    counter.notice('headbump', 0, true);
    counter.notice('headbump', 1_500, false, 0);
    counter.notice('headbump', 1_800, true);
    expect(counter.total()).toBe(1);
    counter.withdraw('headbump', 1_800);
    counter.notice('headbump', 3_700, true);
    counter.notice('headbump', 5_200, false, 3_700);
    expect(counter.total()).toBe(2);
    // Withdrawn before its notice arrives: the same.
    const early = new InteractionCounter();
    early.withdraw('headbump', 1_800);
    early.notice('headbump', 1_500, false, 0);
    early.notice('headbump', 5_200, false, 3_700);
    early.notice('headbump', 1_800, true);
    expect(early.total()).toBe(2);
  });

  it('may count one less when a late tap joins two runs', () => {
    // Two plays on the yarn 3 s apart: two runs. A tap reported late, at
    // 1.5 s, lies within 2 s of both: one run, one play.
    const counter = new InteractionCounter();
    counter.notice('yarn', 500, false, 0);
    counter.notice('yarn', 3_500, false, 3_000);
    expect(counter.total()).toBe(2);
    counter.notice('yarn', 4_000, true, 1_500);
    expect(counter.total()).toBe(1);
  });
});

describe('what a tap feeds the counter with', () => {
  it('names the thing the tap went to: what it hit, or for the floor where it leads', () => {
    for (const row of TABLE) {
      const { action } = planTap(row.tap, 'naval', row.cats, AREAS, SILL, row.box);
      expect({ tap: row.tap, action: action.kind }).toEqual({ tap: row.tap, action: row.action });
      expect({ tap: row.tap, thing: thingOf(row.tap, row.cats, row.box) }).toEqual({
        tap: row.tap,
        thing: row.thing,
      });
    }
  });

  it('covers every tap target, every prop and every action kind', () => {
    const kinds = new Set(TABLE.map(({ tap }) => tap.kind));
    const props = new Set(TABLE.flatMap(({ tap }) => (tap.kind === 'prop' ? [tap.prop] : [])));
    const actions = new Set(
      TABLE.map(({ tap, cats, box }) => planTap(tap, 'naval', cats, AREAS, SILL, box).action.kind),
    );
    expect([...kinds].sort()).toEqual(Object.keys(TAP_KINDS).sort());
    expect([...props].sort()).toEqual(Object.keys(PROPS).sort());
    expect([...actions].sort()).toEqual(Object.keys(ACTION_KINDS).sort());
  });

  it('keeps one sill run going through a tap on the sill while a cat sits there (review case)', () => {
    // Fed as the scene does: every tap by what it hit, every landing as real.
    const counter = new InteractionCounter();
    const tap = (target: TapResult, cats: Record<CatName, CatMotion>, now: number) => {
      const thing = thingOf(target, cats);
      if (thing) {
        counter.notice(thing, now, true);
      }
    };
    tap(prop('windowsill'), REST, 0); // Naval walks below the window and jumps up
    counter.notice('sill', 1_000, false, 0); // lands
    tap(prop('windowsill'), NAVAL_ON_SILL, 1_800); // he reacts up there
    tap({ kind: 'floor', point: { x: 1100, y: 800 } }, NAVAL_ON_SILL, 2_600); // jumps down
    tap(prop('windowsill'), REST, 3_500); // and up again
    counter.notice('sill', 4_500, false, 3_500); // lands
    // No two seconds between the taps on the sill: one game.
    expect(counter.total()).toBe(1);
    // The same with a tap on the cat sitting on the sill.
    const again = new InteractionCounter();
    again.notice('sill', 10_000);
    const thing = thingOf({ kind: 'cat', cat: 'naval' }, NAVAL_ON_SILL);
    if (thing) {
      again.notice(thing, 11_500, true);
    }
    again.notice('sill', 13_000);
    expect(again.total()).toBe(1);
  });
});
