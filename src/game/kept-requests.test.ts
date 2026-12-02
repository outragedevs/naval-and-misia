import { describe, expect, it } from 'vitest';
import { BowlTiming, ShareBeat, TREATS } from './bowl';
import { GoodNightBeat, NightTiming } from './night';
import { CATCHES, PatchTiming, SunPatchBeat } from './patch';
import { latestEnd, NO_TAP_REST, restAfterPatchWait } from './session';
import type { Beat, StoryEffect, StoryReport, StoryTap } from './story';
import { TapQueue } from './tap-queue';

/**
 * Scenes 5 to 7: what the child asked of its cat, a request to the story (a
 * chase, a bite, the sharing) or a walk of free play, comes in the order it
 * was asked for, whatever runs at the moment. A table of every moment of both
 * scenes × every row of one to three taps, each played with the real beat and the
 * real TapQueue, and RoomScene's turn rules (requestStep, beginTurn,
 * turnPartOver, walksWait, supersede) round them.
 */

type Kind = 'floor' | 'patch' | 'bowl' | 'companion' | 'rug';

const TAPS: Readonly<Record<Exclude<Kind, 'floor'>, StoryTap>> = {
  patch: { kind: 'sun-patch' },
  bowl: { kind: 'bowl' },
  companion: { kind: 'cat', cat: 'misia' },
  rug: { kind: 'rug' },
};

/** What a walk or a step of the child's cat (Naval) did, in order. */
interface Event {
  readonly what: 'walk' | 'step';
  /** The tap's number for a walk; the step's effect. */
  readonly of: number | string;
  readonly how: 'start' | 'cut' | 'end';
}

const WALK_TIME = 1_000;

class Room {
  now = 0;
  readonly events: Event[] = [];
  private seq = 0;
  private readonly queue = new TapQueue<{ readonly seq: number }>();
  private turn: string | undefined;
  private pending: { readonly name: string; readonly start: () => void }[] = [];
  private walk: { readonly seq: number; readonly ends: number } | undefined;
  private due: { readonly at: number; readonly run: () => void }[] = [];
  private left = TREATS;
  bowlSeen = false;
  /** Where in `events` the story started a chase or the sharing by itself (no tap asked). */
  readonly selfStarts: number[] = [];

  constructor(readonly beat: Beat) {
    this.take(beat.enter(0), undefined);
  }

  private later(ms: number, run: () => void): void {
    this.due.push({ at: this.now + ms, run });
  }

  private report(event: StoryReport): void {
    this.take(this.beat.report(event, this.now), undefined);
  }

  private walksWait(): boolean {
    return this.turn !== undefined || (this.beat.owesStep?.() ?? false);
  }

  /** RoomScene's requestStep and beginTurn. */
  private request(name: string, start: () => void): void {
    if (this.turn !== undefined) {
      this.pending.push({ name, start });
      return;
    }
    this.turn = name;
    if (this.walk) {
      const { seq } = this.walk;
      this.walk = undefined;
      this.events.push({ what: 'walk', of: seq, how: 'cut' });
      this.queue.intend('naval', { seq });
    }
    this.events.push({ what: 'step', of: name, how: 'start' });
    start();
  }

  /** RoomScene's turnPartOver, the last part. */
  private turnOver(): void {
    this.events.push({ what: 'step', of: this.turn ?? '', how: 'end' });
    this.turn = undefined;
    const next = this.pending.shift();
    if (next) {
      this.request(next.name, next.start);
      return;
    }
    this.release();
  }

  private release(): void {
    const tap = this.queue.turn('naval', this.walksWait());
    if (tap) {
      this.startWalk(tap.seq);
    }
  }

  private startWalk(seq: number): void {
    if (this.walk) {
      this.events.push({ what: 'walk', of: this.walk.seq, how: 'cut' });
    }
    this.queue.started('naval', { seq });
    this.walk = { seq, ends: this.now + WALK_TIME };
    this.events.push({ what: 'walk', of: seq, how: 'start' });
  }

