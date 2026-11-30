/**
 * Plays waiting to be reported as over, per thing that moves (a prop, a cat).
 * A play replaced by a newer one on the same thing (the yarn tapped again
 * while it rolls) is not over: its report waits, with its own tap time in
 * it, and goes out together with the newer one's only when the thing has
 * come to rest, in the order the plays were made. Nothing is reported while
 * the thing still moves, and nothing when the room is left. Pure, no Phaser.
 */
export class PendingCompletions<Key> {
  private readonly waiting = new Map<Key, (() => void)[]>();

  /** A play on `key` started; `report` tells the story it is over. */
  add(key: Key, report: () => void): void {
    const list = this.waiting.get(key) ?? [];
    list.push(report);
    this.waiting.set(key, list);
  }

  /** `key` has come to rest: every play waiting on it is over, oldest first. */
  rest(key: Key): void {
    const list = this.waiting.get(key) ?? [];
    this.waiting.delete(key);
    for (const report of list) {
      report();
    }
  }

  /** The plays on `key` will never be over (cancelled): forgotten, unreported. */
  drop(key: Key): void {
    this.waiting.delete(key);
  }

  /** The room is left: everything is forgotten, nothing reported. */
  clear(): void {
    this.waiting.clear();
  }
}
