import { describe, expect, it } from 'vitest';
import type { CatName } from './art';
import type { TapAction } from './play';
import { movesCat, TapQueue } from './tap-queue';

/** A tap as the queue sees it: its order, and whether it moves its cat. */
interface ModelTap {
  readonly seq: number;
  readonly cat: CatName;
  /** The walk on after a jump down: the rest of the same tap, not a new one. */
  readonly walkOn?: boolean;
  /** A walk cut short by a step start, put back to resume after the step. */
  readonly resume?: boolean;
}

const CATS: readonly CatName[] = ['naval', 'misia'];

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

/** One cat as the driver keeps it. */
interface ModelCat {
  motion: 'resting' | 'walking' | 'jumping';
  /** Its current motion is a scripted one (making room), not one of a tap. */
  scriptedMove: boolean;
  onStep: boolean;
  /** The floor tap a jump down under way was for. */
  after: ModelTap | undefined;
  /** Every movement tap it started moving for, in order. */
  readonly executed: number[];
  /** Every tap whose walk on after a jump down it carried out. */
  readonly walkedOn: number[];
  /** The tap whose motion is under way (not a scripted move). */
  current: ModelTap | undefined;
  /** Whether that motion resumes after a step cutting it short (no newer movement tap came). */
  resumable: boolean;
  /** Every tap whose walk, cut short by a step, it resumed. */
  readonly resumed: number[];
  /** Every tap whose motion it finished (arrived, or landed with nothing to walk on), in order. */
  readonly completed: number[];
}

/**
 * A minimal driver with RoomScene's decisions around the queue: planTap's
 * `wait` (the other cat walks or jumps, or it is in the air itself), a walk
 * or jump that starts, the turn handed on when a motion ends, the story's
 * turn (a step stops both cats' walks and keeps both cats' movement taps
 * until it ends; a step asked for meanwhile waits for it), and the other
 * cat making room.
 */
class Driver {
  readonly queue = new TapQueue<ModelTap>();
  readonly cats: Record<CatName, ModelCat> = {
    naval: {
      motion: 'resting',
      scriptedMove: false,
      onStep: false,
      after: undefined,
      executed: [],
      walkedOn: [],
      current: undefined,
      resumable: false,
      resumed: [],
      completed: [],
    },
    misia: {
      motion: 'resting',
      scriptedMove: false,
      onStep: false,
      after: undefined,
      executed: [],
      walkedOn: [],
      current: undefined,
      resumable: false,
      resumed: [],
      completed: [],
    },
  };
  /** The newest movement tap for each cat. */
  readonly newest: Partial<Record<CatName, number>> = {};
  /** Movement taps that came to nothing (a walk with nowhere to go). */
  readonly blocked = new Set<number>();
  /** Times a tap was carried out after a newer movement tap of its cat had come. */
  stale = 0;
  /** Free-play movements (not scripted) that started during the story's turn. */
  inTurn = 0;
  /** The story's turn: from a step's start until it ends (RoomScene). */
  storyTurn = false;
  /** Steps asked for during a turn: each gets its turn after it. */
  private readonly pendingSteps: CatName[] = [];
  private seq = 0;

  /**
   * `nowhere`: whether a walk about to start finds nowhere to go; `active`:
   * the cat the child plays (its intent runs first after a turn).
   */
  constructor(
    private readonly nowhere: () => boolean,
    private readonly active: CatName = 'naval',
  ) {}

  private other(cat: CatName): CatName {
    return cat === 'naval' ? 'misia' : 'naval';
  }

  /**
   * A tap of the child planned for `cat` as `action`, as onTap handles it:
   * during the story's turn a tap that would move either cat is answered
   * and becomes its intent (movesCat); otherwise a movement is planned now
   * and a tap that is only answered goes nowhere near the queue. `jump`: the
   * movement is a jump (down from the windowsill).
   */
  childTap(cat: CatName, action: TapAction, jump: boolean): void {
    this.seq += 1;
    const tap = { seq: this.seq, cat };
    const moves = movesCat(action);
    if (moves) {
      this.newest[cat] = tap.seq;
    }
    if (this.storyTurn) {
      if (moves) {
        this.queue.intend(cat, tap);
      }
      return;
    }
    if (moves) {
      // A newer movement tap: an older intent is done with (rule 1), and an
      // older walk under way no longer resumes after a step.
      this.queue.started(cat, tap);
      this.cats[cat].resumable = false;
      this.run(tap, jump);
    }
  }

