/**
 * Scene 0, the wake-up (docs/scenario-preview-1.md): both cats sleep on the
 * rug, the narrator asks who the child wants to be, and a tap on a cat picks
 * it; the other wakes a moment later and free play begins. Pure rules as a
 * story beat (src/game/story.ts); the room scene carries the effects out.
 */
import { NARRATOR_FILE_WAIT } from '../sound/narrator-wait';
import type { CatName } from './art';
import type { Point } from './play';
import { LINE_RETRY, LineAsker, type LineOutcome } from './lines';
import {
  QuietBeat,
  type FreePlayBeat,
  type NarratorLine,
  type StoryEffect,
  type StoryReport,
  type StoryTap,
} from './story';

/** All timing of scene 0, in milliseconds of game time. */
export const WakeTiming = {
  /**
   * Hints while no cat is tapped (design principle 11: the object moves,
   * then the other cat, then the narrator). Each round: this long after the
   * scene began (or after the last round's quiet pause) one sleeping cat
   * stirs, an ear twitch; {@link WakeTiming.nextHint} later the other cat
   * answers, lifting its head with its eyes half open, and settles back;
   * {@link WakeTiming.nextHint} later the narrator repeats its line once
   * (`n-wake`); a quiet {@link WakeTiming.hintsAgain} follows. The cats swap
   * roles each round. After {@link WakeTiming.hintRounds} rounds the scene
   * starts by itself: Naval wakes as the child's cat, then Misia.
   */
  firstHint: 8_000,
  nextHint: 8_000,
  hintsAgain: 12_000,
  hintRounds: 2,
  /**
   * The longest the other cat's answer may wait to begin (asked for again
   * every {@link WakeTiming.lineRetry}); then the round goes on without it,
   * so nothing can stall the hints.
   */
  answerGiveUp: 6_000,
  /** How often a line not answered for good yet is asked for again. */
  lineRetry: LINE_RETRY,
  /**
   * The longest a repeated line (a hint) waits to be heard, from when it
   * was due: as long as its file may take to arrive (NARRATOR_FILE_WAIT,
   * after which the sound engine drops it); then it is given up.
   */
  lineGiveUp: NARRATOR_FILE_WAIT,
  /**
   * The longest the pick line (`n-pick-naval` or `n-pick-misia`) waits: for
   * audio to start (on a touch screen the first touch picks the cat as the
   * finger lands, and audio starts only as it lifts), for a line still
   * speaking to end (a line is never cut short), then for its own file.
   * Given up after this, so the scene always ends.
   */
  pickLineGiveUp: 15_000,
  /** From the pick until the other cat wakes too and free play begins. */
  otherWakes: 1_000,
} as const;

/**
 * The longest the scene waits for a tap before it starts by itself, in play
 * time: every round's repeated line given up as late as it may be (its
 * give-up time plus one last ask), the gaps between the three hints and each
 * round's quiet pause. With every line heard or skipped at once it is
 * {@link shortestWait} instead.
 */
export function longestWait(): number {
  const t = WakeTiming;
  return (
    t.firstHint +
    t.hintRounds *
      (2 * t.nextHint + t.answerGiveUp + t.lineRetry + t.lineGiveUp + t.lineRetry + t.hintsAgain)
  );
}

/** The shortest such wait: every repeated line heard or skipped at once. */
export function shortestWait(): number {
  const t = WakeTiming;
  return t.firstHint + t.hintRounds * (2 * t.nextHint + t.hintsAgain);
}

/**
 * Both cats, in a fixed order (art.ts's CAT_NAMES, which this module does not
 * import at run time, so the e2e tests can read its timing without the art).
 */
const CATS: readonly CatName[] = ['naval', 'misia'];

/** The cat that wakes first when nobody picked one (the scene starts by itself). */
export const SELF_START_CAT: CatName = 'naval';

/**
 * Which cat stirs in hint round `round`; the other answers, lifting its head
 * (CatActor.answer). The answering cat should look towards the one that
 * stirred, and its head looks the way it is drawn (`looks`: its eyes and
 * nose side, 1 right, -1 left, as `headLooks` in src/game/rig.ts finds it
 * for the sleeping pose; asleep, a cat's head is curled back, so it looks
 * the other way from its body). When exactly one cat's head looks towards
 * the other, it answers in every round; otherwise the cats take turns,
 * Naval stirring first.
 */
export function stirrer(
  round: number,
  places: Readonly<Record<CatName, Point>>,
  looks: Readonly<Record<CatName, 1 | -1>>,
): CatName {
  const looksAtOther = CATS.filter((cat) => {
    const other = CATS.find((candidate) => candidate !== cat) ?? cat;
    return Math.sign(places[other].x - places[cat].x) === looks[cat];
  });
  const [answerer] = looksAtOther;
  if (looksAtOther.length === 1 && answerer) {
    return CATS.find((cat) => cat !== answerer) ?? SELF_START_CAT;
  }
  return CATS[round % CATS.length] ?? SELF_START_CAT;
}

