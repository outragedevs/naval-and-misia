/**
 * Escalating hints while the story waits for one tap (design principle 11:
 * the object moves, then a cat looks at it, then the narrator says one short
 * line), in rounds, attempt by attempt: the model scene 2 (the glasses),
 * scene 4 (comforting), scene 5 (the sun patch) and scene 6 (the bowl)
 * share. Pure; no Phaser, no sound.
 *
 * Each hint is asked for with a `hint` effect until the scene reports it
 * shown (`hint-shown`), so a hint counts only once it was really given and
 * the next one is timed from then. One that cannot be shown within its
 * give-up time gets one last, confirm-only ask (`final`); the scene answers
 * it at once, shown or given up (`hint-given-up`), so nothing can start in
 * between. Every attempt has its own number: a late report of an earlier
 * attempt never counts. After {@link HintTiming.hintRounds} full rounds
 * (each ends with a quiet pause) the wait is over: the beat starts what the
 * tap would have started (a missed choice gently leads onward).
 */
import { NARRATOR_FILE_WAIT } from '../sound/narrator-wait';
import type { NarratorAnswer } from '../sound/availability';
import { pastGate } from './session';
import type { StoryEffect, StoryHint, StoryReport } from './story';

/** Timed hints can pass silently. A touch can wait for audio to unlock as the finger lifts. */
export function narratorHintReply(
  hint: Extract<StoryEffect, { kind: 'hint' }>,
  answer: NarratorAnswer,
): StoryReport | undefined {
  if (answer === 'played') {
    return { kind: 'hint-shown', hint: hint.hint, attempt: hint.attempt };
  }
  if (hint.final === true || (hint.direct && answer === 'unavailable')) {
    return { kind: 'hint-given-up', attempt: hint.attempt };
  }
  if (!hint.direct && answer !== 'later') {
    return { kind: 'hint-skipped', attempt: hint.attempt };
  }
  return undefined;
}

/** The hints' timing, in milliseconds of game time. */
export interface HintTiming {
  /** The first hint comes this long after the wait began. */
  readonly firstHint: number;
  /** Each next hint this long after the last one was shown (or skipped). */
  readonly nextHint: number;
  /** After a round's last hint (the narrator's line), a quiet pause this long. */
  readonly hintsAgain: number;
  /** Full rounds a wait gets before its step starts by itself. */
  readonly hintRounds: number;
  /** How often a hint that could not be shown yet is asked for again. */
  readonly hintRetry: number;
  /**
   * The longest a hint may wait to be shown, from when it was first due;
   * then it is skipped, so nothing (a cat kept busy, a sound that never
   * comes) can stall the hints.
   */
  readonly hintGiveUp: number;
  /**
   * The same for the narrator's line: exactly as long as its file may take
   * to arrive (NARRATOR_FILE_WAIT, after which the sound engine drops it).
   */
  readonly narratorGiveUp: number;
}

/**
 * The hint timing of scene 2, which scenes 4 to 6 share: 7 s to the first
 * hint, 7 s between hints, a quiet 12 s after a round's last, two rounds.
 * Short enough that the whole story with no tap at all stays within the
 * session's budget (docs/scenario-preview-1.md, "How long it all takes").
 */
export const HINT_TIMING: HintTiming = {
  firstHint: 7_000,
  nextHint: 7_000,
  hintsAgain: 12_000,
  hintRounds: 2,
  hintRetry: 500,
  hintGiveUp: 6_000,
  narratorGiveUp: NARRATOR_FILE_WAIT,
};

/** One kind of wait's hints: their order and which of them is the narrator's line. */
export interface HintPlan<H extends StoryHint> {
  /** The hints of one round, in the order they come. */
  readonly order: readonly H[];
  /** The narrator's line among them (it gives up after its file's wait), if one is recorded. */
  readonly narrator?: H;
  readonly timing: HintTiming;
}

/** How long a hint may wait to be shown before it is given up. */
export function hintGiveUpOf<H extends StoryHint>(plan: HintPlan<H>, hint: H): number {
  return hint === plan.narrator ? plan.timing.narratorGiveUp : plan.timing.hintGiveUp;
}

/**
 * The longest a wait lasts in play time before its step starts by itself:
 * every hint of every round given up as late as it may be (its give-up time
 * plus one last ask), the gaps between them and each round's quiet pause.
 * With every hint shown at once it is {@link shortestHintWait} instead.
 */
export function longestHintWait<H extends StoryHint>(plan: HintPlan<H>): number {
  const t = plan.timing;
  const hints = plan.order.reduce((sum, hint) => sum + hintGiveUpOf(plan, hint) + t.hintRetry, 0);
  return t.firstHint + t.hintRounds * (hints + (plan.order.length - 1) * t.nextHint + t.hintsAgain);
}

