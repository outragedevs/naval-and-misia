import { describe, expect, it } from 'vitest';
import { RIGS, type CatName } from './art';
import { startPosition, type Point, type TapResult } from './play';
import {
  FreePlayBeat,
  HELENKA_AT_LATEST_MS,
  INTERACTIONS_BEFORE_HELENKA,
  Story,
  type StoryEffect,
  type StoryReport,
} from './story';
import {
  longestWait,
  nearestCat,
  shortestWait,
  WakeBeat,
  SELF_START_CAT,
  stirrer,
  WakeTiming,
} from './wake';
import { NARRATOR_FILE_WAIT } from '../sound/narrator-wait';
import { NarratorRequests } from '../sound/availability';

const FRAME = 16;
const PLACES: Readonly<Record<CatName, Point>> = {
  naval: startPosition('naval', RIGS.naval),
  misia: startPosition('misia', RIGS.misia),
};

type Answer = 'played' | 'later' | 'locked' | 'pending' | 'unavailable';

/**
 * A scene for the beat: carries out its effects as plain records and
 * answers every narrator ask with `answer(line, final)` at once, as the room
 * scene does (it reports `line-answer` from inside carrying the effect out).
 */
class Scene {
  readonly freePlay = new FreePlayBeat();
  readonly beat = new WakeBeat(PLACES, this.freePlay);
  readonly story = new Story([this.beat, this.freePlay]);
  /** Everything carried out, with the time. */
  readonly log: { readonly at: number; readonly effect: StoryEffect }[] = [];
  now = 0;

  constructor(
    private readonly answer: (line: string, final: boolean) => Answer = () => 'later',
    /** Whether the scene can begin a cat's answer now (it reports `cat-answered`). */
    private readonly answers: (cat: CatName) => boolean = () => true,
  ) {}

  start(): void {
    this.apply(this.story.start(this.now));
  }

  /** Lets play time run to `until`, frame by frame. */
  run(until: number): void {
    while (this.now + FRAME <= until) {
      this.now += FRAME;
      this.apply(this.story.update(this.now));
    }
  }

  tap(result: TapResult, at?: Point): void {
    this.apply(this.story.tap(result, this.now, at));
  }

  report(event: StoryReport): void {
    this.apply(this.story.report(event, this.now));
  }

  private apply(effects: readonly StoryEffect[]): void {
    for (const effect of effects) {
      this.log.push({ at: this.now, effect });
      if (effect.kind === 'narrator-line') {
        const answer = this.answer(effect.line, effect.final === true);
        this.report({ kind: 'line-answer', attempt: effect.attempt, answer });
      }
      if (effect.kind === 'cat-answer' && this.answers(effect.cat)) {
        this.report({ kind: 'cat-answered', cat: effect.cat });
      }
    }
  }

  /** The effects of one kind carried out so far. */
  of<K extends StoryEffect['kind']>(kind: K): Extract<StoryEffect, { kind: K }>[] {
    return this.log
      .map(({ effect }) => effect)
      .filter((effect): effect is Extract<StoryEffect, { kind: K }> => effect.kind === kind);
  }

  /** When each effect of a kind was carried out. */
  timesOf(kind: StoryEffect['kind']): number[] {
    return this.log.filter(({ effect }) => effect.kind === kind).map(({ at }) => at);
  }
}

/** The lines asked for, once each (the asks of one attempt counted once). */
function linesAsked(scene: Scene): string[] {
  const seen = new Set<number>();
  const lines: string[] = [];
  for (const effect of scene.of('narrator-line')) {
    if (!seen.has(effect.attempt)) {
      seen.add(effect.attempt);
      lines.push(effect.line);
    }
  }
  return lines;
}

/** The opening line heard at once, every repeat of it given up as late as it may be. */
const openedThenLate = (): (() => Answer) => {
  let heard = false;
  return () => {
    const answer = heard ? 'later' : 'played';
    heard = true;
    return answer;
  };
};