/** The sleeping cat nearest `at` (its place on the rug, `places`). */
export function nearestCat(at: Point, places: Readonly<Record<CatName, Point>>): CatName {
  let best: CatName = SELF_START_CAT;
  let distance = Infinity;
  for (const cat of CATS) {
    const place = places[cat];
    const d = Math.hypot(place.x - at.x, place.y - at.y);
    if (d < distance) {
      best = cat;
      distance = d;
    }
  }
  return best;
}

/** The pick line for a cat. */
function pickLine(cat: CatName): NarratorLine {
  return cat === 'naval' ? 'pick-naval' : 'pick-misia';
}

type Stage = 'asleep' | 'waking' | 'free';

/**
 * Scene 0. Both cats sleep (`cats-sleep`); the narrator's line `n-wake` is
 * asked for until it is heard, so it plays as soon as sound can be heard
 * (audio starts only with the first tap) while the cats still sleep.
 *
 * - A tap on a sleeping cat picks it: it wakes (`cat-wake`, active), the
 *   narrator names it (`n-pick-…`, after a line still speaking has ended),
 *   and {@link WakeTiming.otherWakes} later the other cat wakes too; free
 *   play begins then and the story goes on to it at once. A tap on the
 *   other cat while it still sleeps wakes it at once; other taps in that
 *   moment do nothing.
 * - Any other tap while both sleep moves nothing: the sleeping cat nearest
 *   the finger stirs.
 * - Hints while no cat is tapped, in rounds: one cat stirs, the other
 *   answers (lifts its head, eyes half open), then `n-wake` once more
 *   (unless it was heard earlier in that round). After
 *   {@link WakeTiming.hintRounds} rounds Naval wakes by himself as the
 *   child's cat (with `n-pick-naval`), then Misia.
 * - The pick line waits while audio is still locked (on a touch screen the
 *   first touch picks the cat as the finger lands, and audio starts only as
 *   it lifts) or its index is still on its way, within its own give-up
 *   time, but is skipped at once when there is no sound at all. It
 *   never holds the story back: still asked for when free play begins, it
 *   goes on there (FreePlayBeat.carry), and is dropped if the child makes
 *   the other cat theirs before it has started, or when free play ends.
 */
export class WakeBeat extends QuietBeat {
  readonly id = 'wake-up';
  private stage: Stage = 'asleep';
  private picked: CatName = SELF_START_CAT;
  private otherAt = Infinity;
  private lines = this.newAsker();
  /** The opening line has been heard. */
  private opened = false;
  /** When `n-wake` was last heard to start. */
  private wakeHeardAt = -Infinity;
  private round = 0;
  /** When the current round began (its stir). */
  private roundAt = -Infinity;
  private nextHint = Infinity;
  private hintStep: 'stir' | 'answer' | 'line' = 'stir';
  /** When the round's answer was first asked for (it is asked until it begins). */
  private answerDue = Infinity;

  constructor(
    /** Where each cat sleeps (for the stir nearest a tap). */
    private readonly places: Readonly<Record<CatName, Point>>,
    /** Free play, which begins once both cats are awake. */
    private readonly freePlay: FreePlayBeat,
    /** The way each cat's head looks as it sleeps (see {@link stirrer}). */
    private readonly looks: Readonly<Record<CatName, 1 | -1>> = { naval: -1, misia: -1 },
  ) {
    super();
  }

  private newAsker(): LineAsker {
    return new LineAsker((line, outcome, now) => {
      this.lineOver(line, outcome, now);
    });
  }

  override enter(now: number): StoryEffect[] {
    this.stage = 'asleep';
    this.round = 0;
    this.hintStep = 'stir';
    this.nextHint = now + WakeTiming.firstHint;
    this.opened = false;
    this.wakeHeardAt = -Infinity;
    this.roundAt = -Infinity;
    this.lines = this.newAsker();
    return [
      { kind: 'cats-sleep' },
      ...this.lines.ask({ line: 'wake', giveUp: Infinity, waitsForAudio: true }, now),
    ];
  }

  override update(now: number): StoryEffect[] {
    const effects: StoryEffect[] = [];
    if (this.stage === 'asleep' && now >= this.nextHint) {
      effects.push(...this.hint(now));
    }
    if (this.stage === 'waking' && now >= this.otherAt) {
      effects.push(...this.wakeOther(now));
    }
    if (this.stage !== 'free') {
      effects.push(...this.lines.update(now));
    }
    return effects;
  }

