import { describe, expect, it } from 'vitest';
import { RoomAmbience } from './ambience';

describe('the room ambience', () => {
  it('only remembers a change before audio is ready, so startup plays it once', () => {
    const room = new RoomAmbience();
    // The window opens before audio is ready: nothing is queued...
    expect(room.set('day')).toEqual([]);
    // ...and startup plays the day once, with no handover after it.
    expect(room.unlock()).toEqual({ type: 'unlock', ambience: 'day' });
    expect(room.set('day')).toEqual([]);
  });

  it('starts the morning at startup and hands over to the day once audio runs', () => {
    const room = new RoomAmbience();
    expect(room.unlock()).toEqual({ type: 'unlock', ambience: 'morning' });
    expect(room.set('morning')).toEqual([]);
    expect(room.set('day')).toEqual([{ type: 'ambience', ambience: 'day' }]);
    expect(room.set('day')).toEqual([]);
    // Scene 7's evening.
    expect(room.set('evening')).toEqual([{ type: 'ambience', ambience: 'evening' }]);
    // A restart brings the morning back.
    expect(room.set('morning')).toEqual([{ type: 'ambience', ambience: 'morning' }]);
  });
});
