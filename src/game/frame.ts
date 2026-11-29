/**
 * A value that belongs to one rendered frame. No Phaser imports.
 *
 * Taps must be judged against what the player sees: the frame on screen. A
 * tap handler may change what is drawn (a walk mirrors the cat at once), and a
 * second touch of the same touch event is handled before the next frame is
 * drawn, so it must not read the changed state. {@link PerFrame} reads the
 * value on first use after a frame was drawn and hands out that reading until
 * the next frame is drawn ({@link PerFrame.frameDrawn}).
 *
 * Reading on first use is a reading of the frame on screen because, between
 * two rendered frames, only input handlers change what is drawn (animations
 * and timers advance in the game step right before rendering), and every input
 * handler reads this value before it changes anything.
 */
export class PerFrame<T> {
  private value: T | undefined;

  constructor(private readonly read: () => T) {}

  /** The value as of the frame on screen. */
  get(): T {
    this.value ??= this.read();
    return this.value;
  }

  /** Call when a new frame has been drawn: the next get() reads afresh. */
  frameDrawn(): void {
    this.value = undefined;
  }
}
