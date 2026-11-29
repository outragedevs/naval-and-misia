/**
 * Which input starts audio. Pure rules, no DOM access. Audio (and the room
 * ambience with it) starts only from a tap: a touch, or a pointer pressed with
 * its primary button, the same input `RoomScene` reacts to. A keypress or a
 * secondary mouse button never starts it.
 *
 * Browsers grant the user activation needed to start audio on a mouse's
 * `pointerdown` but on a touch's or pen's `pointerup` (or `touchend`), so a
 * tap is recognised on whichever of those carries it.
 */

/** Events the engine listens to for the first tap. */
export const GESTURE_EVENTS = ['pointerdown', 'pointerup', 'touchend'] as const;

/** The parts of an input event the rule looks at. */
export interface GestureEvent {
  readonly type: string;
  /** `PointerEvent.pointerType`; absent on other events. */
  readonly pointerType?: string;
  /** `MouseEvent.button` (0 is the primary button, also for touch and pen). */
  readonly button?: number;
}

/** Whether `event` is a tap that may start audio. */
export function startsAudio(event: GestureEvent): boolean {
  switch (event.type) {
    case 'pointerdown':
      return event.pointerType === 'mouse' && event.button === 0;
    case 'pointerup':
      return (event.pointerType === 'touch' || event.pointerType === 'pen') && event.button === 0;
    case 'touchend':
      return true;
    default:
      return false;
  }
}
