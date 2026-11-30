import type { CatName } from './art';
import type { Interaction } from './story';

/** The part of the story's counter a head-bump prediction talks to. */
export interface BumpLedger {
  notice(thing: Interaction, now: number, busy: boolean, since: number): void;
  withdraw(thing: Interaction, at: number): void;
}

/**
 * Floor taps predicted to walk a cat into a head bump (see `tappedThing`),
 * each owned by the one live walk that carries it out. Pure, no Phaser.
 *
 * The tap time goes to the counter only when the walk really starts (a tap
 * that finds no way, or waits in a queue, records nothing yet), and leaves it
 * again when that walk ends without its bump: it arrives elsewhere, the other
 * cat has moved, or a newer order replaces it. It stays once the bump starts.
 */
export class BumpWalks {
  private readonly owned = new Map<CatName, number>();

  constructor(private readonly ledger: BumpLedger) {}

  /**
   * A walk of `cat` started for the tap made at `at`; `predicted`: that tap
   * was predicted to end in a head bump. It replaces the cat's earlier walk.
   */
  started(cat: CatName, at: number, predicted: boolean): void {
    this.ended(cat, false);
    if (predicted) {
      this.owned.set(cat, at);
      this.ledger.notice('headbump', at, true, at);
    }
  }

  /**
   * The walk of `cat` ended: with its head bump (`bumped`, kept) or without
   * (withdrawn). `at`: only the walk of that tap, if given.
   */
  ended(cat: CatName, bumped: boolean, at?: number): void {
    const owned = this.owned.get(cat);
    if (owned === undefined || (at !== undefined && at !== owned)) {
      return;
    }
    this.owned.delete(cat);
    if (!bumped) {
      this.ledger.withdraw('headbump', owned);
    }
  }

  /** Whether a prediction is held for `cat` (for tests). */
  holds(cat: CatName): boolean {
    return this.owned.has(cat);
  }
}
