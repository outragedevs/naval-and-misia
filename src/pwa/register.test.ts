import { afterEach, describe, expect, it, vi } from 'vitest';

/** Runs register.ts in a fake page that this deploy's worker controls. */
async function startPage() {
  const container = new EventTarget();
  const worker = { scriptURL: 'https://example.test/sw.js', postMessage: () => undefined };
  Object.assign(container, { controller: worker });
  const reload = vi.fn<() => void>();
  const items = new Map<string, string>();
  const page = new EventTarget();
  Object.assign(page, {
    location: { href: 'https://example.test/', reload },
    setTimeout: () => 0,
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
  await import('./register');
  const { beginPlay } = await import('./handover');
  return {
    beginPlay,
    reload,
    newBuildTakesOver: () => {
      container.dispatchEvent(new Event('controllerchange'));
    },
  };
}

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
