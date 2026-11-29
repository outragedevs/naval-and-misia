import { describe, expect, it, vi } from 'vitest';
import {
  watchDevicePixelRatio,
  type ChangeNotifier,
  type PixelRatioEnvironment,
} from './responsive';

/** A media query whose `change` listeners the test can fire by hand. */
class FakeQuery implements ChangeNotifier {
  readonly listeners = new Set<() => void>();

  constructor(readonly media: string) {}

  addEventListener(_type: 'change', listener: () => void, options?: AddEventListenerOptions): void {
    if (options?.once) {
      const once = (): void => {
        this.listeners.delete(once);
        listener();
      };
      // Remember the original so removeEventListener can find it.
      onceWrappers.set(listener, once);
      this.listeners.add(once);
    } else {
      this.listeners.add(listener);
    }
  }

  removeEventListener(_type: 'change', listener: () => void): void {
    this.listeners.delete(onceWrappers.get(listener) ?? listener);
  }

  fire(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

const onceWrappers = new WeakMap<() => void, () => void>();

/** Fake `window` that records every media query created. */
function fakeEnvironment(initialRatio: number) {
  const queries: FakeQuery[] = [];
  const env = {
    devicePixelRatio: initialRatio,
    matchMedia(query: string): FakeQuery {
      const fake = new FakeQuery(query);
      queries.push(fake);
      return fake;
    },
  } satisfies PixelRatioEnvironment;
  const latest = (): FakeQuery => {
    const query = queries.at(-1);
    if (!query) {
      throw new Error('no media query registered');
    }
    return query;
  };
  return { env, queries, latest };
}

describe('watchDevicePixelRatio', () => {
  it('listens for the current device pixel ratio', () => {
    const { env, queries, latest } = fakeEnvironment(1.5);
    watchDevicePixelRatio(() => {}, env);

    expect(queries).toHaveLength(1);
    expect(latest().media).toBe('(resolution: 1.5dppx)');
    expect(latest().listeners.size).toBe(1);
  });

  it('reports each change and re-registers for the new ratio', () => {
    const { env, queries, latest } = fakeEnvironment(1);
    const onChange = vi.fn<() => void>();
    watchDevicePixelRatio(onChange, env);

    const first = latest();
    env.devicePixelRatio = 2;
    first.fire();

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(first.listeners.size).toBe(0);
    expect(latest().media).toBe('(resolution: 2dppx)');
    expect(latest().listeners.size).toBe(1);

    env.devicePixelRatio = 1.25;
    latest().fire();

    expect(onChange).toHaveBeenCalledTimes(2);
    expect(queries.map((query) => query.media)).toEqual([
      '(resolution: 1dppx)',
      '(resolution: 2dppx)',
      '(resolution: 1.25dppx)',
    ]);
  });

  it('stops listening after cleanup', () => {
    const { env, queries, latest } = fakeEnvironment(1);
    const onChange = vi.fn<() => void>();
    const stop = watchDevicePixelRatio(onChange, env);

    env.devicePixelRatio = 2;
    latest().fire();
    stop();

    expect(latest().listeners.size).toBe(0);
    latest().fire();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(queries).toHaveLength(2);
  });
});
