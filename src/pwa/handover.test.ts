import { describe, expect, it } from 'vitest';
import {
  BUILD_QUESTION as WORKER_BUILD_QUESTION,
  SKIP_WAITING as WORKER_SKIP_WAITING,
} from './precache';
import {
  BUILD_QUESTION,
  HELD_EVENTS,
  PLAY_EVENTS,
  RELOAD_MARK,
  SKIP_WAITING,
  reloadsForNewBuild,
  setReloadMark,
  startedOnOlderBuild,
  takeReloadMark,
  type HandoverState,
  type MarkStorage,
} from './handover';

/** An in-memory session storage. */
function memoryStorage(): MarkStorage & { readonly items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
    removeItem: (key) => {
      items.delete(key);
    },
  };
}

const unusable = (): MarkStorage => {
  throw new Error('SecurityError');
};

describe('reload mark', () => {
  it('marks the next load once: the load after it counts as new again', () => {
    const storage = memoryStorage();
    expect(takeReloadMark(() => storage)).toBe(false);
    expect(setReloadMark(() => storage)).toBe(true);
    expect(storage.items.has(RELOAD_MARK)).toBe(true);
    // The automatic reload reads and removes it ...
    expect(takeReloadMark(() => storage)).toBe(true);
    // ... so a later reload by hand may hand over again.
    expect(takeReloadMark(() => storage)).toBe(false);
  });

  it('never allows an automatic reload when the storage cannot be used', () => {
    expect(takeReloadMark(unusable)).toBe(true);
    expect(setReloadMark(unusable)).toBe(false);
    const throwing: MarkStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => undefined,
    };
    expect(takeReloadMark(() => throwing)).toBe(true);
    expect(setReloadMark(() => throwing)).toBe(false);
  });
});

describe('reloadsForNewBuild', () => {
  const untouched: HandoverState = {
    replacedController: true,
    playBegun: false,
    autoReloaded: false,
    reloading: false,
  };

  it('reloads an untouched page of an older build', () => {
    expect(reloadsForNewBuild(untouched)).toBe(true);
  });

  it('never reloads a page in play', () => {
    expect(reloadsForNewBuild({ ...untouched, playBegun: true })).toBe(false);
  });

  it('does not reload when the first worker of a first visit takes control', () => {
    expect(reloadsForNewBuild({ ...untouched, replacedController: false })).toBe(false);
  });

  it('reloads at most once per load the user started', () => {
    expect(reloadsForNewBuild({ ...untouched, autoReloaded: true })).toBe(false);
    expect(reloadsForNewBuild({ ...untouched, reloading: true })).toBe(false);
  });
});

describe('input events', () => {
  it('holds back every event that could start play while the page reloads', () => {
    for (const type of PLAY_EVENTS) {
      expect(HELD_EVENTS).toContain(type);
    }
  });
});

describe('start on an older build', () => {
  it('asks the worker the question it answers', () => {
    expect(BUILD_QUESTION).toBe(WORKER_BUILD_QUESTION);
  });

  it('asks a waiting worker with the message it accepts', () => {
    expect(SKIP_WAITING).toBe(WORKER_SKIP_WAITING);
  });

  it('sees a page served from an older build as taken over before it ran', () => {
    const own = 'naval-i-misia-b https://example.test/';
    const older = 'naval-i-misia-a https://example.test/';
    expect(startedOnOlderBuild({ cache: own, older })).toBe(true);
    // Served from the worker's own build, or no usable answer: nothing to do.
    for (const answer of [{ cache: own, older: null }, null, undefined, 'x', {}, { older: 5 }]) {
      expect(startedOnOlderBuild(answer)).toBe(false);
    }
  });
});