/** A scene that can always, or never, begin a cat's answer. */
const always = (): boolean => true;
const never = (): boolean => false;

describe('the wake-up timing (WakeTiming)', () => {
  it('waits at most the longest wait, at least the shortest, before starting by itself', () => {
    const t = WakeTiming;
    expect(longestWait()).toBe(
      t.firstHint +
        t.hintRounds *
          (2 * t.nextHint +
            t.answerGiveUp +
            t.lineRetry +
            t.lineGiveUp +
            t.lineRetry +
            t.hintsAgain),
    );
    expect(shortestWait()).toBe(t.firstHint + t.hintRounds * (2 * t.nextHint + t.hintsAgain));
    // The repeated line may wait exactly as long as its file may take.
    expect(t.lineGiveUp).toBe(NARRATOR_FILE_WAIT);
    expect(t.hintRounds).toBe(2);
    // A little over a minute at most: the scene always moves on.
    expect(longestWait()).toBeLessThanOrEqual(100_000);
  });

  // Each ask lands on a whole frame, so a repeated line or an answer is
  // given up up to one retry before its bound (longestWait counts a whole
  // retry for each).
  const slack = 2 * WakeTiming.hintRounds * WakeTiming.lineRetry;
  const late = WakeTiming.hintRounds * (WakeTiming.answerGiveUp + WakeTiming.lineRetry);
  for (const [name, makeAnswer, answers, earliest, latest] of [
    [
      'every line skipped at once (no audio)',
      () => (): Answer => 'unavailable',
      always,
      shortestWait(),
      shortestWait() + FRAME * 2,
    ],
    [
      'every line heard at once',
      () => (): Answer => 'played',
      always,
      shortestWait(),
      shortestWait() + FRAME * 2,
    ],
    [
      'every repeated line given up as late as it may be',
      openedThenLate,
      always,
      longestWait() - late - slack,
      longestWait() - late,
    ],
    [
      'every line and every answer given up as late as they may be',
      openedThenLate,
      never,
      longestWait() - slack,
      longestWait(),
    ],
  ] as const) {
    it(`starts by itself after the hint rounds: ${name}`, () => {
      const scene = new Scene(makeAnswer(), answers);
      scene.start();
      scene.run(latest + FRAME);
      expect(scene.of('cat-wake')[0]).toEqual({
        kind: 'cat-wake',
        cat: SELF_START_CAT,
        active: true,
      });
      const [at = NaN] = scene.timesOf('cat-wake');
      expect(at).toBeGreaterThanOrEqual(earliest);
      expect(at).toBeLessThanOrEqual(latest);
      expect(SELF_START_CAT).toBe('naval');
      // In each round a cat stirred and the other answered. Asleep, both
      // heads look left (curled back), so only Misia's looks towards the
      // other: Naval stirs and Misia answers in both rounds.
      expect(scene.of('cat-stir')).toEqual([
        { kind: 'cat-stir', cat: 'naval' },
        { kind: 'cat-stir', cat: 'naval' },
      ]);
      // (Asked again while it does not begin.)
      const answering = scene.of('cat-answer');
      expect(answering.length).toBeGreaterThanOrEqual(2);
      expect(answering.every((effect) => effect.cat === 'misia')).toBe(true);
    });
  }

  it('gives its hints in order: a cat stirs, the other answers, then the narrator', () => {
    const scene = new Scene(() => 'played');
    scene.start();
    const t = WakeTiming;
    scene.run(t.firstHint + FRAME);
    expect(scene.of('cat-stir')).toEqual([{ kind: 'cat-stir', cat: 'naval' }]);
    expect(scene.of('cat-answer')).toEqual([]);
    expect(linesAsked(scene)).toEqual(['wake']);
    scene.run(t.firstHint + t.nextHint + FRAME);
    expect(scene.of('cat-answer')).toEqual([{ kind: 'cat-answer', cat: 'misia' }]);
    expect(linesAsked(scene)).toEqual(['wake']);
    scene.run(t.firstHint + 2 * t.nextHint + FRAME);
    expect(linesAsked(scene)).toEqual(['wake', 'wake']);
    // The order of the round, as carried out.
    const kinds = scene.log
      .map(({ effect }) => effect.kind)
      .filter((kind) => kind === 'cat-stir' || kind === 'cat-answer' || kind === 'narrator-line');
    const firstOf = (kind: (typeof kinds)[number]) => kinds.indexOf(kind, 1);
    expect(firstOf('cat-stir')).toBeLessThan(firstOf('cat-answer'));
    expect(kinds.lastIndexOf('narrator-line')).toBeGreaterThan(firstOf('cat-answer'));
  });
});