  /** Plans a movement tap now, as planTap and execute do. */
  private run(tap: ModelTap, jump: boolean): boolean {
    const me = this.cats[tap.cat];
    const other = this.cats[this.other(tap.cat)];
    if (other.motion !== 'resting' || me.motion === 'jumping') {
      this.queue.intend(tap.cat, tap);
      return false;
    }
    if (tap.seq < (this.newest[tap.cat] ?? 0)) {
      this.stale += 1;
    }
    if (!tap.walkOn && this.nowhere()) {
      // A walk with nowhere to go: no motion, nothing carried out.
      this.blocked.add(tap.seq);
      return false;
    }
    this.queue.started(tap.cat, tap);
    if (this.storyTurn) {
      // Must never happen: free play does not move a cat during the turn.
      this.inTurn += 1;
    }
    if (tap.resume) {
      me.resumed.push(tap.seq);
    } else if (tap.walkOn) {
      me.walkedOn.push(tap.seq);
    } else {
      me.executed.push(tap.seq);
    }
    me.scriptedMove = false;
    me.current = tap;
    me.resumable = true;
    me.motion = jump && !tap.walkOn && !tap.resume ? 'jumping' : 'walking';
    // A jump down: the tap is planned again from the landing (the walk on).
    me.after = jump && !tap.walkOn ? { ...tap, walkOn: true } : undefined;
    return true;
  }

  /** Hands the turn to the cat: its intent (or `fallback`) runs, unless the story has the turn. */
  private turn(cat: CatName, fallback?: ModelTap): boolean {
    const tap = this.queue.turn(cat, this.storyTurn, fallback);
    if (!tap) {
      return false;
    }
    return this.run(tap, false);
  }

  /** The cat's walk ends (it arrived, or a scripted move ended). */
  walkEnds(cat: CatName): void {
    const me = this.cats[cat];
    if (me.motion !== 'walking') {
      return;
    }
    const scripted = me.scriptedMove;
    me.motion = 'resting';
    me.scriptedMove = false;
    if (!scripted && me.current) {
      me.completed.push(me.current.seq);
    }
    me.current = undefined;
    // Made room: it rests (nothing is handed out during the turn).
    if (!scripted) {
      this.turn(this.other(cat));
    }
  }

  /** The cat lands from a jump: the tap it got in the air, else the one it jumped down for. */
  lands(cat: CatName): void {
    const me = this.cats[cat];
    if (me.motion !== 'jumping') {
      return;
    }
    me.motion = 'resting';
    const after = me.after;
    me.after = undefined;
    if (!after && me.current) {
      // Up on the sill: nothing to walk on, the tap is done.
      me.completed.push(me.current.seq);
    }
    me.current = undefined;
    if (!this.turn(cat, after)) {
      this.turn(this.other(cat));
    }
  }

  /**
   * A dresser tap: a step for `cat` is asked for. It starts with its own
   * turn, or after the turn running now (requestStep).
   */
  stepStarts(cat: CatName): void {
    if (this.storyTurn) {
      this.pendingSteps.push(cat);
      return;
    }
    this.beginTurn(cat);
  }

  /**
   * The story's turn begins (beginTurn): every walking cat stops where it
   * is; a walk of a tap it stops is put back as its intent, with the tap's
   * own order, so it resumes after the turn unless a newer movement tap
   * replaces it. A jumping cat lands later (lands).
   */
  private beginTurn(cat: CatName): void {
    this.storyTurn = true;
    this.cats[cat].onStep = true;
    for (const name of CATS) {
      const me = this.cats[name];
      if (me.motion === 'walking') {
        if (!me.scriptedMove && me.current && me.resumable) {
          this.queue.intend(name, { ...me.current, resume: true });
        }
        me.motion = 'resting';
        me.scriptedMove = false;
        me.current = undefined;
      }
    }
  }

  /** The other cat is asked to make room for `cat`'s step (only when it rests, not on a step). */
  makesRoom(cat: CatName): void {
    const helper = this.cats[this.other(cat)];
    if (!this.cats[cat].onStep || helper.onStep || helper.motion !== 'resting') {
      return;
    }
    helper.motion = 'walking';
    helper.scriptedMove = true;
  }

  /**
   * The cat's step ends, and with it the turn (the model leaves out the
   * fetch's show after the step, which only makes the turn longer): the next
   * step asked for gets its turn; else each cat's intent runs once, the
   * child's cat first.
   */
  stepEnds(cat: CatName): void {
    const me = this.cats[cat];
    if (!me.onStep) {
      return;
    }
    me.onStep = false;
    this.storyTurn = false;
    const next = this.pendingSteps.shift();
    if (next) {
      this.beginTurn(next);
      return;
    }
    this.turn(this.active);
    this.turn(this.other(this.active));
  }

