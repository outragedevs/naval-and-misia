/**
 * The movement a cat still has to make for a tap of the child
 * (src/scenes/RoomScene.ts): a tap it could not carry out at once, because
 * the other cat walks or jumps, it is in the air itself, or the story has
 * the turn (a step of the story runs). Every path of the scene that remembers, takes up or
 * clears such a tap goes through here, under these rules:
 *
 * 1. Per cat there is at most one pending movement intent: a floor target,
 *    a climb onto the windowsill, a jump down. The newest movement tap for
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
 *
 * So after any sequence of taps each cat ends at the destination of its
 * newest movement tap, carried out exactly once.
 */
import type { CatName } from './art';
import type { TapAction } from './play';

/** Whether a planned tap moves its cat (a movement intent), rather than only being answered. */
export function movesCat(action: TapAction): boolean {
  switch (action.kind) {
    case 'walk':
    case 'climb':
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

  /**
   * A movement tap the cat cannot carry out now (rule 1): it becomes the
   * cat's pending intent unless a newer one is pending.
   */
  intend(cat: CatName, tap: T): void {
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
    if (storyTurn) {
      return undefined;
    }
    this.intents.delete(cat);
    return tap;
  }

  /** Whether a movement intent is pending for the cat. */
  has(cat: CatName): boolean {
    return this.intents.has(cat);
  }

  /** The room starts afresh: nothing is pending. */
  clear(): void {
    this.intents.clear();
  }
}