  /** The next hint of the round, or the self-start after the last round. */
  private hint(now: number): StoryEffect[] {
    if (this.round >= WakeTiming.hintRounds) {
      return this.pick(SELF_START_CAT, now);
    }
    const first = stirrer(this.round, this.places, this.looks);
    if (this.hintStep === 'stir') {
      this.hintStep = 'answer';
      this.roundAt = now;
      this.answerDue = Infinity;
      this.nextHint = now + WakeTiming.nextHint;
      return [{ kind: 'cat-stir', cat: first }];
    }
    if (this.hintStep === 'answer') {
      // The other cat answers, more visibly than a twitch. It counts only
      // once the scene reports it began (`cat-answered`); until then it is
      // asked for again, and given up after a while so nothing stalls.
      this.answerDue = Math.min(this.answerDue, now);
      if (now - this.answerDue >= WakeTiming.answerGiveUp) {
        this.answered(now);
        return [];
      }
      this.nextHint = now + WakeTiming.lineRetry;
      const other = CATS.find((cat) => cat !== first) ?? SELF_START_CAT;
      return [{ kind: 'cat-answer', cat: other }];
    }
    // The narrator repeats its line once. While the opening line is still
    // asked for (never heard yet), that ask stands for it; heard earlier in
    // this round (a first tap that woke nobody unlocked sound), it counts as
    // this round's line: never the same line twice in a row.
    this.nextHint = Infinity;
    if (this.lines.current() !== undefined || this.wakeHeardAt >= this.roundAt) {
      this.roundOver(now);
      return [];
    }
    return this.lines.ask(
      { line: 'wake', giveUp: WakeTiming.lineGiveUp, waitsForAudio: false },
      now,
    );
  }

  /** The round's line is over (heard, skipped or given up): a quiet pause follows. */
  private roundOver(now: number): void {
    this.round += 1;
    this.hintStep = 'stir';
    this.nextHint = now + WakeTiming.hintsAgain;
  }

  /** A line asked for is over. */
  private lineOver(line: NarratorLine, outcome: LineOutcome, now: number): void {
    if (line !== 'wake') {
      return;
    }
    if (outcome === 'heard') {
      this.opened = true;
      this.wakeHeardAt = now;
    }
    // The round's repeated line (asked for in the line step) ends the round.
    if (this.stage === 'asleep' && this.hintStep === 'line' && this.nextHint === Infinity) {
      this.roundOver(now);
    }
  }

  override report(event: StoryReport, now: number): StoryEffect[] {
    if (event.kind === 'cat-answered') {
      if (this.stage === 'asleep' && this.hintStep === 'answer') {
        this.answered(now);
      }
      return [];
    }
    return this.lines.report(event, now);
  }

  /** The round's answer began (or was given up): the narrator's step comes next. */
  private answered(now: number): void {
    this.hintStep = 'line';
    this.answerDue = Infinity;
    this.nextHint = now + WakeTiming.nextHint;
  }

  /**
   * A cat is picked (a tap, or the self-start): it wakes as the child's cat
   * and the narrator names it; the other wakes a moment later.
   */
  private pick(cat: CatName, now: number): StoryEffect[] {
    this.stage = 'waking';
    this.picked = cat;
    this.nextHint = Infinity;
    this.otherAt = now + WakeTiming.otherWakes;
    // A line asked for and not started yet is dropped; one already
    // speaking plays to its end, and the pick line waits for it.
    const cancel = this.lines.drop(now);
    const line = pickLine(cat);
    return [
      ...cancel,
      { kind: 'cat-wake', cat, active: true },
      ...this.lines.ask(
        {
          line,
          giveUp: WakeTiming.pickLineGiveUp,
          waitsForAudio: true,
          // The child makes the other cat theirs: it would name the wrong one.
          dropOn: (event) => event.kind === 'active-cat' && pickLine(event.cat) !== line,
        },
        now,
      ),
    ];
  }

  /** The other cat wakes too: free play begins, and goes on with the pick line. */
  private wakeOther(now: number): StoryEffect[] {
    this.stage = 'free';
    this.otherAt = Infinity;
    this.freePlay.begin(now);
    this.freePlay.carry(this.lines);
    const other = CATS.find((cat) => cat !== this.picked) ?? SELF_START_CAT;
    return [{ kind: 'cat-wake', cat: other, active: false }];
  }

  /** Every tap while a cat sleeps; none once free play has begun. */
  override handlesTap(_tap: StoryTap): boolean {
    return this.stage !== 'free';
  }

  override tap(tap: StoryTap, now: number, at?: Point): StoryEffect[] {
    if (this.stage === 'asleep') {
      if (tap.kind === 'cat') {
        return this.pick(tap.cat, now);
      }
      const near = at ?? ('point' in tap ? tap.point : undefined);
      return near ? [{ kind: 'cat-stir', cat: nearestCat(near, this.places) }] : [];
    }
    if (this.stage === 'waking' && tap.kind === 'cat' && tap.cat !== this.picked) {
      return this.wakeOther(now);
    }
    return [];
  }

  /** Done once free play has begun: nothing of this scene holds the story back. */
  done(_now: number): boolean {
    return this.stage === 'free';
  }

  /** Where the scene stands, for tests. */
  progress(): { readonly stage: Stage; readonly picked: CatName; readonly opened: boolean } {
    return { stage: this.stage, picked: this.picked, opened: this.opened };
  }
}
