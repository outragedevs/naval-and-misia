/**
 * Scene 0, the wake-up (docs/scenario-preview-1.md): both cats sleep on the
 * rug, the narrator asks who the child wants to be, and a tap on a cat picks
 * it; the other wakes a moment later and free play begins. Pure rules as a
 * story beat (src/game/story.ts); the room scene carries the effects out.
 */
import type { LineAvailability } from '../sound/availability';
import { NARRATOR_FILE_WAIT } from '../sound/narrator-wait';
import { NO_TAP_REST, pastGate } from './session';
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
   * The longest the pick line (`n-pick-naval` or `n-pick-misia`) waits, from
   * when it is asked for (at the pick, or once a greeting it waits behind is
   * over): for audio to start (a held touch may not have started it), for a
   * line still speaking to end (a line is never cut short), then for its
   * own file. Given up after this, so the scene always ends.
   */
  pickLineGiveUp: 15_000,
  /**
   * The longest the greeting (`n-wake`) waits to be heard once the touch
   * that unlocks sound has been held for it, or once a cat is picked while
   * it is on its way: for audio to start (a touch starts it only as the
   * finger lifts), for a late index and for its file (NARRATOR_FILE_WAIT,
   * after which the sound engine drops it). Then it is given up, and a pick
   * line waiting behind it is asked for at once.
   */
  greetingGiveUp: NARRATOR_FILE_WAIT,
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

/** The sound module's last answer to a narrator's ask (a `line-answer` report). */
type LineAnswer = Extract<StoryReport, { kind: 'line-answer' }>['answer'];

/**
 * What the sound module tells of sound at a touch, asking for nothing
 * (`gameSound.soundAtTouch`): whether the greeting could be heard at this
 * very moment, and whether the press now being handled is the one that set
 * audio starting (a mouse press unlocks audio before the game hears its
 * tap; a touch starts it only as the finger lifts, after its tap).
 */
export interface TouchSound {
  readonly availability: LineAvailability;
  readonly startedByTouch: boolean;
}

/**
 * Sound as it stands at a touch: `current`, the sound module's availability
 * of the greeting at this very moment (read through the beat's `soundNow`;
 * undefined without one), else what the last answer to an ask (`answer`)
 * says.
 */
export function soundAtTouch(
  answer: LineAnswer | undefined,
  current: LineAvailability | undefined,
): LineAvailability | undefined {
  if (current !== undefined) {
    return current;
  }
  switch (answer) {
    case 'unavailable':
      return 'never';
    case 'locked':
    case 'pending':
      return answer;
    case 'later':
    case 'played':
      return 'later';
    case undefined:
      return undefined;
  }
  return undefined;
}

/**
 * What became of the opening greeting at the touches of this room: nothing
 * decided yet (`open`), a touch was held for it (`held`), or a touch dropped
 * it as it could not come soon (`dropped`; it never returns, though the hint
 * rounds still repeat the line). Decided once per room.
 */
export type GreetingDecision = 'open' | 'held' | 'dropped';

/**
 * What a touch on the sleeping room does about sound (pure; the table of
 * docs/scenario-preview-1.md section 0). `decision`: what became of the
 * greeting at earlier touches ({@link GreetingDecision}); `current`: sound at this very touch
 * ({@link soundAtTouch}); `startedByTouch`: this very press set audio
 * starting ({@link TouchSound}). A touch is held (it picks no cat; the cat
 * under or nearest the finger stirs, and the greeting it unlocks is heard
 * first), only while nothing is decided yet, when sound exists but is still locked
 * (`current` locked), or this press has just unlocked it and the greeting
 * can come (`current` now or later). With no sound at all (`never`: also an
 * index or a file that failed since the last ask), the index late past its
 * short wait (`pending`) or sound already started by an earlier touch, a
 * tap on a cat picks it.
 */
export function holdsTouch(
  decision: GreetingDecision,
  current: LineAvailability | undefined,
  startedByTouch = false,
): boolean {
  return (
    decision === 'open' &&
    (current === 'locked' || (startedByTouch && (current === 'now' || current === 'later')))
  );
}

/**
 * Whether a pick keeps the greeting asked for now instead of dropping it
 * (`opening`: the line asked for now is the opening greeting, asked since
 * the room opened or for a held touch; a hint round's repeat of the line is
 * never kept, so after a pick the narrator never asks who to be), by sound as it stands at the pick (`current`, see
 * {@link soundAtTouch}): when sound runs (`now`, `later`: the greeting is
 * only on its way), or, after a touch held for it, while sound is still
 * locked (that touch starts it as the finger lifts) or the index is late:
 * the held greeting waits for both within its own wait
 * ({@link WakeTiming.greetingGiveUp}). Kept, it is heard first and the pick
 * line follows it; with no sound, or (no touch held) sound still locked or
 * the index late, it is dropped, as it could not start soon.
 */
export function keepsGreeting(
  opening: boolean,
  decision: GreetingDecision,
  current: LineAvailability | undefined,
): boolean {
  return (
    opening &&
    (current === 'now' ||
      current === 'later' ||
      (decision === 'held' && (current === 'locked' || current === 'pending')))
  );
}