  /** The beat's effects, as the scene plays them; `tap`: the tap being handled. */
  private take(effects: readonly StoryEffect[], tap: number | undefined): boolean {
    let accepted = false;
    const ordered = (): void => {
      if (tap !== undefined) {
        this.queue.supersede('naval', tap);
        accepted = true;
      }
    };
    const played: Partial<Record<StoryEffect['kind'], () => void>> = {
      'tap-kept': () => {
        ordered();
      },
      'patch-glide': () => {
        this.later(1_600, () => {
          this.report({ kind: 'patch-settled' });
        });
      },
      chase: () => {
        if (tap === undefined) {
          this.selfStarts.push(this.events.length);
        }
        ordered();
        this.request('chase', () => {
          this.later(800, () => {
            this.report({ kind: 'patch-caught' });
          });
          this.later(1_500, () => {
            this.report({ kind: 'chase-over' });
            this.turnOver();
          });
        });
      },
      'bowl-take': () => {
        this.bowlSeen = true;
      },
      'helenka-walk': () => {
        this.later(800, () => {
          this.report({ kind: 'helenka-arrived' });
        });
      },
      gather: () => {
        this.report({ kind: 'companion-seated', cat: 'misia' });
        this.request('gather', () => {
          this.later(1_500, () => {
            this.report({ kind: 'gathered' });
            this.turnOver();
          });
        });
      },
      'bowl-nudge': () => {
        this.request('nudge', () => {
          this.later(800, () => {
            this.turnOver();
          });
        });
      },
      bite: () => {
        ordered();
        this.request('bite', () => {
          this.later(500, () => {
            this.left -= 1;
            this.report({ kind: 'treat-eaten', left: this.left });
          });
          this.later(1_500, () => {
            this.report({ kind: 'bite-over' });
            this.turnOver();
          });
        });
      },
      share: () => {
        if (tap === undefined) {
          this.selfStarts.push(this.events.length);
        }
        ordered();
        this.request('share', () => {
          this.later(2_000, () => {
            this.left = 0;
            this.report({ kind: 'treat-eaten', left: 0 });
            this.report({ kind: 'shared' });
            this.turnOver();
          });
        });
      },
      'night-rest': () => {
        accepted = tap !== undefined;
        this.queue.takeOver('naval');
        this.request('rest', () => {
          this.later(6_000, () => {
            this.report({ kind: 'cats-asleep' });
            this.turnOver();
          });
        });
      },
      'treat-drop': () => {
        this.later(1_000, () => {
          this.report({ kind: 'companion-fed' });
        });
      },
    };
    for (const { kind } of effects) {
      played[kind]?.();
    }
    return accepted;
  }

  /** Whether the child can make this tap now. */
  can(kind: Kind): boolean {
    if (kind === 'floor') {
      return true;
    }
    return this.beat.handlesTap(TAPS[kind]) && (kind !== 'bowl' || this.bowlSeen);
  }

  /** A tap; `accepted`: the story took it as a request for a movement. */
  tap(kind: Kind): { readonly seq: number; readonly accepted: boolean } {
    this.seq += 1;
    const { seq } = this;
    if (kind !== 'floor') {
      const owed = this.beat.owesStep?.() ?? false;
      const took = this.take(this.beat.tap(TAPS[kind], this.now), seq);
      // Taken, also if the beat should forget to say so (tap-kept).
      return { seq, accepted: took || (!owed && (this.beat.owesStep?.() ?? false)) };
    }
    if (this.walksWait() || this.queue.isTaken('naval')) {
      this.queue.intend('naval', { seq });
    } else {
      this.startWalk(seq);
    }
    return { seq, accepted: false };
  }

  run(ms: number): this {
    const end = this.now + ms;
    while (this.now < end) {
      this.now += 10;
      const due = this.due.filter(({ at }) => at <= this.now);
      this.due = this.due.filter(({ at }) => at > this.now);
      for (const { run } of due) {
        run();
      }
      if (this.walk && this.walk.ends <= this.now) {
        this.events.push({ what: 'walk', of: this.walk.seq, how: 'end' });
        this.walk = undefined;
        this.release();
      }
      this.take(this.beat.update(this.now), undefined);
    }
    return this;
  }

  stepRuns(name: string): boolean {
    return this.turn === name;
  }

  until(check: () => boolean): this {
    for (let passed = 0; !check(); passed += 10) {
      if (passed > 60_000) {
        throw new Error('the moment never came');
      }
      this.run(10);
    }
    return this;
  }
}

function patchRoom(): { room: Room; stage: () => string } {
  const beat = new SunPatchBeat();
  return { room: new Room(beat), stage: () => beat.progress().stage };
}

function bowlRoom(): { room: Room; stage: () => string; left: () => number } {
  const at = { x: 0, y: 0 };
  const beat = new ShareBeat({ bowl: at, give: () => at, home: at });
  return {
    room: new Room(beat),
    stage: () => beat.progress().stage,
    left: () => beat.progress().left,
  };
}

/** Waits for the patch's next wait and taps it: a chase. */
function chase({ room, stage }: ReturnType<typeof patchRoom>): void {
  room.until(() => stage() === 'waiting').tap('patch');
}

