import { afterEach, describe, expect, it, vi } from 'vitest';
import { SKIP_WAITING, SKIP_WAITING_RETRY } from './handover';

/** A fake worker of the registration: its state and the messages it got. */
class FakeWorker extends EventTarget {
  readonly messages: unknown[] = [];
  constructor(
    public state: string,
    readonly scriptURL = 'https://example.test/sw-abcdef0123456789.js',
  ) {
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
 * Runs register.ts in a fake page that this deploy's worker controls.
 * Timers only run when `runTimers` is called.
 */
async function startPage(
  ...given: [
    registration?: unknown,
    buildAnswer?: object,
    releaseVersion?: string,
    installedScript?: string,
  ]
) {
  // Taken from the arguments, so an explicit `undefined` stays `undefined`.
  const registration = given.length > 0 ? given[0] : new FakeRegistration();
  const container = new EventTarget();
  const worker = {
    scriptURL: given[3] ?? 'https://example.test/sw.js',
    postMessage: (_data: unknown, [port]: MessagePort[]) => port?.postMessage(given[1] ?? null),
  };
  const installed = given[1]
    ? Object.assign(Object(registration), { scope: 'https://example.test/', active: worker })
    : undefined;
  const pending = given[2]
    ? new FakeWorker('installing', `https://example.test/sw-${given[2]}.js`)
    : null;
  const requested: string[] = [];
  Object.assign(container, {
    controller: worker,
    getRegistration: async () => installed,
    register: async (script: string) => {
      requested.push(script);
      if (registration instanceof FakeRegistration && pending) {
        registration.installing = pending;
      }
      return registration;
    },
  });
  const reload = vi.fn<() => void>();
  const items = new Map<string, string>();
  const page = new EventTarget();
  const timers = new Map<number, { readonly run: () => void; readonly delay: number }>();
  let nextTimer = 0;
  Object.assign(page, {
    location: { href: 'https://example.test/', origin: 'https://example.test', reload },
    setTimeout: (run: () => void, delay: number) => {
      const id = ++nextTimer;
      timers.set(id, { run, delay });
      return id;
    },
    clearTimeout: (id: number) => timers.delete(id),
    sessionStorage: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
      removeItem: (key: string) => items.delete(key),
    },
  });
  vi.resetModules();
  vi.stubEnv('PROD', true);
  const advertised = given[2] ?? (given[1] ? null : 'abcdef0123456789');
  vi.stubGlobal('fetch', async () =>
    advertised ? Response.json({ version: advertised }) : new Response(null, { status: 404 }),
  );
  vi.stubGlobal('window', page);
  vi.stubGlobal('navigator', { serviceWorker: container, onLine: true });
  vi.stubGlobal('document', new EventTarget());
  const { startWithLatestBuild } = await import('./register');
  const { beginPlay } = await import('./handover');
  const start = vi.fn<() => void>();
  startWithLatestBuild(start, () => undefined);
  return {
    beginPlay,
    reload,
    start,
    requested,
    newBuildTakesOver: () => {
      Object.assign(container, { controller: { ...worker } });
      container.dispatchEvent(new Event('controllerchange'));
    },
    claimBeforeEvent: () => {
      if (registration instanceof FakeRegistration && pending) {
        registration.installing = null;
        registration.active = pending;
        Object.assign(container, { controller: pending });
        pending.becomes('activated');
      }
    },
    /** Lets the startup registration finish. */
    load: async () => {
      await vi.waitFor(() => {
        expect(registration instanceof FakeRegistration && registration.watched).toBe(true);
      });
    },
    /** The delays of the timers set and not run yet. */
    timers: () => [...timers.values()].map((timer) => timer.delay),
    /** Runs the timers set so far whose delay is `delay`. */
    runTimers: (delay: number) => {
      for (const [id, timer] of timers) {
        if (timer.delay === delay) {
          timers.delete(id);
          timer.run();
        }
      }
    },
  };
}

const ASK = { type: SKIP_WAITING };

afterEach(async () => {
  // Let any queued MessageChannel answers close before replacing the fake window.
  await new Promise((resolve) => setTimeout(resolve, 0));
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('starts the game when the browser denies access to service workers', async () => {
  vi.resetModules();
  vi.stubEnv('PROD', true);
  vi.stubGlobal('navigator', {
    get serviceWorker() {
      throw new DOMException('Service workers are unavailable in this context', 'SecurityError');
    },
  });
  const { startWithLatestBuild } = await import('./register');
  const start = vi.fn<() => void>();
  const splash = vi.fn<() => void>();
  startWithLatestBuild(start, splash);
  expect(start).toHaveBeenCalledOnce();
  expect(splash).not.toHaveBeenCalled();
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

  it('reloads before starting the game when the new controller is visible before its event', async () => {
    const registration = new FakeRegistration();
    const page = await startPage(
      registration,
      { older: null, version: '1234567890abcdef' },
      'abcdef1234567890',
    );
    await vi.waitFor(() => {
      expect(registration.installing).not.toBeNull();
    });
    expect(page.start).not.toHaveBeenCalled();
    page.claimBeforeEvent();
    await vi.waitFor(() => {
      expect(page.reload).toHaveBeenCalledOnce();
    });
    expect(page.start).not.toHaveBeenCalled();
  });
});

describe('a worker that waits after its install', () => {
  it('requests the published worker again when another release is waiting', async () => {
    const version = '1234567890abcdef';
    const script = `https://example.test/sw-${version}.js`;
    const registration = new FakeRegistration();
    const obsolete = new FakeWorker('installed');
    registration.waiting = obsolete;
    const page = await startPage(registration, { older: null, version }, version, script);
    await vi.waitFor(() => {
      expect(page.requested).toEqual([script]);
    });
    expect(obsolete.messages).toEqual([]);
  });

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

it.each([
  ['a pre-version worker', { older: null }],
  ['a version-aware worker', { older: null, version: '1234567890abcdef' }],
])('does not update the mutable URL without a marker (%s)', async (_name, answer) => {
  const registration = new FakeRegistration();
  const update = vi.spyOn(registration, 'update');
  const page = await startPage(registration, answer);
  await vi.waitFor(() => {
    expect(page.start).toHaveBeenCalledOnce();
  });
  expect(update).not.toHaveBeenCalled();
  expect(page.requested).toEqual([]);
});
