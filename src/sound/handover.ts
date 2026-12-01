/**
 * Which requests on one sound channel may still start a voice, and what a
 * handover (PlayAction.handover; the ambience changing when scene 3 opens
 * the window) does to them. Kept apart from the Web Audio engine so the
 * whole state table is tested on its own (handover.test.ts) as well as in
 * the engine (engine.test.ts).
 *
 * A channel has at most two live requests, each named by a token:
 *
 * - `current`: what the channel plays, or is still loading to play;
 * - `candidate`: a handover asked for and not yet started.
 *
 * | current  | candidate becomes ready      | candidate fails       | candidate never arrives |
 * |----------|------------------------------|-----------------------|-------------------------|
 * | none     | it plays                     | silence (as before)   | silence                 |
 * | loading  | it plays; current never will | current plays on time | current plays on time   |
 * | playing  | it fades in, current fades   | current plays on      | current plays on        |
 *
 * A second handover while one is still a candidate replaces that candidate
 * (it never started, so nothing is heard of it); the current stays. A
 * handover back to what is already current only drops the candidate
 * (`keepCurrent`): the playing loop is not restarted. A usual play or a stop
 * cancels everything.
 */
/** What a request on a channel plays: its pool of cues, and who it belongs to, if anyone says. */
export interface RequestInfo {
  /** Its pool of cues, joined (`PlayAction.pool`). */
  readonly pool: string;
  /** The action it belongs to (`PlayAction.tag`), so only that one ends it. */
  readonly tag: string | undefined;
}

export class ChannelRequests {
  private issued = 0;
  private current: number | undefined;
  private candidate: number | undefined;
  private currentInfo: RequestInfo | undefined;
  private candidateInfo: RequestInfo | undefined;

  /** A usual play: everything before it is cancelled. Returns its token. */
  replace(info: RequestInfo): number {
    this.issued += 1;
    this.current = this.issued;
    this.currentInfo = info;
    this.candidate = undefined;
    this.candidateInfo = undefined;
    return this.issued;
  }

  /** What the current request plays (or is loading to play), if there is one. */
  now(): RequestInfo | undefined {
    return this.current === undefined ? undefined : this.currentInfo;
  }

  /**
   * A handover back to what is already current (a room restart asking for
   * the morning while the day still loads or failed): the waiting candidate
   * is dropped and the current request goes on as it is.
   */
  keepCurrent(): void {
    this.candidate = undefined;
    this.candidateInfo = undefined;
  }

  /**
   * A handover: the current request stays live (playing, or still loading
   * and free to start) until this one starts; an earlier candidate is
   * dropped. Returns its token.
   */
  handOver(info: RequestInfo): number {
    this.issued += 1;
    this.candidate = this.issued;
    this.candidateInfo = info;
    return this.issued;
  }

  /** A stop: nothing on the channel may start any more. */
  stop(): void {
    this.issued += 1;
    this.current = undefined;
    this.candidate = undefined;
    this.currentInfo = undefined;
    this.candidateInfo = undefined;
  }

  /** Whether the request `token` may still start a voice. */
  alive(token: number): boolean {
    return token === this.current || token === this.candidate;
  }

  /**
   * The request `token` starts a voice. Returns true when it is a handover
   * taking over: the voices of every other request on the channel fade out
   * now, and the old current request (if still loading) never starts.
   */
  started(token: number): boolean {
    if (token !== this.candidate) {
      return false;
    }
    this.current = token;
    this.currentInfo = this.candidateInfo;
    this.candidate = undefined;
    this.candidateInfo = undefined;
    return true;
  }

  /** The request `token` will never start (no usable file, or too late); what it would replace stays. */
  failed(token: number): void {
    if (token === this.candidate) {
      this.candidate = undefined;
      this.candidateInfo = undefined;
    } else if (token === this.current) {
      this.current = undefined;
      this.currentInfo = undefined;
    }
  }

  /** Whether any request on the channel may still start. */
  pending(): boolean {
    return this.current !== undefined || this.candidate !== undefined;
  }
}