/**
 * Whether a touch that picks nobody drops the opening greeting: only while
 * nothing is decided yet (`decision` open), when the index is late
 * (`pending`) or there is no sound (`never`); the greeting is skipped then,
 * so it never plays late, after the child's first touches. A greeting held
 * for a touch keeps its own wait ({@link WakeTiming.greetingGiveUp}),
 * whatever later touches off the cats find. The hint rounds still repeat it
 * as usual.
 */
export function dropsGreeting(
  decision: GreetingDecision,
  current: LineAvailability | undefined,
): boolean {
  return decision === 'open' && (current === 'pending' || current === 'never');
}

/**
 * Scene 0. Both cats sleep (`cats-sleep`); the narrator's line `n-wake` (the
 * greeting) is asked for until it is heard, so it plays as soon as sound can
 * be heard (audio starts only with the first tap) while the cats still sleep.
 *
 * - The first touch while sound exists but is still locked is held for the
 *   greeting (see {@link holdsTouch}), wherever it lands: it picks no cat,
 *   the cat under the finger (or the sleeping cat nearest it) stirs, and the
 *   greeting it unlocks is asked for within {@link WakeTiming.greetingGiveUp}.
 *   Once per room.
 * - A tap on a sleeping cat picks it: it wakes (`cat-wake`, active), the
 *   narrator names it (`n-pick-…`, after a line still speaking has ended,
 *   and after the greeting still on its way, see {@link keepsGreeting}),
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
 * - The pick line waits while audio is still locked (a held touch that did
 *   not start it, or the self-start before any touch) or its index is still
 *   on its way, within its own give-up time, but is skipped at once when
 *   there is no sound at all. Free play begins while the line is still
 *   pending (FreePlayBeat.carry). Mrs Helenka's entrance gives it the rest
 *   of its own wait, within the session's limit. If the child makes the
 *   other cat theirs before the line starts, the line is dropped.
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
  /** The sound module's last answer to a narrator's ask: sound as the story knows it. */
  private answer: LineAnswer | undefined;
  /** What became of the greeting at the touches of this room. */
  private greeting: GreetingDecision = 'open';
  /**
   * The `wake` line asked for now is the opening greeting (asked since the
   * room opened, or for a held touch), not a hint round's repeat of it.
   */
  private opening = false;
  /**
   * After a held touch, until its greeting is heard or given up: the cat
   * that touch landed on (`null` off the cats), so the touch can still pick
   * it should sound turn out to be missing (see {@link releaseHold}).
   */
  private heldOn: CatName | null | undefined;

  constructor(
    /** Where each cat sleeps (for the stir nearest a tap). */
    private readonly places: Readonly<Record<CatName, Point>>,
    /** Free play, which begins once both cats are awake. */
    private readonly freePlay: FreePlayBeat,
    /** The way each cat's head looks as it sleeps (see {@link stirrer}). */
    private readonly looks: Readonly<Record<CatName, 1 | -1>> = { naval: -1, misia: -1 },
    /**
     * Sound at this very moment (see {@link TouchSound}), read at a touch:
     * sound may have changed since the last ask (an index or file that
     * failed, an index now late or arrived, audio unlocked by this press).
     * Without it, the last answer stands for it.
     */
    private readonly soundNow: () => TouchSound | undefined = () => undefined,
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
    this.answer = undefined;
    this.greeting = 'open';
    this.opening = true;
    this.heldOn = undefined;
    this.lines = this.newAsker();
    return [
      { kind: 'cats-sleep' },
      ...this.lines.ask({ line: 'wake', giveUp: Infinity, waitsForAudio: true }, now),
    ];
  }

  override update(now: number): StoryEffect[] {
    const effects: StoryEffect[] = [];
    if (this.stage === 'asleep' && this.heldOn !== undefined && this.soundMissing()) {
      effects.push(...this.releaseHold(now));
    }
    if (this.stage === 'asleep' && pastGate(NO_TAP_REST.afterWakeWait, now)) {
      // The session's gate: whatever held the hints (slow lines, a cat that
      // never answered), the scene starts by itself, as after the last round.
      effects.push(...this.pick(SELF_START_CAT, now));
    } else if (this.stage === 'asleep' && now >= this.nextHint) {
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

  /** There is no sound after all: as it stands now, or as the last answer said. */
  private soundMissing(): boolean {
    return soundAtTouch(this.answer, this.soundNow()?.availability) === 'never';
  }

  /**
   * The touch held for the greeting found no sound after all (on a touch
   * screen audio starts only as the finger lifts, and only then can it fail
   * to start): the greeting is dropped, and the held touch picks the cat it
   * landed on, with no line, as a tap in a game without sound does; off the
   * cats the hold is only released (the next tap on a cat picks it).
   */
  private releaseHold(now: number): StoryEffect[] {
    const cat = this.heldOn;
    this.heldOn = undefined;
    this.greeting = 'dropped';
    const drop = this.lines.current() === 'wake' ? this.lines.drop(now) : [];
    return cat ? [...drop, ...this.pick(cat, now, false)] : drop;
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
    // this round (the first touch unlocked sound), it counts as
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
    // The opening greeting is over (a hint round asks for the line only after it).
    this.opening = false;
    // Heard or given up, the held touch is done; skipped (no sound), it is
    // released at the next frame (releaseHold).
    if (outcome !== 'skipped') {
      this.heldOn = undefined;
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
    if (event.kind === 'door-request') {
      if (this.stage === 'asleep') {
        const sound = this.soundNow();
        const current = soundAtTouch(this.answer, sound?.availability);
        if (holdsTouch(this.greeting, current, sound?.startedByTouch === true)) {
          this.greeting = 'held';
        }
        const picked = this.pick(event.cat, now);
        return [...picked, ...this.wakeOther(now)];
      }
      return this.stage === 'waking' ? this.wakeOther(now) : [];
    }
    if (event.kind === 'cat-answered') {
      if (this.stage === 'asleep' && this.hintStep === 'answer') {
        this.answered(now);
      }
      return [];
    }
    if (event.kind === 'line-answer') {
      this.answer = event.answer;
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
  private pick(cat: CatName, now: number, speaks = true): StoryEffect[] {
    this.stage = 'waking';
    this.picked = cat;
    this.heldOn = undefined;
    this.nextHint = Infinity;
    this.otherAt = now + WakeTiming.otherWakes;
    if (!speaks) {
      // No sound: the cat wakes with no line at all.
      return [...this.lines.drop(now), { kind: 'cat-wake', cat, active: true }];
    }
    const line = pickLine(cat);
    const request = {
      line,
      giveUp: WakeTiming.pickLineGiveUp,
      waitsForAudio: true,
      // The child makes the other cat theirs: it would name the wrong one.
      dropOn: (event: StoryReport) => event.kind === 'active-cat' && pickLine(event.cat) !== line,
    };
    const current = soundAtTouch(this.answer, this.soundNow()?.availability);
    if (keepsGreeting(this.opening && this.lines.current() === 'wake', this.greeting, current)) {
      // The greeting on its way is heard first, within its own wait; the
      // pick line follows it (and waits, as always, while it still speaks).
      this.lines.limit(WakeTiming.greetingGiveUp, now);
      return [{ kind: 'cat-wake', cat, active: true }, ...this.lines.askNext(request, now)];
    }
    // A line asked for and not started yet is dropped; one already
    // speaking plays to its end, and the pick line waits for it.
    const cancel = this.lines.drop(now);
    return [...cancel, { kind: 'cat-wake', cat, active: true }, ...this.lines.ask(request, now)];
  }

  /**
   * The touch that unlocks sound is held for the greeting: it picks no cat;
   * the cat under the finger, or the sleeping cat nearest it, stirs, and the
   * greeting (asked for since the room opened) gets its own wait from now.
   */
  private holdTouch(tap: StoryTap, now: number, near: Point | undefined): StoryEffect[] {
    this.greeting = 'held';
    this.heldOn = tap.kind === 'cat' ? tap.cat : null;
    const stir: StoryEffect[] =
      tap.kind === 'cat'
        ? [{ kind: 'cat-stir', cat: tap.cat }]
        : near
          ? [{ kind: 'cat-stir', cat: nearestCat(near, this.places) }]
          : [];
    // The line asked for from now on is the greeting of this touch.
    this.opening = true;
    if (this.lines.current() === 'wake') {
      this.lines.limit(WakeTiming.greetingGiveUp, now);
      return stir;
    }
    return [
      ...stir,
      ...this.lines.ask(
        { line: 'wake', giveUp: WakeTiming.greetingGiveUp, waitsForAudio: true },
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
      const near = at ?? ('point' in tap ? tap.point : undefined);
      const sound = this.soundNow();
      const current = soundAtTouch(this.answer, sound?.availability);
      if (holdsTouch(this.greeting, current, sound?.startedByTouch === true)) {
        return this.holdTouch(tap, now, near);
      }
      if (tap.kind === 'cat') {
        return this.pick(tap.cat, now);
      }
      // The greeting cannot come soon (the index late, no sound): it is
      // dropped for good, never heard late, nor ordered again by a later
      // touch; the hint rounds still repeat it.
      let drop: StoryEffect[] = [];
      if (dropsGreeting(this.greeting, current)) {
        drop = this.lines.current() === 'wake' ? this.lines.drop(now) : [];
        this.greeting = 'dropped';
      }
      return [
        ...drop,
        ...(near ? [{ kind: 'cat-stir', cat: nearestCat(near, this.places) } as const] : []),
      ];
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
  progress(): {
    readonly stage: Stage;
    readonly picked: CatName;
    readonly opened: boolean;
    readonly held: boolean;
  } {
    return {
      stage: this.stage,
      picked: this.picked,
      opened: this.opened,
      held: this.greeting === 'held',
    };
  }
}