  /** Lets everything come to rest: motions end, steps end, turns are handed on. */
  settle(): void {
    for (let round = 0; round < 50; round++) {
      let moved = false;
      for (const cat of CATS) {
        const me = this.cats[cat];
        if (me.motion === 'walking') {
          this.walkEnds(cat);
          moved = true;
        } else if (me.motion === 'jumping') {
          this.lands(cat);
          moved = true;
        } else if (me.onStep) {
          this.stepEnds(cat);
          moved = true;
        }
      }
      if (!moved) {
        // Nothing moves: whatever is pending gets its turn.
        for (const cat of CATS) {
          if (this.queue.has(cat)) {
            this.turn(cat);
            moved = true;
          }
        }
      }
      if (!moved) {
        return;
      }
    }
    throw new Error('never came to rest');
  }
}

describe('the tap queue under random play', () => {
  it('ends each cat at its newest movement tap, carried out once; answered taps change nothing', () => {
    const next = random(20_261_130);
    const events = [
      'floor tap',
      'sill tap',
      'tap on a cat',
      'dresser tap',
      'dresser tap mid-walk',
      'walk ends',
      'landing',
      'make room',
      'step ends',
    ] as const;
    for (let run = 0; run < 3_000; run++) {
      const driver = new Driver(() => next() < 0.15, next() < 0.5 ? 'naval' : 'misia');
      const log: string[] = [];
      let answeredChanged = false;
      const length = 5 + Math.floor(next() * 30);
      for (let i = 0; i < length; i++) {
        const event = events[Math.floor(next() * events.length)] ?? 'floor tap';
        const cat = CATS[Math.floor(next() * 2)] ?? 'naval';
        log.push(`${event} ${cat}`);
        switch (event) {
          case 'floor tap':
            driver.childTap(
              cat,
              { kind: 'walk', cat, target: { x: 0, y: 0 } },
              driver.cats[cat].motion === 'resting' && next() < 0.2,
            );
            break;
          case 'sill tap':
            driver.childTap(cat, { kind: 'climb', cat, target: { x: 0, y: 0 } }, true);
            break;
          case 'tap on a cat': {
            const before = CATS.map((name) => driver.queue.has(name)).join();
            driver.childTap(cat, { kind: 'react', cat, whileWalking: false }, false);
            answeredChanged ||= CATS.map((name) => driver.queue.has(name)).join() !== before;
            break;
          }
          case 'dresser tap':
            driver.stepStarts(cat);
            break;
          case 'dresser tap mid-walk': {
            // A floor tap, then the dresser tapped while the cat walks it.
            driver.childTap(cat, { kind: 'walk', cat, target: { x: 0, y: 0 } }, false);
            driver.stepStarts(cat);
            break;
          }
          case 'walk ends':
            driver.walkEnds(cat);
            break;
          case 'landing':
            driver.lands(cat);
            break;
          case 'make room':
            driver.makesRoom(cat);
            break;
          case 'step ends':
            driver.stepEnds(cat);
            break;
        }
      }
      driver.settle();
      for (const cat of CATS) {
        const { executed, walkedOn, resumed, completed } = driver.cats[cat];
        const newest = driver.newest[cat];
        const context = `run ${run} ${cat}: ${log.join(', ')}`;
        expect({
          context,
          // No tap carried out twice, nor its walk on after a jump down.
          twice:
            executed.length - new Set(executed).size + walkedOn.length - new Set(walkedOn).size,
          // The last movement it made is the newest movement tap it got,
          // unless that one came to nothing.
          last: driver.blocked.has(driver.newest[cat] ?? -1)
            ? driver.newest[cat]
            : executed[executed.length - 1],
          // Nothing ran after a newer movement tap of its cat had come.
          stale: driver.stale,
          // Nothing older runs after something newer has started.
          inOrder: executed.every((seq, i) => i === 0 || seq > (executed[i - 1] ?? 0)),
          // Only a walk that started is resumed (a walk cut short by a step).
          resumedStarted: resumed.every((seq) => executed.includes(seq) || walkedOn.includes(seq)),
          // The newest movement tap is the last one whose motion it finished,
          // a walk cut short by a step included, unless it came to nothing.
          finished:
            newest === undefined || driver.blocked.has(newest)
              ? newest
              : completed[completed.length - 1],
          pending: driver.queue.has(cat),
          answeredChanged,
          // No free-play movement started inside a turn.
          inTurn: driver.inTurn,
        }).toEqual({
          context,
          twice: 0,
          last: driver.newest[cat],
          stale: 0,
          inOrder: true,
          resumedStarted: true,
          finished: newest,
          pending: false,
          inTurn: 0,
          answeredChanged: false,
        });
      }
    }
  });
});