/** Bites until `left` treats are left, and starts the next one. */
function biting(left: number, eaten: boolean): Room {
  const scene = bowlRoom();
  const { room, stage } = scene;
  const ready = (): boolean => stage() === 'waiting' && !room.stepRuns('nudge');
  for (let i = TREATS; i > left; i--) {
    room.until(ready).tap('bowl');
    room.until(() => scene.left() === i - 1 && ready());
  }
  room.until(ready).tap('bowl');
  return room.run(eaten ? 700 : 200);
}

/** Every moment of both scenes, each made afresh. */
const MOMENTS: Readonly<Record<string, () => Room>> = {
  'the patch lies still at first': () => patchRoom().room.run(1_000),
  'the patch glides off': () => patchRoom().room.run(PatchTiming.begin + 100),
  'the patch waits': () => {
    const { room, stage } = patchRoom();
    return room.until(() => stage() === 'waiting').run(100);
  },
  'the cats chase': () => {
    const scene = patchRoom();
    chase(scene);
    return scene.room.run(300);
  },
  'the patch slips away, the chase still runs': () => {
    const scene = patchRoom();
    chase(scene);
    return scene.room.until(() => scene.stage() === 'slipping').run(100);
  },
  'the patch slips away after the chase': () => {
    const scene = patchRoom();
    chase(scene);
    return scene.room
      .until(() => scene.stage() === 'slipping' && !scene.room.stepRuns('chase'))
      .run(100);
  },
  'the last catch': () => {
    const scene = patchRoom();
    for (let i = 0; i < 4; i++) {
      chase(scene);
      scene.room.run(1_000);
    }
    return scene.room.until(() => scene.stage() === 'last-catch');
  },
  'the sun dims': () => {
    const scene = patchRoom();
    for (let i = 0; i < 4; i++) {
      chase(scene);
      scene.room.run(1_000);
    }
    return scene.room.until(() => scene.stage() === 'dimming').run(100);
  },
  'she reaches for the bowl': () => bowlRoom().room.run(500),
  'the cats gather, the bowl in her hand': () => bowlRoom().room.run(BowlTiming.reach + 300),
  'both are there, the bowl still in her hand': () => {
    const { room } = bowlRoom();
    room.run(BowlTiming.reach + 100);
    return room.until(() => !room.stepRuns('gather')).run(100);
  },
  'the bowl waits': () => {
    const { room, stage } = bowlRoom();
    return room.until(() => stage() === 'waiting').run(200);
  },
  'the bowl is nudged': () => {
    const { room } = bowlRoom();
    return room.until(() => room.stepRuns('nudge')).run(100);
  },
  'a bite goes to the bowl': () => biting(TREATS, false),
  'a bite has eaten its treat': () => biting(TREATS, true),
  'the last bite goes to the bowl': () => biting(1, false),
  'the last bite has eaten its treat': () => biting(1, true),
  'the bite before the last goes to the bowl': () => biting(2, false),
  'the bite before the last has eaten its treat': () => biting(2, true),
  'the cats share': () => {
    const { room, stage } = bowlRoom();
    room.until(() => stage() === 'waiting').tap('companion');
    return room.run(400);
  },
  'she gives the treat from her pocket': () => {
    const room = biting(1, true);
    return room.until(() => !room.stepRuns('bite')).run(100);
  },
};

/** The step each request asks for. */
const STEP: Readonly<Record<Exclude<Kind, 'floor'>, string>> = {
  patch: 'chase',
  bowl: 'bite',
  companion: 'share',
  rug: 'rest',
};

/** The kinds of taps in scenes 5 and 6. */
const KINDS: readonly Kind[] = ['floor', 'patch', 'bowl', 'companion'];

/** Every row of one, two and three taps. */
const rowsOf = (kinds: readonly Kind[]): readonly (readonly Kind[])[] =>
  [1, 2, 3].flatMap((length) =>
    Array.from({ length: kinds.length ** length }, (_, n) =>
      Array.from(
        { length },
        (__, i) => kinds[Math.floor(n / kinds.length ** i) % kinds.length] ?? 'floor',
      ),
    ),
  );

const ROWS = rowsOf(KINDS);

/**
 * Plays a row of taps to its end and says what went wrong, or undefined when
 * the child cannot make these taps at this moment. The newest movement tap
 * the story or free play can really carry out wins, and none is lost: every
 * request the story took is carried out; the newest walk asked for after the
 * last of them is made after it, uncut by it; an older walk never comes
 * after a newer request; a request the story refused drops nothing.
 */