describe('the wake-up (WakeBeat)', () => {
  it('opens with both cats asleep and asks for the narrator line', () => {
    const scene = new Scene();
    scene.start();
    expect(scene.of('cats-sleep')).toHaveLength(1);
    expect(linesAsked(scene)).toEqual(['wake']);
    expect(scene.story.handlesTap({ kind: 'none' })).toBe(true);
  });

  it('keeps asking for the line while audio is locked, and speaks it once sound is there', () => {
    let unlocked = false;
    const scene = new Scene(() => (unlocked ? 'played' : 'locked'));
    scene.start();
    scene.run(3_000);
    const asks = scene.of('narrator-line').length;
    expect(asks).toBeGreaterThan(3);
    // A tap elsewhere unlocks audio: the line is heard at its next ask.
    unlocked = true;
    scene.tap({ kind: 'floor', point: { x: 300, y: 800 } }, { x: 300, y: 800 });
    scene.run(3_000 + WakeTiming.lineRetry + FRAME);
    expect(scene.beat.progress().opened).toBe(true);
    const after = scene.of('narrator-line').length;
    scene.run(5_000);
    // Heard: no more asks until the hint's repeat.
    expect(scene.of('narrator-line').length).toBe(after);
  });

  for (const cat of ['naval', 'misia'] as const) {
    it(`a tap on ${cat} picks it; the other wakes a moment later and free play begins`, () => {
      const scene = new Scene(() => 'played');
      scene.start();
      scene.run(2_000);
      scene.tap({ kind: 'cat', cat });
      expect(scene.of('cat-wake')).toEqual([{ kind: 'cat-wake', cat, active: true }]);
      expect(linesAsked(scene)).toEqual(['wake', cat === 'naval' ? 'pick-naval' : 'pick-misia']);
      scene.run(2_000 + WakeTiming.otherWakes - FRAME);
      expect(scene.of('cat-wake')).toHaveLength(1);
      scene.run(2_000 + WakeTiming.otherWakes + FRAME);
      const other = cat === 'naval' ? 'misia' : 'naval';
      expect(scene.of('cat-wake')[1]).toEqual({ kind: 'cat-wake', cat: other, active: false });
      // Free play's taps are its own; the story has moved on.
      expect(scene.story.handlesTap({ kind: 'none' })).toBe(false);
      expect(scene.story.current()).toBe(scene.freePlay);
    });
  }

  it('keeps the pick line until audio starts when the first touch picks the cat', () => {
    // On a touch screen the cat is picked as the finger lands; audio starts
    // only as it lifts, so the first asks find it locked.
    let unlocked = false;
    const heard: string[] = [];
    const scene = new Scene((line) => {
      if (!unlocked) {
        return 'locked';
      }
      heard.push(line);
      return 'played';
    });
    scene.start();
    scene.run(2_000);
    scene.tap({ kind: 'cat', cat: 'misia' });
    scene.run(2_000 + 120);
    // The finger lifts: audio starts, and the pick line is heard.
    unlocked = true;
    scene.run(2_000 + 120 + WakeTiming.lineRetry * 2);
    expect(heard).toEqual(['pick-misia']);
    // Only the opening line, never heard, was dropped at the pick.
    expect(scene.of('hint-cancel')).toHaveLength(1);
  });

  it('gives the pick line up after its wait when audio never starts', () => {
    const scene = new Scene(() => 'locked');
    scene.start();
    scene.tap({ kind: 'cat', cat: 'naval' });
    scene.run(WakeTiming.pickLineGiveUp - WakeTiming.lineRetry);
    const asks = scene.of('narrator-line').filter((effect) => effect.line === 'pick-naval');
    expect(asks.length).toBeGreaterThan(10);
    scene.run(WakeTiming.pickLineGiveUp + WakeTiming.lineRetry * 2);
    const picks = scene.of('narrator-line').filter((effect) => effect.line === 'pick-naval');
    expect(picks.at(-1)?.final).toBe(true);
    expect(scene.story.current()).toBe(scene.freePlay);
  });

  it('keeps the pick line while the sound index is late, and speaks it once it arrives', () => {
    // The index arrives 8 s in; until then, past its short wait, it is
    // pending. Naval is picked at 6 s (review case).
    const heard: string[] = [];
    const scene = new Scene((line) => {
      if (scene.now < 8_000) {
        return scene.now < 5_000 ? 'later' : 'pending';
      }
      heard.push(line);
      return 'played';
    });
    scene.start();
    scene.run(6_000);
    scene.tap({ kind: 'cat', cat: 'naval' });
    // The story does not wait for it: free play begins on time.
    scene.run(6_000 + WakeTiming.otherWakes + FRAME * 2);
    expect(scene.story.current()).toBe(scene.freePlay);
    expect(heard).toEqual([]);
    scene.run(8_000 + WakeTiming.lineRetry * 2);
    expect(heard).toEqual(['pick-naval']);
  });

  it('gives the pick line up after its own wait when the index never arrives', () => {
    const scene = new Scene(() => (scene.now < 5_000 ? 'later' : 'pending'));
    scene.start();
    scene.run(6_000);
    scene.tap({ kind: 'cat', cat: 'naval' });
    scene.run(6_000 + WakeTiming.pickLineGiveUp - WakeTiming.lineRetry);
    const picks = () => scene.of('narrator-line').filter((effect) => effect.line === 'pick-naval');
    expect(picks().length).toBeGreaterThan(10);
    expect(picks().at(-1)?.final).not.toBe(true);
    scene.run(6_000 + WakeTiming.pickLineGiveUp + WakeTiming.lineRetry * 3);
    expect(picks().at(-1)?.final).toBe(true);
    const asked = picks().length;
    scene.run(6_000 + WakeTiming.pickLineGiveUp + 5_000);
    expect(picks()).toHaveLength(asked);
    expect(scene.story.current()).toBe(scene.freePlay);
  });

  it('goes on with its hints while the index is late; the opening line waits for it', () => {
    const scene = new Scene(() => (scene.now < 5_000 ? 'later' : 'pending'));
    scene.start();
    const t = WakeTiming;
    // Two rounds of hints, on time: the late index holds nothing back.
    scene.run(t.firstHint + 2 * t.nextHint + t.hintsAgain + 100);
    expect(scene.of('cat-stir')).toHaveLength(2);
    // The opening line, which may wait for audio, is still asked for and
    // stands for the round's line (one attempt, no second line).
    expect(new Set(scene.of('narrator-line').map((effect) => effect.attempt)).size).toBe(1);
    expect(scene.beat.done(scene.now)).toBe(false);
  });

  it('skips the lines at once in a game without sound (no export, as in CI)', () => {
    const scene = new Scene(() => 'unavailable');
    scene.start();
    // The opening line is asked for once, then never again.
    scene.run(5_000);
    expect(scene.of('narrator-line')).toHaveLength(1);
    scene.tap({ kind: 'cat', cat: 'naval' });
    // The pick line is asked for once and skipped; nothing is dropped late.
    scene.run(5_000 + WakeTiming.otherWakes + FRAME * 2);
    expect(linesAsked(scene)).toEqual(['wake', 'pick-naval']);
    expect(scene.of('narrator-line')).toHaveLength(2);
    expect(scene.story.current()).toBe(scene.freePlay);
  });

  it('counts an n-wake heard earlier in the round as its narrator hint: never twice in a row', () => {
    // Audio is locked until a first tap that wakes nobody, just before the
    // round's narrator step: the opening line starts then.
    let unlocked = false;
    const scene = new Scene(() => (unlocked ? 'played' : 'locked'));
    scene.start();
    const t = WakeTiming;
    scene.run(t.firstHint + 2 * t.nextHint - 1_000);
    unlocked = true;
    scene.tap({ kind: 'none' }, { x: 900, y: 400 });
    scene.run(t.firstHint + 2 * t.nextHint - 1_000 + t.lineRetry + FRAME);
    expect(linesAsked(scene)).toEqual(['wake']);
    // The narrator step comes: the line just heard stands for it.
    scene.run(t.firstHint + 2 * t.nextHint + 2_000);
    expect(linesAsked(scene)).toEqual(['wake']);
    // The next round asks for it again, as usual.
    scene.run(t.firstHint + 4 * t.nextHint + t.hintsAgain + FRAME * 4);
    expect(linesAsked(scene)).toEqual(['wake', 'wake']);
  });

  it('moves nothing on a tap elsewhere: the sleeping cat nearest the finger stirs', () => {
    const scene = new Scene();
    scene.start();
    const nearMisia = { x: PLACES.misia.x + 40, y: PLACES.misia.y };
    scene.tap({ kind: 'prop', prop: 'yarn', point: nearMisia }, nearMisia);
    const nearNaval = { x: PLACES.naval.x - 60, y: PLACES.naval.y - 300 };
    scene.tap({ kind: 'none' }, nearNaval);
    expect(scene.of('cat-stir')).toEqual([
      { kind: 'cat-stir', cat: 'misia' },
      { kind: 'cat-stir', cat: 'naval' },
    ]);
    expect(scene.of('cat-wake')).toEqual([]);
    expect(nearestCat(nearMisia, PLACES)).toBe('misia');
  });

  it('drops the opening line not started yet when a cat is picked; the pick line waits its turn', () => {
    // The opening line is on its way (later) when the child picks Misia.
    const scene = new Scene(() => 'later');
    scene.start();
    scene.run(1_000);
    scene.tap({ kind: 'cat', cat: 'misia' });
    const cancel = scene.log.findIndex(({ effect }) => effect.kind === 'hint-cancel');
    const wake = scene.log.findIndex(({ effect }) => effect.kind === 'cat-wake');
    expect(cancel).toBeGreaterThanOrEqual(0);
    expect(cancel).toBeLessThan(wake);
    // The pick line is asked for again and again (a line still speaking is
    // never cut short), then given up with a last confirm-only ask.
    scene.run(1_000 + WakeTiming.pickLineGiveUp + WakeTiming.lineRetry * 2);
    const picks = scene.of('narrator-line').filter((effect) => effect.line === 'pick-misia');
    expect(picks.length).toBeGreaterThan(10);
    expect(picks.at(-1)?.final).toBe(true);
    expect(scene.of('hint-cancel')).toHaveLength(2);
    expect(scene.story.current()).toBe(scene.freePlay);
  });

  it("starts free play's clocks when free play begins, not when the room opens", () => {
    const scene = new Scene(() => 'played');
    scene.start();
    scene.run(30_000);
    scene.tap({ kind: 'cat', cat: 'naval' });
    const began = scene.now;
    scene.run(began + WakeTiming.otherWakes + FRAME);
    // A minute after the room opened: free play has not had its minute yet.
    scene.run(began + HELENKA_AT_LATEST_MS - 1_000);
    expect(scene.freePlay.done(scene.now)).toBe(false);
    scene.run(began + WakeTiming.otherWakes + HELENKA_AT_LATEST_MS + FRAME);
    expect(scene.freePlay.done(scene.now)).toBe(true);
  });

  it('never lets a pick line still asked for hold the story back', () => {
    // The pick line takes its time (later until given up), yet free play is
    // the story's beat as soon as both cats are awake, and counts from then.
    const scene = new Scene(() => 'later');
    scene.start();
    for (let i = 0; i < INTERACTIONS_BEFORE_HELENKA; i++) {
      scene.story.notice('yarn', scene.now + i * 5_000);
    }
    scene.tap({ kind: 'cat', cat: 'naval' });
    scene.run(WakeTiming.otherWakes + FRAME);
    expect(scene.story.current()).toBe(scene.freePlay);
    expect(scene.freePlay.done(scene.now)).toBe(false);
    for (let i = 0; i < INTERACTIONS_BEFORE_HELENKA; i++) {
      scene.story.notice('cup', scene.now + i * 5_000);
    }
    expect(scene.freePlay.done(scene.now)).toBe(true);
    // Free play is over: the pick line still asked for is dropped, so it
    // cannot meet a later scene's lines.
    const cancels = scene.of('hint-cancel').length;
    scene.run(WakeTiming.otherWakes + FRAME * 3);
    expect(scene.of('hint-cancel')).toHaveLength(cancels + 1);
    const asks = scene.of('narrator-line').length;
    scene.run(WakeTiming.otherWakes + 5_000);
    expect(scene.of('narrator-line')).toHaveLength(asks);
  });

  it('wakes the other cat at once when it is tapped in the moment before it wakes', () => {
    const scene = new Scene(() => 'played');
    scene.start();
    scene.tap({ kind: 'cat', cat: 'misia' });
    scene.run(200);
    scene.tap({ kind: 'cat', cat: 'naval' });
    expect(scene.of('cat-wake')).toEqual([
      { kind: 'cat-wake', cat: 'misia', active: true },
      { kind: 'cat-wake', cat: 'naval', active: false },
    ]);
    scene.run(3_000);
    expect(scene.of('cat-wake')).toHaveLength(2);
  });
});

