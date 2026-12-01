import { describe, expect, it } from 'vitest';
import { ChannelRequests } from './handover';

const MORNING = { pool: 'amb-morning', tag: undefined };
const DAY = { pool: 'amb-day', tag: undefined };

describe('the requests on a channel (handover)', () => {
  it('cancels everything before a usual play or a stop', () => {
    const requests = new ChannelRequests();
    const first = requests.replace(MORNING);
    const second = requests.replace(MORNING);
    expect(requests.alive(first)).toBe(false);
    expect(requests.alive(second)).toBe(true);
    requests.stop();
    expect(requests.alive(second)).toBe(false);
    expect(requests.pending()).toBe(false);
  });

  it('with nothing current: the handover plays when ready, and leaves silence when it fails', () => {
    const requests = new ChannelRequests();
    const day = requests.handOver(DAY);
    expect(requests.alive(day)).toBe(true);
    expect(requests.started(day)).toBe(true);
    const never = new ChannelRequests();
    never.failed(never.handOver(DAY));
    expect(never.pending()).toBe(false);
  });

  it('keeps a current request that is still loading free to start until the handover starts', () => {
    // Ready first: the handover takes over and the loading one never starts.
    const requests = new ChannelRequests();
    const morning = requests.replace(MORNING);
    const day = requests.handOver(DAY);
    expect(requests.alive(morning)).toBe(true);
    expect(requests.started(day)).toBe(true);
    expect(requests.alive(morning)).toBe(false);
    // Failed: the loading one plays when its file comes.
    const failing = new ChannelRequests();
    const kept = failing.replace(MORNING);
    failing.failed(failing.handOver(DAY));
    expect(failing.alive(kept)).toBe(true);
    expect(failing.started(kept)).toBe(false);
  });

  it('keeps what plays until the handover starts, and for good when it fails or never comes', () => {
    const requests = new ChannelRequests();
    const morning = requests.replace(MORNING);
    expect(requests.started(morning)).toBe(false);
    const day = requests.handOver(DAY);
    expect(requests.alive(morning)).toBe(true);
    expect(requests.alive(day)).toBe(true);
    requests.failed(day);
    expect(requests.alive(morning)).toBe(true);
    expect(requests.pending()).toBe(true);
  });

  it('lets a second handover replace one not yet started, keeping the current', () => {
    const requests = new ChannelRequests();
    const morning = requests.replace(MORNING);
    const day = requests.handOver(DAY);
    const again = requests.handOver(DAY);
    expect(requests.alive(day)).toBe(false);
    expect(requests.alive(morning)).toBe(true);
    expect(requests.alive(again)).toBe(true);
    // The second one fails: the current stays, the first never returns.
    requests.failed(again);
    expect(requests.alive(morning)).toBe(true);
    expect(requests.alive(day)).toBe(false);
  });

  it('goes back to the current request without restarting it, dropping the change that waits', () => {
    const requests = new ChannelRequests();
    const morning = requests.replace(MORNING);
    const day = requests.handOver(DAY);
    expect(requests.now()).toEqual(MORNING);
    requests.keepCurrent();
    expect(requests.alive(day)).toBe(false);
    expect(requests.alive(morning)).toBe(true);
    expect(requests.now()).toEqual(MORNING);
    // A handover that started becomes what is current.
    const later = requests.handOver(DAY);
    expect(requests.started(later)).toBe(true);
    expect(requests.now()).toEqual(DAY);
  });
});
