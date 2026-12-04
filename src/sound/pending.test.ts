import { describe, expect, it } from 'vitest';
import { actionsFor, STROKING, type SoundEvent } from './events';
import { GOODNIGHT_HUM_WAIT } from './narrator-wait';
import {
  duePending,
  enqueuePending,
  PENDING_MAX,
  PENDING_ONE_SHOT_MAX_AGE_MS,
  type PendingPlay,
} from './pending';

const never = () => 0.999;
const always = () => 0;

/** Queues the events in order, each at its time (ms), and returns the queue. */
function queueOf(events: readonly (readonly [number, SoundEvent])[]): PendingPlay[] {
  let queue: PendingPlay[] = [];
  for (const [at, event] of events) {
    queue = enqueuePending(queue, actionsFor(event, never), at);
  }
  return queue;
}

function channels(queue: readonly PendingPlay[], now: number): string[] {
  return duePending(queue, now).map(({ action }) => action.channel);
}

/** The yawn queued when Naval sat down at 0 ms, as it leaves the queue at `now` (ms). */
function yawnAt(now: number): number {
  const queue = enqueuePending(
    [],
    actionsFor({ type: 'arrive', cat: 'naval', rest: 'sit' }, always),
    0,
  );
  const [due] = duePending(queue, now);
  if (!due || due.action.channel !== 'yawn:naval') throw new Error('missing yawn');
  return due.due;
}