describe('the narrator machinery under the wake-up', () => {
  it('never lets the pick line start over a line still speaking', () => {
    // The sound module's own rules (NarratorRequests): the channel busy with
    // the opening line answers later, so the pick line starts only after it.
    const requests = new NarratorRequests();
    const channel = { starts: 0, busy: false };
    const played: string[] = [];
    const scene = new Scene((line, final) => {
      const result = requests.attempt(
        channel,
        channel.busy ? 'later' : 'now',
        attemptOf(line),
        final,
      );
      if (result.play) {
        played.push(line);
        channel.starts += 1;
        channel.busy = true;
      }
      return result.answer;
    });
    const attempts = new Map<string, number>();
    const attemptOf = (line: string): number => {
      attempts.set(line, attempts.get(line) ?? attempts.size + 1);
      return attempts.get(line) ?? 0;
    };
    scene.start();
    scene.run(1_000);
    expect(played).toEqual(['wake']);
    scene.tap({ kind: 'cat', cat: 'naval' });
    scene.run(3_000);
    // Still speaking: nothing new started.
    expect(played).toEqual(['wake']);
    channel.busy = false;
    scene.run(3_000 + WakeTiming.lineRetry * 2);
    expect(played).toEqual(['wake', 'pick-naval']);
  });
});