function play(
  room: Room,
  row: readonly Kind[],
  pause: number,
  selfStartsCut = false,
): string[] | undefined {
  const taps: { kind: Kind; seq: number; accepted: boolean; from: number }[] = [];
  for (const kind of row) {
    if (taps.length > 0) {
      room.run(pause);
    }
    if (!room.can(kind)) {
      return undefined;
    }
    const from = room.events.length;
    taps.push({ kind, ...room.tap(kind), from });
  }
  // Long enough for everything asked for, short of the next self-start.
  room.run(9_000);
  const { events } = room;
  const wrong: string[] = [];
  const stepEnd = (kind: Kind, from: number): number =>
    kind === 'floor'
      ? -1
      : events.findLastIndex(
          ({ what, of, how }, i) =>
            i >= from && what === 'step' && how === 'end' && of === STEP[kind],
        );
  const requests = taps.filter(({ accepted }) => accepted);
  for (const { kind, from, seq } of requests) {
    // The newer wish to share takes the place of a bite asked for before it.
    const replaced =
      kind === 'bowl' && requests.some((newer) => newer.kind === 'companion' && newer.seq > seq);
    if (!replaced && stepEnd(kind, from) === -1) {
      wrong.push(`the ${kind} tap was taken and never carried out`);
    }
  }
  const last = requests[requests.length - 1];
  const over = last ? stepEnd(last.kind, last.from) : -1;
  const walks = taps.filter(({ kind }) => kind === 'floor');
  const newest = walks.findLast(({ seq }) => !last || seq > last.seq);
  const walk = (seq: number, how: Event['how']): number =>
    events.findIndex((event) => event.what === 'walk' && event.of === seq && event.how === how);
  if (newest) {
    if (walk(newest.seq, 'end') === -1) {
      wrong.push('the newest walk was never made');
    }
    if (last && walk(newest.seq, 'start') < over) {
      wrong.push('the newest walk did not wait for the older request');
    }
    const cut = walk(newest.seq, 'cut');
    // Around the gate the story may start its step by itself, as with no
    // tap: that takes the cats, cutting a walk under way (never one a
    // refused tap dropped: that one would never be made at all).
    const bySelf = selfStartsCut && room.selfStarts.some((at) => at <= cut);
    if (last && cut !== -1 && !bySelf) {
      wrong.push('the newest walk was cut short');
    }
  }
  for (const { seq } of walks) {
    if (
      last &&
      seq < last.seq &&
      events.slice(over).some(({ what, of }) => what === 'walk' && of === seq)
    ) {
      wrong.push('the cat walked to an older target after a newer request');
    }
  }
  return wrong;
}

/** Every row of taps the child can make at the moment `make` makes. */
function rowsAt(make: () => Room, selfStartsCut = false): string[] {
  let played = 0;
  const wrong = ROWS.flatMap((row) =>
    [0, 150].flatMap((pause) => {
      const result = play(make(), row, pause, selfStartsCut);
      played += result ? 1 : 0;
      return (result ?? []).map((why) => `${row.join(', ')} (${pause} ms apart): ${why}`);
    }),
  );
  return played === 0 ? ['nothing was played'] : wrong;
}

describe('requests to the story and walks come in the order they were asked for', () => {
  it.each(Object.entries(MOMENTS))('%s', (_moment, make) => {
    expect(rowsAt(make)).toEqual([]);
  });
});

/** A patch wait's gate with `catches` made, and the bowl's (session.ts). */
const patchGate = (catches: number): number =>
  latestEnd(restAfterPatchWait(catches, CATCHES, PatchTiming.selfAgain));
const BOWL_GATE = latestEnd(NO_TAP_REST.afterBowlWait);

/**
 * Moments around the session's gate: the room ran late, so the moment comes
 * just before its gate, at it or just after (the beat not yet updated since).
 * A tap the gate refuses is only heard: it keeps nothing and drops no walk.
 */
const GATE_MOMENTS: Readonly<Record<string, () => Room>> = Object.fromEntries(
  (
    [
      ['the patch waits', MOMENTS['the patch waits'], patchGate(0)],
      [
        'the patch slips away, the chase still runs',
        MOMENTS['the patch slips away, the chase still runs'],
        patchGate(1),
      ],
      ['the bowl waits', MOMENTS['the bowl waits'], BOWL_GATE],
      ['a bite goes to the bowl', MOMENTS['a bite goes to the bowl'], BOWL_GATE],
    ] as const
  ).flatMap(([moment, make, gate]) =>
    [-150, 0, 150].map((offset) => [
      `${moment}, ${offset} ms from its gate`,
      () => {
        const room = (make ?? (() => patchRoom().room))();
        room.now = gate + offset;
        return room;
      },
    ]),
  ),
);

