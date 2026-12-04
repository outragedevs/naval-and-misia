import { describe, expect, it } from 'vitest';
import { RIGS, type CatName } from './art';
import { startPosition, type Point, type TapResult } from './play';
import {
  FreePlayBeat,
  HELENKA_AT_LATEST_MS,
  FREE_PLAY_STRETCH,
  INTERACTIONS_BEFORE_HELENKA,
  Story,
  type StoryEffect,
  type StoryReport,
} from './story';
import {
  dropsGreeting,
  holdsTouch,
  keepsGreeting,
  soundAtTouch,
  longestWait,
  nearestCat,
  shortestWait,
  WakeBeat,
  SELF_START_CAT,
  stirrer,
  WakeTiming,
} from './wake';
import { latestEnd, NO_TAP_REST } from './session';
import { NARRATOR_FILE_WAIT } from '../sound/narrator-wait';
import { NarratorRequests, type LineAvailability } from '../sound/availability';

const FRAME = 16;
const PLACES: Readonly<Record<CatName, Point>> = {
  naval: startPosition('naval', RIGS.naval),
  misia: startPosition('misia', RIGS.misia),
};

type Answer = 'played' | 'later' | 'locked' | 'pending' | 'unavailable';

/**
 * Sound as the story meets it, after the sound module's own rules
 * (NarratorRequests in src/sound/availability.ts): `never` (no sound in this
 * game), `locked` (no touch yet), `loading` (unlocked, the index briefly on
 * its way), `pending` (the index late) or `ready`. A line asked for starts
 * `fileDelay` ms later and speaks for its length; a file that takes
 * NARRATOR_FILE_WAIT or longer is dropped by the engine, unheard.
 */
class FakeSound {
  /** As above; `broken`: the greeting's file failed to download (the sound module says never). */
  state: 'never' | 'broken' | 'locked' | 'loading' | 'pending' | 'ready';
  fileDelay = 200;
  /** The press now being handled set audio starting (a mouse press; reset after each tap). */
  startedByTouch = false;
  /** A file delay of its own for some lines (Infinity: the file never comes). */
  readonly fileDelays: Partial<Record<string, number>> = {};
  readonly lengths: Readonly<Record<string, number>> = {
    wake: 3_800,
    'pick-naval': 3_200,
    'pick-misia': 2_900,
  };
  /** Every line that really started, and when. */
  readonly started: { readonly line: string; readonly at: number }[] = [];
  /** Every line that ended (spoke to its end), and when. */
  readonly ended: { readonly line: string; readonly at: number }[] = [];
  readonly channel = { starts: 0, busy: false };
  private readonly requests = new NarratorRequests();
  private playing:
    | { readonly line: string; readonly askedAt: number; startAt: number; begun: boolean }
    | undefined;
  private now = 0;

  constructor(state: FakeSound['state']) {
    this.state = state;
  }

  /** Play time passes. */
  tick(now: number): void {
    this.now = now;
    const playing = this.playing;
    if (!playing) {
      return;
    }
    if (!playing.begun && playing.startAt >= playing.askedAt + NARRATOR_FILE_WAIT) {
      if (now >= playing.askedAt + NARRATOR_FILE_WAIT) {
        // The engine drops a file that takes too long: nothing was heard.
        this.playing = undefined;
        this.channel.busy = false;
      }
      return;
    }
    if (!playing.begun && now >= playing.startAt) {
      playing.begun = true;
      this.channel.starts += 1;
      this.started.push({ line: playing.line, at: now });
    }
    if (playing.begun && now >= playing.startAt + (this.lengths[playing.line] ?? 0)) {
      this.ended.push({ line: playing.line, at: now });
      this.playing = undefined;
      this.channel.busy = false;
    }
  }

  /** Whether a line can be heard now (sound.ts narratorAvailability). */
  availability(): LineAvailability {
    if (this.state === 'never' || this.state === 'broken') {
      return 'never';
    }
    if (this.state === 'locked' || this.state === 'pending') {
      return this.state;
    }
    return this.state === 'loading' || this.channel.busy ? 'later' : 'now';
  }

  /** One ask of the story (sound.ts narratorHints). */
  answer(line: string, attempt: number, final: boolean): Answer {
    const result = this.requests.attempt(this.channel, this.availability(), attempt, final);
    if (result.play) {
      this.channel.busy = true;
      const delay = this.fileDelays[line] ?? this.fileDelay;
      this.playing = { line, askedAt: this.now, startAt: this.now + delay, begun: false };
    }
    return result.answer;
  }

  /** A `hint-cancel` (sound.ts narratorCancel): a line not started yet is dropped. */
  cancel(): void {
    if (this.requests.cancel(this.channel)) {
      this.playing = undefined;
      this.channel.busy = false;
    }
  }

  /** When `line` started, if it did. */
  startOf(line: string): number | undefined {
    return this.started.find((each) => each.line === line)?.at;
  }

  /** When `line` ended, if it did. */
  endOf(line: string): number | undefined {
    return this.ended.find((each) => each.line === line)?.at;
  }
}

/**
 * A scene for the beat: carries out its effects as plain records and
 * answers every narrator ask with `answer(line, final)` at once, as the room
 * scene does (it reports `line-answer` from inside carrying the effect out).
 */
class Scene {
  readonly freePlay = new FreePlayBeat();
  readonly beat: WakeBeat;
  readonly story: Story;
  /** Everything carried out, with the time. */
  readonly log: { readonly at: number; readonly effect: StoryEffect }[] = [];
  now = 0;