/** The cat that answers when `stirs` stirred. */
const answerer = (stirs: CatName): CatName => (stirs === 'naval' ? 'misia' : 'naval');

describe('who stirs and who answers (stirrer)', () => {
  const left = { x: 700, y: 760 };
  const right = { x: 1040, y: 730 };

  it('lets the cat whose head lies towards the other answer in every round', () => {
    // Naval on the left facing right looks at Misia; Misia, facing right too, away.
    const places = { naval: left, misia: right };
    for (const round of [0, 1, 2]) {
      expect(answerer(stirrer(round, places, { naval: 1, misia: 1 }))).toBe('naval');
      expect(answerer(stirrer(round, places, { naval: -1, misia: -1 }))).toBe('misia');
    }
  });

  it('takes turns when both or neither look towards the other', () => {
    const places = { naval: left, misia: right };
    for (const facing of [
      { naval: 1, misia: -1 },
      { naval: -1, misia: 1 },
    ] as const) {
      expect([0, 1].map((round) => stirrer(round, places, facing))).toEqual(['naval', 'misia']);
    }
  });
});

describe('the pick line when the child switches cats', () => {
  it('drops a pick line not started yet that would name the other cat', () => {
    // The opening line still speaks (the channel busy): the pick line waits.
    const asked: string[] = [];
    const scene = new Scene((line, final) => {
      asked.push(`${line}${final ? ' final' : ''}`);
      return line === 'wake' ? 'played' : 'later';
    });
    scene.start();
    scene.tap({ kind: 'cat', cat: 'naval' });
    scene.run(WakeTiming.otherWakes + FRAME);
    expect(scene.story.current()).toBe(scene.freePlay);
    // In free play the child taps Misia: she is the child's cat now.
    scene.report({ kind: 'active-cat', cat: 'misia' });
    expect(scene.of('hint-cancel')).toHaveLength(1);
    const after = asked.length;
    scene.run(WakeTiming.otherWakes + 5_000);
    // Never asked for again, and the story has moved on.
    expect(asked.length).toBe(after);
    expect(scene.story.current()).toBe(scene.freePlay);
  });

  it('keeps the pick line when the child taps the cat it names', () => {
    const scene = new Scene((line) => (line === 'wake' ? 'played' : 'later'));
    scene.start();
    scene.tap({ kind: 'cat', cat: 'misia' });
    scene.run(WakeTiming.otherWakes + FRAME);
    scene.report({ kind: 'active-cat', cat: 'misia' });
    expect(scene.of('hint-cancel')).toEqual([]);
    // Still asked for, in free play.
    const asks = scene.of('narrator-line').length;
    scene.run(WakeTiming.otherWakes + 2_000);
    expect(scene.of('narrator-line').length).toBeGreaterThan(asks);
  });
});

