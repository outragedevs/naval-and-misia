import { describe, expect, it } from 'vitest';
import { GESTURE_EVENTS, startsAudio } from './gesture';

describe('which input starts audio', () => {
  it('starts on a primary mouse button press', () => {
    expect(startsAudio({ type: 'pointerdown', pointerType: 'mouse', button: 0 })).toBe(true);
  });

  it('never starts on a secondary or middle mouse button', () => {
    expect(startsAudio({ type: 'pointerdown', pointerType: 'mouse', button: 2 })).toBe(false);
    expect(startsAudio({ type: 'pointerdown', pointerType: 'mouse', button: 1 })).toBe(false);
    expect(startsAudio({ type: 'pointerup', pointerType: 'mouse', button: 0 })).toBe(false);
  });

  it('starts on a touch or pen tap when it lifts, which carries the activation', () => {
    expect(startsAudio({ type: 'pointerup', pointerType: 'touch', button: 0 })).toBe(true);
    expect(startsAudio({ type: 'pointerup', pointerType: 'pen', button: 0 })).toBe(true);
    expect(startsAudio({ type: 'touchend' })).toBe(true);
    expect(startsAudio({ type: 'pointerdown', pointerType: 'touch', button: 0 })).toBe(false);
    expect(startsAudio({ type: 'pointerup', pointerType: 'pen', button: 5 })).toBe(false);
  });

  it('never starts on a key or a click event', () => {
    expect(startsAudio({ type: 'keydown' })).toBe(false);
    expect(startsAudio({ type: 'click', button: 0 })).toBe(false);
    expect(startsAudio({ type: 'mousedown', button: 0 })).toBe(false);
    expect(GESTURE_EVENTS).not.toContain('keydown');
  });
});