/** A tap of Misia with the given order. */
function misiaTap(seq: number): ModelTap {
  return { seq, cat: 'misia' };
}

/** A tap of Naval with the given order. */
function navalTap(seq: number): ModelTap {
  return { seq, cat: 'naval' };
}

describe('the tap queue rules', () => {
  it('keeps the newest movement intent and never lets an older one replace it', () => {
    const queue = new TapQueue<ModelTap>();
    queue.intend('naval', navalTap(2));
    queue.intend('naval', navalTap(1));
    expect(queue.turn('naval', false)).toEqual(navalTap(2));
    expect(queue.turn('naval', false)).toBeUndefined();
  });

  it('clears an intent no newer than a movement that started, and only that', () => {
    const queue = new TapQueue<ModelTap>();
    queue.intend('naval', navalTap(3));
    queue.started('naval', navalTap(2));
    expect(queue.has('naval')).toBe(true);
    queue.started('naval', navalTap(4));
    expect(queue.has('naval')).toBe(false);
  });

  it('during the story turn hands out nothing and keeps the newest, the descent fallback included', () => {
    const queue = new TapQueue<ModelTap>();
    queue.intend('naval', navalTap(1));
    expect(queue.turn('naval', true, navalTap(2))).toBeUndefined();
    expect(queue.turn('naval', false)).toEqual(navalTap(2));
  });

  it('lets a cat the story took over drop and refuse every pending movement, whatever path it comes by', () => {
    const queue = new TapQueue<ModelTap>();
    // A kept tap from before the gust is dropped.
    queue.intend('misia', misiaTap(1));
    queue.intend('naval', navalTap(2));
    queue.takeOver('misia');
    expect(queue.isTaken('misia')).toBe(true);
    expect(queue.has('misia')).toBe(false);
    // A walk the story's turn stops, a kept tap, the floor tap a jump down
    // was for (landing after the take-over): all refused, in a turn or not.
    queue.intend('misia', misiaTap(3));
    expect(queue.turn('misia', true, misiaTap(4))).toBeUndefined();
    expect(queue.turn('misia', false, misiaTap(5))).toBeUndefined();
    expect(queue.has('misia')).toBe(false);
    // The other cat keeps its own as usual.
    expect(queue.turn('naval', false)).toEqual(navalTap(2));
    // Given back (the comforting is over): it keeps taps again.
    queue.giveBack('misia');
    queue.intend('misia', misiaTap(6));
    expect(queue.turn('misia', false)).toEqual(misiaTap(6));
    // A new room starts with no cat taken over.
    queue.takeOver('naval');
    queue.clear();
    expect(queue.isTaken('naval')).toBe(false);
  });
});

/** Naval's movement tap number `seq`. */
const movement = (seq: number): ModelTap => ({ seq, cat: 'naval' });

describe('a tap that asks the story for a movement (rule 6)', () => {
  it('drops an older intent now, and refuses one that comes later from any path', () => {
    const queue = new TapQueue<ModelTap>();
    queue.intend('naval', movement(3));
    queue.supersede('naval', 5);
    expect(queue.has('naval')).toBe(false);
    // The walk the story's turn stopped, the floor tap a jump down was for.
    queue.intend('naval', movement(4));
    expect(queue.turn('naval', false, movement(2))).toBeUndefined();
    expect(queue.has('naval')).toBe(false);
  });

  it("keeps a newer intent, and the other cat's", () => {
    const queue = new TapQueue<ModelTap>();
    queue.intend('misia', movement(1));
    queue.supersede('naval', 5);
    queue.intend('naval', movement(6));
    expect(queue.turn('naval', false)?.seq).toBe(6);
    expect(queue.turn('misia', false)?.seq).toBe(1);
  });

  it('is forgotten when the room starts afresh', () => {
    const queue = new TapQueue<ModelTap>();
    queue.supersede('naval', 5);
    queue.clear();
    queue.intend('naval', movement(1));
    expect(queue.has('naval')).toBe(true);
  });
});