  constructor(
    private readonly answer: (line: string, final: boolean, attempt: number) => Answer = () =>
      'later',
    /** Whether the scene can begin a cat's answer now (it reports `cat-answered`). */
    private readonly answers: (cat: CatName) => boolean = () => true,
    /**
     * Sound after the sound module's rules, answering every ask instead of
     * `answer`, and telling the beat how sound stands at a touch.
     */
    readonly sound?: FakeSound,
  ) {
    this.beat = new WakeBeat(PLACES, this.freePlay, undefined, () =>
      sound
        ? { availability: sound.availability(), startedByTouch: sound.startedByTouch }
        : undefined,
    );
    this.story = new Story([this.beat, this.freePlay]);
  }

  /** A scene whose asks `sound` answers. */
  static hearing(sound: FakeSound): Scene {
    return new Scene(
      (line, final, attempt) => sound.answer(line, attempt, final),
      () => true,
      sound,
    );
  }

  start(): void {
    this.apply(this.story.start(this.now));
  }

  /** Lets play time run to `until`, frame by frame. */
  run(until: number): void {
    while (this.now + FRAME <= until) {
      this.now += FRAME;
      this.sound?.tick(this.now);
      this.apply(this.story.update(this.now));
    }
  }

  tap(result: TapResult, at?: Point): void {
    this.apply(this.story.tap(result, this.now, at));
    // The next tap is another press.
    if (this.sound) {
      this.sound.startedByTouch = false;
    }
  }

  report(event: StoryReport): void {
    this.apply(this.story.report(event, this.now));
  }

