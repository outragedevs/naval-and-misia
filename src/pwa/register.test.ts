import { afterEach, describe, expect, it, vi } from 'vitest';
import { SKIP_WAITING, SKIP_WAITING_RETRY } from './handover';

/** A fake worker of the registration: its state and the messages it got. */
class FakeWorker extends EventTarget {
  readonly messages: unknown[] = [];
  constructor(public state: string) {
    super();
  }
  postMessage(data: unknown): void {
    this.messages.push(data);
  }
  /** Moves to `state`, as the browser tells the page. */
  becomes(state: string): void {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
}

/** A fake registration with no active worker (no update check). */
class FakeRegistration extends EventTarget {
  active: FakeWorker | null = null;
  waiting: FakeWorker | null = null;
  installing: FakeWorker | null = null;
  /** register.ts listens for its updates. */
  watched = false;
  update = async (): Promise<void> => undefined;
  override addEventListener(...args: Parameters<EventTarget['addEventListener']>): void {
    this.watched = true;
    super.addEventListener(...args);
  }
}

/**
 * Runs register.ts in a fake page that this deploy's worker controls. Timers
 * only run when `runTimers` is called; the page's load event registers
 * `registration` (`load`).
 */
async function startPage(...given: [registration?: unknown]) {
  // Taken from the arguments, so an explicit `undefined` stays `undefined`.
  const registration = given.length > 0 ? given[0] : new FakeRegistration();
  const container = new EventTarget();
  const worker = { scriptURL: 'https://example.test/sw.js', postMessage: () => undefined };
  Object.assign(container, {
    controller: worker,
    register: async () => registration,
  });
  const reload = vi.fn<() => void>();
  const items = new Map<string, string>();
  const page = new EventTarget();
  const timers: { readonly run: () => void; readonly delay: number }[] = [];
  Object.assign(page, {
    location: { href: 'https://example.test/', reload },
    setTimeout: (run: () => void, delay: number) => timers.push({ run, delay }),
    clearTimeout: () => undefined,
    sessionStorage: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
      removeItem: (key: string) => items.delete(key),
    },
  });
  vi.resetModules();
  vi.stubEnv('PROD', true);
  vi.stubGlobal('window', page);
  vi.stubGlobal('navigator', { serviceWorker: container });
  vi.stubGlobal('document', new EventTarget());
  await import('./register');
  const { beginPlay } = await import('./handover');
  return {
    beginPlay,
    reload,
    newBuildTakesOver: () => {
      container.dispatchEvent(new Event('controllerchange'));
    },
    /** Fires the page's load event and lets the registration finish. */
    load: async () => {
      page.dispatchEvent(new Event('load'));
      await vi.waitFor(() => {
        expect(registration instanceof FakeRegistration && registration.watched).toBe(true);
      });
    },
    /** Fires the page's load event only. */
    fireLoad: () => {
      page.dispatchEvent(new Event('load'));
    },
    /** The delays of the timers set and not run yet. */
    timers: () => timers.map((timer) => timer.delay),
    /** Runs the timers set so far whose delay is `delay`. */
    runTimers: (delay: number) => {
      for (const timer of timers.splice(0).filter((each) => each.delay === delay)) {
        timer.run();
      }
    },
  };
}

const ASK = { type: SKIP_WAITING };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('a new build taking over the page', () => {
  it('reloads a page whose game has not begun', async () => {
    const page = await startPage();
    page.newBuildTakesOver();
    expect(page.reload).toHaveBeenCalledTimes(1);
  });

  it('never reloads a game whose story has started without a tap', async () => {
    const page = await startPage();
    page.beginPlay();
    page.newBuildTakesOver();
    expect(page.reload).not.toHaveBeenCalled();
  });
});

describe('a worker that waits after its install', () => {
  it('is asked at the start to activate, and once more while it still waits', async () => {
    const registration = new FakeRegistration();
    const waiting = new FakeWorker('installed');
    registration.waiting = waiting;
    const page = await startPage(registration);
    await page.load();
    expect(waiting.messages).toEqual([ASK]);
    page.runTimers(SKIP_WAITING_RETRY);
    expect(waiting.messages).toEqual([ASK, ASK]);
    // Never more than that.
    page.runTimers(SKIP_WAITING_RETRY);
    expect(waiting.messages).toEqual([ASK, ASK]);
  });

  it('is not asked again once it has activated', async () => {
    const registration = new FakeRegistration();
    const waiting = new FakeWorker('installed');
    registration.waiting = waiting;
    const page = await startPage(registration);
    await page.load();
    registration.waiting = null;
    waiting.becomes('activating');
    page.runTimers(SKIP_WAITING_RETRY);
    expect(waiting.messages).toEqual([ASK]);
  });

  it('is asked when an update found later finishes its install', async () => {
    const registration = new FakeRegistration();
    const page = await startPage(registration);
    await page.load();
    const next = new FakeWorker('installing');
    registration.installing = next;
    registration.dispatchEvent(new Event('updatefound'));
    expect(next.messages).toEqual([]);
    registration.installing = null;
    registration.waiting = next;
    next.becomes('installed');
    expect(next.messages).toEqual([ASK]);
    page.runTimers(SKIP_WAITING_RETRY);
    expect(next.messages).toEqual([ASK, ASK]);
  });

  it('is not asked when it activated by itself right after its install', async () => {
    const registration = new FakeRegistration();
    const page = await startPage(registration);
    await page.load();
    const next = new FakeWorker('installing');
    registration.installing = next;
    registration.dispatchEvent(new Event('updatefound'));
    registration.installing = null;
    registration.active = next;
    next.becomes('installed');
    next.becomes('activating');
    page.runTimers(SKIP_WAITING_RETRY);
    expect(next.messages).toEqual([]);
  });
});

/** The part of Node's `process` used here (the test runs in Node). */
interface RejectionEvents {
  on(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown;
  off(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown;
}

function isRejectionEvents(value: unknown): value is RejectionEvents {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'on') === 'function' &&
    typeof Reflect.get(value, 'off') === 'function'
  );
}

function nodeProcess(): RejectionEvents {
  const value: unknown = Reflect.get(globalThis, 'process');
  if (!isRejectionEvents(value)) {
    throw new Error('the unit tests run in Node');
  }
  return value;
}

describe('a registration that cannot be used', () => {
  it.each([
    ['nothing (workers blocked)', undefined],
    ['null', null],
    ['an object without its members', {}],
    ['an object without addEventListener', { update: async () => undefined, waiting: null }],
  ])('is left alone when register() gives %s', async (_name, registration) => {
    const failures: unknown[] = [];
    const onRejection = (reason: unknown): void => {
      failures.push(reason);
    };
    nodeProcess().on('unhandledRejection', onRejection);
    try {
      const page = await startPage(registration);
      expect(() => {
        page.fireLoad();
      }).not.toThrow();
      // Lets register() finish, and any rejection surface.
      await new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
      expect(failures).toEqual([]);
      // No request to a worker to skip waiting is pending either.
      expect(page.timers()).not.toContain(SKIP_WAITING_RETRY);
    } finally {
      nodeProcess().off('unhandledRejection', onRejection);
    }
  });
});
