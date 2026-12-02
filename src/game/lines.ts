/**
 * Asking for one narrator's line at a time, attempt by attempt, as a story
 * beat does (src/game/story.ts): the scene answers every `narrator-line`
 * ask with a `line-answer` report (the sound module's answer, see
 * src/sound/availability.ts). Pure; no Phaser, no sound.
 */
import type { NarratorLine, StoryEffect, StoryReport } from './story';

/** How often a line not answered for good yet is asked for again, in ms. */
export const LINE_RETRY = 500;

/** One line to ask for. */
export interface LineRequest {
  readonly line: NarratorLine;
  /** How long it may wait to be heard, from now (Infinity: no limit). */
  readonly giveUp: number;
  /**
   * Whether it waits for audio that is not there yet but may come, within
   * its give-up time: audio still locked (it starts with the first tap) or
   * the audio index still on its way (`pending`). The opening line and the
   * pick line do; a hint is skipped.
   */
  readonly waitsForAudio: boolean;
  /**
   * When it must have ended at the latest, in play time: each ask carries
   * the time left (`within`), and the sound engine does not start a line
   * that would end later (scene 7's finale).
   */
  readonly endBy?: number;
  /** A report after which it is dropped if it has not started (a cat switch). */
  readonly dropOn?: (event: StoryReport) => boolean;
}

/** How an asked line ended: heard, skipped (cannot be heard) or dropped unheard. */
export type LineOutcome = 'heard' | 'skipped' | 'dropped';

interface Asking extends Omit<LineRequest, 'giveUp'> {
  /** How long it may wait to be heard, from `due` (see {@link LineAsker.limit}). */
  giveUp: number;
  readonly attempt: number;
  readonly due: number;
  finalAsked: boolean;
}

/**
 * Asks for one line at a time: once now, then every {@link LINE_RETRY} ms
 * until it is answered for good. When its give-up time is over (not only at
 * the next regular ask, also when it was cut, `limit`) one last ask only
 * confirms a line that has started; unanswered or not started, it is
 * dropped (`hint-cancel`, which drops a line not started yet and never cuts
 * one already speaking). `over` hears how each line ended. One more line
 * may wait its turn ({@link LineAsker.askNext}): it is asked for as soon as
 * the line asked for now is over.
 */
export class LineAsker {
  private attempt = 0;
  private asking: Asking | undefined;
  /** The line asked for once the current one is over, if any. */
  private next: LineRequest | undefined;
  private nextAsk = Infinity;

  constructor(
    private readonly over: (
      line: NarratorLine,
      outcome: LineOutcome,
      now: number,
    ) => void = () => {},
  ) {}

  /** The line asked for now, if any. */
  current(): NarratorLine | undefined {
    return this.asking?.line;
  }

  /** Starts asking for `request` (a new attempt) and asks once now. */
  ask(request: LineRequest, now: number): StoryEffect[] {
    this.attempt += 1;
    this.asking = { ...request, attempt: this.attempt, due: now, finalAsked: false };
    return this.askAgain(now);
  }

  /**
   * Asks for `request` once the line asked for now is over (heard, skipped
   * or dropped), or at once when none is; its give-up time counts from when
   * it is asked. A line already waiting its turn is replaced.
   */
  askNext(request: LineRequest, now: number): StoryEffect[] {
    if (!this.asking) {
      return this.ask(request, now);
    }
    this.next = request;
    return [];
  }

  /** Gives the line asked for now at most `giveUp` more ms to be heard. */
  limit(giveUp: number, now: number): void {
    const asking = this.asking;
    if (asking && !asking.finalAsked) {
      asking.giveUp = Math.min(asking.giveUp, now - asking.due + giveUp);
      // Its last ask comes when its time is up, not at the next regular ask.
      this.nextAsk = Math.min(this.nextAsk, asking.due + asking.giveUp);
    }
  }

  /** Game time passes: asks again when due. */
  update(now: number): StoryEffect[] {
    return this.asking && now >= this.nextAsk ? this.askAgain(now) : [];
  }

  private askAgain(now: number): StoryEffect[] {
    const asking = this.asking;
    if (!asking) {
      return [];
    }
    // Asked again in a while, but never past the end of its give-up time.
    const end = asking.due + asking.giveUp;
    this.nextAsk = now < end ? Math.min(now + LINE_RETRY, end) : now + LINE_RETRY;
    if (asking.finalAsked) {
      // The last ask was never answered (no scene to answer it): dropped.
      return this.end('dropped', now);
    }
    const within = asking.endBy === undefined ? {} : { within: asking.endBy - now };
    if (now - asking.due >= asking.giveUp) {
      asking.finalAsked = true;
      return [
        {
          kind: 'narrator-line',
          line: asking.line,
          attempt: asking.attempt,
          final: true,
          ...within,
        },
      ];
    }
    return [{ kind: 'narrator-line', line: asking.line, attempt: asking.attempt, ...within }];
  }

  /** A report from the scene: the answer to an ask, or one the line is dropped on. */
  report(event: StoryReport, now: number): StoryEffect[] {
    const asking = this.asking;
    if (!asking) {
      return [];
    }
    if (event.kind !== 'line-answer') {
      // A line waiting its turn is dropped on its own report, never asked.
      const next = this.next;
      if (next?.dropOn?.(event) === true) {
        this.next = undefined;
        this.over(next.line, 'dropped', now);
      }
      return asking.dropOn?.(event) === true ? this.end('dropped', now) : [];
    }
    if (event.attempt !== asking.attempt) {
      return [];
    }
    switch (event.answer) {
      case 'played':
        return this.end('heard', now);
      case 'locked':
      case 'pending':
        // Audio waits for the first tap, or its index is still on its way: a
        // line that may wait for it does (within its give-up time); any other
        // is skipped, so nothing stalls.
        return asking.waitsForAudio ? [] : this.end('skipped', now);
      case 'unavailable':
        // It cannot be heard in this game at all: skipped at once.
        return this.end('skipped', now);
      case 'later':
        return asking.finalAsked ? this.end('dropped', now) : [];
    }
    return [];
  }

  /** Stops asking: a line not started yet is dropped, and so is one waiting its turn. */
  drop(now: number): StoryEffect[] {
    const next = this.next;
    this.next = undefined;
    if (next) {
      this.over(next.line, 'dropped', now);
    }
    return this.asking ? this.end('dropped', now) : [];
  }

  /** The line asked for now is over; the one waiting its turn, if any, is asked for. */
  private end(outcome: LineOutcome, now: number): StoryEffect[] {
    const asking = this.asking;
    this.asking = undefined;
    this.nextAsk = Infinity;
    if (asking) {
      this.over(asking.line, outcome, now);
    }
    const effects: StoryEffect[] = outcome === 'dropped' ? [{ kind: 'hint-cancel' }] : [];
    const next = this.next;
    this.next = undefined;
    if (next && !this.asking) {
      effects.push(...this.ask(next, now));
    }
    return effects;
  }
}