describe('the second hint step (the other cat answers)', () => {
  it('counts only once the scene reports the answer began: asked again until then', () => {
    // The cat is still busy with a twitch from a tap for the first asks.
    let asks = 0;
    const scene = new Scene(
      () => 'played',
      () => {
        asks += 1;
        return asks > 2;
      },
    );
    scene.start();
    const t = WakeTiming;
    scene.run(t.firstHint + t.nextHint + FRAME);
    expect(scene.of('cat-answer')).toHaveLength(1);
    // Not begun yet: no narrator step, the answer is asked for again.
    scene.run(t.firstHint + t.nextHint + 2 * t.lineRetry + FRAME * 3);
    expect(scene.of('cat-answer')).toHaveLength(3);
    // Begun at the third ask: the narrator follows nextHint after that.
    const begun = scene.timesOf('cat-answer')[2] ?? NaN;
    scene.run(begun + t.nextHint - FRAME);
    expect(linesAsked(scene)).toEqual(['wake']);
    scene.run(begun + t.nextHint + FRAME);
    expect(linesAsked(scene)).toEqual(['wake', 'wake']);
    expect(scene.of('cat-answer')).toHaveLength(3);
  });

  it('gives the answer up after a while, so the hints never stall', () => {
    const scene = new Scene(
      () => 'played',
      () => false,
    );
    scene.start();
    const t = WakeTiming;
    scene.run(t.firstHint + t.nextHint + t.answerGiveUp + t.lineRetry + t.nextHint + FRAME * 4);
    expect(linesAsked(scene)).toEqual(['wake', 'wake']);
  });
});
