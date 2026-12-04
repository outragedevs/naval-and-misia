/**
 * The movement a cat still has to make for a tap of the child
 * (src/scenes/RoomScene.ts): a tap it could not carry out at once, because
 * the other cat walks or jumps, it is in the air itself, or the story has
 * the turn (a step of the story runs). Every path of the scene that remembers, takes up or
 * clears such a tap goes through here, under these rules:
 *
 * 1. Per cat there is at most one pending movement intent: a floor target,
 *    a climb onto the windowsill, a visit to the box or a jump down. The newest movement tap for
 *    the cat (by its `seq`, the order of the child's taps) replaces an older
 *    one, whether it waits, is carried out at once, or comes to nothing (a
 *    walk with nowhere to go); an older one never replaces a newer one.
 * 2. A tap that is only answered (the cat's warm reaction, a tap on a cat at
 *    work, a prop, anything that does not move the cat) never reads,
 *    replaces or clears the pending intent: the scene does not hand it here.
 * 3. The moment a cat starts moving for a movement tap, straight from the
 *    finger or out of the queue, its pending intent is cleared if that tap
 *    is the same or newer: an older intent can never run after a newer
 *    movement of the same cat has started.
 * 4. While the story has the turn (from a step's request until its whole
 *    visible sequence is over, STEP_TURN in glasses.ts) nothing takes either
 *    cat's intent; after the turn each is handed out once, the child's cat
 *    first.
 * 5. A cat the story takes over for good (the companion hiding in the box,
 *    from the gust until the comforting is over; the child's cat, from the
 *    start of the comforting until it is over: scenes 3 and 4) drops its
 *    pending intent and refuses every new one, from whatever path it comes
 *    (a kept tap, a walk the story's turn stopped, the floor tap a jump down
 *    was for): nothing the child asked of it before runs while the story
 *    has it, and it is never handed a movement until the story lets it go.
 *
 * 6. A tap that asks the story for a movement of a cat (a chase, a bite)
 *    is that cat's newest movement tap: older ones are done with
 *    ({@link TapQueue.supersede}), whatever path brings them later (the
 *    floor tap a jump down was for); newer ones are kept as ever. So it is
 *    from the tap on, also when the story only keeps it and the movement
 *    starts later (a tap on the slipping patch, on the bowl during a bite);
 *    until then newer intents wait for it as during the story's turn (rule 4).
 *
 * So after any sequence of taps each cat ends at the destination of its
 * newest movement tap, carried out exactly once (rule 5 aside: a cat the
 * story took over forgets what it was asked before).
 */
import type { CatName } from './art';
import type { TapAction } from './play';

/** Whether a planned tap moves its cat (a movement intent), rather than only being answered. */
export function movesCat(action: TapAction): boolean {
  switch (action.kind) {
    case 'walk':
    case 'climb':
    case 'box-enter':
    case 'perch-jump':
    case 'descend':
    case 'wait':
      return true;
    case 'react':
    case 'prop':
    case 'none':
      return false;
  }
  return false;
}

export class TapQueue<T extends { readonly seq: number }> {
  private readonly intents = new Map<CatName, T>();
  /** Cats the story has taken over (rule 5). */
  private readonly taken = new Set<CatName>();
  /** Per cat, the newest tap that asked the story for a movement (rule 6). */
  private readonly superseded = new Map<CatName, number>();

  /**
   * A movement tap the cat cannot carry out now (rule 1): it becomes the
   * cat's pending intent unless a newer one is pending, or the story has
   * taken the cat over (rule 5).
   */
  intend(cat: CatName, tap: T): void {
    if (this.taken.has(cat) || tap.seq <= (this.superseded.get(cat) ?? -Infinity)) {
      return;
    }
    const pending = this.intents.get(cat);
    if (!pending || tap.seq >= pending.seq) {
      this.intents.set(cat, tap);
    }
  }

  /**
   * The cat starts moving for `tap` (rule 3), or the child gave it the newer
   * movement tap `tap` (rule 1): a pending intent no newer than it is done
   * with.
   */
  started(cat: CatName, tap: T): void {
    const pending = this.intents.get(cat);
    if (pending && pending.seq <= tap.seq) {
      this.intents.delete(cat);
    }
  }

  /**
   * The cat's turn has come (the other cat's walk ended, it landed, the
   * story's turn ended): the newest of its pending intent and `fallback`
   * (the floor tap a jump down was for), to carry out now; it is no longer
   * pending. While the story has the turn (`storyTurn`) it gets nothing and
   * keeps the newest as its intent (rule 4).
   */
  turn(cat: CatName, storyTurn: boolean, fallback?: T): T | undefined {
    if (fallback) {
      this.intend(cat, fallback);
    }
    const tap = this.intents.get(cat);
    if (storyTurn || this.taken.has(cat)) {
      return undefined;
    }
    this.intents.delete(cat);
    return tap;
  }

  /**
   * The story moves the cat for the child's tap number `seq` (rule 6): a
   * movement intent no newer than it is dropped, now or when it comes later.
   */
  supersede(cat: CatName, seq: number): void {
    this.superseded.set(cat, Math.max(seq, this.superseded.get(cat) ?? -Infinity));
    const pending = this.intents.get(cat);
    if (pending && pending.seq <= seq) {
      this.intents.delete(cat);
    }
  }

  /** Whether a movement intent is pending for the cat. */
  has(cat: CatName): boolean {
    return this.intents.has(cat);
  }

  /**
   * The story takes the cat over (rule 5): its pending intent is dropped,
   * and every new one is refused until {@link TapQueue.giveBack}.
   */
  takeOver(cat: CatName): void {
    this.taken.add(cat);
    this.intents.delete(cat);
  }

  /** The story lets the cat go again: from now on it keeps the child's taps as before. */
  giveBack(cat: CatName): void {
    this.taken.delete(cat);
  }

  /** Whether the story has taken the cat over (rule 5). */
  isTaken(cat: CatName): boolean {
    return this.taken.has(cat);
  }

  /** The room starts afresh: nothing is pending, the story holds no cat. */
  clear(): void {
    this.intents.clear();
    this.taken.clear();
    this.superseded.clear();
  }
}