describe('pending sound actions', () => {
  it('starts a queued sound at the level a later level change set for its channel', () => {
    let queue = enqueuePending([], actionsFor({ type: 'comfort-purr', deep: true }, never), 0);
    queue = enqueuePending(queue, actionsFor({ type: 'comfort-purr-calm' }, never), 100);
    const [purr] = duePending(queue, 200);
    expect(purr?.action).toMatchObject({ channel: 'purr:comfort', level: 0.7 });
    // Other channels are untouched, and a level change alone queues nothing.
    expect(enqueuePending([], actionsFor({ type: 'comfort-purr-calm' }, never), 0)).toEqual([]);
  });

  it('keeps a tap that came before the catalog and plays it when ready', () => {
    const queue = queueOf([[0, { type: 'cat-tap', cat: 'naval' }]]);
    expect(channels(queue, 300)).toEqual(['voice:naval']);
  });

  it('keeps the footsteps of a walk that is still going on, however long the wait', () => {
    const queue = queueOf([[0, { type: 'walk-start', cat: 'misia' }]]);
    expect(channels(queue, 10 * PENDING_ONE_SHOT_MAX_AGE_MS)).toEqual(['steps:misia']);
  });

  it('plays no footsteps for a walk that ended while waiting', () => {
    const stopped = queueOf([
      [0, { type: 'walk-start', cat: 'misia' }],
      [200, { type: 'walk-stop', cat: 'misia' }],
    ]);
    expect(channels(stopped, 300)).toEqual([]);
    const arrived = queueOf([
      [0, { type: 'walk-start', cat: 'naval' }],
      [200, { type: 'arrive', cat: 'naval', rest: 'stand' }],
    ]);
    expect(channels(arrived, 300)).toEqual([]);
  });

  it('a tagged stop cancels only the queued play it belongs to', () => {
    const tender = { type: 'helenka-hum', mood: 'tender' } as const;
    // Her tender hum at the cats, still waiting as she leaves them: dropped.
    const left = queueOf([
      [0, { ...tender, tag: STROKING }],
      [100, { type: 'hum-end' }],
    ]);
    expect(channels(left, 200)).toEqual([]);
    // A tap on her in between: her answer has replaced it and still plays.
    const answered = queueOf([
      [0, { ...tender, tag: STROKING }],
      [100, tender],
      [200, { type: 'hum-end' }],
    ]);
    expect(channels(answered, 300)).toEqual(['helenka:voice']);
    expect(duePending(answered, 300)[0]?.action.tag).toBeUndefined();
  });

  it('a stop only cancels its own channel', () => {
    const queue = queueOf([
      [0, { type: 'walk-start', cat: 'misia' }],
      [100, { type: 'cat-tap', cat: 'naval' }],
      [200, { type: 'walk-stop', cat: 'naval' }],
    ]);
    expect(channels(queue, 300)).toEqual(['steps:misia', 'voice:naval']);
  });

  it('drops a one-shot that has waited too long to belong to its tap', () => {
    const queue = queueOf([[0, { type: 'cat-tap', cat: 'naval' }]]);
    expect(channels(queue, PENDING_ONE_SHOT_MAX_AGE_MS)).toEqual(['voice:naval']);
    expect(channels(queue, PENDING_ONE_SHOT_MAX_AGE_MS + 1)).toEqual([]);
    // Old one-shots also leave the queue when new actions arrive.
    const later = enqueuePending(queue, [], PENDING_ONE_SHOT_MAX_AGE_MS + 1);
    expect(later).toEqual([]);
  });

  it('keeps a delayed one-shot until the late limit after its planned start', () => {
    // The yawn is due 0.7 s after the cat sat: at 1.1 s it is only 0.4 s late.
    expect(yawnAt(1100)).toBeCloseTo(0.7, 9);
    expect(yawnAt(1200)).toBeCloseTo(0.7, 9);
    expect(() => yawnAt(1201)).toThrow('missing yawn');
    // The purr after a head bump (0.8 s delay) likewise, until 1.3 s.
    const bump = enqueuePending([], actionsFor({ type: 'headbump', cats: [] }, never), 0);
    expect(channels(bump, 1300)).toEqual(['purr']);
    expect(channels(bump, 1301)).toEqual([]);
    // New actions clear it out by the same rule.
    expect(enqueuePending(bump, [], 1250).map(({ action }) => action.channel)).toEqual(['purr']);
    // An undelayed tap keeps its one second.
    const tap = queueOf([[0, { type: 'cat-tap', cat: 'naval' }]]);
    expect(channels(tap, PENDING_ONE_SHOT_MAX_AGE_MS + 1)).toEqual([]);
  });

  it('keeps her good night hum as long as it may start late', () => {
    const hum = queueOf([[0, { type: 'helenka-hum', mood: 'goodnight' }]]);
    expect(channels(hum, GOODNIGHT_HUM_WAIT)).toEqual(['helenka:voice']);
    expect(channels(hum, GOODNIGHT_HUM_WAIT + 1)).toEqual([]);
    // Her other hums keep the one second of a one-shot.
    const tender = queueOf([[0, { type: 'helenka-hum', mood: 'tender' }]]);
    expect(channels(tender, PENDING_ONE_SHOT_MAX_AGE_MS + 1)).toEqual([]);
  });

  it('hands each play over with its original due time on the monotonic clock', () => {
    const queue = queueOf([
      [0, { type: 'walk-start', cat: 'misia' }],
      [400, { type: 'cat-tap', cat: 'naval' }],
    ]);
    expect(duePending(queue, 900).map(({ due }) => due)).toEqual([0, 0.4]);
  });

  it('keeps a delayed play tied to its original due time', () => {
    // However late the queue is drained, the yawn stays due 0.7 s after the
    // cat sat, never a fresh 0.7 s after the drain.
    expect(yawnAt(300)).toBeCloseTo(0.7, 9);
    expect(yawnAt(900)).toBeCloseTo(0.7, 9);
  });

  it('keeps only the latest play of a channel that restarts', () => {
    const queue = queueOf([
      [0, { type: 'cat-tap', cat: 'naval' }],
      [100, { type: 'cat-tap', cat: 'naval' }],
    ]);
    expect(queue).toHaveLength(1);
    expect(queue[0]?.at).toBe(100);
  });

  it('does not queue a play that would leave a busy channel alone', () => {
    const [ambience] = actionsFor({ type: 'unlock', ambience: 'day' }, never);
    if (!ambience) throw new Error('missing action');
    const queue = enqueuePending(enqueuePending([], [ambience], 0), [ambience], 100);
    expect(queue).toEqual([{ at: 0, action: ambience }]);
  });

  it('never holds more than the limit, dropping the oldest', () => {
    let queue: PendingPlay[] = [];
    for (let n = 0; n < PENDING_MAX + 3; n++) {
      const [play] = actionsFor({ type: 'headbump', cats: [] }, never);
      if (!play || play.op !== 'play') throw new Error('missing action');
      queue = enqueuePending(queue, [{ ...play, channel: `c${n}` }], n);
    }
    expect(queue).toHaveLength(PENDING_MAX);
    expect(queue[0]?.action.channel).toBe('c3');
  });

  it('keeps the order in which the plays were asked for', () => {
    const queue = queueOf([
      [0, { type: 'headbump', cats: ['naval', 'misia'] }],
      [50, { type: 'cat-tap', cat: 'misia' }],
    ]);
    expect(channels(queue, 100)).toEqual(['headbump', 'purr', 'voice:misia']);
  });
});
