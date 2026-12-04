import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { LineAvailability } from './availability';
import type { Invitation } from './cues';
import { ToyInvitations } from './invitations';

let available: LineAvailability;
let play: Mock<(line: Invitation) => void>;
let dropWaiting: Mock<(line: Invitation) => void>;
let invitations: ToyInvitations;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  available = 'now';
  play = vi.fn<(line: Invitation) => void>();
  dropWaiting = vi.fn<(line: Invitation) => void>();
  invitations = new ToyInvitations({ availability: () => available, play, dropWaiting });
});

afterEach(() => {
  invitations.reset();
  vi.useRealTimers();
});

describe('occasional toy invitations', () => {
  it('retries behind a current story line, then offers the cue just once', () => {
    available = 'later';
    invitations.offer('yarn-invite');
    vi.advanceTimersByTime(600);
    expect(play).not.toHaveBeenCalled();
    available = 'now';
    invitations.storyWaiting(true);
    vi.advanceTimersByTime(600);
    expect(play).not.toHaveBeenCalled();
    invitations.storyWaiting(false);
    vi.advanceTimersByTime(150);
    expect(play).toHaveBeenCalledExactlyOnceWith('yarn-invite');
    invitations.offer('yarn-invite');
    vi.advanceTimersByTime(6_000);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('drops just the invitation being acted on or about to compete with the story', () => {
    invitations.offer('chestnut-invite');
    invitations.end('yarn-invite');
    expect(dropWaiting).not.toHaveBeenCalled();
    expect(invitations.storyTakesPriority()).toBe(true);
    expect(dropWaiting).toHaveBeenCalledExactlyOnceWith('chestnut-invite');
    expect(invitations.storyTakesPriority()).toBe(false);

    invitations.offer('chestnut-turn');
    invitations.end('chestnut-turn');
    expect(dropWaiting).toHaveBeenLastCalledWith('chestnut-turn');
    vi.advanceTimersByTime(6_000);
    expect(play.mock.calls).toEqual([['chestnut-invite'], ['chestnut-turn']]);
  });

  it('never sends a pending invitation after a doorway, an expired window or a reserved story line', () => {
    available = 'later';
    invitations.offer('yarn-invite');
    invitations.changeRoom(true);
    available = 'now';
    invitations.offer('chestnut-invite');
    vi.advanceTimersByTime(6_000);
    expect(play).not.toHaveBeenCalled();
    invitations.changeRoom(false);

    available = 'locked';
    invitations.offer('chestnut-turn');
    vi.advanceTimersByTime(6_000);
    available = 'now';
    vi.advanceTimersByTime(200);
    expect(play).not.toHaveBeenCalled();
  });
});