describe('around the session gate, a refused tap keeps nothing and drops no walk', () => {
  it.each(Object.entries(GATE_MOMENTS))('%s', (_moment, make) => {
    expect(rowsAt(make, true)).toEqual([]);
  });

  it('refuses taps past the gate: they are only heard', () => {
    // Past the gate a tap on the waiting patch or bowl is no request at all.
    const patch = GATE_MOMENTS['the patch waits, 150 ms from its gate']?.();
    expect(patch?.tap('patch').accepted).toBe(false);
    const bowl = GATE_MOMENTS['the bowl waits, 150 ms from its gate']?.();
    expect(bowl?.tap('bowl').accepted).toBe(false);
    // Nor is one kept while a bite or a glide is under way.
    const eating = GATE_MOMENTS['a bite goes to the bowl, 150 ms from its gate']?.();
    expect(eating?.tap('bowl').accepted).toBe(false);
    const gliding =
      GATE_MOMENTS['the patch slips away, the chase still runs, 150 ms from its gate']?.();
    expect(gliding?.tap('patch').accepted).toBe(false);
    // Just before it, still taken.
    const early = GATE_MOMENTS['the bowl waits, -150 ms from its gate']?.();
    expect(early?.tap('bowl').accepted).toBe(true);
  });
});

/** Scene 7, put at a moment; its taps: the floor, the rug, the other cat. */
const NIGHT_MOMENTS: Readonly<Record<string, () => Room>> = {
  'free play before the evening': () => nightRoom().run(1_000),
  'the evening': () => nightRoom().run(NightTiming.free + 100),
  'the evening, a walk under way': () => {
    const room = nightRoom().run(NightTiming.free + 100);
    room.tap('floor');
    return room.run(100);
  },
  'the cats are on their way to the rug by themselves': () => {
    const room = nightRoom();
    return room.until(() => room.stepRuns('rest')).run(100);
  },
  'the cats sleep': () => {
    const room = nightRoom();
    room.until(() => room.stepRuns('rest'));
    return room.until(() => !room.stepRuns('rest')).run(100);
  },
};

function nightRoom(): Room {
  const at = { x: 0, y: 0 };
  return new Room(
    new GoodNightBeat({ window: at, place: at, out: () => at }, undefined, undefined, 0),
  );
}

/**
 * Plays a row of taps in scene 7 and says what went wrong: the first tap on
 * the rug or the other cat in the evening brings the rest on, once, and from
 * then on no walk starts or goes on, older or newer; any other tap on them is
 * free play's and drops nothing: the newest walk is made.
 */
function playNight(room: Room, row: readonly Kind[], pause: number): string[] {
  const wrong: string[] = [];
  const resting = (): number =>
    room.events.findIndex(
      ({ what, of, how }) => what === 'step' && of === 'rest' && how === 'start',
    );
  let newest: number | undefined;
  for (const [i, kind] of row.entries()) {
    room.run(i > 0 ? pause : 0);
    const rests = resting() !== -1;
    const takes = room.can(kind) && kind !== 'floor';
    // A rug tap the story does not take is a floor tap like any other.
    if (takes || kind !== 'companion') {
      const { seq, accepted } = room.tap(takes ? kind : 'floor');
      newest = takes ? newest : seq;
      if (takes && !rests && !accepted) {
        wrong.push(`the ${kind} tap brought no rest`);
      }
    }
  }
  room.run(8_000);
  const { events } = room;
  const from = resting();
  if (from === -1) {
    const made = events.some(
      ({ what, of, how }) => what === 'walk' && of === newest && how === 'end',
    );
    if (newest !== undefined && !made) {
      wrong.push('the newest walk was never made');
    }
    return wrong;
  }
  const after = events.slice(from + 1);
  if (after.some(({ what }) => what === 'walk')) {
    wrong.push('a walk after the cats were sent to the rug');
  }
  if (events.filter(({ of, how }) => of === 'rest' && how === 'start').length !== 1) {
    wrong.push('more than one rest');
  }
  if (!after.some(({ of, how }) => of === 'rest' && how === 'end')) {
    wrong.push('the rest was never over');
  }
  return wrong;
}

describe('bedtime takes both cats over, and keeps no walk', () => {
  it.each(Object.entries(NIGHT_MOMENTS))('%s', (_moment, make) => {
    const wrong = rowsOf(['floor', 'rug', 'companion']).flatMap((row) =>
      [0, 150].flatMap((pause) =>
        playNight(make(), row, pause).map((why) => `${row.join(', ')} (${pause} ms): ${why}`),
      ),
    );
    expect(wrong).toEqual([]);
  });
});
