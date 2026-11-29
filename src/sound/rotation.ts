/**
 * Picks which variant of a sound plays next, so a sound the child triggers
 * again and again does not play the same file twice in a row. No Phaser
 * imports.
 */
export class VariantRotation {
  /**
   * Per pool, the variants recorded by `started` with the time each starts
   * (audio clock). The last one heard is the latest that has started by the
   * time asked; one scheduled ahead only counts once its start has passed.
   */
  private readonly starts = new Map<string, { index: number; at: number }[]>();

  /** `random` returns a number in [0, 1), like `Math.random`. */
  constructor(private readonly random: () => number = Math.random) {}

  /**
   * An index in `[0, count)` for the pool named `key`, never the one that
   * last started for that key while there is another to choose, and only
   * among the indices for which `available` is true (a variant whose file
   * failed to load is not). Returns -1 when none is. Picking records nothing:
   * call `started` once the variant is scheduled, so a variant that fails to
   * load does not count as the last one. `now` is the current time on the
   * clock `started` was given; a variant scheduled to start later does not
   * count yet.
   */
  pick(
    key: string,
    count: number,
    available: (index: number) => boolean = () => true,
    now = Infinity,
  ): number {
    const choices = this.choices(key, count, available, now);
    return choices[Math.min(choices.length - 1, Math.floor(this.random() * choices.length))] ?? -1;
  }

  /**
   * Whether `index`, picked earlier, is still one `pick` could choose now. A
   * pick made while its file was loading can be overtaken: two channels pick
   * from one pool before either starts, and the first to start makes the
   * other's pick a repeat. Check it again just before starting, and pick
   * again when it no longer fits.
   */
  fits(
    key: string,
    index: number,
    count: number,
    available: (index: number) => boolean = () => true,
    now = Infinity,
  ): boolean {
    return this.choices(key, count, available, now).includes(index);
  }

  /**
   * The variant of `key` heard last by `now`: of those recorded, the latest
   * whose start has passed (among equal times, the one recorded last). Older
   * heard ones are forgotten; ones still ahead are kept.
   */
  lastHeard(key: string, now = Infinity): number | undefined {
    const list = this.starts.get(key) ?? [];
    let heard: { index: number; at: number } | undefined;
    for (const entry of list) {
      if (entry.at <= now && (heard === undefined || entry.at >= heard.at)) {
        heard = entry;
      }
    }
    if (heard) {
      const keep = heard;
      this.starts.set(
        key,
        list.filter((entry) => entry === keep || entry.at > now),
      );
    }
    return heard?.index;
  }

  /** The indices `pick` chooses from. */
  private choices(
    key: string,
    count: number,
    available: (index: number) => boolean,
    now: number,
  ): number[] {
    const usable: number[] = [];
    for (let index = 0; index < count; index++) {
      if (available(index)) {
        usable.push(index);
      }
    }
    const previous = this.lastHeard(key, now);
    const others = usable.filter((index) => index !== previous);
    return others.length > 0 ? others : usable;
  }

  /**
   * Records that variant `index` of the pool named `key` starts at `at`
   * (default: at once). It counts as the last one heard once `at` has passed
   * (`pick` with `now`); if it is cancelled before that, call `cancelled`.
   */
  started(key: string, index: number, at = -Infinity): void {
    const list = this.starts.get(key) ?? [];
    list.push({ index, at });
    this.starts.set(key, list);
  }

  /**
   * Forgets the start of variant `index` of the pool named `key` recorded for
   * `at` (default: the latest one of that variant), because it was cancelled
   * before it was heard, so it does not count as played.
   */
  cancelled(key: string, index: number, at?: number): void {
    const list = this.starts.get(key) ?? [];
    for (let i = list.length - 1; i >= 0; i--) {
      const entry = list[i];
      if (entry && entry.index === index && (at === undefined || entry.at === at)) {
        list.splice(i, 1);
        return;
      }
    }
  }
}