/** The shortest such wait: every hint shown at once. */
export function shortestHintWait<H extends StoryHint>(plan: HintPlan<H>): number {
  const t = plan.timing;
  return t.firstHint + t.hintRounds * ((plan.order.length - 1) * t.nextHint + t.hintsAgain);
}

/**
 * The hints of one wait at a time (see the module comment). A beat starts a
 * wait with {@link HintRounds.begin}, calls {@link HintRounds.update} every
 * frame and passes it every report; {@link HintRounds.stop} ends the wait
 * (its tap came), dropping a hint still asked for.
 */
export class HintRounds<H extends StoryHint> {
  private active = false;
  private hint = 0;
  private nextHint = Infinity;
  /** When the hint due now was first asked for; Infinity before that. */
  private dueSince = Infinity;
  /** The current hint attempt's number (see the `hint` effect). */
  private attempt = 0;
  private attemptSequence = 0;
  /** Whether the current attempt has been asked for and is not over yet. */
  private asking = false;
  /** The current attempt's last ask (`final`) went out and was not answered yet. */
  private finalAsked = false;
  /** Full hint rounds over in this wait. */
  private rounds = 0;
  private directAsked = false;
  private narrationHeard: 'timed' | 'direct' | undefined;
  /** A touch's spoken hint, timed independently from the visual hints. */
  private direct:
    | {
        readonly hint: H;
        readonly attempt: number;
        readonly until: number;
        next: number;
        final: boolean;
      }
    | undefined;
  constructor(
    private readonly plan: HintPlan<H>,
    /**
     * The no-tap rest of the story after this wait, as it stands now: the
     * session's gate (latestEnd in session.ts) ends the wait by itself,
     * however far its hints got. None: no gate.
     */
    private readonly rest?: () => number,
  ) {}

  /** Whether the session's gate for this wait has passed (always false without one). */
  pastGate(now: number): boolean {
    return this.rest !== undefined && pastGate(this.rest(), now);
  }

  /** A wait begins at `now`: hints are due later. */
  begin(now: number): void {
    this.active = true;
    this.hint = 0;
    this.rounds = 0;
    this.nextHint = now + this.plan.timing.firstHint;
    this.dueSince = Infinity;
    this.attempt = ++this.attemptSequence;
    this.asking = false;
    this.finalAsked = false;
    this.directAsked = false;
    this.narrationHeard = undefined;
    this.direct = undefined;
  }

  /** Whether a wait goes on. */
  waiting(): boolean {
    return this.active;
  }

  /** A touch can ask for a clue the child has yet to hear. */
  askNarrator(now: number): StoryEffect[] {
    const narrator = this.plan.narrator;
    if (
      !this.active ||
      this.directAsked ||
      this.narrationHeard !== undefined ||
      narrator === undefined ||
      !this.plan.order.includes(narrator) ||
      this.pastGate(now) ||
      (this.rounds >= this.plan.timing.hintRounds && now >= this.nextHint)
    ) {
      return [];
    }
    if (this.asking && this.due() === narrator) {
      return [];
    }
    this.directAsked = true;
    this.direct = {
      hint: narrator,
      attempt: ++this.attemptSequence,
      until: now + this.plan.timing.narratorGiveUp,
      next: now,
      final: false,
    };
    return this.updateDirect(now);
  }

  /**
   * Game time passes. `over`: the last round's quiet pause has ended with
   * no tap, or the session's gate passed (checked every tick, so nothing
   * that delays the hints, a slow line, a busy cat, a hint asked again,
   * can hold the wait past it); the beat starts its step by itself then, as
   * with no tap (and stops the wait, which drops a hint still asked for).
   */
  update(now: number): { readonly over: boolean; readonly effects: StoryEffect[] } {
    const t = this.plan.timing;
    if (!this.active) {
      return { over: false, effects: [] };
    }
    if (this.pastGate(now) || (this.rounds >= t.hintRounds && now >= this.nextHint)) {
      return { over: true, effects: [] };
    }
    const effects = this.updateDirect(now);
    if (now < this.nextHint) {
      return { over: false, effects };
    }
    const hint = this.due();
    const spoken = hint === this.plan.narrator;
    this.dueSince = Math.min(this.dueSince, spoken ? this.nextHint : now);
    if (spoken) {
      if (this.narrationHeard === 'direct') {
        this.given(now);
        return { over: false, effects };
      }
      // The timed clue keeps its deadline while the direct request holds the channel.
      if (this.direct) {
        return { over: false, effects };
      }
    }
    const deadline = this.dueSince + hintGiveUpOf(this.plan, hint);
    if (this.finalAsked) {
      // The last ask was never answered (no scene to answer it): skipped
      // all the same, so nothing can stall the hints.
      effects.push(...this.giveUp(now));
    } else if (now >= deadline) {
      // Waited long enough: one last ask, confirm only. The scene answers
      // at once, `hint-shown` (a line that started since the last ask
      // counts) or `hint-given-up` (skipped, what it set going dropped),
      // so nothing can start between this ask and the drop.
      this.asking = true;
      this.finalAsked = true;
      effects.push(this.request(true));
      this.nextHint = now;
    } else {
      // Asked for again and again until the scene reports it shown (see
      // report): a hint counts only once it was given.
      this.asking = true;
      effects.push(this.request());
      this.nextHint = spoken ? Math.min(now + t.hintRetry, deadline) : now + t.hintRetry;
    }
    return { over: false, effects };
  }