  private apply(effects: readonly StoryEffect[]): void {
    for (const effect of effects) {
      this.log.push({ at: this.now, effect });
      if (effect.kind === 'narrator-line') {
        const answer = this.answer(effect.line, effect.final === true, effect.attempt);
        this.report({ kind: 'line-answer', attempt: effect.attempt, answer });
      }
      if (effect.kind === 'hint-cancel') {
        this.sound?.cancel();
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
      // The session's gate comes first: slow lines never hold the scene past it.
      Math.min(longestWait() - slack, latestEnd(NO_TAP_REST.afterWakeWait)),
      Math.min(longestWait(), latestEnd(NO_TAP_REST.afterWakeWait) + FRAME),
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

  it('keeps the greeting, then the pick line, until audio starts when the held touch did not start it', () => {
    // The first touch is held for the greeting, but audio stays locked (it
    // starts only as a finger lifts): the next touch on a cat picks it, and
    // both lines wait for audio.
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
    expect(scene.of('cat-wake')).toEqual([]);
    scene.tap({ kind: 'cat', cat: 'misia' });
    expect(scene.of('cat-wake')).toEqual([{ kind: 'cat-wake', cat: 'misia', active: true }]);
    scene.run(2_000 + 120);
    // The finger lifts: audio starts; the greeting is heard, then the pick line.
    unlocked = true;
    scene.run(2_000 + 120 + WakeTiming.lineRetry * 2);
    expect(heard).toEqual(['wake', 'pick-misia']);
    expect(scene.of('hint-cancel')).toEqual([]);
  });

  it('gives the greeting, then the pick line, up after their waits when audio never starts', () => {
    const scene = new Scene(() => 'locked');
    scene.start();
    // Held for the greeting; the next touch picks (no dead end).
    scene.tap({ kind: 'cat', cat: 'naval' });
    scene.tap({ kind: 'cat', cat: 'naval' });
    expect(scene.of('cat-wake')).toHaveLength(1);
    const picks = () => scene.of('narrator-line').filter((effect) => effect.line === 'pick-naval');
    // The greeting waits its own time; the pick line is asked for after it.
    scene.run(WakeTiming.greetingGiveUp - WakeTiming.lineRetry);
    expect(picks()).toEqual([]);
    scene.run(WakeTiming.greetingGiveUp + WakeTiming.lineRetry * 2);
    const givenUp = scene.timesOf('hint-cancel')[0] ?? NaN;
    expect(givenUp).toBeLessThanOrEqual(WakeTiming.greetingGiveUp + WakeTiming.lineRetry * 2);
    expect(picks().length).toBeGreaterThan(0);
    scene.run(givenUp + WakeTiming.pickLineGiveUp - WakeTiming.lineRetry);
    expect(picks().length).toBeGreaterThan(10);
    expect(picks().at(-1)?.final).not.toBe(true);
    scene.run(givenUp + WakeTiming.pickLineGiveUp + WakeTiming.lineRetry * 2);
    expect(picks().at(-1)?.final).toBe(true);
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

  it('keeps the opening line on its way when a cat is picked; the pick line waits its turn', () => {
    // Sound runs and the opening line is on its way (later) when the child
    // picks Misia: it is not dropped but gets its own wait, and the pick
    // line is asked for once it is over.
    const scene = new Scene(() => 'later');
    scene.start();
    scene.run(1_000);
    scene.tap({ kind: 'cat', cat: 'misia' });
    expect(scene.of('cat-wake')).toEqual([{ kind: 'cat-wake', cat: 'misia', active: true }]);
    expect(scene.of('hint-cancel')).toEqual([]);
    const picks = () => scene.of('narrator-line').filter((effect) => effect.line === 'pick-misia');
    scene.run(1_000 + WakeTiming.greetingGiveUp - WakeTiming.lineRetry);
    expect(picks()).toEqual([]);
    // Given up (never heard): dropped, and the pick line asked for at once.
    scene.run(1_000 + WakeTiming.greetingGiveUp + WakeTiming.lineRetry * 2);
    expect(scene.of('hint-cancel')).toHaveLength(1);
    const givenUp = scene.timesOf('hint-cancel')[0] ?? NaN;
    expect(scene.timesOf('narrator-line').find((at) => at >= givenUp)).toBe(givenUp);
    // The pick line is asked for again and again (a line still speaking is
    // never cut short), then given up with a last confirm-only ask.
    scene.run(givenUp + WakeTiming.pickLineGiveUp + WakeTiming.lineRetry * 2);
    expect(picks().length).toBeGreaterThan(10);
    expect(picks().at(-1)?.final).toBe(true);
    expect(scene.of('hint-cancel')).toHaveLength(2);
    expect(scene.story.current()).toBe(scene.freePlay);
  });

  it('drops the opening line at a pick while audio is still locked or the index is late', () => {
    for (const answer of ['locked', 'pending'] as const) {
      const scene = new Scene(() => answer);
      scene.start();
      scene.run(1_000);
      // The self-start's pick, or a tap after a held touch's greeting was
      // given up, finds the opening line asked for: dropped, pick line asked.
      if (answer === 'locked') {
        scene.tap({ kind: 'none' }, { x: 900, y: 400 });
        scene.run(1_000 + WakeTiming.greetingGiveUp + WakeTiming.lineRetry * 2);
      }
      const cancels = scene.of('hint-cancel').length;
      // The held touch's greeting was given up (dropped) in its wait.
      expect(cancels).toBe(answer === 'locked' ? 1 : 0);
      scene.tap({ kind: 'cat', cat: 'naval' });
      expect(scene.of('cat-wake')).toHaveLength(1);
      expect(scene.of('narrator-line').at(-1)?.line).toBe('pick-naval');
      // Only an opening line still asked for is dropped at the pick.
      expect(scene.of('hint-cancel').length).toBe(answer === 'pending' ? cancels + 1 : cancels);
    }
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

  it('begins free play while its pick line waits and lets the entrance through when it gives up', () => {
    // The pick line takes its time (later until given up), yet free play is
    // the story's beat as soon as both cats are awake, and counts from then.
    const scene = new Scene((line) => (line === 'wake' ? 'unavailable' : 'later'));
    scene.start();
    for (let i = 0; i < INTERACTIONS_BEFORE_HELENKA; i++) {
      scene.story.notice('yarn', scene.now + i * 5_000);
    }
    scene.tap({ kind: 'cat', cat: 'naval' });
    scene.run(WakeTiming.otherWakes + FRAME);
    expect(scene.story.current()).toBe(scene.freePlay);
    expect(scene.freePlay.done(scene.now)).toBe(false);
    for (const thing of ['cup', 'box', 'sill'] as const) {
      scene.story.notice(thing, scene.now);
    }
    // At the usual moment for the entrance the voice still has time to start.
    const cancels = scene.of('hint-cancel').length;
    scene.run(scene.now + FREE_PLAY_STRETCH.quiet + FRAME);
    expect(scene.freePlay.done(scene.now)).toBe(false);
    expect(scene.of('hint-cancel')).toHaveLength(cancels);
    scene.run(WakeTiming.pickLineGiveUp + WakeTiming.lineRetry + FRAME);
    expect(scene.freePlay.done(scene.now)).toBe(true);
    expect(scene.of('hint-cancel')).toHaveLength(cancels + 1);
    const asks = scene.of('narrator-line').length;
    scene.run(scene.now + 5_000);
    expect(scene.of('narrator-line')).toHaveLength(asks);
  });

  it('does not use a pending pick line to extend the session gate', () => {
    const scene = new Scene((line) => (line === 'wake' ? 'unavailable' : 'later'));
    const gate = latestEnd(FREE_PLAY_STRETCH.rest);
    scene.now = gate - 500;
    scene.start();
    scene.tap({ kind: 'cat', cat: 'naval' });
    scene.tap({ kind: 'cat', cat: 'misia' });
    scene.run(gate - FRAME);
    expect(scene.freePlay.done(scene.now)).toBe(false);
    expect(scene.of('hint-cancel')).toHaveLength(0);
    scene.run(gate + FRAME);
    expect(scene.freePlay.done(scene.now)).toBe(true);
    expect(scene.of('hint-cancel')).toHaveLength(1);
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

  it('drops a pick line still waiting behind the greeting that would name the other cat', () => {
    const sound = new FakeSound('ready');
    sound.fileDelays.wake = 3_000;
    const scene = Scene.hearing(sound);
    scene.start();
    scene.tap({ kind: 'cat', cat: 'naval' });
    scene.run(WakeTiming.otherWakes + FRAME);
    expect(scene.story.current()).toBe(scene.freePlay);
    scene.report({ kind: 'active-cat', cat: 'misia' });
    // The greeting on its way is left alone; the pick line is never asked.
    expect(scene.of('hint-cancel')).toEqual([]);
    scene.run(12_000);
    expect(sound.started.map((each) => each.line)).toEqual(['wake']);
    expect(linesAsked(scene)).toEqual(['wake']);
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

/** Where a touch on the floor lands: nearer Misia's place than Naval's. */
const FLOOR_NEAR_MISIA = { x: PLACES.misia.x + 40, y: PLACES.misia.y + 60 };

/** The first touch of a table row: on sleeping Naval, or on the floor near Misia. */
function firstTouch(scene: Scene, on: 'cat' | 'elsewhere'): void {
  if (on === 'cat') {
    scene.tap({ kind: 'cat', cat: 'naval' }, PLACES.naval);
  } else {
    scene.tap({ kind: 'floor', point: FLOOR_NEAR_MISIA }, FLOOR_NEAR_MISIA);
  }
}

/** Taps sleeping Naval unless a cat was picked already. */
function tapNavalUnlessPicked(scene: Scene): void {
  if (scene.of('cat-wake').length === 0) {
    scene.tap({ kind: 'cat', cat: 'naval' }, PLACES.naval);
  }
}

describe('the first touch and the greeting (holdsTouch, keepsGreeting)', () => {
  it('holds the first touch only while sound exists but is still locked, once per room', () => {
    expect(holdsTouch('open', 'locked')).toBe(true);
    // Decided already: held once, or dropped for good.
    expect(holdsTouch('held', 'locked')).toBe(false);
    expect(holdsTouch('dropped', 'locked')).toBe(false);
    for (const current of ['never', 'pending', 'later', 'now', undefined] as const) {
      expect(holdsTouch('open', current)).toBe(false);
    }
    // The press that has just set audio starting (sound runs or comes).
    expect(holdsTouch('open', 'now', true)).toBe(true);
    expect(holdsTouch('open', 'later', true)).toBe(true);
    expect(holdsTouch('held', 'now', true)).toBe(false);
    expect(holdsTouch('dropped', 'now', true)).toBe(false);
    for (const current of ['never', 'pending'] as const) {
      expect(holdsTouch('open', current, true)).toBe(false);
    }
  });

  it('keeps a greeting asked for at a pick only after a held touch, or while it is on its way', () => {
    // By sound as it stands at the pick, never by an older answer.
    for (const decision of ['open', 'held', 'dropped'] as const) {
      expect(keepsGreeting(true, decision, 'now')).toBe(true);
      expect(keepsGreeting(true, decision, 'later')).toBe(true);
      expect(keepsGreeting(true, decision, 'never')).toBe(false);
    }
    // Still locked, or the index late: kept only after a held touch, as
    // the held greeting waits for both within its own wait.
    for (const current of ['locked', 'pending'] as const) {
      expect(keepsGreeting(true, 'held', current)).toBe(true);
      expect(keepsGreeting(true, 'open', current)).toBe(false);
      expect(keepsGreeting(true, 'dropped', current)).toBe(false);
    }
    expect(keepsGreeting(false, 'held', 'later')).toBe(false);
  });

  // The table of docs/scenario-preview-1.md section 0: sound when the first
  // touch comes × where it lands. Each row checks what that touch does and
  // which lines really start, and when.
  for (const on of ['cat', 'elsewhere'] as const) {
    it(`no sound at all, first touch ${on}: a cat tap picks at once, every line skipped`, () => {
      const sound = new FakeSound('never');
      const scene = Scene.hearing(sound);
      scene.start();
      scene.run(1_000);
      firstTouch(scene, on);
      expect(scene.of('cat-stir')).toEqual(
        on === 'cat' ? [] : [{ kind: 'cat-stir', cat: 'misia' }],
      );
      expect(scene.of('cat-wake')).toHaveLength(on === 'cat' ? 1 : 0);
      tapNavalUnlessPicked(scene);
      expect(scene.of('cat-wake')).toEqual([{ kind: 'cat-wake', cat: 'naval', active: true }]);
      expect(scene.beat.progress().held).toBe(false);
      scene.run(1_000 + WakeTiming.otherWakes + FRAME * 2);
      expect(scene.story.current()).toBe(scene.freePlay);
      expect(sound.started).toEqual([]);
      expect(linesAsked(scene)).toEqual(['wake', 'pick-naval']);
    });

    it(`sound locked, first touch ${on}: held, the greeting starts, a cat tap then picks`, () => {
      const sound = new FakeSound('locked');
      const scene = Scene.hearing(sound);
      scene.start();
      scene.run(1_000);
      firstTouch(scene, on);
      // Nobody is picked; the cat under (or nearest) the finger stirs.
      expect(scene.of('cat-wake')).toEqual([]);
      expect(scene.of('cat-stir')).toEqual([
        { kind: 'cat-stir', cat: on === 'cat' ? 'naval' : 'misia' },
      ]);
      expect(scene.beat.progress().held).toBe(true);
      // The finger lifts: audio starts, and the greeting with it.
      scene.run(1_100);
      sound.state = 'ready';
      scene.run(2_000);
      const greeting = sound.startOf('wake') ?? NaN;
      expect(greeting).toBeLessThanOrEqual(1_100 + WakeTiming.lineRetry + sound.fileDelay + FRAME);
      // A tap on Misia while the greeting speaks picks her at once; her pick
      // line follows the greeting.
      scene.tap({ kind: 'cat', cat: 'misia' });
      expect(scene.of('cat-wake')).toEqual([{ kind: 'cat-wake', cat: 'misia', active: true }]);
      scene.run(8_000);
      const ended = sound.endOf('wake') ?? NaN;
      expect(ended - greeting).toBeGreaterThanOrEqual((sound.lengths.wake ?? 0) - FRAME);
      const pick = sound.startOf('pick-misia') ?? NaN;
      expect(pick).toBeGreaterThanOrEqual(ended);
      expect(pick).toBeLessThanOrEqual(ended + WakeTiming.lineRetry + sound.fileDelay + FRAME);
      expect(sound.started.map((each) => each.line)).toEqual(['wake', 'pick-misia']);
    });

    it(`index late, first touch ${on}: not held, a cat tap picks at once`, () => {
      const sound = new FakeSound('pending');
      const scene = Scene.hearing(sound);
      scene.start();
      scene.run(6_000);
      firstTouch(scene, on);
      expect(scene.of('cat-stir')).toEqual(
        on === 'cat' ? [] : [{ kind: 'cat-stir', cat: 'misia' }],
      );
      expect(scene.of('cat-wake')).toHaveLength(on === 'cat' ? 1 : 0);
      tapNavalUnlessPicked(scene);
      expect(scene.of('cat-wake')).toEqual([{ kind: 'cat-wake', cat: 'naval', active: true }]);
      expect(scene.beat.progress().held).toBe(false);
      // The greeting, which could not start soon, is dropped; the pick line
      // waits for the index and is heard when it arrives.
      expect(scene.of('hint-cancel')).toHaveLength(1);
      scene.run(8_000);
      sound.state = 'ready';
      scene.run(12_000);
      expect(sound.started.map((each) => each.line)).toEqual(['pick-naval']);
    });

    it(`sound already running (the room restarts), first touch ${on}: the greeting plays at the start`, () => {
      const sound = new FakeSound('ready');
      const scene = Scene.hearing(sound);
      scene.start();
      scene.run(1_000);
      expect(sound.startOf('wake')).toBeLessThanOrEqual(sound.fileDelay + FRAME);
      firstTouch(scene, on);
      expect(scene.beat.progress().held).toBe(false);
      expect(scene.of('cat-stir')).toEqual(
        on === 'cat' ? [] : [{ kind: 'cat-stir', cat: 'misia' }],
      );
      tapNavalUnlessPicked(scene);
      expect(scene.of('cat-wake')).toEqual([{ kind: 'cat-wake', cat: 'naval', active: true }]);
      scene.run(10_000);
      expect(sound.started.map((each) => each.line)).toEqual(['wake', 'pick-naval']);
      expect(sound.startOf('pick-naval')).toBeGreaterThanOrEqual(sound.endOf('wake') ?? Infinity);
    });
  }

  // The greeting when the next tap, on a cat, comes after a held touch.
  it('greeting not started yet: the cat is picked at once, the greeting is heard, then the pick line', () => {
    const sound = new FakeSound('locked');
    sound.fileDelay = 2_000;
    const scene = Scene.hearing(sound);
    scene.start();
    scene.run(1_000);
    firstTouch(scene, 'cat');
    scene.run(1_100);
    sound.state = 'ready';
    scene.run(1_400);
    expect(sound.started).toEqual([]);
    scene.tap({ kind: 'cat', cat: 'naval' });
    expect(scene.of('cat-wake')).toEqual([{ kind: 'cat-wake', cat: 'naval', active: true }]);
    scene.run(12_000);
    expect(sound.started.map((each) => each.line)).toEqual(['wake', 'pick-naval']);
    expect(sound.startOf('pick-naval')).toBeGreaterThanOrEqual(sound.endOf('wake') ?? Infinity);
    expect(scene.of('hint-cancel')).toEqual([]);
  });

  it('a double tap on a cat as the first touch: the second picks, the greeting still comes first', () => {
    // The second touch comes before any new ask: the story still knows
    // sound only as locked, yet the touch was held already.
    const sound = new FakeSound('locked');
    const scene = Scene.hearing(sound);
    scene.start();
    scene.run(1_000);
    firstTouch(scene, 'cat');
    firstTouch(scene, 'cat');
    expect(scene.of('cat-wake')).toEqual([{ kind: 'cat-wake', cat: 'naval', active: true }]);
    scene.run(1_100);
    sound.state = 'ready';
    scene.run(10_000);
    expect(sound.started.map((each) => each.line)).toEqual(['wake', 'pick-naval']);
  });

  it('greeting ended: the cat is picked and its pick line starts at once', () => {
    const sound = new FakeSound('locked');
    const scene = Scene.hearing(sound);
    scene.start();
    scene.run(1_000);
    firstTouch(scene, 'elsewhere');
    sound.state = 'ready';
    scene.run(6_000);
    const ended = sound.endOf('wake') ?? NaN;
    expect(ended).toBeLessThan(6_000);
    scene.tap({ kind: 'cat', cat: 'misia' });
    scene.run(7_000);
    expect(sound.startOf('pick-misia')).toBeLessThanOrEqual(6_000 + sound.fileDelay + FRAME);
  });

  it('greeting failed (its file never comes): given up in its wait, the pick line follows', () => {
    const sound = new FakeSound('locked');
    sound.fileDelays.wake = Infinity;
    const scene = Scene.hearing(sound);
    scene.start();
    scene.run(1_000);
    firstTouch(scene, 'cat');
    sound.state = 'ready';
    scene.run(2_000);
    scene.tap({ kind: 'cat', cat: 'misia' });
    expect(scene.of('cat-wake')).toHaveLength(1);
    scene.run(1_000 + WakeTiming.greetingGiveUp + WakeTiming.lineRetry * 2);
    expect(scene.of('hint-cancel')).toHaveLength(1);
    // The pick line is heard; the greeting never.
    scene.run(1_000 + WakeTiming.greetingGiveUp + 3_000);
    expect(sound.started.map((each) => each.line)).toEqual(['pick-misia']);
  });

  it('a very early touch, before the index has arrived: held, the greeting starts once it does', () => {
    // Locked with the index on its way (not late yet): the touch is held and
    // unlocks audio; the index arrives 3 s later.
    const sound = new FakeSound('locked');
    const scene = Scene.hearing(sound);
    scene.start();
    scene.run(200);
    firstTouch(scene, 'cat');
    expect(scene.of('cat-wake')).toEqual([]);
    scene.run(300);
    sound.state = 'loading';
    scene.run(3_200);
    expect(sound.started).toEqual([]);
    sound.state = 'ready';
    scene.run(4_200);
    expect(sound.startOf('wake')).toBeLessThanOrEqual(
      3_200 + WakeTiming.lineRetry + sound.fileDelay + FRAME,
    );
    scene.tap({ kind: 'cat', cat: 'naval' });
    scene.run(12_000);
    expect(sound.started.map((each) => each.line)).toEqual(['wake', 'pick-naval']);
  });

  it('holds a touch again only when the room starts afresh', () => {
    const sound = new FakeSound('locked');
    const scene = Scene.hearing(sound);
    scene.start();
    firstTouch(scene, 'elsewhere');
    expect(scene.beat.progress().held).toBe(true);
    firstTouch(scene, 'elsewhere');
    expect(scene.of('cat-stir')).toHaveLength(2);
    // The room starts again (audio still locked, say): a new first touch.
    scene.start();
    expect(scene.beat.progress().held).toBe(false);
    firstTouch(scene, 'cat');
    expect(scene.of('cat-wake')).toEqual([]);
    expect(scene.beat.progress().held).toBe(true);
  });

  it('keeps the self-start and its hints as they were after a held touch', () => {
    // The held touch's greeting is heard; no further tap: the hints go on
    // (that greeting stands for the first round's line) and Naval wakes by
    // himself after the rounds.
    const sound = new FakeSound('locked');
    const scene = Scene.hearing(sound);
    scene.start();
    scene.run(1_000);
    firstTouch(scene, 'elsewhere');
    sound.state = 'ready';
    scene.run(longestWait() + FRAME * 4);
    expect(scene.of('cat-wake')[0]).toEqual({ kind: 'cat-wake', cat: 'naval', active: true });
    expect(scene.of('cat-stir').length).toBeGreaterThanOrEqual(3);
    // Heard once from the touch, then once in each round's line, as before.
    expect(sound.started.filter((each) => each.line === 'wake')).toHaveLength(
      1 + WakeTiming.hintRounds,
    );
  });

  it('leaves room in the pick line wait for the greeting to start late and speak', () => {
    // A pick line waiting behind the greeting counts its own wait from when
    // the greeting is over; still, when the greeting starts as late as it
    // may, a line of up to 5 s fits in the pick line's wait.
    expect(WakeTiming.greetingGiveUp).toBe(NARRATOR_FILE_WAIT);
    expect(WakeTiming.pickLineGiveUp - WakeTiming.lineRetry * 2).toBeGreaterThanOrEqual(5_000);
  });
});

describe('sound that changes between two asks: the touch goes by sound as it stands then', () => {
  // The story asks every 500 ms; the last answer was `locked`. Between two
  // asks sound changes, and a touch comes before the next ask.
  for (const [name, state, heardLater] of [
    ['the index request failed', 'never', []],
    ["the greeting's file failed to download", 'broken', []],
    ['the index is late now', 'pending', ['pick-naval']],
  ] as const) {
    it(`${name}: the first tap on a cat picks it at once`, () => {
      const sound = new FakeSound('locked');
      const scene = Scene.hearing(sound);
      scene.start();
      scene.run(1_000);
      sound.state = state;
      scene.tap({ kind: 'cat', cat: 'naval' }, PLACES.naval);
      expect(scene.of('cat-wake')).toEqual([{ kind: 'cat-wake', cat: 'naval', active: true }]);
      expect(scene.of('cat-stir')).toEqual([]);
      expect(scene.beat.progress().held).toBe(false);
      // The greeting, which can no longer come soon, is dropped at the pick.
      expect(scene.of('hint-cancel')).toHaveLength(1);
      // A late index that then arrives brings the pick line, never the greeting.
      scene.run(3_000);
      sound.state = state === 'pending' ? 'ready' : state;
      scene.run(10_000);
      expect(sound.started.map((each) => each.line)).toEqual(heardLater);
      expect(scene.story.current()).toBe(scene.freePlay);
    });

    it(`${name}: a first touch elsewhere is not held; the next tap on a cat picks`, () => {
      const sound = new FakeSound('locked');
      const scene = Scene.hearing(sound);
      scene.start();
      scene.run(1_000);
      sound.state = state;
      firstTouch(scene, 'elsewhere');
      expect(scene.of('cat-stir')).toEqual([{ kind: 'cat-stir', cat: 'misia' }]);
      expect(scene.beat.progress().held).toBe(false);
      // The opening greeting is dropped with it.
      expect(scene.of('hint-cancel')).toHaveLength(1);
      scene.tap({ kind: 'cat', cat: 'naval' }, PLACES.naval);
      expect(scene.of('cat-wake')).toEqual([{ kind: 'cat-wake', cat: 'naval', active: true }]);
    });
  }

  it('holds the touch whose own gesture has just unlocked audio (a mouse press)', () => {
    // A press starts audio before the game hears the tap: sound already
    // runs at the touch, but was locked at the last ask.
    const sound = new FakeSound('locked');
    const scene = Scene.hearing(sound);
    scene.start();
    scene.run(1_000);
    sound.state = 'ready';
    sound.startedByTouch = true;
    firstTouch(scene, 'cat');
    expect(scene.of('cat-wake')).toEqual([]);
    expect(scene.beat.progress().held).toBe(true);
    scene.run(2_000);
    expect(sound.started.map((each) => each.line)).toEqual(['wake']);
  });

  it('holds the press that unlocks audio although the last ask found the index late', () => {
    // The index arrives after an ask answered pending; the next mouse press
    // unlocks audio before the game hears its tap (review case).
    const sound = new FakeSound('pending');
    const scene = Scene.hearing(sound);
    scene.start();
    scene.run(6_000);
    sound.state = 'ready';
    sound.startedByTouch = true;
    firstTouch(scene, 'cat');
    expect(scene.of('cat-wake')).toEqual([]);
    expect(scene.of('cat-stir')).toEqual([{ kind: 'cat-stir', cat: 'naval' }]);
    expect(scene.beat.progress().held).toBe(true);
    scene.run(7_000);
    expect(sound.started.map((each) => each.line)).toEqual(['wake']);
    scene.tap({ kind: 'cat', cat: 'naval' }, PLACES.naval);
    scene.run(14_000);
    expect(sound.started.map((each) => each.line)).toEqual(['wake', 'pick-naval']);
  });

  it('picks with a touch when an earlier touch started audio, even if the last ask predates it', () => {
    // A first floor touch with the index late started audio (as its finger
    // lifted); the index arrives; the next tap, on a cat, started nothing.
    const sound = new FakeSound('pending');
    const scene = Scene.hearing(sound);
    scene.start();
    scene.run(6_000);
    firstTouch(scene, 'elsewhere');
    sound.state = 'ready';
    scene.tap({ kind: 'cat', cat: 'naval' }, PLACES.naval);
    expect(scene.of('cat-wake')).toEqual([{ kind: 'cat-wake', cat: 'naval', active: true }]);
    expect(scene.beat.progress().held).toBe(false);
    scene.run(12_000);
    // The greeting, dropped at the floor touch, stays silent.
    expect(sound.started.map((each) => each.line)).toEqual(['pick-naval']);
  });

  it('keeps a held greeting through another touch off the cats while the index turns late (review case)', () => {
    // The first touch is held (the index on its way, not late yet); the
    // child taps off the cats again once the index is late; the index
    // arrives a moment later, inside the greeting's 8 s.
    const sound = new FakeSound('locked');
    const scene = Scene.hearing(sound);
    scene.start();
    scene.run(1_000);
    firstTouch(scene, 'elsewhere');
    expect(scene.beat.progress().held).toBe(true);
    sound.state = 'loading';
    scene.run(5_200);
    sound.state = 'pending';
    scene.run(5_600);
    firstTouch(scene, 'elsewhere');
    expect(scene.of('hint-cancel')).toEqual([]);
    scene.run(6_500);
    sound.state = 'ready';
    scene.run(8_000);
    expect(sound.started.map((each) => each.line)).toEqual(['wake']);
    expect(sound.startOf('wake')).toBeLessThan(1_000 + WakeTiming.greetingGiveUp);
  });

  it('keeps a held greeting at a pick while the index is late; it is heard first when it arrives', () => {
    const sound = new FakeSound('locked');
    const scene = Scene.hearing(sound);
    scene.start();
    scene.run(1_000);
    firstTouch(scene, 'elsewhere');
    sound.state = 'pending';
    scene.run(5_600);
    scene.tap({ kind: 'cat', cat: 'naval' }, PLACES.naval);
    expect(scene.of('cat-wake')).toEqual([{ kind: 'cat-wake', cat: 'naval', active: true }]);
    expect(scene.of('hint-cancel')).toEqual([]);
    scene.run(6_500);
    sound.state = 'ready';
    scene.run(16_000);
    expect(sound.started.map((each) => each.line)).toEqual(['wake', 'pick-naval']);
  });

  it("drops a hint round's repeat of the line not started yet at a pick (review case)", () => {
    // The opening greeting was dropped (a floor touch with the index late);
    // the index arrives and the first round's narrator step asks for the
    // line again; its file is still on its way when Naval is picked: the
    // repeat is dropped, and only the pick line is heard.
    const sound = new FakeSound('pending');
    sound.fileDelays.wake = 3_000;
    const scene = Scene.hearing(sound);
    scene.start();
    scene.run(6_000);
    firstTouch(scene, 'elsewhere');
    sound.state = 'ready';
    const t = WakeTiming;
    scene.run(t.firstHint + 2 * t.nextHint + 1_000);
    expect(linesAsked(scene)).toEqual(['wake', 'wake']);
    expect(sound.started).toEqual([]);
    const cancels = scene.of('hint-cancel').length;
    scene.tap({ kind: 'cat', cat: 'naval' }, PLACES.naval);
    expect(scene.of('cat-wake')).toEqual([{ kind: 'cat-wake', cat: 'naval', active: true }]);
    expect(scene.of('hint-cancel')).toHaveLength(cancels + 1);
    scene.run(t.firstHint + 2 * t.nextHint + 10_000);
    expect(sound.started.map((each) => each.line)).toEqual(['pick-naval']);
  });

  it('picks the cat of a held touch when audio then fails to start, with no line (review case)', () => {
    // A finger lands on Naval while sound is locked: held. As it lifts, the
    // browser cannot make an audio context: there is no sound after all.
    const sound = new FakeSound('locked');
    const scene = Scene.hearing(sound);
    scene.start();
    scene.run(1_000);
    firstTouch(scene, 'cat');
    expect(scene.of('cat-wake')).toEqual([]);
    sound.state = 'never';
    scene.run(1_000 + FRAME);
    expect(scene.of('cat-wake')).toEqual([{ kind: 'cat-wake', cat: 'naval', active: true }]);
    expect(scene.of('cat-stir')).toEqual([{ kind: 'cat-stir', cat: 'naval' }]);
    scene.run(1_000 + WakeTiming.otherWakes + FRAME * 3);
    expect(scene.story.current()).toBe(scene.freePlay);
    expect(linesAsked(scene)).toEqual(['wake']);
    expect(sound.started).toEqual([]);
  });

  it('only releases a held touch off the cats when audio fails to start; the next cat tap picks', () => {
    const sound = new FakeSound('locked');
    const scene = Scene.hearing(sound);
    scene.start();
    scene.run(1_000);
    firstTouch(scene, 'elsewhere');
    expect(scene.beat.progress().held).toBe(true);
    sound.state = 'never';
    scene.run(1_000 + FRAME * 2);
    expect(scene.of('cat-wake')).toEqual([]);
    expect(scene.beat.progress().held).toBe(false);
    scene.tap({ kind: 'cat', cat: 'misia' }, PLACES.misia);
    expect(scene.of('cat-wake')).toEqual([{ kind: 'cat-wake', cat: 'misia', active: true }]);
  });

  it('picks nobody by itself once the held greeting was heard, whatever sound does later', () => {
    const sound = new FakeSound('locked');
    const scene = Scene.hearing(sound);
    scene.start();
    scene.run(1_000);
    firstTouch(scene, 'cat');
    sound.state = 'ready';
    scene.run(6_000);
    expect(sound.started.map((each) => each.line)).toEqual(['wake']);
    sound.state = 'never';
    scene.run(7_000);
    expect(scene.of('cat-wake')).toEqual([]);
  });

  it('never orders a dropped greeting again: a second finger on a cat picks it (review case)', () => {
    // The first finger lands on the floor with the index late: the greeting
    // is dropped. The index arrives while that finger is still down (audio
    // still locked), and a second finger lands on Naval.
    const sound = new FakeSound('pending');
    const scene = Scene.hearing(sound);
    scene.start();
    scene.run(6_000);
    firstTouch(scene, 'elsewhere');
    expect(scene.of('hint-cancel')).toHaveLength(1);
    sound.state = 'locked';
    scene.tap({ kind: 'cat', cat: 'naval' }, PLACES.naval);
    expect(scene.of('cat-wake')).toEqual([{ kind: 'cat-wake', cat: 'naval', active: true }]);
    expect(scene.beat.progress().held).toBe(false);
    expect(linesAsked(scene)).toEqual(['wake', 'pick-naval']);
    // The fingers lift: audio starts; only the pick line is heard.
    sound.state = 'ready';
    scene.run(12_000);
    expect(sound.started.map((each) => each.line)).toEqual(['pick-naval']);
  });

  it('keeps the greeting when sound runs at the pick though the last ask found the index late', () => {
    // Audio already runs (unlocked while the index loaded, as after a room
    // restart); the late index arrives just before a tap on a cat, after an
    // ask answered pending (review case): the cat wakes at once, the
    // greeting comes first, then the pick line.
    const sound = new FakeSound('pending');
    const scene = Scene.hearing(sound);
    scene.start();
    scene.run(6_000);
    sound.state = 'ready';
    scene.tap({ kind: 'cat', cat: 'misia' }, PLACES.misia);
    expect(scene.of('cat-wake')).toEqual([{ kind: 'cat-wake', cat: 'misia', active: true }]);
    expect(scene.of('hint-cancel')).toEqual([]);
    scene.run(14_000);
    expect(sound.started.map((each) => each.line)).toEqual(['wake', 'pick-misia']);
    expect(sound.startOf('pick-misia')).toBeGreaterThanOrEqual(sound.endOf('wake') ?? Infinity);
  });

  it('holds the touch when the late index has arrived since the last ask (sound locked now)', () => {
    const sound = new FakeSound('pending');
    const scene = Scene.hearing(sound);
    scene.start();
    scene.run(6_000);
    sound.state = 'locked';
    firstTouch(scene, 'cat');
    expect(scene.of('cat-wake')).toEqual([]);
    expect(scene.beat.progress().held).toBe(true);
  });

  it('never plays the greeting late after a floor touch with a late index; the hint round repeats it', () => {
    const sound = new FakeSound('pending');
    const scene = Scene.hearing(sound);
    scene.start();
    scene.run(6_000);
    firstTouch(scene, 'elsewhere');
    expect(scene.of('hint-cancel')).toHaveLength(1);
    // The touch unlocked audio and the index arrives before any cat tap:
    // the dropped greeting stays silent.
    scene.run(6_500);
    sound.state = 'ready';
    const t = WakeTiming;
    scene.run(t.firstHint + 2 * t.nextHint - FRAME);
    expect(sound.started).toEqual([]);
    // The first round's narrator step repeats it, as always.
    scene.run(t.firstHint + 2 * t.nextHint + 1_000);
    expect(sound.started.map((each) => each.line)).toEqual(['wake']);
    expect(sound.startOf('wake')).toBeGreaterThanOrEqual(t.firstHint + 2 * t.nextHint);
  });

  it('decides by the last answer when no sound seam is given', () => {
    expect(soundAtTouch('locked', undefined)).toBe('locked');
    expect(soundAtTouch('unavailable', undefined)).toBe('never');
    expect(soundAtTouch('played', undefined)).toBe('later');
    expect(soundAtTouch('locked', 'never')).toBe('never');
    expect(dropsGreeting('open', 'pending')).toBe(true);
    expect(dropsGreeting('open', 'never')).toBe(true);
    for (const current of ['locked', 'later', 'now', undefined] as const) {
      expect(dropsGreeting('open', current)).toBe(false);
    }
    // Decided already: a held greeting keeps its wait, a dropped one is gone.
    for (const decision of ['held', 'dropped'] as const) {
      for (const current of ['pending', 'never', 'locked'] as const) {
        expect(dropsGreeting(decision, current)).toBe(false);
      }
    }
  });
});
