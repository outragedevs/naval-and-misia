/**
 * The room's ambience as the sound facade (sound.ts) sends it: one loop at a
 * time, started once when audio becomes ready. A change before then is only
 * remembered, so startup plays the ambience chosen last, once; queuing the
 * change as well would replay it after startup as a handover from the loop
 * to a second copy of itself.
 */
import type { Ambience, SoundEvent } from './events';

export class RoomAmbience {
  private current: Ambience = 'morning';
  private ready = false;

  /** Audio has become ready: the event that starts the ambience as it is now. */
  unlock(): SoundEvent {
    this.ready = true;
    return { type: 'unlock', ambience: this.current };
  }

  /**
   * The room's ambience is set (scene 3 opens the window; a restart brings
   * the morning back): the events to send now. None when it is unchanged, and
   * none before audio is ready (`unlock` then starts the one chosen last).
   */
  set(next: Ambience): SoundEvent[] {
    if (next === this.current) {
      return [];
    }
    this.current = next;
    return this.ready ? [{ type: 'ambience', ambience: next }] : [];
  }
}