  private updateDirect(now: number): StoryEffect[] {
    const direct = this.direct;
    if (!direct || now < direct.next) {
      return [];
    }
    if (direct.final) {
      return this.cancelDirect();
    }
    direct.final = now >= direct.until;
    direct.next = Math.min(now + this.plan.timing.hintRetry, direct.until);
    return [
      {
        kind: 'hint',
        attempt: direct.attempt,
        hint: direct.hint,
        direct: true,
        ...(direct.final ? { final: true } : {}),
      },
    ];
  }

  private request(final = false): StoryEffect {
    return {
      kind: 'hint',
      hint: this.due(),
      attempt: this.attempt,
      ...(final ? { final: true } : {}),
    };
  }

  /** The wait is over (its tap came, or its step starts): a hint still asked for is dropped. */
  stop(): StoryEffect[] {
    const effects = [...this.cancelAsking(), ...this.cancelDirect()];
    this.active = false;
    this.nextHint = Infinity;
    return effects;
  }

  /** A report from the scene; returns undefined when it is not about these hints. */
  report(event: StoryReport, now: number): StoryEffect[] | undefined {
    if (
      this.direct &&
      (event.kind === 'hint-shown' || event.kind === 'hint-given-up') &&
      event.attempt === this.direct.attempt
    ) {
      if (event.kind === 'hint-given-up') {
        return this.cancelDirect();
      }
      if (event.hint === this.direct.hint) {
        this.direct = undefined;
        this.narrationHeard = 'direct';
        return [];
      }
    }
    if (
      event.kind === 'hint-shown' &&
      this.active &&
      event.attempt === this.attempt &&
      event.hint === this.due()
    ) {
      if (event.hint === this.plan.narrator) {
        this.narrationHeard = 'timed';
      }
      this.given(now);
      return [];
    }
    if (
      event.kind === 'hint-skipped' &&
      this.active &&
      this.asking &&
      event.attempt === this.attempt &&
      this.due() === this.plan.narrator
    ) {
      this.given(now);
      return [];
    }
    if (
      event.kind === 'hint-given-up' &&
      this.active &&
      this.asking &&
      event.attempt === this.attempt &&
      this.finalAsked
    ) {
      return this.giveUp(now);
    }
    return undefined;
  }

  /** The hint due is over (shown or skipped): the next one is timed from now. */
  private given(now: number): void {
    const t = this.plan.timing;
    this.hint = (this.hint + 1) % this.plan.order.length;
    if (this.hint === 0) {
      // A whole round is over; its quiet pause follows.
      this.rounds += 1;
    }
    this.nextHint = now + (this.hint === 0 ? t.hintsAgain : t.nextHint);
    this.dueSince = Infinity;
    this.attempt = ++this.attemptSequence;
    this.asking = false;
    this.finalAsked = false;
  }

  private giveUp(now: number): StoryEffect[] {
    const effects = this.cancelAsking();
    this.given(now);
    return effects;
  }

  private cancelDirect(): StoryEffect[] {
    if (!this.direct) {
      return [];
    }
    this.direct = undefined;
    return [{ kind: 'hint-cancel' }];
  }

  /** The attempt asked for ends unshown: what it set going is dropped. */
  private cancelAsking(): StoryEffect[] {
    this.finalAsked = false;
    if (!this.asking) {
      return [];
    }
    this.asking = false;
    this.attempt = ++this.attemptSequence;
    // A visual hint may give up while the direct narrator still waits for audio.
    return this.direct ? [] : [{ kind: 'hint-cancel' }];
  }

  /** The hint due next. */
  private due(): H {
    const hint = this.plan.order[this.hint] ?? this.plan.order[0];
    if (hint === undefined) {
      throw new Error('a hint plan needs at least one hint');
    }
    return hint;
  }
}
